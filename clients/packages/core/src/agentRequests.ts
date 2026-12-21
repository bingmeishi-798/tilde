// An Agent's requests to a person in a Conversation (`/v1/tilde/groups/:g/conversations/:c/requests*`): the Capability
// Requests its Agent raised there, for the app's request cards. The server owns each one's status and outcome (the
// first decision wins); the core shows the requests and forwards responses. A provider callback ends an account
// request. The Android sign-in that claims an action or alarm reports its outcome.
//
// Bounds: one stream per shown Conversation (an `agentRequests` topic while a surface shows it), each opened again
// after 1 s, 5 s, then every 30 s while it fails; a snapshot holds at most what one Group listing returns (100).
import { CoreError, type Topic, type Value } from "@tilde/core-kernel";
import { Effect, Option, Result } from "effect";
import { z } from "zod";
import { route } from "./api.ts";
import type {
  AgentRequest,
  AgentRequestsValue,
  MobileActionOutcome,
  MobileAlarmRequest,
} from "./contract.ts";
import { type Ctx, Live } from "./ctx.ts";
import { accountForLease, hostLeaseSchema } from "./host-lease.ts";
import { readEvents } from "./sse.ts";

const eventsPath = (group: string, conversation: string) =>
  route`/v1/tilde/groups/${group}/conversations/${conversation}/requests/events`;
const requestPath = (group: string, conversation: string, request: string) =>
  route`/v1/tilde/groups/${group}/conversations/${conversation}/requests/${request}`;

const RETRY_MS = [1_000, 5_000, 30_000];

const text = z.string().max(4_096);
const requestSessionSchema = z.object({ session: hostLeaseSchema.optional() });
const completionSchema = z.object({
  outcome: z.enum(["scheduled", "clock_handoff"]).default("scheduled"),
});
const mobileOutcome = z.enum([
  "created",
  "opened",
  "declined",
  "unavailable",
  "unknown",
]);
const mobileClaimSchema = z.object({ execute: z.boolean() });
const mobileCompletionSchema = z.object({
  outcome: mobileOutcome,
  itemId: z.string().min(1).max(512).optional(),
});

/** A request as the server projects it; one the app cannot draw is left out. */
const commonSchema = z.object({
  id: z.string().min(1).max(512),
  status: z.enum(["pending", "completed", "expired", "cancelled", "failed"]),
  expires_at: z.number().int().nullish(),
  created_at: z.number().int().nullish(),
  source_message_id: z.string().max(512).nullish(),
});

const requestSchema = z.discriminatedUnion("type", [
  commonSchema.extend({
    type: z.literal("oauth_authorization"),
    outcome: z.enum(["connected", "declined"]).nullish(),
    oauth: z.object({
      provider: text,
      alias: text,
      reason: z.string().max(4_000),
      scopes: z.array(text).max(64).default([]),
      // It opens in the system browser: only an https page.
      authorization_url: z
        .string()
        .max(8_192)
        .refine((url) => url.startsWith("https://"))
        .optional()
        .catch(undefined),
      account: text.optional(),
    }),
  }),
  commonSchema.extend({
    type: z.literal("mobile_alarm"),
    outcome: z.enum(["scheduled", "clock_handoff", "declined"]).nullish(),
    alarm: z.object({
      trigger_at: z.number().int().positive(),
      label: text,
      can_set: z.boolean(),
      claimed_here: z.boolean(),
      auto_run: z.boolean().default(false),
    }),
  }),
  commonSchema.extend({
    type: z.literal("mobile_action"),
    outcome: mobileOutcome.nullish(),
    mobile: z.object({
      action: z.enum(["calendar.create_event", "google_tasks.create", "service.open"]),
      title: text.nullish(),
      start_at: z.number().int().positive().nullish(),
      end_at: z.number().int().positive().nullish(),
      due: z.iso.date().nullish(),
      destination: z
        .enum(["taobao_orders", "taobao_search", "railway_tickets"])
        .nullish(),
      query: text.nullish(),
      can_run: z.boolean(),
      claimed_here: z.boolean(),
      auto_run: z.boolean().default(false),
    }),
  }),
]);

