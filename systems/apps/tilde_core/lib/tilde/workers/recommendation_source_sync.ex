defmodule Tilde.Workers.RecommendationSourceSync do
  @moduledoc false
  use Oban.Worker, queue: :tilde_external, max_attempts: 5

  @impl Oban.Worker
  def perform(%Oban.Job{args: %{"profile_id" => profile_id} = args}) do
    case SystemsRuntime.get_env(:tilde_core, :recommendation_runtime_mod) do
      nil -> {:error, :recommendation_runtime_not_configured}
      module -> module.sync_sources(profile_id, refresh_token: args["refresh_token"])
    end
  end
end
