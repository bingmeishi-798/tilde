defmodule TildeWeb.Application do
  @moduledoc false

  use Application

  @impl true
  def start(_type, _args) do
    :ok = TildeWeb.ClientSurface.validate_configuration!()
    register_notifier(TildeWeb.PubSubNotifier)
    register_im_notifier()
    SystemsRuntime.put_env(:salix_im, :product_activity_observer, Tilde.Analytics)
    SystemsRuntime.put_env(:salix_im, :wechat_command_handler, TildeWeb.WeChatCommands)
    SystemsRuntime.put_env(:tilde_core, :salix_client, TildeWeb.SalixClient)
    SystemsRuntime.put_env(:salix_agent, :agent_management_ports, TildeWeb.AgentManagement)
    SystemsRuntime.put_env(:salix_agent, :mobile_alarm_source, TildeWeb.MobileAlarmSource)

    SystemsRuntime.put_env(
      :salix_agent,
      :telegram_interaction_mod,
      TildeWeb.AgentTelegramInteraction
    )

    SystemsRuntime.put_env(
      :salix_agent,
      :recommendation_adapter_mod,
      TildeWeb.RecommendationRuntime
    )

    SystemsRuntime.put_env(:salix_agent, :proactive_mail_adapter, TildeWeb.ProactiveMail)
    SystemsRuntime.put_env(:salix_agent, :proactive_adapter, TildeWeb.Proactive)
    SystemsRuntime.put_env(:salix_im, :task_status_personal_adapter, TildeWeb.TelegramTaskCards)
    SystemsRuntime.put_env(:salix_im, :linear_agent_session_adapter, TildeWeb.LinearAgentSession)

    SystemsRuntime.put_env(
      :salix_im,
      :origin_provider_participants_adapter,
      TildeWeb.LinearAgentSession
    )

    SystemsRuntime.put_env(:salix_im, :task_status_observer, TildeWeb.ProactiveTask)
    SystemsRuntime.put_env(:salix_env, :device_connect_observer, TildeWeb.DeviceSetupOffers)
    SystemsRuntime.put_env(:salix_agent, :loop_authorization_adapter, TildeWeb.ProactiveWatch)
    SystemsRuntime.put_env(:salix_agent, :stations, TildeWeb.Stations)
    # The Mac apps MCP runs only for the requests of the member whose Mac it is.
    SystemsRuntime.put_env(:salix_mcp, :requester_mod, TildeWeb.MacAppsRequester)
    SystemsRuntime.put_env(:salix_env, :station_install, TildeWeb.Stations.DeviceInstall)
    SystemsRuntime.put_env(:salix_web, :station_control_plane, TildeWeb.Stations.CloudStation)
    # Coding sandboxes on L4ES are admitted with assertions the IdP signs.
    SystemsRuntime.put_env(:salix_web, :l4es_assertion_signer, TildeWeb.Coding.L4ESAssertions)
    # A coding sandbox commits as the Tilde user who owns its Task.
    SystemsRuntime.put_env(:salix_web, :coding_git_author, TildeWeb.Coding.GitAuthor)
    SystemsRuntime.put_env(:salix_web, :coding_members, TildeWeb.Coding.Members)
    SalixStore.StationMembers.register(Tilde.Stations.Members)

    unless SystemsRuntime.get_env(:tilde_web, :station_directory),
      do:
        SystemsRuntime.put_env(
          :tilde_web,
          :station_directory,
          TildeWeb.Stations.GroupDirectory
        )

    SystemsRuntime.put_env(
      :tilde_core,
      :recommendation_runtime_mod,
      TildeWeb.RecommendationRuntime
    )

    SystemsRuntime.put_env(:salix_web, :tilde_oauth_commit_mod, TildeWeb.OAuthCommit)
    # Salix reaches the Mini App owner through these ports (TildeWeb.MiniAppPort).
    SystemsRuntime.put_env(:salix_im, :mini_apps, TildeWeb.MiniAppPort)
    SystemsRuntime.put_env(:salix_im, :task_panel_dismissals, TildeWeb.TaskPanelDismissalPort)
    SystemsRuntime.put_env(:salix_web, :mini_app_deploys, TildeWeb.MiniAppPort)
    SystemsRuntime.put_env(:salix_web, :composio_signal_mod, TildeWeb.MemberSourceTriggers)

    children =
      maybe_pubsub_child(pubsub_server()) ++
        [TildeWeb.StationPresence, TildeWeb.StationReleases, TildeWeb.DictationSocket] ++
        [{SystemsRuntime.TaskSupervisor, name: TildeWeb.LinearAgent.TaskSupervisor}] ++
        TildeWeb.TelegramOIDC.child_specs() ++
        TildeWeb.IMessageRuntime.child_specs() ++
        TildeWeb.IMessagePhotonRuntime.child_specs() ++
        TildeWeb.NativePushListener.child_specs() ++
        [
          {Bandit,
           plug: TildeWeb.Router,
           port: port(),
           startup_log: false,
           http_options: [
             log_exceptions_with_status_codes: 500..599,
             log_protocol_errors: false
           ],
           thousand_island_options: [supervisor_options: [name: TildeWeb.HTTPServer]]}
        ]

    SystemsRuntime.Supervisor.start_link(children,
      strategy: :one_for_one,
      name: TildeWeb.Supervisor
    )
  end

  defp maybe_pubsub_child(name) when is_atom(name) do
    if SystemsRuntime.Proc.whereis(name) do
      []
    else
      [{Phoenix.PubSub, name: name}]
    end
  end

  defp maybe_pubsub_child(_name), do: []

  defp pubsub_server do
    SystemsRuntime.get_env(:tilde_core, :pubsub_server, TildeWeb.PubSub)
  end

  defp register_notifier(module) do
    notifiers =
      :salix_agent
      |> SystemsRuntime.get_env(:notifiers, [])
      |> List.wrap()
      |> Kernel.++([module])
      |> Enum.uniq()

    SystemsRuntime.put_env(:salix_agent, :notifiers, notifiers)
  end

  def register_im_notifier(module \\ TildeWeb.IMNotifier) do
    SystemsRuntime.put_env(:salix_im, :conversation_notifier, &module.notify/2)
  end

  def port do
    cond do
      v = SystemsRuntime.get_env(:tilde_web, :port) -> v
      v = System.get_env("TILDE_WEB_HTTP_PORT") -> String.to_integer(v)
      true -> 4200
    end
  end

  def http_port do
    case ThousandIsland.listener_info(TildeWeb.HTTPServer) do
      {:ok, {_address, bound_port}} -> bound_port
    end
  end

  def base_url, do: "http://127.0.0.1:#{http_port()}"
end
