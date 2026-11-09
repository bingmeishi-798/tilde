import { uiClock } from "@tilde/ui/clock";
export type TildeNavTraceEvent = {
  at: string;
  t: number;
  type: string;
  [key: string]: unknown;
};

type TildeNavTraceApi = {
  clear: () => void;
  dump: () => TildeNavTraceEvent[];
  events: TildeNavTraceEvent[];
  report: () => TildeNavTraceReport;
};

type TildeNavTraceReport = {
  elapsedMs: number;
  events: TildeNavTraceEvent[];
  homeLifecycle: TildeNavTraceEvent[];
  imageBursts: TildeNavTraceEvent[];
  longtaskCount: number;
  longtaskMs: number;
  origin: TildeNavTraceEvent | undefined;
};

const MAX_EVENTS = 500;
const TRACE_WINDOW_MS = 15_000;
const CONSOLE_SIGNAL_TYPES = new Set(["home-mount", "home-unmount", "longtask"]);

const events: TildeNavTraceEvent[] = [];
let installed = false;

function isTildeNavTraceEnabled() {
  return import.meta.env.DEV === true && import.meta.env.MODE !== "test";
}

export function traceTildeNav(type: string, data: Record<string, unknown> = {}) {
  if (!isTildeNavTraceEnabled()) return;
  const event: TildeNavTraceEvent = {
    at: new Date(uiClock.now()).toISOString(),
    t: Math.round(uiClock.monotonic()),
    type,
    ...data,
  };
  events.push(event);
  if (events.length > MAX_EVENTS) events.shift();
  if (CONSOLE_SIGNAL_TYPES.has(type)) {
    console.warn("TILDE_NAV_TRACE", JSON.stringify(event));
  }
}

export function snapshotHomeDom() {
  if (typeof document === "undefined") {
    return { hash: "", homeHidden: null, homePresent: false, paused: false };
  }
  const home = document.querySelector("[data-testid='home-responsive-layout']");
  return {
    hash: window.location.hash,
    homeHidden: home instanceof HTMLElement ? !isVisible(home) : null,
    homePresent: home instanceof HTMLElement,
    paused: Boolean(document.querySelector("[data-tilde-surface-paused='true']")),
  };
}

function isVisible(element: HTMLElement) {
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility({ checkVisibilityCSS: true });
  }
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden";
}

function describeClick(event: MouseEvent) {
  const target = event.target;
  if (!(target instanceof Element)) {
    return { tag: "unknown" };
  }
  const host =
    target.closest(
      "a, button, [role='button'], [role='link'], [role='menuitem'], [role='option']"
    ) ?? target;
  const text = (host.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  return {
    aria: host.getAttribute("aria-label") ?? undefined,
    href: host.getAttribute("href") ?? undefined,
    tag: host.tagName.toLowerCase(),
    testId:
      host.getAttribute("data-testid") ??
      host.closest("[data-testid]")?.getAttribute("data-testid") ??
      undefined,
    text: text || undefined,
  };
}

function isTildeAssistantClick(event: TildeNavTraceEvent) {
  const haystack = `${event.aria ?? ""} ${event.text ?? ""}`.toLowerCase();
  return (
    haystack.includes("tilde assistant") ||
    haystack.includes("back to app") ||
    haystack.includes("助手")
  );
}

function report(): TildeNavTraceReport {
  const newestFirst = events.toReversed();
  const origin =
    newestFirst.find(
      (event) => event.type === "click" && isTildeAssistantClick(event)
    ) ?? newestFirst.find((event) => event.type === "click");
  const windowEvents = origin
    ? events.filter(
        (event) => event.t >= origin.t && event.t <= origin.t + TRACE_WINDOW_MS
      )
    : events.slice(-80);
  const longtasks = windowEvents.filter((event) => event.type === "longtask");
  return {
    elapsedMs:
      origin && windowEvents.length > 0 ? Number(windowEvents.at(-1)?.t) - origin.t : 0,
    events: windowEvents,
    homeLifecycle: windowEvents.filter(
      (event) => event.type === "home-mount" || event.type === "home-unmount"
    ),
    imageBursts: windowEvents.filter((event) => event.type === "image-burst-end"),
    longtaskCount: longtasks.length,
    longtaskMs: longtasks.reduce((sum, event) => sum + Number(event.duration ?? 0), 0),
    origin,
  };
}

function exposeApi() {
  const api: TildeNavTraceApi = {
    clear: () => {
      events.length = 0;
    },
    dump: () => [...events],
    events,
    report,
  };
  // eslint-disable-next-line no-underscore-dangle -- dev-only window inspect handle
  window.__TILDE_NAV_TRACE = api;
}

export function installTildeNavTrace() {
  if (!isTildeNavTraceEnabled() || installed || typeof window === "undefined") {
    return () => {};
  }
  installed = true;
  exposeApi();

  const onClick = (event: MouseEvent) => {
    traceTildeNav("click", { ...describeClick(event), ...snapshotHomeDom() });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.altKey && event.shiftKey && event.code === "KeyD")) return;
    event.preventDefault();
    console.warn("TILDE_NAV_TRACE_REPORT", JSON.stringify(report()));
  };

  window.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onKeyDown);

  const observers: PerformanceObserver[] = [];
  try {
    if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration < 50) continue;
          traceTildeNav("longtask", {
            duration: Math.round(entry.duration),
            start: Math.round(entry.startTime),
          });
        }
      });
      observer.observe({ type: "longtask", buffered: true });
      observers.push(observer);
    }
  } catch {
    // Click + route events still diagnose the hang without longtask support.
  }

  traceTildeNav("trace-ready", snapshotHomeDom());
  console.warn(
    "TILDE_NAV_TRACE ready. Reproduce the Tilde assistant hang, then Alt+Shift+D or copy(JSON.stringify(window.__TILDE_NAV_TRACE.report(), null, 2))"
  );

  return () => {
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onKeyDown);
    for (const observer of observers) observer.disconnect();
    installed = false;
  };
}

declare global {
  interface Window {
    __TILDE_NAV_TRACE?: TildeNavTraceApi;
  }
}
