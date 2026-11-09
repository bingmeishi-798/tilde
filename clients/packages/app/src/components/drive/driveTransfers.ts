import type { CallFn } from "@tilde/core-client";
import { DRIVE_UPLOAD_BYTES_MAX, type DriveDownloaded } from "@tilde/core/contract";
import { messages, type TildeLocale } from "@tilde/i18n";
import { getNativeBridge, type TildeNativeBridge } from "@tilde/native-bridge";
import { toast } from "@tilde/ui/components/toast";
import { revealLabel, saveThroughBrowser } from "../../runtime-files/fileDownloads";
import type { DriveUploadSource } from "./driveDropZone";
import type { DriveFile, DriveTransfer } from "./driveStore";

/**
 * What a window shows of Drive's transfers, which the core runs
 * (`drive.download`, `drive.upload`, `drive.retryTransfer`): the toasts, a
 * web download's save through the browser, and the files a person picked,
 * staged with Main before the core imports them.
 *
 * A download's toasts are keyed by its file, so its progress is replaced by
 * its outcome under the same id.
 */

type DriveTransferBridge = Pick<
  TildeNativeBridge,
  "files" | "os" | "platform" | "synchronicity"
>;

// Match the core's two transfer slots without reading or staging the whole batch at once.
async function mapDriveBatch<T, R>(
  entries: readonly T[],
  work: (entry: T) => Promise<R>,
  concurrency = 2
): Promise<R[]> {
  const next = entries.entries();
  const results: R[] = [];
  await Promise.all(
    Array.from({ length: Math.min(concurrency, entries.length) }, async () => {
      for (const [index, entry] of next) results[index] = await work(entry);
    })
  );
  return results;
}

export interface DriveTransferDeps {
  call: CallFn;
  bridge?: DriveTransferBridge;
  locale: TildeLocale;
  /**
   * Skip the progress and success toasts. Reveal-in-Finder downloads first
   * only as a means to an end, and the Finder window that follows is its own
   * confirmation; failures still toast.
   */
  quiet?: boolean;
}

export const driveDownloadToastId = (key: string) => `tilde-drive-download-${key}`;

// Update a transfer's existing notification to its terminal result. Sonner
// resets its duration on update; a separate dismiss can overtake a queued add.

const showDownloadInProgress = (
  toastKey: string,
  fileName: string,
  locale: TildeLocale
) => {
  toast(messages.ui_file_downloading(undefined, { locale }), {
    description: fileName,
    duration: Number.POSITIVE_INFINITY,
    id: driveDownloadToastId(toastKey),
    testId: driveDownloadToastId(toastKey),
  });
};

const showDownloadFailed = (
  toastKey: string,
  description: string,
  locale: TildeLocale
) => {
  toast.error(messages.file_download_failed_title(undefined, { locale }), {
    description,
    id: driveDownloadToastId(toastKey),
    testId: driveDownloadToastId(toastKey),
  });
};

const showRevealFailed = (fileName: string, locale: TildeLocale) => {
  toast.error(messages.file_download_missing_title(undefined, { locale }), {
    description: messages.file_download_missing_description({ fileName }, { locale }),
    id: "tilde-drive-reveal-failed",
    testId: "tilde-drive-reveal-failed",
  });
};

const showOpenFailed = (fileName: string, locale: TildeLocale) => {
  toast.error(messages.file_download_open_failed_title(undefined, { locale }), {
    description: messages.file_download_open_failed_description(
      { fileName },
      { locale }
    ),
    id: "tilde-drive-reveal-failed",
    testId: "tilde-drive-reveal-failed",
  });
};

export const revealDriveDownload = (
  bridge: DriveTransferBridge,
  downloadRef: string,
  fileName: string,
  locale: TildeLocale
) => {
  void bridge.files.revealDownload({ downloadRef }).then((result) => {
    if (result.status !== "revealed") {
      showRevealFailed(fileName, locale);
    }
  });
};

