import { describe, it, expect } from "vitest";
import { playerBarActionsHtml, bpmAdjustMenuHtml } from "../src/playerBarHtml";

const esc = (s: unknown) => String(s).replace(/</g, "&lt;");
const t = { relative_path: "a/b.mp3", title: "T<" } as never;

describe("playerBarActionsHtml", () => {
  it("kebab only", () => {
    const h = playerBarActionsHtml(t, esc, "D");
    expect(h).toContain('id="player-bar-kebab"');
    expect(h).toContain('data-title="T&lt;"');
    expect(h).not.toContain("player-bar-trash");
    expect(h).not.toContain("select");
  });
});

describe("bpmAdjustMenuHtml", () => {
  const ic = { chevronsDown: "DN", refresh: "RF", chevronsUp: "UP" };
  it("known bpm", () => {
    const h = bpmAdjustMenuHtml(85.4, ic);
    expect(h).toContain("85 BPM");
    expect(h).toContain('value="85"');
    expect(h).not.toContain(" disabled");
    expect(h).toContain("DN<span>Langsamer");
    expect(h).toContain("UP<span>Schneller");
  });
  it("unknown bpm disables slower/faster", () => {
    const h = bpmAdjustMenuHtml(0, ic);
    expect(h).toContain("BPM unbekannt");
    expect(h).toContain('value=""');
    expect(h.match(/ disabled/g)).toHaveLength(2);
  });
});

