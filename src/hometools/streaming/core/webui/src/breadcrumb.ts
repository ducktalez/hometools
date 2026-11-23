/**
 * Folder-name cleanup + header address bar (breadcrumb) rendering.
 * Crumbs come from `viewLocation.ts::buildLocation`; `renderBreadcrumb` only
 * paints them and wires link clicks. `cleanFolderName` is pure.
 */

import { getState } from "./stateBridge";
import type { ViewLocation } from "./viewLocation";

/** Strips the `#` favourite-prefix and any `(lang[, subLang])` tag suffix
 * from a raw folder name, e.g. `"#Show (engl, gersub)"` → `"Show"`. */
const LANG_TAG_RE =
  /\s*\(\s*(?:engl(?:ish)?|eng|en|german|deutsch|ger|de|french|fran[cç]ais(?:e)?|fr|spanish|espa[nñ]ol|es|italian(?:o)?|it|japanese|jap|jpn?|ja|korean|kor?|ko|chinese|zh|portuguese|pt|russian|ru)(?:\s*,\s*(?:ger|de|eng|en)(?:\s*sub(?:s)?)?)?\s*\)/gi;

export function cleanFolderName(name: string): string {
  let n = name;
  if (n.charAt(0) === "#") n = n.substring(1);
  n = n.replace(LANG_TAG_RE, "");
  return n.replace(/\s{2,}/g, " ").trim();
}

const IC_SEP =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9,6 15,12 9,18"/></svg>';

/** Address-bar inner HTML: separators between crumbs, links for all but the current one. */
export function renderBreadcrumbHtml(loc: ViewLocation, escHtmlFn: (s: unknown) => string): string {
  return loc.crumbs
    .map((c, i) => {
      const sep = i > 0 ? '<span class="sep">' + IC_SEP + "</span>" : "";
      if (c.isCurrent) return sep + '<span class="current">' + escHtmlFn(c.label) + "</span>";
      return sep + '<a data-path="' + escHtmlFn(c.path) + '">' + escHtmlFn(c.label) + "</a>";
    })
    .join("");
}

export interface BreadcrumbEl {
  innerHTML: string;
  querySelectorAll(sel: string): ArrayLike<{ dataset: { path?: string }; addEventListener(t: string, f: () => void): void }>;
}

export interface BreadcrumbHooks {
  breadcrumb: BreadcrumbEl;
  escHtml: (s: unknown) => string;
  showFolderView(): void;
}

/** Paint the header address bar; link clicks open that folder (`""` = root). */
export function renderBreadcrumb(loc: ViewLocation, h: BreadcrumbHooks): void {
  const s = getState();
  if (!s) return;
  h.breadcrumb.innerHTML = renderBreadcrumbHtml(loc, h.escHtml);
  const links = h.breadcrumb.querySelectorAll("a");
  for (let i = 0; i < links.length; i++) {
    const a = links[i];
    a.addEventListener("click", () => {
      s.currentPath = a.dataset.path || "";
      h.showFolderView();
    });
  }
}
