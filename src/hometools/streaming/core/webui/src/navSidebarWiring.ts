/**
 * Player nav sidebar wiring (audio + video). Builds sections from shared state
 * (playlists, favorites, folder tree) and maps clicks onto existing view
 * actions; content renders in the right pane (`#ht-content`) as before.
 * Generic component: `sidebar/sidebar.ts`.
 */

import { getState } from "./stateBridge";
import { createSidebar, type SidebarController } from "./sidebar/sidebar";
import { pathAncestors, type SidebarNode, type SidebarSection } from "./sidebar/model";
import { evaluateSmartPlaylist, type UserPlaylist } from "./smartPlaylist";
import { openPlaylistCtxMenu, promptCreatePlaylist } from "./folderView";
import { addExtraFolderPlaceholders, extraFolderAliases } from "./extraFolders";
import { itemsUnder } from "./catalogQuery";
import { playRecentCard, type RecentItem } from "./recentlyPlayed";
import { clearSearchInput } from "./searchView";
import type { FolderContents } from "./folderContents";

export interface NavSidebarIcons {
  chevron: string;
  more: string;
  play: string;
  home: string;
  playlist: string;
  smartPlaylist: string;
  star: string;
  dl: string;
  history: string;
  folder: string;
  plus: string;
  refresh: string;
  edit: string;
  trash: string;
}

export interface NavSidebarCfg {
  isVideo: boolean;
  playlistsEnabled: boolean;
  offlineEnabled: boolean;
  recentEnabled: boolean;
  recentApiPath: string;
  playlistsApiPath: string;
  defaultLang: string;
  filePlaceholder: string;
  icons: NavSidebarIcons;
}

export interface NavSidebarDeps {
  esc(s: unknown): string;
  toast(msg: string): void;
  contentsAt(path: string): FolderContents;
  showFolderView(): void;
  triggerSilentRefresh(): void;
  showUserPlaylistView(id: string): void;
  playUserPlaylist(id: string): void;
  openOfflineLibrary(): void;
  refreshCatalog(): void;
  addExtraFolder(): void;
  removeExtraFolder(): void;
  openSmartPlaylistEditor(pl: UserPlaylist | null): void;
  refreshSmartPlaylist(id: string): void;
  renameUserPlaylist(id: string): void;
  deleteUserPlaylist(id: string): void;
  /** Play folder `name` relative to `currentPath` (series resume). */
  playAllIn(name: string): void;
  showPlaylist(items: CatalogItem[], autoplay: boolean): void;
  playItem(item: CatalogItem, idx: number): void;
  player: HTMLMediaElement;
}

export const FOLDER_PREFIX = "f:";
export const PLAYLIST_PREFIX = "pl:";
const RECENT_PREFIX = "rc:";
const RECENT_ID = "recent";

interface ViewStateLike {
  currentPath: string;
  currentPlaylistId: string;
  globalSearchActive: boolean;
}

/** Node id for the current view; null = no match (search). */
export function activeNodeId(st: ViewStateLike): string | null {
  if (st.globalSearchActive) return null;
  if (st.currentPath === "__offline__") return "offline";
  const pl = st.currentPlaylistId;
  if (pl && pl !== "__folder__") return PLAYLIST_PREFIX + pl;
  return st.currentPath ? FOLDER_PREFIX + st.currentPath : "home";
}

/** Folder ancestors to expand so the active folder is visible. */
export function revealIds(st: ViewStateLike): string[] {
  if (st.globalSearchActive || !st.currentPath || st.currentPath === "__offline__") return [];
  const pl = st.currentPlaylistId;
  if (pl && pl !== "__folder__") return [];
  return pathAncestors(st.currentPath).map((p) => FOLDER_PREFIX + p);
}

/**
 * Child folder nodes of `path`. Merged language variants -> default-language
 * variant (same pick as a card click). `hasChildren` from one pass over items.
 */
export function folderNodes(
  path: string,
  contents: FolderContents,
  allItems: CatalogItem[],
  defaultLang: string,
  icons: Pick<NavSidebarIcons, "folder">,
): SidebarNode[] {
  const hasSub: Record<string, boolean> = {};
  const off = path ? path.length + 1 : 0;
  for (const it of itemsUnder(path, allItems)) {
    const rest = it.relative_path.substring(off);
    const s1 = rest.indexOf("/");
    if (s1 < 0) continue;
    if (rest.indexOf("/", s1 + 1) >= 0) hasSub[rest.substring(0, s1)] = true;
  }
  return contents.folders.map((f) => {
    let name = f.name;
    if (f.variants && f.variants.length > 1) {
      const def = f.variants.find((v) => (v.lang || defaultLang) === defaultLang);
      if (def) name = def.name;
    }
    const full = path ? path + "/" + name : name;
    return {
      id: FOLDER_PREFIX + full,
      label: f.displayName || name,
      title: full,
      icon: icons.folder,
      count: f.count || undefined,
      hasChildren: !!hasSub[name],
      play: f.count > 0,
    };
  });
}

