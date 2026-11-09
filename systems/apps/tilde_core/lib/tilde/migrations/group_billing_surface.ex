defmodule Tilde.Migrations.GroupBillingSurface do
  @moduledoc """
  Rewrites the former product token in the Group billing owner of Tilde
  Workspaces, once.

  Before the product rename, Tilde provisioning wrote
  `billing_owner.surface = "comma"` into every Group it created. Current
  readers accept only `"tilde"`: `SalixAgent.AgentControl` refuses every Agent
  configuration write of a Group whose billing owner names another product
  (`:agent_configuration_transfer_required`), so Settings › Model & API could
  not save any model in an existing Workspace. Billing already converged its
  own rows; the Group records live in Salix's object store and were left
  behind.

  Only a Group whose billing owner is a Tilde Workspace
  (`product_owner_type = "workspace"`, a `wsp_` product id) is rewritten. A
  Bridge group or any other product's owner keeps its surface. A pass run
  again finds nothing to change.

  Groups are read 100 at a time through the object store's continuation
  token. Each changed record is a conditional write, so a concurrent Group
  update is never overwritten.
  """

  alias SalixStore.{CasRecord, Keys, S3}

  @page 100

  @type stats :: %{migrated: non_neg_integer(), scanned: non_neg_integer()}

  @spec run() :: {:ok, stats()} | {:error, term()}
  def run do
    {:ok, _} = Application.ensure_all_started(:salix_store)
    page(nil, %{migrated: 0, scanned: 0})
  end

  defp page(after_token, state) do
    opts = [max_keys: @page] ++ if(after_token, do: [continuation_token: after_token], else: [])

    case S3.list(Keys.ctl_groups_prefix(), opts) do
      {:ok, %{objects: objects, next: next}} ->
        case migrate(objects, state) do
          {:ok, state} when is_binary(next) -> page(next, state)
          {:ok, state} -> {:ok, state}
          {:error, _} = error -> error
        end

      {:error, _} = error ->
        error
    end
  end

  defp migrate(objects, state) do
    Enum.reduce_while(objects, {:ok, state}, fn object, {:ok, state} ->
      state = %{state | scanned: state.scanned + 1}

      case rewrite(object.key) do
        {:ok, :migrated} -> {:cont, {:ok, %{state | migrated: state.migrated + 1}}}
        {:ok, :unchanged} -> {:cont, {:ok, state}}
        {:error, :not_found} -> {:cont, {:ok, state}}
        {:error, reason} -> {:halt, {:error, {object.key, reason}}}
      end
    end)
  end

  # Read first so an untouched record costs one request; the write itself is
  # conditional on the record read, so a concurrent update retries or wins
  # without losing either change.
  defp rewrite(key) do
    case S3.get(key) do
      {:ok, %{body: body}} ->
        case Jason.decode(body) do
          {:ok, group} when is_map(group) ->
            if needs_rewrite?(group), do: write(key, group), else: {:ok, :unchanged}

          _ ->
            {:ok, :unchanged}
        end

      {:error, :not_found} ->
        {:error, :not_found}

      {:error, _} = error ->
        error
    end
  end

  defp write(key, group) do
    group_id = group["group_id"]
    tenant_id = group["tenant_id"]

    case CasRecord.update(
           key,
           fn
             %{"group_id" => ^group_id, "tenant_id" => ^tenant_id} = current ->
               if needs_rewrite?(current) and valid_record?(current),
                 do: converged(current),
                 else: {:unchanged, current}

             current ->
               {:unchanged, current}
           end,
           create: false
         ) do
      {:ok, %{"billing_owner" => %{"surface" => "tilde"}}} -> {:ok, :migrated}
      {:ok, _unchanged} -> {:ok, :unchanged}
      {:error, :not_found} -> {:error, :not_found}
      {:error, _} = error -> error
    end
  end

  defp needs_rewrite?(%{"billing_owner" => %{"surface" => "comma"} = owner}),
    do: tilde_workspace?(owner)

  defp needs_rewrite?(_group), do: false

  defp converged(%{"billing_owner" => owner} = group),
    do: Map.put(group, "billing_owner", Map.put(owner, "surface", "tilde"))

  defp tilde_workspace?(owner) do
    owner["product_owner_type"] == "workspace" and
      String.starts_with?(to_string(owner["product_owner_id"]), "wsp_")
  end

  # Matches Salix.Control.Groups.valid_record?/2: a record the control plane
  # would refuse is left untouched rather than rewritten.
  defp valid_record?(%{"group_id" => group_id, "tenant_id" => tenant_id} = group) do
    SalixStore.Ids.valid_group_id_for_tenant?(group_id, tenant_id) and
      is_binary(group["router_conversation_id"]) and group["router_conversation_id"] != ""
  end

  defp valid_record?(_group), do: false
end