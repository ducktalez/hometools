/**
 * Organizer grid: chunked card rendering (sentinel IntersectionObserver),
 * visible-card prioritisation (generation queue), delegated card events.
 * Listeners/observers removed in destroy() (rule 14).
 */
import type { OrgItem } from "./api";
import { cardHtml, type Icons } from "./format";
import { tagsFingerprint } from "../tags";

export const CHUNK = 60;
const PRIORITIZE_DEBOUNCE_MS = 250;

export interface GridHandlers {
  onOpen(id: number): void;
  onRate(id: number, rating: number): void;
  onVisibleMissing(ids: number[]): void;
}

export interface Grid {
  setItems(items: OrgItem[]): void;
  patchItems(items: OrgItem[]): void;
  /** Expand card *id* to 2x2 (collapsing others); returns card or null. */
  expand(id: number): HTMLElement | null;
  collapse(): void;
  destroy(): void;
}

const FLIP_MS = 240;

function fingerprint(it: OrgItem): string {
  return (
    it.thumb_rev +
    "|" +
    it.preview_rev +
    "|" +
    it.rating +
    "|" +
    it.duration +
    "|" +
    it.moments.map((m) => m.t + (m.is_thumb ? "#" : "") + (m.marks || []).join("/") + "~" + m.note).join(",") +
    "|" +
    tagsFingerprint(it.tags)
  );
}

