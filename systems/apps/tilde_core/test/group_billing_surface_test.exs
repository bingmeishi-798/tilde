defmodule Tilde.Migrations.GroupBillingSurfaceTest do
  @moduledoc "The one-shot rewrite of a Tilde Workspace Group's billing surface."
  use SystemsClock.Case, async: false

  alias Tilde.Migrations.GroupBillingSurface
  alias SalixStore.{Keys, S3}

  setup do
    if SystemsRuntime.Proc.whereis(S3.Fake), do: S3.Fake.reset(), else: start_supervised!(S3.Fake)
    :ok
  end

  defp put_group(group_id, tenant_id, owner) do
    group = %{
      "group_id" => group_id,
      "tenant_id" => tenant_id,
      "name" => "Workspace",
      "router_conversation_id" => SalixStore.Ids.new_conversation_id(),
      "billing_owner" => owner
    }

    {:ok, _} = S3.put(Keys.ctl_group(group_id), Jason.encode!(group))
    group
  end

  defp group(group_id) do
    {:ok, %{body: body}} = S3.get(Keys.ctl_group(group_id))
    Jason.decode!(body)
  end

  defp workspace_owner do
    %{
      "surface" => "comma",
      "product_owner_type" => "workspace",
      "product_owner_id" =>
        "wsp_" <> Base.url_encode64(:crypto.strong_rand_bytes(12), padding: false),
      "salix_tenant_id" => SalixStore.Ids.new_tenant_id()
    }
  end

  test "a Tilde Workspace Group gains the current surface, and the Agent write it blocked now passes" do
    tenant_id = SalixStore.Ids.new_tenant_id()
    group_id = SalixStore.Ids.new_group_id(tenant_id)

    agent =
      SalixAgent.TestSupport.create_control_agent_in_group!(tenant_id, group_id, %{
        "role" => "router"
      })

    # The Group record provisioned before the product rename.
    put_group(group_id, tenant_id, workspace_owner())

    assert {:error, :agent_configuration_transfer_required} =
             SalixAgent.Control.configure(agent["agent_id"], %{"name" => "Renamed"}, tenant_id)

    assert {:ok, %{migrated: 1}} = GroupBillingSurface.run()
    assert get_in(group(group_id), ["billing_owner", "surface"]) == "tilde"

    assert {:ok, configured} =
             SalixAgent.Control.configure(agent["agent_id"], %{"name" => "Renamed"}, tenant_id)

    assert configured["name"] == "Renamed"

    # A second pass changes nothing.
    assert {:ok, %{migrated: 0}} = GroupBillingSurface.run()
  end

  test "another product's Group keeps its own surface" do
    tenant_id = SalixStore.Ids.new_tenant_id()
    group_id = SalixStore.Ids.new_group_id(tenant_id)

    put_group(group_id, tenant_id, %{
      "surface" => "comma",
      "product_owner_type" => "project",
      "product_owner_id" => "prj_123"
    })

    assert {:ok, %{migrated: 0}} = GroupBillingSurface.run()
    assert get_in(group(group_id), ["billing_owner", "surface"]) == "comma"
  end

  test "a Group without an owner or already current is left as it is" do
    tenant_id = SalixStore.Ids.new_tenant_id()
    bare_group = SalixStore.Ids.new_group_id(tenant_id)
    current_group = SalixStore.Ids.new_group_id(tenant_id)

    {:ok, _} =
      S3.put(
        Keys.ctl_group(bare_group),
        Jason.encode!(%{"group_id" => bare_group, "tenant_id" => tenant_id})
      )

    put_group(current_group, tenant_id, %{workspace_owner() | "surface" => "tilde"})

    assert {:ok, %{migrated: 0, scanned: 2}} = GroupBillingSurface.run()
    refute Map.has_key?(group(bare_group), "billing_owner")
    assert get_in(group(current_group), ["billing_owner", "surface"]) == "tilde"
  end
end