import type { useTildeMessages } from "@tilde/i18n/react";
import {
  SignalProviderMark,
  SlackProviderLogo,
  TelegramProviderLogo,
} from "@tilde/ui/components/provider-brand-logos";
import { WechatBrandIcon } from "@tilde/ui/components/icons";
import { TildeProductMark } from "../TildeProductMark";

/** Where a Task was asked for: a chat provider, or Tilde itself. */
export const TASK_ORIGIN_KEYS = [
  "slack",
  "telegram",
  "feishu",
  "lark",
  "wechat",
  "signal",
  "tilde",
] as const;
export type TaskOriginKey = (typeof TASK_ORIGIN_KEYS)[number];

type TildeMessages = ReturnType<typeof useTildeMessages>;

export function taskOriginKey(origin: string | undefined): TaskOriginKey | undefined {
  return TASK_ORIGIN_KEYS.find((key) => key === origin);
}

export function taskOriginLabel(messages: TildeMessages, key: TaskOriginKey): string {
  switch (key) {
    case "slack":
      return messages.task_panel_origin_slack();
    case "telegram":
      return messages.task_panel_origin_telegram();
    case "feishu":
      return messages.task_panel_origin_feishu();
    case "lark":
      return messages.task_panel_origin_lark();
    case "wechat":
      return messages.task_panel_origin_wechat();
    case "signal":
      return messages.task_panel_origin_signal();
    default:
      return messages.task_panel_origin_tilde();
  }
}

/** The brand mark for an origin, coloured where the provider's artwork is. */
export function TaskOriginIcon({
  className = "size-5",
  origin,
}: {
  className?: string;
  origin: TaskOriginKey;
}) {
  switch (origin) {
    case "slack":
      return <SlackProviderLogo className={className} />;
    case "telegram":
      return <TelegramProviderLogo className={className} />;
    case "wechat":
      return <WechatBrandIcon className={`${className} tilde-task-origin-wechat`} />;
    case "signal":
      return <SignalProviderMark className={className} />;
    case "tilde":
      return <TildeProductMark className={`${className} text-primary`} />;
    default:
      return null;
  }
}