export function createGrid(container: HTMLElement, icons: Icons, handlers: GridHandlers): Grid {
  let items: OrgItem[] = [];
  let rendered = 0;
  let dead = false;
  const shown = new Map<number, string>();
  const visible = new Set<number>();
  let debounce: ReturnType<typeof setTimeout> | null = null;
  const byId = new Map<number, OrgItem>();

  const list = document.createElement("div");
  list.className = "org-grid";
  const sentinel = document.createElement("div");
  sentinel.className = "org-sentinel";
  container.appendChild(list);
  container.appendChild(sentinel);

  const flushVisible = () => {
    debounce = null;
    const ids: number[] = [];
    visible.forEach((id) => {
      const it = byId.get(id);
      if (it && (!it.thumb_rev || !it.preview_rev)) ids.push(id);
    });
    if (ids.length) handlers.onVisibleMissing(ids);
  };

  const cardObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const id = Number((e.target as HTMLElement).dataset.id);
        if (e.isIntersecting) visible.add(id);
        else visible.delete(id);
      }
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(flushVisible, PRIORITIZE_DEBOUNCE_MS);
    },
    { rootMargin: "200px" }
  );

  const appendChunk = () => {
    if (dead || rendered >= items.length) return;
    const slice = items.slice(rendered, rendered + CHUNK);
    list.insertAdjacentHTML("beforeend", slice.map((it) => cardHtml(it, icons)).join(""));
    const cards = list.querySelectorAll<HTMLElement>(".org-card");
    for (let i = rendered; i < cards.length; i++) cardObserver.observe(cards[i]);
    for (const it of slice) shown.set(it.id, fingerprint(it));
    rendered += slice.length;
    // IO fires only on state change: keep filling while sentinel stays near viewport.
    requestAnimationFrame(() => {
      if (rendered < items.length && sentinel.getBoundingClientRect().top < window.innerHeight + 1200) appendChunk();
    });
  };

  const sentinelObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) appendChunk();
    },
    { rootMargin: "1200px" }
  );
  sentinelObserver.observe(sentinel);

  function onClick(e: Event): void {
    const t = e.target as HTMLElement;
    const card = t.closest<HTMLElement>(".org-card");
    if (!card || t.closest(".clip-segs, .clip-bubble, .org-pl-box")) return; // handled by clipPreview / inline player
    if (card.classList.contains("expanded")) return;
    const id = Number(card.dataset.id);
    const star = t.closest<HTMLElement>(".org-star");
    if (star) {
      e.stopPropagation();
      const n = Number(star.dataset.star);
      const current = byId.get(id)?.rating || 0;
      handlers.onRate(id, n === current ? 0 : n);
      return;
    }
    handlers.onOpen(id);
  }

  function onOver(e: Event): void {
    const star = (e.target as HTMLElement).closest<HTMLElement>(".org-star");
    if (star && star.parentElement) star.parentElement.dataset.hover = star.dataset.star || "";
  }

  function onOut(e: Event): void {
    const stars = (e.target as HTMLElement).closest<HTMLElement>(".org-stars");
    const to = (e as MouseEvent).relatedTarget as Node | null;
    if (stars && !(to && stars.contains(to))) delete stars.dataset.hover;
  }

  list.addEventListener("click", onClick);
  list.addEventListener("mouseover", onOver);
  list.addEventListener("mouseout", onOut);

  const cardEl = (id: number) => list.querySelector<HTMLElement>('.org-card[data-id="' + id + '"]');

  /** Run *change*, animating near-viewport cards from old to new position (FLIP). */
  function flip(change: () => void): void {
    const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const before = new Map<HTMLElement, DOMRect>();
    if (!reduce)
      visible.forEach((id) => {
        const el = cardEl(id);
        if (el) before.set(el, el.getBoundingClientRect());
      });
    change();
    before.forEach((r, el) => {
      if (el.classList.contains("expanded") || typeof el.animate !== "function") return;
      const n = el.getBoundingClientRect();
      const dx = r.left - n.left;
      const dy = r.top - n.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      el.animate([{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }], {
        duration: FLIP_MS,
        easing: "cubic-bezier(0.2, 0.7, 0.3, 1)",
      });
    });
  }

  function collapseNow(): number | null {
    const el = list.querySelector<HTMLElement>(".org-card.expanded");
    if (!el) return null;
    el.classList.remove("expanded");
    return Number(el.dataset.id);
  }

  // Expanded card skipped in patchItems; catch up once collapsed.
  function patchLater(id: number | null): void {
    const it = id === null ? undefined : byId.get(id);
    if (it) self.patchItems([it]);
  }

  const self: Grid = {
    setItems(next: OrgItem[]) {
      items = next;
      byId.clear();
      for (const it of next) byId.set(it.id, it);
      cardObserver.disconnect();
      visible.clear();
      shown.clear();
      list.innerHTML = "";
      rendered = 0;
      appendChunk();
    },
    patchItems(next: OrgItem[]) {
      for (const it of next) {
        if (!byId.has(it.id)) continue;
        byId.set(it.id, it);
        const idx = items.findIndex((x) => x.id === it.id);
        if (idx >= 0) items[idx] = it;
        const prev = shown.get(it.id);
        const fp = fingerprint(it);
        if (prev === undefined || prev === fp) continue;
        const old = list.querySelector<HTMLElement>('.org-card[data-id="' + it.id + '"]');
        if (!old) continue;
        if (old.classList.contains("expanded")) continue; // hosts inline player
        if (old.querySelector(".hover-preview")) continue; // don't kill a running preview; next poll retries
        cardObserver.unobserve(old);
        old.insertAdjacentHTML("afterend", cardHtml(it, icons));
        const fresh = old.nextElementSibling as HTMLElement;
        old.remove();
        cardObserver.observe(fresh);
        shown.set(it.id, fp);
      }
    },
    expand(id: number) {
      if (!byId.has(id)) return null;
      while (!cardEl(id) && rendered < items.length) appendChunk();
      const el = cardEl(id);
      if (!el) return null;
      let prev: number | null = null;
      flip(() => {
        prev = collapseNow();
        el.classList.add("expanded");
      });
      if (prev !== id) patchLater(prev);
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      return el;
    },
    collapse() {
      let prev: number | null = null;
      flip(() => (prev = collapseNow()));
      patchLater(prev);
    },
    destroy() {
      dead = true;
      if (debounce) clearTimeout(debounce);
      cardObserver.disconnect();
      sentinelObserver.disconnect();
      list.removeEventListener("click", onClick);
      list.removeEventListener("mouseover", onOver);
      list.removeEventListener("mouseout", onOut);
      list.remove();
      sentinel.remove();
    },
  };
  return self;
}
