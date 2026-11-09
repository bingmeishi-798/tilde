import type { DriveFile, DriveSpace, DriveValue } from "@tilde/core/contract";
import { installNativeBridgeMock } from "@tilde/test-utils/native-bridge";
import { render, screen, waitFor, within } from "@tilde/test-utils/render";
import { createScriptedCore } from "@tilde/test-utils/scripted-core";
import { Toaster } from "@tilde/ui/components/toast";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetDriveStoreForTest } from "../driveStore";

// Drive's page over a scripted core: what it shows of the core's `drive` and which calls it makes.
// What those calls do — the node, the hosted Drive, System Files — is tested in packages/core/test/drive-files.test.ts.

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
}));
vi.mock("../../chat/ChatProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../chat/ChatProvider")>()),
  useChatRegistry: () => ({}),
}));
vi.mock("../../chat-sidebar/ChatSidebarContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../chat-sidebar/ChatSidebarContext")>()),
  useChatSidebarActions: () => ({
    closeDrivePreview: vi.fn(),
    openDrivePreview: vi.fn(),
  }),
  useRegisterChatSidebarHost: () => {},
}));

const { DriveRoute } = await import("../DriveRoute");
const { DrivePreviewPanel } = await import("../DrivePreviewPanel");

const file = (
  id: string,
  name: string,
  sizeBytes: number,
  extra: Partial<DriveFile> = {}
) =>
  ({
    contentsHash: `hash-${id}`,
    deviceId: "this-mac",
    id,
    modifiedAt: 1_750_000_000_000,
    name,
    sizeBytes,
    spaceId: "space-a",
    ...extra,
  }) satisfies DriveFile;

const folderA: DriveSpace = {
  id: "space-a",
  name: "Folder A",
  originPath: "/Users/me/Folder A",
  synced: false,
  writable: true,
};
const shared: DriveSpace = { id: "space-shared", name: "Shared", writable: false };

function deviceDrive(): DriveValue {
  return {
    node: { status: "ready" },
    devices: [{ id: "this-mac", label: "This Mac", current: true }],
    spaces: [folderA, shared],
    files: [
      file("pdf", "Openai.pdf", 900_000),
      file("logo", "logo.svg", 300),
      file("shot", "Screenshot.png", 40_000),
    ],
    originDeviceId: "this-mac",
    versionPolicy: "newest",
    localSyncEnabled: false,
    localSyncRoot: "/Users/me/Drive",
    syncHistory: [],
    transfers: [],
  };
}

/** The page over a core holding `drive`; `answer` answers each call and may change `drive`, which the page is then sent. */
function renderDrive(
  drive: DriveValue,
  answer: (name: string, params: Record<string, unknown>) => unknown = () => null
) {
  const core = createScriptedCore({
    values: (topic) => (topic.topic === "drive" ? drive : undefined),
    calls: async (name, params) => {
      const result = await answer(name, params as Record<string, unknown>);
      core.changed("drive");
      return result;
    },
  });
  const user = userEvent.setup();
  render(
    core.wrap(
      <>
        <DriveRoute />
        <Toaster />
      </>
    )
  );
  return { core, user };
}

