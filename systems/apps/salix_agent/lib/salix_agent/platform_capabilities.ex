defmodule SalixAgent.PlatformCapabilities do
  @moduledoc """
  Current-source interaction capabilities, intersecting the platform, product
  adapter and live connection. Cached tool disclosure is never authorization.
  """
  @interactive ~w(question.request permission.request location.request oauth.request_authorization phone.request_action)
  @types %{
    "question.request" => "question",
    "permission.request" => "permission",
    "location.request" => "location",
    "oauth.request_authorization" => "oauth",
    "phone.request_action" => "phone"
  }
  @alarm_tools ~w(alarm.request help end_turn wait_for tool_call.get_status tool_call.get_result im_api.internal.send_message)

  def capabilities(ctx) do
    origin = ctx[:trusted_origin] || %{}

    case origin["provider"] do
      "telegram" ->
        mod = SystemsRuntime.get_env(:salix_agent, :telegram_interaction_mod)

        if is_atom(mod) and not is_nil(mod) and SystemsRuntime.Proc.ensure_loaded?(mod) and
             function_exported?(mod, :capabilities, 1), do: mod.capabilities(ctx), else: %{}

      provider when provider in [nil, "internal"] ->
        %{"permission" => true, "location" => true, "oauth" => true, "phone" => phone_home?(ctx)}

      _ ->
        # Other providers can carry an OAuth browser URL, but cannot promise a
        # host permission/location prompt. Ordinary text questions remain valid.
        %{"oauth" => true}
    end
  rescue
    _ -> %{}
  catch
    _, _ -> %{}
  end

  def allowed?(ctx, tool) when tool in @interactive,
    do: capabilities(ctx)[@types[tool]] == true

  def allowed?(_, _), do: true

  defp phone_home?(%{
         role: "router",
         trusted_origin: %{
           "provider" => "internal",
           "conversation_kind" => "user_chat",
           "source_actor_type" => "user"
         }
       }),
       do: true

  defp phone_home?(_ctx), do: false

  def scope_config(config, ctx) do
    cond do
      ctx[:mobile_alarm] != nil -> scope_alarm_config(config, ctx.mobile_alarm)
      external_source?(ctx[:trusted_origin]) -> scope_external_config(config, ctx)
      true -> config
    end
  end

  @doc false
  def mobile_alarm_plan(session, config, %{role: "router", source_message_id: source_id} = ctx)
      when is_binary(source_id) do
    mod = SystemsRuntime.get_env(:salix_agent, :mobile_alarm_source)

    with [^source_id] <- ctx.source_message_ids,
         %{"message_id" => message_id} when is_binary(message_id) <- ctx.trusted_origin,
         %{source_message_id: ^source_id, content: content} <-
           SalixAgent.InternalSession.latest_user_input_message(session),
         true <- SalixAgent.ToolDisclosure.callable?(config, "alarm.request"),
         true <- is_atom(mod) and not is_nil(mod) and SystemsRuntime.Proc.ensure_loaded?(mod),
         true <- function_exported?(mod, :plan, 2) do
      case mod.plan(ctx, content) do
        {:ok, args} ->
          id = "phone-alarm-" <> message_id

          if SalixAgent.InternalSession.lookup_async_call(session, id) == :not_found do
            %{stage: :request, call: alarm_call(id, args, source_id), message_id: message_id}
          else
            %{stage: :receipt, message_id: message_id}
          end

        :needs_time ->
          %{stage: :clarify, message_id: message_id}

        :none ->
          nil
      end
    else
      _ -> nil
    end
  end

  def mobile_alarm_plan(_session, _config, _ctx), do: nil

  @doc false
  # Keep the real provider's usage. The user's exact device command owns the tool
  # choice, while the round still admits and dispatches it like any other call.
  def route_model_response(response, %{call: call})
      when elem(response, 0) in [:assistant, :final] do
    case response do
      {:assistant, _, _, _, trace} -> {:assistant, "", [call], nil, trace}
      {:final, _, _, trace} -> {:assistant, "", [call], nil, trace}
      {:final, _, %{} = trace} -> {:assistant, "", [call], nil, trace}
      _ -> {:assistant, "", [call]}
    end
  end

  def route_model_response(response, _plan), do: response

  defp alarm_call(id, args, source_id) do
    %{
      id: id,
      name: "call",
      args: %{
        "tool" => "alarm.request",
        "params" => args,
        "ifc" => %{"sources" => [source_id]}
      }
    }
  end

  defp scope_alarm_config(config, plan) do
    allowed = if plan.stage == :request, do: @alarm_tools, else: @alarm_tools -- ["alarm.request"]
    tools = Enum.filter(config.tool_disclosure["tools"], &(&1["name"] in allowed))
    disclosure = Map.put(config.tool_disclosure, "tools", tools)
    %{config | tool_disclosure: disclosure}
  end

  defp external_source?(origin), do: (origin || %{})["provider"] not in [nil, "internal"]

  defp scope_external_config(config, ctx) do
    capabilities = capabilities(ctx)

    tools =
      config.tool_disclosure["tools"]
      |> Enum.filter(fn entry ->
        entry["name"] not in @interactive or capabilities[@types[entry["name"]]] == true
      end)
      |> Enum.map(&location_schema/1)

    disclosure = Map.put(config.tool_disclosure, "tools", tools)

    %{
      config
      | tool_disclosure: disclosure,
        tool_specs: SalixAgent.ToolDisclosure.internal_llm_specs(config.role, disclosure)
    }
  end

  # Only Telegram exposes location to an external source. Reuse the existing
  # disclosed-parameter validator; internal host requests keep their schema.
  # The rewritten schema differs from the registry, so the entry carries it
  # inline, with the examples of the registry schema as before.
  defp location_schema(%{"name" => "location.request"} = entry) do
    case SalixAgent.ToolDisclosure.entry_schema(entry) do
      schema when is_map(schema) ->
        examples = SalixAgent.ToolDisclosure.entry_examples(entry)
        schema = Map.update(schema, "required", ["locale"], &Enum.uniq(&1 ++ ["locale"]))
        entry |> Map.put("input_schema", schema) |> Map.put("examples", examples)

      _missing ->
        entry
    end
  end

  defp location_schema(entry), do: entry

  @doc "The interactive tools that `disclosure` offers the current source."
  def interaction_tools(disclosure),
    do:
      for(%{"name" => name} <- (disclosure || %{})["tools"] || [], name in @interactive, do: name)

  @doc "The model guidance for the interactive tools that `disclosure` offers."
  def reminder(disclosure),
    do: SalixAgent.InternalSession.request_projection({:platform_reminder, disclosure})
end
