import { describe, expect, it } from "vitest";
import { apiBase, apiUrl, initApiPaths } from "../src/apiPaths";

describe("apiPaths", () => {
  it("derives base from catalog path", () => {
    initApiPaths("/api/audio/items");
    expect(apiBase()).toBe("/api/audio");
    expect(apiUrl("rename")).toBe("/api/audio/rename-file");
    expect(apiUrl("auditUndo")).toBe("/api/audio/audit/undo");
  });

  it("empty path gives empty base", () => {
    initApiPaths("");
    expect(apiBase()).toBe("");
    expect(apiUrl("rating")).toBe("/rating");
  });
});