beforeEach(() => {
  // jsdom has no layout; the virtualized file list renders rows for an 800px viewport.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  installNativeBridgeMock({ platform: "electron" });
  resetDriveStoreForTest();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const openMenu = (user: ReturnType<typeof userEvent.setup>, target: Element) =>
  user.pointer({ keys: "[MouseRight]", target });

const menuItems = async () =>
  within(await screen.findByRole("menu"))
    .getAllByRole("menuitem")
    .map((item) => item.textContent);

const fileRows = () => screen.getAllByTestId(/^drive-file-(pdf|logo|shot)$/);

it("sorts by the header, and deletes the selection through the core", async () => {
  const drive = deviceDrive();
  const { core, user } = renderDrive(drive, (name, params) => {
    if (name === "drive.delete") {
      const gone = new Set(params.files as string[]);
      drive.files = drive.files.filter((entry) => !gone.has(entry.id));
    }
    return null;
  });
  const byName = await screen.findByTestId("drive-sort-name");
  // Name ascending is the resting sort, case-insensitive and natural.
  expect(byName).toHaveAttribute("data-sort-direction", "asc");
  await waitFor(() =>
    expect(fileRows()[0]).toHaveAttribute("data-testid", "drive-file-logo")
  );
  await user.click(screen.getByTestId("drive-sort-size"));
  await user.click(screen.getByTestId("drive-sort-size"));
  expect(screen.getByTestId("drive-sort-size")).toHaveAttribute(
    "data-sort-direction",
    "desc"
  );
  expect(fileRows()[0]).toHaveAttribute("data-testid", "drive-file-pdf");

  await user.click(screen.getByRole("checkbox", { name: "Select all files" }));
  expect(await screen.findByTestId("drive-selection-bar")).toHaveTextContent(
    "3 selected"
  );
  await user.click(await screen.findByTestId("drive-delete-selected"));
  // The selection is confirmed as a list, so "3 files" is never a guess.
  const dialog = await screen.findByRole("dialog", { name: "Delete 3 files?" });
  expect(
    within(within(dialog).getByTestId("drive-delete-files")).getAllByRole("listitem")
  ).toHaveLength(3);
  await user.click(within(dialog).getByRole("button", { name: "Delete" }));
  expect(await screen.findByText("Folder is empty")).toBeInTheDocument();
  expect(core.sentTo("drive.delete")).toEqual([{ files: ["pdf", "logo", "shot"] }]);
  expect(screen.queryByTestId("drive-selection-bar")).toBeNull();
});

it("deletes a large folder from its parent and retains the rest after a failed batch", async () => {
  const drive = deviceDrive();
  drive.spaces = [{ ...folderA, groupId: "grp_w1", remote: true }];
  drive.files = Array.from({ length: 2001 }, (_, index) =>
    file(`large-${index}`, `${index}.txt`, 1, { folderPath: "large/nested" })
  );
  const ids = drive.files.map((entry) => entry.id);
  const first = { files: ids.slice(0, 1000), group: "grp_w1" };
  const second = { files: ids.slice(1000, 2000), group: "grp_w1" };
  const last = { files: ids.slice(2000), group: "grp_w1" };
  const failSecond = Promise.withResolvers<void>();
  let attempts = 0;
  const { core, user } = renderDrive(drive, async (name, params) => {
    if (name === "drive.delete") {
      const batch = params.files as string[];
      if (batch.length > 1000) throw new Error("Delete batch too large");
      if (++attempts === 2) {
        await failSecond.promise;
        throw new Error("Delete failed");
      }
      const gone = new Set(batch);
      drive.files = drive.files.filter((entry) => !gone.has(entry.id));
    }
    return null;
  });

  const folder = await screen.findByTestId("drive-folder-large");
  await user.click(within(folder).getByRole("checkbox"));
  await user.click(await screen.findByTestId("drive-delete-selected"));
  const dialog = await screen.findByRole("dialog", { name: "Delete 2001 files?" });
  expect(within(dialog).getByText("And 1981 more files")).toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() =>
    expect(within(dialog).getByRole("status")).toHaveTextContent("1000 of 2001")
  );
  expect(within(dialog).getByRole("button", { name: "Delete" })).toBeDisabled();
  failSecond.resolve();
  expect(await screen.findByTestId("tilde-drive-delete")).toHaveTextContent(
    "1000 of 2001 files were confirmed deleted"
  );
  expect(core.sentTo("drive.delete")).toEqual([first, second]);
  expect(screen.getByTestId("drive-selection-bar")).toHaveTextContent("1001 selected");

  await user.click(screen.getByTestId("drive-delete-selected"));
  await user.click(
    within(await screen.findByRole("dialog", { name: "Delete 1001 files?" })).getByRole(
      "button",
      { name: "Delete" }
    )
  );
  expect(await screen.findByText("Folder is empty")).toBeInTheDocument();
  expect(core.sentTo("drive.delete")).toEqual([first, second, second, last]);
});

it("keeps files offline and deletes one from its row menu", async () => {
  const drive = deviceDrive();
  const { core, user } = renderDrive(drive, (name, params) => {
    const ids = new Set(params.files as string[]);
    if (name === "drive.keepOffline")
      drive.files = drive.files.map((entry) =>
        ids.has(entry.id)
          ? { ...entry, keepOffline: params.keepOffline as boolean }
          : entry
      );
    if (name === "drive.delete")
      drive.files = drive.files.filter((entry) => !ids.has(entry.id));
    return null;
  });
  await openMenu(user, await screen.findByTestId("drive-file-pdf"));
  expect(await menuItems()).toEqual([
    "Ask Tilde",
    "Download",
    "Keep Offline",
    "Delete",
  ]);

  // Keep Offline pins the file; the menu then offers to undo it.
  await user.click(screen.getByRole("menuitem", { name: "Keep Offline" }));
  expect(await screen.findByTestId("drive-file-pinned-pdf")).toBeInTheDocument();
  await openMenu(user, screen.getByTestId("drive-file-pdf"));
  expect(
    await screen.findByRole("menuitem", { name: "Stop Keeping Offline" })
  ).toBeInTheDocument();
  await user.keyboard("{Escape}");

  // Delete asks first; Escape keeps the file, and only the sheet's Delete removes it.
  await openMenu(user, screen.getByTestId("drive-file-pdf"));
  await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
  await screen.findByRole("dialog", { name: "Delete “Openai.pdf”?" });
  await user.keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Delete “Openai.pdf”?" })).toBeNull()
  );
  expect(core.sentTo("drive.delete")).toEqual([]);
  await openMenu(user, screen.getByTestId("drive-file-pdf"));
  await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete “Openai.pdf”?" });
  await user.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByTestId("drive-file-pdf")).toBeNull());
  expect(await screen.findByTestId("tilde-drive-delete")).toHaveTextContent(
    "“Openai.pdf” was removed from the space."
  );

  // A selected row's menu acts on the whole selection.
  await user.click(within(screen.getByTestId("drive-file-shot")).getByRole("checkbox"));
  await user.click(within(screen.getByTestId("drive-file-logo")).getByRole("checkbox"));
  await openMenu(user, screen.getByTestId("drive-file-shot"));
  expect(await menuItems()).toEqual([
    "Ask Tilde",
    "Download all",
    "Keep Offline",
    "Delete",
  ]);
  await user.click(screen.getByRole("menuitem", { name: "Keep Offline" }));
  expect(
    await screen.findByTestId("tilde-drive-keep-offline-selection")
  ).toHaveTextContent("2 files stay on this");
  expect(core.sentTo("drive.keepOffline")).toEqual([
    { files: ["pdf"], keepOffline: true },
    { files: ["logo", "shot"], keepOffline: true },
  ]);
});

