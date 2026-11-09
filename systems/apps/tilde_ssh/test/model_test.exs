defmodule TildeSSH.ModelTest do
  use SystemsClock.Case, async: true

  test "scroll rows refresh for new messages, width changes and help without losing the draft" do
    {model, []} =
      TildeSSH.Model.update({:chat, "Test", [String.duplicate("中", 30)]}, %TildeSSH.Model{
        busy: false
      })

    {model, []} = TildeSSH.Model.update({:text, "draft"}, model)
    {model, []} = TildeSSH.Model.update({:resize, {20, 8}}, model)
    {model, []} = TildeSSH.Model.update(:page_up, model)
    {_, frame} = TildeTUI.Screen.render(TildeSSH.Model.view(model), model.size)
    assert Enum.at(frame, 2) == String.duplicate("中", 9)
    assert model.offset > 0
    {model, []} = TildeSSH.Model.update({:chat, "Test", ["replacement"]}, model)
    {_, frame} = TildeTUI.Screen.render(TildeSSH.Model.view(model), model.size)
    assert Enum.at(frame, 2) == "replacement"
    assert model.editor.text == "draft"
    {model, []} = TildeSSH.Model.update(:interrupt, model)
    {model, []} = TildeSSH.Model.update({:text, "/help"}, model)
    {model, []} = TildeSSH.Model.update(:submit, model)
    {_, frame} = TildeTUI.Screen.render(TildeSSH.Model.view(model), model.size)
    assert Enum.at(frame, 2) =~ "Commands"
    {model, []} = TildeSSH.Model.update({:text, "/help"}, model)
    {model, []} = TildeSSH.Model.update(:submit, model)
    {_, frame} = TildeTUI.Screen.render(TildeSSH.Model.view(model), model.size)
    assert Enum.at(frame, 2) == "replacement"
  end

  test "workspace task count shows lifecycle totals, partial results and unavailable reads" do
    page = %{
      "data" => [
        %{"kind" => "agent_task", "status" => "active"},
        %{"kind" => "agent_task", "status" => "active"},
        %{"kind" => "agent_task", "status" => "ready_for_review"},
        %{"kind" => "agent_task", "status" => "archived"},
        %{"kind" => "user_chat", "status" => "active"}
      ],
      "has_more" => false
    }

    model = %TildeSSH.Model{stage: :chat, busy: false}
    {model, []} = TildeSSH.Model.update({:task_count, TildeSSH.Chat.task_count(page)}, model)
    assert TildeSSH.Model.view(model).footer =~ "2 running · Enter send"

    {model, []} =
      TildeSSH.Model.update(
        {:task_count, TildeSSH.Chat.task_count(%{page | "has_more" => true})},
        model
      )

    assert TildeSSH.Model.view(model).footer =~ "≥2 running"
    {model, []} = TildeSSH.Model.update({:task_count, nil}, model)
    assert TildeSSH.Model.view(model).footer =~ "Tasks unavailable"
    {model, []} = TildeSSH.Model.update({:screen, :workspace, []}, model)
    refute TildeSSH.Model.view(model).footer =~ "running"
  end

  test "task invalidations coalesce and owner loss clears the count without closing chat" do
    # An unresolvable session cannot subscribe again, so the count stays clear.
    state = %{
      token: nil,
      workspace: %{"default_group_id" => "group"},
      task_owner: SystemsRuntime.Proc.self(),
      tasks_dirty: false,
      refresh: nil,
      task_count: %{running: 2, partial: false},
      ui: SystemsRuntime.Proc.self()
    }

    {:noreply, ^state} =
      TildeSSH.Chat.handle_info(
        {:group_conversation_list_invalidated, "other", "agent_task", "task", "1"},
        state
      )

    event = {:group_conversation_list_invalidated, "group", "agent_task", "task", "2"}
    {:noreply, next} = TildeSSH.Chat.handle_info(event, state)
    assert next.tasks_dirty
    assert is_reference(next.refresh)
    assert {:noreply, ^next} = TildeSSH.Chat.handle_info(event, next)
    Process.cancel_timer(next.refresh)

    {:noreply, lost} =
      TildeSSH.Chat.handle_info(
        {:DOWN, SystemsRuntime.Proc.make_ref(), :process, SystemsRuntime.Proc.self(), :normal},
        next
      )

    assert lost.task_count == nil
    assert_receive {:chat_ui, _, {:task_count, nil}}
    refute_receive {:chat_close, _}

    stream = SystemsRuntime.Proc.spawn(fn -> :ok end)

    assert {:noreply, %{stream: nil}} =
             TildeSSH.Session.handle_info({:EXIT, stream, :normal}, %{
               stream: stream,
               ui: SystemsRuntime.Proc.self()
             })

    assert_receive {:ui, {:task_count, nil}}
    assert_receive {:ui, {:notice, _}}
  end

  test "input history restores drafts, preserves multiline movement and allows edited resubmission" do
    model = %TildeSSH.Model{stage: :chat, busy: false}
    model = submit_input(model, "first") |> submit_input("second\nline")
    {model, []} = TildeSSH.Model.update({:text, "中\ndraft"}, model)
    {model, []} = TildeSSH.Model.update(:up, model)
    draft = model.editor
    assert draft.text == "中\ndraft"
    assert draft.cursor == 1
    {model, []} = TildeSSH.Model.update(:up, model)
    assert model.editor.text == "second\nline"
    {model, []} = TildeSSH.Model.update(:up, model)
    assert model.editor.text == "first"
    {model, []} = TildeSSH.Model.update(:up, model)
    assert model.editor.text == "first"
    {model, []} = TildeSSH.Model.update(:down, model)
    assert model.editor.text == "second\nline"
    {model, []} = TildeSSH.Model.update(:down, model)
    assert model.editor == draft
    {model, []} = TildeSSH.Model.update(:up, model)
    {model, []} = TildeSSH.Model.update({:text, "!"}, model)
    {model, [{:submit, :chat, "second\nline!"}]} = TildeSSH.Model.update(:submit, model)
    assert model.history == ["second\nline!", "second\nline", "first"]
    {model, []} = TildeSSH.Model.update(:up, model)
    {model, []} = TildeSSH.Model.update(:interrupt, model)
    {model, []} = TildeSSH.Model.update(:down, model)
    assert model.editor.text == ""
  end

  test "history is bounded and excludes enrollment fields, selections and busy submissions" do
    model = %TildeSSH.Model{stage: :code, busy: false} |> submit_input("123456")
    {model, []} = TildeSSH.Model.update({:screen, :workspace, []}, model)
    model = submit_input(model, "1")
    {model, []} = TildeSSH.Model.update({:screen, :chat, []}, model)
    assert model.history == []
    model = Enum.reduce(1..105, model, &submit_input(&2, "message #{&1}"))
    assert length(model.history) == 100
    assert List.last(model.history) == "message 6"
    {model, []} = TildeSSH.Model.update({:text, "not sent"}, %{model | busy: true})
    {model, []} = TildeSSH.Model.update(:submit, model)
    assert hd(model.history) == "message 105"
    {model, []} = TildeSSH.Model.update(:up, model)
    assert model.editor.text == "message 105"
    {model, []} = TildeSSH.Model.update(:down, model)
    assert model.editor.text == "not sent"
  end

  defp submit_input(model, text) do
    {model, []} = TildeSSH.Model.update({:text, text}, model)
    {model, [{:submit, _, ^text}]} = TildeSSH.Model.update(:submit, model)
    elem(TildeSSH.Model.update(:ready, model), 0)
  end

  test "chat shows user and Agent messages without provider routing or delivery records" do
    messages = [
      %{"actor_type" => "user", "content" => "My question"},
      %{"actor_type" => "system", "content" => "Private routing context", "agent_input" => %{}},
      %{
        "actor_type" => "system",
        "kind" => "app_event",
        "content" => "Internal status",
        "metadata" => %{"event_type" => "provider.status"}
      },
      %{
        "actor_type" => "system",
        "kind" => "app_event",
        "content" => [],
        "metadata" => %{"event_type" => "mail.quiet"}
      },
      %{"actor_type" => "agent", "content" => "The answer"}
    ]

    model = %TildeSSH.Model{stage: :chat, lines: TildeSSH.Chat.transcript(messages)}
    {output, _} = TildeTUI.Screen.render(TildeSSH.Model.view(model), model.size)
    assert output =~ "\e[36mYou\e[0m"
    assert output =~ "\e[32mTilde\e[0m"
    assert output =~ "My question"
    assert output =~ "The answer"
    refute output =~ "Private routing context"
    refute output =~ "Internal status"
    refute output =~ "System"
  end

  test "a live transcript update cannot submit or erase a follow-up while a send is pending" do
    {model, []} = TildeSSH.Model.init(%{})
    {model, []} = TildeSSH.Model.update({:screen, :chat, []}, model)
    {model, []} = TildeSSH.Model.update({:text, "first message"}, model)
    {model, [{:submit, :chat, "first message"}]} = TildeSSH.Model.update(:submit, model)
    {model, []} = TildeSSH.Model.update({:text, "follow-up"}, model)
    {model, []} = TildeSSH.Model.update({:chat, "Workspace", ["Tilde is working"]}, model)
    assert {next, []} = TildeSSH.Model.update(:submit, model)
    assert next.editor.text == "follow-up"
  end

  test "authorization checks preserve typed input until the channel can accept a command" do
    state = %{
      started: true,
      pending: nil,
      backend: SystemsRuntime.Proc.self(),
      render: SystemsRuntime.Proc.make_ref(),
      input: %TildeTUI.Input{},
      model: %TildeSSH.Model{stage: :chat, busy: false}
    }

    {:ok, state} = TildeSSH.Channel.handle_msg(:check, state)
    assert_receive {:"$gen_cast", :check}
    {:ok, state} = TildeSSH.Channel.handle_msg({:ui, {:notice, "Connection updated"}}, state)

    {:ok, state} =
      TildeSSH.Channel.handle_ssh_msg(
        {:ssh_cm, SystemsRuntime.Proc.self(), {:data, 0, 0, "hello\r"}},
        state
      )

    assert state.model.editor.text == "hello"
    refute_receive {:"$gen_cast", {:submit, _, _}}

    {:ok, state} = TildeSSH.Channel.handle_msg(:done, state)

    {:ok, state} =
      TildeSSH.Channel.handle_ssh_msg(
        {:ssh_cm, SystemsRuntime.Proc.self(), {:data, 0, 0, "\r"}},
        state
      )

    assert_receive {:"$gen_cast", {:submit, :chat, "hello"}}
    assert state.model.editor.text == ""
    Process.cancel_timer(state.pending)
  end

  test "history offset cannot accumulate beyond the first visible page" do
    model = %TildeSSH.Model{
      stage: :chat,
      busy: false,
      lines: Enum.map(1..45, &"line #{&1}"),
      size: {40, 12}
    }

    model =
      Enum.reduce(1..20, model, fn _, model -> elem(TildeSSH.Model.update(:page_up, model), 0) end)

    assert model.offset == TildeTUI.Screen.max_offset(TildeSSH.Model.view(model), model.size)
    {down, []} = TildeSSH.Model.update(:page_down, model)
    assert down.offset == model.offset - 10
    {resized, []} = TildeSSH.Model.update({:resize, {110, 100}}, model)
    assert resized.offset == 0
  end

  test "help is scrollable content at narrow widths and does not lose chat history" do
    model = %TildeSSH.Model{
      stage: :chat,
      busy: false,
      lines: ["saved chat"],
      size: {42, 12},
      editor: %TildeTUI.Editor{text: "/help", cursor: 5}
    }

    {help, []} = TildeSSH.Model.update(:submit, model)
    assert Enum.any?(TildeSSH.Model.view(help).lines, &String.starts_with?(&1, "/quit"))
    {_, frame} = TildeTUI.Screen.render(TildeSSH.Model.view(help), help.size)
    assert Enum.all?(frame, &(TildeTUI.Text.width(&1) <= 41))
    {help, []} = TildeSSH.Model.update(:page_up, help)
    assert help.offset > 0
    {back, []} = TildeSSH.Model.update(:submit, %{help | editor: model.editor})
    assert TildeSSH.Model.view(back).lines == ["saved chat"]
  end

  test "unsupported stop and unknown commands never send chat, even while busy" do
    for busy <- [true, false], command <- ["/stop", "/helpp", "/revoke"] do
      model = %TildeSSH.Model{stage: :chat, busy: busy, editor: %TildeTUI.Editor{text: command}}
      {next, []} = TildeSSH.Model.update(:submit, model)
      assert next.notice != ""
      assert next.editor.text == ""
      assert next.busy == busy
    end
  end

  test "busy submit explains that the draft was not sent and quit still works" do
    model = %TildeSSH.Model{busy: true, editor: %TildeTUI.Editor{text: "draft"}}
    {next, []} = TildeSSH.Model.update(:submit, model)
    assert next.editor.text == "draft"
    assert TildeSSH.Model.view(next).footer =~ "Enter again"

    {:ok, ready} =
      TildeSSH.Channel.handle_msg(:done, %{
        pending: nil,
        render: SystemsRuntime.Proc.make_ref(),
        model: next
      })

    assert ready.model.editor.text == "draft"
    refute ready.model.busy
    assert TildeSSH.Model.view(ready.model).footer == "Ready: Enter to send draft."

    assert {_, [:quit]} =
             TildeSSH.Model.update(:submit, %{model | editor: %TildeTUI.Editor{text: "/quit"}})
  end

  test "an expired previous operation cannot close the current channel" do
    current = SystemsRuntime.Proc.make_ref()
    state = %{pending: current}

    assert {:ok, ^state} =
             TildeSSH.Channel.handle_msg(
               {:timeout, SystemsRuntime.Proc.make_ref(), :operation_timeout},
               state
             )

    assert {:ok, %{pending: nil}} =
             TildeSSH.Channel.handle_msg({:timeout, current, :operation_timeout}, %{pending: nil})
  end
end
