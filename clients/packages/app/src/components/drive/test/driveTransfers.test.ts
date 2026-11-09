import type { CallFn } from "@tilde/core-client";
import { expect, it, vi } from "vitest";
import { uploadDriveFiles } from "../driveTransfers";

vi.mock("@tilde/ui/components/toast", () => ({ toast: { error: vi.fn() } }));

it("keeps two hosted uploads moving and preserves their relative paths", async () => {
  const finish: (() => void)[] = [];
  let releaseAll = false;
  const call = vi.fn((name: string) =>
    name === "drive.refresh"
      ? Promise.resolve(null)
      : new Promise<{ uploaded: number; failed: number }>((resolve) => {
          const done = () => resolve({ uploaded: 1, failed: 0 });
          if (releaseAll) done();
          else finish.push(done);
        })
  );
  const files = ["a.txt", "b.txt", "c.txt"].map((name) => ({
    file: new File([name], name),
    relativeDir: "folder",
  }));
  const upload = uploadDriveFiles(
    files,
    { hosted: true, folderPath: "target", spaceId: "drive" },
    { call: call as unknown as CallFn, locale: "en" }
  );

  try {
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2), { timeout: 200 });
    finish[1]!();
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(3), { timeout: 200 });
    expect(call).toHaveBeenLastCalledWith("drive.uploadBytes", {
      space: "drive",
      folderPath: "target",
      deferRefresh: true,
      files: [{ bytes: expect.any(Uint8Array), name: "c.txt", relativeDir: "folder" }],
    });
  } finally {
    releaseAll = true;
    finish.forEach((resolve) => resolve());
    await upload;
  }
  expect(call).toHaveBeenLastCalledWith("drive.refresh", {});
});
