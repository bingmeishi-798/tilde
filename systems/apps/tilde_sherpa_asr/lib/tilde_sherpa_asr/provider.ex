defmodule TildeSherpaAsr.Provider do
  @moduledoc """
  Live dictation through a local sherpa-onnx streaming server.

  One `recognize/3` call opens one WebSocket for one speech segment. The
  segment's 16 kHz mono s16le chunks go up as they arrive; the server answers
  `partial` frames with the words so far and one `final` at `end`.
  """

  @behaviour SalixMeetNative.ASR.Provider

  alias TildeSherpaAsr.Socket

  @default_url "ws://asr:8000/v1/stream"
  @connect_timeout_ms 5_000
  @final_timeout_ms 10_000

  @impl true
  def name, do: "sherpa-onnx-streaming"

  @impl true
  def retryable?(:unavailable), do: true
  def retryable?(reason) when reason in [:closed, :timeout, :econnrefused, :nxdomain], do: true
  def retryable?(%WebSockex.ConnError{}), do: true
  def retryable?(_reason), do: false

  @impl true
  def recognize(audio, emit, config) do
    url = stream_url(config)

    case WebSockex.start_link(url, Socket, %{owner: self()}, handle_initial_conn_failure: true) do
      {:ok, socket} ->
        try do
          with :ok <- await_connection(socket) do
            run(socket, audio, emit)
          end
        after
          WebSockex.cast(socket, :stop)
        end

      {:error, reason} ->
        {:error, reason}
    end
  end

  defp run(socket, audio, emit) do
    initial = %{bytes: 0, last: ""}

    case Enum.reduce_while(audio, {:ok, initial}, fn chunk, {:ok, state} ->
           case WebSockex.send_frame(socket, {:binary, chunk}) do
             :ok ->
               state = %{state | bytes: state.bytes + byte_size(chunk)}

               case drain(emit, state) do
                 {:cont, state} -> {:cont, {:ok, state}}
                 {:final, text, state} -> {:halt, {:final, text, state}}
                 {:error, reason, state} -> {:halt, {:error, reason, state}}
               end

             {:error, reason} ->
               {:halt, {:error, reason, state}}
           end
         end) do
      {:ok, state} ->
        case WebSockex.send_frame(socket, {:text, ~s({"type":"end"})}) do
          :ok -> await_final(socket, emit, state)
          {:error, reason} -> failed(emit, state, reason)
        end

      {:final, text, state} ->
        emit_final(emit, text, state)
        :ok

      {:error, reason, state} ->
        failed(emit, state, reason)
    end
  end

  defp await_connection(socket) do
    receive do
      {:tilde_sherpa, :connected} -> :ok
      {:tilde_sherpa, {:closed, reason}} -> {:error, reason}
      {:tilde_sherpa, %{"type" => "error", "message" => message}} -> {:error, message}
    after
      @connect_timeout_ms ->
        WebSockex.cast(socket, :stop)
        {:error, :timeout}
    end
  end

  defp await_final(socket, emit, state, deadline \\ nil) do
    deadline = deadline || System.monotonic_time(:millisecond) + @final_timeout_ms
    remaining = max(deadline - System.monotonic_time(:millisecond), 0)

    receive do
      {:tilde_sherpa, %{"type" => "partial", "text" => text}} when is_binary(text) ->
        emit_partial(emit, text, state)
        await_final(socket, emit, %{state | last: text}, deadline)

      {:tilde_sherpa, %{"type" => "final", "text" => text}} when is_binary(text) ->
        emit_final(emit, text, state)
        :ok

      {:tilde_sherpa, %{"type" => "error", "message" => message}} ->
        failed(emit, state, message)

      {:tilde_sherpa, {:closed, reason}} ->
        failed(emit, state, reason)
    after
      remaining ->
        failed(emit, state, :timeout)
    end
  end

  defp drain(emit, state) do
    receive do
      {:tilde_sherpa, %{"type" => "partial", "text" => text}} when is_binary(text) ->
        emit_partial(emit, text, state)
        {:cont, %{state | last: text}}

      {:tilde_sherpa, %{"type" => "final", "text" => text}} when is_binary(text) ->
        {:final, text, state}

      {:tilde_sherpa, %{"type" => "error", "message" => message}} ->
        {:error, message, state}

      {:tilde_sherpa, {:closed, reason}} ->
        {:error, reason, state}
    after
      0 -> {:cont, state}
    end
  end

  defp failed(emit, state, reason) do
    if String.trim(state.last) == "" do
      {:error, reason}
    else
      emit_final(emit, state.last, state)
      :ok
    end
  end

  defp emit_partial(emit, text, state) do
    emit.(%{text: text, start_ms: 0, end_ms: elapsed_ms(state), final: false})
  end

  defp emit_final(emit, text, state) do
    emit.(%{
      text: String.trim(text),
      start_ms: 0,
      end_ms: elapsed_ms(state),
      final: true
    })
  end

  defp elapsed_ms(state), do: div(div(state.bytes, 2) * 1_000, 16_000)

  defp stream_url(config) do
    base = setting(config, "url", @default_url)
    language = setting(config, "language", "zh-en")
    query = URI.encode_query(%{"language" => language})
    if String.contains?(base, "?"), do: base <> "&" <> query, else: base <> "?" <> query
  end

  defp setting(config, key, default) do
    Map.get(config, key) || Map.get(config, String.to_atom(key)) || default
  end
end
