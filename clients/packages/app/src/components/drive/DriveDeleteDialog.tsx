import { useTildeMessages } from "@tilde/i18n/react";
import { Dialog } from "@tilde/ui/components/dialog";
import { DriveFileIcon } from "./DriveFileIcon";
import { DriveFileName } from "./DriveFileName";
import type { DriveFile } from "./driveStore";

const FILE_PREVIEW_LIMIT = 20;

/**
 * Confirms deleting one file or a selection. Deleting publishes a tombstone,
 * so the file leaves the space on every device — not just this one — which
 * is why it asks; but it does not touch the publishing device's own disk, so
 * a single Delete is enough and nothing has to be typed back. The files are
 * previewed so the user can check the selection before deleting.
 */
export function DriveDeleteDialog({
  files,
  onClose,
  onConfirm,
  progress,
}: {
  files: readonly DriveFile[];
  onClose: () => void;
  onConfirm: () => void;
  progress: number | undefined;
}) {
  const messages = useTildeMessages();
  const single = files.length === 1 ? files[0] : undefined;
  const busy = progress !== undefined;

  return (
    <Dialog
      actions={[
        {
          disabled: busy,
          hierarchy: "secondary-gray",
          label: messages.drive_delete_cancel(),
          onPress: onClose,
        },
        {
          disabled: busy,
          hierarchy: "destructive",
          label: messages.drive_delete_confirm(),
          onPress: onConfirm,
        },
      ]}
      description={
        single
          ? messages.drive_delete_description_one({ name: single.name })
          : messages.drive_delete_description_many({ count: String(files.length) })
      }
      isDismissable={!busy}
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        single
          ? messages.drive_delete_title_one({ name: single.name })
          : messages.drive_delete_title_many({ count: String(files.length) })
      }
    >
      {busy ? (
        <output>
          {messages.drive_delete_progress({
            done: String(progress),
            total: String(files.length),
          })}
        </output>
      ) : single ? null : (
        <ul
          className="m-0 flex max-h-48 list-none flex-col gap-xs overflow-y-auto rounded-xs bg-quaternary px-md py-sm"
          data-testid="drive-delete-files"
        >
          {files.slice(0, FILE_PREVIEW_LIMIT).map((file) => (
            <li className="flex items-center gap-md py-xxs" key={file.id}>
              <DriveFileIcon file={file} size="sm" />
              <DriveFileName
                className="min-w-0 flex-1 text-sm text-primary"
                name={file.name}
              />
            </li>
          ))}
          {files.length > FILE_PREVIEW_LIMIT && (
            <li className="text-sm text-secondary">
              {messages.drive_delete_preview_more({
                count: String(files.length - FILE_PREVIEW_LIMIT),
              })}
            </li>
          )}
        </ul>
      )}
    </Dialog>
  );
}
