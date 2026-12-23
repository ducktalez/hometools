/** Test helpers: fake window.htState + item factory (node env, no DOM). */
import type { HtState } from "../src/stateBridge";
import type { ActionEnv } from "../src/trackActions";

export type Item = CatalogItem;

export function item(rp: string, extra: Partial<Item> = {}): Item {
  return { relative_path: rp, title: rp, artist: "", ...extra } as Item;
}

/** Install a plain-object htState on a fresh global window; returns it. */
export function installState(over: Partial<HtState> = {}): HtState {
  const s: HtState = {
    allItems: [],
    filteredItems: [],
    playlistItems: [],
    currentIndex: -1,
    currentPath: "",
    inPlaylist: false,
    shuffleMode: false,
    repeatMode: false,
    shuffleQueue: [],
    shufflePos: -1,
    userQueue: [],
    userPlaylists: [],
    playlistRevision: 0,
    currentPlaylistId: "",
    playlistAddPath: "",
    globalSearchActive: false,
    savedFavorites: {},
    justRatedPath: null,
    ...over,
  };
  (globalThis as unknown as { window: { htState: HtState } }).window = { htState: s };
  return s;
}

/** Remove the bridge (simulates bundle loaded before legacy script). */
export function removeState(): void {
  (globalThis as unknown as { window: object }).window = {};
}

/** Action environment: audio, all standard buttons, edit mode off. */
export function env(over: Partial<ActionEnv> = {}): ActionEnv {
  return {
    isVideo: false,
    metadataEdit: true,
    playlists: true,
    manualPlaylist: false,
    display: { active: true, downloads: true, favorites: true, queue: true, playlists: true, reveal: false },
    edit: { active: false, metadata: true, ratings: true, bpm: true, move: true, remove: true },
    ...over,
  };
}

/** Same with edit mode on. */
export function editEnv(over: Partial<ActionEnv> = {}): ActionEnv {
  const e = env(over);
  return { ...e, edit: { ...e.edit, active: true } };
}
