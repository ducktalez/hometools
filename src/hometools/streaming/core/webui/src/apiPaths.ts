/**
 * Single source for API endpoint URLs. Base set once by `app.ts` from
 * `#ht-config.apiPath` (`/api/audio/items` -> `/api/audio`); modules import
 * `apiUrl` directly instead of threading paths through cfg/hook interfaces.
 */

export const ENDPOINTS = {
  intro: "/intro",
  rating: "/rating",
  auditUndo: "/audit/undo",
  recent: "/recent",
  metadataEdit: "/metadata/edit",
  lyrics: "/lyrics",
  playlists: "/playlists",
  playlistsVersion: "/playlists/version",
  playlistsSmart: "/playlists/smart",
  folderOrder: "/folder-order",
  move: "/move-file",
  rename: "/rename-file",
  delete: "/delete-file",
  reveal: "/reveal",
  bpmCalc: "/bpm/calculate",
  bpmAdjust: "/bpm/adjust",
  bpmSet: "/bpm/set",
  waveform: "/waveform",
  sprites: "/sprites",
} as const;

export type Endpoint = keyof typeof ENDPOINTS;

let _base = "";

/** `apiPath` = catalog endpoint; base = everything before last segment. */
export function initApiPaths(apiPath: string): void {
  _base = (apiPath || "").split("/").slice(0, -1).join("/");
}

export function apiBase(): string {
  return _base;
}

export function apiUrl(ep: Endpoint): string {
  return _base + ENDPOINTS[ep];
}
