defmodule Tilde.Phase4WorkspaceConvergenceTest do
  require SystemsRuntime.Proc

  use SystemsClock.Case, async: false

  use SalixAgent.TestSupport.Settle, scope: ["Elixir.Tilde"]
  import Ecto.Query

  alias Tilde.Data.{ExternalOperation, Workspace, WorkspaceMembership}

  defmodule Provider do
    @table __MODULE__

    def reset(outcomes \\ [:ok]) do
      ensure_table()
      :ets.delete_all_objects(@table)
      :ets.insert(@table, {:outcomes, outcomes})
      :ok
    end

    def plan(outcomes), do: :ets.insert(@table, {:outcomes, outcomes})

    def calls do
      case :ets.lookup(@table, :calls) do
        [{:calls, count}] -> count
        [] -> 0
      end
    end

    def effective_count do
      @table
      |> :ets.tab2list()
      |> Enum.count(fn
        {{:effective, _key}, _generation} -> true
        _entry -> false
      end)
    end

    def last_vm do
      case :ets.lookup(@table, :last_vm) do
        [{:last_vm, vm}] -> vm
        [] -> nil
      end
    end

    # The group's Drive binding, as `Tilde.Synchronicity.ensure_agent_key/1`
    # reads and writes it: one row per group, kept in the same table.
    def drive_binding(%{"default_group_id" => group_id}) do
      case :ets.lookup(@table, {:drive_binding, group_id}) do
        [{_key, binding}] -> {:ok, binding}
        [] -> {:error, :not_found}
      end
    end

    def put_drive_binding(%{"default_group_id" => group_id}, attrs) do
      current =
        case drive_binding(%{"default_group_id" => group_id}) do
          {:ok, binding} -> binding
          {:error, :not_found} -> %{"enabled" => true, "retired_key_ids" => []}
        end

      binding = Map.merge(current, attrs)
      :ets.insert(@table, {{:drive_binding, group_id}, binding})
      {:ok, Map.delete(binding, "api_key")}
    end

    def provision_workspace_scope(workspace) do
      call = :ets.update_counter(@table, :calls, {2, 1}, {:calls, 0})
      outcome = outcome(call)

      case outcome do
        :ok ->
          record_effect(workspace)
          :ok

        :kill_after_success ->
          record_effect(workspace)
          exit(:kill)

        :retryable ->
          {:error, :provider_unavailable}

        :terminal ->
          {:error, :invalid_workspace_configuration}
      end
    end

    def update_workspace_vm(workspace, vm) do
      :ets.insert(@table, {:last_vm, vm})
      record_effect(workspace)
      :ok
    end

    defp outcome(call) do
      [{:outcomes, outcomes}] = :ets.lookup(@table, :outcomes)
      Enum.at(outcomes, call - 1, List.last(outcomes))
    end

    defp record_effect(workspace) do
      key = workspace["provisioning_idempotency_key"]
      :ets.insert_new(@table, {{:effective, key}, workspace["provisioning_generation"]})
      :ok
    end

    defp ensure_table do
      case :ets.whereis(@table) do
        :undefined -> :ets.new(@table, [:named_table, :public, write_concurrency: true])
        table -> table
      end
    rescue
      ArgumentError -> @table
    end
  end

  defmodule SynchStub do
    @behaviour Tilde.Synchronicity.Client
    @impl true
    def provision_workspace(workspace_id, _name, _owner) do
      case SystemsRuntime.get_env(:tilde_core, :test_synch_result, :ok) do
        :ok ->
          {:ok,
           %{
             sync_org_id: "org-" <> workspace_id,
             sync_network_id: "net-" <> workspace_id,
             sync_user_id: "su",
             created: true
           }}

        other ->
          other
      end
    end

    @impl true
    def enroll_device(_workspace_id, _nk, _label, _owner), do: {:error, :not_provisioned}

    # Convergence mints the agent key right after provisioning; a stub key is
    # sealed and stored like a real one.
    @impl true
    def mint_api_key(workspace_id, _owner, name) do
      {:ok,
       %{
         key_id: "key-" <> workspace_id,
         token: "synch_" <> workspace_id,
         prefix: "synch_" <> String.slice(workspace_id, 0, 8),
         org_id: "org-" <> workspace_id,
         org_slug: "tilde-" <> workspace_id,
         network: "default",
         expires_at: 0,
         name: name
       }}
    end

    @impl true
    def revoke_api_key(_workspace_id, _key_id), do: :ok
  end

  defp with_synchronicity(result) do
    SystemsRuntime.put_env(:tilde_core, :synchronicity,
      base_url: "http://sync.test",
      provisioning_secret: String.duplicate("x", 32)
    )

    SystemsRuntime.put_env(:tilde_core, :synchronicity_client, SynchStub)
    SystemsRuntime.put_env(:tilde_core, :test_synch_result, result)

    on_exit(fn ->
      SystemsRuntime.delete_env(:tilde_core, :synchronicity)
      SystemsRuntime.delete_env(:tilde_core, :synchronicity_client)
      SystemsRuntime.delete_env(:tilde_core, :test_synch_result)
    end)
  end

  setup do
    billing_owner = Ecto.Adapters.SQL.Sandbox.start_owner!(BillingCore.Repo, shared: true)
    tilde_owner = Ecto.Adapters.SQL.Sandbox.start_owner!(Tilde.Repo, shared: true)
    previous_client = SystemsRuntime.get_env(:tilde_core, :salix_client)
    SystemsRuntime.put_env(:tilde_core, :salix_client, Provider)
    Provider.reset()

    on_exit(fn ->
      if previous_client,
        do: SystemsRuntime.put_env(:tilde_core, :salix_client, previous_client),
        else: SystemsRuntime.delete_env(:tilde_core, :salix_client)

      Ecto.Adapters.SQL.Sandbox.stop_owner(billing_owner)
      Ecto.Adapters.SQL.Sandbox.stop_owner(tilde_owner)
    end)

    :ok
  end

  test "selfhost workspace gets one unlimited grant across convergence retries" do
    previous = SystemsRuntime.get_env(:tilde_core, :selfhost)
    SystemsRuntime.put_env(:tilde_core, :selfhost, true)

    on_exit(fn ->
      if is_nil(previous),
        do: SystemsRuntime.delete_env(:tilde_core, :selfhost),
        else: SystemsRuntime.put_env(:tilde_core, :selfhost, previous)
    end)

    {:ok, user} = Tilde.Accounts.create_user(%{"email" => "#{unique("selfhost")}@tilde.test"})
    workspace_id = unique("wsp")
    Provider.plan([:retryable, :ok])
    {:ok, _} = Tilde.Workspaces.create_for_user(user["id"], %{"workspace_id" => workspace_id})
    operation = operation_for!(workspace_id, 1)

    assert {:error, :provider_unavailable} =
             Tilde.Workers.WorkspaceConvergence.run(operation.operation_id)

    make_due!(operation.operation_id)
    assert {:ok, _} = Tilde.Workers.WorkspaceConvergence.run(operation.operation_id)
    workspace = Tilde.Repo.get!(Workspace, workspace_id)

    result =
      Ecto.Adapters.SQL.query!(
        BillingCore.Repo,
        "SELECT COUNT(*) FROM credit_grants WHERE billing_account_id = $1 AND source_type = 'selfhost'",
        [workspace.billing_owner_id]
      )

    assert [[1]] = result.rows
    assert workspace.vm == %{"enabled" => false}

    assert {:ok, decision} =
             BillingCore.FeeControl.authorize(%{
               repo: BillingCore.Repo,
               billing_account_id: workspace.billing_owner_id,
               resource_kind: :llm,
               action: :start,
               provider: "selfhost-test",
               sku: "test",
               mode: :enforce,
               estimated_credits: 1
             })

    assert decision.allowed?
    assert decision.entitlement_mode == :unlimited_metered
    assert decision.balance_snapshot == 0
  end

  test "workspace fact, owner, operation, and job commit atomically then retry converges" do
    {:ok, user} = Tilde.Accounts.create_user(%{"email" => "#{unique("retry")}@tilde.test"})
    workspace_id = unique("wsp")
    Provider.plan([:retryable, :ok])

    assert {:ok, pending} =
             Tilde.Workspaces.create_for_user(user["id"], %{"workspace_id" => workspace_id})

    assert pending["status"] == "provisioning"

    workspace = Tilde.Repo.get!(Workspace, workspace_id)
    assert workspace.status == "provisioning"
    assert Tilde.Repo.get_by!(WorkspaceMembership, workspace_id: workspace_id).role == "owner"

    operation = operation_for!(workspace_id, 1)
    assert operation.status == "pending"
    assert Provider.calls() == 0
    assert Provider.effective_count() == 0
    assert operation.external_idempotency_key =~ workspace_id

    assert Tilde.Repo.exists?(
             from(job in Oban.Job,
               where:
                 job.worker == "Tilde.Workers.WorkspaceConvergence" and
                   fragment("?->>'operation_id'", job.args) == ^operation.operation_id
             )
           )

    assert {:error, :provider_unavailable} =
             Tilde.Workers.WorkspaceConvergence.run(operation.operation_id)

    operation = Tilde.Repo.get!(ExternalOperation, operation.operation_id)
    assert operation.status == "retryable"
    make_due!(operation.operation_id)
    assert {:ok, succeeded} = Tilde.Workers.WorkspaceConvergence.run(operation.operation_id)
    assert succeeded.status == "succeeded"
    assert Provider.calls() == 2
    assert Provider.effective_count() == 1
    assert {:ok, stored} = Tilde.Workspaces.get(workspace.id)
    assert stored["id"] == workspace_id
    assert stored["status"] == "active"
  end

  test "VM recreate is a typed one-generation command and later desired VM clears it" do
    {:ok, user} = Tilde.Accounts.create_user(%{"email" => "#{unique("vm")}@tilde.test"})
    assert {:ok, workspace} = Tilde.Workspaces.create_for_user(user["id"])
    assert {:ok, _} = run_workspace_generation(workspace["id"], 1)

    assert {:ok, recreated} =
             Tilde.Workspaces.update(user, %{}, workspace["id"], %{
               "vm" => %{"enabled" => true, "provider" => "cloudflare", "recreate" => true}
             })

    row = Tilde.Repo.get!(Workspace, workspace["id"])
    assert row.vm_recreate_generation == row.lock_version
    assert is_nil(Provider.last_vm())
    assert {:ok, _} = run_workspace_generation(workspace["id"], row.lock_version)
    assert Provider.last_vm()["recreate"] == true
    refute Map.has_key?(recreated["vm"], "recreate")

    assert {:ok, _updated} =
             Tilde.Workspaces.update(user, %{}, workspace["id"], %{
               "vm" => %{"enabled" => false, "provider" => "cloudflare"}
             })

    row = Tilde.Repo.get!(Workspace, workspace["id"])
    assert is_nil(row.vm_recreate_generation)
    previous_vm = Provider.last_vm()
    assert previous_vm["enabled"] == true
    assert {:ok, _} = run_workspace_generation(workspace["id"], row.lock_version)
    refute Map.has_key?(Provider.last_vm(), "recreate")
    assert Provider.last_vm()["enabled"] == false
  end

  test "a newer desired VM generation supersedes an older retryable operation" do
    {:ok, user} = Tilde.Accounts.create_user(%{"email" => "#{unique("stale")}@tilde.test"})
    assert {:ok, workspace} = Tilde.Workspaces.create_for_user(user["id"])
    assert {:ok, _} = run_workspace_generation(workspace["id"], 1)

    Provider.plan([:retryable])

    assert {:ok, accepted} =
             Tilde.Workspaces.update(user, %{}, workspace["id"], %{
               "vm" => %{"enabled" => true, "provider" => "cloudflare"}
             })

    assert accepted["status"] == "active"

    stale = operation_for!(workspace["id"], 2)
    assert stale.status == "pending"

    assert {:error, :provider_unavailable} =
             Tilde.Workers.WorkspaceConvergence.run(stale.operation_id)

    Provider.plan([:ok])

    assert {:ok, _workspace} =
             Tilde.Workspaces.update(user, %{}, workspace["id"], %{
               "vm" => %{"enabled" => false, "provider" => "cloudflare"}
             })

    assert Tilde.Repo.get!(ExternalOperation, stale.operation_id).status == "superseded"
    calls_before = Provider.calls()
    assert {:complete, superseded} = Tilde.Workers.WorkspaceConvergence.run(stale.operation_id)
    assert superseded.status == "superseded"
    assert Provider.calls() == calls_before
    assert {:ok, _} = run_workspace_generation(workspace["id"], 3)
    assert Provider.last_vm()["enabled"] == false
  end

  test "external success followed by worker death recovers from the orphan without duplicate effect" do
    {:ok, user} = Tilde.Accounts.create_user(%{"email" => "#{unique("orphan")}@tilde.test"})
    workspace_id = unique("wsp")
    Provider.plan([:kill_after_success, :ok])

    assert {:ok, pending} =
             Tilde.Workspaces.create_for_user(user["id"], %{"workspace_id" => workspace_id})

    assert pending["status"] == "provisioning"

    operation = operation_for!(workspace_id, 1)
    assert operation.status == "pending"
    assert Provider.effective_count() == 0

    {_pid, monitor} =
      spawn_monitor(fn -> Tilde.Workers.WorkspaceConvergence.run(operation.operation_id) end)

    settle_receive({:DOWN, ^monitor, :process, _pid, :kill})
    operation = Tilde.Repo.get!(ExternalOperation, operation.operation_id)
    assert operation.status == "executing"
    assert Provider.effective_count() == 1
    orphan!(operation.operation_id)

    assert {:ok, recovered} = Tilde.Workers.WorkspaceConvergence.run(operation.operation_id)
    assert recovered.status == "succeeded"
    assert recovered.attempt == 2
    assert Tilde.Repo.get!(Workspace, workspace_id).status == "active"
    assert Provider.calls() == 2
    assert Provider.effective_count() == 1
  end

  test "a Pod-killed executing job is rescued on the claim clock and the operation resumes" do
    {:ok, user} = Tilde.Accounts.create_user(%{"email" => "#{unique("lifeline")}@tilde.test"})
    workspace_id = unique("wsp")

    assert {:ok, %{"status" => "provisioning"}} =
             Tilde.Workspaces.create_for_user(user["id"], %{"workspace_id" => workspace_id})

    operation = operation_for!(workspace_id, 1)

    job =
      Tilde.Repo.one!(
        from(job in Oban.Job,
          where:
            job.worker == "Tilde.Workers.WorkspaceConvergence" and
              fragment("?->>'operation_id'", job.args) == ^operation.operation_id
        )
      )

    timeout = SystemsRuntime.fetch_env!(:tilde_core, :operation_claim_timeout_ms)
    stale_at = DateTime.add(SystemsClock.utc_now(), -(timeout + 1_000), :millisecond)

    Tilde.Repo.update_all(
      from(candidate in ExternalOperation,
        where: candidate.operation_id == ^operation.operation_id
      ),
      set: [status: "executing", attempt: job.max_attempts, updated_at: stale_at]
    )

    Tilde.Repo.update_all(
      from(candidate in Oban.Job, where: candidate.id == ^job.id),
      set: [
        state: "executing",
        attempt: job.max_attempts,
        attempted_at: stale_at,
        attempted_by: ["salix@terminated-pod", "terminated-producer"]
      ]
    )

    unrelated_job =
      %{}
      |> Tilde.Workers.ProfileAvatarCleanup.new()
      |> then(&Oban.insert!(Tilde.Oban, &1))

    Tilde.Repo.update_all(
      from(candidate in Oban.Job, where: candidate.id == ^unrelated_job.id),
      set: [
        state: "executing",
        attempt: unrelated_job.max_attempts,
        attempted_at: stale_at,
        attempted_by: ["salix@terminated-pod", "terminated-producer"]
      ]
    )

    rescue_oban = :"operation_lifeline_test_#{SystemsRuntime.Proc.unique_integer([:positive])}"

    start_supervised!(
      {Oban,
       name: rescue_oban,
       repo: Tilde.Repo,
       peer: {Oban.Peers.Isolated, []},
       queues: [],
       plugins: [
         {Tilde.ObanPlugins.OperationLifeline, interval: 10, rescue_after: timeout}
       ],
       testing: :disabled}
    )

    assert Oban.Peer.leader?(rescue_oban)

    eventually(fn ->
      rescued = Tilde.Repo.get!(Oban.Job, job.id)

      if rescued.state == "available" and rescued.max_attempts == job.max_attempts + 1,
        do: :rescued
    end)

    assert %{
             state: "executing",
             max_attempts: max_attempts
           } = Tilde.Repo.get!(Oban.Job, unrelated_job.id)

    assert max_attempts == unrelated_job.max_attempts

    Tilde.Repo.update_all(
      from(candidate in Oban.Job,
        where:
          candidate.queue == "tilde_external" and candidate.state == "available" and
            candidate.id != ^job.id
      ),
      set: [state: "scheduled", scheduled_at: DateTime.add(SystemsClock.utc_now(), 1, :hour)]
    )

    assert %{success: 1, failure: 0} =
             Oban.drain_queue(Tilde.Oban, queue: :tilde_external, with_limit: 1)

    assert Tilde.Repo.get!(Oban.Job, job.id).state == "completed"
    assert Tilde.Repo.get!(ExternalOperation, operation.operation_id).status == "succeeded"
    assert Tilde.Repo.get!(Workspace, workspace_id).status == "active"
  end

  test "two independent Repo clients create one workspace and one effective convergence" do
    workspace_id = unique("wsp")
    {repo_a, repo_b} = start_independent_repos()

    {:ok, user} =
      on_repo(repo_a, fn ->
        Tilde.Accounts.create_user(%{"email" => "#{unique("race")}@tilde.test"})
      end)

    on_exit(fn -> Tilde.WorkspaceTestSupport.cleanup_committed_user!(repo_a, user["id"]) end)

    results =
      concurrent(repo_a, repo_b, fn ->
        Tilde.Workspaces.create_for_user(user["id"], %{"workspace_id" => workspace_id})
      end)

    assert Enum.count(results, &match?({:ok, _}, &1)) == 1
    assert Enum.count(results, &match?({:error, %Ecto.Changeset{}}, &1)) == 1

    assert on_repo(repo_a, fn ->
             Tilde.Repo.aggregate(
               from(workspace in Workspace, where: workspace.id == ^workspace_id),
               :count
             )
           end) == 1

    assert on_repo(repo_b, fn ->
             Tilde.Repo.aggregate(
               from(operation in ExternalOperation,
                 where:
                   operation.owner_id == ^workspace_id and
                     operation.operation_type == "workspace_convergence"
               ),
               :count
             )
           end) == 1

    assert Provider.effective_count() == 0
    operation = on_repo(repo_a, fn -> operation_for!(workspace_id, 1) end)

    assert {:ok, %{status: "succeeded"}} =
             on_repo(repo_a, fn ->
               Tilde.Workers.WorkspaceConvergence.run(operation.operation_id)
             end)

    assert Provider.effective_count() == 1
  end

  test "two independent Repo clients bootstrap one default Workspace" do
    {repo_a, repo_b} = start_independent_repos()

    {:ok, user} =
      on_repo(repo_a, fn ->
        Tilde.Accounts.create_user(%{"email" => "#{unique("bootstrap-race")}@tilde.test"})
      end)

    on_exit(fn -> Tilde.WorkspaceTestSupport.cleanup_committed_user!(repo_a, user["id"]) end)

    results =
      concurrent(repo_a, repo_b, fn ->
        Tilde.WorkspaceBootstrap.ensure_default(user["id"])
      end)

    assert Enum.all?(results, &match?({:ok, %{"status" => "provisioning"}}, &1))

    workspace_ids =
      Enum.map(results, fn {:ok, result} -> result["workspace"]["id"] end)

    assert [_workspace_id] = Enum.uniq(workspace_ids)
    [workspace_id | _] = workspace_ids

    assert on_repo(repo_a, fn ->
             Tilde.Repo.aggregate(
               from(workspace in Workspace, where: workspace.owner_user_id == ^user["id"]),
               :count
             )
           end) == 1

    assert on_repo(repo_b, fn ->
             Tilde.Repo.aggregate(
               from(operation in ExternalOperation,
                 where:
                   operation.owner_id == ^workspace_id and
                     operation.operation_type == "workspace_convergence"
               ),
               :count
             )
           end) == 1
  end

  test "convergence provisions Synchronicity and stores the org/network ids" do
    with_synchronicity(:ok)
    {:ok, user} = Tilde.Accounts.create_user(%{"email" => "#{unique("synch")}@tilde.test"})
    workspace_id = unique("wsp")

    assert {:ok, _} =
             Tilde.Workspaces.create_for_user(user["id"], %{"workspace_id" => workspace_id})

    operation = operation_for!(workspace_id, 1)
    assert {:ok, succeeded} = Tilde.Workers.WorkspaceConvergence.run(operation.operation_id)
    assert succeeded.status == "succeeded"

    workspace = Tilde.Repo.get!(Workspace, workspace_id)
    assert workspace.status == "active"
    assert workspace.sync_org_id == "org-" <> workspace_id
    assert workspace.sync_network_id == "net-" <> workspace_id
  end

  defp run_workspace_generation(workspace_id, generation) do
    workspace_id
    |> operation_for!(generation)
    |> then(&Tilde.Workers.WorkspaceConvergence.run(&1.operation_id))
  end

  defp operation_for!(workspace_id, generation) do
    Tilde.Repo.get_by!(ExternalOperation,
      operation_type: "workspace_convergence",
      owner_id: workspace_id,
      generation: generation
    )
  end

  defp make_due!(operation_id) do
    Tilde.Repo.update_all(
      from(operation in ExternalOperation, where: operation.operation_id == ^operation_id),
      set: [next_attempt_at: DateTime.add(SystemsClock.utc_now(), -1, :second)]
    )
  end

  defp orphan!(operation_id) do
    Tilde.Repo.update_all(
      from(operation in ExternalOperation, where: operation.operation_id == ^operation_id),
      set: [updated_at: DateTime.add(SystemsClock.utc_now(), -600, :second)]
    )
  end

  # Settles until the condition holds; it fails on clock time if it never does.
  defp eventually(fun, _retries \\ nil), do: settle_until(fun)

  defp start_independent_repos do
    opts = [name: nil, pool: DBConnection.ConnectionPool, pool_size: 1]
    {:ok, repo_a} = Tilde.Repo.start_link(opts)
    {:ok, repo_b} = Tilde.Repo.start_link(opts)
    SystemsRuntime.Proc.unlink(repo_a)
    SystemsRuntime.Proc.unlink(repo_b)

    on_exit(fn ->
      for repo <- [repo_a, repo_b], SystemsRuntime.Proc.alive?(repo), do: Supervisor.stop(repo)
    end)

    {repo_a, repo_b}
  end

  defp concurrent(repo_a, repo_b, fun) do
    parent = SystemsRuntime.Proc.self()
    ref = SystemsRuntime.Proc.make_ref()

    tasks =
      for repo <- [repo_a, repo_b] do
        SystemsRuntime.Task.async(fn ->
          SystemsRuntime.Proc.send(parent, {ref, :ready, SystemsRuntime.Proc.self()})
          SystemsRuntime.Proc.receive(do: ({^ref, :go} -> on_repo(repo, fun)))
        end)
      end

    for task <- tasks, do: settle_receive({^ref, :ready, pid} when pid == task.pid)
    for task <- tasks, do: SystemsRuntime.Proc.send(task.pid, {ref, :go})
    Enum.map(tasks, &settled_await/1)
  end

  defp on_repo(repo, fun) do
    previous = Tilde.Repo.get_dynamic_repo()
    Tilde.Repo.put_dynamic_repo(repo)

    try do
      fun.()
    after
      Tilde.Repo.put_dynamic_repo(previous)
    end
  end

  defp unique(prefix),
    do: prefix <> "_" <> Base.url_encode64(SystemsRuntime.Proc.random_bytes(9), padding: false)
end
