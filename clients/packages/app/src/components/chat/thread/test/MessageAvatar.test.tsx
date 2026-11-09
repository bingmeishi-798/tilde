import { render } from "@tilde/test-utils/render";
import { describe, expect, it } from "vitest";
import { MessageAvatar } from "../rows/MessageAvatar";

describe("MessageAvatar", () => {
  it("wears Tilde's mark for a runtime message even with a Worker role", () => {
    const { container } = render(<MessageAvatar actorRole="worker" system preview />);

    expect(container.querySelector('[data-slot="tilde-product-mark"]')).not.toBeNull();
    expect(container.querySelector(".tilde-worker-model-mark")).toBeNull();
    expect(container.querySelectorAll("svg")).toHaveLength(1);
  });
});
