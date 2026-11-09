defmodule Tilde.Repo.Migrations.AddRoutineWorkContext do
  use Ecto.Migration

  def change do
    alter table(:tilde_recommendation_profiles) do
      add(:work_context, :text, default: "", null: false)
    end
  end
end
