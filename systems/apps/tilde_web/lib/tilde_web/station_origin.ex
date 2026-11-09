defmodule TildeWeb.StationOrigin do
  @moduledoc """
  The public origin stations reach the control plane at: `TILDE_STATION_ORIGIN`
  when set, else the origin of the request itself. Stations sign against the
  origin they were enrolled with (the install command's URL), and that is the
  host and scheme their requests arrive with, so the request's own origin
  matches without configuration. Behind a TLS-terminating proxy the scheme
  comes from `x-forwarded-proto`.
  """

  import Plug.Conn

  @spec of(Plug.Conn.t()) :: String.t() | nil
  def of(conn), do: Tilde.Stations.Config.origin(request_origin(conn))

  @doc false
  def request_origin(%Plug.Conn{host: host} = conn) when is_binary(host) and host != "" do
    scheme =
      case get_req_header(conn, "x-forwarded-proto") do
        [proto | _] when proto in ["http", "https"] -> proto
        _ -> to_string(conn.scheme)
      end

    with {:ok, host, port} <- public_host(conn, host),
         true <- Regex.match?(~r/\A[A-Za-z0-9.-]+\z/, host) do
      scheme <> "://" <> host <> port_suffix(conn, scheme, port)
    else
      _ -> nil
    end
  end

  def request_origin(_conn), do: nil

  # A chain that sets the scheme may still serve a non-default public port
  # (a local API on 8081). A forwarded port names it; otherwise the connection's
  # own port does. A proxy that rewrites both sets `x-forwarded-host`, and one
  # that terminates TLS on a default port leaves it out.
  defp public_host(conn, host) do
    case get_req_header(conn, "x-forwarded-host") do
      [value | _] ->
        case parse_host_port(value) do
          {:ok, forwarded_host, port} -> {:ok, forwarded_host, port || forwarded_port(conn)}
          :error -> {:ok, host, nil}
        end

      _ ->
        {:ok, host, forwarded_port(conn) || conn.port}
    end
  end

  defp forwarded_port(conn) do
    case get_req_header(conn, "x-forwarded-port") do
      [value | _] ->
        case Integer.parse(String.trim(value)) do
          {port, ""} when port in 1..65_535 -> port
          _ -> nil
        end

      _ ->
        nil
    end
  end

  # A host and its optional port, from a forwarded header such as
  # "api.example.com:8443".
  defp parse_host_port(value) do
    case Regex.run(~r/\A([A-Za-z0-9.-]+)(?::(\d{1,5}))?\z/, String.trim(value)) do
      [_, host] ->
        {:ok, host, nil}

      [_, host, port] ->
        case Integer.parse(port) do
          {number, ""} when number in 1..65_535 -> {:ok, host, number}
          _ -> :error
        end

      _ ->
        :error
    end
  end

  # A proxy that sets the scheme also owns the public port; only a direct
  # request on a non-default port keeps it.
  defp port_suffix(conn, scheme, forwarded_port) do
    forwarded? = get_req_header(conn, "x-forwarded-proto") != []

    cond do
      is_integer(forwarded_port) and default_port?(scheme, forwarded_port) -> ""
      is_integer(forwarded_port) -> ":#{forwarded_port}"
      forwarded? -> ""
      default_port?(scheme, conn.port) -> ""
      true -> ":#{conn.port}"
    end
  end

  defp default_port?("http", port), do: port == 80
  defp default_port?("https", port), do: port == 443
  defp default_port?(_scheme, _port), do: false
end