it("deletes a space only after its name is typed", async () => {
  const drive = deviceDrive();
  const { core, user } = renderDrive(drive, (name, params) => {
    if (name === "drive.removeSpace")
      drive.spaces = drive.spaces.filter((space) => space.id !== params.space);
    return null;
  });
  await openMenu(user, await screen.findByTestId("drive-space-space-shared"));
  await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete “Shared”?" });
  const field = within(dialog).getByRole("textbox");
  await user.type(field, "Share");
  expect(within(dialog).getByRole("button", { name: "Delete" })).toBeDisabled();
  await user.type(field, "d");
  await user.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() =>
    expect(screen.queryByTestId("drive-space-space-shared")).toBeNull()
  );
  expect(core.sentTo("drive.removeSpace")).toEqual([{ space: "space-shared" }]);
  expect(await screen.findByTestId("tilde-drive-stop-sharing")).toBeInTheDocument();
});

it("adds a folder picked on this device as a space, and shows it", async () => {
  const drive = deviceDrive();
  const { core, user } = renderDrive(drive, (name) => {
    if (name !== "drive.addSpace") return null;
    drive.spaces = [
      ...drive.spaces,
      { id: "space-photos", name: "Photos", writable: true },
    ];
    return { space: "space-photos", name: "Photos", path: "/Users/me/Photos" };
  });
  await openMenu(user, await screen.findByTestId("drive-space-rail"));
  expect(await menuItems()).toEqual(["New folder", "Upload folder"]);
  await user.click(screen.getByRole("menuitem", { name: "New folder" }));
  await waitFor(() =>
    expect(screen.getByTestId("drive-space-space-photos")).toHaveAttribute(
      "data-selected",
      "true"
    )
  );
  expect(core.sentTo("drive.addSpace")).toEqual([{}]);
  expect(await screen.findByTestId("tilde-drive-space-added")).toHaveTextContent(
    "/Users/me/Photos"
  );
});

