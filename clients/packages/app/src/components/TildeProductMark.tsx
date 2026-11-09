import { TildeMark } from "@tilde/ui/components/login/BrandMarks";
import type { ComponentProps } from "react";

export function TildeProductMark(props: ComponentProps<"svg">) {
  return <TildeMark data-slot="tilde-product-mark" {...props} />;
}
