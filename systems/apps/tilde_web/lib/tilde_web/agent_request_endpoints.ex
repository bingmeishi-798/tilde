defmodule TildeWeb.AgentRequestEndpoints do
  @moduledoc """
  An Agent's requests to a person in a Tilde Conversation, for the app's
  request cards: `/v1/tilde/groups/:group/conversations/:conversation/requests*`.

  A request is a Capability Request (`SalixAgent.CapabilityRequests`), which
  owns its status, deadline and the winning outcome; these routes read and
  answer the ones a Conversation's Agent raised there (`surface_ref`). A member
  sees connect-account requests when they may read the Conversation. A phone
  alarm request also requires the original user. The Android login that takes
  the request returns its setup receipt.

  Bounds: a read lists only the Conversation's own requests (every pending one
  and the newest finished ones, at most 100 in all); a stream update reads one.
  A store that cannot be read fails the read, never answers with fewer cards.
  """

  require Logger
  require SystemsRuntime.Proc
  import Plug.Conn

  alias SalixAgent.CapabilityRequests

  def list(conn, group_id, conversation_id) do
    with_user(conn, fn user, session ->
      with {:ok, tenant_id} <- scope(user, session, group_id, conversation_id),
           {:ok, data} <- requests(group_id, tenant_id, conversation_id, user, session) do
        json(conn, 200, %{data: data})
      else
        error ->
          error(conn, error)
      end
    end)
  end

  @doc "The Conversation's requests now (`event: snapshot`), then each change (`event: request`)."
  def events(conn, group_id, conversation_id) do
    with_user(conn, fn user, session ->
      with {:ok, tenant_id} <- scope(user, session, group_id, conversation_id),
           :ok <- Phoenix.PubSub.subscribe(SalixWeb.PubSub, CapabilityRequests.topic(group_id)),
           {:ok, data} <- requests(group_id, tenant_id, conversation_id, user, session) do
        conn =
          conn
          |> put_resp_header("cache-control", "no-store")
          |> put_resp_header("x-accel-buffering", "no")
          |> put_resp_content_type("text/event-stream")
          |> send_chunked(200)

        case chunk(conn, event("snapshot", %{data: data})) do
          {:ok, conn} ->
            SystemsClock.send_after(
              SystemsRuntime.Proc.self(),
              :agent_requests_tick,
              heartbeat_ms()
            )

            loop(conn, user, session, {group_id, tenant_id, conversation_id})

          {:error, _} ->
            conn
        end
      else
        error -> error(conn, error)
      end
    end)
  end

  def decline(conn, group_id, conversation_id, request_id),
    do: answer(conn, group_id, conversation_id, request_id, :decline)

  def claim_alarm(conn, group_id, conversation_id, request_id),
    do: answer(conn, group_id, conversation_id, request_id, :claim)

  def complete_alarm(conn, group_id, conversation_id, request_id) do
    case Map.get(conn.body_params, "outcome", "scheduled") do
      "scheduled" -> answer(conn, group_id, conversation_id, request_id, :complete)
      "clock_handoff" -> answer(conn, group_id, conversation_id, request_id, :clock_handoff)
      _ -> error(conn, {:error, {:bad_request, "Unknown alarm outcome."}})
    end
  end

  def claim_mobile(conn, group_id, conversation_id, request_id),
    do: answer(conn, group_id, conversation_id, request_id, :claim_mobile)

  def complete_mobile(conn, group_id, conversation_id, request_id) do
    body = conn.body_params

    answer(
      conn,
      group_id,
      conversation_id,
      request_id,
      {:complete, body["outcome"], body["item_id"]}
    )
  end

  defp answer(conn, group_id, conversation_id, request_id, action) do
    with_user(conn, fn user, session ->
      with {:ok, tenant_id} <- scope(user, session, group_id, conversation_id),
           {:ok, request} <- CapabilityRequests.get(group_id, request_id, tenant_id),
           true <- shown_in?(request, conversation_id, user, session) || {:error, :not_found},
           {:ok, updated} <- answer_request(request, user, session, action) do
        json(conn, 200, project_answer(updated, session))
      else
        error -> error(conn, error)
      end
    end)
  end

  defp project_answer({updated, execute}, session),
    do: Map.put(project(updated, session), "execute", execute)

  defp project_answer(updated, session), do: project(updated, session)

  defp answer_request(
         %{"request_type" => "oauth_authorization"} = request,
         _user,
         _session,
         :decline
       ) do
    CapabilityRequests.decline_oauth_authorization(
      request["group_id"],
      request["request_id"],
      request["tenant_id"]
    )
  end

  defp answer_request(%{"request_type" => "mobile_alarm"} = request, user, session, action) do
    if action == :decline or session["client_kind"] == "android" do
      CapabilityRequests.answer_mobile_alarm(request, user["id"], session["id"], action)
    else
      {:error, :forbidden}
    end
  end

  defp answer_request(
         %{"request_type" => "mobile_action"} = request,
         user,
         session,
         :claim_mobile
       ) do
    if session["client_kind"] == "android" do
      with {:ok, updated, execute} <-
             CapabilityRequests.claim_mobile_action(request, user["id"], session["id"]),
           do: {:ok, {updated, execute}}
    else
      {:error, :forbidden}
    end
  end

  defp answer_request(%{"request_type" => "mobile_action"} = request, user, session, action) do
    if action == :decline or session["client_kind"] == "android" do
      CapabilityRequests.answer_mobile_action(request, user["id"], session["id"], action)
    else
      {:error, :forbidden}
    end
  end

  defp answer_request(_request, _user, _session, _action), do: {:error, :not_found}

  defp loop(conn, user, session, {group_id, tenant_id, conversation_id} = scope) do
    SystemsRuntime.Proc.receive do
      {:capability_request_event, ^group_id, request_id} ->
        with {:ok, request} <- CapabilityRequests.get(group_id, request_id, tenant_id),
             true <- shown_in?(request, conversation_id, user, session) do
          case chunk(conn, event("request", project(request, session))) do
            {:ok, conn} -> loop(conn, user, session, scope)
            {:error, _} -> conn
          end
        else
          _ -> loop(conn, user, session, scope)
        end

      # A timer, not quiet time, drives the recheck: steady event traffic
      # cannot postpone it.
      :agent_requests_tick ->
        with {:ok, ^tenant_id} <-
               scope(user, session, group_id, conversation_id),
             {:ok, _user, _session} <- Tilde.Accounts.resolve_session_id(session["id"]),
             {:ok, conn} <- chunk(conn, ": heartbeat\n\n") do
          SystemsClock.send_after(
            SystemsRuntime.Proc.self(),
            :agent_requests_tick,
            heartbeat_ms()
          )

          loop(conn, user, session, scope)
        else
          _ -> conn
        end

      _other ->
        loop(conn, user, session, scope)
    end
  end

  defp scope(user, session, group_id, conversation_id) do
    case Tilde.Conversations.authorize_read(user, session, group_id, conversation_id) do
      {:ok, %{"salix_tenant_id" => tenant_id}} when is_binary(tenant_id) -> {:ok, tenant_id}
      {:ok, _workspace} -> {:error, :not_found}
      error -> error
    end
  end

  defp requests(group_id, tenant_id, conversation_id, user, session) do
    with {:ok, records} <-
           CapabilityRequests.list_conversation(group_id, tenant_id, conversation_id) do
      {:ok,
       records
       |> Enum.filter(&shown_in?(&1, conversation_id, user, session))
       |> Enum.map(&project(&1, session))}
    end
  end

  # A card shows the requests the Conversation's Agent raised there, of the kinds the app draws.
  defp shown_in?(
         %{
           "request_type" => "oauth_authorization",
           "surface_kind" => "conversation",
           "surface_ref" => %{"conversation_id" => conversation_id}
         },
         conversation_id,
         _user,
         _session
       ),
       do: true

  defp shown_in?(
         %{
           "request_type" => type,
           "surface_kind" => "conversation",
           "surface_ref" => %{"conversation_id" => conversation_id, "user_id" => user_id}
         },
         conversation_id,
         %{"id" => user_id} = user,
         session
       )
       when type in ["mobile_alarm", "mobile_action"],
       do: Tilde.Accounts.user_login?(user, session)

  defp shown_in?(_request, _conversation_id, _user, _session), do: false

  # What a card needs, without the tenant, session, Agent and tool call it came from.
  defp project(request, session) do
    response = request["response_payload"] || %{}
    status = status(request)

    %{
      "id" => request["request_id"],
      "type" => request["request_type"],
      "status" => status,
      "outcome" => outcome(status, response),
      "expires_at" => request["expires_at"],
      "created_at" => request["created_at"],
      "updated_at" => request["updated_at"],
      "conversation_id" => get_in(request, ["surface_ref", "conversation_id"]),
      "source_message_id" => get_in(request, ["surface_ref", "message_id"])
    }
    |> project_payload(request, status, response, session)
  end

  defp project_payload(
         card,
         %{"request_type" => "oauth_authorization"} = request,
         status,
         response,
         _session
       ) do
    oauth = get_in(request, ["request_payload", "oauth_authorization"]) || %{}

    payload =
      %{
        "provider" => oauth["provider"],
        "alias" => oauth["alias"],
        "reason" => oauth["reason"],
        "scopes" => List.wrap(oauth["scopes"])
      }
      # The page to authorize on matters only while the request waits.
      |> put_present("authorization_url", status == "pending" && oauth["authorization_url"])
      |> put_present("account", response["provider_account_name"])

    Map.put(card, "oauth", payload)
  end

  defp project_payload(
         card,
         %{"request_type" => "mobile_alarm"} = request,
         _status,
         _response,
         session
       ) do
    alarm = get_in(request, ["request_payload", "mobile_alarm"])
    session_id = session["id"]

    Map.put(card, "alarm", %{
      "trigger_at" => alarm["trigger_at"],
      "label" => alarm["label"],
      "can_set" =>
        session["client_kind"] == "android" and
          CapabilityRequests.mobile_alarm_claimable?(request, session_id),
      "claimed_here" => is_binary(session_id) and session_id == request["alarm_claim_session_id"],
      "auto_run" => android_auto_run?(request, session)
    })
  end

  defp project_payload(
         card,
         %{"request_type" => "mobile_action"} = request,
         _status,
         _response,
         session
       ) do
    action = get_in(request, ["request_payload", "mobile_action"])
    session_id = session["id"]

    Map.put(
      card,
      "mobile",
      Map.merge(action, %{
        "can_run" =>
          session["client_kind"] == "android" and
            CapabilityRequests.mobile_action_claimable?(request, session_id),
        "claimed_here" =>
          is_binary(session_id) and session_id == request["mobile_claim_session_id"],
        "auto_run" => android_auto_run?(request, session)
      })
    )
  end

  defp android_auto_run?(request, session),
    do:
      session["client_kind"] == "android" and
        CapabilityRequests.phone_auto_run?(request, session["id"])

  # A pending request past its deadline has expired, though nothing settled it yet.
  defp status(%{"status" => "pending", "expires_at" => expires_at})
       when is_integer(expires_at) do
    if SystemsClock.system_time(:second) >= expires_at, do: "expired", else: "pending"
  end

  defp status(%{"status" => status}) when is_binary(status), do: status
  defp status(_request), do: "pending"

  defp outcome("completed", %{"status" => "connected"}), do: "connected"
  defp outcome("completed", %{"status" => "declined"}), do: "declined"
  defp outcome("completed", %{"status" => "scheduled"}), do: "scheduled"
  defp outcome("completed", %{"status" => "clock_handoff"}), do: "clock_handoff"
  defp outcome("completed", %{"status" => "confirmed"}), do: "connected"

  defp outcome("completed", %{"status" => status})
       when status in ~w(created opened unavailable unknown), do: status

  defp outcome(_status, _response), do: nil

  defp put_present(map, key, value) when is_binary(value) and value != "",
    do: Map.put(map, key, value)

  defp put_present(map, _key, _value), do: map

  defp event(name, data), do: "event: #{name}\ndata: #{Jason.encode!(data)}\n\n"

  defp heartbeat_ms,
    do: SystemsRuntime.get_env(:tilde_web, :agent_requests_heartbeat_ms, 25_000)

  defp with_user(conn, fun) do
    case conn.assigns do
      %{tilde_user: user, tilde_session: session} when is_map(user) and is_map(session) ->
        fun.(user, session)

      _ ->
        json(conn, 401, %{error: "unauthorized"})
    end
  end

  defp error(conn, {:error, :not_found}), do: json(conn, 404, %{error: "not_found"})
  defp error(conn, {:error, :forbidden}), do: json(conn, 403, %{error: "forbidden"})

  defp error(conn, {:error, {:bad_request, message}}) when is_binary(message),
    do: json(conn, 400, %{error: "bad_request", message: message})

  defp error(conn, {:error, {:conflict, _}}), do: json(conn, 409, %{error: "conflict"})

  defp error(conn, reason) do
    Logger.info("agent request route failed: #{inspect(reason) |> String.slice(0, 300)}")
    json(conn, 503, %{error: "temporarily_unavailable"})
  end

  defp json(conn, status, body) do
    conn
    |> put_resp_content_type("application/json")
    |> send_resp(status, Jason.encode!(body))
  end
end
