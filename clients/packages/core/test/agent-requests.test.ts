import { CoreClient, topicKey, type Topic } from "@tilde/core-kernel/client";
import { describe, expect, it } from "vitest";
import type { AgentRequestsValue } from "../src/contract.ts";
import {
  FakeHost,
  inProcessOpener,
  json,
  signedIn,
  signedOut,
  startTestCore,
  TestTime,
} from "../src/testing/index.ts";

const GROUP = "grp_1";
const CONVERSATION = "cnv_1";
const BASE = `/v1/tilde/groups/${GROUP}/conversations/${CONVERSATION}/requests`;
const MOBILE = `${BASE}/cap-mobile/mobile`;
const mobileParams = {
  group: GROUP,
  conversation: CONVERSATION,
  request: "cap-mobile",
};
const session = {
  audience: "https://api.tilde.test",
  authorityInstanceId: "authority-1",
  generation: 1,
  sessionId: "session-user-1",
};

const github = (status: string, extra: Record<string, unknown> = {}) => ({
  id: "cap-1",
  type: "oauth_authorization",
  status,
  outcome: null,
  expires_at: 2_000,
  created_at: 1_400,
  source_message_id: "msg-1",
  oauth: {
    provider: "github",
    alias: "github",
    reason: "An app keeps its code in GitHub.",
    scopes: ["repo"],
    authorization_url: "https://github.com/login/oauth/authorize?state=s",
  },
  ...extra,
});

const calendar = {
  id: "cap-mobile",
  type: "mobile_action",
  status: "pending",
  outcome: null,
  expires_at: 2_000,
  created_at: 1_400,
  source_message_id: "msg-1",
  mobile: {
    action: "calendar.create_event",
    title: "Team lunch",
    start_at: 1_802_001_600_000,
    end_at: 1_802_005_200_000,
    can_run: true,
    claimed_here: false,
  },
};

const claimedCalendar = {
  ...calendar,
  mobile: { ...calendar.mobile, claimed_here: true },
};

function setup() {
  const host = new FakeHost({ time: new TestTime(1_500_000) });
  host.api.onStream(`${BASE}/events`);
  const core = startTestCore(host);
  const client = new CoreClient(inProcessOpener(core, host), {
    schedule: () => undefined,
  });
  const values = new Map<string, unknown>();
  const unsubscribes = new Map<string, () => void>();
  const watch = (topic: Topic) => {
    const key = topicKey(topic);
    unsubscribes.set(
      key,
      client.subscribe(
        topic,
        (v) => values.set(key, v),
        () => undefined
      )
    );
    return () => values.get(key) as AgentRequestsValue | undefined;
  };
  const unwatch = (topic: Topic) => unsubscribes.get(topicKey(topic))?.();
  core.observeSession(signedIn());
  return { host, core, client, time: host.time!, watch, unwatch };
}

