defmodule TildeWeb.StationOriginTest do
  use ExUnit.Case, async: true

  import Plug.Test

  alias TildeWeb.StationOrigin

  test "a direct request keeps its port" do
    conn = conn(:get, "http://127.0.0.1:8081/v1/tilde/dictation")

    assert StationOrigin.request_origin(conn) == "http://127.0.0.1:8081"
  end

  test "a forwarded scheme does not drop the port the request kept" do
    conn =
      conn(:get, "http://127.0.0.1:8081/v1/tilde/dictation")
      |> put_req_header("x-forwarded-proto", "http")

    assert StationOrigin.request_origin(conn) == "http://127.0.0.1:8081"
  end

  test "the forwarded host's port is the public one" do
    conn =
      conn(:get, "http://web:8081/v1/tilde/dictation")
      |> put_req_header("x-forwarded-proto", "https")
      |> put_req_header("x-forwarded-host", "api.example.com:8443")

    assert StationOrigin.request_origin(conn) == "https://api.example.com:8443"
  end

  test "x-forwarded-port names the public port" do
    conn =
      conn(:get, "http://web:8081/v1/tilde/dictation")
      |> put_req_header("x-forwarded-proto", "https")
      |> put_req_header("x-forwarded-host", "api.example.com")
      |> put_req_header("x-forwarded-port", "8443")

    assert StationOrigin.request_origin(conn) == "https://api.example.com:8443"
  end

  test "a forwarded host without a port is the scheme's default" do
    conn =
      conn(:get, "http://web:8081/v1/tilde/dictation")
      |> put_req_header("x-forwarded-proto", "https")
      |> put_req_header("x-forwarded-host", "api.example.com")

    assert StationOrigin.request_origin(conn) == "https://api.example.com"
  end

  test "a default direct port is left out" do
    conn = conn(:get, "http://example.com/v1/tilde/dictation")

    assert StationOrigin.request_origin(conn) == "http://example.com"
  end
end
