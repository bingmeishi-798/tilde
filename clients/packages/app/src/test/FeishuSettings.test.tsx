import type { FeishuValue } from "@tilde/core-client";
import { installNativeBridgeMock } from "@tilde/test-utils/native-bridge";
import { createScriptedCore } from "@tilde/test-utils/scripted-core";
import { act, render, screen, waitFor, within } from "@tilde/test-utils/render";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { jsonResponse, WebSettings } from "./settingsHarness";

const workspaceId = "wsp_feishu";
const card = () =>
  within(document.querySelector<HTMLElement>('[data-setting-id="feishu.connection"]')!);

beforeEach(() => {
  installNativeBridgeMock({ platform: "web" });
  // Settings' own reads outside the channels the core answers.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ data: [] }))
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const value = (
  state: FeishuValue["state"],
  extra: Partial<FeishuValue> = {}
): FeishuValue => ({
  state,
  error: false,
  busy: false,
  ...extra,
});

/** Settings › Channels over a core whose Feishu is `feishu`; the calls it gets are noted. */
async function channels(feishu: FeishuValue) {
  const calls: [string, unknown][] = [];
  const core = createScriptedCore({
    owns: (name) => /^(telegram|wechat|feishu|signal)/.test(name),
    values: (topic) =>
      topic.topic === "telegram"
        ? {
            workspace: workspaceId,
            state: null,
            attempt: null,
            checks: 0,
            error: false,
            busy: false,
          }
        : topic.topic === "wechat"
          ? { state: null, error: false, busy: false }
          : topic.topic === "feishu"
            ? feishu
            : topic.topic === "signal"
              ? { integration: null, number: null, error: false, busy: false }
              : undefined,
    calls: (name, params) => {
      calls.push([name, params]);
      return null;
    },
  });
  const user = userEvent.setup();
  render(<WebSettings core={core} />);
  await user.click(await screen.findByRole("button", { name: "Channels" }));
  await waitFor(() => expect(card().getByText("Feishu")).toBeInTheDocument());
  const named = (name: string) => calls.filter(([n]) => n === name).map(([, p]) => p);
  return { core, user, named };
}

it("connects with the app credentials, then shows the connection and disconnects", async () => {
  const t = await channels(
    value({
      connection: null,
      app_configured: false,
      app_id: null,
      verification_configured: false,
    })
  );

  await t.user.type(card().getByLabelText("App ID"), "cli_tilde");
  await t.user.type(card().getByLabelText("App Secret"), "app-secret");
  await t.user.type(card().getByLabelText("Verification Token"), "vtoken");
  await t.user.type(card().getByLabelText("Encrypt Key"), "ekey");
  await t.user.click(card().getByRole("button", { name: "Connect" }));

  await waitFor(() =>
    expect(t.named("feishu.connect")).toEqual([
      {
        workspace: workspaceId,
        app_id: "cli_tilde",
        app_secret: "app-secret",
        verification_token: "vtoken",
        encrypt_key: "ekey",
      },
    ])
  );

  act(() =>
    t.core.emit(
      "feishu",
      value({
        connection: {
          connect_id: "connect-1",
          status: "connected",
          app_id: "cli_tilde",
          app_name: "Tilde Feishu",
          bot_open_id: "ou_bot",
          webhook_url: "https://tilde.test/v1/im/feishu/events?app_id=cli_tilde",
          connection_active: true,
        },
        app_configured: true,
        app_id: "cli_tilde",
        verification_configured: true,
      })
    )
  );

  expect(await card().findByText("Connected")).toBeInTheDocument();
  expect(card().getByText("Tilde Feishu")).toBeInTheDocument();
  expect(
    card().getByDisplayValue("https://tilde.test/v1/im/feishu/events?app_id=cli_tilde")
  ).toBeInTheDocument();

  await t.user.click(card().getByRole("button", { name: "Manage" }));
  await t.user.click(await screen.findByRole("menuitem", { name: "Disconnect" }));
  await waitFor(() =>
    expect(t.named("feishu.disconnect")).toEqual([{ workspace: workspaceId }])
  );
});

it("shows a failure with Refresh, and revalidates a stored connection", async () => {
  const t = await channels(
    value(
      {
        connection: null,
        app_configured: true,
        app_id: "cli_stored",
        verification_configured: true,
      },
      { error: true }
    )
  );

  expect(
    await card().findByText(/Could not update the Feishu connection/)
  ).toBeInTheDocument();
  await t.user.click(card().getByRole("button", { name: "Refresh" }));
  await waitFor(() =>
    expect(t.named("feishu.refresh")).toEqual([{ workspace: workspaceId }])
  );

  act(() =>
    t.core.emit(
      "feishu",
      value({
        connection: {
          connect_id: "connect-2",
          status: "connected",
          app_id: "cli_stored",
          connection_active: true,
        },
        app_configured: true,
        app_id: "cli_stored",
        verification_configured: true,
      })
    )
  );

  await t.user.click(await card().findByRole("button", { name: "Manage" }));
  await t.user.click(await screen.findByRole("menuitem", { name: "Reconnect" }));
  await waitFor(() =>
    expect(t.named("feishu.connect")).toEqual([
      { workspace: workspaceId, app_id: "cli_stored" },
    ])
  );
});
