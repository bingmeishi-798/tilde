defmodule Mix.Tasks.Tilde.Telegram.Webhook do
  @moduledoc "Plans or applies the Tilde-owned Telegram webhook."
  @shortdoc "Converge the Tilde Telegram webhook (dry-run by default)"

  use Mix.Task

  @impl true
  def run(args) do
    {opts, _remaining, _invalid} = OptionParser.parse(args, strict: [apply: :boolean])
    Mix.Task.run("app.start")

    case TildeWeb.TelegramWebhook.apply(dry_run: opts[:apply] != true) do
      {:ok, result} -> Mix.shell().info(Jason.encode!(result))
      {:error, reason} -> Mix.raise("Tilde Telegram webhook failed: #{inspect(reason)}")
    end
  end
end