const snapshotSchema = z.object({ data: z.array(z.unknown()).max(500) });

function decode(raw: unknown): AgentRequest | undefined {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const r = parsed.data;
  const fields = {
    id: r.id,
    status: r.status,
    expiresAt: r.expires_at == null ? null : r.expires_at * 1000,
    createdAt: r.created_at == null ? null : r.created_at * 1000,
    sourceMessageId: r.source_message_id ?? null,
  };
  if (r.type === "mobile_alarm")
    return {
      ...fields,
      type: r.type,
      outcome: r.outcome ?? null,
      alarm: {
        triggerAt: r.alarm.trigger_at,
        label: r.alarm.label,
        canSet: r.alarm.can_set,
        claimedHere: r.alarm.claimed_here,
        autoRun: r.alarm.auto_run,
      },
    };
  if (r.type === "mobile_action") {
    const mobile = r.mobile;
    return {
      ...fields,
      type: r.type,
      outcome: r.outcome ?? null,
      mobile: {
        action: mobile.action,
        ...(mobile.title == null ? {} : { title: mobile.title }),
        ...(mobile.start_at == null ? {} : { startAt: mobile.start_at }),
        ...(mobile.end_at == null ? {} : { endAt: mobile.end_at }),
        ...(mobile.due == null ? {} : { due: mobile.due }),
        ...(mobile.destination == null ? {} : { destination: mobile.destination }),
        ...(mobile.query == null ? {} : { query: mobile.query }),
        canRun: mobile.can_run,
        claimedHere: mobile.claimed_here,
        autoRun: mobile.auto_run,
      },
    };
  }
  return {
    ...fields,
    type: r.type,
    outcome: r.outcome ?? null,
    oauth: {
      provider: r.oauth.provider,
      alias: r.oauth.alias,
      reason: r.oauth.reason,
      scopes: r.oauth.scopes,
      ...(r.oauth.authorization_url
        ? { authorizationUrl: r.oauth.authorization_url }
        : {}),
      ...(r.oauth.account ? { account: r.oauth.account } : {}),
    },
  };
}

const keyOf = (group: string, conversation: string) => `${group}\u0000${conversation}`;

function claimedHere(request: AgentRequest): boolean {
  if (request.type === "mobile_alarm") return request.alarm.claimedHere;
  return request.type === "mobile_action" && request.mobile.claimedHere;
}

function keepMobileReceipt(
  previous: AgentRequest | undefined,
  next: AgentRequest
): AgentRequest {
  if (!previous || previous.type !== next.type || next.type === "oauth_authorization")
    return next;
  // A reply to a command can arrive ahead of the stream's earlier projection.
  if (
    previous.status === "completed" ||
    (next.status === "pending" &&
      (previous.status !== "pending" || (claimedHere(previous) && !claimedHere(next))))
  )
    return previous;
  return next;
}

