defmodule Mix.Tasks.Salix.Feishu.EncryptSecrets do
  @shortdoc "Seal legacy plaintext Feishu tenant app secrets in Postgres"

  @moduledoc """
  One-shot convergence for rows written before Feishu tenant app secrets were
  envelope-encrypted. Reads legacy plaintext and re-encrypts it in place.
  Idempotent; safe to run after every release.
  """

  use Mix.Task

  @requirements ["app.config"]

  @impl true
  def run(_args) do
    {:ok, _} = Application.ensure_all_started(:salix_store)

    case SalixStore.FeishuTenantApps.encrypt_legacy_rows() do
      :ok -> Mix.shell().info("feishu tenant app secrets sealed")
      {:error, reason} -> Mix.raise("feishu tenant app secret sealing failed: #{inspect(reason)}")
    end
  end
end
