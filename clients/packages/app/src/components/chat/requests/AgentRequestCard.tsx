import type { AgentRequest, MobileActionRequest } from "@tilde/core-client";
import { useCall } from "@tilde/core-client";
import { useTildeI18n, useTildeMessages } from "@tilde/i18n/react";
import { Button } from "@tilde/ui/components/Button";
import {
  ArrowUpRightIcon,
  ClockIcon,
  LoadingCircleIcon,
  ReloadIcon,
  XIcon,
} from "@tilde/ui/components/icons";
import { uiClock } from "@tilde/ui/clock";
import { memo, useEffect, useId, useState } from "react";
import { openNativePlatformExternalUrl } from "../../../nativePlatformActions";
import { PluginBrandArtwork } from "../../plugins/PluginBrandArtwork";
import {
  AgentCard,
  AgentCardFoot,
  AgentCardHead,
  AgentReceipt,
} from "../agent-card/AgentCard";

/** The account names the cards show for the providers an Agent connects; others show their id, capitalized. */
const PROVIDER_NAMES: Record<string, string> = {
  github: "GitHub",
  google: "Google",
  linear: "Linear",
  notion: "Notion",
  slack: "Slack",
  feishu: "Feishu",
};

export function providerName(provider: string): string {
  return (
    PROVIDER_NAMES[provider] ?? provider.charAt(0).toUpperCase() + provider.slice(1)
  );
}

/** The time left before `expiresAt`, in seconds, counting down once a second while there is some. */
function useSecondsLeft(expiresAt: number | null, pending: boolean): number | null {
  const left = () =>
    expiresAt === null
      ? null
      : Math.max(0, Math.ceil((expiresAt - uiClock.now()) / 1000));
  const [seconds, setSeconds] = useState(left);
  useEffect(() => {
    setSeconds(left());
    if (!pending || expiresAt === null) return;
    const stop = uiClock.every(1000, () => {
      const next = left();
      setSeconds(next);
      if (next === 0) stop();
    });
    return stop;
    // `left` reads only `expiresAt`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt, pending]);
  return seconds;
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * An Agent's request to the person, as a card in the conversation (the Agent cards' shell). The server decides how it
 * ends; the card shows what it says, so every device shows the same ending. Connecting an account opens the
 * provider's page in the browser; the provider's verified answer ends the request, and the card becomes its receipt.
 */
type RequestCardProps = {
  request: AgentRequest;
  groupId: string;
  conversationId: string;
};

export const AgentRequestCard = memo(function AgentRequestCard(
  props: RequestCardProps
) {
  const { request } = props;
  if (request.type === "mobile_alarm") return <AlarmRequestCard request={request} />;
  if (request.type === "mobile_action") return <MobileActionCard request={request} />;
  return <AccountRequestCard {...props} request={request} />;
});

function MobileActionCard({ request }: { request: MobileActionRequest }) {
  const messages = useTildeMessages();
  const titleId = useId();
  const { action, destination, title: itemTitle, query } = request.mobile;
  const titles = {
    "calendar.create_event": messages.agent_request_mobile_calendar,
    "google_tasks.create": messages.agent_request_mobile_task,
    "service.open": messages.agent_request_mobile_service,
  };
  const destinations = {
    taobao_orders: messages.agent_request_mobile_taobao_orders,
    taobao_search: messages.agent_request_mobile_taobao_search,
    railway_tickets: messages.agent_request_mobile_railway_tickets,
  };
  const title =
    action === "service.open" && destination
      ? destinations[destination]()
      : titles[action]();
  const detail = itemTitle ?? query;
  if (request.status === "pending") {
    return (
      <AgentCard state="pending" testId="agent-request-card" titleId={titleId}>
        <AgentCardHead reason={detail} title={title} titleId={titleId} />
        <p className="tilde-agent-card-note">{messages.agent_request_mobile_phone()}</p>
      </AgentCard>
    );
  }

  const outcomes = {
    created: messages.agent_request_mobile_created,
    opened: messages.agent_request_mobile_opened,
    declined: messages.agent_request_mobile_declined,
    unavailable: messages.agent_request_mobile_unavailable,
    unknown: messages.agent_request_mobile_unknown,
  };
  const outcome = request.status === "completed" ? request.outcome : null;
  const status = outcome
    ? outcomes[outcome]()
    : request.status === "expired"
      ? messages.agent_request_expired()
      : request.status === "cancelled"
        ? messages.agent_request_cancelled()
        : messages.agent_request_failed();
  return (
    <AgentReceipt
      about={title}
      label={title}
      muted={outcome !== "created" && outcome !== "opened"}
      note={detail}
      outcome={status}
      testId="agent-request-receipt"
    />
  );
}

function AlarmRequestCard({
  request,
}: {
  request: Extract<AgentRequest, { type: "mobile_alarm" }>;
}) {
  const messages = useTildeMessages();
  const { locale } = useTildeI18n();
  const titleId = useId();
  const pending = request.status === "pending";
  const seconds = useSecondsLeft(request.expiresAt, pending);
  const expired = request.status === "expired" || (pending && seconds === 0);
  const title = messages.agent_request_alarm_title();
  const time = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    timeZoneName: "short",
  }).format(request.alarm.triggerAt);
  const detail = [time, request.alarm.label].filter(Boolean).join(" · ");

  if (!pending || expired) {
    const scheduled = request.status === "completed" && request.outcome === "scheduled";
    const handedOff =
      request.status === "completed" && request.outcome === "clock_handoff";
    const outcome = scheduled
      ? messages.agent_request_alarm_scheduled()
      : handedOff
        ? messages.agent_request_alarm_clock_handoff()
        : expired
          ? messages.agent_request_expired()
          : request.outcome === "declined"
            ? messages.agent_request_alarm_declined()
            : request.status === "cancelled"
              ? messages.agent_request_cancelled()
              : messages.agent_request_failed();
    return (
      <AgentReceipt
        about={title}
        label={title}
        muted={!scheduled}
        note={detail}
        outcome={outcome}
        testId="agent-request-receipt"
      />
    );
  }

  return (
    <AgentCard state="pending" testId="agent-request-card" titleId={titleId}>
      <AgentCardHead
        mark={<ClockIcon aria-hidden="true" />}
        reason={detail}
        title={title}
        titleId={titleId}
      />
      <p className="tilde-agent-card-note">{messages.agent_request_alarm_phone()}</p>
    </AgentCard>
  );
}

