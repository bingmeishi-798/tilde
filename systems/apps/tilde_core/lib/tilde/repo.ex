defmodule Tilde.Repo do
  @moduledoc "Tilde-owned PostgreSQL repository. It never owns BFT or Billing facts."

  use Ecto.Repo,
    otp_app: :tilde_core,
    adapter: Ecto.Adapters.Postgres
end
