defmodule TildeSherpaAsr.Socket do
  @moduledoc false
  @behaviour WebSockex

  @impl true
  def handle_connect(_connection, state) do
    send(state.owner, {:tilde_sherpa, :connected})
    {:ok, state}
  end

  @impl true
  def handle_frame({:text, text}, state) do
    case Jason.decode(text) do
      {:ok, payload} -> send(state.owner, {:tilde_sherpa, payload})
      _invalid -> :ok
    end

    {:ok, state}
  end

  def handle_frame(_frame, state), do: {:ok, state}

  @impl true
  def handle_disconnect(%{reason: reason}, state) do
    send(state.owner, {:tilde_sherpa, {:closed, reason}})
    {:ok, state}
  end

  @impl true
  def handle_cast(:stop, state), do: {:close, state}

  @impl true
  def handle_ping(_frame, state), do: {:ok, state}

  @impl true
  def handle_pong(_frame, state), do: {:ok, state}

  @impl true
  def handle_info(_message, state), do: {:ok, state}

  @impl true
  def code_change(_old_version, state, _extra), do: {:ok, state}

  @impl true
  def terminate(_reason, _state), do: :ok
end
