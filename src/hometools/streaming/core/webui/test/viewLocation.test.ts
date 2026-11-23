import { describe, it, expect } from "vitest";
import { buildLocation } from "../src/viewLocation";

const labels = (l: ReturnType<typeof buildLocation>) => l.crumbs.map((c) => c.label);

describe("buildLocation", () => {
  it("root", () => {
    const l = buildLocation("Audio", "");
    expect(labels(l)).toEqual(["Audio"]);
    expect(l.canUp).toBe(false);
    expect(l.crumbs[0].isCurrent).toBe(true);
  });
  it("folder path", () => {
    const l = buildLocation("Audio", "A/B");
    expect(labels(l)).toEqual(["Audio", "A", "B"]);
    expect(l.canUp).toBe(true);
    expect(l.crumbs[1].path).toBe("A");
    expect(l.crumbs[2].isCurrent).toBe(true);
  });
  it("title wins over path (virtual view under root)", () => {
    const l = buildLocation("Video", "A/B", "Suche");
    expect(labels(l)).toEqual(["Video", "Suche"]);
    expect(l.canUp).toBe(true);
  });
  it("offline view", () => {
    expect(labels(buildLocation("Video", "__offline__"))).toEqual(["Video", "Downloaded"]);
  });
});
