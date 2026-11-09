defmodule Mix.Tasks.Tilde.Analytics.Export do
  @shortdoc "Export one resumable page of Tilde PostHog profiles"
  @moduledoc "Run with --after USER_ID to resume. Prints a cursor only after PostHog accepts the page."
  use Mix.Task

  @impl true
  def run(args) do
    {opts, rest, invalid} = OptionParser.parse(args, strict: [after: :string])

    if rest != [] or invalid != [],
      do: Mix.raise("usage: mix tilde.analytics.export [--after USER_ID]")

    Mix.Task.run("app.start")
    unless Tilde.Analytics.configured?(), do: Mix.raise("Tilde analytics is not configured")

    case Tilde.Analytics.Export.page(opts[:after] || "") do
      {:ok, nil} -> Mix.shell().info("Export complete")
      {:ok, cursor} -> Mix.shell().info("Next page: mix tilde.analytics.export --after #{cursor}")
      {:error, _} -> Mix.raise("PostHog did not accept the page. Retry the same cursor.")
    end
  end
end
