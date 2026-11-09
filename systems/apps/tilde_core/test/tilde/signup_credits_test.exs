defmodule Tilde.SignupCreditsTest do
  use Tilde.DataCase, async: false
  alias Tilde.Billing.SignupCredits

  setup do
    :ok = Ecto.Adapters.SQL.Sandbox.checkout(BillingCore.Repo)
    Ecto.Adapters.SQL.Sandbox.mode(BillingCore.Repo, {:shared, SystemsRuntime.Proc.self()})
    previous_cap = SystemsRuntime.get_env(:tilde_core, :signup_credit_daily_cap_usd)
    previous_domains = SystemsRuntime.get_env(:tilde_core, :signup_credit_excluded_domains)

    on_exit(fn ->
      if previous_domains,
        do:
          SystemsRuntime.put_env(:tilde_core, :signup_credit_excluded_domains, previous_domains),
        else: SystemsRuntime.delete_env(:tilde_core, :signup_credit_excluded_domains)
    end)

    on_exit(fn ->
      if previous_cap,
        do: SystemsRuntime.put_env(:tilde_core, :signup_credit_daily_cap_usd, previous_cap),
        else: SystemsRuntime.delete_env(:tilde_core, :signup_credit_daily_cap_usd)
    end)

    previous = SystemsRuntime.get_env(:tilde_core, :selfhost)
    SystemsRuntime.put_env(:tilde_core, :selfhost, false)
    on_exit(fn -> SystemsRuntime.put_env(:tilde_core, :selfhost, previous) end)
    :ok
  end

  test "registered Tilde users receive twenty dollars once before their default Workspace is ready" do
    {:ok, user} =
      Tilde.Accounts.get_or_create_user_by_email(
        "signup-#{SystemsRuntime.Proc.unique_integer([:positive])}@tilde.test"
      )

    workspace = create_ready_workspace!(user["id"])
    [[20_000_000, 20_000_000, nil, "tilde_signup", owner]] = grants(user["id"])
    assert owner == workspace["billing_account_id"]
    assert {:ok, _} = Tilde.WorkspaceBootstrap.ensure_default(user["id"])
    assert :ok = SignupCredits.ensure(workspace)
    assert length(grants(user["id"])) == 1

    {:ok, other} = Tilde.Workspaces.create_for_user(user["id"], %{"vm" => %{"enabled" => false}})
    :ok = BillingCore.Accounts.ensure_account(account(other))
    assert :ok = SignupCredits.ensure(other)
    assert length(grants(user["id"])) == 1

    Ecto.Adapters.SQL.query!(
      BillingCore.Repo,
      "UPDATE credit_grants SET remaining_credits=0 WHERE source_type='tilde_signup' AND source_id=$1",
      [user["id"]]
    )

    assert :ok = SignupCredits.ensure(other)
    assert [[20_000_000, 0, nil, "tilde_signup", ^owner]] = grants(user["id"])
  end

  test "the UTC daily budget counts spent gifts and skipped users never regain eligibility" do
    SystemsRuntime.put_env(:tilde_core, :signup_credit_daily_cap_usd, 20)

    {:ok, first} =
      Tilde.Accounts.get_or_create_user_by_email(
        "budget-first-#{SystemsRuntime.Proc.unique_integer([:positive])}@tilde.test"
      )

    create_ready_workspace!(first["id"])
    assert length(grants(first["id"])) == 1

    Ecto.Adapters.SQL.query!(
      BillingCore.Repo,
      "UPDATE credit_grants SET remaining_credits=0 WHERE id=$1",
      ["grant_tilde_signup_" <> first["id"]]
    )

    {:ok, denied} =
      Tilde.Accounts.get_or_create_user_by_email(
        "budget-denied-#{SystemsRuntime.Proc.unique_integer([:positive])}@tilde.test"
      )

    workspace = create_ready_workspace!(denied["id"])
    assert grants(denied["id"]) == []
    SystemsRuntime.put_env(:tilde_core, :signup_credit_daily_cap_usd, 2_000)
    assert :ok = SignupCredits.ensure(workspace)
    assert grants(denied["id"]) == []

    {:ok, yesterday} =
      Tilde.Accounts.get_or_create_user_by_email(
        "yesterday-#{SystemsRuntime.Proc.unique_integer([:positive])}@tilde.test"
      )

    Repo.get!(Tilde.Accounts.User, yesterday["id"])
    |> Ecto.Changeset.change(created_at: DateTime.add(SystemsClock.utc_now(), -86_400))
    |> Repo.update!()

    create_ready_workspace!(yesterday["id"])
    assert grants(yesterday["id"]) == []
  end

  test "aliases, relays and multiple-address providers skip gifts without merging login identities" do
    unique = SystemsRuntime.Proc.unique_integer([:positive])

    for email <- [
          "alias+#{unique}@tilde.test",
          "alias.#{unique}@gmail.com",
          "relay#{unique}@privaterelay.appleid.com",
          "relay#{unique}@sub.mozmail.com",
          "proton#{unique}@PM.ME",
          "primary#{unique}@outlook.com",
          "primary#{unique}@icloud.com",
          "primary#{unique}@fastmail.com",
          "primary#{unique}@engineer.com",
          "temporary#{unique}@mailinator.com",
          "temporary#{unique}@sharklasers.com",
          "temporary#{unique}@yop.kd2.org",
          "temporary#{unique}@team.msdc.co",
          "temporary#{unique}@uberip.com"
        ] do
      {:ok, user} = Tilde.Accounts.get_or_create_user_by_email(email)
      create_ready_workspace!(user["id"])
      assert grants(user["id"]) == []
      assert Repo.get!(Tilde.Accounts.User, user["id"]).email == String.downcase(email)
      refute Repo.get!(Tilde.Accounts.User, user["id"]).signup_credit_eligible
    end

    for domain <- ["gmail.com", "notmozmail.com", "sub.outlook.com", "tilde.test"] do
      {:ok, user} = Tilde.Accounts.get_or_create_user_by_email("primary#{unique}@#{domain}")
      create_ready_workspace!(user["id"])
      assert length(grants(user["id"])) == 1
    end
  end

  test "existing and admin-created accounts retain their credits without a registration gift" do
    {:ok, user} =
      Tilde.Accounts.create_user(%{
        "email" => "existing-#{SystemsRuntime.Proc.unique_integer([:positive])}@tilde.test"
      })

    {:ok, same} = Tilde.Accounts.get_or_create_user_by_email(user["email"])
    assert same["id"] == user["id"]
    workspace = create_ready_workspace!(user["id"])
    assert :ok = SignupCredits.ensure(workspace)
    assert grants(user["id"]) == []
  end

  test "a billing commit survives a later product failure and Workspace replacement without another gift" do
    {:ok, user} =
      Tilde.Accounts.get_or_create_user_by_email(
        "retry-#{SystemsRuntime.Proc.unique_integer([:positive])}@tilde.test"
      )

    {:ok, workspace} =
      Tilde.Workspaces.create_for_user(user["id"], %{"vm" => %{"enabled" => false}})

    :ok = BillingCore.Accounts.ensure_account(account(workspace))

    assert {:error, :after_billing_commit} =
             Repo.transaction(fn ->
               :ok = SignupCredits.ensure(workspace)
               Repo.rollback(:after_billing_commit)
             end)

    assert length(grants(user["id"])) == 1
    assert :ok = SignupCredits.ensure(workspace)

    Repo.get!(Tilde.Data.Workspace, workspace["id"])
    |> Ecto.Changeset.change(status: "deleted")
    |> Repo.update!()

    {:ok, replacement} =
      Tilde.Workspaces.create_for_user(user["id"], %{"vm" => %{"enabled" => false}})

    :ok = BillingCore.Accounts.ensure_account(account(replacement))
    assert :ok = SignupCredits.ensure(replacement)
    assert [[20_000_000, 20_000_000, nil, "tilde_signup", old_account]] = grants(user["id"])
    assert old_account == workspace["billing_account_id"]
  end

  test "selfhost stays unlimited and foreign Billing Account ownership cannot receive the gift" do
    {:ok, user} =
      Tilde.Accounts.get_or_create_user_by_email(
        "scope-#{SystemsRuntime.Proc.unique_integer([:positive])}@tilde.test"
      )

    SystemsRuntime.put_env(:tilde_core, :selfhost, true)
    workspace = create_ready_workspace!(user["id"])
    assert grants(user["id"]) == []
    SystemsRuntime.put_env(:tilde_core, :selfhost, false)

    Ecto.Adapters.SQL.query!(
      BillingCore.Repo,
      "UPDATE billing_accounts SET surface='bridge_for_teams' WHERE id=$1",
      [workspace["billing_account_id"]]
    )

    assert {:error, :billing_account_surface_mismatch} = SignupCredits.ensure(workspace)
    assert grants(user["id"]) == []
  end

  @tag sandbox: false
  test "concurrent users share the last daily gift without duplicate fulfillment" do
    unboxed = fn fun ->
      Ecto.Adapters.SQL.Sandbox.unboxed_run(Repo, fn ->
        Ecto.Adapters.SQL.Sandbox.unboxed_run(BillingCore.Repo, fun)
      end)
    end

    SystemsRuntime.put_env(:tilde_core, :signup_credit_daily_cap_usd, 20)

    fixtures =
      for _ <- 1..2 do
        unboxed.(fn ->
          {:ok, user} =
            Tilde.Accounts.get_or_create_user_by_email(
              "concurrent-#{SystemsRuntime.Proc.unique_integer([:positive])}@tilde.test"
            )

          {:ok, workspace} =
            Tilde.Workspaces.create_for_user(user["id"], %{"vm" => %{"enabled" => false}})

          :ok = BillingCore.Accounts.ensure_account(account(workspace))
          {user, workspace}
        end)
      end

    try do
      tasks =
        for {_, workspace} <- fixtures, _ <- 1..2 do
          SystemsRuntime.Task.async(fn -> unboxed.(fn -> SignupCredits.ensure(workspace) end) end)
        end

      assert Enum.map(tasks, &SystemsRuntime.Task.await(&1, :infinity)) == [:ok, :ok, :ok, :ok]

      issued = unboxed.(fn -> Enum.flat_map(fixtures, fn {user, _} -> grants(user["id"]) end) end)
      assert [[20_000_000, 20_000_000, nil, "tilde_signup", _]] = issued
    after
      for {user, workspace} <- fixtures do
        unboxed.(fn ->
          for table <- ~w(credit_grant_events credit_grants credit_balances billing_accounts) do
            column = if table == "billing_accounts", do: "id", else: "billing_account_id"

            Ecto.Adapters.SQL.query!(
              BillingCore.Repo,
              "DELETE FROM #{table} WHERE #{column}=$1",
              [
                workspace["billing_account_id"]
              ]
            )
          end

          # Only this committed fixture is removed; membership rows cascade with the Workspace.
          Ecto.Adapters.SQL.query!(
            Repo,
            "DELETE FROM oban_jobs WHERE args->>'operation_id' IN (SELECT operation_id FROM tilde_external_operations WHERE owner_id=$1)",
            [workspace["id"]]
          )

          Ecto.Adapters.SQL.query!(
            Repo,
            "DELETE FROM tilde_external_operations WHERE owner_id=$1",
            [workspace["id"]]
          )

          Ecto.Adapters.SQL.query!(Repo, "DELETE FROM tilde_workspaces WHERE id=$1", [
            workspace["id"]
          ])

          Ecto.Adapters.SQL.query!(Repo, "DELETE FROM tilde_users WHERE id=$1", [user["id"]])
        end)
      end
    end
  end

  defp account(workspace),
    do: %{
      billing_account_id: workspace["billing_account_id"],
      surface: "tilde",
      product_owner_type: "workspace",
      product_owner_id: workspace["id"],
      enforce_product_owner_identity: true
    }

  defp grants(user) do
    Ecto.Adapters.SQL.query!(
      BillingCore.Repo,
      "SELECT original_credits, remaining_credits, expires_at, source_type, billing_account_id FROM credit_grants WHERE source_type='tilde_signup' AND source_id=$1",
      [user]
    ).rows
  end
end
