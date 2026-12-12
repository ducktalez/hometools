import { describe, it, expect } from "vitest";
import { escHtml, nextRefreshDelayMs, progressPercent, renderNextHtml, renderNowHtml, type ChannelNow } from "../src/channel/epg";

const entry = { id: 1, title: "Show <A>", library: "video", start: 1000, end: 1100, duration: 100, position: 25 };

describe("channel epg", () => {
  it("escapes html", () => {
    expect(escHtml(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  });

  it("computes clamped progress", () => {
    expect(progressPercent(entry)).toBe(25);
    expect(progressPercent({ ...entry, position: 500 })).toBe(100);
    expect(progressPercent(null)).toBe(0);
  });

  it("renders now with escaped title and placeholder when empty", () => {
    const data: ChannelNow = { name: "TV", time: 1025, now: entry, items: [] };
    const html = renderNowHtml(data);
    expect(html).toContain("Show &lt;A&gt;");
    expect(html).toContain("width:25.0%");
    expect(renderNowHtml({ ...data, now: null })).toContain("geplant");
  });

  it("renders next list", () => {
    expect(renderNextHtml([entry, { ...entry, id: 2, title: "B" }]).match(/<li>/g)).toHaveLength(2);
  });

  it("schedules refresh at item end, bounded", () => {
    const data: ChannelNow = { name: "TV", time: 1095, now: entry, items: [] };
    expect(nextRefreshDelayMs(data, 15000)).toBe(5500);
    expect(nextRefreshDelayMs({ ...data, time: 1000 }, 15000)).toBe(15000);
    expect(nextRefreshDelayMs({ ...data, time: 1200 }, 15000)).toBe(1000);
    expect(nextRefreshDelayMs(null, 15000)).toBe(15000);
  });
});
