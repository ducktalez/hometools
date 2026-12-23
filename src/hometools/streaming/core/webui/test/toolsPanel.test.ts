import { describe, it, expect } from "vitest";
import { isToolsPanelOpen } from "../src/toolsPanel";

describe("isToolsPanelOpen", () => {
  it("false when the panel element is missing", () => {
    (globalThis as unknown as { document: object }).document = { getElementById: () => null };
    expect(isToolsPanelOpen()).toBe(false);
  });
  it("reflects the hidden attribute", () => {
    let hidden = true;
    (globalThis as unknown as { document: object }).document = {
      getElementById: () => ({ hasAttribute: () => hidden }),
    };
    expect(isToolsPanelOpen()).toBe(false);
    hidden = false;
    expect(isToolsPanelOpen()).toBe(true);
  });
});

