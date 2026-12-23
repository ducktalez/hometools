/**
 * Settings registry: single source for the header menus "Layout" and "Tools".
 * New setting = one entry here (storage key in `displaySettings.ts` /
 * `editSettings.ts`). Pure markup; wiring in `toolsPanel.ts`.
 */

import { displayFlags, setDisplayFlag, type DisplayKey } from "./displaySettings";
import { setToolFlag, toolFlag, type ToolKey } from "./editSettings";

export type MenuId = "layout" | "tools";
export type SettingAction = "toggleEdit" | "refreshCatalog" | "showDuplicates";

/** Which features exist on this server. */
export interface SettingEnv {
  isVideo: boolean;
  metadataEdit: boolean;
  ratingWrite: boolean;
  playlists: boolean;
}

interface EntryBase {
  /** DOM id. */
  id: string;
  label: string;
  desc: string;
  available?(env: SettingEnv): boolean;
}

export interface SettingToggle extends EntryBase {
  kind: "toggle";
  get(): boolean;
  set(on: boolean): void;
  /** Id of the master toggle: indented, greyed out while master is off. */
  parent?: string;
}

export interface SettingButton extends EntryBase {
  kind: "button";
  action: SettingAction;
  button: string;
}

export type SettingEntry = SettingToggle | SettingButton;

export interface SettingBlock {
  id: string;
  menu: MenuId;
  title: string;
  desc: string;
  entries: SettingEntry[];
}

const DISPLAY_MASTER = "display-active";

const display = (id: string, key: DisplayKey, label: string, desc: string, more: Partial<SettingToggle> = {}): SettingToggle => ({
  kind: "toggle", id, label, desc,
  get: () => displayFlags()[key],
  set: (on) => setDisplayFlag(key, on),
  ...more,
});
const rowButton = (id: string, key: DisplayKey, label: string, desc: string, available?: SettingToggle["available"]): SettingToggle =>
  display(id, key, label, desc, { parent: DISPLAY_MASTER, available });
const tool = (id: string, key: ToolKey, label: string, desc: string, available?: SettingToggle["available"]): SettingToggle => ({
  kind: "toggle", id, label, desc, available,
  get: () => toolFlag(key),
  set: (on) => setToolFlag(key, on),
});

export const SETTING_BLOCKS: SettingBlock[] = [
  {
    id: "display-settings",
    menu: "layout",
    title: "Anzeige",
    desc: "Ausgeblendete Buttons bleiben im 3-Punkte-Men\u00fc. Schmale Ansicht: immer nur 3-Punkte-Men\u00fc.",
    entries: [
      display(DISPLAY_MASTER, "active", "Direkte Buttons", "Am rechten Rand jedes Titels"),
      rowButton("display-downloads", "downloads", "Download", "Herunterladen / offline verf\u00fcgbar"),
      rowButton("display-favorites", "favorites", "Favorit", "Zu Favoriten hinzuf\u00fcgen"),
      rowButton("display-queue", "queue", "Warteschlange", "Zur Warteschlange hinzuf\u00fcgen"),
      rowButton("display-playlists", "playlists", "Playlist", "Zur Playlist hinzuf\u00fcgen", (e) => e.playlists),
      rowButton("display-reveal", "reveal", "Im Explorer anzeigen", "Datei auf dem Server-PC zeigen"),
    ],
  },
  {
    id: "library-tools",
    menu: "tools",
    title: "Bibliothek",
    desc: "Grundfunktionen, \u00e4ndern keine Dateien.",
    entries: [
      {
        kind: "button", id: "tools-refresh", action: "refreshCatalog", button: "Einlesen",
        label: "Katalog neu einlesen", desc: "Alle Ordner und Metadaten aktualisieren",
      },
      {
        kind: "button", id: "tools-dupe-list", action: "showDuplicates", button: "Anzeigen",
        label: "Duplikat-Liste", desc: "Alle doppelten Dateien",
      },
      tool("tool-duplicates", "duplicates", "Duplikate markieren", "Doppelte Dateien in Listen kennzeichnen"),
    ],
  },
  {
    id: "edit-tools",
    menu: "tools",
    title: "Edit-Tools",
    desc: "\u00c4ndern Dateien auf dem Server. Nur im Edit-Modus sichtbar.",
    entries: [
      { kind: "button", id: "tools-activate-all", action: "toggleEdit", button: "Edit-Modus aktivieren", label: "", desc: "" },
      tool("tool-metadata", "metadata", "Metadaten", "Felder direkt in der Liste \u00e4ndern, Bearbeiten-Dialog", (e) => e.metadataEdit),
      tool("tool-inline-ratings", "inlineRatings", "Bewertung", "Sterne in der Liste anklickbar", (e) => e.ratingWrite),
      tool("tool-bpm-calc", "bpmCalc", "BPM", "Pille anklicken: berechnen oder anpassen", (e) => !e.isVideo),
      tool("tool-file-mover", "fileMover", "Verschieben", "Datei in anderen Ordner verschieben", (e) => !e.isVideo),
      tool("tool-delete", "deleteBtn", "L\u00f6schen", "Datei in den Papierkorb verschieben"),
    ],
  },
];

const BY_ID = new Map<string, SettingEntry>();
SETTING_BLOCKS.forEach((b) => b.entries.forEach((e) => BY_ID.set(e.id, e)));

export function settingById(id: string): SettingEntry | undefined {
  return BY_ID.get(id);
}

/** Without effect because its master toggle is off. */
export function isBlocked(e: SettingToggle): boolean {
  const master = e.parent ? settingById(e.parent) : undefined;
  return master?.kind === "toggle" && !master.get();
}

function textHtml(e: SettingEntry): string {
  return (
    '<div><div class="tools-item-label">' + e.label + '</div><div class="tools-item-desc" id="' + e.id + '-desc">' +
    e.desc + "</div></div>"
  );
}

function entryHtml(e: SettingEntry): string {
  if (e.kind === "button") {
    const btn = (cls: string): string =>
      '<button type="button" class="' + cls + '" id="' + e.id + '" data-setting-action="' + e.action + '">' + e.button + "</button>";
    return e.label ? '<div class="tools-item">' + textHtml(e) + btn("tools-item-btn") + "</div>" : btn("tools-activate-all");
  }
  const blocked = isBlocked(e);
  return (
    '<div class="tools-item' + (e.parent ? " tools-item--sub" : "") + (blocked ? " is-blocked" : "") + '">' + textHtml(e) +
    '<label class="tools-toggle"><input type="checkbox" id="' + e.id + '"' + (e.get() ? " checked" : "") +
    (blocked ? " disabled" : "") + ' aria-label="' + e.label + '"><span class="tools-toggle-track"></span></label></div>'
  );
}

/** All blocks of one menu with current values. */
export function settingsMenuHtml(menu: MenuId, env: SettingEnv): string {
  return SETTING_BLOCKS.filter((b) => b.menu === menu)
    .map(
      (b) =>
        '<section class="tools-block" id="' + b.id + '"><div class="tools-block-title">' + b.title +
        '</div><div class="tools-block-desc">' + b.desc + "</div>" +
        b.entries.filter((e) => !e.available || e.available(env)).map(entryHtml).join("") + "</section>"
    )
    .join("");
}
