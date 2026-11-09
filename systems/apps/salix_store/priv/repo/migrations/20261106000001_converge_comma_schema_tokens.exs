defmodule SalixStore.Repo.Migrations.ConvergeCommaSchemaTokens do
  use Ecto.Migration

  # Triage projections store their schema token inside JSONB, and each table's
  # shape constraint validates that token. Runtime code now writes
  # `tilde.triage-*`, so historical rows and their constraints must move
  # together. All matching constraints are dropped first, the rows are
  # rewritten, then every constraint is restored with the current token.
  def up do
    flip("comma.", "tilde.")
  end

  def down do
    flip("tilde.", "comma.")
  end

  defp flip(from, to) do
    pattern = from <> "%"

    execute("""
    DO $$
    DECLARE r record;
    BEGIN
      CREATE TEMP TABLE converged_triage_constraints ON COMMIT DROP AS
        SELECT c.conrelid::regclass::text AS table_name,
               c.conname,
               pg_get_constraintdef(c.oid) AS definition
        FROM pg_constraint c
        JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE n.nspname = 'public'
          AND c.contype = 'c'
          AND c.conrelid::regclass::text LIKE 'triage\\_%'
          AND pg_get_constraintdef(c.oid) LIKE '%''#{from}%';

      FOR r IN SELECT * FROM converged_triage_constraints LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.table_name, r.conname);
      END LOOP;

      FOR r IN
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name LIKE 'triage\\_%'
          AND column_name IN ('body', 'payload')
      LOOP
        EXECUTE format(
          'UPDATE %I SET %I = jsonb_set(%I, ''{schema}'', to_jsonb(replace(%I ->> ''schema'', %L, %L))) WHERE %I ->> ''schema'' LIKE %L',
          r.table_name, r.column_name, r.column_name, r.column_name,
          '#{from}', '#{to}', r.column_name, '#{pattern}'
        );
      END LOOP;

      FOR r IN SELECT * FROM converged_triage_constraints LOOP
        EXECUTE format(
          'ALTER TABLE %s ADD CONSTRAINT %I %s',
          r.table_name,
          r.conname,
          replace(r.definition, '#{from}', '#{to}')
        );
      END LOOP;
    END
    $$;
    """)
  end
end