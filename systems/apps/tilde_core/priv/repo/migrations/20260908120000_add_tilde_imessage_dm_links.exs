defmodule Tilde.Repo.Migrations.AddTildeIMessageDMLinks do
  use Ecto.Migration

  def change do
    create table(:tilde_imessage_dm_links, primary_key: false) do
      add(:workspace_id, references(:tilde_workspaces, type: :string, on_delete: :delete_all),
        null: false,
        primary_key: true
      )

      add(:owner_user_id, references(:tilde_users, type: :string, on_delete: :delete_all),
        null: false
      )

      add(:sender_handle, :string, null: false)
      add(:sender_label, :string)
      add(:chat_guid, :string, null: false)
      add(:connect_id, :string, null: false)
      timestamps(type: :utc_datetime_usec)
    end

    create(unique_index(:tilde_imessage_dm_links, [:sender_handle]))
    create(index(:tilde_imessage_dm_links, [:owner_user_id]))

    create table(:tilde_imessage_dm_claim_codes, primary_key: false) do
      add(:code, :string, null: false, primary_key: true)

      add(:workspace_id, references(:tilde_workspaces, type: :string, on_delete: :delete_all),
        null: false
      )

      add(:owner_user_id, references(:tilde_users, type: :string, on_delete: :delete_all),
        null: false
      )

      add(:expires_at, :utc_datetime_usec, null: false)
      add(:consumed_at, :utc_datetime_usec)
      timestamps(type: :utc_datetime_usec, updated_at: false)
    end

    create(unique_index(:tilde_imessage_dm_claim_codes, [:workspace_id]))
    create(index(:tilde_imessage_dm_claim_codes, [:expires_at]))

    create table(:tilde_imessage_relay_cursors, primary_key: false) do
      add(:relay_id, :string, primary_key: true)
      add(:event_id, :string, null: false)
      timestamps(type: :utc_datetime_usec)
    end
  end
end
