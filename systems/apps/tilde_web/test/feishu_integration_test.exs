defmodule TildeWeb.FeishuIntegrationTest do
  use SystemsClock.Case, async: false
  import Tilde.WorkspaceTestSupport
  import Plug.Conn
  import Plug.Test

  alias SalixIM.ProviderConnects
  alias SalixStore.{CasRecord, Keys, Repo}

  defmodule MockFeishuAPI do
    @moduledoc false
    import Plug.Conn

    def init(opts), do: opts

    def call(%{request_path: "/open-apis/auth/v3/tenant_access_token/internal"} = conn, _opts) do
      {:ok, body, _conn} = read_body(conn)
      %{"app_secret" => secret} = Jason.decode!(body)

      if secret == "wrong-secret" do
        json(conn, %{"code" => 10_003, "msg" => "invalid app secret"})
      else
        json(conn, %{"code" => 0, "tenant_access_token" => "tenant-token"})
      end
    end

    def call(%{request_path: "/open-apis/bot/v3/info"} = conn, _opts) do
      json(conn, %{"code" => 0, "bot" => %{"open_id" => "ou_test_bot"}})
    end

    def call(conn, _opts), do: json(conn, %{"code" => 0})

    defp json(conn, body) do
      conn
      |> put_resp_content_type("application/json")
      |> send_resp(200, Jason.encode!(body))
    end
  end

  setup_all do
    unless SystemsRuntime.Proc.whereis(BillingCore.Repo), do: start_supervised!(BillingCore.Repo)
    Ecto.Adapters.SQL.Sandbox.mode(BillingCore.Repo, :manual)
    :ok
  end

  setup do
    owner = TildeWeb.TestRepoSandbox.start_owner!(:transaction)
    billing = Ecto.Adapters.SQL.Sandbox.start_owner!(BillingCore.Repo, shared: true)

    keys = [
      {:salix_im, :provider_app_store_mod},
      {:salix_im, :feishu_api_base_url},
      {:salix_im, :public_base_url},
      {:salix_store, :s3_backend}
    ]

    previous = for {app, key} <- keys, do: {app, key, SystemsRuntime.get_env(app, key)}

    on_exit(fn ->
      TildeWeb.TestRepoSandbox.stop_owner(owner)
      Ecto.Adapters.SQL.Sandbox.stop_owner(billing)

      for {app, key, value} <- previous do
        if is_nil(value),
          do: SystemsRuntime.delete_env(app, key),
          else: SystemsRuntime.put_env(app, key, value)
      end
    end)

    if SystemsRuntime.Proc.whereis(SalixStore.S3.Fake),
      do: SalixStore.S3.Fake.reset(),
      else: start_supervised!(SalixStore.S3.Fake)

    SystemsRuntime.put_env(:salix_store, :s3_backend, SalixStore.S3.Fake)
    SystemsRuntime.put_env(:salix_im, :provider_app_store_mod, Salix.Bindings.IMProviderAppStore)

    port =
      SalixIM.TestSupport.BanditServer.start!(fn port ->
        {Bandit, plug: MockFeishuAPI, port: port}
      end)

    SystemsRuntime.put_env(
      :salix_im,
      :feishu_api_base_url,
      "http://127.0.0.1:#{port}/open-apis"
    )

    SystemsRuntime.put_env(:salix_im, :public_base_url, "https://tilde.test")

    {:ok, user} =
      Tilde.Accounts.create_user(%{
        "email" => "feishu-#{SystemsRuntime.Proc.unique_integer([:positive])}@tilde.test"
      })

    workspace =
      user
      |> create_ready_workspace!(%{"name" => "Feishu Test"})
      |> TildeWeb.TestWorkers.with_default_worker!()

    {:ok, session} = Tilde.Accounts.create_session(user["id"])
    %{user: user, workspace: workspace, session: session}
  end

  test "connects a Feishu app, stores its secrets once, and exposes the request address", c do
    path = path(c)
    app_id = "cli_#{System.unique_integer([:positive])}"

    assert api(c.session, :get, path) |> json(200) == %{
             "connection" => nil,
             "app_configured" => false,
             "app_id" => nil,
             "verification_configured" => false
           }

    state =
      api(c.session, :post, path <> "/connect", %{
        "app_id" => app_id,
        "app_secret" => "feishu-secret",
        "verification_token" => "feishu-vtoken",
        "encrypt_key" => "feishu-ekey",
        "app_name" => "Tilde Feishu"
      })
      |> json(201)

    connection = state["connection"]
    assert connection["connection_active"]
    assert connection["app_id"] == app_id
    assert connection["app_name"] == "Tilde Feishu"
    assert connection["bot_open_id"] == "ou_test_bot"

    assert connection["webhook_url"] ==
             "https://tilde.test/v1/im/feishu/events?app_id=#{app_id}"

    assert state["app_configured"]
    assert state["app_id"] == app_id
    assert state["verification_configured"]

    {:ok, refs} = Tilde.FeishuLinks.references(c.workspace["id"])
    assert refs.current == connection["connect_id"]

    {:ok, rec} =
      CasRecord.get(
        Keys.ctl_im_connect(c.workspace["default_group_id"], connection["connect_id"])
      )

    assert rec["provider"] == "feishu"
    assert rec["managed_by"] == "tilde_product"
    assert rec["owner_user_id"] == c.user["id"]
    assert is_nil(rec["disabled_at"])
    refute Map.has_key?(rec, "app_secret")
    refute Map.has_key?(rec, "verification_token")
    refute Map.has_key?(rec, "encrypt_key")

    assert {:ok, app} =
             Salix.Control.Tenants.get_feishu_tenant_app(c.workspace["salix_tenant_id"])

    assert app["app_id"] == app_id
    assert app["app_secret"] == "feishu-secret"
    assert app["verification_token"] == "feishu-vtoken"
    assert app["encrypt_key"] == "feishu-ekey"

    {:ok, %{rows: [[stored_secret, stored_token, stored_key]]}} =
      Repo.query!(
        "SELECT app_secret, verification_token, encrypt_key FROM feishu_tenant_apps WHERE tenant_id = $1",
        [c.workspace["salix_tenant_id"]]
      )

    assert Enum.all?([stored_secret, stored_token, stored_key], &String.starts_with?(&1, "v1."))
    refute stored_secret =~ "feishu-secret"
    refute stored_token =~ "feishu-vtoken"
    refute stored_key =~ "feishu-ekey"

    assert {:ok, active} =
             ProviderConnects.get_active_connect_by_id(
               c.workspace["default_group_id"],
               connection["connect_id"],
               "feishu"
             )

    assert active["status"] == "connected"
  end

  test "reuses the stored secret, keeps the same connect, and requires verification material",
       c do
    path = path(c)
    app_id = "cli_#{System.unique_integer([:positive])}"

    first =
      api(c.session, :post, path <> "/connect", %{
        "app_id" => app_id,
        "app_secret" => "stored-secret",
        "verification_token" => "stored-vtoken"
      })
      |> json(201)

    again = api(c.session, :post, path <> "/connect", %{"app_id" => app_id}) |> json(201)
    assert again["connection"]["connect_id"] == first["connection"]["connect_id"]
    assert again["connection"]["connection_active"]

    :ok =
      ProviderConnects.disable_im_connect(
        c.workspace["salix_tenant_id"],
        c.workspace["default_group_id"],
        first["connection"]["connect_id"]
      )

    recovered = api(c.session, :post, path <> "/connect", %{"app_id" => app_id}) |> json(201)
    assert recovered["connection"]["connect_id"] == first["connection"]["connect_id"]
    assert recovered["connection"]["connection_active"]

    {:ok, other_user} =
      Tilde.Accounts.create_user(%{
        "email" => "feishu-bare-#{SystemsRuntime.Proc.unique_integer([:positive])}@tilde.test"
      })

    other_workspace =
      other_user
      |> create_ready_workspace!(%{"name" => "Bare Feishu"})
      |> TildeWeb.TestWorkers.with_default_worker!()

    {:ok, other_session} = Tilde.Accounts.create_session(other_user["id"])

    other_path = "/v1/tilde/workspaces/#{other_workspace["id"]}/integrations/feishu"

    bare =
      api(other_session, :post, other_path <> "/connect", %{
        "app_id" => "cli_bare_#{System.unique_integer([:positive])}",
        "app_secret" => "bare-secret"
      })

    assert bare.status == 400
    assert Jason.decode!(bare.resp_body)["error"] =~ "Verification Token"
  end

  test "a refused reconnect restores the stored secret and keeps the connection", c do
    path = path(c)
    app_id = "cli_#{System.unique_integer([:positive])}"

    connected =
      api(c.session, :post, path <> "/connect", %{
        "app_id" => app_id,
        "app_secret" => "good-secret",
        "verification_token" => "good-vtoken"
      })
      |> json(201)

    refused =
      api(c.session, :post, path <> "/connect", %{
        "app_id" => app_id,
        "app_secret" => "wrong-secret"
      })

    assert refused.status == 400

    assert {:ok, app} =
             Salix.Control.Tenants.get_feishu_tenant_app(c.workspace["salix_tenant_id"])

    assert app["app_secret"] == "good-secret"

    assert {:ok, active} =
             ProviderConnects.get_active_connect_by_id(
               c.workspace["default_group_id"],
               connected["connection"]["connect_id"],
               "feishu"
             )

    assert is_nil(active["disabled_at"])
  end

  test "disconnect retires the connect, clears the reference, and rejects later events", c do
    path = path(c)
    app_id = "cli_#{System.unique_integer([:positive])}"

    connected =
      api(c.session, :post, path <> "/connect", %{
        "app_id" => app_id,
        "app_secret" => "disconnect-secret",
        "verification_token" => "disconnect-vtoken"
      })
      |> json(201)

    connect_id = connected["connection"]["connect_id"]

    state = api(c.session, :delete, path) |> json(200)

    assert state == %{
             "connection" => nil,
             "app_configured" => false,
             "app_id" => nil,
             "verification_configured" => false
           }

    assert {:error, :not_configured} =
             Salix.Control.Tenants.get_feishu_tenant_app(c.workspace["salix_tenant_id"])

    assert {:error, :not_found} =
             ProviderConnects.get_active_connect_by_id(
               c.workspace["default_group_id"],
               connect_id,
               "feishu"
             )

    {:ok, refs} = Tilde.FeishuLinks.references(c.workspace["id"])
    assert refs.current == nil

    assert {:error, _reason} =
             SalixIM.ProviderHTTP.handle_feishu_request(
               app_id,
               %{
                 "type" => "url_verification",
                 "challenge" => "after-disconnect",
                 "token" => "disconnect-vtoken"
               },
               [],
               Jason.encode!(%{
                 "type" => "url_verification",
                 "challenge" => "after-disconnect",
                 "token" => "disconnect-vtoken"
               })
             )
  end

  test "restricted ops_api session cannot access Feishu integration routes", c do
    {:ok, restricted} =
      Tilde.Accounts.create_session(c.user["id"],
        session_source: "ops_api",
        restricted: true
      )

    path = path(c)
    assert api(restricted, :get, path).status == 403
    assert api(restricted, :post, path <> "/connect", %{"app_id" => "cli_restricted"}).status == 403
    assert api(restricted, :delete, path).status == 403
  end

  defp path(c), do: "/v1/tilde/workspaces/#{c.workspace["id"]}/integrations/feishu"

  defp api(session, method, path, body \\ nil) do
    conn =
      if body,
        do:
          conn(method, path, Jason.encode!(body))
          |> put_req_header("content-type", "application/json"),
        else: conn(method, path)

    conn
    |> put_req_header("authorization", "Bearer #{session["token"]}")
    |> TildeWeb.Router.call(TildeWeb.Router.init([]))
  end

  defp json(conn, status) do
    assert conn.status == status, conn.resp_body
    Jason.decode!(conn.resp_body)
  end
end
