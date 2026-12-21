import { useCall } from "@tilde/core-client";
import type { BillingModelUsage } from "@tilde/core/contract";
import { useTildeI18n, useTildeMessages } from "@tilde/i18n/react";
import type { SettingsCategoryDefinition } from "@tilde/ui/components/settings";
import type { SettingsPanelSection } from "@tilde/ui/components/settings-panel";
import { useEffect, useState } from "react";
import { useWorkspacePreference } from "../activeWorkspace";

export function useModelUsageCategory(enabled: boolean): SettingsCategoryDefinition {
  const m = useTildeMessages();
  const { locale } = useTildeI18n();
  const workspace = useWorkspacePreference(enabled);
  const call = useCall();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    workspace: string;
    usage: BillingModelUsage | null;
  }>();

  useEffect(() => {
    if (!enabled || !workspace) return;
    let current = true;
    setResult(undefined);
    void call("billing.modelUsage", { workspace }).then(
      (usage) => {
        if (current) setResult({ workspace, usage });
      },
      () => {
        if (current) setResult({ workspace, usage: null });
      }
    );
    return () => {
      current = false;
    };
  }, [attempt, call, enabled, workspace]);

  const usage = result?.workspace === workspace ? result?.usage : undefined;
  const count = new Intl.NumberFormat(locale);
  const windowTitle = usage
    ? m.settings_model_usage_window({ days: count.format(usage.window_days) })
    : "";
  const sections: SettingsPanelSection[] = [];
  if (usage && usage.data.length > 0) {
    const providers = Map.groupBy(usage.data, (row) => row.provider);
    sections.push({
      id: "model-usage.window",
      title: "",
      items: [
        {
          id: "model-usage.period",
          title: windowTitle,
          description: m.settings_model_usage_explanation(),
        },
      ],
      ...(usage.truncated
        ? {
            description: m.settings_model_usage_limit({
              count: count.format(usage.data.length),
            }),
          }
        : {}),
    });
    for (const [provider, rows] of providers) {
      const providerId = `model-usage.provider.${encodeURIComponent(provider)}`;
      const models = rows.map((row) => ({
        ...row,
        totalTokens: BigInt(row.input_tokens) + BigInt(row.output_tokens),
      }));
      sections.push({
        id: providerId,
        title: provider || m.settings_model_usage_unknown_provider(),
        items: [
          {
            id: `${providerId}.total`,
            title: usage.truncated
              ? m.settings_model_usage_listed_total()
              : m.settings_model_usage_provider_total(),
            content: (
              <p className="m-0 text-xl font-semibold text-primary tabular-nums">
                {count.format(models.reduce((sum, row) => sum + row.totalTokens, 0n))}
              </p>
            ),
          },
          ...models.map((row) => ({
            id: `model-usage.${JSON.stringify([row.provider, row.model])}`,
            title: row.model,
            description: m.settings_model_usage_model_total({
              count: count.format(row.totalTokens),
            }),
            content: (
              <dl className="m-0 grid grid-cols-2 gap-md">
                {[
                  { label: m.session_model_input(), tokens: row.input_tokens },
                  { label: m.session_model_output(), tokens: row.output_tokens },
                ].map(({ label, tokens }) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-xs text-tertiary">{label}</dt>
                    <dd className="m-0 break-words font-medium text-primary tabular-nums">
                      {count.format(tokens)}
                    </dd>
                  </div>
                ))}
              </dl>
            ),
          })),
        ],
      });
    }
  } else {
    const unavailable = usage === null || workspace === "";
    sections.push({
      id: "model-usage.models",
      title: windowTitle,
      items: [
        {
          id: "model-usage.status",
          title: unavailable
            ? m.settings_model_usage_unavailable()
            : usage
              ? m.settings_model_usage_empty()
              : m.common_loading(),
          ...(unavailable && workspace
            ? {
                control: {
                  type: "button" as const,
                  label: m.common_retry(),
                  onPress: () => setAttempt((previous) => previous + 1),
                },
              }
            : {}),
        },
      ],
    });
  }
  return {
    id: "model-usage",
    icon: "usage-billing",
    label: m.settings_usage_billing(),
    sections,
  };
}
