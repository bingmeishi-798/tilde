defmodule Tilde.Repo.Migrations.ConvergeGroupBillingSurface do
  use Ecto.Migration
  @disable_ddl_transaction true

  # Tilde Groups provisioned before the product rename carry
  # `billing_owner.surface = "comma"`; current readers accept only `"tilde"`,
  # and `SalixAgent.AgentControl` refuses their Agent writes. Rewrites those
  # records once (`Tilde.Migrations.GroupBillingSurface`). A pass run again
  # changes nothing.
  def up do
    case Tilde.Migrations.GroupBillingSurface.run() do
      {:ok, _stats} -> :ok
      {:error, reason} -> raise "Group billing surface migration failed: #{inspect(reason)}"
    end
  end

  def down, do: :ok
end