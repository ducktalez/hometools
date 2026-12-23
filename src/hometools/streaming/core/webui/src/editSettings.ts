/**
 * Tools state (`ht-tools`): edit mode + its tools, duplicate marking.
 * State only; menu: `settingsRegistry.ts` + `toolsPanel.ts`.
 */

import type { EditFlags } from "./trackActions";

export interface ToolFlags {
  active?: boolean;
  inlineRatings?: boolean;
  /** Default on. */
  metadata?: boolean;
  /** Mark duplicates in lists; independent of edit mode. */
  duplicates?: boolean;
  fileMover?: boolean;
  deleteBtn?: boolean;
  bpmCalc?: boolean;
  autoRefresh?: string;
}

export type ToolKey = Exclude<keyof ToolFlags, "autoRefresh">;

const STORAGE_KEY = "ht-tools";

function load(): ToolFlags {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

let _state: ToolFlags = load();

/** Live flags object (read-only by convention). */
export function toolFlags(): ToolFlags {
  return _state;
}

export function toolFlag(key: ToolKey): boolean {
  return key === "metadata" ? _state.metadata !== false : !!_state[key];
}

export function setToolFlag(key: ToolKey, on: boolean): void {
  _state[key] = on;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(_state));
  } catch {
    /* quota / private mode */
  }
}

/** Edit-mode flags with defaults applied. */
export function editFlags(): EditFlags {
  return {
    active: toolFlag("active"),
    metadata: toolFlag("metadata"),
    ratings: toolFlag("inlineRatings"),
    bpm: toolFlag("bpmCalc"),
    move: toolFlag("fileMover"),
    remove: toolFlag("deleteBtn"),
  };
}

/** Test hook: re-read storage. */
export function _resetEditSettingsForTest(): void {
  _state = load();
}
