import { describe, it, expect, vi, afterEach } from "vitest";
import { installState, item } from "./helpers";
import { wireTrackListDelegation, unwireTrackListDelegation, isSlowSecondClick } from "../src/trackListDelegation";
import type { TrackListHooks } from "../src/trackListDelegation";

afterEach(() => {
  unwireTrackListDelegation();
  vi.unstubAllGlobals();
});

function hooks(over: Partial<TrackListHooks> = {}): TrackListHooks {
  const fn = () => vi.fn();
  return {
    setInlineRating: fn(),
    runAction: fn(),
    openTrackMenu: fn(),
    playTrack: fn(),
    selectTrackRow: fn(),
    beginInlineEdit: fn(),
    saveInlineTableEdit: fn(),
    ...over,
  };
}

/** Fake element whose closest(sel) matches only `sel` mapped in `hits`. */
function target(hits: Record<string, Record<string, unknown>>) {
  return {
    closest: (sel: string) => {
      const k = Object.keys(hits).find((h) => sel.includes(h));
      return k ? { dataset: {}, classList: { contains: () => false }, ...hits[k] } : null;
    },
  };
}

function setup(h: TrackListHooks) {
  const l: Record<string, (e: unknown) => void> = {};
  const removed: string[] = [];
  const tl = {
    addEventListener: (ev: string, f: (e: unknown) => void) => (l[ev] = f),
    removeEventListener: (ev: string) => removed.push(ev),
  };
  wireTrackListDelegation(tl as unknown as HTMLElement, h);
  return { l, removed, tl };
}

const ev = (t: unknown) => ({ target: t, stopPropagation: vi.fn(), preventDefault: vi.fn(), clientX: 0, clientY: 0 });

