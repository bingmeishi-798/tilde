defmodule Tilde.EmailDelivery.Logger do
  @moduledoc "Development/test email delivery adapter."

  @behaviour Tilde.EmailDelivery

  require Logger

  @impl true
  def send_login_code(email, code, opts) do
    Logger.info("Tilde login verification code generated",
      challenge_id: opts[:challenge_id],
      delivery: "test"
    )

    if pid = SystemsRuntime.Proc.whereis(:tilde_email_delivery_test) do
      SystemsRuntime.Proc.send(pid, {:tilde_login_code, email, code})
    end

    :ok
  end
end