const showSavedInDownloads = ({
  bridge,
  locale,
  saved,
  toastKey,
}: {
  bridge: DriveTransferBridge;
  locale: TildeLocale;
  saved: { downloadRef: string; fileName: string };
  toastKey: string;
}) => {
  toast.success(messages.file_download_complete_title(undefined, { locale }), {
    actions: [
      {
        hierarchy: "secondary-gray",
        label: revealLabel(bridge.os, locale),
        onPress: () =>
          revealDriveDownload(bridge, saved.downloadRef, saved.fileName, locale),
      },
      {
        hierarchy: "tertiary-gray",
        label: messages.file_download_open(undefined, { locale }),
        onPress: () => {
          void bridge.files
            .openDownload({ downloadRef: saved.downloadRef })
            .then((result) => {
              if (result.status !== "opened") {
                showOpenFailed(saved.fileName, locale);
              }
            });
        },
      },
    ],
    description: messages.file_download_complete_description(
      { fileName: saved.fileName },
      { locale }
    ),
    id: driveDownloadToastId(toastKey),
    testId: driveDownloadToastId(toastKey),
  });
};

/** Shows a finished download: Main saved it, or the browser saves its bytes now. */
function showDownloaded(
  downloaded: DriveDownloaded,
  fileName: string,
  toastKey: string,
  { bridge = getNativeBridge(), locale, quiet = false }: DriveTransferDeps
) {
  if ("saved" in downloaded) {
    if (!quiet)
      showSavedInDownloads({
        bridge,
        locale,
        saved: downloaded.saved,
        toastKey: toastKey,
      });
    return;
  }
  saveThroughBrowser(
    new Blob([downloaded.bytes as Uint8Array<ArrayBuffer>], {
      type: downloaded.mediaType,
    }),
    fileName
  );
  if (quiet) return;
  toast.success(messages.file_download_complete_title(undefined, { locale }), {
    description: messages.file_download_complete_browser_description(
      { fileName },
      { locale }
    ),
    id: driveDownloadToastId(toastKey),
    testId: driveDownloadToastId(toastKey),
  });
}

export async function downloadDriveFile(
  file: Pick<DriveFile, "id" | "name">,
  deps: DriveTransferDeps
): Promise<boolean> {
  const { call, locale, quiet = false } = deps;
  if (!quiet) showDownloadInProgress(file.id, file.name, locale);
  let downloaded: DriveDownloaded;
  try {
    downloaded = await call("drive.download", { file: file.id });
  } catch {
    showDownloadFailed(
      file.id,
      messages.file_download_failed_description({ fileName: file.name }, { locale }),
      locale
    );
    return false;
  }
  showDownloaded(downloaded, file.name, file.id, deps);
  return true;
}

/**
 * Downloads a selection as one operation: every file gets its own transfer
 * row, but the toasts collapse into a single summary, so picking ten files
 * does not stack ten progress cards in the corner. Files that fail fail their
 * own row, as they would alone, and are counted in the summary.
 */
export async function downloadDriveFiles(
  files: readonly Pick<DriveFile, "id" | "name">[],
  deps: DriveTransferDeps
): Promise<void> {
  if (files.length === 0) return;
  const { locale } = deps;
  const toastId = "tilde-drive-download-all";
  toast(messages.ui_file_downloading(undefined, { locale }), {
    description: messages.drive_download_all_progress(
      { count: String(files.length) },
      { locale }
    ),
    duration: Number.POSITIVE_INFINITY,
    id: toastId,
    testId: toastId,
  });

  const outcomes = await mapDriveBatch(files, (file) =>
    downloadDriveFile(file, { ...deps, quiet: true })
  );
  const saved = outcomes.filter(Boolean).length;
  const failed = outcomes.length - saved;

  if (saved === 0) {
    toast.error(messages.file_download_failed_title(undefined, { locale }), {
      description: messages.drive_download_all_failed(
        { count: String(failed) },
        { locale }
      ),
      id: toastId,
      testId: toastId,
    });
    return;
  }
  toast.success(messages.file_download_complete_title(undefined, { locale }), {
    description:
      failed === 0
        ? messages.drive_download_all_complete({ count: String(saved) }, { locale })
        : messages.drive_download_all_partial(
            { failed: String(failed), saved: String(saved) },
            { locale }
          ),
    id: toastId,
    testId: toastId,
  });
}

/**
 * Uploads picked or dropped files into a space (Electron): each is staged with
 * Main, which keeps its path, and the core imports what was staged. A folder
 * upload carries each file's relative directory from the picker or drop.
 */
