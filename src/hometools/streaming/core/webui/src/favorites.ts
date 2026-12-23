/**
 * Favorites (server-side "shortcuts"): load, pin-button sync, toggle.
 * (loadFavorites,
 * updateFavoriteButtons, toggleFavorite). The `_savedFavorites` object is
 * `htState.savedFavorites` (getter/setter pair).
 */

import { getState } from "./stateBridge";
import { favoriteBtnView } from "./playerControls";

export interface FavoritesHooks {
  /** API_PATH minus last segment, e.g. "/api/audio". */
  apiBase: string;
  toast(msg: string): void;
  applyFilter(): void;
  filterFavActive(): boolean;
  /** Saved set changed (nav sidebar). */
  onChanged(): void;
}

export function updateFavoriteButtons(): void {
  const s = getState();
  if (!s) return;
  document.querySelectorAll<HTMLElement>(".track-pin-btn").forEach((btn) => {
    const v = favoriteBtnView(!!s.savedFavorites[btn.dataset.relativePath || ""]);
    btn.classList.toggle("pinned", v.pinned);
    btn.title = v.title;
  });
}

export function loadFavorites(h: FavoritesHooks): Promise<void> {
  const s = getState();
  if (!s) return Promise.resolve();
  return fetch(h.apiBase + "/shortcuts")
    .then((r) => (r.ok ? r.json() : null))
    .then((data: { items?: Array<{ id: string }> } | null) => {
      const fresh: Record<string, boolean> = {};
      if (data && Array.isArray(data.items)) data.items.forEach((x) => (fresh[x.id] = true));
      s.savedFavorites = fresh;
      updateFavoriteButtons();
      if (h.filterFavActive() && s.inPlaylist) h.applyFilter();
    })
    .catch(() => {});
}

export function toggleFavorite(
  item: { relative_path?: string; title?: string } | null,
  h: FavoritesHooks
): void {
  const s = getState();
  if (!s || !item || !item.relative_path) return;
  const rp = item.relative_path;
  if (s.savedFavorites[rp]) {
    fetch(h.apiBase + "/shortcuts?id=" + encodeURIComponent(rp), { method: "DELETE" })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        delete s.savedFavorites[rp];
        updateFavoriteButtons();
        h.onChanged();
        if (h.filterFavActive() && s.inPlaylist) h.applyFilter();
        h.toast("Favorit entfernt");
      })
      .catch(() => h.toast("Favorit konnte nicht entfernt werden"));
    return;
  }
  fetch(h.apiBase + "/shortcuts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: rp,
      title: item.title || rp,
      icon: "/thumb?path=" + encodeURIComponent(rp),
    }),
  })
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      s.savedFavorites[rp] = true;
      updateFavoriteButtons();
      h.onChanged();
      h.toast("Als Favorit gespeichert");
      const nav = navigator as Navigator & { maxTouchPoints?: number };
      if (nav.share && ("ontouchstart" in window || (nav.maxTouchPoints || 0) > 0)) {
        const deepUrl = window.location.origin + "/?id=" + encodeURIComponent(rp);
        setTimeout(() => {
          nav.share({ title: item.title || "Favorit", text: item.title || "", url: deepUrl }).catch(() => {});
        }, 600);
      }
    })
    .catch(() => h.toast("Favorit konnte nicht gespeichert werden"));
}


