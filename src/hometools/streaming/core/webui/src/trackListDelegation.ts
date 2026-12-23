/**
 * Track-list event delegation
 * (_wireTrackListDelegation). Handler refs are module-private; re-wiring
 * (called once per renderTracks) removes the previous listeners first.
 * `filteredItems`/`userQueue` via `htState`; every action via `TrackListHooks`.
 *
 * and piled up on every re-wire (playTrack fired N times). Now named + removed.
 */

import { getState } from "./stateBridge";
import { wasDrag } from "./clickGuard";
import { SLOW_CLICK_MS } from "./inlineEdit";

export interface TrackListHooks {
  setInlineRating(index: number, stars: number): void;
  /** Run a registry action (`trackActions.ts`) for row `index`. */
  runAction(id: string, index: number, btn: HTMLElement): void;
  openTrackMenu(index: number, btn: HTMLElement): void;
  playTrack(index: number): void;
  selectTrackRow(index: number): void;
  beginInlineEdit(cell: HTMLElement): void;
  saveInlineTableEdit(editable: HTMLElement): void;
}

/** Playable rows only; placeholders and search folders have no index. */
const ROW_SEL = ".track-item[data-index]";
const EDITABLE_SEL = '.inline-editable[contenteditable="true"]';

let _click: ((e: Event) => void) | null = null;
let _focusout: ((e: Event) => void) | null = null;
let _keydown: ((e: Event) => void) | null = null;
let _dblclick: ((e: Event) => void) | null = null;
let _wiredList: HTMLElement | null = null;
let _slowTimer: ReturnType<typeof setTimeout> | null = null;
let _lastRowClick = { idx: -1, at: 0 };

function cancelSlowEdit(): void {
  if (_slowTimer) clearTimeout(_slowTimer);
  _slowTimer = null;
}

/** Explorer rule: single click on already-selected row, not part of a double click. */
export function isSlowSecondClick(
  wasSelected: boolean,
  detail: number,
  idx: number,
  last: { idx: number; at: number },
  now: number
): boolean {
  if (!wasSelected || detail > 1) return false;
  return last.idx !== idx || now - last.at >= SLOW_CLICK_MS;
}

function unwire(): void {
  cancelSlowEdit();
  const tl = _wiredList;
  if (!tl) return;
  if (_click) tl.removeEventListener("click", _click);
  if (_focusout) tl.removeEventListener("focusout", _focusout);
  if (_keydown) tl.removeEventListener("keydown", _keydown);
  if (_dblclick) tl.removeEventListener("dblclick", _dblclick);
  _click = _focusout = _keydown = _dblclick = null;
  _wiredList = null;
}

export function wireTrackListDelegation(trackList: HTMLElement, h: TrackListHooks): void {
  unwire();
  _wiredList = trackList;

  _click = (ev: Event): void => {
    const e = ev as MouseEvent;
    const target = e.target as Element;
    const stop = (): void => {
      e.stopPropagation();
      e.preventDefault();
    };
    const st = getState();
    const items = st ? st.filteredItems : [];

    const row = target.closest<HTMLElement>(ROW_SEL);
    const rowIdx = row ? Number(row.dataset.index) : -1;

    const ratingStar = target.closest<HTMLElement>("button.track-inline-rating-star");
    if (ratingStar && row) {
      stop();
      const t = items[rowIdx];
      const cur = Math.round((t && (t.rating as number)) || 0);
      const clicked = Number(ratingStar.dataset.star);
      h.setInlineRating(rowIdx, clicked === cur ? 0 : clicked);
      return;
    }
    const bpmPillBtn = target.closest<HTMLElement>('.meta-pill[data-action="calc-bpm"]');
    if (bpmPillBtn && row) {
      stop();
      h.runAction("bpm", rowIdx, bpmPillBtn);
      return;
    }
    const actBtn = target.closest<HTMLElement>("[data-act]");
    if (actBtn && row) {
      stop();
      h.runAction(actBtn.dataset.act || "", rowIdx, actBtn);
      return;
    }
    const kebabBtn = target.closest<HTMLElement>(".track-kebab-btn");
    if (kebabBtn && row) {
      stop();
      h.openTrackMenu(rowIdx, kebabBtn);
      return;
    }
    if (row && target.closest(".track-play-btn")) {
      stop();
      h.playTrack(rowIdx);
      return;
    }
    // Caret placement in inline-editable cells must not select/play the row.
    if (target.closest('[contenteditable="true"]')) return;
    cancelSlowEdit();
    // Row click: hover devices only select; touch devices play directly.
    if (row && !wasDrag(e) && !window.getSelection()?.toString()) {
      const idx = rowIdx;
      if (window.matchMedia && window.matchMedia("(hover: hover)").matches) {
        const cell = target.closest<HTMLElement>(".inline-editable");
        const now = Date.now();
        const slow =
          !!cell && isSlowSecondClick(row.classList.contains("row-selected"), e.detail, idx, _lastRowClick, now);
        _lastRowClick = { idx, at: now };
        h.selectTrackRow(idx);
        if (slow && cell) {
          // Delay = dblclick window; dblclick/any other click cancels.
          _slowTimer = setTimeout(() => {
            _slowTimer = null;
            if (cell.isConnected) h.beginInlineEdit(cell);
          }, SLOW_CLICK_MS);
        }
      } else h.playTrack(idx);
    }
  };

  _focusout = (ev: Event): void => {
    const editable = (ev.target as Element).closest<HTMLElement>(EDITABLE_SEL);
    if (editable) h.saveInlineTableEdit(editable);
  };

  _keydown = (ev: Event): void => {
    const e = ev as KeyboardEvent;
    const editable = (e.target as Element).closest<HTMLElement>(EDITABLE_SEL);
    if (!editable) return;
    if (e.key === "Enter") {
      e.preventDefault();
      editable.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      editable.dataset.cancelled = "1";
      editable.blur();
    }
  };

  _dblclick = (ev: Event): void => {
    cancelSlowEdit();
    const target = ev.target as Element;
    if (target.closest('[contenteditable="true"]')) return;
    const row = target.closest<HTMLElement>(ROW_SEL);
    if (row) h.playTrack(Number(row.dataset.index));
  };

  trackList.addEventListener("click", _click);
  trackList.addEventListener("focusout", _focusout);
  trackList.addEventListener("keydown", _keydown);
  trackList.addEventListener("dblclick", _dblclick);
}

/** Detach all delegated listeners (tests / view teardown). */
export function unwireTrackListDelegation(): void {
  unwire();
}

