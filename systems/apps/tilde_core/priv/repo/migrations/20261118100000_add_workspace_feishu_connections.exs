defmodule Tilde.Repo.Migrations.AddWorkspaceFeishuConnections do
  use Ecto.Migration

  def change do
    alter table(:tilde_workspaces) do
      add(:feishu_connect_id, :text)
    end
  end
end
