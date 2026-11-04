defmodule BridgeForTeams.LoginLinks.Delivery.SMTP do
  @moduledoc """
  Magic-link delivery over the instance's own SMTP server.

  The hosted profile sends magic links through Postmark
  (`BridgeForTeams.LoginLinks.Delivery.Postmark`). A self-hosted instance
  already has SMTP settings for Comma's own login codes (`:comma_core, :mail`,
  generated from `comma.email.smtp`), so this implementation reuses them and
  delivers the same link through `gen_smtp`. Select it with
  `bridge_for_teams.login_link_delivery = "smtp"` in `config.json`; anything
  else keeps the upstream default.
  """

  @behaviour BridgeForTeams.LoginLinks.Delivery

  @impl true
  def configured? do
    mail = mail()
    to_string(Keyword.get(mail, :host, "")) != ""
  end

  @impl true
  def deliver_login_link(email, org_name, url) do
    mail = mail()
    from = from(mail)
    subject = "Sign in to #{org_name} on Bridge For Teams"

    body = """
    Someone requested a sign-in link for #{org_name} on Bridge For Teams using
    this email address.

    Sign in by opening this link (valid for 15 minutes, single use):

    #{url}

    If you did not request this, you can ignore this email — nobody can sign
    in without the link above.
    """

    if Enum.any?([from, email], &String.contains?(&1, ["\r", "\n"])) do
      {:error, :recipient_rejected}
    else
      text_params = %{content_type_params: [{"charset", "utf-8"}]}

      message =
        :mimemail.encode(
          {"multipart", "alternative",
           [{"From", from}, {"To", email}, {"Subject", subject}], %{},
           [{"text", "plain", [], text_params, body}]}
        )

      options = options(mail)

      try do
        case :gen_smtp_client.send_blocking({from, [email], message}, options) do
          receipt when is_binary(receipt) -> :ok
          _ -> {:error, :provider_unavailable}
        end
      rescue
        _ -> {:error, :provider_unavailable}
      catch
        _, _ -> {:error, :provider_unavailable}
      end
    end
  end

  defp mail do
    :comma_core
    |> SystemsRuntime.get_env(:mail, [])
    |> List.wrap()
  end

  defp from(mail) do
    System.get_env("COMMA_MAIL_FROM") || Keyword.get(mail, :from, "no-reply@comma.local")
  end

  defp options(mail) do
    host = Keyword.get(mail, :host, "localhost")
    username = Keyword.get(mail, :username, "")

    tls_options = [
      verify: :verify_peer,
      cacerts: :public_key.cacerts_get(),
      server_name_indication: String.to_charlist(host),
      customize_hostname_check: [match_fun: :public_key.pkix_verify_hostname_match_fun(:https)]
    ]

    options = [
      relay: host,
      port: to_integer(Keyword.get(mail, :port, 1025)),
      retries: 0,
      tls: if(Keyword.get(mail, :ssl, false), do: :never, else: Keyword.get(mail, :tls, :never)),
      ssl: Keyword.get(mail, :ssl, false),
      tls_options: tls_options,
      timeout: 5_000,
      auth: if(username == "", do: :never, else: :always),
      username: username,
      password: Keyword.get(mail, :password, "")
    ]

    if Keyword.get(mail, :ssl, false),
      do: Keyword.put(options, :sockopts, tls_options),
      else: options
  end

  defp to_integer(port) when is_integer(port), do: port
  defp to_integer(port), do: String.to_integer(port)
end