describe("wireTrackListDelegation", () => {
  const row = (index: string) => ({ ".track-item": { dataset: { index } } });

  it("rating star toggles to 0 when clicking the active rating", () => {
    installState({ filteredItems: [item("a", { rating: 3 })] });
    const h = hooks();
    const { l } = setup(h);
    l.click(ev(target({ ...row("0"), ".track-inline-rating-star": { dataset: { star: "3" } } })));
    expect(h.setInlineRating).toHaveBeenCalledWith(0, 0);
    l.click(ev(target({ ...row("0"), ".track-inline-rating-star": { dataset: { star: "4" } } })));
    expect(h.setInlineRating).toHaveBeenLastCalledWith(0, 4);
  });

  it("any row button runs its registry action with the row index", () => {
    installState();
    const h = hooks();
    const { l } = setup(h);
    l.click(ev(target({ ...row("2"), "[data-act]": { dataset: { act: "queue" } } })));
    expect(h.runAction).toHaveBeenCalledWith("queue", 2, expect.anything());
    expect(h.playTrack).not.toHaveBeenCalled();
    expect(h.selectTrackRow).not.toHaveBeenCalled();
  });

  it("kebab opens the menu, play button plays", () => {
    installState();
    const h = hooks();
    const { l } = setup(h);
    l.click(ev(target({ ...row("1"), ".track-kebab-btn": {} })));
    expect(h.openTrackMenu).toHaveBeenCalledWith(1, expect.anything());
    l.click(ev(target({ ...row("1"), ".track-play-btn": {} })));
    expect(h.playTrack).toHaveBeenCalledWith(1);
  });

  it("rows without index (gap, folder match) are ignored", () => {
    installState();
    const h = hooks();
    const { l } = setup(h);
    l.click(ev(target({ "[data-act]": { dataset: { act: "queue" } } })));
    expect(h.runAction).not.toHaveBeenCalled();
  });

  it("row click: hover device selects, touch device plays", () => {
    installState();
    const h = hooks();
    const { l } = setup(h);
    vi.stubGlobal("window", { getSelection: () => ({ toString: () => "" }), matchMedia: () => ({ matches: true }) });
    const row = { ".track-item": { dataset: { index: "5" } } };
    l.click(ev(target(row)));
    expect(h.selectTrackRow).toHaveBeenCalledWith(5);
    vi.stubGlobal("window", { getSelection: () => ({ toString: () => "" }), matchMedia: () => ({ matches: false }) });
    l.click(ev(target(row)));
    expect(h.playTrack).toHaveBeenCalledWith(5);
  });

  it("re-wire removes all previous listeners (incl. dblclick)", () => {
    installState();
    const h = hooks();
    const first = setup(h);
    expect(Object.keys(first.l).sort()).toEqual(["click", "dblclick", "focusout", "keydown"]);
    const second = setup(h);
    // second wire detached the listeners from the first list
    expect(first.removed.sort()).toEqual(["click", "dblclick", "focusout", "keydown"]);
    expect(second.removed.length).toBe(0);
    unwireTrackListDelegation();
    expect(second.removed.sort()).toEqual(["click", "dblclick", "focusout", "keydown"]);
  });

  it("keydown Enter blurs editable, Escape cancels", () => {
    installState();
    const h = hooks();
    const { l } = setup(h);
    const editable = { dataset: {} as Record<string, string>, blur: vi.fn() };
    const e = (key: string) => ({ key, preventDefault: vi.fn(), target: { closest: () => editable } });
    l.keydown(e("Enter"));
    expect(editable.blur).toHaveBeenCalledTimes(1);
    l.keydown(e("Escape"));
    expect(editable.dataset.cancelled).toBe("1");
    expect(editable.blur).toHaveBeenCalledTimes(2);
  });

  describe("slow second click (Explorer-style edit)", () => {
    afterEach(() => vi.useRealTimers());
    const hover = () =>
      vi.stubGlobal("window", { getSelection: () => ({ toString: () => "" }), matchMedia: () => ({ matches: true }) });
    const rowTarget = (selected: boolean, cell: unknown) => ({
      closest: (sel: string) => {
        if (sel === ".inline-editable") return cell;
        if (sel.includes(".track-item")) return { dataset: { index: "3" }, classList: { contains: () => selected } };
        return null;
      },
    });

    it("selected row + single click on cell starts edit after delay", () => {
      vi.useFakeTimers();
      installState();
      hover();
      const h = hooks();
      const { l } = setup(h);
      const cell = { isConnected: true };
      l.click({ ...ev(rowTarget(true, cell)), detail: 1 });
      expect(h.beginInlineEdit).not.toHaveBeenCalled();
      vi.advanceTimersByTime(500);
      expect(h.beginInlineEdit).toHaveBeenCalledWith(cell);
    });

    it("unselected row: click only selects", () => {
      vi.useFakeTimers();
      installState();
      hover();
      const h = hooks();
      const { l } = setup(h);
      l.click({ ...ev(rowTarget(false, { isConnected: true })), detail: 1 });
      vi.advanceTimersByTime(1000);
      expect(h.selectTrackRow).toHaveBeenCalledWith(3);
      expect(h.beginInlineEdit).not.toHaveBeenCalled();
    });

    it("double click cancels pending edit", () => {
      vi.useFakeTimers();
      installState();
      hover();
      const h = hooks();
      const { l } = setup(h);
      const t = rowTarget(true, { isConnected: true });
      l.click({ ...ev(t), detail: 1 });
      l.click({ ...ev(t), detail: 2 });
      l.dblclick({ target: t });
      vi.advanceTimersByTime(1000);
      expect(h.beginInlineEdit).not.toHaveBeenCalled();
      expect(h.playTrack).toHaveBeenCalledWith(3);
    });
  });
});

describe("isSlowSecondClick", () => {
  const last = { idx: 1, at: 1000 };
  it("needs selected row", () => expect(isSlowSecondClick(false, 1, 1, last, 5000)).toBe(false));
  it("rejects dblclick part", () => expect(isSlowSecondClick(true, 2, 1, last, 5000)).toBe(false));
  it("rejects fast repeat on same row", () => expect(isSlowSecondClick(true, 1, 1, last, 1200)).toBe(false));
  it("accepts slow repeat", () => expect(isSlowSecondClick(true, 1, 1, last, 1600)).toBe(true));
  it("accepts row selected otherwise", () => expect(isSlowSecondClick(true, 1, 2, last, 1100)).toBe(true));
});


