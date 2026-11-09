defmodule Tilde.Repo.Migrations.AdoptGroupTaskAgents do
  use Ecto.Migration
  @disable_ddl_transaction true

  # Records each Workspace's Task Worker as its Group's Task agent
  # (`Tilde.Migrations.GroupTaskAgents`). Tilde's rows are read through the
  # migrator's repo; the Group records are written through Salix's store. A
  # pass run again changes nothing.
  def up do
    case Tilde.Migrations.GroupTaskAgents.run(repo()) do
      {:ok, _counts} -> :ok
      {:error, reason} -> raise "Group Task agent migration failed: #{inspect(reason)}"
    end
  end

  def down, do: :ok
end