describe("An Agent's requests in a conversation", () => {
  it("projects calendar, task, and service actions for the phone", async () => {
    const t = setup();
    const requests = t.watch({
      topic: "agentRequests",
      group: GROUP,
      conversation: CONVERSATION,
    });
    await t.time.pass(100);
    t.host.api.open(`${BASE}/events`)!.named("snapshot", {
      data: [
        calendar,
        {
          ...calendar,
          id: "cap-task",
          mobile: {
            action: "google_tasks.create",
            title: "Buy groceries",
            due: "2026-12-04",
            can_run: true,
            claimed_here: false,
          },
        },
        {
          ...calendar,
          id: "cap-service",
          mobile: {
            action: "service.open",
            destination: "taobao_search",
            query: "Tea",
            can_run: true,
            claimed_here: false,
            auto_run: true,
          },
        },
      ],
    });
    await t.time.pass(100);
    expect(requests()?.requests).toMatchObject([
      {
        id: "cap-mobile",
        type: "mobile_action",
        status: "pending",
        outcome: null,
        expiresAt: 2_000_000,
        createdAt: 1_400_000,
        sourceMessageId: "msg-1",
        mobile: {
          action: "calendar.create_event",
          title: "Team lunch",
          startAt: 1_802_001_600_000,
          endAt: 1_802_005_200_000,
          canRun: true,
          claimedHere: false,
          autoRun: false,
        },
      },
      {
        id: "cap-task",
        mobile: {
          action: "google_tasks.create",
          title: "Buy groceries",
          due: "2026-12-04",
        },
      },
      {
        id: "cap-service",
        mobile: {
          action: "service.open",
          destination: "taobao_search",
          query: "Tea",
          autoRun: true,
        },
      },
    ]);
  });

  it("grants execution only on the successful claim and keeps its receipt through stale projections", async () => {
    const t = setup();
    const requests = t.watch({
      topic: "agentRequests",
      group: GROUP,
      conversation: CONVERSATION,
    });
    await t.time.pass(100);
    const stream = t.host.api.open(`${BASE}/events`)!;

    t.host.api.on("POST", `${MOBILE}/claim`, { ...claimedCalendar, execute: true });
    await expect(
      t.client.call("agentRequests.claimMobileAction", { ...mobileParams, session })
    ).resolves.toMatchObject({
      request: {
        id: "cap-mobile",
        type: "mobile_action",
        mobile: { claimedHere: true },
      },
      execute: true,
    });

    stream.named("snapshot", { data: [calendar] });
    await t.time.pass(100);
    expect(requests()?.requests).toMatchObject([{ mobile: { claimedHere: true } }]);

    t.host.api.on("POST", `${MOBILE}/claim`, { ...claimedCalendar, execute: false });
    await expect(
      t.client.call("agentRequests.claimMobileAction", mobileParams)
    ).resolves.toMatchObject({
      request: { id: "cap-mobile", mobile: { canRun: true, claimedHere: true } },
      execute: false,
    });

    const complete = `${MOBILE}/complete`;
    t.host.api.on("POST", complete, {
      ...claimedCalendar,
      status: "completed",
      outcome: "created",
    });
    await t.client.call("agentRequests.completeMobileAction", {
      ...mobileParams,
      session,
      outcome: "created",
      itemId: "event-123",
    });
    expect(t.host.api.seen("POST", complete)[0]?.body).toEqual({
      outcome: "created",
      item_id: "event-123",
    });

    stream.named("request", claimedCalendar);
    await t.time.pass(100);
    expect(requests()?.requests).toMatchObject([
      { status: "completed", outcome: "created" },
    ]);
  });

  it("refuses Android request commands from the previous sign-in before HTTP", async () => {
    const t = setup();
    await t.time.pass(100);
    t.core.observeSession(signedOut());
    t.core.observeSession(signedIn("user-2", { generation: 3 }));
    await t.time.pass(100);

    const mobile = { ...mobileParams, session };
    const alarm = { ...mobile, request: "cap-alarm" };
    const results = await Promise.allSettled([
      t.client.call("agentRequests.claimMobileAction", mobile),
      t.client.call("agentRequests.completeMobileAction", {
        ...mobile,
        outcome: "created",
      }),
      t.client.call("agentRequests.decline", mobile),
      t.client.call("agentRequests.claimAlarm", alarm),
      t.client.call("agentRequests.completeAlarm", { ...alarm, outcome: "scheduled" }),
    ]);

    expect(t.host.api.seen("POST", `${BASE}/*`)).toHaveLength(0);
    for (const result of results) {
      expect(result).toMatchObject({
        status: "rejected",
        reason: { code: "session_changed" },
      });
    }
  });

  it("rejects a claim response without an explicit execution decision", async () => {
    const t = setup();
    t.host.api.on("POST", `${MOBILE}/claim`, claimedCalendar);
    await expect(
      t.client.call("agentRequests.claimMobileAction", mobileParams)
    ).rejects.toMatchObject({
      code: "invalid_params",
      message: "The mobile action claim was not confirmed.",
    });
  });

  it.each([
    {
      name: "the other phone's outcome",
      reply: { ...calendar, status: "completed", outcome: "created" },
    },
    {
      name: "another outcome",
      reply: { ...claimedCalendar, status: "completed", outcome: "unknown" },
    },
  ])("rejects $name as a mobile action receipt", async ({ reply }) => {
    const t = setup();
    t.host.api.on("POST", `${MOBILE}/complete`, reply);
    await expect(
      t.client.call("agentRequests.completeMobileAction", {
        ...mobileParams,
        outcome: "created",
      })
    ).rejects.toMatchObject({
      code: "invalid_params",
      message: "The mobile action receipt was not confirmed.",
    });
  });

  it.each(["scheduled", "clock_handoff"] as const)(
    "keeps a %s alarm receipt after a stale event",
    async (outcome) => {
      const t = setup();
      const requests = t.watch({
        topic: "agentRequests",
        group: GROUP,
        conversation: CONVERSATION,
      });
      await t.time.pass(100);
      const stream = t.host.api.open(`${BASE}/events`)!;
      const pending = {
        id: "cap-alarm",
        type: "mobile_alarm",
        status: "pending",
        outcome: null,
        expires_at: 2_000,
        created_at: 1_400,
        source_message_id: "msg-1",
        alarm: {
          trigger_at: 24_000_000,
          label: "Wake up",
          can_set: true,
          claimed_here: false,
        },
      };
      stream.named("snapshot", { data: [pending] });
      await t.time.pass(100);
      expect(requests()?.requests).toMatchObject([
        {
          id: "cap-alarm",
          type: "mobile_alarm",
          sourceMessageId: "msg-1",
          alarm: { triggerAt: 24_000_000, autoRun: false },
        },
      ]);

      const claimed = { ...pending, alarm: { ...pending.alarm, claimed_here: true } };
      t.host.api.on("POST", `${BASE}/cap-alarm/alarm/claim`, () => json(200, claimed));
      const params = { group: GROUP, conversation: CONVERSATION, request: "cap-alarm" };
      await expect(
        t.client.call("agentRequests.claimAlarm", params)
      ).resolves.toMatchObject({
        status: "pending",
        alarm: { claimedHere: true, label: "Wake up", triggerAt: 24_000_000 },
      });

      const done = { ...claimed, status: "completed", outcome };
      const complete = `${BASE}/cap-alarm/alarm/complete`;
      t.host.api.on("POST", complete, () => json(200, done));
      await t.client.call("agentRequests.completeAlarm", { ...params, outcome });
      expect(t.host.api.seen("POST", complete)[0]?.body).toEqual({ outcome });
      stream.named("request", claimed);
      await t.time.pass(100);
      expect(requests()?.requests).toMatchObject([{ status: "completed", outcome }]);
    }
  );

  it("shows the server's requests, follows each change, and passes a decline on", async () => {
    const t = setup();
    const requests = t.watch({
      topic: "agentRequests",
      group: GROUP,
      conversation: CONVERSATION,
    });
    await t.time.pass(100);
    const stream = t.host.api.open(`${BASE}/events`)!;

    stream.named("snapshot", {
      data: [github("pending"), { id: "cap-x", type: "location", status: "pending" }],
    });
    await t.time.pass(100);
    // A kind the app draws no card for is left out.
    expect(requests()).toMatchObject({
      loading: false,
      error: false,
      requests: [
        {
          id: "cap-1",
          status: "pending",
          expiresAt: 2_000_000,
          sourceMessageId: "msg-1",
          oauth: {
            provider: "github",
            authorizationUrl: "https://github.com/login/oauth/authorize?state=s",
          },
        },
      ],
    });

    // The provider's callback ended it: every device hears the same ending.
    stream.named(
      "request",
      github("completed", {
        outcome: "connected",
        oauth: {
          ...github("x").oauth,
          authorization_url: undefined,
          account: "octocat",
        },
      })
    );
    await t.time.pass(100);
    expect(requests()?.requests).toMatchObject([
      {
        id: "cap-1",
        status: "completed",
        outcome: "connected",
        oauth: { account: "octocat" },
      },
    ]);
    const connected = requests()?.requests[0];
    expect(
      connected?.type === "oauth_authorization" && connected.oauth.authorizationUrl
    ).toBeUndefined();

    // A second request, which the person declines; the answer replaces it at once.
    stream.named("request", github("pending", { id: "cap-2", created_at: 1_450 }));
    await t.time.pass(100);
    t.host.api.on("POST", `${BASE}/cap-2/decline`, () =>
      json(200, github("completed", { id: "cap-2", outcome: "declined" }))
    );
    await t.client.call("agentRequests.decline", {
      group: GROUP,
      conversation: CONVERSATION,
      request: "cap-2",
    });
    await t.time.pass(100);
    expect(requests()?.requests.find((r) => r.id === "cap-2")).toMatchObject({
      status: "completed",
      outcome: "declined",
    });
  });

  it("opens the stream again after it ends, and the snapshot replaces what was kept", async () => {
    const t = setup();
    const requests = t.watch({
      topic: "agentRequests",
      group: GROUP,
      conversation: CONVERSATION,
    });
    await t.time.pass(100);
    t.host.api.open(`${BASE}/events`)!.named("snapshot", { data: [github("pending")] });
    await t.time.pass(100);
    t.host.api.open(`${BASE}/events`)!.end();
    await t.time.pass(1_100);

    const reopened = t.host.api.open(`${BASE}/events`)!;
    reopened.named("snapshot", { data: [github("expired")] });
    await t.time.pass(100);
    expect(requests()?.requests).toMatchObject([{ id: "cap-1", status: "expired" }]);
  });

  it("does not follow, for the next account, a conversation the last account's window no longer shows", async () => {
    const t = setup();
    const topic = { topic: "agentRequests", group: GROUP, conversation: CONVERSATION };
    t.watch(topic);
    await t.time.pass(100);
    expect(t.host.api.streams).toHaveLength(1);

    // Signing out closes the conversation's window; within the topic's eviction grace another account signs in.
    t.unwatch(topic);
    await t.time.pass(100);
    t.core.observeSession(signedOut());
    await t.time.pass(100);
    t.core.observeSession(signedIn("user-2", { generation: 3 }));
    await t.time.pass(10_000);
    expect(t.host.api.streams).toHaveLength(1);

    // Shown again, it is followed for the account there is now.
    t.watch(topic);
    await t.time.pass(100);
    expect(t.host.api.streams).toHaveLength(2);
    expect(t.host.api.open(`${BASE}/events`)).toBeDefined();
  });
});
