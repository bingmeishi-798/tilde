defmodule TildeWeb.TestRepoSandbox do
  @moduledoc false

  @cleanup_schemas [
    Tilde.Data.ExternalOperation,
    Tilde.Accounts.AuthSession,
    Tilde.Accounts.Identity,
    Tilde.Data.SessionBudgetConsumption,
    Tilde.Data.Session,
    Tilde.Data.WorkspaceMembership,
    # Mini Apps restrict their Workspace's deletion.
    Tilde.MiniApps.App,
    Tilde.Data.Workspace,
    Tilde.Data.User
  ]

  def start_owner!(:transaction) do
    {:owner, Ecto.Adapters.SQL.Sandbox.start_owner!(Tilde.Repo, shared: true)}
  end

  def start_owner!(:multi_connection) do
    :ok = Ecto.Adapters.SQL.Sandbox.mode(Tilde.Repo, :auto)
    cleanup!()
    :multi_connection
  end

  def stop_owner({:owner, owner}) do
    Ecto.Adapters.SQL.Sandbox.stop_owner(owner)
  end

  def stop_owner(:multi_connection) do
    cleanup!()
    :ok = Ecto.Adapters.SQL.Sandbox.mode(Tilde.Repo, :manual)
  end

  defp cleanup! do
    Enum.each(@cleanup_schemas, &Tilde.Repo.delete_all/1)
  end
end