function AccountRequestCard({
  request,
  groupId,
  conversationId,
}: Omit<RequestCardProps, "request"> & {
  request: Extract<AgentRequest, { type: "oauth_authorization" }>;
}) {
  const messages = useTildeMessages();
  const call = useCall();
  const titleId = useId();
  const name = providerName(request.oauth.provider);
  const pending = request.status === "pending";
  const seconds = useSecondsLeft(request.expiresAt, pending);
  // The page was opened here: the card waits for the browser.
  const [opened, setOpened] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [declineFailed, setDeclineFailed] = useState(false);

  // A deadline that passed ends the request, though the server settles it only when it is next read.
  const expired = request.status === "expired" || (pending && seconds === 0);
  if (!pending || expired) {
    const about = messages.agent_request_connect_title({ name });
    if (request.status === "completed" && request.outcome === "connected")
      return (
        <AgentReceipt
          about={about}
          label={about}
          note={request.oauth.account}
          outcome={messages.agent_request_connected({ name })}
          testId="agent-request-receipt"
        />
      );
    if (request.status === "completed" && request.outcome === "declined")
      return (
        <AgentReceipt
          about={about}
          icon={<XIcon aria-hidden="true" />}
          label={about}
          muted
          outcome={messages.agent_request_declined({ name })}
          testId="agent-request-receipt"
        />
      );
    if (expired)
      return (
        <AgentReceipt
          about={about}
          icon={<ClockIcon aria-hidden="true" />}
          label={about}
          muted
          note={messages.agent_request_expired_note()}
          outcome={messages.agent_request_expired()}
          testId="agent-request-receipt"
        />
      );
    return (
      <AgentReceipt
        about={about}
        icon={<ReloadIcon aria-hidden="true" />}
        label={about}
        muted
        outcome={
          request.status === "cancelled"
            ? messages.agent_request_cancelled()
            : messages.agent_request_failed()
        }
        testId="agent-request-receipt"
      />
    );
  }

  const url = request.oauth.authorizationUrl;
  const authorize = () => {
    if (!url) return;
    setOpened(true);
    void openNativePlatformExternalUrl(url).catch(() => setOpened(false));
  };
  const decline = () => {
    setDeclining(true);
    setDeclineFailed(false);
    void call("agentRequests.decline", {
      group: groupId,
      conversation: conversationId,
      request: request.id,
    })
      .catch(() => setDeclineFailed(true))
      .finally(() => setDeclining(false));
  };
  const soon = seconds !== null && seconds <= 30;
  const account =
    request.oauth.alias !== request.oauth.provider ? request.oauth.alias : null;

  return (
    <AgentCard
      state={opened ? "browser" : "pending"}
      testId="agent-request-card"
      titleId={titleId}
    >
      <AgentCardHead
        mark={<PluginBrandArtwork brand={request.oauth.provider} name={name} />}
        reason={request.oauth.reason}
        title={messages.agent_request_connect_title({ name })}
        titleId={titleId}
      />
      {account || request.oauth.scopes.length > 0 ? (
        <dl className="tilde-agent-card-detail">
          {account ? (
            <>
              <dt>{messages.agent_request_account()}</dt>
              <dd>{account}</dd>
            </>
          ) : null}
          {request.oauth.scopes.length > 0 ? (
            <>
              <dt>{messages.agent_request_access()}</dt>
              <dd>{request.oauth.scopes.join(", ")}</dd>
            </>
          ) : null}
        </dl>
      ) : null}
      <output className="tilde-agent-card-note">
        {declineFailed
          ? messages.agent_request_decline_failed()
          : opened
            ? ""
            : messages.agent_request_browser_hint()}
      </output>
      <AgentCardFoot
        actions={
          <>
            <Button
              hierarchy="secondary-gray"
              isDisabled={declining}
              onPress={decline}
              size="xs"
            >
              {messages.agent_request_decline()}
            </Button>
            <Button
              hierarchy={opened ? "secondary-gray" : "primary"}
              iconTrailing={<ArrowUpRightIcon />}
              isDisabled={!url}
              onPress={authorize}
              size="xs"
            >
              {opened
                ? messages.agent_request_reopen()
                : messages.agent_request_authorize()}
            </Button>
          </>
        }
        lead={
          opened ? (
            <output className="tilde-agent-card-status">
              <LoadingCircleIcon
                aria-hidden="true"
                className="motion-safe:animate-spin"
              />
              {messages.agent_request_waiting_browser()}
            </output>
          ) : seconds !== null ? (
            <span
              className="tilde-agent-card-time"
              data-soon={soon ? "" : undefined}
              role="timer"
            >
              {soon
                ? messages.agent_request_expires_soon({ time: clock(seconds) })
                : messages.agent_request_expires_in({ time: clock(seconds) })}
            </span>
          ) : null
        }
      />
    </AgentCard>
  );
}
