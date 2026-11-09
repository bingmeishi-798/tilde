defmodule Tilde.Repo.Migrations.OpenStationRosterWindow do
  use Ecto.Migration
  @disable_ddl_transaction true

  # The release whose servers read and write the station roster in Salix
  # (`SalixStore.Stations`) and no longer in Tilde's tables. An online step,
  # run before its first server starts, while the servers of the release
  # before serve: Salix's rows become Tilde's and the window opens
  # (`Tilde.Stations.SalixCopy.open_window/1`). During the rollout those
  # servers still write Tilde's tables, and this release's servers merge what
  # they wrote before reading (`Tilde.Stations.Window`). After the rollout
  # `SalixCopy.finish/1` merges once more and closes the window
  # (`Tilde.Release`). Run again, this step only merges. Tilde's tables stay.
  def up do
    case Tilde.Stations.SalixCopy.open_window(repo()) do
      {:ok, _} -> :ok
      {:error, reason} -> raise "opening the station roster window failed: #{inspect(reason)}"
    end
  end

  def down, do: :ok
end
