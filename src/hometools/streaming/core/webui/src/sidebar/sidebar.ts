/**
 * Navigation sidebar controller (generic). Renders sections into `host`,
 * handles expand/collapse (lazy children), selection, persistence and
 * responsive layout: wide = docked + collapsible, narrow = off-canvas drawer.
 * Layout state lives as classes on `shell`: `sb-wide` / `sb-narrow`,
 * `sb-collapsed` (wide, closed), `sb-drawer-open` (narrow, open).
 */
import { renderSidebar, isExpandable, nodeChildren, type LazyState, type SidebarIcons } from "./html";
import { findNode, parsePersist, serializePersist, storageKey, type SidebarNode, type SidebarPersist, type SidebarSection } from "./model";

export interface SidebarOptions {
  host: HTMLElement;
  /** Element receiving layout classes (contains host + content). */
  shell: HTMLElement;
  /** Persistence key suffix (`ht-sidebar-<scope>`). */
  scope: string;
  icons: SidebarIcons;
  onSelect?(node: SidebarNode): void;
  onAction?(sectionId: string, actionId: string, btn: HTMLElement): void;
  onMenu?(node: SidebarNode, btn: HTMLElement): void;
  onPlay?(node: SidebarNode): void;
  /** Lazy children for nodes with `hasChildren` and no inline `children`. */
  loadChildren?(node: SidebarNode): SidebarNode[] | Promise<SidebarNode[]>;
  /** Header button toggling dock (wide) / drawer (narrow). */
  toggleBtn?: HTMLElement | null;
  /** Min viewport width (px) for docked mode. Default 900. */
  breakpoint?: number;
  defaultOpen?: boolean;
  /** Fired when docked visibility (wide && open) changes. */
  onLayoutChange?(docked: boolean): void;
  /** Close drawer after select (narrow). Default true. */
  closeDrawerOnSelect?: boolean;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  matchMedia?: (query: string) => MediaQueryList;
}

export interface SidebarController {
  setSections(sections: SidebarSection[]): void;
  setActive(id: string | null, reveal?: string[]): void;
  /** Expand ids (e.g. ancestors of active folder). */
  expand(ids: string[]): void;
  /** Drop lazy cache for `id` (all if omitted) and reload expanded ones. */
  refreshChildren(id?: string): void;
  toggle(): void;
  open(): void;
  close(): void;
  /** Wide viewport and sidebar open. */
  isDocked(): boolean;
  isWide(): boolean;
  destroy(): void;
}

function defaultStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function createSidebar(opts: SidebarOptions): SidebarController {
  const { host, shell } = opts;
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const key = storageKey(opts.scope);
  const defaultOpen = opts.defaultOpen !== false;
  let persist: SidebarPersist;
  try {
    persist = parsePersist(storage ? storage.getItem(key) : null, defaultOpen);
  } catch {
    persist = parsePersist(null, defaultOpen);
  }
  const expanded = new Set(persist.expanded);
  const collapsed = new Set(persist.collapsed);
  const lazy = new Map<string, LazyState>();
  /** Bumped on invalidation; stale async results are dropped. */
  const lazyGen = new Map<string, number>();
  let sections: SidebarSection[] = [];
  let activeId: string | null = null;
  let drawerOpen = false;
  let lastDocked: boolean | null = null;
  let destroyed = false;

  const mm = opts.matchMedia || (typeof window !== "undefined" && window.matchMedia ? window.matchMedia.bind(window) : null);
  const mql = mm ? mm("(min-width: " + (opts.breakpoint || 900) + "px)") : null;
  const isWide = (): boolean => (mql ? mql.matches : true);

  const backdrop = document.createElement("div");
  backdrop.className = "sb-backdrop";
  shell.appendChild(backdrop);

  function save(): void {
    if (!storage) return;
    persist = { open: persist.open, expanded: Array.from(expanded), collapsed: Array.from(collapsed) };
    try {
      storage.setItem(key, serializePersist(persist));
    } catch {
      /* quota / private mode */
    }
  }

  function findAny(id: string): SidebarNode | null {
    const hit = findNode(sections, id);
    if (hit) return hit;
    for (const v of lazy.values()) {
      if (!Array.isArray(v)) continue;
      const sub = findNode([{ id: "", label: "", nodes: v }], id);
      if (sub) return sub;
    }
    return null;
  }

  function load(node: SidebarNode): void {
    if (node.children || !opts.loadChildren || lazy.has(node.id)) return;
    const gen = (lazyGen.get(node.id) || 0) + 1;
    lazyGen.set(node.id, gen);
    let res: SidebarNode[] | Promise<SidebarNode[]>;
    try {
      res = opts.loadChildren(node);
    } catch {
      lazy.set(node.id, "error");
      return;
    }
    if (Array.isArray(res)) {
      lazy.set(node.id, res);
      return;
    }
    lazy.set(node.id, "loading");
    Promise.resolve(res).then(
      (kids) => {
        if (destroyed || lazyGen.get(node.id) !== gen) return;
        lazy.set(node.id, Array.isArray(kids) ? kids : []);
        render();
      },
      () => {
        if (destroyed || lazyGen.get(node.id) !== gen) return;
        lazy.set(node.id, "error");
        render();
      },
    );
  }

  /** Load lazy children for every expanded, visible node (top-down). */
  function loadVisible(): void {
    const walk = (list: SidebarNode[]): void => {
      for (const n of list) {
        if (!isExpandable(n) || !expanded.has(n.id)) continue;
        load(n);
        const kids = nodeChildren(n, lazy);
        if (Array.isArray(kids)) walk(kids);
      }
    };
    for (const s of sections) if (!collapsed.has(s.id)) walk(s.nodes);
  }

  function render(): void {
    if (destroyed) return;
    loadVisible();
    const focusedId = (document.activeElement && host.contains(document.activeElement) && (document.activeElement.closest("[data-sb-id]") as HTMLElement | null)?.dataset.sbId) || null;
    const scroll = host.scrollTop;
    host.innerHTML = renderSidebar(sections, { expanded, collapsed, activeId, lazy }, opts.icons);
    host.scrollTop = scroll;
    if (focusedId) focusRow(focusedId);
    syncRoving();
  }

  function rows(): HTMLElement[] {
    return Array.from(host.querySelectorAll<HTMLElement>(".sb-row"));
  }

  function rowOf(id: string): HTMLElement | null {
    for (const li of Array.from(host.querySelectorAll<HTMLElement>("[data-sb-id]"))) {
      if (li.dataset.sbId === id) return li.querySelector<HTMLElement>(":scope > .sb-row");
    }
    return null;
  }

  function focusRow(id: string): void {
    const r = rowOf(id);
    if (r) r.focus();
  }

  /** Roving tabindex: one tabbable row (active or first). */
  function syncRoving(): void {
    const all = rows();
    if (!all.length) return;
    const target = (activeId && rowOf(activeId)) || all[0];
    all.forEach((r) => (r.tabIndex = r === target ? 0 : -1));
  }

  function setExpanded(node: SidebarNode, on: boolean): void {
    if (on) expanded.add(node.id);
    else expanded.delete(node.id);
    save();
    render();
  }

  function applyLayout(): void {
    const wide = isWide();
    if (wide) drawerOpen = false;
    shell.classList.toggle("sb-wide", wide);
    shell.classList.toggle("sb-narrow", !wide);
    shell.classList.toggle("sb-collapsed", wide && !persist.open);
    shell.classList.toggle("sb-drawer-open", !wide && drawerOpen);
    const visible = wide ? persist.open : drawerOpen;
    if (opts.toggleBtn) {
      opts.toggleBtn.setAttribute("aria-expanded", String(visible));
      opts.toggleBtn.classList.toggle("active", visible);
    }
    host.setAttribute("aria-hidden", String(!visible));
    if (!visible && host.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    const docked = wide && persist.open;
    if (docked !== lastDocked) {
      const first = lastDocked === null;
      lastDocked = docked;
      if (!first && opts.onLayoutChange) opts.onLayoutChange(docked);
    }
  }

  function open(): void {
    if (isWide()) {
      persist.open = true;
      save();
    } else drawerOpen = true;
    applyLayout();
  }

  function close(): void {
    if (isWide()) {
      persist.open = false;
      save();
    } else drawerOpen = false;
    applyLayout();
  }

  function toggle(): void {
    const visible = isWide() ? persist.open : drawerOpen;
    if (visible) close();
    else open();
  }

  function nodeFromEvent(t: HTMLElement): SidebarNode | null {
    const li = t.closest<HTMLElement>("[data-sb-id]");
    return li && li.dataset.sbId !== undefined ? findAny(li.dataset.sbId) : null;
  }

  function select(node: SidebarNode): void {
    if (node.selectable === false) {
      if (isExpandable(node)) setExpanded(node, !expanded.has(node.id));
      return;
    }
    if (isExpandable(node) && !expanded.has(node.id)) setExpanded(node, true);
    if (opts.onSelect) opts.onSelect(node);
    if (!isWide() && opts.closeDrawerOnSelect !== false && node.checked === undefined) {
      drawerOpen = false;
      applyLayout();
    }
  }

  function onClick(e: MouseEvent): void {
    const t = e.target as HTMLElement;
    const actEl = t.closest<HTMLElement>("[data-sb-act]");
    const act = actEl ? actEl.dataset.sbAct : null;
    if (act === "section") {
      const sec = t.closest<HTMLElement>("[data-sb-sec]");
      const id = sec ? sec.dataset.sbSec || "" : "";
      if (collapsed.has(id)) collapsed.delete(id);
      else collapsed.add(id);
      save();
      render();
      return;
    }
    if (act === "action") {
      const sec = t.closest<HTMLElement>("[data-sb-sec]");
      if (opts.onAction && sec) opts.onAction(sec.dataset.sbSec || "", actEl!.dataset.sbAction || "", actEl!);
      return;
    }
    const node = nodeFromEvent(t);
    if (!node) return;
    e.stopPropagation();
    if (act === "toggle") setExpanded(node, !expanded.has(node.id));
    else if (act === "menu") {
      if (opts.onMenu) opts.onMenu(node, actEl!);
    } else if (act === "play") {
      if (opts.onPlay) opts.onPlay(node);
    } else if (t.closest(".sb-row")) select(node);
  }

  function onKey(e: KeyboardEvent): void {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".sb-row");
    if (!row || (e.target as HTMLElement) !== row) return;
    const node = nodeFromEvent(row);
    if (!node) return;
    const all = rows();
    const idx = all.indexOf(row);
    const move = (i: number): void => {
      const r = all[Math.max(0, Math.min(all.length - 1, i))];
      if (r) {
        all.forEach((x) => (x.tabIndex = -1));
        r.tabIndex = 0;
        r.focus();
      }
    };
    switch (e.key) {
      case "Enter":
      case " ":
        e.preventDefault();
        select(node);
        break;
      case "ArrowDown":
        e.preventDefault();
        move(idx + 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        move(idx - 1);
        break;
      case "Home":
        e.preventDefault();
        move(0);
        break;
      case "End":
        e.preventDefault();
        move(all.length - 1);
        break;
      case "ArrowRight":
        e.preventDefault();
        if (isExpandable(node) && !expanded.has(node.id)) setExpanded(node, true);
        else move(idx + 1);
        break;
      case "ArrowLeft": {
        e.preventDefault();
        if (isExpandable(node) && expanded.has(node.id)) {
          setExpanded(node, false);
          break;
        }
        const parentLi = row.parentElement && row.parentElement.parentElement && row.parentElement.parentElement.closest<HTMLElement>("[data-sb-id]");
        const parentRow = parentLi && parentLi.querySelector<HTMLElement>(":scope > .sb-row");
        if (parentRow) move(all.indexOf(parentRow));
        break;
      }
    }
  }

  function onDocKey(e: KeyboardEvent): void {
    if (e.key === "Escape" && drawerOpen && !isWide()) {
      drawerOpen = false;
      applyLayout();
    }
  }

  function onBackdrop(): void {
    drawerOpen = false;
    applyLayout();
  }

  function onToggleBtn(e: Event): void {
    e.preventDefault();
    toggle();
  }

  function onMq(): void {
    applyLayout();
  }

  host.addEventListener("click", onClick);
  host.addEventListener("keydown", onKey);
  backdrop.addEventListener("click", onBackdrop);
  document.addEventListener("keydown", onDocKey);
  if (opts.toggleBtn) opts.toggleBtn.addEventListener("click", onToggleBtn);
  if (mql) {
    if (mql.addEventListener) mql.addEventListener("change", onMq);
    else if ((mql as MediaQueryList).addListener) (mql as MediaQueryList).addListener(onMq);
  }
  applyLayout();

  return {
    setSections(next) {
      sections = next;
      render();
    },
    setActive(id, reveal) {
      let changed = id !== activeId;
      activeId = id;
      for (const r of reveal || []) {
        if (!expanded.has(r)) {
          expanded.add(r);
          changed = true;
        }
      }
      if (!changed) return;
      if (reveal && reveal.length) save();
      render();
      const r = activeId ? rowOf(activeId) : null;
      if (r && typeof r.scrollIntoView === "function") r.scrollIntoView({ block: "nearest" });
    },
    expand(ids) {
      let changed = false;
      for (const id of ids)
        if (!expanded.has(id)) {
          expanded.add(id);
          changed = true;
        }
      if (!changed) return;
      save();
      render();
    },
    refreshChildren(id) {
      if (id === undefined) {
        for (const k of lazy.keys()) lazyGen.set(k, (lazyGen.get(k) || 0) + 1);
        lazy.clear();
      } else {
        lazyGen.set(id, (lazyGen.get(id) || 0) + 1);
        lazy.delete(id);
      }
      render();
    },
    toggle,
    open,
    close,
    isDocked: () => isWide() && persist.open,
    isWide,
    destroy() {
      destroyed = true;
      host.removeEventListener("click", onClick);
      host.removeEventListener("keydown", onKey);
      backdrop.removeEventListener("click", onBackdrop);
      document.removeEventListener("keydown", onDocKey);
      if (opts.toggleBtn) opts.toggleBtn.removeEventListener("click", onToggleBtn);
      if (mql) {
        if (mql.removeEventListener) mql.removeEventListener("change", onMq);
        else if ((mql as MediaQueryList).removeListener) (mql as MediaQueryList).removeListener(onMq);
      }
      backdrop.remove();
      shell.classList.remove("sb-wide", "sb-narrow", "sb-collapsed", "sb-drawer-open");
      host.innerHTML = "";
    },
  };
}
