import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readConnectorConfig, writeConnectorConfig } from "../connector-config";

vi.mock("electron", () => ({
  app: {
    getName: () => "Tilde Test",
    getPath: (name: string) => (name === "home" ? "/Users/test" : "/tmp/tilde-test"),
  },
}));

let tempDir = "";

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "tilde-connector-config-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("writeConnectorConfig", () => {
  it("migrates an existing config to the managed local-file index root", async () => {
    const path = join(tempDir, "connector.json");
    await writeFile(
      path,
      JSON.stringify({
        connector: {
          connector_token: "connector-token",
          name: "legacy connector",
          reconnect: false,
          root: "/tmp/salix-root",
          server: "https://api.tilde.test",
        },
        electron: { connector_binary_sha256: "abc123" },
      })
    );

    await expect(readConnectorConfig(path)).resolves.toEqual({
      connector: {
        connector_token: "connector-token",
        name: "legacy connector",
        reconnect: false,
        root: "/tmp/salix-root",
        server: "https://api.tilde.test",
      },
      electron: {
        connector_binary_sha256: "abc123",
        local_file_index_root: join(tempDir, "local-file-index"),
        runtime_root: "/tmp/tilde-test",
      },
    });
    expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
      electron: {
        connector_binary_sha256: "abc123",
        local_file_index_root: join(tempDir, "local-file-index"),
      },
    });
  });

  it("writes the salix-connect config shape", async () => {
    const path = join(tempDir, "connector.json");

    await writeConnectorConfig(
      {
        server: " https://api.tilde.test ",
        token: " token ",
        alias: " laptop ",
      },
      path
    );

    await expect(readConnectorConfig(path)).resolves.toEqual({
      connector: {
        server: "https://api.tilde.test",
        connector_token: "token",
        name: "Tilde Test",
        alias: "laptop",
        root: "/Users/test",
        reconnect: true,
      },
      electron: {
        local_file_index_root: join(tempDir, "local-file-index"),
        runtime_root: "/tmp/tilde-test",
      },
    });
  });

  it("writes managed tilde config without persisting a salix token", async () => {
    const path = join(tempDir, "connector.json");

    await writeConnectorConfig(
      {
        tildeApiBaseUrl: " https://api.tilde.test ",
        tildeSessionToken: " tilde_sess_test ",
        workspaceId: " wsp_1 ",
        alias: " laptop ",
      },
      path
    );

    await expect(readConnectorConfig(path)).resolves.toEqual({
      tilde: {
        api_base_url: "https://api.tilde.test",
        session_token: "tilde_sess_test",
        workspace_id: "wsp_1",
      },
      connector: {
        name: "Tilde Test",
        alias: "laptop",
        root: "/Users/test",
        reconnect: true,
      },
      electron: {
        local_file_index_root: join(tempDir, "local-file-index"),
        runtime_root: "/tmp/tilde-test",
      },
    });
    expect(await readFile(path, "utf8")).not.toContain("connector_token");
  });

  it("rejects partial managed tilde config", async () => {
    await expect(
      writeConnectorConfig(
        {
          tildeApiBaseUrl: "https://api.tilde.test",
          workspaceId: "wsp_1",
        },
        join(tempDir, "connector.json")
      )
    ).rejects.toThrow();
  });

  it("atomically writes a private JSON config", async () => {
    const path = join(tempDir, "connector.json");

    await writeConnectorConfig(
      {
        server: "https://api.tilde.test",
        token: "connector-token",
        name: "dev machine",
        root: "/tmp/salix-root",
      },
      path,
      { connector_binary_sha256: "abc123" }
    );

    await expect(readConnectorConfig(path)).resolves.toEqual({
      connector: {
        server: "https://api.tilde.test",
        connector_token: "connector-token",
        name: "dev machine",
        root: "/tmp/salix-root",
        reconnect: true,
      },
      electron: {
        connector_binary_sha256: "abc123",
        local_file_index_root: join(tempDir, "local-file-index"),
        runtime_root: "/tmp/tilde-test",
      },
    });
    expect(await readFile(path, "utf8")).toContain('"connector_token"');

    if (process.platform !== "win32") {
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    }
  });

  it("round-trips managed tilde config", async () => {
    const path = join(tempDir, "connector.json");

    await writeConnectorConfig(
      {
        tildeApiBaseUrl: "https://api.tilde.test",
        tildeSessionToken: "tilde_sess_test",
        workspaceId: "wsp_1",
        name: "dev machine",
        root: "/tmp/salix-root",
      },
      path
    );

    await expect(readConnectorConfig(path)).resolves.toEqual({
      tilde: {
        api_base_url: "https://api.tilde.test",
        session_token: "tilde_sess_test",
        workspace_id: "wsp_1",
      },
      connector: {
        name: "dev machine",
        root: "/tmp/salix-root",
        reconnect: true,
      },
      electron: {
        local_file_index_root: join(tempDir, "local-file-index"),
        runtime_root: "/tmp/tilde-test",
      },
    });
    expect(await readFile(path, "utf8")).not.toContain("connector_token");
  });
});
