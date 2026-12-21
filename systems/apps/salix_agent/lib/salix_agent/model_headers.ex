defmodule SalixAgent.ModelHeaders do
  @moduledoc """
  Request headers a person sets on a model connection.

  Headers are configuration, not identity: the endpoint, protocol and key
  decide how a Profile authenticates. Headers that would replace or conflict
  with those are refused, as are control characters that could split a
  request.
  """

  @max_count 32
  @max_name 128
  @max_value 4_096
  @max_total 16_384
  @name_pattern ~r/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
  @reserved ~w(
    accept-encoding anthropic-version authorization connection content-encoding
    content-length content-type host proxy-authorization transfer-encoding
    x-api-key x-opencode-session
  )

  @type t :: %{optional(String.t()) => String.t()}

  @spec normalize(term()) :: {:ok, t()} | {:error, :invalid_input}
  def normalize(nil), do: {:ok, %{}}

  def normalize(headers) when is_map(headers) and map_size(headers) <= @max_count do
    entries = Enum.to_list(headers)

    valid =
      Enum.all?(entries, fn
        {name, value} -> name?(name) and value?(value)
        _ -> false
      end) and
        entries
        |> Enum.map(fn {name, _value} -> String.downcase(name) end)
        |> Enum.all?(&(&1 not in @reserved)) and
        entries
        |> Enum.reduce(0, fn {name, value}, total ->
          total + byte_size(name) + byte_size(value)
        end)
        |> then(&(&1 <= @max_total))

    if valid, do: {:ok, Map.new(entries)}, else: {:error, :invalid_input}
  end

  def normalize(_headers), do: {:error, :invalid_input}

  @doc "The names a Profile reports; values stay in its encrypted credentials."
  @spec names(t()) :: [String.t()]
  def names(headers) when is_map(headers), do: headers |> Map.keys() |> Enum.sort()
  def names(_headers), do: []

  @doc "The headers as request tuples, after custom headers."
  @spec tuples(t()) :: [{String.t(), String.t()}]
  def tuples(headers) when is_map(headers), do: Map.to_list(headers)
  def tuples(_headers), do: []

  @doc "Merge custom headers over the ones a route already carries."
  @spec merge(t(), t()) :: t()
  def merge(base, extra) when is_map(base) and is_map(extra), do: Map.merge(base, extra)
  def merge(base, _extra) when is_map(base), do: base
  def merge(_base, extra) when is_map(extra), do: extra

  defp name?(name) when is_binary(name) and byte_size(name) in 1..@max_name,
    do: Regex.match?(@name_pattern, name)

  defp name?(_name), do: false

  defp value?(value) when is_binary(value) and byte_size(value) <= @max_value,
    do: not Regex.match?(~r/[\x00-\x08\x0a-\x1f\x7f]/, value)

  defp value?(_value), do: false
end
