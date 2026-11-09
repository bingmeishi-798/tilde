defmodule BridgeForTeams.Bootstrap do
  @moduledoc """
  Creates the first organization and owner on a self-hosted instance.

  An SSO-less Bridge For Teams dashboard only issues magic links to an active
  member of an existing organization, so a fresh database has no way in. Run
  this from the release shell after the subsystem is up:

      bin/tilde rpc 'BridgeForTeams.Bootstrap.run()'

  Invoked through `docker compose exec`, pass the release cookie explicitly
  (`RELEASE_COOKIE=$(cat /config/release-cookie)`) because the entrypoint's
  export is not inherited by exec processes.

  It is idempotent: an existing slug, account, or membership is reused. Pass a
  map to override the defaults (`email`, `slug`, `name`), or set
  `TILDE_BFT_BOOTSTRAP_EMAIL`, `TILDE_BFT_BOOTSTRAP_ORG`, and
  `TILDE_BFT_BOOTSTRAP_NAME`.
  """

  alias BridgeForTeams.{Accounts, Memberships, Orgs}

  @spec run(map() | keyword()) :: {:ok, map()} | {:error, term()}
  def run(attrs \\ %{}) do
    attrs = Map.new(attrs)
    email = value(attrs, "email", "TILDE_BFT_BOOTSTRAP_EMAIL", "owner@tilde.local")
    slug = value(attrs, "slug", "TILDE_BFT_BOOTSTRAP_ORG", "personal")
    name = value(attrs, "name", "TILDE_BFT_BOOTSTRAP_NAME", "Personal")

    with {:ok, org} <- ensure_org(slug, name),
         {:ok, user} <- ensure_user(email),
         {:ok, _membership} <- Memberships.put_org_member(org.id, user.id, "owner") do
      {:ok, %{org: org, user: user}}
    end
  end

  defp ensure_org(slug, name) do
    case Orgs.get_org_by_slug(slug) do
      {:ok, org} -> {:ok, org}
      {:error, :not_found} -> Orgs.create_org(%{"slug" => slug, "name" => name})
    end
  end

  defp ensure_user(email) do
    case Accounts.get_user_by_email(email) do
      {:ok, user} -> {:ok, user}
      {:error, :not_found} -> Accounts.create_user(%{"email" => email, "name" => email})
    end
  end

  defp value(attrs, key, env, default) do
    case Map.get(attrs, key) || System.get_env(env) do
      value when is_binary(value) and value != "" -> value
      _ -> default
    end
  end
end
