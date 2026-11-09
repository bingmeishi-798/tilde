defmodule Tilde.WorkspaceBootstrapTest do
  use Tilde.DataCase, async: false

  alias Tilde.Data.{ExternalOperation, Workspace, WorkspaceMembership}
  alias Tilde.WorkspaceBootstrap

  test "bootstrap is idempotent and creates one durable convergence command" do
    {:ok, user} = Tilde.Accounts.create_user(%{"email" => "#{unique("bootstrap")}@tilde.test"})

    assert {:ok, first} = WorkspaceBootstrap.ensure_default(user["id"])
    assert {:ok, second} = WorkspaceBootstrap.ensure_default(user["id"])

    workspace_id = first["workspace"]["id"]
    assert first["workspace"]["name"] == user["email"]
    assert second["workspace"]["name"] == user["email"]
    assert first["status"] == "provisioning"
    assert first["workspace"]["status"] == "provisioning"
    assert second["workspace"]["id"] == workspace_id
    assert Repo.get!(Workspace, workspace_id).vm == %{"enabled" => true}

    assert Repo.aggregate(
             from(workspace in Workspace, where: workspace.owner_user_id == ^user["id"]),
             :count
           ) == 1

    assert Repo.aggregate(
             from(membership in WorkspaceMembership,
               where:
                 membership.workspace_id == ^workspace_id and
                   membership.user_id == ^user["id"] and membership.role == "owner"
             ),
             :count
           ) == 1

    assert Repo.aggregate(
             from(operation in ExternalOperation,
               where:
                 operation.owner_id == ^workspace_id and
                   operation.operation_type == "workspace_convergence"
             ),
             :count
           ) == 1

    operation_id =
      Repo.one!(
        from(operation in ExternalOperation,
          where:
            operation.owner_id == ^workspace_id and
              operation.operation_type == "workspace_convergence",
          select: operation.operation_id
        )
      )

    assert Repo.exists?(
             from(job in Oban.Job,
               where:
                 job.worker == "Tilde.Workers.WorkspaceConvergence" and
                   fragment("?->>'operation_id'", job.args) == ^operation_id
             )
           )

    assert {:ok, []} = Tilde.Workspaces.list_for_user(user["id"])

    assert {:error, :workspace_provisioning} =
             Tilde.Workspaces.authorize(user, %{}, workspace_id)
  end

  test "bootstrap fails closed when the canonical owner membership is not active owner" do
    {:ok, user} = Tilde.Accounts.create_user(%{"email" => "#{unique("membership")}@tilde.test"})
    assert {:ok, pending} = WorkspaceBootstrap.ensure_default(user["id"])
    workspace_id = pending["workspace"]["id"]

    workspace_id
    |> then(&Repo.get_by!(WorkspaceMembership, workspace_id: &1, user_id: user["id"]))
    |> Ecto.Changeset.change(role: "member")
    |> Repo.update!()

    assert {:error, :workspace_invariant} = WorkspaceBootstrap.ensure_default(user["id"])
  end

  test "disabled accounts cannot create or recover a default Workspace" do
    {:ok, user} =
      Tilde.Accounts.create_user(%{
        "email" => "#{unique("disabled")}@tilde.test",
        "status" => "disabled"
      })

    assert {:error, :disabled} = WorkspaceBootstrap.ensure_default(user["id"])
  end

  defp unique(prefix),
    do: prefix <> "-" <> Base.url_encode64(SystemsRuntime.Proc.random_bytes(9), padding: false)
end
