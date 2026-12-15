/**
 * Folder-grid card HTML. (folder + file
 */

import type { FolderEntry } from "./folderContents";

export interface FolderCardOpts {
  escHtml: (s: unknown) => string;
  viewMode: string;
  showOrigNames: boolean;
  isVideo: boolean;
  itemNoun: string;
  defaultLang: string;
  audiobookDirs: string[];
  langNames: Record<string, string>;
  folderPlaceholder: string;
  filePlaceholder: string;
  icStar: string;
  icFolderPlay: string;
  compositeFlagHtml: (lang: string, subLang: string) => string;
  langBadgesHtml: (langs: string[]) => string;
}

/** "1 track" / "3 tracks" — shared by folder, favorites and playlist cards. */
export function countLabel(n: number, itemNoun: string): string {
  return n + " " + (n !== 1 ? itemNoun + "s" : itemNoun);
}

/** Cover slot shared by folder/playlist cards: thumb + centered play overlay. */
export function cardCoverHtml(thumbHtml: string, icPlay: string, playTitle: string): string {
  return (
    '<div class="thumb-wrap card-cover">' + thumbHtml +
    '<button class="card-cover-play" title="' + playTitle + '">' + icPlay + "</button>" +
    "</div>"
  );
}

export function folderCardHtml(f: FolderEntry, o: FolderCardOpts): string {
  const esc = o.escHtml;
  const thumbSrc =
    o.viewMode !== "list"
      ? f.thumbnail_lg_url || f.thumbnail_url || o.folderPlaceholder
      : f.thumbnail_url || o.folderPlaceholder;
  const displayLabel = o.showOrigNames ? f.name : f.displayName;
  const favBadge =
    f.isFavorite && !o.showOrigNames ? '<span class="fav-badge" title="Favorit">' + o.icStar + "</span>" : "";
  let langBadges = !o.showOrigNames ? o.langBadgesHtml(f.languages) : "";
  const isAudiobook = o.audiobookDirs.some((d) => f.name.toLowerCase().startsWith(d.toLowerCase()));
  const variants = f.variants;
  const hasVariants = !!(variants && variants.length > 1);
  const extraClass =
    (f.isFavorite ? " fav-folder" : "") + (isAudiobook ? " audiobook-folder" : "") + (hasVariants ? " multi-lang-folder" : "");
  const variantsAttr = hasVariants ? ' data-variants="' + esc(JSON.stringify(variants)) + '"' : "";

  const mainLang = o.defaultLang;
  const placeholder = (lang: string): string => {
    const pf = o.compositeFlagHtml(lang, "");
    return pf ? '<span class="lang-flag-cell lang-placeholder" aria-hidden="true">' + pf + '<span class="lang-select-count"></span></span>' : "";
  };
  const langTable = (cols: { other: string; en: string; main: string }): string =>
    '<div class="lang-table">' +
    '<span class="lang-col lang-col-other">' + cols.other + "</span>" +
    (mainLang !== "en" ? '<span class="lang-col lang-col-en">' + (cols.en || placeholder("en")) + "</span>" : "") +
    '<span class="lang-col lang-col-main">' + (cols.main || placeholder(mainLang)) + "</span>" +
    "</div>";
  const place = (cols: { other: string; en: string; main: string }, lang: string, html: string): void => {
    if (lang === mainLang) cols.main += html;
    else if (lang === "en") cols.en += html;
    else cols.other += html;
  };

  let countContent: string;
  if (hasVariants && !o.showOrigNames && variants) {
    // Table row: [others...] [EN column] [main-language column, right-aligned]
    const cols = { other: "", en: "", main: "" };
    variants
      .slice()
      .sort((a, b) => (a.lang || mainLang).localeCompare(b.lang || mainLang))
      .forEach((v) => {
        const lang = v.lang || mainLang; // untagged variant = main language
        const flag = o.compositeFlagHtml(lang, v.subLang);
        if (!flag) return;
        place(
          cols,
          lang,
          '<button class="lang-select-btn" data-variant-name="' + esc(v.name) + '" title="' +
            esc(
              (o.langNames[lang] || lang) +
                (v.subLang ? " + " + (o.langNames[v.subLang] || v.subLang) + " Sub" : "") +
                " (" + v.count + ")"
            ) +
            '">' + flag + '<span class="lang-select-count">' + v.count + "</span></button>"
        );
      });
    countContent = cols.other || cols.en || cols.main ? langTable(cols) : countLabel(f.count, o.itemNoun);
  } else {
    countContent = countLabel(f.count, o.itemNoun);
    // Video, single language: same cell as variants (flag + count) in its table column
    if (o.isVideo && !o.showOrigNames) {
      const lang = (f.languages && f.languages[0]) || mainLang;
      const pf = o.compositeFlagHtml(lang, f.subLang || "");
      if (pf) {
        const cols = { other: "", en: "", main: "" };
        place(
          cols,
          lang,
          '<span class="lang-flag-cell" title="' +
            esc((o.langNames[lang] || lang) + " (" + f.count + ")") +
            '">' + pf + '<span class="lang-select-count">' + f.count + "</span></span>"
        );
        countContent = langTable(cols);
      }
      langBadges = "";
    }
  }

  return (
    '<div class="folder-card' + extraClass + '" data-folder="' + esc(f.name) + '"' + variantsAttr + ">" +
    favBadge +
    cardCoverHtml('<img class="folder-thumb" src="' + esc(thumbSrc) + '" alt="" loading="lazy">', o.icFolderPlay, "Abspielen") +
    '<div class="folder-name">' + esc(displayLabel) + (langBadges && !hasVariants ? " " + langBadges : "") + "</div>" +
    '<div class="folder-count">' + countContent + "</div>" +
    "</div>"
  );
}

export function fileCardHtml(it: CatalogItem, idx: number, o: FolderCardOpts): string {
  const esc = o.escHtml;
  const thumbSrc =
    o.viewMode !== "list"
      ? (it.thumbnail_lg_url as string) || (it.thumbnail_url as string) || o.filePlaceholder
      : (it.thumbnail_url as string) || o.filePlaceholder;
  const rating = Number(it.rating) || 0;
  const ratingBar = rating > 0 ? '<div class="rating-bar" style="width:' + (rating / 5) * 100 + '%"></div>' : "";
  return (
    '<div class="folder-card file-card" data-file-idx="' + idx + '">' +
    '<div class="thumb-wrap folder-thumb-wrap" data-preview-path="' + esc(it.relative_path || "") + '">' +
    '<img class="folder-thumb" src="' + esc(thumbSrc) + '" alt="" loading="lazy">' +
    ratingBar + "</div>" +
    '<div class="folder-name">' + esc(it.title) + "</div>" +
    '<div class="folder-count">' + esc(it.artist || "") + "</div>" +
    "</div>"
  );
}

