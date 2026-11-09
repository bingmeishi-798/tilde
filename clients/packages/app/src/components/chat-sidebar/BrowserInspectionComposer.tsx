import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { browserInspectionComposerConsolePrefix } from "@tilde/native-bridge";
import { CrossLargeIcon } from "@tilde/ui/components/icons";
import { useTildeMessages } from "@tilde/i18n/react";
import { Button as AriaButton } from "react-aria-components";
import { TildeAppearanceProvider } from "../tildeAppearance";
import { Composer } from "../chat/composer/Composer";
import { fixedDraftSource } from "../chat/composer/conversationDraft";

type BrowserInspectionComposerMessage =
  | { height: number; type: "layout" }
  | { type: "cancel" }
  | { message: string; type: "submit" };

const browserInspectionDraftStorageKey = "tilde-browser-inspection-composer-draft";

function emit(message: BrowserInspectionComposerMessage) {
  console.info(`${browserInspectionComposerConsolePrefix}${JSON.stringify(message)}`);
}

export function BrowserInspectionComposer() {
  const messages = useTildeMessages();
  const [draft, setDraftState] = useState(
    () => sessionStorage.getItem(browserInspectionDraftStorageKey) ?? ""
  );
  const draftSource = useMemo(() => fixedDraftSource(draft), [draft]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const setDraft = useCallback((value: string) => {
    setDraftState(value);
    if (value) {
      sessionStorage.setItem(browserInspectionDraftStorageKey, value);
    } else {
      sessionStorage.removeItem(browserInspectionDraftStorageKey);
    }
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.tildeWindowRole = "browser-inspection-composer";
    document.body.dataset.tildeWindowRole = "browser-inspection-composer";
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDraft("");
        emit({ type: "cancel" });
      }
    };
    const activate = (event: Event) => {
      const resetDraft =
        !(event instanceof CustomEvent) || event.detail?.resetDraft !== false;
      if (resetDraft) setDraft("");
      containerRef.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus();
    };
    window.addEventListener("keydown", cancel);
    window.addEventListener("tilde-browser-inspection-composer-activate", activate);
    return () => {
      window.removeEventListener("keydown", cancel);
      window.removeEventListener(
        "tilde-browser-inspection-composer-activate",
        activate
      );
    };
  }, [setDraft]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const report = () => {
      emit({
        height: Math.ceil(container.getBoundingClientRect().height),
        type: "layout",
      });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <TildeAppearanceProvider>
      <div className="tilde-browser-inspection-composer-surface" ref={containerRef}>
        <Composer
          draftSource={draftSource}
          onDraftChange={setDraft}
          onSend={(message) => {
            setDraft("");
            emit({ message, type: "submit" });
          }}
          placeholder="Ask about this element…"
          submitDisabled={false}
          toolbarLeading={
            <AriaButton
              aria-label={messages.common_close()}
              className="pointer-events-auto inline-flex size-[30px] shrink-0 items-center justify-center rounded-full bg-quaternary text-ai-input-panel-icon-primary outline-none transition-colors hover:bg-fg-senary focus-visible:shadow-focus-gray"
              onPress={() => {
                setDraft("");
                emit({ type: "cancel" });
              }}
            >
              <CrossLargeIcon className="size-4" />
            </AriaButton>
          }
          variant="compact"
        />
      </div>
    </TildeAppearanceProvider>
  );
}
