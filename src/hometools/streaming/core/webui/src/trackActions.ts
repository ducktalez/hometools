/**
 * Track action registry: single source for row buttons, kebab menu and click
 * handling. New per-track action = one entry here, nothing else.
 *
 * - `display`: standard action. Kebab always; row button if `inRow`.
 * - `edit`: changes files. Only with active edit mode; own kebab section.
 */

import type { DisplayFlags } from "./displaySettings";
import type { CtxItem } from "./ctxMenu";
import type { DownloadState } from "./downloadButtons";

type Esc = (s: unknown) => string;

export interface EditFlags {
  active: boolean;
  metadata: boolean;
  ratings: boolean;
  bpm: boolean;
  move: boolean;
  remove: boolean;
}

/** Everything that decides which actions exist right now. */
export interface ActionEnv {
  isVideo: boolean;
  metadataEdit: boolean;
  playlists: boolean;
  manualPlaylist: boolean;
  display: DisplayFlags;
  edit: EditFlags;
}

export interface ActionIcons {
  dl: string;
  pin: string;
  queue: string;
  playlist: string;
  folder: string;
  edit: string;
  move: string;
  trash: string;
  bpm: string;
}

export interface ActionHooks {
  itemNoun: string;
  downloadState(url: string): DownloadState;
  downloadTrack(url: string, title: string | undefined, btn: HTMLElement | null, meta: Record<string, string>): void;
  cancelDownload(url: string, btn: HTMLElement | null): void;
  deleteTrackDownload(url: string, btn: HTMLElement | null): void;
  isFavorite(relativePath: string): boolean;
  toggleFavorite(item: CatalogItem): void;
  queueIndexOf(relativePath: string): number;
  addToQueue(item: CatalogItem): void;
  removeFromQueue(index: number): void;
  openPlaylistModalFor(relativePath: string): void;
  removeFromPlaylist(relativePath: string): void;
  revealInExplorer(relativePath: string): void;
  openEditModal(item: CatalogItem): void;
  openMoveMenu(item: CatalogItem, index: number, btn: HTMLElement): void;
  openBpmMenu(item: CatalogItem, index: number, btn: HTMLElement): void;
  deleteTrackFromList(index: number): void;
  showToast(msg: string): void;
}

export interface ActionRun {
  item: CatalogItem;
  /** Index in `filteredItems`; -1 = track not in current list (player bar). */
  index: number;
  btn: HTMLElement;
  h: ActionHooks;
}

export interface TrackAction {
  id: string;
  group: "display" | "edit";
  icon: keyof ActionIcons;
  /** Row button tooltip. */
  title: string;
  /** Kebab label; may depend on state. Defaults to `title`. */
  label?(item: CatalogItem, h: ActionHooks): string;
  /** Extra row button class (state updaters query by it). */
  cls: string;
  available(env: ActionEnv): boolean;
  inRow(env: ActionEnv): boolean;
  attrs?(t: CatalogItem, esc: Esc): string;
  danger?: boolean;
  /** Needs a real list index; hidden for tracks outside the list. */
  needsIndex?: boolean;
  run(r: ActionRun): void;
}

const pathAttr = (t: CatalogItem, esc: Esc): string => ' data-relative-path="' + esc(t.relative_path || "") + '"';
const always = (): boolean => true;
const never = (): boolean => false;

