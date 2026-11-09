defmodule BillingCore.Repo.Migrations.ConvergeCommaBrandValues do
  use Ecto.Migration

  # Historical rows carry the former product token in durable columns. Current
  # readers only accept `tilde`/`tilde_signup`, so a historical row would stop
  # matching its own reader. Rewrite the values once.
  def up do
    # `billing_accounts` has `UNIQUE (surface, product_owner_type,
    # product_owner_id)`: a row whose owner already has a `tilde` account stays
    # as it is, so the rewrite cannot collide.
    execute("""
    UPDATE billing_accounts a
    SET surface = 'tilde'
    WHERE a.surface = 'comma'
      AND NOT EXISTS (
        SELECT 1 FROM billing_accounts t
        WHERE t.surface = 'tilde'
          AND t.product_owner_type = a.product_owner_type
          AND t.product_owner_id = a.product_owner_id
      )
    """)

    for table <- ["billing_packages", "billing_provider_customers"] do
      execute("""
      UPDATE #{table}
      SET surface = 'tilde'
      WHERE surface = 'comma'
      """)

      execute("""
      UPDATE #{table}
      SET metadata = jsonb_set(metadata, '{surface}', '"tilde"', true)
      WHERE metadata ->> 'surface' = 'comma'
      """)
    end

    execute("""
    UPDATE billing_package_versions
    SET surface = 'tilde'
    WHERE surface = 'comma'
    """)

    execute("""
    UPDATE billing_package_versions
    SET usage_policy = jsonb_set(usage_policy, '{surface}', '"tilde"', true)
    WHERE usage_policy ->> 'surface' = 'comma'
    """)

    for table <- ["billing_subscriptions", "billing_one_time_purchases"] do
      execute("""
      UPDATE #{table}
      SET surface = 'tilde'
      WHERE surface = 'comma'
      """)

      execute("""
      UPDATE #{table}
      SET source_metadata = jsonb_set(source_metadata, '{surface}', '"tilde"', true)
      WHERE source_metadata ->> 'surface' = 'comma'
      """)
    end

    execute("""
    UPDATE credit_grants
    SET source_type = 'tilde_signup'
    WHERE source_type = 'comma_signup'
    """)

    execute("DROP INDEX IF EXISTS credit_grants_signup_budget_idx")
    execute("""
    CREATE INDEX credit_grants_signup_budget_idx
      ON credit_grants (inserted_at)
      WHERE source_type = 'tilde_signup'
    """)
  end

  # A rollback cannot restore `comma_signup` rows: this release's readers
  # accept only `tilde_signup`, and the table rename already moved the
  # `comma_*` tables this migration runs beside.
  def down do
    :ok
  end
end