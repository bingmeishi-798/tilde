import { memo, useEffect } from "react";
import { useTildeLocale } from "@tilde/i18n/react";
import { useCreditWarning } from "./useCreditWarning";

export const CreditWarningToast = memo(function CreditWarningToast({
  workspaceId,
  active,
}: {
  workspaceId: string | undefined;
  active: boolean;
}) {
  const locale = useTildeLocale();
  const { warning, showToast } = useCreditWarning(workspaceId, active);
  useEffect(() => showToast(locale), [locale, showToast, warning]);
  return null;
});
