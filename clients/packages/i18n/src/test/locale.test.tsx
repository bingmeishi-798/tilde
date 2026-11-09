import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatNumber,
  initializeTildeI18n,
  legacyTildeLocaleStorageKey,
  messages,
  readLegacyTildeLocalePreference,
  resolveLocale,
  resolveLocalePreference,
  taskActivityLabel,
} from "../index";
import { TildeI18nProvider, useTildeI18n, useTildeMessages } from "../react";

function LocaleProbe() {
  const { locale, localePreference, setLocalePreference } = useTildeI18n();
  const localizedMessages = useTildeMessages();
  return (
    <>
      <span>
        {locale}:{localePreference}:{localizedMessages.nav_settings()}
      </span>
      <button onClick={() => setLocalePreference("zh-CN")} type="button">
        中文
      </button>
    </>
  );
}

afterEach(() => {
  initializeTildeI18n(["en"]);
  localStorage.clear();
});

describe("resolveLocale", () => {
  it.each([
    "zh-CN",
    "zh-CN-u-nu-hanidec",
    "zh-SG",
    "zh-SG-x-test",
    "zh-Hans",
    "zh-Hans-CN",
  ])("maps %s to Simplified Chinese", (language) => {
    expect(resolveLocale([language])).toBe("zh-CN");
  });

  it.each(["zh-TW", "zh-HK", "zh-Hant", "fr-FR", "ja-JP"])(
    "falls back to English for %s",
    (language) => {
      expect(resolveLocale([language])).toBe("en");
    }
  );

  it.each([
    ["uses the first supported browser preference", ["fr-FR", "zh-SG", "en-US"]],
    ["continues after an unsupported Chinese preference", ["zh-TW", "zh-CN", "en-US"]],
  ])("%s", (_name, languages) => {
    expect(resolveLocale(languages)).toBe("zh-CN");
  });
});

describe("initializeTildeI18n", () => {
  it.each(
    [
      {
        name: "sets the generated message locale and document language",
        language: "zh-CN",
        expected: "zh-CN",
        inbox: "收件箱",
      },
      {
        name: "uses English for an unsupported browser language",
        language: "fr-FR",
        expected: "en",
        inbox: "Inbox",
      },
    ].map((row) => [row.name, row] as [string, typeof row])
  )("%s", (_name, { language, expected, inbox }) => {
    expect(initializeTildeI18n([language])).toBe(expected);
    expect(document.documentElement.lang).toBe(expected);
    expect(messages.nav_inbox()).toBe(inbox);
  });

  it("leaves an unchanged document language untouched", () => {
    initializeTildeI18n(["zh-CN"]);
    const writes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => writes.push(...records));
    observer.observe(document.documentElement, { attributeFilter: ["lang"] });
    initializeTildeI18n(["zh-CN"]);
    writes.push(...observer.takeRecords());
    observer.disconnect();
    expect(writes).toHaveLength(0);
  });

  it("keeps the page's own document language when asked to", () => {
    document.documentElement.lang = "ja";
    expect(initializeTildeI18n(["en"], { documentLanguage: false })).toBe("en");
    expect(document.documentElement.lang).toBe("ja");
    expect(messages.nav_inbox()).toBe("Inbox");
    render(
      <TildeI18nProvider documentLanguage={false} locale="zh-CN">
        <LocaleProbe />
      </TildeI18nProvider>
    );
    expect(screen.getByText(/^zh-CN:/)).toBeTruthy();
    expect(document.documentElement.lang).toBe("ja");
  });

  it("formats count-sensitive messages in both locales", () => {
    initializeTildeI18n(["en"]);
    expect(messages.tasks_filter_task_count({ count: 1, formattedCount: "1" })).toBe(
      "1 task"
    );
    expect(messages.tasks_filter_task_count({ count: 2, formattedCount: "2" })).toBe(
      "2 tasks"
    );
    expect(
      messages.tasks_filter_task_count({
        count: 10_000,
        formattedCount: formatNumber(10_000, "en"),
      })
    ).toBe("10,000 tasks");

    initializeTildeI18n(["zh-CN"]);
    expect(messages.tasks_filter_task_count({ count: 1, formattedCount: "1" })).toBe(
      "1 个任务"
    );
    expect(messages.tasks_filter_task_count({ count: 2, formattedCount: "2" })).toBe(
      "2 个任务"
    );
    expect(
      messages.tasks_filter_task_count({
        count: 10_000,
        formattedCount: formatNumber(10_000, "zh-CN"),
      })
    ).toBe("10,000 个任务");
  });

  it("localizes known task activity phases without exposing raw enums", () => {
    expect(taskActivityLabel("thinking", "zh-CN")).toBe("思考中");
    expect(taskActivityLabel("future_phase", "zh-CN")).toBe("状态未知");
    expect(taskActivityLabel("idle", "zh-CN")).toBeUndefined();
  });
});

describe("locale preferences", () => {
  it("reads an explicit locale from the legacy migration key", () => {
    expect(readLegacyTildeLocalePreference()).toBe("system");

    localStorage.setItem(legacyTildeLocaleStorageKey, "zh-CN");
    expect(readLegacyTildeLocalePreference()).toBe("zh-CN");
    expect(resolveLocalePreference("zh-CN")).toBe("zh-CN");
  });

  it("ignores an unsupported stored locale", () => {
    localStorage.setItem(legacyTildeLocaleStorageKey, "fr");
    expect(readLegacyTildeLocalePreference()).toBe("system");
  });
});

describe("TildeI18nProvider", () => {
  it("owns the generated locale for standalone renderer roots", () => {
    render(
      <TildeI18nProvider locale="zh-CN">
        <LocaleProbe />
      </TildeI18nProvider>
    );

    expect(screen.getByText("zh-CN:zh-CN:设置")).toBeTruthy();
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("updates the generated locale when the renderer locale changes", () => {
    const view = render(
      <TildeI18nProvider locale="en">
        <LocaleProbe />
      </TildeI18nProvider>
    );
    expect(screen.getByText("en:en:Settings")).toBeTruthy();

    view.rerender(
      <TildeI18nProvider locale="zh-CN">
        <LocaleProbe />
      </TildeI18nProvider>
    );

    expect(screen.getByText("zh-CN:zh-CN:设置")).toBeTruthy();
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("updates an uncontrolled renderer locale in memory", async () => {
    render(
      <TildeI18nProvider>
        <LocaleProbe />
      </TildeI18nProvider>
    );

    expect(screen.getByText("en:system:Settings")).toBeTruthy();
    screen.getByRole("button", { name: "中文" }).click();

    expect(await screen.findByText("zh-CN:zh-CN:设置")).toBeTruthy();
    expect(localStorage.getItem(legacyTildeLocaleStorageKey)).toBeNull();
    expect(document.documentElement.lang).toBe("zh-CN");
  });
});
