import { SparklesIcon } from "@tilde/ui/components/icons";
import { ModelVendorIcon } from "@tilde/ui/components/model-icons/ModelVendorIcon";
import { cx } from "@tilde/ui/components/utils";
import type { ComponentProps } from "react";
import { TildeProductMark } from "../../../TildeProductMark";

/**
 * A Worker as the mark of its model's maker on a plain disc: Tilde's mark for
 * Tilde's own model, sparkles while the maker is not known.
 */
export function WorkerModelMark({
  vendor,
  className,
  ...props
}: { vendor: string | undefined } & ComponentProps<"span">) {
  return (
    <span
      aria-hidden
      {...props}
      className={cx("tilde-worker-model-mark", className)}
      data-model-vendor={vendor}
    >
      {vendor === "tilde" ? (
        <TildeProductMark viewBox="1.5 1.5 17 17" />
      ) : vendor ? (
        <ModelVendorIcon vendor={vendor} />
      ) : (
        <SparklesIcon />
      )}
    </span>
  );
}
