defmodule Salix.Bindings.LocalDrive do
  @moduledoc """
  `SalixAgent.Drive` over this instance's own object store.

  A personal Tilde deployment has no Synchronicity control plane, so the
  workspace Drive would otherwise answer `409 drive_unavailable`. This binding
  gives it a plain S3/MinIO home instead: every group's Drive is the
  `tilde-drive/<group_id>/` prefix of the bucket `salix_store` already uses.

  The object store has no directories, so a directory exists while any object
  lives under `<path>/`. Listing one level uses the S3 delimiter, which makes a
  directory appear once whether or not a zero-byte `<path>/` marker was
  written. Empty directories therefore last only as long as that marker.

  This is a single-machine Drive, not Synchronicity: there is no device
  versioning, merge, or conflict resolution. A file written here is visible to
  the web client and to agents at once; a deployment that binds a working
  Synchronicity control plane keeps using that instead.
  """

  @behaviour SalixAgent.Drive

  alias SalixStore.S3

  @root "tilde-drive"
  @page_size 1_000
  @max_path_bytes 4_096

  @impl true
  def list(group_id, path) do
    with {:ok, path} <- normalize(group_id, path) do
      collect(group_id, list_prefix(group_id, path), group_prefix(group_id), nil, %{})
    end
  end

  @impl true
  def list_page(group_id, cursor) do
    with :ok <- group_id(group_id) do
      prefix = group_prefix(group_id)
      opts = [max_keys: @page_size] ++ if(cursor, do: [continuation_token: cursor], else: [])

      with {:ok, %{objects: objects, next: next}} <- S3.list(prefix, opts) do
        entries =
          objects
          |> Enum.filter(&String.starts_with?(&1.key, prefix))
          |> Enum.reduce(%{}, &put_object(&1, prefix, &2))
          |> Map.values()
          |> Enum.sort_by(& &1.path)

        {:ok, entries, next}
      end
    end
  end

  @impl true
  def stat(group_id, path) do
    with {:ok, path} <- normalize(group_id, path) do
      case path do
        "" -> {:ok, root_entry()}
        path -> stat_path(group_id, path)
      end
    end
  end

  @impl true
  def read(group_id, path, max_bytes) when is_integer(max_bytes) and max_bytes > 0 do
    with {:ok, path} <- normalize(group_id, path),
         :ok <- file_path(path),
         key = object_key(group_id, path),
         {:ok, %{size: size}} <- S3.head(key) do
      cond do
        size == 0 ->
          {:ok, "", false}

        size <= max_bytes ->
          case S3.get(key) do
            {:ok, %{body: body}} -> {:ok, body, false}
            {:error, reason} -> {:error, reason}
          end

        true ->
          case S3.get(key, range: {0, max_bytes}) do
            {:ok, %{body: body}} -> {:ok, body, true}
            {:error, reason} -> {:error, reason}
          end
      end
    end
  end

  def read(_group_id, _path, _max_bytes), do: {:error, :invalid_max_bytes}

  @impl true
  def stream(group_id, path) do
    with {:ok, path} <- normalize(group_id, path),
         :ok <- file_path(path),
         key = object_key(group_id, path),
         {:ok, %{size: size}} <- S3.head(key),
         {:ok, stream} <- S3.stream(key) do
      {:ok, stream, size}
    end
  end

  @impl true
  def write(group_id, path, body, size) when is_integer(size) and size >= 0 do
    with {:ok, path} <- normalize(group_id, path),
         :ok <- file_path(path) do
      key = object_key(group_id, path)
      opts = [content_type: "application/octet-stream"]

      result =
        if is_binary(body) or is_list(body) do
          S3.put(key, body, opts)
        else
          S3.put_stream(key, body, opts)
        end

      case result do
        {:ok, _meta} -> {:ok, %{size: size, root: nil}}
        {:error, reason} -> {:error, reason}
      end
    end
  end

  def write(_group_id, _path, _body, _size), do: {:error, :invalid_size}

  @impl true
  def delete(group_id, path) do
    with {:ok, path} <- normalize(group_id, path),
         :ok <- file_path(path) do
      case S3.delete(object_key(group_id, path)) do
        :ok -> {:ok, %{withdrawn: true, still_published: false}}
        {:error, :not_found} -> {:ok, %{withdrawn: false, still_published: false}}
        {:error, reason} -> {:error, reason}
      end
    end
  end

  @impl true
  def status(group_id) do
    with :ok <- group_id(group_id) do
      case S3.list(group_prefix(group_id), max_keys: 1) do
        {:ok, _page} ->
          {:ok,
           %{
             available: true,
             writable: true,
             detail: "the Drive is this instance's own object storage"
           }}

        {:error, reason} ->
          {:ok,
           %{
             available: false,
             writable: false,
             detail: "the Drive's object storage is unreachable: #{inspect(reason)}"
           }}
      end
    end
  end

  # ---- stat ----

  defp stat_path(group_id, path) do
    key = object_key(group_id, path)

    case S3.head(key) do
      {:ok, meta} ->
        {:ok, file_entry(path, meta.size, meta.last_modified)}

      {:error, :not_found} ->
        if directory?(group_id, path), do: {:ok, dir_entry(path)}, else: {:error, :not_found}

      {:error, reason} ->
        {:error, reason}
    end
  end

  defp directory?(group_id, path) do
    case S3.list(object_key(group_id, path) <> "/", max_keys: 1) do
      {:ok, %{objects: objects, common_prefixes: prefixes}} ->
        objects != [] or prefixes != []

      {:error, _reason} ->
        false
    end
  end

  # ---- listing ----

  defp collect(group_id, query_prefix, root_prefix, token, acc) do
    opts =
      [delimiter: "/", max_keys: @page_size] ++
        if(token, do: [continuation_token: token], else: [])

    case S3.list(query_prefix, opts) do
      {:ok, %{objects: objects, common_prefixes: prefixes, next: next}} ->
        acc =
          objects
          |> Enum.reduce(acc, &put_object(&1, root_prefix, &2))
          |> then(fn acc -> Enum.reduce(prefixes, acc, &put_dir(&1, root_prefix, &2)) end)

        if next do
          collect(group_id, query_prefix, root_prefix, next, acc)
        else
          {:ok, acc |> Map.values() |> Enum.sort_by(& &1.path)}
        end

      {:error, reason} ->
        {:error, reason}
    end
  end

  defp put_object(%{key: key} = object, prefix, acc) do
    relative = String.replace_prefix(key, prefix, "")

    cond do
      relative == "" ->
        acc

      String.ends_with?(relative, "/") ->
        put_dir(key, prefix, acc)

      true ->
        Map.put(acc, relative, %{
          path: relative,
          name: Path.basename(relative),
          kind: "file",
          size: object.size,
          modified_at: modified_at(object.last_modified)
        })
    end
  end

  defp put_dir(full, prefix, acc) do
    relative =
      full
      |> String.replace_prefix(prefix, "")
      |> String.trim_trailing("/")

    if relative == "" do
      acc
    else
      Map.put_new(acc, relative, %{
        path: relative,
        name: Path.basename(relative),
        kind: "dir",
        size: 0,
        modified_at: nil
      })
    end
  end

  defp modified_at(nil), do: nil

  defp modified_at(value) when is_binary(value) do
    case DateTime.from_iso8601(value) do
      {:ok, datetime, _offset} -> DateTime.to_unix(datetime)
      _ -> nil
    end
  end

  defp modified_at(_value), do: nil

  # ---- paths and keys ----

  defp normalize(group_id, path) do
    with :ok <- group_id(group_id),
         {:ok, path} <- normalize_path(path) do
      {:ok, path}
    end
  end

  defp group_id(group_id) when is_binary(group_id) and group_id != "" do
    if String.contains?(group_id, ["/", "\\", "\0"]) or group_id in [".", ".."] do
      {:error, :invalid_group_id}
    else
      :ok
    end
  end

  defp group_id(_group_id), do: {:error, :invalid_group_id}

  defp normalize_path(path) when is_binary(path) and byte_size(path) <= @max_path_bytes do
    cond do
      path == "" ->
        {:ok, ""}

      String.starts_with?(path, "/") or String.ends_with?(path, "/") ->
        {:error, :invalid_path}

      String.contains?(path, "\0") ->
        {:error, :invalid_path}

      Enum.any?(String.split(path, "/"), &(&1 in ["", ".", ".."])) ->
        {:error, :invalid_path}

      true ->
        {:ok, path}
    end
  end

  defp normalize_path(_path), do: {:error, :invalid_path}

  defp file_path(""), do: {:error, :is_a_directory}
  defp file_path(_path), do: :ok

  defp group_prefix(group_id), do: @root <> "/" <> group_id <> "/"

  defp list_prefix(group_id, ""), do: group_prefix(group_id)
  defp list_prefix(group_id, path), do: group_prefix(group_id) <> path <> "/"

  defp object_key(group_id, path), do: group_prefix(group_id) <> path

  defp root_entry do
    %{path: "", name: "", kind: "dir", size: 0, modified_at: nil}
  end

  defp dir_entry(path) do
    %{path: path, name: Path.basename(path), kind: "dir", size: 0, modified_at: nil}
  end

  defp file_entry(path, size, last_modified) do
    %{
      path: path,
      name: Path.basename(path),
      kind: "file",
      size: size,
      modified_at: modified_at(last_modified)
    }
  end
end