it("renames a space and turns its sync on through the core", async () => {
  const drive = deviceDrive();
  const { core, user } = renderDrive(drive, (name, params) => {
    const change = (update: Partial<DriveSpace>) =>
      (drive.spaces = drive.spaces.map((space) =>
        space.id === params.space ? { ...space, ...update } : space
      ));
    if (name === "drive.renameSpace") change({ name: params.name as string });
    if (name === "drive.setSpaceSynced") {
      change({ synced: params.synced as boolean });
      return { adopt: 1, keep: 0, conflict: 0 };
    }
    return null;
  });
  const space = await screen.findByTestId("drive-space-space-a");
  await openMenu(user, space);
  expect(await menuItems()).toEqual(["Rename", "Delete"]);
  await user.click(screen.getByRole("menuitem", { name: "Rename" }));
  const rename = await screen.findByRole("dialog", { name: "Rename folder" });
  expect(within(rename).getByRole("textbox")).toHaveValue("Folder A");
  await user.clear(within(rename).getByRole("textbox"));
  await user.type(within(rename).getByRole("textbox"), "Folder B");
  await user.click(within(rename).getByRole("button", { name: "Rename" }));
  await waitFor(() => expect(space).toHaveTextContent("Folder B"));
  expect(core.sentTo("drive.renameSpace")).toEqual([
    { space: "space-a", name: "Folder B" },
  ]);

  await openMenu(user, space);
  await user.click(
    within(screen.getByTestId("drive-space-sync-row-space-a")).getByRole("switch")
  );
  expect(await screen.findByTestId("tilde-drive-space-sync-space-a")).toHaveTextContent(
    "1 files copied to this"
  );
  expect(core.sentTo("drive.setSpaceSynced")).toEqual([
    { space: "space-a", synced: true },
  ]);
});

const GROUP = "grp_1";
const system = (path: string, writable: boolean, hash?: string): DriveFile => {
  const slash = path.lastIndexOf("/");
  return {
    contentsHash: hash ?? path,
    deviceId: "",
    id: `system:${path}`,
    modifiedAt: 1_750_000_000_000,
    name: path.slice(slash + 1),
    sizeBytes: 10,
    spaceId: "tilde-system-files",
    system: { kind: "vfs", group: GROUP, path: `/${path}`, hash },
    writable,
    ...(slash === -1 ? {} : { folderPath: path.slice(0, slash) }),
  };
};

function webDrive(): DriveValue {
  return {
    ...deviceDrive(),
    node: { status: "off" },
    devices: [],
    localSyncRoot: "",
    spaces: [
      { id: "tilde-drive", name: "Drive", remote: true, writable: false, synced: true },
      { id: "tilde-system-files", name: "", remote: true, writable: false },
    ],
    files: [
      file("tilde-drive:a.txt", "a.txt", 3, {
        deviceId: "",
        spaceId: "tilde-drive",
        writable: false,
      }),
      file("tilde-drive:b.txt", "b.txt", 3, {
        deviceId: "",
        spaceId: "tilde-drive",
        writable: false,
      }),
      file("tilde-drive:c.txt", "c.txt", 3, {
        deviceId: "",
        spaceId: "tilde-drive",
        writable: false,
      }),
      system("memory/semantic/user.md", true, "u1"),
      system("imports/REPORT.md", false, "r1"),
    ],
  };
}

it("opens hosted media on desktop without offering unavailable local Drive actions", async () => {
  const bridge = installNativeBridgeMock({ platform: "electron" });
  const openStream = vi.spyOn(bridge.synchronicity, "openStream");
  const drive = webDrive();
  drive.spaces[0]!.writable = true;
  drive.files = [
    file("hosted-audio", "clip.mp3", 4, { deviceId: "", spaceId: "tilde-drive" }),
  ];
  const { core, user } = renderDrive(drive, (name) =>
    name === "drive.read"
      ? { bytes: new Uint8Array([1, 2, 3, 4]), mediaType: "audio/mpeg" }
      : null
  );
  await screen.findByTestId("drive-file-hosted-audio");
  render(
    core.wrap(
      <DrivePreviewPanel
        fileId="hosted-audio"
        onOpenBrowser={() => {}}
        panelId="audio"
      />
    )
  );

  await waitFor(() =>
    expect(core.sentTo("drive.read")).toEqual([{ file: "hosted-audio" }])
  );
  expect(openStream).not.toHaveBeenCalled();
  expect(screen.queryByTestId("drive-sync-trigger")).toBeNull();
  expect(screen.getByTestId("drive-add-files")).toBeEnabled();
  await openMenu(user, screen.getByTestId("drive-space-rail"));
  expect(await menuItems()).toEqual(["Upload folder"]);
});

