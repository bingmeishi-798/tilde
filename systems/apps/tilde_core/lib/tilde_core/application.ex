defmodule TildeCore.Application do
  @moduledoc false

  use Application

  @impl true
  def start(_type, _args) do
    repo_children =
      if SystemsRuntime.get_env(:tilde_core, :start_repo, false) do
        [Tilde.Repo] ++ oban_children() ++ schema_readiness_children()
      else
        []
      end

    children =
      repo_children ++
        Tilde.Analytics.children() ++
        auth_redis_children() ++
        oauth_idp_rate_limit_children() ++
        task_share_rate_limit_children() ++
        mini_app_rate_limit_children() ++
        google_oidc_children() ++
        apple_auth_children() ++
        profile_avatar_children() ++
        [
          Tilde.Notifications.APNs.Transport.finch_child_spec(),
          Tilde.Notifications.APNs.ProviderToken
        ]

    SystemsRuntime.Supervisor.start_link(children,
      strategy: :one_for_one,
      name: TildeCore.Supervisor
    )
  end

  defp oban_children do
    if SystemsRuntime.get_env(:tilde_core, :start_oban, true) do
      :ok = Tilde.ObanTelemetry.attach()

      [{Tilde.ObanBootstrap, SystemsRuntime.fetch_env!(:tilde_core, Oban)}] ++
        backlog_sampler_children()
    else
      []
    end
  end

  defp backlog_sampler_children do
    if SystemsRuntime.get_env(:tilde_core, :start_oban_backlog_sampler, true) do
      [Tilde.ObanBacklogSampler]
    else
      []
    end
  end

  defp schema_readiness_children do
    if SystemsRuntime.get_env(:tilde_core, :start_schema_readiness, true) do
      [Tilde.SchemaReadiness]
    else
      []
    end
  end

  defp auth_redis_children do
    config = SystemsRuntime.get_env(:tilde_core, :auth, [])

    if Keyword.get(config, :challenge_store, Tilde.AuthChallengeStore.Redis) ==
         Tilde.AuthChallengeStore.Redis do
      [Tilde.AuthChallengeStore.Redis]
    else
      []
    end
  end

  # The IdP limiter runs wherever its Redis URL is configured (runtime.exs
  # wires it for tilde_product pods); other subsystems' pods carry no extra
  # Redis connection.
  defp oauth_idp_rate_limit_children do
    if Tilde.OauthIdp.RateLimit.configured?() do
      [Tilde.OauthIdp.RateLimit]
    else
      []
    end
  end

  # Public Task Share reads use their own buckets on the same deployment Redis.
  defp task_share_rate_limit_children do
    if Tilde.TaskShares.RateLimit.configured?() do
      [Tilde.TaskShares.RateLimit]
    else
      []
    end
  end

  # Mini App runtime buckets and backend error lines share the same Redis.
  defp mini_app_rate_limit_children do
    if Tilde.MiniApps.RateLimit.configured?() do
      [Tilde.MiniApps.RateLimit]
    else
      []
    end
  end

  defp apple_auth_children do
    case SystemsRuntime.get_env(:tilde_core, :apple_auth, [])[:client_id] do
      id when is_binary(id) and id != "" -> [Tilde.Auth.AppleKeys]
      _ -> []
    end
  end

  defp google_oidc_children do
    config = SystemsRuntime.get_env(:tilde_core, :google_auth, [])

    if config[:adapter] == Tilde.Auth.GoogleAdapter.Oidcc and configured_client?(config) do
      [
        {Oidcc.ProviderConfiguration.Worker,
         %{
           issuer: config[:issuer] || "https://accounts.google.com",
           name: Tilde.Auth.GoogleAdapter.Oidcc.Provider,
           backoff_type: :random_exponential
         }},
        {Tilde.Auth.GoogleAdapter.Oidcc.JwksRefreshGate,
         cooldown_ms: config[:jwks_refresh_cooldown_ms] || 30_000}
      ]
    else
      []
    end
  end

  defp configured_client?(config) do
    Enum.any?([config[:web_client_id], config[:electron_client_id]], fn
      value when is_binary(value) -> String.trim(value) != ""
      _ -> false
    end)
  end

  defp profile_avatar_children do
    config = SystemsRuntime.get_env(:tilde_core, :profile_avatar, [])

    if Tilde.ProfileAvatar.Storage.configured?() and
         config[:adapter] == Tilde.ProfileAvatar.Storage.GCS do
      [Tilde.ProfileAvatar.Storage.GCS.child_spec()]
    else
      []
    end
  end
end