export async function uploadDriveFiles(
  sources: readonly DriveUploadSource[],
  target: {
    folderPath?: string;
    spaceId: string;
    hosted?: boolean;
    groupId?: string | undefined;
  },
  { bridge = getNativeBridge(), call, locale }: DriveTransferDeps,
  onProgress?: (settled: number, uploaded: number) => void
): Promise<void> {
  // A hosted Drive has no local node to import a staged file. Its bytes go
  // straight to the server; `stageImport` returns a Synchronicity UUID, not
  // the LFI ref `api.raw` would expect.
  const destination = {
    space: target.spaceId,
    ...(target.folderPath ? { folderPath: target.folderPath } : {}),
  };
  const deferRefresh = target.hosted && sources.length > 1;
  let uploaded = 0;
  const report = (settled: number, count: number) => {
    uploaded += count;
    onProgress?.(settled, count);
  };
  const uploadBytes = async (unstaged: readonly DriveUploadSource[]) => {
    // A repeated destination keeps the picker/drop order for overwrites.
    const distinct = new Set(
      unstaged.map(({ file, relativeDir }) => `${relativeDir}/${file.name}`)
    );
    await mapDriveBatch(
      unstaged,
      async ({ file, relativeDir }) => {
        if (file.size > DRIVE_UPLOAD_BYTES_MAX) {
          report(1, 0);
          return;
        }
        let count = 0;
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const result = await call("drive.uploadBytes", {
            ...destination,
            ...(target.groupId ? { group: target.groupId } : {}),
            ...(deferRefresh ? { deferRefresh: true } : {}),
            files: [
              { name: file.name, bytes, ...(relativeDir ? { relativeDir } : {}) },
            ],
          });
          count = result?.uploaded ?? 0;
        } catch {
          // An unreadable source or a rejected call counts as incomplete.
        }
        report(1, count);
      },
      distinct.size === unstaged.length ? 2 : 1
    );
  };

  if (target.hosted) {
    await uploadBytes(sources);
    if (deferRefresh && uploaded > 0)
      await call("drive.refresh", {}).catch(() => undefined);
  } else {
    // Submit staged files in small groups so a large pick starts uploading early.
    const stageBatchSize = 32;
    for (let offset = 0; offset < sources.length; offset += stageBatchSize) {
      const batch = sources.slice(offset, offset + stageBatchSize);
      const staged = await mapDriveBatch(batch, async ({ file, relativeDir }) => {
        const result = await bridge.synchronicity
          .stageImport({ source: file })
          .catch(() => ({ status: "unavailable" }) as const);
        return result.status === "staged"
          ? {
              ref: result.ref,
              name: file.name,
              ...(relativeDir ? { relativeDir } : {}),
            }
          : null;
      });
      const files = staged.filter((file) => file !== null);
      if (files.length > 0) {
        const result = await call("drive.upload", { ...destination, files }).catch(
          () => undefined
        );
        report(files.length, result?.uploaded ?? 0);
      }
      // If Main couldn't stage a pick, the window can still send its bytes.
      await uploadBytes(batch.filter((_source, index) => staged[index] === null));
    }
  }
  if (uploaded < sources.length)
    toast.error(messages.drive_upload_failed_publish(undefined, { locale }), {
      description: messages.drive_upload_incomplete(
        { uploaded: String(uploaded), total: String(sources.length) },
        { locale }
      ),
      id: "tilde-drive-upload-failed",
      testId: "tilde-drive-upload-failed",
    });
}

/** Runs a failed transfer again; a download shows its outcome as a first one does. */
export async function retryDriveTransfer(
  transfer: DriveTransfer,
  deps: DriveTransferDeps
): Promise<void> {
  const { call, locale } = deps;
  const toastKey = transfer.fileId ?? transfer.id;
  const download = transfer.direction === "download";
  if (download) showDownloadInProgress(toastKey, transfer.fileName, locale);
  try {
    const downloaded = await call("drive.retryTransfer", { transfer: transfer.id });
    if (downloaded) showDownloaded(downloaded, transfer.fileName, toastKey, deps);
  } catch {
    if (download)
      showDownloadFailed(
        toastKey,
        messages.file_download_failed_description(
          { fileName: transfer.fileName },
          { locale }
        ),
        locale
      );
  }
}
