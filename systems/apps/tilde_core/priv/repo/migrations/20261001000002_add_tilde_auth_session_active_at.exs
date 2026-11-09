defmodule Tilde.Repo.Migrations.AddTildeAuthSessionActiveAt do
  use Ecto.Migration

  def change do
    alter table(:tilde_auth_sessions) do
      add(:active_at, :utc_datetime_usec)
    end
  end
end
