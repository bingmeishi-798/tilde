defmodule SalixStore.FeishuTenantApps do
  @moduledoc """
  Postgres data access for Feishu bot app records (docs/storage-search.md).

  One row per tenant, a field-parity image of the retired S3 blob
  (`ctl/feishu/tenant_apps/{tenant_id}.json`): string-keyed maps in and out,
  `updated_at` in epoch seconds exactly as `Salix.Control.Store.now/0` produced.
  The app id stays plaintext. The three bot secrets (`app_secret`,
  `verification_token`, `encrypt_key`) are sealed at rest with AES-256-GCM,
  bound to the tenant and field name; legacy plaintext rows remain readable
  until `encrypt_legacy_rows/0` or the next write seals them. Callers keep the
  same plaintext map interface, so `Salix.Control.Tenants` keeps all its
  merge/redaction logic and never sees Ecto.
  """

  import Ecto.Query

  alias SalixStore.{Crypto, Repo}

  @secret_fields ~w(app_secret verification_token encrypt_key)
  @sealed_prefix "v1."

  defmodule Row do
    @moduledoc false
    use Ecto.Schema

    @primary_key {:tenant_id, :string, autogenerate: false}
    schema "feishu_tenant_apps" do
      field(:app_id, :string)
      field(:app_secret, :string)
      field(:verification_token, :string)
      field(:encrypt_key, :string)
      field(:updated_at, :utc_datetime_usec)
    end
  end

  @spec get(String.t()) :: {:ok, map()} | {:error, :not_found | :unavailable}
  def get(tenant_id) when is_binary(tenant_id) do
    case Repo.get(Row, tenant_id) do
      nil ->
        {:error, :not_found}

      %Row{} = row ->
        try do
          {:ok, to_record(row)}
        rescue
          _ -> {:error, :unavailable}
        end
    end
  end

  @doc "Create or replace the record for `tenant_id`."
  @spec put(map()) :: {:ok, map()}
  def put(%{"tenant_id" => tenant_id} = record) when is_binary(tenant_id) do
    row = from_record(record)

    {:ok, _} =
      Repo.insert(row,
        on_conflict:
          {:replace, [:app_id, :app_secret, :verification_token, :encrypt_key, :updated_at]},
        conflict_target: :tenant_id,
        # The row carries the Feishu bot secrets; keep them out of the Ecto query
        # log (which prints bind parameters at debug level).
        log: false
      )

    {:ok, to_record(row)}
  end

  @spec delete(String.t()) :: :ok
  def delete(tenant_id) when is_binary(tenant_id) do
    Row |> where([r], r.tenant_id == ^tenant_id) |> Repo.delete_all()
    :ok
  end

  @doc "Seal any legacy plaintext secret rows in place. Idempotent."
  @spec encrypt_legacy_rows() :: :ok | {:error, :unavailable}
  def encrypt_legacy_rows do
    Row
    |> Repo.all()
    |> Enum.reduce_while(:ok, fn row, :ok ->
      if legacy_row?(row) do
        sealed = row |> to_record() |> seal_secrets()

        case Repo.update_all(
               from(r in Row, where: r.tenant_id == ^row.tenant_id),
               set: [
                 app_secret: sealed["app_secret"],
                 verification_token: sealed["verification_token"],
                 encrypt_key: sealed["encrypt_key"]
               ],
               log: false
             ) do
          {1, _} -> {:cont, :ok}
          _ -> {:halt, {:error, :unavailable}}
        end
      else
        {:cont, :ok}
      end
    end)
  end

  @doc """
  Idempotent import for the cutover step. A pre-existing identical row is fine;
  a pre-existing divergent row is a hard error (the equality gate must abort).
  """
  @spec import_record(map()) :: :ok | {:error, {:divergent_row, String.t()}}
  def import_record(%{"tenant_id" => tenant_id} = record) when is_binary(tenant_id) do
    row = from_record(record)
    Repo.insert(row, on_conflict: :nothing, conflict_target: :tenant_id, log: false)

    case Repo.get(Row, tenant_id) do
      %Row{} = landed ->
        if to_record(landed) == canonical(record),
          do: :ok,
          else: {:error, {:divergent_row, tenant_id}}

      nil ->
        {:error, {:divergent_row, tenant_id}}
    end
  end

  @doc "Every row as a canonical record, for the cutover equality gate."
  @spec all_records() :: [map()]
  def all_records do
    Row |> Repo.all() |> Enum.map(&to_record/1)
  end

  @doc "Canonical comparable shape of an S3-or-PG record."
  @spec canonical(map()) :: map()
  def canonical(record) when is_map(record) do
    %{
      "tenant_id" => record["tenant_id"],
      "app_id" => record["app_id"] || "",
      "app_secret" => record["app_secret"] || "",
      "verification_token" => record["verification_token"] || "",
      "encrypt_key" => record["encrypt_key"] || "",
      "updated_at" => record["updated_at"]
    }
  end

  @doc false
  # Shared with the memory implementation.
  def to_record(%Row{} = row) do
    %{
      "tenant_id" => row.tenant_id,
      "app_id" => row.app_id,
      "app_secret" => unseal_secret!(row.app_secret, row.tenant_id, "app_secret"),
      "verification_token" =>
        unseal_secret!(row.verification_token, row.tenant_id, "verification_token"),
      "encrypt_key" => unseal_secret!(row.encrypt_key, row.tenant_id, "encrypt_key"),
      "updated_at" => DateTime.to_unix(row.updated_at, :second)
    }
  end

  @doc false
  def from_record(record) do
    sealed = seal_secrets(record)

    %Row{
      tenant_id: record["tenant_id"],
      app_id: record["app_id"] || "",
      app_secret: sealed["app_secret"],
      verification_token: sealed["verification_token"],
      encrypt_key: sealed["encrypt_key"],
      updated_at: DateTime.from_unix!((record["updated_at"] || 0) * 1_000_000, :microsecond)
    }
  end

  defp seal_secrets(record) do
    Enum.reduce(@secret_fields, record, fn field, acc ->
      case Crypto.seal_feishu_tenant_app_secret(
             acc[field] || "",
             acc["tenant_id"],
             field
           ) do
        {:ok, sealed} -> Map.put(acc, field, sealed)
        {:error, reason} -> raise "feishu tenant app secret seal failed: #{inspect(reason)}"
      end
    end)
  end

  defp unseal_secret!(value, tenant_id, field) do
    case Crypto.unseal_feishu_tenant_app_secret(value, tenant_id, field) do
      {:ok, plaintext} -> plaintext
      {:error, reason} -> raise "feishu tenant app secret unseal failed: #{inspect(reason)}"
    end
  end

  defp legacy_row?(%Row{} = row) do
    Enum.any?(@secret_fields, fn field ->
      value = Map.fetch!(row, String.to_atom(field))
      is_binary(value) and value != "" and not String.starts_with?(value, @sealed_prefix)
    end)
  end
end
