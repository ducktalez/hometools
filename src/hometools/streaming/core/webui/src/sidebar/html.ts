/**
 * Navigation sidebar markup (pure). ARIA tree; SVG icons only.
 * Controller (`sidebar.ts`) re-renders on state change and delegates clicks
 * via `data-sb-*` attributes.
 */
import { escHtml } from "../format";
import type { SidebarNode, SidebarSection } from "./model";

export interface SidebarIcons {
  chevron: string;
  more: string;
  play: string;
}

export type LazyState = SidebarNode[] | "loading" | "error";

export interface SidebarRenderState {
  expanded: ReadonlySet<string>;
  collapsed: ReadonlySet<string>;
  activeId: string | null;
  lazy: ReadonlyMap<string, LazyState>;
}

/** Children if known: inline > lazy cache. */
export function nodeChildren(node: SidebarNode, lazy: ReadonlyMap<string, LazyState>): LazyState | undefined {
  if (node.children) return node.children;
  return lazy.get(node.id);
}

export function isExpandable(node: SidebarNode): boolean {
  return !!(node.hasChildren || (node.children && node.children.length));
}

function renderNode(node: SidebarNode, depth: number, st: SidebarRenderState, ic: SidebarIcons): string {
  const expandable = isExpandable(node);
  const expanded = expandable && st.expanded.has(node.id);
  const active = st.activeId === node.id;
  const id = escHtml(node.id);
  const rowCls =
    "sb-row" +
    (active ? " active" : "") +
    (node.checked ? " checked" : "") +
    (node.selectable === false ? " sb-group" : "") +
    (node.cls ? " " + escHtml(node.cls) : "");
  let h =
    '<li class="sb-item" role="treeitem" data-sb-id="' +
    id +
    '" aria-level="' +
    (depth + 1) +
    '"' +
    (expandable ? ' aria-expanded="' + expanded + '"' : "") +
    (node.checked !== undefined ? ' aria-checked="' + !!node.checked + '"' : "") +
    (active ? ' aria-current="page"' : "") +
    ">";
  h += '<div class="' + rowCls + '" tabindex="-1" style="--sb-depth:' + depth + '"' + (node.title ? ' title="' + escHtml(node.title) + '"' : "") + ">";
  h += expandable
    ? '<button type="button" class="sb-twisty' + (expanded ? " open" : "") + '" data-sb-act="toggle" tabindex="-1" aria-label="' + (expanded ? "Zuklappen" : "Aufklappen") + '">' + ic.chevron + "</button>"
    : '<span class="sb-twisty sb-twisty-sp"></span>';
  if (node.icon) h += '<span class="sb-icon">' + node.icon + "</span>";
  h += '<span class="sb-label">' + escHtml(node.label) + "</span>";
  if (node.count !== undefined && node.count !== "") h += '<span class="sb-count">' + escHtml(node.count) + "</span>";
  if (node.play) h += '<button type="button" class="sb-btn sb-play" data-sb-act="play" tabindex="-1" title="Abspielen" aria-label="Abspielen">' + ic.play + "</button>";
  if (node.menu) h += '<button type="button" class="sb-btn sb-menu" data-sb-act="menu" tabindex="-1" title="Optionen" aria-label="Optionen">' + ic.more + "</button>";
  h += "</div>";
  if (expanded) {
    const kids = nodeChildren(node, st.lazy);
    h += '<ul class="sb-group-list" role="group">';
    if (kids === "loading" || kids === undefined) h += '<li class="sb-note" style="--sb-depth:' + (depth + 1) + '">Lade …</li>';
    else if (kids === "error") h += '<li class="sb-note sb-err" style="--sb-depth:' + (depth + 1) + '">Fehler beim Laden</li>';
    else if (!kids.length) h += '<li class="sb-note" style="--sb-depth:' + (depth + 1) + '">Leer</li>';
    else h += kids.map((k) => renderNode(k, depth + 1, st, ic)).join("");
    h += "</ul>";
  }
  return h + "</li>";
}

export function renderSection(sec: SidebarSection, st: SidebarRenderState, ic: SidebarIcons): string {
  const collapsed = !!sec.label && st.collapsed.has(sec.id);
  const sid = escHtml(sec.id);
  let h = '<section class="sb-section' + (collapsed ? " collapsed" : "") + '" data-sb-sec="' + sid + '">';
  if (sec.label) {
    h += '<div class="sb-sec-head">';
    h +=
      '<button type="button" class="sb-sec-toggle" data-sb-act="section" aria-expanded="' +
      !collapsed +
      '"><span class="sb-twisty' +
      (collapsed ? "" : " open") +
      '">' +
      ic.chevron +
      '</span><span class="sb-sec-label">' +
      escHtml(sec.label) +
      "</span></button>";
    for (const a of sec.actions || []) {
      h +=
        '<button type="button" class="sb-btn sb-sec-act" data-sb-act="action" data-sb-action="' +
        escHtml(a.id) +
        '" title="' +
        escHtml(a.title) +
        '" aria-label="' +
        escHtml(a.title) +
        '">' +
        a.icon +
        "</button>";
    }
    h += "</div>";
  }
  if (!collapsed) {
    if (!sec.nodes.length) h += '<div class="sb-note sb-empty">' + escHtml(sec.emptyText || "Keine Einträge") + "</div>";
    else h += '<ul class="sb-tree" role="tree" aria-label="' + escHtml(sec.label || sec.id) + '">' + sec.nodes.map((n) => renderNode(n, 0, st, ic)).join("") + "</ul>";
  }
  return h + "</section>";
}

export function renderSidebar(sections: SidebarSection[], st: SidebarRenderState, ic: SidebarIcons): string {
  return '<nav class="sb-nav" aria-label="Navigation">' + sections.map((s) => renderSection(s, st, ic)).join("") + "</nav>";
}
