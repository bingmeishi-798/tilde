defmodule TildeDevContainer.Bootstrap do
  @moduledoc false
  def run do
    assert_local_dev!()
    Tilde.FreshInstall.run()
  end

  defp assert_local_dev! do
    unless Mix.env() == :dev and System.get_env("TILDE_ENVIRONMENT") == "local" do
      raise "Tilde dev-container bootstrap is restricted to MIX_ENV=dev and TILDE_ENVIRONMENT=local"
    end

    Application.load(:tilde_core)
    database_url = Application.fetch_env!(:tilde_core, Tilde.Repo) |> Keyword.fetch!(:url)
    uri = URI.parse(database_url)

    unless uri.host in ["postgres", "127.0.0.1", "localhost"] and
             uri.path == "/billing_core_dev" do
      raise "Tilde dev-container bootstrap refuses non-local database #{uri.host}#{uri.path}"
    end
  end
end

TildeDevContainer.Bootstrap.run()
