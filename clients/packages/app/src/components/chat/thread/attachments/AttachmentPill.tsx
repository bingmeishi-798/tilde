import { FileIcon } from "@tilde/ui/components/icons";

export function AttachmentPill({
  label,
  messageId,
  position,
  size,
}: {
  label: string;
  messageId: string;
  position: number;
  size: string | undefined;
}) {
  return (
    <span
      className="tilde-chat-attachment-pill"
      data-attachment-type="file"
      data-testid={`chat-attachment-pill-${messageId}-${position}`}
    >
      <span
        aria-hidden
        className="tilde-chat-attachment-file-icon"
        data-slot="file-icon-surface"
      >
        <FileIcon className="size-3.5" />
      </span>
      <span className="tilde-chat-attachment-name">{label}</span>
      {size ? <span className="tilde-chat-attachment-size">{size}</span> : null}
    </span>
  );
}