/** Order = order in row (left to right) and kebab (top to bottom). */
export const TRACK_ACTIONS: TrackAction[] = [
  {
    id: "download",
    group: "display",
    icon: "dl",
    title: "Download",
    cls: "track-dl-btn",
    label: (t, h) =>
      ({ none: "Herunterladen", active: "Download abbrechen", ready: "Download entfernen" })[
        h.downloadState(t.stream_url || "")
      ],
    available: always,
    inRow: (e) => e.display.downloads,
    attrs: (t, esc) => ' data-stream-url="' + esc(t.stream_url || "") + '"',
    run: ({ item, btn, h }) => {
      const url = item.stream_url || "";
      const rowBtn = btn.classList.contains("track-dl-btn") ? btn : null;
      const state = h.downloadState(url);
      if (state === "ready") h.deleteTrackDownload(url, rowBtn);
      else if (state === "active") h.cancelDownload(url, rowBtn);
      else
        h.downloadTrack(url, item.title, rowBtn, {
          artist: item.artist || "",
          relativePath: item.relative_path || "",
          thumbnailUrl: item.thumbnail_url || "",
          mediaType: item.media_type || h.itemNoun,
        });
    },
  },
  {
    id: "favorite",
    group: "display",
    icon: "pin",
    title: "Favorit",
    cls: "track-pin-btn",
    label: (t, h) => (h.isFavorite(t.relative_path) ? "Aus Favoriten entfernen" : "Zu Favoriten"),
    available: always,
    inRow: (e) => e.display.favorites,
    attrs: pathAttr,
    run: ({ item, h }) => h.toggleFavorite(item),
  },
  {
    id: "queue",
    group: "display",
    icon: "queue",
    title: "Zur Warteschlange hinzuf\u00fcgen",
    cls: "track-queue-btn",
    label: (t, h) =>
      h.queueIndexOf(t.relative_path) >= 0 ? "Aus Warteschlange entfernen" : "Zur Warteschlange hinzuf\u00fcgen",
    available: always,
    inRow: (e) => e.display.queue,
    attrs: pathAttr,
    run: ({ item, h }) => {
      const qi = h.queueIndexOf(item.relative_path);
      if (qi < 0) {
        h.addToQueue(item);
        return;
      }
      h.removeFromQueue(qi);
      h.showToast("Aus Warteschlange entfernt");
    },
  },
  {
    id: "playlist",
    group: "display",
    icon: "playlist",
    title: "Zur Playlist hinzuf\u00fcgen",
    cls: "track-playlist-btn",
    available: (e) => e.playlists,
    inRow: (e) => e.display.playlists,
    attrs: pathAttr,
    run: ({ item, h }) => h.openPlaylistModalFor(item.relative_path),
  },
  {
    id: "reveal",
    group: "display",
    icon: "folder",
    title: "Im Explorer anzeigen",
    cls: "track-reveal-btn",
    available: always,
    inRow: (e) => e.display.reveal,
    run: ({ item, h }) => h.revealInExplorer(item.relative_path),
  },
  {
    id: "remove-from-playlist",
    group: "display",
    icon: "trash",
    title: "Aus Playlist entfernen",
    cls: "",
    danger: true,
    needsIndex: true,
    available: (e) => e.manualPlaylist,
    inRow: never,
    run: ({ item, h }) => h.removeFromPlaylist(item.relative_path),
  },
  {
    id: "edit",
    group: "edit",
    icon: "edit",
    title: "Metadaten bearbeiten",
    cls: "track-edit-btn",
    available: (e) => e.metadataEdit,
    inRow: (e) => e.edit.metadata,
    run: ({ item, h }) => h.openEditModal(item),
  },
  {
    id: "bpm",
    group: "edit",
    icon: "bpm",
    title: "BPM anpassen",
    cls: "",
    available: (e) => e.metadataEdit && !e.isVideo,
    inRow: never, // row has the clickable BPM pill
    run: ({ item, index, btn, h }) => h.openBpmMenu(item, index, btn),
  },
  {
    id: "move",
    group: "edit",
    icon: "move",
    title: "Verschieben nach\u2026",
    cls: "track-move-btn",
    needsIndex: true,
    available: (e) => !e.isVideo, // move endpoint is audio-only
    inRow: (e) => e.edit.move,
    run: ({ item, index, btn, h }) => h.openMoveMenu(item, index, btn),
  },
  {
    id: "delete",
    group: "edit",
    icon: "trash",
    title: "Datei in den Papierkorb verschieben",
    cls: "track-trash-btn",
    danger: true,
    needsIndex: true,
    available: always,
    inRow: (e) => e.edit.remove,
    run: ({ index, h }) => h.deleteTrackFromList(index),
  },
];

const BY_ID: Record<string, TrackAction> = {};
TRACK_ACTIONS.forEach((a) => (BY_ID[a.id] = a));

export function actionById(id: string | undefined): TrackAction | undefined {
  return id ? BY_ID[id] : undefined;
}

function usable(a: TrackAction, env: ActionEnv): boolean {
  return (a.group === "display" || env.edit.active) && a.available(env);
}

/** Actions shown as direct buttons for one group. */
export function rowActions(group: TrackAction["group"], env: ActionEnv): TrackAction[] {
  if (group === "display" && !env.display.active) return [];
  return TRACK_ACTIONS.filter((a) => a.group === group && usable(a, env) && a.inRow(env));
}

export function actionButtonHtml(a: TrackAction, t: CatalogItem, ic: ActionIcons, esc: Esc): string {
  return (
    '<button type="button" class="track-act-btn ' + a.cls + '" data-act="' + a.id + '"' +
    (a.attrs ? a.attrs(t, esc) : "") + ' title="' + a.title + '">' + ic[a.icon] + "</button>"
  );
}

/** Kebab entries: every available action, edit ones under their own heading. */
export function trackMenuItems(
  item: CatalogItem,
  index: number,
  btn: HTMLElement,
  env: ActionEnv,
  ic: ActionIcons,
  h: ActionHooks
): CtxItem[] {
  let lastGroup = "display";
  return TRACK_ACTIONS.filter((a) => usable(a, env) && (!a.needsIndex || index >= 0)).map((a) => {
    const heading = a.group !== lastGroup ? "Bearbeiten" : undefined;
    lastGroup = a.group;
    return {
      icon: ic[a.icon],
      label: a.label ? a.label(item, h) : a.title,
      danger: a.danger,
      heading,
      onClick: () => a.run({ item, index, btn, h }),
    };
  });
}
