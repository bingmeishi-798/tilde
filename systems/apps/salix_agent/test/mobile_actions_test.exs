defmodule SalixAgent.MobileActionsTest do
  use ExUnit.Case, async: true

  alias SalixAgent.MobileActions

  test "only an explicit command can start an action without another confirmation" do
    order = %{"action" => "service.open", "destination" => "railway_tickets"}
    assert MobileActions.automatic?(order, "在手机上帮我打开 12306 买票")
    refute MobileActions.automatic?(order, "你能在手机上帮我打开 12306 买票吗？")
    refute MobileActions.automatic?(order, "不要在手机上帮我打开 12306 买票")

    search = %{"action" => "service.open", "destination" => "taobao_search"}
    refute MobileActions.automatic?(search, "打开淘宝订单")
    assert MobileActions.automatic?(Map.put(search, "query", "雨伞"), "在淘宝上搜索雨伞")
    refute MobileActions.automatic?(Map.put(search, "query", "雨"), "在淘宝上搜索雨伞")

    task = %{"action" => "google_tasks.create", "title" => "交水费"}
    assert MobileActions.automatic?(task, "帮我在 Google Tasks 里添加待办「交水费」")
    refute MobileActions.automatic?(task, "在手机上添加一个待办事项")
    refute MobileActions.automatic?(%{task | "title" => "交水"}, "帮我在 Google Tasks 里添加待办「交水费」")
    refute MobileActions.automatic?(%{task | "title" => "别人的私密资料"}, "帮我在 Google Tasks 里添加待办「交水费」")

    refute MobileActions.automatic?(
             Map.put(task, "due", "2027-01-05"),
             "帮我在 Google Tasks 里添加待办「交水费」"
           )
  end

  test "a calendar write requires precise ordered times and a task can omit a date" do
    event = %{
      "action" => "calendar.create_event",
      "title" => "Dentist",
      "start_at" => "2027-01-05T09:00:00+08:00",
      "end_at" => "2027-01-05T10:00:00+08:00"
    }

    assert {:ok, %{"start_at" => start_at, "end_at" => end_at}} = MobileActions.validate(event)
    assert start_at == DateTime.to_unix(~U[2027-01-05 01:00:00Z], :millisecond)
    assert end_at - start_at == 60 * 60 * 1000
    assert {:error, _} = MobileActions.validate(%{event | "end_at" => event["start_at"]})
    assert {:error, _} = MobileActions.validate(%{event | "start_at" => "2027-01-05T09:00:00"})

    {:ok, normalized} = MobileActions.validate(event)

    assert MobileActions.automatic?(
             normalized,
             "在手机日历里添加 Dentist，从 2027-01-05T09:00:00+08:00 到 2027-01-05T10:00:00+08:00"
           )

    refute MobileActions.automatic?(
             normalized,
             "打开手机日历看看 Dentist，从 2027-01-05T09:00:00+08:00 到 2027-01-05T10:00:00+08:00"
           )

    refute MobileActions.automatic?(
             %{normalized | "end_at" => end_at + 1_000},
             "在手机日历里添加 Dentist，从 2027-01-05T09:00:00+08:00 到 2027-01-05T10:00:00+08:00"
           )

    task = %{"action" => "google_tasks.create", "title" => "Pay water bill"}
    assert {:ok, ^task} = MobileActions.validate(task)
    assert {:error, _} = MobileActions.validate(Map.put(task, "due", "2027-02-30"))
  end

  test "handoff receipts cannot claim a write and creation requires the provider item" do
    assert {:error, _} =
             MobileActions.validate(%{
               "action" => "service.open",
               "destination" => "https://somewhere.invalid/checkout"
             })

    assert {:ok, handoff} =
             MobileActions.validate(%{
               "action" => "service.open",
               "destination" => "taobao_orders"
             })

    assert {:ok, %{"status" => "opened"}} = MobileActions.receipt(handoff, "opened", nil)
    assert {:error, _} = MobileActions.receipt(handoff, "created", "42")

    task = %{"action" => "google_tasks.create", "title" => "Pay water bill"}
    assert {:error, _} = MobileActions.receipt(task, "created", nil)

    assert {:ok, %{"status" => "created", "item_id" => "returned_task"}} =
             MobileActions.receipt(task, "created", "returned_task")
  end
end
