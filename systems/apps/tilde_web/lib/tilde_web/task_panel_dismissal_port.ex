defmodule TildeWeb.TaskPanelDismissalPort do
  @moduledoc "Salix IM's way to `Tilde.TaskPanelDismissals` (`:salix_im, :task_panel_dismissals`)."
  @behaviour SalixIM.Ports.TaskPanelDismissals

  @impl true
  def dismiss(user_id, dismissals), do: Tilde.TaskPanelDismissals.dismiss(user_id, dismissals)
end
