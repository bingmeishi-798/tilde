defmodule Tilde.AssistantChats do
  @moduledoc """
  Resolves the current Group's one fixed Router Conversation.

  Salix owns its identity, participants, transcript, and mutations. Tilde only
  authorizes the exact Group and presents the canonical Conversation.
  """

  alias Tilde.{Conversations, Workspaces}

  def ensure_chat(user, session, group_id, opts \\ []) do
    with {:ok, workspace} <- Workspaces.authorize_group(user, session, group_id),
         {:ok, workspace} <- Tilde.Salix.Client.impl().resolve_workspace_scope(workspace),
         {:ok, conversation} <- ensure_router_conversation(workspace, opts) do
      {:ok, Conversations.present_canonical(workspace, conversation, user)}
    end
  end

  defp ensure_router_conversation(workspace, opts) do
    client = Tilde.Salix.Client.impl()
    args = if Keyword.has_key?(opts, :message_limit), do: [workspace, opts], else: [workspace]

    if Code.ensure_loaded?(client) and
         function_exported?(client, :ensure_group_router_conversation, length(args)) do
      apply(client, :ensure_group_router_conversation, args)
    else
      {:error, :salix_router_conversation_not_supported}
    end
  end
end
