/**
 * Shared tag helpers (pure, no DOM). Mirror of streaming/core/tags.py.
 * Tag = (kind, name); derived (mark/folder/type) or manual. Rating = percent
 * 0..100 (null = unrated, default 60 = 3/5 stars); 0 = veto/inactive.
 * Styles: styles/tags.css.
 */

export const RATING_MAX = 100;
export const RATING_DEFAULT = 60;
export const RATING_SCALE = 5;
/** Stars from which a tag counts as "confirmed" (card line, pill highlight). */
export const RATING_UP = 80;

export interface Tag {
  kind: string;
  name: string;
  source: "derived" | "manual";
  /** Own explicit item rating (pct) or null. */
  rating: number | null;
  /** Effective pct: veto 0 / max(explicit) / default. */
  effective: number;
  /** effective in stars (RATING_SCALE). */
  stars: number;
  /** Best explicit scene (mark) rating pct or null. */
  scene_rating: number | null;
  /** Occurrences on item (marks repeat). */
  count: number;
}

export function pctToStars(pct: number, scale = RATING_SCALE): number {
  return Math.floor((Math.max(0, Math.min(RATING_MAX, pct)) * scale) / RATING_MAX + 0.5);
}

export function starsToPct(stars: number, scale = RATING_SCALE): number {
  return Math.round((Math.max(0, Math.min(scale, stars)) * RATING_MAX) / scale);
}

/** Star bar: *value* stars filled, buttons carry data-star 1..scale (cls = button class). */
export function starBarHtml(value: number, icons: Icons, cls: string, opts: { scale?: number; dim?: boolean; label?: string } = {}): string {
  const scale = opts.scale || RATING_SCALE;
  let out = '<span class="tag-stars' + (opts.dim ? " dim" : "") + '"' + (opts.label ? ' title="' + esc(opts.label) + '"' : "") + ">";
  for (let i = 1; i <= scale; i++)
    out +=
      '<button type="button" class="' +
      cls +
      (i <= value ? " on" : "") +
      '" data-star="' +
      i +
      '" aria-label="' +
      i +
      " von " +
      scale +
      '">' +
      ((i <= value ? icons.star : icons.starEmpty) || "") +
      "</button>";
  return out + "</span>";
}

export interface TagVocab {
  kind: string;
  name: string;
  /** Items with this active tag. */
  count: number;
}

export interface TagKind {
  label: string;
  /** Icon key (ht-config icons). */
  icon: string;
}

export const TAG_KINDS: Record<string, TagKind> = {
  manual: { label: "Eigene", icon: "tag" },
  mark: { label: "Marken", icon: "bookmark" },
  folder: { label: "Ordner", icon: "folder" },
  type: { label: "Typ", icon: "film" },
};

export const KIND_ORDER = ["manual", "mark", "folder", "type"];

const TYPE_ICONS: Record<string, string> = { video: "film", audio: "music", bild: "image", image: "image" };

type Icons = Record<string, string>;

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

export function tagKey(kind: string, name: string): string {
  return kind + ":" + name.toLowerCase();
}

export function tagRef(kind: string, name: string): string {
  return kind + ":" + name;
}

/** "mark:Explosion" -> {kind: "mark", name}; unknown/no prefix -> kind null (any kind). */
export function parseTagRef(ref: string): { kind: string | null; name: string } {
  const text = ref.trim();
  const idx = text.indexOf(":");
  if (idx > 0) {
    const kind = text.slice(0, idx).trim().toLowerCase();
    if (TAG_KINDS[kind]) return { kind, name: text.slice(idx + 1).trim() };
  }
  return { kind: null, name: text };
}

export function isActive(tag: Pick<Tag, "effective">): boolean {
  return tag.effective > 0;
}

/** Confirmed = explicit item or scene rating >= RATING_UP. */
export function isConfirmed(tag: Partial<Pick<Tag, "rating" | "scene_rating">>): boolean {
  return (tag.rating ?? -1) >= RATING_UP || (tag.scene_rating ?? -1) >= RATING_UP;
}

export function tagIcon(kind: string, name: string, icons: Icons): string {
  const key = kind === "type" ? TYPE_ICONS[name.toLowerCase()] || "film" : (TAG_KINDS[kind] || TAG_KINDS.manual).icon;
  return icons[key] || icons.tag || "";
}

export interface PillOpts {
  /** Star bar (.tag-star, data-star) + veto toggle (.tag-ban). */
  rate?: boolean;
  /** "x" button (manual tags / filter pills). */
  remove?: boolean;
  /** Whole pill is a button (no inner buttons). */
  button?: boolean;
  /** Extra classes. */
  cls?: string;
  /** data-ref value (filter ref). */
  ref?: string;
}

