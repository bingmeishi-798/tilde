defmodule Tilde.Repo.Migrations.AddWorkspaceProvisioningFailedStatus do
  use Ecto.Migration

  def up do
    drop(constraint(:tilde_workspaces, :tilde_workspaces_status_check))

    create(
      constraint(:tilde_workspaces, :tilde_workspaces_status_check,
        check:
          "status IN ('provisioning', 'provisioning_failed', 'active', 'suspended', 'failed', 'deleted')"
      )
    )
  end

  def down do
    execute("UPDATE tilde_workspaces SET status = 'failed' WHERE status = 'provisioning_failed'")

    drop(constraint(:tilde_workspaces, :tilde_workspaces_status_check))

    create(
      constraint(:tilde_workspaces, :tilde_workspaces_status_check,
        check: "status IN ('provisioning', 'active', 'suspended', 'failed', 'deleted')"
      )
    )
  end
end
