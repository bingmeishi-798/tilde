defmodule Tilde.Repo.Migrations.IndexAuthSessionsByLastSeen do
  use Ecto.Migration

  def change do
    create(index(:tilde_auth_sessions, [:user_id, :last_seen_at, :id]))
  end
end
