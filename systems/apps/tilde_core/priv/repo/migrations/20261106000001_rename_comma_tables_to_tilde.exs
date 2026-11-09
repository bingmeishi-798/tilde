defmodule Tilde.Repo.Migrations.RenameCommaTablesToTilde do
  use Ecto.Migration

  # Earlier revisions of the historical migrations created `comma_*` tables,
  # indexes, constraints, sequences and a lifecycle guard function. This
  # migration carries an existing database across to the `tilde_*` namespace
  # without copying or dropping user data. Fresh installs already create the
  # `tilde_*` names, so every step is a no-op there.
  def up do
    drop_guest_placeholder_domain()
    drop_lifecycle_guard()
    rename_tables("comma", "tilde")
    rename_constraints("comma", "tilde")
    rename_indexes("comma", "tilde")
    rename_sequences("comma", "tilde")
    add_guest_placeholder_domain()
    create_lifecycle_guard("tilde")
  end

  def down do
    drop_guest_placeholder_domain()
    drop_lifecycle_guard()
    rename_sequences("tilde", "comma")
    rename_indexes("tilde", "comma")
    rename_constraints("tilde", "comma")
    rename_tables("tilde", "comma")
    add_guest_placeholder_domain()
    create_lifecycle_guard("comma")
  end

  # The guest check encodes the placeholder domain. It is dropped before the
  # rows are rewritten and re-added under its new name afterwards, so the
  # constraint never rejects the migration's own data.
  defp drop_guest_placeholder_domain do
    execute(
      "ALTER TABLE IF EXISTS comma_users DROP CONSTRAINT IF EXISTS comma_users_kind_valid"
    )

    execute(
      "ALTER TABLE IF EXISTS tilde_users DROP CONSTRAINT IF EXISTS tilde_users_kind_valid"
    )
  end

  defp add_guest_placeholder_domain do
    execute("""
    UPDATE tilde_users SET normalized_email = replace(normalized_email, '@guest.comma.invalid', '@guest.tilde.invalid')
    WHERE normalized_email LIKE '%@guest.comma.invalid';
    """)

    execute("""
    ALTER TABLE tilde_users
    ADD CONSTRAINT tilde_users_kind_valid CHECK (
      kind IN ('registered', 'guest')
      AND (kind = 'guest') = (normalized_email LIKE '%@guest.tilde.invalid')
      AND (kind = 'guest' OR (
        guest_pow_id IS NULL AND guest_claim_hash IS NULL AND guest_claim_expires_at IS NULL
        AND guest_imported_into_user_id IS NULL
      ))
      AND (guest_claim_hash IS NULL) = (guest_claim_expires_at IS NULL)
    ) NOT VALID
    """)

    execute("ALTER TABLE tilde_users VALIDATE CONSTRAINT tilde_users_kind_valid")
  end

  # The lifecycle guard is a statement trigger whose function names its epoch
  # table. Drop both prefixes before the rename and rebuild the guard under the
  # target prefix afterwards.
  defp drop_lifecycle_guard do
    execute("""
    DO $$
    DECLARE r record;
    BEGIN
      FOR r IN
        SELECT tablename FROM pg_tables
        WHERE schemaname = 'public'
          AND tablename IN ('comma_users', 'comma_auth_sessions', 'tilde_users', 'tilde_auth_sessions')
      LOOP
        EXECUTE format(
          'DROP TRIGGER IF EXISTS %I ON %I',
          r.tablename || '_session_lifecycle_writer_epoch',
          r.tablename
        );
      END LOOP;
    END
    $$;
    """)

    execute("DROP FUNCTION IF EXISTS comma_reject_session_lifecycle_epoch_write()")
    execute("DROP FUNCTION IF EXISTS tilde_reject_session_lifecycle_epoch_write()")
  end

  defp create_lifecycle_guard(prefix) do
    epoch_table = "#{prefix}_session_lifecycle_writer_epochs"
    function = "#{prefix}_reject_session_lifecycle_epoch_write"
    message = "#{prefix}_session_lifecycle_writer_epoch_active"

    execute("""
    CREATE FUNCTION #{function}()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      active_release_id text;
      active_generation bigint;
    BEGIN
      SELECT release_id, generation
      INTO active_release_id, active_generation
      FROM #{epoch_table}
      WHERE singleton_id = TRUE
        AND status = 'active';

      IF FOUND THEN
        RAISE EXCEPTION USING
          ERRCODE = 'P7501',
          MESSAGE = '#{message}',
          DETAIL = format(
            'release_id=%s generation=%s relation=%s operation=%s',
            active_release_id,
            active_generation,
            TG_TABLE_NAME,
            TG_OP
          ),
          HINT = 'retry only after the lifecycle-v1 release coordinator reopens writes';
      END IF;

      RETURN NULL;
    END
    $$;
    """)

    for table <- ["#{prefix}_users", "#{prefix}_auth_sessions"] do
      execute("""
      CREATE TRIGGER #{table}_session_lifecycle_writer_epoch
      BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
      ON #{table}
      FOR EACH STATEMENT
      EXECUTE FUNCTION #{function}();
      """)
    end
  end

  defp renamed(name, from, to) do
    "#{to}_' || substring(#{name} from #{byte_size(from) + 2})"
  end

  defp rename_tables(from, to) do
    execute("""
    DO $$
    DECLARE r record;
    BEGIN
      FOR r IN
        SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename LIKE '#{from}\\_%'
        ORDER BY tablename
      LOOP
        EXECUTE format(
          'ALTER TABLE %I RENAME TO %I',
          r.tablename,
          '#{renamed("r.tablename", from, to)}
        );
      END LOOP;
    END
    $$;
    """)
  end

  # A primary-key or unique constraint owns its backing index, so renaming the
  # constraint renames that index with it.
  defp rename_constraints(from, to) do
    execute("""
    DO $$
    DECLARE r record;
    BEGIN
      FOR r IN
        SELECT c.conrelid::regclass AS table_name, c.conname
        FROM pg_constraint c
        JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE n.nspname = 'public' AND c.conname LIKE '#{from}\\_%'
        ORDER BY c.conname
      LOOP
        EXECUTE format(
          'ALTER TABLE %s RENAME CONSTRAINT %I TO %I',
          r.table_name,
          r.conname,
          '#{renamed("r.conname", from, to)}
        );
      END LOOP;
    END
    $$;
    """)
  end

  # Indexes that back a constraint were renamed with it; only standalone
  # indexes remain.
  defp rename_indexes(from, to) do
    execute("""
    DO $$
    DECLARE r record;
    BEGIN
      FOR r IN
        SELECT i.indexname
        FROM pg_indexes i
        WHERE i.schemaname = 'public' AND i.indexname LIKE '#{from}\\_%'
          AND NOT EXISTS (
            SELECT 1
            FROM pg_constraint c
            JOIN pg_class ic ON ic.oid = c.conindid
            JOIN pg_namespace n ON n.oid = ic.relnamespace
            WHERE n.nspname = 'public' AND ic.relname = i.indexname
          )
        ORDER BY i.indexname
      LOOP
        EXECUTE format(
          'ALTER INDEX %I RENAME TO %I',
          r.indexname,
          '#{renamed("r.indexname", from, to)}
        );
      END LOOP;
    END
    $$;
    """)
  end

  defp rename_sequences(from, to) do
    execute("""
    DO $$
    DECLARE r record;
    BEGIN
      FOR r IN
        SELECT sequencename FROM pg_sequences
        WHERE schemaname = 'public' AND sequencename LIKE '#{from}\\_%'
        ORDER BY sequencename
      LOOP
        EXECUTE format(
          'ALTER SEQUENCE %I RENAME TO %I',
          r.sequencename,
          '#{renamed("r.sequencename", from, to)}
        );
      END LOOP;
    END
    $$;
    """)
  end
end