export class AgentRequests {
  readonly #ctx: Ctx;
  readonly #live: Live;
  /** Conversation → its requests, newest first, as the server last said. */
  readonly #state = new Map<string, AgentRequestsValue>();
  #accountKey: string | null = null;

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
    this.#live = new Live(ctx.runner);
    const { kernel } = ctx;
    kernel.source("agentRequests", {
      start: (topic) => this.#live.run(topic, this.#follow(topic)),
      stop: (topic) => this.#live.stop(topic),
      compute: (topic): Value => ({
        ok: this.#state.get(
          keyOf(topic.group as string, topic.conversation as string)
        ) ?? {
          requests: [],
          loading: true,
          error: false,
        },
      }),
    });
    // Another account sees none of this one's requests.
    ctx.session.onChange(() => {
      const key = ctx.session.accountKey();
      if (key === this.#accountKey) return;
      this.#accountKey = key;
      this.#state.clear();
      for (const topic of kernel.store.liveTopics()) {
        if (topic.topic !== "agentRequests") continue;
        this.#live.stop(topic);
        kernel.store.invalidate(topic);
        this.#live.run(topic, this.#follow(topic));
      }
    });

    kernel.calls({
      "agentRequests.decline": {
        doing: true,
        run: (p) => this.#respond(p, "decline").pipe(Effect.as(null)),
      },
      "agentRequests.claimAlarm": {
        doing: true,
        run: (p) =>
          this.#respond(p, "alarm/claim").pipe(
            Effect.map((reply) => reply?.request),
            Effect.filterOrFail(
              (r): r is MobileAlarmRequest =>
                r?.type === "mobile_alarm" &&
                r.alarm.claimedHere &&
                (r.status === "pending" ||
                  (r.status === "completed" &&
                    (r.outcome === "scheduled" || r.outcome === "clock_handoff"))),
              () => CoreError.invalid("The alarm was not reserved for this phone.")
            )
          ),
      },
      "agentRequests.completeAlarm": {
        doing: true,
        run: (p) => {
          const completion = completionSchema.safeParse(p);
          if (!completion.success) {
            return Effect.fail(CoreError.invalid("Unknown alarm outcome."));
          }
          return this.#respond(p, "alarm/complete", completion.data).pipe(
            Effect.map((reply) => reply?.request),
            Effect.filterOrFail(
              (r) =>
                r?.type === "mobile_alarm" &&
                r.alarm.claimedHere &&
                r.status === "completed" &&
                r.outcome === completion.data.outcome,
              () => CoreError.invalid("The alarm receipt was not confirmed.")
            ),
            Effect.as(null)
          );
        },
      },
      "agentRequests.claimMobileAction": {
        doing: true,
        run: (p) =>
          this.#respond(p, "mobile/claim").pipe(
            Effect.flatMap((reply) => {
              const request = reply?.request;
              const claim = mobileClaimSchema.safeParse(reply?.response);
              if (
                !claim.success ||
                request?.type !== "mobile_action" ||
                (claim.data.execute &&
                  (request.status !== "pending" || !request.mobile.claimedHere))
              ) {
                return Effect.fail(
                  CoreError.invalid("The mobile action claim was not confirmed.")
                );
              }
              return Effect.succeed({ request, execute: claim.data.execute });
            })
          ),
      },
      "agentRequests.completeMobileAction": {
        doing: true,
        run: (p) => {
          const completion = mobileCompletionSchema.safeParse(p);
          if (!completion.success) {
            return Effect.fail(CoreError.invalid("Invalid mobile action receipt."));
          }
          const { outcome, itemId } = completion.data;
          return this.#respond(p, "mobile/complete", {
            outcome,
            ...(itemId === undefined ? {} : { item_id: itemId }),
          }).pipe(
            Effect.map((reply) => reply?.request),
            Effect.filterOrFail(
              (r) =>
                r?.type === "mobile_action" &&
                r.mobile.claimedHere &&
                r.status === "completed" &&
                r.outcome === outcome,
              () => CoreError.invalid("The mobile action receipt was not confirmed.")
            ),
            Effect.as(null)
          );
        },
      },
    });
  }

  #respond(
    raw: unknown,
    action:
      | "decline"
      | "alarm/claim"
      | "alarm/complete"
      | "mobile/claim"
      | "mobile/complete",
    body?: {
      outcome: "scheduled" | "clock_handoff" | MobileActionOutcome;
      item_id?: string;
    }
  ) {
    const group = param(raw, "group");
    const conversation = param(raw, "conversation");
    const request = param(raw, "request");
    const parsed = requestSessionSchema.safeParse(raw);
    if (!parsed.success)
      return Effect.fail(CoreError.invalid("Invalid request session."));
    const { session } = parsed.data;
    const ctx = this.#ctx;
    const accountForRequest = session
      ? accountForLease(ctx, session)
      : ctx.session.account();
    return accountForRequest.pipe(
      Effect.flatMap((account) =>
        ctx.api
          .request(
            account,
            "POST",
            `${requestPath(group, conversation, request)}/${action}`,
            z.unknown(),
            body
          )
          .pipe(
            Effect.map((value) => {
              if (account.closed) return undefined;
              const updated = decode(value);
              if (updated?.id !== request) return undefined;
              this.#upsert(group, conversation, updated);
              return { request: updated, response: value };
            })
          )
      )
    );
  }

  /** The Conversation's requests while it is shown: a snapshot, then each change; a lost stream opens again. */
  #follow(topic: Topic): Effect.Effect<void> {
    const ctx = this.#ctx;
    const group = topic.group as string;
    const conversation = topic.conversation as string;
    return Effect.gen({ self: this }, function* () {
      const account = yield* ctx.session.account().pipe(Effect.option);
      if (Option.isNone(account)) return;
      let backoff = 0;
      const once = Effect.scoped(
        Effect.gen({ self: this }, function* () {
          const body = yield* ctx.api.stream(
            account.value,
            eventsPath(group, conversation)
          );
          yield* readEvents(body, (value, event) =>
            Effect.sync(() => {
              backoff = 0;
              if (event === "snapshot") {
                const snapshot = snapshotSchema.safeParse(value);
                if (snapshot.success)
                  this.#replace(group, conversation, snapshot.data.data);
              } else if (event === "request") {
                const request = decode(value);
                if (request) this.#upsert(group, conversation, request);
              }
            })
          );
        })
      );
      for (;;) {
        const result = yield* Effect.result(once);
        if (account.value.closed) return;
        if (Result.isFailure(result)) this.#failed(group, conversation);
        // A stream the server ends at once waits too: it must not spin.
        yield* Effect.sleep(RETRY_MS[Math.min(backoff, RETRY_MS.length - 1)]!);
        backoff++;
      }
    });
  }

  #replace(group: string, conversation: string, raw: readonly unknown[]): void {
    const existing = this.#state.get(keyOf(group, conversation))?.requests ?? [];
    const byId = new Map(existing.map((request) => [request.id, request]));
    const requests = raw.flatMap((item) => {
      const next = decode(item);
      return next ? [keepMobileReceipt(byId.get(next.id), next)] : [];
    });
    this.#set(group, conversation, { requests, loading: false, error: false });
  }

  #upsert(group: string, conversation: string, request: AgentRequest): void {
    const current = this.#state.get(keyOf(group, conversation));
    const previous = current?.requests.find((r) => r.id === request.id);
    const next = keepMobileReceipt(previous, request);
    if (next === previous) return;
    const others = (current?.requests ?? []).filter((r) => r.id !== request.id);
    this.#set(group, conversation, {
      requests: [next, ...others],
      loading: false,
      error: current?.error ?? false,
    });
  }

  #failed(group: string, conversation: string): void {
    const current = this.#state.get(keyOf(group, conversation));
    this.#set(group, conversation, {
      requests: current?.requests ?? [],
      loading: false,
      error: true,
    });
  }

  #set(group: string, conversation: string, value: AgentRequestsValue): void {
    this.#state.set(keyOf(group, conversation), value);
    const { store } = this.#ctx.kernel;
    for (const topic of store.liveTopics())
      if (
        topic.topic === "agentRequests" &&
        topic.group === group &&
        topic.conversation === conversation
      )
        store.invalidate(topic);
  }
}

function param(raw: unknown, name: string): string {
  const v = (raw as Record<string, unknown> | null)?.[name];
  if (typeof v !== "string" || v === "" || v.length > 512)
    throw CoreError.invalid(`${name} is required`);
  return v;
}
