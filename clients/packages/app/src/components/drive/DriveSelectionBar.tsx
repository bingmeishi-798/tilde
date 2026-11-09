import { useTildeMessages } from "@tilde/i18n/react";
import { Cursor1Icon, DownloadIcon, TrashCanIcon } from "@tilde/ui/components/icons";
import { cx } from "@tilde/ui/components/utils";
import {
  SelectionBar,
  selectionBarButtonClasses,
} from "@tilde/ui/components/selection-bar";

/** The selection bar over the file list (Figma 1371:19684) with Drive's actions. */
export function DriveSelectionBar({
  count,
  onAskTildeAgent,
  onClear,
  onDelete,
  onDownloadAll,
  writable,
}: {
  count: number;
  onAskTildeAgent: () => void;
  onClear: () => void;
  onDelete: () => void;
  onDownloadAll: () => void;
  writable: boolean;
}) {
  const messages = useTildeMessages();
  return (
    <SelectionBar
      aria-label={messages.drive_selection_toolbar()}
      clearLabel={messages.drive_clear_selection()}
      clearTestId="drive-clear-selection"
      countLabel={messages.drive_selected_count({ count: String(count) })}
      onClear={onClear}
      testId="drive-selection-bar"
    >
      <button
        className={cx(selectionBarButtonClasses, "px-md")}
        data-testid="drive-ask-tilde-agent"
        onClick={onAskTildeAgent}
        type="button"
      >
        <Cursor1Icon aria-hidden className="size-5" />
        <span className="px-xxs whitespace-nowrap">
          {messages.drive_ask_tilde_agent()}
        </span>
      </button>
      <button
        className={cx(selectionBarButtonClasses, "px-md")}
        data-testid="drive-download-selected"
        onClick={onDownloadAll}
        type="button"
      >
        <DownloadIcon aria-hidden className="size-5" />
        <span className="px-xxs whitespace-nowrap">
          {messages.drive_download_all()}
        </span>
      </button>
      {writable ? (
        <button
          className={cx(selectionBarButtonClasses, "pl-md pr-lg text-error-primary")}
          data-testid="drive-delete-selected"
          onClick={onDelete}
          type="button"
        >
          <TrashCanIcon aria-hidden className="size-5" />
          <span className="px-xxs whitespace-nowrap">
            {messages.drive_delete_selected()}
          </span>
        </button>
      ) : null}
    </SelectionBar>
  );
}
