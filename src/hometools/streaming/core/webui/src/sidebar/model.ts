/**
 * Navigation sidebar model (pure). Shared by audio/video player and organizer.
 * Nodes = tree entries, sections = titled groups with optional header actions.
 */

export interface SidebarNode {
  /** Unique within one sidebar. */
  id: string;
  label: string;
  /** Inline SVG markup. */
  icon?: string;
  count?: number | string;
  title?: string;
  /** Expandable; children inline (`children`) or lazy via `loadChildren`. */
  hasChildren?: boolean;
  children?: SidebarNode[];
  /** false = click only toggles expand, no `onSelect` (e.g. lazy groups). */
  selectable?: boolean;
  /** Kebab button -> `onMenu`. */
  menu?: boolean;
  /** Hover play button -> `onPlay`. */
  play?: boolean;
  /** Toggle marker for multi-select filters (organizer tags). */
  checked?: boolean;
  /** Extra row class. */
  cls?: string;
  /** Opaque caller data (not rendered). */
  meta?: Record<string, unknown>;
}

export interface SidebarAction {
  id: string;
  icon: string;
  title: string;
}

export interface SidebarSection {
  id: string;
  /** "" = no header (not collapsible). */
  label: string;
  nodes: SidebarNode[];
  actions?: SidebarAction[];
  /** Shown when `nodes` is empty. */
  emptyText?: string;
}

/** Persisted per scope in localStorage. */
export interface SidebarPersist {
  /** Docked sidebar open (wide screens). */
  open: boolean;
  /** Expanded node ids. */
  expanded: string[];
  /** Collapsed section ids. */
  collapsed: string[];
}

export const MAX_PERSISTED_EXPANDED = 200;

export function storageKey(scope: string): string {
  return "ht-sidebar-" + scope;
}

export function defaultPersist(open = true): SidebarPersist {
  return { open, expanded: [], collapsed: [] };
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** Tolerant parse; garbage -> defaults. */
export function parsePersist(raw: string | null, defaultOpen = true): SidebarPersist {
  if (!raw) return defaultPersist(defaultOpen);
  try {
    const o = JSON.parse(raw) as Partial<SidebarPersist> | null;
    if (!o || typeof o !== "object") return defaultPersist(defaultOpen);
    return {
      open: typeof o.open === "boolean" ? o.open : defaultOpen,
      expanded: strings(o.expanded).slice(-MAX_PERSISTED_EXPANDED),
      collapsed: strings(o.collapsed),
    };
  } catch {
    return defaultPersist(defaultOpen);
  }
}

export function serializePersist(p: SidebarPersist): string {
  return JSON.stringify({
    open: p.open,
    expanded: p.expanded.slice(-MAX_PERSISTED_EXPANDED),
    collapsed: p.collapsed,
  });
}

/** "a/b/c" -> ["a", "a/b"] (strict ancestors). */
export function pathAncestors(path: string, sep = "/"): string[] {
  if (!path) return [];
  const parts = path.split(sep);
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join(sep));
  return out;
}

export interface PathEntry {
  path: string;
  label?: string;
  count?: number;
}

/**
 * Nested nodes from a flat path list. Missing intermediate folders are created
 * (no count). Node id = `idPrefix + path`. Siblings sorted by label.
 */
export function buildPathTree(entries: PathEntry[], idPrefix: string, icon?: string): SidebarNode[] {
  const byPath = new Map<string, SidebarNode>();
  const roots: SidebarNode[] = [];
  const ensure = (path: string): SidebarNode => {
    let node = byPath.get(path);
    if (node) return node;
    const slash = path.lastIndexOf("/");
    node = { id: idPrefix + path, label: path.substring(slash + 1), icon };
    byPath.set(path, node);
    if (slash < 0) roots.push(node);
    else {
      const parent = ensure(path.substring(0, slash));
      parent.children = parent.children || [];
      parent.children.push(node);
      parent.hasChildren = true;
    }
    return node;
  };
  for (const e of entries) {
    if (!e.path) continue;
    const node = ensure(e.path);
    if (e.label) node.label = e.label;
    if (e.count !== undefined) node.count = e.count;
  }
  const sortRec = (list: SidebarNode[]): void => {
    list.sort((a, b) => a.label.localeCompare(b.label));
    list.forEach((n) => n.children && sortRec(n.children));
  };
  sortRec(roots);
  return roots;
}

/** Depth-first search over inline children. */
export function findNode(sections: SidebarSection[], id: string): SidebarNode | null {
  const walk = (list: SidebarNode[]): SidebarNode | null => {
    for (const n of list) {
      if (n.id === id) return n;
      if (n.children) {
        const hit = walk(n.children);
        if (hit) return hit;
      }
    }
    return null;
  };
  for (const s of sections) {
    const hit = walk(s.nodes);
    if (hit) return hit;
  }
  return null;
}