it("shows the Workspace's Drive read-only on the web, and downloads through the core", async () => {
  installNativeBridgeMock({ platform: "web" });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:drive" }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const saved = vi.spyOn(HTMLAnchorElement.prototype, "download", "set");
  const { core, user } = renderDrive(webDrive(), (name, params) => {
    if (name !== "drive.download") return null;
    if (params.file === "tilde-drive:b.txt") throw new Error("gone");
    return {
      transfer: `t-${String(params.file)}`,
      bytes: new TextEncoder().encode("abc"),
      mediaType: "text/plain",
    };
  });
  await screen.findByTestId("drive-file-tilde-drive:a.txt");
  // Nothing is uploaded, synced or removed here.
  expect(screen.getByRole("button", { name: "Add files" })).toBeDisabled();
  expect(screen.queryByTestId("drive-space-sync-row-tilde-drive")).toBeNull();
  await openMenu(user, screen.getByTestId("drive-file-tilde-drive:a.txt"));
  expect(await menuItems()).toEqual(["Ask Tilde", "Download"]);
  await user.keyboard("{Escape}");

  await user.click(screen.getByRole("checkbox", { name: "Select all files" }));
  await user.click(await screen.findByTestId("drive-download-selected"));
  await waitFor(() =>
    expect(screen.getByTestId("tilde-drive-download-all")).toHaveTextContent(
      "2 files were downloaded; 1 could not be."
    )
  );
  expect(core.sentTo("drive.download")).toEqual([
    { file: "tilde-drive:a.txt" },
    { file: "tilde-drive:b.txt" },
    { file: "tilde-drive:c.txt" },
  ]);
  // The browser saves the bytes the core handed over.
  expect(saved.mock.calls.map(([name]) => name)).toEqual(["a.txt", "c.txt"]);
  expect(screen.queryByTestId("drive-selection-bar")).toBeNull();
});

it("sends the System Files upload action to the writable Drive root", async () => {
  const drive = webDrive();
  drive.spaces[0]!.writable = true;
  const { core, user } = renderDrive(drive, (name) =>
    name === "drive.uploadBytes" ? { uploaded: 1, failed: 0 } : null
  );
  await user.click(await screen.findByTestId("drive-space-tilde-system-files"));
  expect(screen.getByTestId("drive-add-files")).toBeEnabled();
  const input = document.querySelector<HTMLInputElement>(
    'input[type="file"]:not([data-testid])'
  )!;
  const picked = new File(["x"], "a.txt");
  Object.defineProperty(picked, "arrayBuffer", {
    value: async () => new Uint8Array([120]).buffer,
  });
  await user.upload(input, picked);

  await waitFor(() =>
    expect(core.sentTo("drive.uploadBytes")).toEqual([
      {
        space: "tilde-drive",
        files: [{ name: "a.txt", bytes: new Uint8Array([120]) }],
      },
    ])
  );
  expect(screen.getByTestId("drive-space-tilde-drive")).toHaveAttribute(
    "data-selected",
    "true"
  );
});

