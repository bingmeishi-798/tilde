defmodule TildeLog.Application do
  @moduledoc """
  Starts the single shared `TildeLog` JSONL logger. As a library dependency of
  every subsystem's storage/core app, this boots before them — so any app's
  startup steps can already log.
  """
  use Application

  @impl true
  def start(_type, _args) do
    children = [TildeLog]

    SystemsRuntime.Supervisor.start_link(children,
      strategy: :one_for_one,
      name: TildeLog.Supervisor
    )
  end
end
