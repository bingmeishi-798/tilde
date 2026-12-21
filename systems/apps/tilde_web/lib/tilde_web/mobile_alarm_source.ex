defmodule TildeWeb.MobileAlarmSource do
  @moduledoc false

  alias SalixIM.ConversationSourceIdentity
  alias Tilde.{Accounts, Workspaces}
  alias Tilde.Salix.Client

  @time "(?<day>今天|明天|后天)?(?<period>凌晨|早上|上午|中午|下午|傍晚|晚上)?" <>
          "(?<hour>[0-9]{1,2})(?::(?<minutes>[0-9]{2})|点(?:(?<half>半)|(?<point>[0-9]{1,2})分?)?)"
  @sentence_end "(?:⏰️?)?[。！!]?$"
  @requests [
    Regex.compile!(
      "^(?:请|麻烦)?(?:帮我|给我)?(?:设置|设|定|添加|加)(?:一个|个)?" <>
        @time <> "的?(?:手机|系统)?闹钟" <> @sentence_end,
      "u"
    ),
    Regex.compile!(
      "^(?:我)?要的是(?:手机|系统)闹钟[，,。]?(?:能)?(?:在)?" <>
        @time <> "(?:手机)?(?:准点|准时)?响铃(?:的那个闹钟)?" <> @sentence_end,
      "u"
    )
  ]

  @doc false
  def plan(ctx, text) when is_binary(text) and byte_size(text) <= 256 do
    with captures when is_map(captures) <-
           explicit_command(text),
         {:ok, _} <- resolve(ctx) do
      case trigger(captures, ctx.trusted_origin) do
        {:ok, time} -> {:ok, %{"trigger_at" => DateTime.to_iso8601(time)}}
        _ -> :needs_time
      end
    else
      _ -> :none
    end
  end

  def plan(_ctx, _text), do: :none

  defp explicit_command(text) when is_binary(text) and byte_size(text) <= 256 do
    normalized =
      text
      |> String.replace(~r/\s+/u, "")
      |> String.replace("：", ":")
      |> String.replace("明早", "明天早上")
      |> String.replace("明晚", "明天晚上")
      |> String.replace("今晚", "今天晚上")

    Enum.find_value(@requests, &Regex.named_captures(&1, normalized))
  end

  defp explicit_command(_text), do: nil

  defp trigger(captures, %{"source_sent_at_ms" => sent_ms, "source_timezone" => zone})
       when is_integer(sent_ms) and is_binary(zone) do
    hour = String.to_integer(captures["hour"])
    minute = Enum.find([captures["minutes"], captures["point"]], &(&1 not in [nil, ""]))
    minute = if captures["half"] == "半", do: 30, else: String.to_integer(minute || "0")

    with {:ok, sent_utc} <- DateTime.from_unix(sent_ms, :millisecond),
         {:ok, sent} <- DateTime.shift_zone(sent_utc, zone),
         {:ok, time} <- Time.new(wall_hour(hour, captures["period"]), minute, 0),
         {:ok, target} <- next_time(sent, time, captures["day"], zone),
         :gt <- DateTime.compare(target, SystemsClock.utc_now()) do
      {:ok, target}
    else
      _ -> :invalid_time
    end
  end

  defp trigger(_captures, _origin), do: :invalid_time

  defp next_time(sent, time, day, zone) do
    offset = %{"明天" => 1, "后天" => 2}[day] || 0
    date = Date.add(DateTime.to_date(sent), offset)

    with {:ok, target} <- DateTime.new(date, time, zone) do
      if day == "" and DateTime.compare(target, sent) != :gt,
        do: DateTime.new(Date.add(date, 1), time, zone),
        else: {:ok, target}
    end
  end

  defp wall_hour(hour, "中午") when hour in 11..14, do: hour
  defp wall_hour(hour, "中午") when hour in 1..2, do: hour + 12

  defp wall_hour(hour, period)
       when period in ["下午", "傍晚", "晚上"] and hour in 1..11,
       do: hour + 12

  defp wall_hour(hour, period)
       when period in ["下午", "傍晚", "晚上"] and hour in 13..23,
       do: hour

  defp wall_hour(12, "下午"), do: 12
  defp wall_hour(12, "凌晨"), do: 0
  defp wall_hour(hour, period) when period in ["凌晨", "早上", "上午"] and hour in 0..11, do: hour
  defp wall_hour(hour, ""), do: hour
  defp wall_hour(_hour, _period), do: -1

  def resolve(
        %{
          role: "router",
          agent_id: agent_id,
          group_id: group_id,
          tenant_id: tenant_id,
          source_message_id: source_id,
          trusted_origin: %{
            "provider" => "internal",
            "agent_group_id" => group_id,
            "conversation_kind" => "user_chat",
            "conversation_id" => conversation_id,
            "source_actor_type" => "user",
            "source_message_id" => source_id,
            "message_id" => message_id
          }
        } = ctx
      )
      when is_binary(source_id) and is_binary(conversation_id) and is_binary(message_id) do
    with {:ok, %{message_id: ^message_id}} <-
           ConversationSourceIdentity.decode(source_id, conversation_id),
         {:ok, %{"salix_tenant_id" => ^tenant_id} = workspace} <-
           Workspaces.get_by_group(group_id),
         {:ok,
          %{"router_conversation_id" => ^conversation_id, "router_agent_id" => ^agent_id} =
            workspace} <- Client.impl().resolve_workspace_scope(workspace),
         {:ok,
          %{
            "actor_type" => "user",
            "user_id" => user_id,
            "metadata" => %{"tilde_user_login" => true}
          } = message} <-
           Client.get_group_conversation_message(workspace, conversation_id, message_id),
         {:ok, user} <- Accounts.get_user(user_id),
         false <- user["kind"] == "guest",
         {:ok, _workspace} <- Workspaces.authorize_group_owner(workspace["id"], group_id, user_id) do
      source = %{
        "conversation_id" => conversation_id,
        "message_id" => message_id,
        "user_id" => user_id
      }

      {:ok, add_android_origin(source, message, ctx.trusted_origin)}
    else
      _ -> {:error, :mobile_alarm_source_unavailable}
    end
  end

  def resolve(_ctx), do: {:error, :mobile_alarm_source_unavailable}

  defp add_android_origin(
         source,
         %{"metadata" => %{"tilde_android_login_id" => login}} = message,
         origin
       )
       when is_binary(login) and login != "" do
    text = command_text(message["content"])
    source = Map.merge(source, %{"android_login_id" => login, "command_text" => text})

    with captures when is_map(captures) <- explicit_command(text),
         {:ok, target} <- trigger(captures, origin) do
      Map.put(source, "explicit_alarm_at", DateTime.to_unix(target, :millisecond))
    else
      _ -> source
    end
  end

  defp add_android_origin(source, _message, _origin), do: source

  defp command_text(text) when is_binary(text), do: text
  defp command_text([%{"type" => "text", "text" => text}]), do: text
  defp command_text(_content), do: nil
end
