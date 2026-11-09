defmodule TildeWeb.PubSubNotifier do
  @moduledoc """
  Bridges Salix runtime stream hints onto the Tilde product PubSub.
  """
  @behaviour SalixAgent.Notifier

  @impl true
  def notify(agent_id, event) do
    Phoenix.PubSub.broadcast(
      pubsub_server(),
      topic(agent_id),
      {:salix_agent_event, agent_id, event}
    )

    :ok
  end

  def topic(agent_id), do: "agent:" <> agent_id

  defp pubsub_server do
    SystemsRuntime.get_env(:tilde_core, :pubsub_server, TildeWeb.PubSub)
  end
end
