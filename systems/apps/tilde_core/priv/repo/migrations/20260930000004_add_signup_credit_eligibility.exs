defmodule Tilde.Repo.Migrations.AddSignupCreditEligibility do
  use Ecto.Migration

  def change do
    alter table(:tilde_users) do
      add(:signup_credit_eligible, :boolean, null: false, default: false)
    end
  end
end