/** Pill: icon + name (+ count) + optional stars/remove buttons. data-kind/data-name for delegation. */
export function tagPillHtml(tag: Pick<Tag, "kind" | "name"> & Partial<Tag>, icons: Icons, opts: PillOpts = {}): string {
  const effective = tag.effective ?? RATING_DEFAULT;
  const off = effective <= 0;
  const cls =
    "tag-pill k-" +
    (TAG_KINDS[tag.kind] ? tag.kind : "other") +
    (off ? " off" : "") +
    (!off && isConfirmed(tag) ? " up" : "") +
    (opts.cls ? " " + opts.cls : "");
  const el = opts.button ? "button" : "span";
  const kind = TAG_KINDS[tag.kind];
  const stars = tag.stars ?? pctToStars(effective);
  const title =
    (kind ? kind.label + ": " : "") +
    tag.name +
    (tag.effective === undefined ? "" : off ? " (falsch)" : " (" + stars + "/" + RATING_SCALE + (tag.rating == null ? ", Standard" : "") + ")");
  let out =
    "<" +
    el +
    (opts.button ? ' type="button"' : "") +
    ' class="' +
    cls +
    (opts.ref !== undefined ? '" data-ref="' + esc(opts.ref) : "") +
    '" data-kind="' +
    esc(tag.kind) +
    '" data-name="' +
    esc(tag.name) +
    '" title="' +
    esc(title) +
    '">' +
    '<span class="tag-ic">' +
    tagIcon(tag.kind, tag.name, icons) +
    "</span>" +
    '<span class="tag-name">' +
    esc(tag.name) +
    "</span>" +
    (tag.count && tag.count > 1 ? '<span class="tag-n">' + tag.count + "</span>" : "");
  if (opts.rate && !opts.button) {
    out += starBarHtml(off ? 0 : stars, icons, "tag-star", {
      dim: tag.rating == null,
      label: tag.rating == null ? "Standard " + stars + "/" + RATING_SCALE + " - Stern setzen" : "Gleichen Stern erneut: zurücksetzen",
    });
    const banned = tag.rating === 0;
    out +=
      '<button type="button" class="tag-ban' +
      (banned ? " on" : "") +
      '" aria-pressed="' +
      banned +
      '" aria-label="Falsch" title="' +
      (banned ? "Als falsch markiert (zurücknehmen)" : "Falsch: Tag passt nicht") +
      '">' +
      (icons.ban || icons.close || "") +
      "</button>";
  }
  if (opts.remove && !opts.button)
    out += '<button type="button" class="tag-x" aria-label="Entfernen" title="Entfernen">' + (icons.close || "") + "</button>";
  return out + "</" + el + ">";
}

export interface VocabGroup {
  kind: string;
  label: string;
  items: TagVocab[];
  /** Entries beyond *limit*. */
  more: number;
}

/** Group vocabulary by kind (KIND_ORDER, unknown kinds last), top *limit* each (0 = all). */
export function groupVocabulary(vocab: TagVocab[], limit = 0): VocabGroup[] {
  const by = new Map<string, TagVocab[]>();
  for (const v of vocab) {
    const list = by.get(v.kind) || [];
    list.push(v);
    by.set(v.kind, list);
  }
  const kinds = KIND_ORDER.filter((k) => by.has(k)).concat(Array.from(by.keys()).filter((k) => KIND_ORDER.indexOf(k) < 0));
  return kinds.map((kind) => {
    const all = (by.get(kind) || []).slice().sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const items = limit > 0 ? all.slice(0, limit) : all;
    return { kind, label: (TAG_KINDS[kind] || { label: kind }).label, items, more: all.length - items.length };
  });
}

/** Autocomplete: vocab entries containing *text* (prefix first), excluding refs in *skip*. */
export function suggestTags(vocab: TagVocab[], text: string, skip: string[] = [], limit = 12): TagVocab[] {
  const needle = text.trim().toLowerCase();
  const skipKeys = new Set(skip.map((r) => r.toLowerCase()));
  const hits = vocab.filter((v) => !skipKeys.has(tagRef(v.kind, v.name).toLowerCase()) && (!needle || v.name.toLowerCase().indexOf(needle) >= 0));
  hits.sort((a, b) => {
    const pa = a.name.toLowerCase().startsWith(needle) ? 0 : 1;
    const pb = b.name.toLowerCase().startsWith(needle) ? 0 : 1;
    return pa - pb || b.count - a.count || a.name.localeCompare(b.name);
  });
  return hits.slice(0, limit);
}

/** Subtle card line: confirmed (rated >= 4/5) active tags, best first, max *max*, rest "+n". "" if none. */
export function cardTagsHtml(tags: Tag[] | undefined, max = 3): string {
  const up = (tags || []).filter((t) => t.effective > 0 && isConfirmed(t)).sort((a, b) => b.effective - a.effective);
  if (!up.length) return "";
  const shown = up.slice(0, max);
  const rest = up.length - shown.length;
  return (
    '<span class="tag-line" title="' +
    esc(up.map((t) => t.name).join(", ")) +
    '">' +
    shown.map((t) => '<span class="tag-line-i k-' + esc(t.kind) + '">' + esc(t.name) + "</span>").join("") +
    (rest > 0 ? '<span class="tag-line-more">+' + rest + "</span>" : "") +
    "</span>"
  );
}

/** Stable signature for change detection. */
export function tagsFingerprint(tags: Tag[] | undefined): string {
  return (tags || []).map((t) => t.kind + ":" + t.name + "=" + t.rating + "/" + t.effective + "/" + t.scene_rating).join(",");
}
