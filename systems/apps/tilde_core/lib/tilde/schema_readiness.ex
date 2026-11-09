defmodule Tilde.SchemaReadiness do
  @moduledoc """
  Tilde-owned, process-local proof that the product schema contract is ready.

  The bounded check starts after `Tilde.Repo` and remains false until the exact
  migration contract exists. Kubernetes keeps that Pod out of service; request
  handlers never perform migrations or query schema state themselves.
  """

  use SystemsRuntime.Server

  @name __MODULE__
  @retry_ms 1_000

  def start_link(opts \\ []) do
    SystemsRuntime.Server.start_link(__MODULE__, opts, name: @name)
  end

  def ready? do
    case SystemsRuntime.Proc.whereis(@name) do
      nil -> false
      pid -> SystemsRuntime.Server.call(pid, :ready?)
    end
  catch
    :exit, _reason -> false
  end

  @impl true
  def init(opts) do
    repo = Keyword.get(opts, :repo, Tilde.Repo)
    state = check(%{repo: repo, ready?: false})
    {:ok, state}
  end

  @impl true
  def handle_call(:ready?, _from, state), do: {:reply, state.ready?, state}

  @impl true
  def handle_info(:recheck, state), do: {:noreply, check(state)}

  defp check(state) do
    ready? = Tilde.Schema.ready?(state.repo)
    unless ready?, do: SystemsClock.send_after(SystemsRuntime.Proc.self(), :recheck, @retry_ms)
    %{state | ready?: ready?}
  end
end
