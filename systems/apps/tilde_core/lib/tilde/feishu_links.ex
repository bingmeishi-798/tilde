defmodule Tilde.FeishuLinks do
  @moduledoc """
  Workspace reference to its Salix-owned Feishu bot connect.

  The connect itself, its app identity, and its tenant app secrets stay with
  Salix. This module stores the one current connect and serializes the
  product-side lifecycle: prepare, activate, or retire.
  """

  import Ecto.Query

  alias Tilde.{Repo, Workspaces}
  alias Tilde.Data.Workspace

  def references(workspace_id) do
    case Repo.get(Workspace, workspace_id) do
      %Workspace{} = workspace -> {:ok, %{current: workspace.feishu_connect_id}}
      nil -> {:error, :not_found}
    end
  end

  def with_lock(user, session, workspace_id, fun) do
    Repo.checkout(
      fn ->
        key = "tilde.feishu:" <> workspace_id

        case Repo.query!("SELECT pg_try_advisory_lock(hashtextextended($1, 0))", [key]).rows do
          [[true]] ->
            try do
              with {:ok, workspace} <- Workspaces.authorize(user, session, workspace_id),
                   {:ok, refs} <- references(workspace_id),
                   do: fun.(workspace, refs)
            after
              Repo.query!("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [key])
            end

          [[false]] ->
            {:error, :feishu_link_busy}
        end
      end,
      timeout: 120_000
    )
  end

  # Only called under with_lock, after current Workspace authorization.
  def put(workspace, current) do
    query =
      from(w in Workspace,
        where:
          w.id == ^workspace["id"] and w.owner_user_id == ^workspace["owner_user_id"] and
            w.salix_group_id == ^workspace["default_group_id"] and w.status == "active"
      )

    case Repo.update_all(query, set: [feishu_connect_id: current]) do
      {1, _} -> :ok
      _ -> {:error, :forbidden}
    end
  end
end
