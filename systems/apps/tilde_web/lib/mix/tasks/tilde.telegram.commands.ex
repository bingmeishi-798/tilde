defmodule Mix.Tasks.Tilde.Telegram.Commands do
  @moduledoc "Plans or applies the Tilde-owned Telegram private-chat command menu."
  @shortdoc "Converge Tilde Telegram commands (dry-run by default)"

  use Mix.Task

  @impl true
  def run(args) do
    {opts, _remaining, _invalid} = OptionParser.parse(args, strict: [apply: :boolean])
    Mix.Task.run("app.start")

    case TildeWeb.TelegramCommandSetup.apply(dry_run: opts[:apply] != true) do
      {:ok, result} -> Mix.shell().info(Jason.encode!(result))
      {:error, reason} -> Mix.raise("Tilde Telegram command setup failed: #{inspect(reason)}")
    end
  end
end
