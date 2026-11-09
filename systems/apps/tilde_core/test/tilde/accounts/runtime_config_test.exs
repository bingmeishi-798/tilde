defmodule Tilde.Accounts.RuntimeConfigTest do
  # Every case reads config/runtime.exs as production would. Booting `mix run`
  # costs seconds, so setup_all evaluates all cases in one child VM, applying
  # each case's environment in turn, and the tests assert on its results.
  use SystemsClock.Case, async: false

  @read_config ~S|config = Config.Reader.read!("config/runtime.exs", env: :prod, target: :host)|

  @origins_expression @read_config <>
                        ~S|; IO.puts("TILDE_ORIGINS=" <> Jason.encode!(get_in(config, [:tilde_web, :allowed_origins]))); IO.puts("TILDE_WEB_COOKIE_ORIGIN=" <> get_in(config, [:tilde_web, :web_cookie_origin])); IO.puts("TILDE_ADMIN_COOKIE_ORIGIN=" <> get_in(config, [:tilde_web, :admin_cookie_origin]))|

  @avatar_expression ~S'''
  avatar = get_in(Config.Reader.read!("config/runtime.exs", env: :prod, target: :host), [:tilde_core, :profile_avatar])
  IO.puts("AVATAR_BUCKET=" <> inspect(avatar[:bucket]))
  '''

  @email_expression ~S'''
  config = Config.Reader.read!("config/runtime.exs", env: :prod, target: :host)
  auth = get_in(config, [:tilde_core, :auth])
  mail = get_in(config, [:tilde_core, :mail])
  IO.puts("AUTH_STORE=" <> inspect(auth[:challenge_store]))
  IO.puts("AUTH_DELIVERY=" <> inspect(auth[:email_delivery]))
  IO.puts("AUTH_EXPOSE=" <> inspect(auth[:expose_codes]))
  IO.puts("AUTH_SECRETS_DISTINCT=" <> inspect(auth[:secret] != auth[:rate_limit_secret]))
  IO.puts("MAIL_FROM=" <> mail[:from])
  IO.puts("POSTMARK_CONFIGURED=" <> inspect(is_binary(get_in(config, [:salix_store, :postmark_server_token]))))
  '''

  @trim_expression ~S'''
  auth = get_in(Config.Reader.read!("config/runtime.exs", env: :prod, target: :host), [:tilde_core, :auth])
  IO.puts("AUTH_SECRET_TRIMMED=" <> inspect(auth[:secret] == String.duplicate("s", 32)))
  IO.puts("AUTH_RATE_LIMIT_SECRET_TRIMMED=" <> inspect(auth[:rate_limit_secret] == String.duplicate("r", 32)))
  '''

  @telegram_expression ~S'''
  telegram = get_in(Config.Reader.read!("config/runtime.exs", env: :prod, target: :host), [:tilde_web, :telegram])
  IO.puts("TELEGRAM_ENABLED=" <> inspect(telegram[:enabled]))
  IO.puts("TELEGRAM_BOT=" <> inspect(telegram[:bot_username]))
  IO.puts("TELEGRAM_OIDC=" <> inspect(telegram[:oidc_enabled]))
  IO.puts("TELEGRAM_API_BASE=" <> inspect(telegram[:api_base_url]))
  '''

  @telegram_env [
    {"TILDE_TELEGRAM_ENABLED", "true"},
    {"TILDE_TELEGRAM_BOT_TOKEN", "bot-token"},
    {"TILDE_TELEGRAM_BOT_USERNAME", "@TildeProductBot"},
    {"TILDE_TELEGRAM_PUBLIC_BASE_URL", "https://api.tilde.test"},
    {"TILDE_TELEGRAM_WEBHOOK_SECRET", String.duplicate("s", 32)},
    {"TILDE_TELEGRAM_API_BASE_URL", nil},
    {"TILDE_TELEGRAM_CLIENT_ID", nil},
    {"TILDE_TELEGRAM_CLIENT_SECRET", nil}
  ]

  @invalid_cookie_origins [
    {%{tilde: %{web: %{web_cookie_origin: ["http://127.0.0.1:8080"]}}},
     "tilde.web.web_cookie_origin must be exactly one origin string"},
    {%{tilde: %{web: %{web_cookie_origin: "https://preview.tilde.local"}}},
     "tilde.web.web_cookie_origin must appear exactly once in tilde.web.allowed_origins"},
    {%{tilde: %{web: %{admin_cookie_origin: "http://127.0.0.1:8082/path"}}},
     "tilde.web.admin_cookie_origin contains an invalid origin"},
    {%{tilde: %{web: %{admin_cookie_origin: "http://127.0.0.1:8080"}}},
     "tilde.web.admin_cookie_origin must differ from tilde.web.web_cookie_origin"}
  ]

  @missing_email_auth [
    {%{tilde: %{auth: %{secret: nil}}}, "tilde.auth.secret"},
    {%{email: %{postmark_server_token: nil}}, "email.postmark_server_token"}
  ]

  @weak_auth [
    {%{tilde: %{auth: %{secret: "  " <> String.duplicate("s", 30) <> "  "}}},
     "tilde.auth secrets must each contain at least 32 bytes"},
    {%{
       tilde: %{
         auth: %{
           secret: " #{String.duplicate("s", 32)}",
           rate_limit_secret: "#{String.duplicate("s", 32)}\t"
         }
       }
     }, "tilde.auth.secret and tilde.auth.rate_limit_secret must be different"},
    {%{tilde: %{auth: %{redis_url: "https://redis.example.com"}}},
     "tilde.auth.redis_url must be an absolute redis:// or rediss:// URL"}
  ]

  setup_all do
    dir =
      Path.join(
        System.tmp_dir!(),
        "tilde-runtime-config-#{SystemsRuntime.Proc.unique_integer([:positive])}"
      )

    File.mkdir_p!(dir)
    on_exit(fn -> File.rm_rf!(dir) end)

    %{results: read_runtime_configs(dir, cases(dir))}
  end

  test "production and staging trust only their own product and Admin browser origins", %{
    results: results
  } do
    {production_output, 0} = results.production_origins

    assert production_output =~
             ~S|TILDE_ORIGINS=["http://127.0.0.1:8080","http://127.0.0.1:8082"]|

    assert production_output =~ "TILDE_WEB_COOKIE_ORIGIN=http://127.0.0.1:8080"
    assert production_output =~ "TILDE_ADMIN_COOKIE_ORIGIN=http://127.0.0.1:8082"
    refute production_output =~ "app.localhost"
    refute production_output =~ "admin.localhost"

    {staging_output, 0} = results.staging_origins

    assert staging_output =~
             ~S|TILDE_ORIGINS=["http://127.0.0.1:8080","http://127.0.0.1:8082"]|

    assert staging_output =~ "TILDE_WEB_COOKIE_ORIGIN=http://127.0.0.1:8080"
    assert staging_output =~ "TILDE_ADMIN_COOKIE_ORIGIN=http://127.0.0.1:8082"
  end

  test "production email auth forces Redis and Postmark without code exposure", %{
    results: results
  } do
    {output, 0} = results.production_email

    assert output =~ "AUTH_STORE=Tilde.AuthChallengeStore.Redis"
    assert output =~ "AUTH_DELIVERY=Tilde.EmailDelivery.Postmark"
    assert output =~ "AUTH_EXPOSE=false"
    assert output =~ "AUTH_SECRETS_DISTINCT=true"
    assert output =~ "MAIL_FROM=login@tilde.test"
    assert output =~ "POSTMARK_CONFIGURED=true"
    refute output =~ "runtime-otp-secret"
    refute output =~ "runtime-rate-limit-secret"
    refute output =~ "runtime-postmark-token"
  end

  test "production rejects weak, reused, or malformed auth configuration", %{results: results} do
    for {{_override, expected_error}, index} <- Enum.with_index(@weak_auth) do
      {output, status} = Map.fetch!(results, {:weak_auth, index})
      refute status == 0
      assert output =~ expected_error
    end
  end

  test "selfhost HTTP cookies reject non-loopback origins", %{results: results} do
    {output, status} = results.selfhost_http
    refute status == 0
    assert output =~ "Use HTTPS for remote access"
  end

  defp cases(dir) do
    base = write_runtime_config!(dir)

    staging_avatar =
      write_runtime_config!(dir, %{tilde: %{profile_avatar: %{bucket: "example-avatars-staging"}}})

    missing_database = Path.join(dir, "missing-database.json")

    File.write!(
      missing_database,
      Jason.encode!(%{billing: %{database: %{url: "ecto://unused:unused@localhost/unused"}}})
    )

    telegram = fn overrides, environment ->
      {base,
       tilde_environment: environment,
       expression: @telegram_expression,
       extra_env:
         Enum.map(@telegram_env, fn {key, value} -> {key, Map.get(overrides, key, value)} end)}
    end

    idp = fn environment, issuer ->
      {base,
       tilde_environment: environment,
       extra_env: [{"TILDE_OAUTH_IDP_ENABLED", "true"}, {"TILDE_OAUTH_IDP_ISSUER", issuer}]}
    end

    fixed = %{
      missing_database: {missing_database, tilde_environment: nil},
      production_origins:
        {base, tilde_environment: "production", expression: @origins_expression},
      staging_origins: {base, tilde_environment: "staging", expression: @origins_expression},
      production_avatar:
        {write_runtime_config!(dir, %{tilde: %{profile_avatar: %{bucket: "json-bucket"}}}),
         tilde_environment: "production",
         expression: @avatar_expression,
         extra_env: [{"TILDE_PROFILE_AVATAR_BUCKET", "example-avatars-production"}]},
      production_staging_avatar: {staging_avatar, tilde_environment: "production"},
      missing_avatar:
        {write_runtime_config!(dir, %{tilde: %{profile_avatar: %{bucket: ""}}}),
         tilde_environment: "staging"},
      unknown_environment: {base, tilde_environment: "prod-eu"},
      invalid_allowed_origin:
        {write_runtime_config!(dir, %{
           tilde: %{web: %{allowed_origins: ["http://127.0.0.1:8080/path"]}}
         }), tilde_environment: "production"},
      insecure_production_cookie:
        {base, tilde_environment: "production", session_cookie_secure: "false"},
      broader_allowlist:
        {write_runtime_config!(dir, %{
           tilde: %{
             web: %{
               allowed_origins: [
                 "http://127.0.0.1:8080",
                 "https://preview.tilde.local",
                 "http://127.0.0.1:8082"
               ],
               web_cookie_origin: "https://preview.tilde.local"
             }
           }
         }), tilde_environment: "production", expression: @origins_expression},
      production_email: {base, tilde_environment: "production", expression: @email_expression},
      trimmed_auth:
        {write_runtime_config!(dir, %{
           tilde: %{
             auth: %{
               secret: " \t#{String.duplicate("s", 32)}\n",
               rate_limit_secret: "\n#{String.duplicate("r", 32)} "
             }
           }
         }), tilde_environment: "production", expression: @trim_expression},
      idp_http_production: idp.("production", "http://idp.example.com"),
      idp_userinfo: idp.("production", "https://alice:secret@idp.example.com"),
      idp_https_production: idp.("production", "https://idp.example.com"),
      idp_http_dev: idp.("dev", "http://127.0.0.1:4200"),
      telegram_production: telegram.(%{}, "production"),
      telegram_http_origin:
        telegram.(%{"TILDE_TELEGRAM_PUBLIC_BASE_URL" => "http://api.tilde.test"}, "production"),
      telegram_remote_override:
        telegram.(
          %{"TILDE_TELEGRAM_API_BASE_URL" => "https://telegram-proxy.example.test"},
          "production"
        ),
      production_smtp:
        {write_runtime_config!(dir, %{
           email: %{postmark_server_token: nil},
           tilde: %{
             email: %{
               provider: "smtp",
               smtp: %{host: "smtp.example.com", port: 587, tls: "always"}
             }
           }
         }),
         tilde_environment: "production",
         expression:
           @read_config <>
             ~S|; auth = get_in(config, [:tilde_core, :auth]); IO.inspect({auth[:email_delivery], auth[:expose_codes], get_in(config, [:tilde_core, :mail])[:tls]})|},
      selfhost_http:
        {base,
         tilde_environment: "selfhost",
         session_cookie_secure: "false",
         extra_env: [{"TILDE_PUBLIC_URL", "http://public.example.com"}]}
    }

    [
      {:invalid_cookie_origin, @invalid_cookie_origins},
      {:missing_email_auth, @missing_email_auth},
      {:weak_auth, @weak_auth}
    ]
    |> Enum.flat_map(fn {name, overrides} ->
      overrides
      |> Enum.with_index()
      |> Enum.map(fn {{override, _expected}, index} ->
        {{name, index}, {write_runtime_config!(dir, override), tilde_environment: "production"}}
      end)
    end)
    |> Map.new()
    |> Map.merge(fixed)
  end

  defp write_runtime_config!(dir, extra \\ %{}) do
    path = Path.join(dir, "config-#{SystemsRuntime.Proc.unique_integer([:positive])}.json")

    base = %{
      billing: %{database: %{url: "ecto://unused:unused@localhost/unused"}},
      email: %{postmark_server_token: "runtime-postmark-token"},
      tilde: %{
        database: %{url: "ecto://unused:unused@localhost/unused"},
        auth: %{
          secret: "runtime-otp-secret-0000000000000000",
          rate_limit_secret: "runtime-rate-limit-secret-0000000000",
          redis_url: "redis://127.0.0.1:6379/0"
        },
        email: %{from: "login@tilde.test"},
        profile_avatar: %{bucket: "example-avatars-test"}
      }
    }

    File.write!(path, Jason.encode!(deep_merge(base, extra)))
    path
  end

  defp case_env(config_path, opts) do
    env =
      Keyword.get(opts, :extra_env, []) ++
        [
          {"TILDE_SUBSYSTEMS", "tilde_product"},
          {"TILDE_ENVIRONMENT", Keyword.fetch!(opts, :tilde_environment)},
          {"TILDE_SESSION_COOKIE_SECURE", Keyword.get(opts, :session_cookie_secure)},
          {"SALIX_CONFIG_PATH", config_path}
        ]

    Enum.uniq_by(env, &elem(&1, 0))
  end

  # Evaluates every case in one child VM. Each case sets its environment
  # (nil unsets a variable), evaluates its expression with captured output and
  # restores the environment; a raise is reported as status 1 with its message.
  defp read_runtime_configs(dir, cases) do
    names = Map.keys(cases)

    payload =
      Enum.map(names, fn name ->
        {config_path, opts} = Map.fetch!(cases, name)
        {case_env(config_path, opts), Keyword.get(opts, :expression, @read_config)}
      end)

    input = Path.join(dir, "cases.bin")
    output = Path.join(dir, "results.bin")
    File.write!(input, :erlang.term_to_binary(payload))

    script = """
    set_env = fn env ->
      Enum.each(env, fn
        {key, nil} -> System.delete_env(key)
        {key, value} -> System.put_env(key, value)
      end)
    end

    results =
      #{inspect(input)}
      |> File.read!()
      |> :erlang.binary_to_term()
      |> Enum.map(fn {env, expression} ->
        previous = Enum.map(env, fn {key, _value} -> {key, System.get_env(key)} end)
        set_env.(env)
        {:ok, device} = StringIO.open("")
        leader = Process.group_leader()
        Process.group_leader(self(), device)

        status =
          try do
            Code.eval_string(expression)
            0
          rescue
            error ->
              IO.puts(Exception.format(:error, error, __STACKTRACE__))
              1
          catch
            kind, reason ->
              IO.puts(Exception.format(kind, reason, __STACKTRACE__))
              1
          end

        Process.group_leader(self(), leader)
        {:ok, {_input, captured}} = StringIO.close(device)
        set_env.(previous)
        {captured, status}
      end)

    File.write!(#{inspect(output)}, :erlang.term_to_binary(results))
    """

    {log, status} =
      System.cmd("mix", ["run", "--no-start", "--no-compile", "--no-deps-check", "-e", script],
        cd: Path.expand("../../../../..", __DIR__),
        # Boot with an ordinary production case; each case then applies its own.
        env:
          [{"MIX_ENV", "test"}, {"REDIS_URL", "redis://127.0.0.1:6379/0"}] ++
            Enum.reject(
              apply(&case_env/2, Tuple.to_list(Map.fetch!(cases, :production_origins))),
              &is_nil(elem(&1, 1))
            ),
        stderr_to_stdout: true
      )

    assert status == 0, log

    results = output |> File.read!() |> :erlang.binary_to_term()
    names |> Enum.zip(results) |> Map.new()
  end

  defp deep_merge(left, right) do
    Map.merge(left, right, fn _key, left_value, right_value ->
      if is_map(left_value) and is_map(right_value),
        do: deep_merge(left_value, right_value),
        else: right_value
    end)
  end
end
