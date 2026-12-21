defmodule TildeWeb.FeishuIntegration do
  @moduledoc """
  Tilde product orchestration for one Feishu bot per Workspace.

  The tenant Feishu app store holds the bot secrets. The Workspace reference
  and the Salix connect hold only app identity. Connect validates the app with
  Feishu, prepares a disabled connect, commits the Workspace reference, then
  activates it. A refresh revalidates the same connect; a disconnect retires it
  before the reference is cleared.
  """

  alias Tilde.{FeishuLinks, Workspaces}
  alias SalixIM.Ports.ProviderAppStore
  alias SalixIM.ProviderConnects

  require Logger

  def state(user, session, workspace_id) do
    with {:ok, workspace} <- Workspaces.authorize(user, session, workspace_id) do
      {:ok, state_for(workspace)}
    end
  end

  def connect(user, session, workspace_id, attrs) when is_map(attrs) do
    FeishuLinks.with_lock(user, session, workspace_id, fn workspace, refs ->
      tenant = workspace["salix_tenant_id"]

      with {:ok, previous} <- snapshot_tenant_app(tenant),
           :ok <- configure_tenant_app(tenant, attrs, previous) do
        provider_attrs = Map.take(attrs, ["app_id", "app_name"])

        result =
          case managed_current(workspace, refs) do
            {:ok, current} -> refresh(workspace, current, provider_attrs)
            :none -> create(workspace, user, refs, provider_attrs)
          end

        restore_on_failure(result, tenant, previous)
      end
    end)
  end

  def disconnect(user, session, workspace_id) do
    FeishuLinks.with_lock(user, session, workspace_id, fn workspace, refs ->
      with :ok <- retire(workspace, refs.current),
           :ok <- FeishuLinks.put(workspace, nil),
           :ok <- clear_tenant_app(workspace["salix_tenant_id"]) do
        {:ok, state_for(workspace)}
      end
    end)
  end

  defp refresh(workspace, current, attrs) do
    tenant = workspace["salix_tenant_id"]
    group = workspace["default_group_id"]

    with {:ok, _connect} <-
           ProviderConnects.refresh_managed_feishu_im_connect(
             tenant,
             group,
             current["connect_id"],
             attrs
           ) do
      {:ok, state_for(workspace)}
    end
  end

  defp create(workspace, user, refs, attrs) do
    tenant = workspace["salix_tenant_id"]
    group = workspace["default_group_id"]

    case ProviderConnects.ensure_managed_feishu_im_connect(
           tenant,
           group,
           user["id"],
           attrs
         ) do
      {:ok, connect} ->
        id = connect["connect_id"]

        with :ok <- FeishuLinks.put(workspace, id),
             :ok <- ProviderConnects.activate_managed_feishu_im_connect(tenant, group, id) do
          {:ok, state_for(workspace)}
        else
          error ->
            _ = ProviderConnects.delete_im_connect(tenant, group, id)
            _ = FeishuLinks.put(workspace, refs.current)
            error
        end

      error ->
        error
    end
  end

  defp retire(_workspace, nil), do: :ok

  defp clear_tenant_app(tenant_id) do
    case Salix.Control.Tenants.delete_feishu_tenant_app(tenant_id) do
      :ok -> :ok
      {:error, _reason} = error -> error
    end
  end

  defp retire(workspace, connect_id) do
    case ProviderConnects.delete_im_connect(
           workspace["salix_tenant_id"],
           workspace["default_group_id"],
           connect_id
         ) do
      :ok -> :ok
      {:error, :not_found} -> :ok
      other -> other
    end
  end

  defp managed_current(workspace, refs) do
    case current_connect(workspace, refs) do
      %{"managed_by" => "tilde_product"} = connect -> {:ok, connect}
      _ -> :none
    end
  end

  # A disabled connect is still the Workspace's current connect: a connect
  # interrupted before activation must be recoverable, not orphaned.
  defp current_connect(workspace, refs) do
    case refs.current do
      nil ->
        nil

      connect_id ->
        case ProviderConnects.fetch_im_connect(workspace["default_group_id"], connect_id) do
          {:ok, connect} ->
            if connect["provider"] == "feishu" and
                 connect["tenant_id"] == workspace["salix_tenant_id"] and
                 connect["group_id"] == workspace["default_group_id"] and
                 is_nil(connect["deleted_at"]),
               do: connect,
               else: nil

          _ ->
            nil
        end
    end
  end

  defp state_for(workspace) do
    refs =
      case FeishuLinks.references(workspace["id"]) do
        {:ok, refs} -> refs
        _ -> %{current: nil}
      end

    app = tenant_app(workspace["salix_tenant_id"])

    %{
      "connection" => public_connection(current_connect(workspace, refs)),
      "app_configured" => app["app_id"] not in [nil, ""],
      "app_id" => blank_to_nil(app["app_id"]),
      "verification_configured" =>
        app["verification_token"] not in [nil, ""] or app["encrypt_key"] not in [nil, ""]
    }
  end

  defp tenant_app(tenant_id) do
    case ProviderAppStore.get_feishu_tenant_app(tenant_id) do
      {:ok, app} -> app
      _ -> %{}
    end
  end

  defp public_connection(nil), do: nil

  defp public_connection(connect) do
    connect
    |> Map.take(~w(connect_id status app_id app_name bot_open_id webhook_url connected_at))
    |> Map.put(
      "connection_active",
      connect["status"] == "connected" and is_nil(connect["disabled_at"])
    )
  end

  defp configure_tenant_app(tenant_id, attrs, previous) do
    app_id = trim(attrs["app_id"])
    app_secret = trim(attrs["app_secret"])
    verification_token = trim(attrs["verification_token"])
    encrypt_key = trim(attrs["encrypt_key"])
    stored = previous || %{}

    cond do
      app_id == "" ->
        {:error, {:bad_request, "Enter the Feishu App ID."}}

      app_secret == "" and stored["app_secret"] in [nil, ""] ->
        {:error, {:bad_request, "Enter the Feishu App Secret."}}

      app_secret == "" and stored["app_id"] not in [nil, "", app_id] ->
        {:error, {:bad_request, "Enter the App Secret for this App ID."}}

      verification_token == "" and encrypt_key == "" and stored["app_id"] not in [nil, "", app_id] ->
        {:error, {:bad_request, "Enter the Verification Token or Encrypt Key for this App ID."}}

      verification_token == "" and encrypt_key == "" and
        stored["verification_token"] in [nil, ""] and stored["encrypt_key"] in [nil, ""] ->
        {:error, {:bad_request, "Enter the Feishu Verification Token or Encrypt Key."}}

      true ->
        payload =
          %{"app_id" => app_id}
          |> maybe_put("app_secret", app_secret)
          |> maybe_put("verification_token", verification_token)
          |> maybe_put("encrypt_key", encrypt_key)

        case Salix.Control.Tenants.put_feishu_tenant_app(tenant_id, payload) do
          {:ok, _app} -> :ok
          {:error, reason} -> {:error, reason}
        end
    end
  end

  defp snapshot_tenant_app(tenant_id) do
    case ProviderAppStore.get_feishu_tenant_app(tenant_id) do
      {:ok, app} -> {:ok, app}
      :none -> {:ok, nil}
      {:error, reason} -> {:error, reason}
    end
  end

  # A refused connect must not leave a broken secret for the active connect.
  defp restore_on_failure({:ok, _state} = ok, _tenant_id, _previous), do: ok

  # With no earlier app, the entered configuration stays for a retry.
  defp restore_on_failure(error, _tenant_id, nil), do: error

  defp restore_on_failure(error, tenant_id, previous) do
    case Salix.Control.Tenants.put_feishu_tenant_app(tenant_id, previous) do
      {:ok, _app} ->
        :ok

      {:error, reason} ->
        Logger.error(
          "feishu tenant app restore failed after a refused connect: #{inspect(reason)}"
        )
    end

    error
  end

  defp maybe_put(map, _key, ""), do: map
  defp maybe_put(map, key, value), do: Map.put(map, key, value)

  defp blank_to_nil(value) when value in [nil, ""], do: nil
  defp blank_to_nil(value), do: value

  defp trim(value) when is_binary(value), do: String.trim(value)
  defp trim(_value), do: ""
end
