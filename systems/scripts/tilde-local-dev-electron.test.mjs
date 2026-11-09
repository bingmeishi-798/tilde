import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  localDevElectronEnvironment,
  writeLocalDevSessionFile,
} from "./tilde-local-dev-electron.mjs";

test("local Electron uses the shared startup Session with the normal dev profile", () => {
  const environment = localDevElectronEnvironment(
    {
      apiBaseUrl: "http://127.0.0.1:4200",
      email: "tilde-local@example.com",
      sessionToken: "local-session-token",
    },
    {
      TILDE_ELECTRON_E2E_GOOGLE_ID_TOKEN: "must-not-escape",
      TILDE_ELECTRON_E2E_CONNECTOR_MODE: "static",
      TILDE_ELECTRON_STARTUP_SESSION_EMAIL: "stale@example.com",
      TILDE_ELECTRON_STARTUP_SESSION_TOKEN: "stale-token",
      TILDE_SKIP_NATIVE_BUILD: "1",
      NODE_ENV: "test",
    },
    "/repo/.local/tilde-dev-session.json",
  );

  assert.deepEqual(environment, {
    TILDE_API_BASE_URL: "http://127.0.0.1:4200",
    TILDE_ELECTRON_STARTUP_SESSION_FILE: "/repo/.local/tilde-dev-session.json",
    TILDE_SKIP_NATIVE_BUILD: "1",
    NODE_ENV: "development",
  });
});

test("local Electron persists its login seed in a private ignored config", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "tilde-dev-session-"));
  const filePath = path.join(root, ".local/tilde-dev-session.json");

  await writeLocalDevSessionFile(
    {
      apiBaseUrl: "http://127.0.0.1:4200",
      email: "tilde-local@example.com",
      sessionToken: "local-session-token",
    },
    filePath,
  );

  assert.deepEqual(JSON.parse(await readFile(filePath, "utf8")), {
    apiBaseUrl: "http://127.0.0.1:4200",
    email: "tilde-local@example.com",
    sessionToken: "local-session-token",
    version: 1,
  });
  assert.equal((await stat(filePath)).mode & 0o777, 0o600);
});
