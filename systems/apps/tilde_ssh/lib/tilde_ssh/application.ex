defmodule TildeSSH.Application do
  use Application

  def start(_type, _args) do
    children =
      [TildeSSH.Connections] ++
        if SystemsRuntime.get_env(:tilde_ssh, :port), do: [TildeSSH.Listener], else: []

    SystemsRuntime.Supervisor.start_link(children,
      strategy: :one_for_one,
      name: TildeSSH.Supervisor
    )
  end
end
