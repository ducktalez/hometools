/**
 * Header pills + menus "Layout" (display) and "Tools" (library, edit tools).
 * Content comes from `settingsRegistry.ts`; here only open/close, pill dots
 * and applying changes. Both pills are independent.
 */

import { getState } from "./stateBridge";
import { dupeCount } from "./dupeState";
import { displayFlags, setDisplayFlag } from "./displaySettings";
import { setToolFlag, toolFlag } from "./editSettings";
import {
  isBlocked, SETTING_BLOCKS, settingById, settingsMenuHtml, type MenuId, type SettingAction, type SettingEnv,
} from "./settingsRegistry";

export interface ToolsPanelHooks {
  env: SettingEnv;
  folderGrid: HTMLElement | null;
  showFolderView(): void;
  applyViewMode(): void;
  applyFilter(force?: boolean): void;
  refreshCatalog(): void;
  playDuplicates(): void;
  closeDupePanel(): void;
  routerUpdate(): void;
}

const MENUS: MenuId[] = ["layout", "tools"];

let _hooks: ToolsPanelHooks | null = null;

const el = (id: string): HTMLElement | null => document.getElementById(id);
const backdropOf = (menu: MenuId): HTMLElement | null => el(menu + "-panel-backdrop");

export function isToolsPanelOpen(): boolean {
  const b = backdropOf("tools");
  return !!b && !b.hasAttribute("hidden");
}

function syncPill(menu: MenuId, on: boolean, title: string): void {
  el(menu + "-pill-wrap")?.classList.toggle("has-active", on);
  const dot = el(menu + "-pill-toggle");
  if (!dot) return;
  dot.classList.toggle("active", on);
  dot.setAttribute("aria-pressed", String(on));
  dot.title = title;
}

/** Pills, checkboxes and edit button follow the stored values. */
function syncControls(): void {
  const shown = displayFlags().active;
  const edit = toolFlag("active");
  const editTitle = edit ? "Edit-Modus deaktivieren" : "Edit-Modus aktivieren";
  syncPill("layout", shown, shown ? "Direkte Buttons ausblenden" : "Direkte Buttons einblenden");
  syncPill("tools", edit, editTitle);
  const all = el("tools-activate-all");
  if (all) {
    all.textContent = editTitle;
    all.classList.toggle("tools-activate-all--active", edit);
  }
  SETTING_BLOCKS.forEach((b) =>
    b.entries.forEach((e) => {
      const cb = e.kind === "toggle" ? (el(e.id) as HTMLInputElement | null) : null;
      if (e.kind !== "toggle" || !cb) return;
      cb.checked = e.get();
      cb.disabled = isBlocked(e);
      cb.closest(".tools-item")?.classList.toggle("is-blocked", cb.disabled);
    })
  );
}

/** Sync controls and re-render the current view. */
function applySettings(): void {
  const h = _hooks;
  if (!h) return;
  syncControls();
  if (h.folderGrid && !h.folderGrid.classList.contains("view-hidden")) h.showFolderView();
  else if (getState()?.inPlaylist) {
    h.applyViewMode();
    h.applyFilter();
  }
}

function openMenu(menu: MenuId): void {
  backdropOf(menu)?.removeAttribute("hidden");
  const st = getState();
  const desc = menu === "tools" ? el("tools-dupe-list-desc") : null;
  if (desc && st && st.allItems.length > 0) {
    const n = dupeCount(st.allItems);
    desc.textContent = n > 0 ? n + " Duplikat-Gruppe" + (n !== 1 ? "n" : "") : "Keine Duplikate gefunden";
  }
  _hooks?.routerUpdate();
}

function closeMenu(menu: MenuId): void {
  backdropOf(menu)?.setAttribute("hidden", "");
  _hooks?.routerUpdate();
}

export function openToolsPanel(): void {
  openMenu("tools");
}

export function closeToolsPanel(): void {
  closeMenu("tools");
}

function toggleEdit(): void {
  setToolFlag("active", !toolFlag("active"));
  applySettings();
}

function runAction(action: SettingAction, h: ToolsPanelHooks): void {
  if (action === "toggleEdit") {
    toggleEdit();
    return;
  }
  closeToolsPanel();
  if (action === "refreshCatalog") h.refreshCatalog();
  else h.playDuplicates();
}

function initMenu(menu: MenuId, h: ToolsPanelHooks): void {
  const body = el(menu + "-menu-body");
  if (body) {
    body.innerHTML = settingsMenuHtml(menu, h.env);
    body.addEventListener("change", (e) => {
      const cb = e.target as HTMLInputElement;
      const entry = settingById(cb.id);
      if (entry?.kind !== "toggle") return;
      entry.set(cb.checked);
      applySettings();
    });
    body.addEventListener("click", (e) => {
      const btn = (e.target as Element).closest<HTMLElement>("[data-setting-action]");
      if (btn) runAction(btn.dataset.settingAction as SettingAction, h);
    });
  }
  el(menu + "-pill")?.addEventListener("click", () => openMenu(menu));
  el(menu + "-panel-close")?.addEventListener("click", () => closeMenu(menu));
  const backdrop = backdropOf(menu);
  backdrop?.addEventListener("click", (e) => {
    if (e.target === backdrop) closeMenu(menu);
  });
}

let _initialized = false;

export function initToolsPanel(h: ToolsPanelHooks): void {
  _hooks = h;
  if (!_initialized) {
    _initialized = true;
    MENUS.forEach((m) => initMenu(m, h));
    el("layout-pill-toggle")?.addEventListener("click", () => {
      setDisplayFlag("active", !displayFlags().active);
      applySettings();
    });
    el("tools-pill-toggle")?.addEventListener("click", toggleEdit);

    el("dupe-panel-close")?.addEventListener("click", h.closeDupePanel);
    el("dupe-panel-play-all")?.addEventListener("click", h.playDuplicates);
    const dupeBackdrop = el("dupe-panel-backdrop");
    dupeBackdrop?.addEventListener("click", (e) => {
      if (e.target === dupeBackdrop) h.closeDupePanel();
    });
  }
  applySettings();
}
