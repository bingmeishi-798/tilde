import { useTildeMessages } from "@tilde/i18n/react";
import type { SettingsCategoryDefinition } from "@tilde/ui/components/settings";
import { useTildeAuth } from "../auth-context";
import {
  useTildeClientSettings,
  useTildeClientSettingsPending,
} from "../tildeClientSettings";
import { useTildeSettingsOverlay } from "../settingsOverlay";

type SettingsSection = SettingsCategoryDefinition["sections"][number];

/**
 * General's row that shows the first-launch onboarding again: it closes
 * Settings and forgets that this account finished it, and the onboarding
 * host opens it over the shell.
 */
export function useOnboardingReplaySection(): SettingsSection {
  const m = useTildeMessages();
  const { userId } = useTildeAuth();
  const { settings, update } = useTildeClientSettings();
  const pending = useTildeClientSettingsPending();
  const { closeSettings } = useTildeSettingsOverlay();
  const completedUserIds = settings.onboardingCompletedUserIds;

  return {
    id: "general.onboarding",
    title: m.settings_onboarding(),
    items: [
      {
        id: "app.onboarding.replay",
        title: m.settings_onboarding_replay(),
        description: m.settings_onboarding_replay_description(),
        keywords: ["onboarding", "first launch", "introduction", "新手引导", "引导"],
        control: {
          type: "button",
          disabled: pending || !userId || !completedUserIds.includes(userId),
          label: m.settings_onboarding_replay_action(),
          onPress: () => {
            closeSettings();
            void update({
              onboardingCompletedUserIds: completedUserIds.filter(
                (id) => id !== userId
              ),
            });
          },
        },
      },
    ],
  };
}
