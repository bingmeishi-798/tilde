defmodule Tilde.Repo.Migrations.RetainNativeRecommendationPreferences do
  use Ecto.Migration

  def change do
    alter table(:tilde_recommendation_profiles) do
      add(:native_source_preferences, :map, default: %{}, null: false)
    end
  end
end
