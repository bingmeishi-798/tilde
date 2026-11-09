defmodule Tilde.Repo.Migrations.CopyStationsToSalix do
  use Ecto.Migration
  @disable_ddl_transaction true

  # Copies the station roster, signing keys and revocations into the tables
  # Salix migration 20261010200001 made (`Tilde.Stations.SalixCopy`), so the
  # release manifest runs it after that migration. Tilde's tables stay. Tilde's
  # rows are read through the migrator's repo; Salix's are written through
  # SalixStore.Repo, which the pass starts when Tilde has a row to copy.
  def up do
    {:ok, _} = Tilde.Stations.SalixCopy.run(repo())
    :ok
  end

  def down, do: :ok
end
