defmodule TildeLogTest do
  @moduledoc """
  The opt-in JSONL diagnostic log: path resolution (`--log-file` flag /
  app env, default disabled), runtime enable/disable, line shape, and the
  sanitizer (truncation, redaction, non-JSON terms).
  """
  use SystemsClock.Case, async: false

  alias TildeLog

  setup do
    path = Path.join(System.tmp_dir!(), "salix-jsonl-#{System.unique_integer([:positive])}.jsonl")

    on_exit(fn ->
      TildeLog.disable()
      File.rm(path)
    end)

    {:ok, path: path}
  end

  defp lines(path) do
    path
    |> File.read!()
    |> String.split("\n", trim: true)
    |> Enum.map(&Jason.decode!/1)
  end

  describe "resolve_path/1" do
    test "--log-file <path> and --log-file=<path> forms" do
      assert TildeLog.resolve_path(["--log-file", "/tmp/a.jsonl"]) == "/tmp/a.jsonl"

      assert TildeLog.resolve_path(["x", "--log-file=/tmp/b.jsonl", "y"]) == "/tmp/b.jsonl"
    end

    test "flag beats app config; tilde_log app config beats legacy salix_store config" do
      previous_tilde = Application.get_env(:tilde_log, :log_file)
      previous_salix = Application.get_env(:salix_store, :log_file)

      Application.put_env(:tilde_log, :log_file, "/tmp/tilde.jsonl")
      Application.put_env(:salix_store, :log_file, "/tmp/salix.jsonl")

      on_exit(fn ->
        restore_app_env(:tilde_log, :log_file, previous_tilde)
        restore_app_env(:salix_store, :log_file, previous_salix)
      end)

      assert TildeLog.resolve_path(["--log-file", "/tmp/flag.jsonl"]) == "/tmp/flag.jsonl"
      assert TildeLog.resolve_path([]) == "/tmp/tilde.jsonl"

      Application.delete_env(:tilde_log, :log_file)
      assert TildeLog.resolve_path([]) == "/tmp/salix.jsonl"
    end
  end

  defp restore_app_env(app, key, nil), do: Application.delete_env(app, key)
  defp restore_app_env(app, key, value), do: Application.put_env(app, key, value)

  test "disabled by default: log/2 writes nothing and is a no-op", %{path: path} do
    refute TildeLog.enabled?()
    assert :ok = TildeLog.log("never", %{a: 1})
    TildeLog.flush()
    refute File.exists?(path)
  end

  test "enable → log → disable round trip", %{path: path} do
    assert :ok = TildeLog.enable(path)
    assert TildeLog.enabled?()
    assert TildeLog.path() == path

    TildeLog.log("hello", %{agent_id: "a1", n: 42})
    TildeLog.flush()

    assert [opened, hello] = lines(path)
    assert opened["event"] == "log_opened"
    assert hello["event"] == "hello"
    assert hello["agent_id"] == "a1"
    assert hello["n"] == 42
    assert hello["node"] == Atom.to_string(node())
    assert {:ok, _, _} = DateTime.from_iso8601(hello["ts"])

    assert :ok = TildeLog.disable()
    refute TildeLog.enabled?()
    TildeLog.log("after-disable", %{})
    before = length(lines(path))
    TildeLog.flush()
    assert length(lines(path)) == before
  end

  test "sanitizer: tuples, atoms, pids, structs, binaries never break encoding", %{path: path} do
    :ok = TildeLog.enable(path)

    TildeLog.log("weird", %{
      outcome: {:wait, %{until: 5}},
      who: SystemsRuntime.Proc.self(),
      set: MapSet.new([1, 2]),
      raw: <<0xFF, 0xFE>>,
      atom: :final,
      keyword: [a: 1]
    })

    TildeLog.flush()
    [_opened, weird] = lines(path)
    assert weird["outcome"] == ["wait", %{"until" => 5}]
    assert weird["who"] =~ "#PID"
    assert Enum.sort(weird["set"]) == [1, 2]
    assert weird["raw"] =~ "non-UTF8"
    assert weird["atom"] == "final"
    assert weird["keyword"] == [["a", 1]]
  end

  test "sanitizer: secrets redacted, long strings truncated", %{path: path} do
    :ok = TildeLog.enable(path)

    TildeLog.log("secrets", %{
      llm: %{"api_key" => "sk-very-secret", "model" => "m1"},
      authorization: "Bearer xyz",
      content: String.duplicate("x", 10_000)
    })

    TildeLog.flush()
    [_opened, entry] = lines(path)
    assert entry["llm"]["api_key"] == "[redacted]"
    assert entry["llm"]["model"] == "m1"
    assert entry["authorization"] == "[redacted]"
    assert entry["content"] =~ "[truncated, 10000 bytes total]"
    assert byte_size(entry["content"]) < 10_000
  end
end
