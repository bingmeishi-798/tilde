defmodule SystemsObservability.RouterTest do
  use SystemsClock.Case, async: false
  import Plug.Test

  test "metrics endpoint is internal and predictable" do
    TildeProduct.Telemetry.emit_backlog_sample(:tilde_external, 1, 0)
    conn = SystemsObservability.Router.call(conn(:get, "/metrics"), [])
    assert conn.status == 200
    assert conn.resp_body =~ ~s(tilde_product_backlog_depth{queue="tilde_external"} 1)
  end

  test "other paths do not expose an application surface" do
    assert SystemsObservability.Router.call(conn(:get, "/health"), []).status == 404
  end
end
