defmodule Tilde.OauthIdp.ClientAdminTest do
  # async: false — IdP suites share the KEK in application config.
  use ExUnit.Case, async: false

  alias Boruta.Ecto.Client, as: ClientRecord
  alias Tilde.OauthIdp.ClientAdmin
  alias Tilde.Repo

  @redirect_uri "https://vibe.example.com/callback"

  setup do
    owner = Ecto.Adapters.SQL.Sandbox.start_owner!(Repo, shared: true)
    on_exit(fn -> Ecto.Adapters.SQL.Sandbox.stop_owner(owner) end)
    :ok
  end

  defp create!(attrs \\ %{}) do
    {:ok, client} =
      ClientAdmin.create(
        Map.merge(
          %{"name" => "VibeSketch", "redirect_uris" => [@redirect_uri]},
          attrs
        )
      )

    client
  end

  describe "create/1 policy" do
    test "a confidential client returns its secret exactly once" do
      client = create!(%{"confidential" => true})

      assert is_binary(client["client_secret"])
      assert byte_size(client["client_secret"]) > 20

      record = Repo.get!(ClientRecord, client["id"])
      assert record.token_endpoint_auth_methods == ["client_secret_basic", "client_secret_post"]

      [listed] = ClientAdmin.list()
      refute Map.has_key?(listed, "client_secret")
    end

    test "redirect URIs must be exact https or loopback http" do
      for good <- [
            ["https://vibe.example.com/callback"],
            ["http://127.0.0.1:3000/cb"],
            ["http://[::1]:8080/cb"]
          ] do
        assert {:ok, _client} =
                 ClientAdmin.create(%{"name" => "Callback Test", "redirect_uris" => good})
      end

      for bad <- [
            [],
            nil,
            "https://vibe.example.com/callback",
            ["http://vibe.example.com/callback"],
            ["http://localhost:5173/cb"],
            ["https://vibe.example.com/*"],
            ["https://vibe.example.com/cb#fragment"],
            ["ftp://vibe.example.com/cb"],
            ["not a uri"],
            ["https://" <> String.duplicate("a", 520) <> ".example.com/cb"]
          ] do
        assert {:error, reason} =
                 ClientAdmin.create(%{"name" => "Callback Test", "redirect_uris" => bad})

        assert reason in [:invalid_redirect_uri, :too_many_redirect_uris]
      end

      too_many = for n <- 1..9, do: "https://vibe.example.com/cb#{n}"

      assert {:error, :too_many_redirect_uris} =
               ClientAdmin.create(%{"name" => "Callback Test", "redirect_uris" => too_many})
    end
  end

  describe "typed confidential input" do
  end

  describe "credential log safety" do
    import ExUnit.CaptureLog

    test "create and rotate never emit the secret or private key into logs" do
      {client, log} =
        with_log(fn ->
          create!(%{"confidential" => true})
        end)

      secret = client["client_secret"]
      assert is_binary(secret)
      refute log =~ secret
      refute log =~ "BEGIN PRIVATE KEY"
      refute log =~ "BEGIN RSA PRIVATE KEY"

      {rotated, rotate_log} =
        with_log(fn ->
          {:ok, rotated} = ClientAdmin.rotate_secret(client["id"])
          rotated
        end)

      assert is_binary(rotated["client_secret"])
      refute rotate_log =~ rotated["client_secret"]
      refute rotate_log =~ secret
    end
  end

  describe "rotate_secret/1" do
    test "rotates confidential secrets and returns the new one exactly once" do
      client = create!(%{"confidential" => true})
      old_secret = client["client_secret"]

      {:ok, rotated} = ClientAdmin.rotate_secret(client["id"])
      assert is_binary(rotated["client_secret"])
      assert rotated["client_secret"] != old_secret

      assert Repo.get!(ClientRecord, client["id"]).secret == rotated["client_secret"]
    end
  end

  describe "disable/enable" do
    setup do
      Tilde.OauthIdpTestKeys.install()
      :ok
    end

    test "disable fails client resolution closed, enable restores it" do
      client = create!()

      assert %Boruta.Oauth.Client{} = Tilde.OauthIdp.Clients.get_client(client["id"])

      {:ok, disabled} = ClientAdmin.disable(client["id"])
      assert is_binary(disabled["disabled_at"])
      assert Tilde.OauthIdp.Clients.get_client(client["id"]) == nil

      {:ok, enabled} = ClientAdmin.enable(client["id"])
      assert enabled["disabled_at"] == nil
      assert %Boruta.Oauth.Client{} = Tilde.OauthIdp.Clients.get_client(client["id"])
    end
  end

  describe "human command integration" do
    test "create runs audited with reason, confirmation, and idempotency" do
      {:ok, actor} = Tilde.Accounts.get_or_create_user_by_email("idp-admin@tilde.local")

      attrs = %{
        "name" => "VibeSketch",
        "redirect_uris" => [@redirect_uri],
        "reason" => "onboarding the first hand-picked app",
        "idempotency_key" => "create-vibesketch-1",
        "confirmation" => "create-oauth-client:VibeSketch"
      }

      assert {:ok, client} =
               Tilde.Admin.run_human_command(
                 actor,
                 "create_oauth_client",
                 "oauth_client",
                 "VibeSketch",
                 attrs,
                 "create-oauth-client:VibeSketch",
                 fn _command_id -> Tilde.OauthIdp.ClientAdmin.create(attrs) end
               )

      assert [event] = Repo.all(Tilde.Admin.AuditEvent)
      assert event.action == "create_oauth_client"
      assert event.outcome == "succeeded"
      assert event.reason == "onboarding the first hand-picked app"
      assert is_binary(client["id"])

      # A wrong confirmation is rejected before any state changes.
      assert {:error, :invalid_admin_confirmation} =
               Tilde.Admin.run_human_command(
                 actor,
                 "create_oauth_client",
                 "oauth_client",
                 "Other",
                 %{attrs | "confirmation" => "create-oauth-client:Wrong"},
                 "create-oauth-client:Other",
                 fn _command_id -> raise "must not run" end
               )
    end
  end
end