it("keeps batch progress steady while the core rolls its file history", async () => {
  const drive = webDrive();
  drive.spaces[0]!.writable = true;
  drive.transfers = Array.from({ length: 500 }, (_, index) => ({
    id: `old-${index}`,
    direction: "upload",
    fileName: `old-${index}.txt`,
    status: "success",
  }));
  const complete: (() => void)[] = [];
  const { user } = renderDrive(drive, (name) =>
    name === "drive.uploadBytes"
      ? new Promise((resolve) =>
          complete.push(() => resolve({ uploaded: 1, failed: 0 }))
        )
      : null
  );
  await screen.findByTestId("drive-file-tilde-drive:a.txt");
  const input = document.querySelector<HTMLInputElement>(
    'input[type="file"]:not([data-testid])'
  )!;
  const picks = ["a", "b", "c"].map((name) => {
    const picked = new File([name], `${name}.txt`);
    Object.defineProperty(picked, "arrayBuffer", {
      value: async () => new Uint8Array([1]).buffer,
    });
    return picked;
  });
  await user.upload(input, picks);

  const panel = screen.getByTestId("drive-transfer-panel");
  const tab = screen.getByTestId("drive-transfer-tab-upload");
  expect(tab).toHaveTextContent("Upload 0/3");
  const progress = screen.getByRole("progressbar");
  // The core caps its history at 500 rows, dropping finished ones as the batch lands.
  drive.transfers = [
    { id: "new", direction: "upload", fileName: "a.txt", status: "success" },
    ...drive.transfers.slice(0, 499),
  ];
  complete[0]!();
  await waitFor(() => expect(tab).toHaveTextContent("Upload 1/3"));
  expect(screen.getByTestId("drive-transfer-panel")).toBe(panel);
  expect(screen.getByTestId("drive-transfer-tab-upload")).toBe(tab);
  expect(screen.getByRole("progressbar")).toBe(progress);
  expect(screen.queryByTestId("drive-transfer-new")).toBeNull();

  complete[1]!();
  complete[2]!();
  await waitFor(() =>
    expect(screen.getByTestId("drive-transfer-tab-upload")).toHaveTextContent(
      "Upload 3/3"
    )
  );
  expect(screen.getByTestId("drive-transfer-panel")).toBe(panel);
  expect(screen.getByTestId("drive-transfer-new")).toBeInTheDocument();
});

it("stages picked files with Main and has the core upload them; the panel shows the core's transfers", async () => {
  const bridge = installNativeBridgeMock({ platform: "electron" });
  bridge.synchronicity.stageImport = vi.fn(async ({ source }: { source: unknown }) => {
    const picked = source as File;
    return picked.name === "gone.txt"
      ? { status: "unavailable" as const }
      : {
          status: "staged" as const,
          ref: `ref-${picked.name}`,
          name: picked.name,
          size: 1,
        };
  });
  const drive = deviceDrive();
  drive.transfers = [
    {
      id: "t1",
      direction: "upload",
      fileName: "old.txt",
      spaceId: "space-a",
      status: "error",
    },
  ];
  const { core, user } = renderDrive(drive, () => null);
  await screen.findByTestId("drive-file-pdf");
  const input = document.querySelector<HTMLInputElement>(
    'input[type="file"]:not([data-testid])'
  )!;
  await user.upload(input, [
    new File(["a"], "a.txt"),
    new File(["b"], "b.txt"),
    new File(["c"], "gone.txt"),
  ]);
  await waitFor(() =>
    expect(core.sentTo("drive.upload")).toEqual([
      {
        space: "space-a",
        files: [
          { ref: "ref-a.txt", name: "a.txt" },
          { ref: "ref-b.txt", name: "b.txt" },
        ],
      },
    ])
  );
  // A file Main could not keep is said at once; it never became a transfer.
  expect(await screen.findByTestId("tilde-drive-upload-failed")).toBeInTheDocument();

  const row = await screen.findByTestId("drive-transfer-t1");
  expect(row).toHaveAttribute("data-status", "error");
  await user.click(within(row).getByRole("button", { name: "Retry" }));
  expect(core.sentTo("drive.retryTransfer")).toEqual([{ transfer: "t1" }]);

  // Closed, the finished rows go as the panel opens next.
  await user.click(screen.getByTestId("drive-transfer-close"));
  expect(core.sentTo("drive.dismissTransfers")).toEqual([]);
  await user.upload(input, [new File(["d"], "d.txt")]);
  await waitFor(() => expect(core.sentTo("drive.dismissTransfers")).toEqual([{}]));
});

