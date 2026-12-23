import { describe, it, expect } from "vitest";
import { dropTarget } from "../src/columnDrag";

describe("dropTarget", () => {
  const spans: [number, number][] = [[0, 100], [110, 200], [210, 300]];
  it("half of the item decides the side", () => {
    expect(dropTarget(spans, 20)).toEqual({ index: 0, after: false });
    expect(dropTarget(spans, 80)).toEqual({ index: 0, after: true });
    expect(dropTarget(spans, 190)).toEqual({ index: 1, after: true });
  });
  it("gap and outside", () => {
    expect(dropTarget(spans, 105)).toEqual({ index: 1, after: false });
    expect(dropTarget(spans, -50)).toEqual({ index: 0, after: false });
    expect(dropTarget(spans, 999)).toEqual({ index: 2, after: true });
    expect(dropTarget([], 1)).toBeNull();
  });
});
