defmodule SalixAgent.MobileActions do
  @moduledoc false

  @destinations ~w(taobao_orders taobao_search railway_tickets)
  @actions ~w(calendar.create_event google_tasks.create service.open)
  @command ~r/\A(?:请|麻烦|please)?(?:帮我|给我)?(?:在(?:手机(?:上|里)?|(?:手机|系统)?日历(?:里|中|上)?|googletasks(?:里|中|上)?|谷歌任务(?:里|中|上)?|淘宝(?:里|上)?))?(?:帮我|给我)?(?<verb>打开|查看|查找|查|搜索|搜|添加|创建|新建|记下|新增|加|买|订|open|find|check|search|add|create|book|buy)(?<details>.+)\z/u
  @non_command ~r/[?？]|不要|不用|不能|别|如果|假设|比如|举例|如何|怎么|示例|\b(?:would|could|can you|do not|don't|how to)\b/iu
  @iso_timestamp ~S"\d{4}-\d{2}-\d{2}t\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}:\d{2})"
  @event_fields Regex.compile!(
                  "\\A(?:一个|一条|个)?(?:日程|事件)?[:：]?(?<title>.+?)[,，]?(?:从|from)?" <>
                    "(?<start>#{@iso_timestamp})(?:到|至|to|–)(?<end>#{@iso_timestamp})[。！!]?\\z",
                  "u"
                )
  @task_fields ~r/\A(?:(?:到|在|to)?(?:googletasks|谷歌任务)(?:里|中|上)?)?(?:一个|一条|个)?(?:待办事项|待办|任务)?[:：]?(?<title>.+?)(?:[,，]?(?:截止(?:日期)?|到期(?:日期)?|due(?:date)?)[:：]?(?<due>\d{4}-\d{2}-\d{2}))?[。！!]?\z/u
  @taobao_search_fields ~r/\A(?:(?:在|on)?(?:淘宝(?:上|里)?|taobao))?(?:搜索|搜|买|购物|for)?(?<query>.*?)[。！!]?\z/u
  @create_verbs ~w(添加 创建 新建 记下 新增 加 add create)
  @open_verbs ~w(打开 查看 查找 查 open find check)

  def schema do
    %{
      "type" => "object",
      "properties" => %{
        "action" => %{"type" => "string", "enum" => @actions},
        "title" => %{"type" => "string", "maxLength" => 160},
        "start_at" => %{
          "type" => "string",
          "description" => "Calendar start as RFC3339 with an offset."
        },
        "end_at" => %{
          "type" => "string",
          "description" => "Calendar end as RFC3339 with an offset."
        },
        "due" => %{
          "type" => "string",
          "description" => "Optional Google Tasks due date as YYYY-MM-DD."
        },
        "destination" => %{"type" => "string", "enum" => @destinations},
        "query" => %{
          "type" => "string",
          "maxLength" => 100,
          "description" => "Optional Taobao search text."
        }
      },
      "required" => ["action"],
      "additionalProperties" => false
    }
  end

  def validate(%{"action" => "calendar.create_event"} = args) do
    with {:ok, title} <- short_text(args["title"], 160),
         {:ok, start_at} <- instant(args["start_at"]),
         {:ok, end_at} <- instant(args["end_at"]),
         true <- start_at < end_at do
      {:ok,
       %{"action" => args["action"], "title" => title, "start_at" => start_at, "end_at" => end_at}}
    else
      _ -> {:error, "Calendar needs a title and end after start, with both times in RFC3339."}
    end
  end

  def validate(%{"action" => "google_tasks.create"} = args) do
    with {:ok, title} <- short_text(args["title"], 160),
         {:ok, due} <- due_date(args["due"]) do
      {:ok, put_optional(%{"action" => args["action"], "title" => title}, "due", due)}
    else
      _ -> {:error, "Google Tasks needs a title. The optional due date must be YYYY-MM-DD."}
    end
  end

  def validate(%{"action" => "service.open", "destination" => destination} = args)
      when destination in @destinations do
    case search_query(destination, args["query"]) do
      {:ok, query} ->
        {:ok, put_optional(Map.take(args, ["action", "destination"]), "query", query)}

      :error ->
        {:error, "Only a Taobao search can include search text."}
    end
  end

  def validate(_args),
    do: {:error, "Choose a supported phone action and, if needed, its destination."}

  # Consent to an automatic effect comes from the current plain user input.
  # Inferred details may be offered in a card for the user to review.
  def automatic?(action, text) when is_binary(text) and byte_size(text) in 1..1_000 do
    command = compact_text(text)

    with false <- Regex.match?(@non_command, text),
         %{"verb" => verb, "details" => details} <- Regex.named_captures(@command, command) do
      matches_command?(action, verb, details, command)
    else
      _ -> false
    end
  end

  def automatic?(_action, _text), do: false

  defp matches_command?(%{"action" => "calendar.create_event"} = action, verb, details, command) do
    with true <- verb in @create_verbs and String.contains?(command, ["日历", "calendar"]),
         %{"title" => title, "start" => from, "end" => to} <-
           Regex.named_captures(@event_fields, details) do
      text_field_matches?(title, action["title"]) and
        instant(String.upcase(from)) == {:ok, action["start_at"]} and
        instant(String.upcase(to)) == {:ok, action["end_at"]}
    else
      _ -> false
    end
  end

  defp matches_command?(%{"action" => "google_tasks.create"} = action, verb, details, command) do
    with true <- verb in @create_verbs and String.contains?(command, ["googletasks", "谷歌任务"]),
         %{"title" => title, "due" => due} <- Regex.named_captures(@task_fields, details) do
      text_field_matches?(title, action["title"]) and
        if(due == "", do: nil, else: due) == action["due"]
    else
      _ -> false
    end
  end

  defp matches_command?(
         %{"action" => "service.open", "destination" => "taobao_orders"},
         verb,
         _details,
         command
       ),
       do: verb in @open_verbs and taobao?(command) and order_topic?(command)

  defp matches_command?(
         %{"action" => "service.open", "destination" => "taobao_search"} = action,
         verb,
         details,
         command
       ) do
    with true <-
           verb in (@open_verbs ++ ~w(搜索 搜 买 search buy)) and taobao?(command) and
             not order_topic?(command),
         %{"query" => query} <- Regex.named_captures(@taobao_search_fields, details) do
      text_field_matches?(query, action["query"])
    else
      _ -> false
    end
  end

  defp matches_command?(
         %{"action" => "service.open", "destination" => "railway_tickets"},
         verb,
         _details,
         command
       ),
       do:
         verb in (@open_verbs ++ ~w(买 订 book buy)) and
           String.contains?(command, ["12306", "火车票", "高铁票", "trainticket"])

  defp matches_command?(_action, _verb, _details, _command), do: false

  defp taobao?(command), do: String.contains?(command, ["淘宝", "taobao"])

  defp order_topic?(command),
    do: String.contains?(command, ["订单", "物流", "orders", "orderhistory"])

  defp text_field_matches?("", nil), do: true

  defp text_field_matches?(supplied, expected) when is_binary(expected) do
    String.replace(supplied, ~r/\A["「『]|["」』]\z/u, "") == compact_text(expected)
  end

  defp text_field_matches?(_supplied, _expected), do: false

  defp compact_text(text),
    do: text |> String.normalize(:nfkc) |> String.downcase() |> String.replace(~r/\s+/u, "")

  def receipt(%{"action" => action} = input, outcome, item_id) when action in @actions do
    case {action, outcome, item_id} do
      {"service.open", "opened", nil} ->
        {:ok, %{"status" => "opened", "action" => action, "destination" => input["destination"]}}

      {"calendar.create_event", "created", id} when is_binary(id) and byte_size(id) in 1..20 ->
        if Regex.match?(~r/\A[1-9][0-9]*\z/, id), do: created(action, id), else: invalid_receipt()

      {"google_tasks.create", "created", id} when is_binary(id) and byte_size(id) in 1..512 ->
        if Regex.match?(~r/\A[A-Za-z0-9_-]+\z/, id),
          do: created(action, id),
          else: invalid_receipt()

      {_, status, nil} when status in ~w(declined unavailable unknown) ->
        {:ok, %{"status" => status, "action" => action}}

      _ ->
        invalid_receipt()
    end
  end

  def receipt(_input, _outcome, _item_id), do: invalid_receipt()

  defp created(action, id),
    do: {:ok, %{"status" => "created", "action" => action, "item_id" => id}}

  defp invalid_receipt, do: {:error, {:bad_request, "Invalid receipt for this phone action."}}

  defp instant(value) when is_binary(value) and byte_size(value) <= 40 do
    with {:ok, dt, _offset} <- DateTime.from_iso8601(value),
         millis when millis > 0 <- DateTime.to_unix(dt, :millisecond),
         do: {:ok, millis}
  end

  defp instant(_value), do: :error

  defp due_date(nil), do: {:ok, nil}

  defp due_date(value) when is_binary(value) and byte_size(value) == 10 do
    with {:ok, date} <- Date.from_iso8601(value),
         true <- value == Date.to_iso8601(date),
         do: {:ok, value}
  end

  defp due_date(_value), do: :error

  defp search_query(_destination, nil), do: {:ok, nil}
  defp search_query("taobao_search", query), do: short_text(query, 100)
  defp search_query(_destination, _query), do: :error

  defp short_text(value, max) when is_binary(value) and byte_size(value) <= max * 4 do
    trimmed = String.trim(value)

    if String.length(trimmed) in 1..max and not Regex.match?(~r/[\p{Cc}\p{Zl}\p{Zp}]/u, trimmed),
      do: {:ok, trimmed},
      else: :error
  end

  defp short_text(_value, _max), do: :error

  defp put_optional(map, _key, nil), do: map
  defp put_optional(map, key, value), do: Map.put(map, key, value)
end