function playlistCount(pl: UserPlaylist, all: CatalogItem[], pls: UserPlaylist[], favs: Record<string, unknown>): number {
  if (pl.smart && pl.smart.rules) {
    try {
      return evaluateSmartPlaylist(pl, all, pls, favs as never).length;
    } catch {
      return 0;
    }
  }
  return ((pl as { items?: string[] }).items || []).length;
}

export function createNavSidebarWiring(cfg: NavSidebarCfg, deps: () => NavSidebarDeps, dom: { host: HTMLElement; shell: HTMLElement; toggleBtn: HTMLElement | null }, onLayoutChange?: (docked: boolean) => void) {
  const ic = cfg.icons;
  let lastItems: CatalogItem[] | null = null;
  let pending = false;

  function navigate(fn: () => void): void {
    const st = getState();
    if (st && st.globalSearchActive) clearSearchInput();
    fn();
  }

  function goFolder(path: string): void {
    navigate(() => {
      const st = getState();
      if (!st) return;
      st.currentPath = path;
      const d = deps();
      if (path) d.triggerSilentRefresh();
      d.showFolderView();
    });
  }

  function onSelect(node: SidebarNode): void {
    const d = deps();
    const id = node.id;
    if (id === "home") goFolder("");
    else if (id === "offline") navigate(() => d.openOfflineLibrary());
    else if (id.startsWith(PLAYLIST_PREFIX)) navigate(() => d.showUserPlaylistView(id.substring(PLAYLIST_PREFIX.length)));
    else if (id.startsWith(FOLDER_PREFIX)) goFolder(id.substring(FOLDER_PREFIX.length));
    else if (id.startsWith(RECENT_PREFIX)) {
      const pos = Number(node.meta && node.meta.pos) || 0;
      navigate(() =>
        playRecentCard(id.substring(RECENT_PREFIX.length), pos, {
          apiPath: cfg.recentApiPath,
          esc: d.esc,
          placeholder: cfg.filePlaceholder,
          player: d.player,
          showPlaylist: d.showPlaylist,
          playItem: d.playItem,
        }),
      );
    }
  }

  function onPlay(node: SidebarNode): void {
    const d = deps();
    const st = getState();
    if (!st) return;
    if (node.id.startsWith(PLAYLIST_PREFIX)) d.playUserPlaylist(node.id.substring(PLAYLIST_PREFIX.length));
    else if (node.id.startsWith(FOLDER_PREFIX)) {
      const full = node.id.substring(FOLDER_PREFIX.length);
      const slash = full.lastIndexOf("/");
      navigate(() => {
        st.currentPath = slash >= 0 ? full.substring(0, slash) : "";
        d.playAllIn(slash >= 0 ? full.substring(slash + 1) : full);
      });
    }
  }

  function onMenu(node: SidebarNode, btn: HTMLElement): void {
    if (!node.id.startsWith(PLAYLIST_PREFIX)) return;
    const d = deps();
    openPlaylistCtxMenu(btn, node.id.substring(PLAYLIST_PREFIX.length), {
      esc: d.esc,
      refreshSmartPlaylist: d.refreshSmartPlaylist,
      openSmartPlaylistEditor: d.openSmartPlaylistEditor,
      renameUserPlaylist: d.renameUserPlaylist,
      deleteUserPlaylist: d.deleteUserPlaylist,
      icons: { edit: ic.edit, trash: ic.trash },
    });
  }

  function onAction(_sec: string, action: string): void {
    const d = deps();
    if (action === "new-playlist") promptCreatePlaylist(cfg.playlistsApiPath, d.toast, () => d.showFolderView());
    else if (action === "new-smart") d.openSmartPlaylistEditor(null);
    else if (action === "refresh") d.refreshCatalog();
    else if (action === "add-folder") d.addExtraFolder();
    else if (action === "remove-folder") d.removeExtraFolder();
  }

  function loadChildren(node: SidebarNode): SidebarNode[] | Promise<SidebarNode[]> {
    const st = getState();
    if (node.id === RECENT_ID) return loadRecent();
    if (!st || !node.id.startsWith(FOLDER_PREFIX)) return [];
    const path = node.id.substring(FOLDER_PREFIX.length);
    return folderNodes(path, deps().contentsAt(path), st.allItems, cfg.defaultLang, ic);
  }

  function loadRecent(): Promise<SidebarNode[]> {
    return fetch(cfg.recentApiPath + "?limit=10")
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d: { items?: RecentItem[] }) =>
        (d.items || [])
          .filter((it) => !!it.relative_path)
          .map((it) => ({
            id: RECENT_PREFIX + it.relative_path,
            label: String(it.title || it.relative_path),
            title: String(it.relative_path),
            meta: { pos: Number(it.position_seconds) || 0 },
          })),
      );
  }

  function rootFolderNodes(): SidebarNode[] {
    const st = getState();
    if (!st) return [];
    const c = deps().contentsAt("");
    const aliases = cfg.isVideo ? extraFolderAliases() : [];
    if (aliases.length) addExtraFolderPlaceholders(c.folders, aliases);
    return folderNodes("", c, st.allItems, cfg.defaultLang, ic);
  }

  function buildSections(): SidebarSection[] {
    const st = getState();
    if (!st) return [];
    const lib: SidebarNode[] = [{ id: "home", label: "Startseite", icon: ic.home }];
    if (cfg.playlistsEnabled && !cfg.isVideo) lib.push({ id: PLAYLIST_PREFIX + "__alltitles__", label: "Titel", icon: ic.playlist, count: st.allItems.length || undefined });
    if (cfg.playlistsEnabled) {
      const favs = st.savedFavorites || {};
      const favCount = st.allItems.filter((t) => !!favs[t.relative_path]).length;
      lib.push({ id: PLAYLIST_PREFIX + "__favorites__", label: "Favoriten", icon: ic.star, count: favCount || undefined, play: favCount > 0 });
    }
    if (cfg.offlineEnabled) lib.push({ id: "offline", label: "Downloads", icon: ic.dl });
    if (cfg.recentEnabled) lib.push({ id: RECENT_ID, label: "Zuletzt gespielt", icon: ic.history, hasChildren: true, selectable: false });
    const sections: SidebarSection[] = [{ id: "library", label: "Mediathek", nodes: lib }];

    if (cfg.playlistsEnabled) {
      const pls = (st.userPlaylists || []) as UserPlaylist[];
      sections.push({
        id: "playlists",
        label: "Playlists",
        emptyText: "Noch keine Playlists",
        actions: cfg.isVideo
          ? []
          : [
              { id: "new-playlist", icon: ic.plus, title: "Neue Playlist" },
              { id: "new-smart", icon: ic.smartPlaylist, title: "Intelligente Playlist" },
            ],
        nodes: pls.map((pl) => ({
          id: PLAYLIST_PREFIX + pl.id,
          label: (pl as { name?: string }).name || pl.id,
          icon: pl.smart && pl.smart.rules ? ic.smartPlaylist : ic.playlist,
          count: playlistCount(pl, st.allItems, pls, st.savedFavorites || {}) || undefined,
          menu: true,
          play: true,
        })),
      });
    }

    const folderActions = [{ id: "refresh", icon: ic.refresh, title: "Neu laden" }];
    if (cfg.isVideo) {
      folderActions.unshift({ id: "remove-folder", icon: ic.trash, title: "Hinzugefügten Ordner entfernen" });
      folderActions.unshift({ id: "add-folder", icon: ic.plus, title: "Ordner hinzufügen" });
    }
    sections.push({ id: "folders", label: "Ordner", nodes: rootFolderNodes(), actions: folderActions, emptyText: st.allItems.length ? "Keine Ordner" : "Lade Katalog …" });
    return sections;
  }

  const sb: SidebarController = createSidebar({
    host: dom.host,
    shell: dom.shell,
    toggleBtn: dom.toggleBtn,
    scope: cfg.isVideo ? "video" : "audio",
    icons: { chevron: ic.chevron, more: ic.more, play: ic.play },
    onSelect,
    onPlay,
    onMenu,
    onAction,
    loadChildren,
    onLayoutChange,
  });

  function syncActive(): void {
    const st = getState();
    if (!st) return;
    sb.setActive(activeNodeId(st), revealIds(st));
  }

  function refreshNow(): void {
    pending = false;
    const st = getState();
    if (!st) return;
    /* new catalog array -> folder children stale */
    if (lastItems !== st.allItems) {
      lastItems = st.allItems;
      sb.refreshChildren();
    }
    sb.setSections(buildSections());
    syncActive();
  }

  return {
    /** Coalesced rebuild (catalog/playlist changes). */
    refresh(): void {
      if (pending) return;
      pending = true;
      setTimeout(refreshNow, 0);
    },
    refreshNow,
    /** Cheap: highlight + reveal current view. */
    syncActive,
    isDocked: () => sb.isDocked(),
    controller: sb,
    destroy: () => sb.destroy(),
  };
}

export type NavSidebarWiring = ReturnType<typeof createNavSidebarWiring>;
