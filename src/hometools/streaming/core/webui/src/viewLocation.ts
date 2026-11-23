/**
 * "Address bar" model: every view maps to a crumb list, root label first.
 * Pure — single source for breadcrumb + up-button state (see
 * docs/architecture.md, view hierarchy).
 */

import { cleanFolderName } from "./breadcrumb";

/** Pseudo-path of the offline ("Downloaded") view. */
const OFFLINE_PATH = "__offline__";

export interface Crumb {
  label: string;
  /** Folder path to open on click; "" = root. */
  path: string;
  isCurrent: boolean;
}

export interface ViewLocation {
  crumbs: Crumb[];
  /** An "up one level" step exists (anything but the root view). */
  canUp: boolean;
}

/** `title` = virtual view (playlist, search, ...) directly under root; wins over `currentPath`. */
export function buildLocation(rootLabel: string, currentPath: string, title?: string | null): ViewLocation {
  const labels: { label: string; path: string }[] = [{ label: rootLabel, path: "" }];
  if (title) {
    labels.push({ label: title, path: "" });
  } else if (currentPath === OFFLINE_PATH) {
    labels.push({ label: "Downloaded", path: OFFLINE_PATH });
  } else if (currentPath) {
    const parts = currentPath.split("/");
    parts.forEach((part, i) => labels.push({ label: cleanFolderName(part), path: parts.slice(0, i + 1).join("/") }));
  }
  const last = labels.length - 1;
  return {
    crumbs: labels.map((c, i) => ({ ...c, isCurrent: i === last })),
    canUp: last > 0,
  };
}
