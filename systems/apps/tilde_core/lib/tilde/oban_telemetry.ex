defmodule Tilde.ObanTelemetry do
  @moduledoc """
  Low-cardinality telemetry for the Tilde-owned Oban instance.

  Operation state and retry policy remain owned by `Tilde.Operations`; telemetry
  only reports queue outcomes and shutdown recovery signals.
  """

  @handler_id "tilde-oban-telemetry"
  @events [
    [:oban, :job, :stop],
    [:oban, :job, :exception],
    [:oban, :queue, :shutdown]
  ]
  @queues ~w(tilde_external tilde_recommendations tilde_recommendation_control other)
  @states ~w(success failure cancelled discard snoozed exception other)

  def attach do
    case SystemsRuntime.Telemetry.attach_many(
           @handler_id,
           @events,
           &__MODULE__.handle_event/4,
           nil
         ) do
      :ok -> :ok
      {:error, :already_exists} -> :ok
    end
  end

  def handle_event([:oban, :job, event], measurements, %{conf: %{name: Tilde.Oban}} = metadata, _)
      when event in [:stop, :exception] do
    job = metadata.job

    SystemsRuntime.Telemetry.execute(
      [:tilde, :oban, :job, event],
      Map.take(measurements, [:duration, :queue_time]),
      %{
        queue: finite(job.queue, @queues),
        state: finite(metadata[:state] || event, @states)
      }
    )
  end

  def handle_event(
        [:oban, :queue, :shutdown],
        measurements,
        %{conf: %{name: Tilde.Oban}} = metadata,
        _
      ) do
    SystemsRuntime.Telemetry.execute(
      [:tilde, :oban, :queue, :shutdown],
      %{elapsed: measurements[:elapsed] || 0, orphaned: length(metadata[:orphaned] || [])},
      %{queue: finite(metadata[:queue], @queues)}
    )
  end

  def handle_event(_event, _measurements, _metadata, _config), do: :ok

  defp finite(value, allowed) when is_atom(value), do: finite(Atom.to_string(value), allowed)

  defp finite(value, allowed) when is_binary(value),
    do: if(value in allowed, do: value, else: "other")

  defp finite(_value, _allowed), do: "other"
end
