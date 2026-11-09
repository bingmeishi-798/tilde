import { useTildeMessages } from "@tilde/i18n/react";
import { Button } from "@tilde/ui/components/Button";
import { useId, useLayoutEffect, useRef } from "react";
import { TildeProductMark } from "../TildeProductMark";
import { withRouterNameSpacing } from "../router-identity/routerNameSpacing";
import { playPartsEnter } from "./onboardingMotion";

/**
 * The closing page, on the deepest light, once the light that swept up the
 * screen has passed: the Tilde mark, the assistant ready by the name it goes
 * by, and the one way on, into the chat. Its parts arrive one after another;
 * Start chatting has the focus, so Return or Space starts.
 */
export function OnboardingWelcome({
  assistantName,
  leaving,
  onStart,
  reducedMotion,
}: {
  assistantName: string;
  /** Start chatting was pressed: the page lifts away. */
  leaving: boolean;
  onStart: () => void;
  reducedMotion: boolean;
}) {
  const messages = useTildeMessages();
  const titleId = useId();
  const bodyId = useId();
  const pageRef = useRef<HTMLElement>(null);
  const arrived = useRef(false);

  useLayoutEffect(() => {
    const page = pageRef.current;
    // It arrives once; a later change of the motion preference replays nothing.
    if (!page || arrived.current) return;
    arrived.current = true;
    playPartsEnter(
      [...page.querySelectorAll<HTMLElement>("[data-onboarding-part]")],
      reducedMotion
    );
    page
      .querySelector<HTMLElement>(".tilde-onboarding-welcome__start")
      ?.focus({ preventScroll: true });
  }, [reducedMotion]);

  return (
    <section
      aria-labelledby={titleId}
      className="tilde-onboarding-welcome"
      data-leaving={leaving || undefined}
      ref={pageRef}
    >
      <span
        aria-hidden="true"
        className="tilde-onboarding-welcome__mark"
        data-onboarding-part=""
      >
        <TildeProductMark viewBox="2 2 16 16" />
      </span>
      <h1
        className="tilde-onboarding-welcome__title"
        data-onboarding-part=""
        id={titleId}
      >
        {withRouterNameSpacing(
          messages.onboarding_welcome_title({ name: assistantName })
        )}
      </h1>
      <p className="tilde-onboarding-welcome__body" data-onboarding-part="" id={bodyId}>
        {messages.onboarding_welcome_body()}
      </p>
      <span className="tilde-onboarding-welcome__action" data-onboarding-part="">
        {/* The focus lands here: the page's words are read with it. */}
        <Button
          aria-describedby={`${titleId} ${bodyId}`}
          className="tilde-onboarding-pill tilde-onboarding-welcome__start"
          hierarchy="secondary-gray"
          onPress={onStart}
          size="lg"
        >
          {messages.onboarding_welcome_action()}
        </Button>
      </span>
    </section>
  );
}