it("deletes a memory file in System Files, and asks again when the Router changed it", async () => {
  installNativeBridgeMock({ platform: "web" });
  const drive = webDrive();
  let changed = true;
  const { core, user } = renderDrive(drive, (name, params) => {
    if (name !== "drive.delete") return null;
    if (changed) {
      changed = false;
      throw Object.assign(new Error("changed"), { code: "changed" });
    }
    const gone = new Set(params.files as string[]);
    drive.files = drive.files.filter((entry) => !gone.has(entry.id));
    return null;
  });
  await user.click(await screen.findByTestId("drive-space-tilde-system-files"));
  await user.click(await screen.findByTestId("drive-folder-imports"));
  await openMenu(
    user,
    await screen.findByTestId("drive-file-system:imports/REPORT.md")
  );
  expect(await menuItems()).toEqual(["Ask Tilde", "Download"]);
  await user.keyboard("{Escape}");

  await user.click(screen.getByTestId("drive-space-tilde-system-files"));
  await user.click(await screen.findByTestId("drive-folder-memory"));
  await user.click(await screen.findByTestId("drive-folder-semantic"));
  const row = await screen.findByTestId("drive-file-system:memory/semantic/user.md");
  await openMenu(user, row);
  expect(await menuItems()).toEqual(["Ask Tilde", "Download", "Delete"]);
  await user.click(screen.getByRole("menuitem", { name: "Delete" }));
  await user.click(
    within(await screen.findByRole("dialog", { name: "Delete “user.md”?" })).getByRole(
      "button",
      { name: "Delete" }
    )
  );
  expect(await screen.findByTestId("tilde-drive-delete")).toHaveTextContent(
    "was not deleted"
  );
  expect(
    screen.getByTestId("drive-file-system:memory/semantic/user.md")
  ).toBeInTheDocument();

  await openMenu(user, screen.getByTestId("drive-file-system:memory/semantic/user.md"));
  await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
  await user.click(
    within(await screen.findByRole("dialog", { name: "Delete “user.md”?" })).getByRole(
      "button",
      { name: "Delete" }
    )
  );
  await waitFor(() =>
    expect(screen.queryByTestId("drive-file-system:memory/semantic/user.md")).toBeNull()
  );
  expect(core.sentTo("drive.delete")).toEqual([
    { files: ["system:memory/semantic/user.md"] },
    { files: ["system:memory/semantic/user.md"] },
  ]);
});

it("edits a memory file in the preview, and saves over what the Router wrote once told", async () => {
  installNativeBridgeMock({ platform: "web" });
  const drive = webDrive();
  const { core, user } = renderDrive(drive, (name) => {
    if (name === "drive.read")
      return {
        bytes: new TextEncoder().encode("Old day.\n"),
        mediaType: "text/markdown",
      };
    if (name !== "drive.write") return null;
    // The Router appended while the user typed: the first save is refused with the version now there.
    if (core.sentTo("drive.write").length === 1)
      throw Object.assign(new Error("changed"), {
        code: "changed",
        detail: { hash: "u2" },
      });
    return { file: "system:memory/semantic/user.md" };
  });
  await screen.findByTestId("drive-space-tilde-system-files");
  render(
    core.wrap(
      <DrivePreviewPanel
        fileId="system:memory/semantic/user.md"
        onOpenBrowser={() => {}}
        panelId="memory"
      />
    )
  );
  const edit = await screen.findByTestId("drive-preview-edit");
  await waitFor(() => expect(edit).toBeEnabled());
  await user.click(edit);
  const text = await screen.findByTestId("drive-file-editor-text");
  expect(text).toHaveValue("Old day.\n");
  await user.clear(text);
  await user.type(text, "Rewritten.");
  await user.click(screen.getByTestId("drive-file-editor-save"));
  expect(
    await screen.findByTestId("tilde-drive-save-system:memory/semantic/user.md")
  ).toHaveTextContent("changed since you opened it");
  expect(screen.getByTestId("drive-file-editor-text")).toHaveValue("Rewritten.");

  await waitFor(() =>
    expect(screen.getByTestId("drive-file-editor-save")).toBeEnabled()
  );
  await user.click(screen.getByTestId("drive-file-editor-save"));
  await waitFor(() =>
    expect(
      screen.getByTestId("tilde-drive-save-system:memory/semantic/user.md")
    ).toHaveTextContent("Saved")
  );
  const bytes = new TextEncoder().encode("Rewritten.");
  const write = {
    space: "tilde-system-files",
    folderPath: "memory/semantic",
    name: "user.md",
    bytes,
  };
  expect(core.sentTo("drive.write")).toEqual([
    { ...write, expectedHash: "u1" },
    { ...write, expectedHash: "u2" },
  ]);
});
