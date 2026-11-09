import { useTildeMessages } from "@tilde/i18n/react";
import { PageLoading } from "@tilde/ui/components/PageLoading";

export function FilePreviewLoading() {
  const messages = useTildeMessages();
  return (
    <PageLoading
      data-testid="file-preview-loading"
      label={messages.file_preview_loading()}
    />
  );
}
