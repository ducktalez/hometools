/**
 * Display settings: which standard actions show as direct row buttons.
 * Independent of edit mode (`editSettings.ts`). Hidden button = still in kebab menu.
 */

export interface DisplayFlags {
  /** Master switch (dot of the "Layout" pill); single choices are kept. */
  active: boolean;
  downloads: boolean;
  favorites: boolean;
  queue: boolean;
  playlists: boolean;
  reveal: boolean;
}

export type DisplayKey = keyof DisplayFlags;

const STORAGE_KEY = "ht-display";
const LEGACY_KEY = "ht-tools";
const DEFAULTS: DisplayFlags = { active: true, downloads: true, favorites: true, queue: true, playlists: true, reveal: false };

function readJson(key: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "null");
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function save(f: DisplayFlags): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(f));
  } catch {
    /* quota / private mode */
  }
}

function load(): DisplayFlags {
  const own = readJson(STORAGE_KEY);
  const flags = { ...DEFAULTS };
  if (own) {
    (Object.keys(DEFAULTS) as DisplayKey[]).forEach((k) => {
      if (typeof own[k] === "boolean") flags[k] = own[k] as boolean;
    });
    return flags;
  }
  // One-time migration: both toggles lived in the tools state before.
  const legacy = readJson(LEGACY_KEY);
  if (legacy) {
    if (legacy.downloads === false) flags.downloads = false;
    if (legacy.playlists === false) flags.playlists = false;
    save(flags);
  }
  return flags;
}

let _flags: DisplayFlags | null = null;

export function displayFlags(): DisplayFlags {
  return _flags || (_flags = load());
}

export function setDisplayFlag(key: DisplayKey, on: boolean): void {
  _flags = { ...displayFlags(), [key]: on };
  save(_flags);
}

/** Test hook: re-read storage on next access. */
export function _resetDisplaySettingsForTest(): void {
  _flags = null;
}
