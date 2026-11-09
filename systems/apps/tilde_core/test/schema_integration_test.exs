defmodule Tilde.SchemaIntegrationTest do
  require SystemsRuntime.Proc

  use SystemsClock.Case, async: false

  use SalixAgent.TestSupport.Settle, scope: ["Elixir.Tilde"]

  alias Tilde.Data.{
    ExternalOperation,
    Session,
    User,
    Workspace,
    WorkspaceMembership
  }

  setup do
    owner = Ecto.Adapters.SQL.Sandbox.start_owner!(Tilde.Repo, shared: true)
    on_exit(fn -> Ecto.Adapters.SQL.Sandbox.stop_owner(owner) end)
    :ok
  end

  test "normalized email and token hash constraints are database-authoritative" do
    id = unique("usr")

    assert {:ok, _} =
             Tilde.Repo.insert(User.changeset(%User{}, user_attrs(id, " Owner@Tilde.Test ")))

    assert {:error, changeset} =
             Tilde.Repo.insert(
               User.changeset(%User{}, user_attrs(unique("usr"), "owner@tilde.test"))
             )

    assert "has already been taken" in errors_on(changeset).normalized_email

    now = SystemsClock.utc_now() |> DateTime.truncate(:microsecond)
    hash = :crypto.hash(:sha256, "legacy-bearer")

    assert {:ok, _} =
             Tilde.Repo.insert(
               Session.changeset(%Session{}, %{
                 id: unique("ses"),
                 token_hash: hash,
                 user_id: id,
                 expires_at: DateTime.add(now, 3600),
                 status: "active",
                 restricted: false
               })
             )

    assert {:error, duplicate} =
             Tilde.Repo.insert(
               Session.changeset(%Session{}, %{
                 id: unique("ses"),
                 token_hash: hash,
                 user_id: id,
                 expires_at: DateTime.add(now, 3600),
                 status: "active",
                 restricted: false
               })
             )

    assert "has already been taken" in errors_on(duplicate).token_hash
    refute :token in Session.__schema__(:fields)
  end

  test "membership and operation generation are unique" do
    user = insert_user!()
    workspace = insert_workspace!(user.id)

    cases = [
      {
        WorkspaceMembership.changeset(%WorkspaceMembership{}, %{
          workspace_id: workspace.id,
          user_id: user.id,
          role: "owner",
          status: "active"
        }),
        fn ->
          WorkspaceMembership.changeset(%WorkspaceMembership{}, %{
            workspace_id: workspace.id,
            user_id: user.id,
            role: "member",
            status: "active"
          })
        end
      },
      {
        ExternalOperation.changeset(%ExternalOperation{}, operation_attrs("op-a", workspace.id)),
        fn ->
          ExternalOperation.changeset(
            %ExternalOperation{},
            operation_attrs("op-b", workspace.id)
          )
        end
      }
    ]

    for {first, duplicate} <- cases do
      assert {:ok, _} = Tilde.Repo.insert(first)
      assert {:error, _changeset} = Tilde.Repo.insert(duplicate.())
    end
  end

  test "two independent Repo pools enforce every cross-writer identity invariant" do
    {repo_a, repo_b} = start_independent_repos()

    user =
      insert_on!(
        repo_a,
        User.changeset(%User{}, user_attrs(unique("usr"), "#{unique("email")}@tilde.test"))
      )

    workspace = insert_workspace_on!(repo_a, user.id)

    email = "#{unique("race")}@tilde.test"

    on_exit(fn ->
      Ecto.Adapters.SQL.query!(
        repo_a,
        "DELETE FROM tilde_external_operations WHERE owner_id = $1",
        [workspace.id]
      )

      Ecto.Adapters.SQL.query!(repo_a, "DELETE FROM tilde_workspaces WHERE id = $1", [
        workspace.id
      ])

      Ecto.Adapters.SQL.query!(
        repo_a,
        "DELETE FROM tilde_users WHERE id = $1 OR normalized_email = $2",
        [user.id, String.downcase(email)]
      )
    end)

    races = [
      {
        User.changeset(%User{}, user_attrs(unique("usr"), email)),
        User.changeset(%User{}, user_attrs(unique("usr"), String.upcase(email)))
      },
      {
        WorkspaceMembership.changeset(%WorkspaceMembership{}, %{
          workspace_id: workspace.id,
          user_id: user.id,
          role: "owner",
          status: "active"
        }),
        WorkspaceMembership.changeset(%WorkspaceMembership{}, %{
          workspace_id: workspace.id,
          user_id: user.id,
          role: "member",
          status: "active"
        })
      },
      {
        ExternalOperation.changeset(
          %ExternalOperation{},
          operation_attrs(unique("op"), workspace.id)
        ),
        ExternalOperation.changeset(
          %ExternalOperation{},
          operation_attrs(unique("op"), workspace.id)
        )
      }
    ]

    for {left, right} <- races do
      results = concurrent_insert(repo_a, left, repo_b, right)
      assert Enum.count(results, &match?({:ok, _}, &1)) == 1
      assert Enum.count(results, &match?({:error, _}, &1)) == 1
    end
  end

  defp insert_user! do
    attrs = user_attrs(unique("usr"), "#{unique("email")}@tilde.test")
    Tilde.Repo.insert!(User.changeset(%User{}, attrs))
  end

  defp insert_workspace!(user_id) do
    id = unique("wsp")

    Tilde.Repo.insert!(
      Workspace.changeset(%Workspace{}, %{
        id: id,
        owner_user_id: user_id,
        salix_tenant_id: unique("ten"),
        salix_group_id: unique("grp"),
        group_generation: unique("generation"),
        salix_router_agent_id: unique("agt"),
        salix_worker_agent_id: unique("agt"),
        billing_owner_id: "tilde-ba-#{id}",
        status: "active"
      })
    )
  end

  defp insert_workspace_on!(repo, user_id) do
    id = unique("wsp")

    insert_on!(
      repo,
      Workspace.changeset(%Workspace{}, %{
        id: id,
        owner_user_id: user_id,
        salix_tenant_id: unique("ten"),
        salix_group_id: unique("grp"),
        group_generation: unique("generation"),
        salix_router_agent_id: unique("agt"),
        salix_worker_agent_id: unique("agt"),
        billing_owner_id: "tilde-ba-#{id}",
        status: "active"
      })
    )
  end

  defp operation_attrs(id, owner_id) do
    %{
      operation_id: id,
      operation_type: "assistant_chat",
      owner_type: "workspace",
      owner_id: owner_id,
      generation: 1,
      status: "pending",
      attempt: 0,
      external_idempotency_key: "#{id}-external"
    }
  end

  defp user_attrs(id, email) do
    %{id: id, normalized_email: email, status: "active", profile: %{}}
  end

  defp errors_on(changeset) do
    Ecto.Changeset.traverse_errors(changeset, fn {message, _opts} -> message end)
  end

  defp start_independent_repos do
    opts = [name: nil, pool: DBConnection.ConnectionPool, pool_size: 1]
    {:ok, repo_a} = Tilde.Repo.start_link(opts)
    {:ok, repo_b} = Tilde.Repo.start_link(opts)
    SystemsRuntime.Proc.unlink(repo_a)
    SystemsRuntime.Proc.unlink(repo_b)

    on_exit(fn ->
      for repo <- [repo_a, repo_b], SystemsRuntime.Proc.alive?(repo) do
        Supervisor.stop(repo)
      end
    end)

    {repo_a, repo_b}
  end

  defp concurrent_insert(repo_a, left, repo_b, right) do
    parent = SystemsRuntime.Proc.self()
    ref = SystemsRuntime.Proc.make_ref()

    tasks =
      for {repo, changeset} <- [{repo_a, left}, {repo_b, right}] do
        SystemsRuntime.Task.async(fn ->
          SystemsRuntime.Proc.send(parent, {ref, :ready, SystemsRuntime.Proc.self()})
          SystemsRuntime.Proc.receive(do: ({^ref, :go} -> insert_on(repo, changeset)))
        end)
      end

    for task <- tasks, do: settle_receive({^ref, :ready, task_pid} when task_pid == task.pid)
    for task <- tasks, do: SystemsRuntime.Proc.send(task.pid, {ref, :go})
    Enum.map(tasks, &settled_await/1)
  end

  defp insert_on!(repo, changeset) do
    {:ok, row} = insert_on(repo, changeset)
    row
  end

  defp insert_on(repo, changeset) do
    previous = Tilde.Repo.get_dynamic_repo()
    Tilde.Repo.put_dynamic_repo(repo)

    try do
      Tilde.Repo.insert(changeset)
    after
      Tilde.Repo.put_dynamic_repo(previous)
    end
  end

  defp unique(prefix) do
    "#{prefix}_#{Base.url_encode64(SystemsRuntime.Proc.random_bytes(9), padding: false)}"
  end
end
