/** Organizer API client + shared types (server: streaming/organizer/server.py). */
import { RATING_SCALE, type Tag, type TagVocab } from "../tags";

export interface Moment {
  id: number;
  item_id: number;
  t: number;
  /** Span length (s); 0 = point. */
  length: number;
  /** Free comment. */
  note: string;
  /** Free marks ("Explosion", "Schuss"), repeatable across moments. */
  marks: string[];
  /** Explicit per-mark scene ratings (pct 0..100), keyed by stored mark spelling. Missing = default. */
  mark_ratings?: Record<string, number>;
  /** Special marks, each max once per item. */
  is_thumb: boolean;
  /** Intro span (auto-skip), max 1 per item. */
  is_intro: boolean;
}

export interface MarkCount {
  name: string;
  /** Occurrences. */
  count: number;
  /** Distinct videos. */
  items: number;
}

export interface NewMoment {
  t: number;
  length?: number;
  marks?: string[];
  note?: string;
  is_thumb?: boolean;
  is_intro?: boolean;
  /** Attach to moment within 2 s (server default true). */
  merge?: boolean;
}

export type MomentPatch = Partial<Pick<Moment, "t" | "length" | "note" | "marks" | "is_thumb" | "is_intro">>;

export interface OrgItem {
  id: number;
  root_id: number;
  rel_path: string;
  title: string;
  folder: string;
  size: number;
  mtime: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  rating: number;
  thumb_at: number | null;
  thumb_rev: number;
  preview_rev: number;
  sprite_rev: number;
  added_at: number;
  moments: Moment[];
  rating_in_file: boolean;
  /** Derived + manual tags (core tags). */
  tags: Tag[];
}

export interface Root {
  id: number;
  path: string;
  source: string;
  count: number;
  available: boolean;
}

export interface FolderEntry {
  root_id: number;
  folder: string;
  count: number;
}

export interface Status {
  scanning: boolean;
  scan: { phase: string; done: number; total: number };
  last_scan: number | null;
  queue: { pending: number; current: [number, string] | null; done: number };
  counts: { total: number; thumbs: number; previews: number; sprites?: number };
}

/** Scrub sprite sheet meta (GET /items/{id}/sprites). */
export interface SpriteInfo {
  ok: boolean;
  url: string;
  cols: number;
  rows: number;
  frame_w: number;
  frame_h: number;
  count: number;
  interval: number;
}

export interface ItemQuery {
  q?: string;
  root?: number | null;
  folder?: string;
  min_rating?: number;
  has_moments?: boolean;
  mark?: string;
  /** Tag refs ("kind:name" or "name"), AND. */
  tags?: string[];
  sort?: string;
  seed?: number;
}

const BASE = "/api/organizer";

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* ignore */
    }
    throw new Error(detail || "HTTP " + res.status);
  }
  return (await res.json()) as T;
}

function send<T>(method: string, url: string, body?: unknown): Promise<T> {
  return fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((r) => json<T>(r));
}

export function itemsUrl(query: ItemQuery): string {
  const p = new URLSearchParams();
  if (query.q) p.set("q", query.q);
  if (query.root !== undefined && query.root !== null) p.set("root", String(query.root));
  if (query.folder) p.set("folder", query.folder);
  if (query.min_rating) p.set("min_rating", String(query.min_rating));
  if (query.has_moments) p.set("has_moments", "true");
  if (query.mark) p.set("mark", query.mark);
  for (const t of query.tags || []) p.append("tag", t);
  if (query.sort) p.set("sort", query.sort);
  if (query.seed) p.set("seed", String(query.seed));
  const qs = p.toString();
  return BASE + "/items" + (qs ? "?" + qs : "");
}

export const api = {
  items: (query: ItemQuery) =>
    fetch(itemsUrl(query))
      .then((r) => json<{ items: OrgItem[] }>(r))
      .then((d) => d.items),
  setRating: (id: number, rating: number) => send<{ item: OrgItem }>("PUT", BASE + "/items/" + id + "/rating", { rating }),
  setThumbnail: (id: number, t: number | null) =>
    send<{ ok: boolean; moments: Moment[] }>("PUT", BASE + "/items/" + id + "/thumbnail", { t }),
  addMoment: (id: number, body: NewMoment) =>
    send<{ moment: Moment; merged: boolean; moments: Moment[]; tags: Tag[] }>("POST", BASE + "/items/" + id + "/moments", body),
  patchMoment: (mid: number, patch: MomentPatch) =>
    send<{ moment: Moment; moments: Moment[]; tags: Tag[] }>("PATCH", BASE + "/moments/" + mid, patch),
  marks: () =>
    fetch(BASE + "/marks")
      .then((r) => json<{ items: MarkCount[] }>(r))
      .then((d) => d.items),
  deleteMoment: (mid: number) => send<{ moments: Moment[]; tags: Tag[] }>("DELETE", BASE + "/moments/" + mid),
  tags: () =>
    fetch(BASE + "/tags")
      .then((r) => json<{ items: TagVocab[] }>(r))
      .then((d) => d.items),
  addTag: (id: number, name: string) => send<{ tags: Tag[] }>("POST", BASE + "/items/" + id + "/tags", { name }),
  removeTag: (id: number, name: string) =>
    send<{ tags: Tag[] }>("DELETE", BASE + "/items/" + id + "/tags?name=" + encodeURIComponent(name)),
  /** rating in stars of *scale* (default 5); null = reset to default; 0 = veto. */
  rateTag: (id: number, kind: string, name: string, rating: number | null, scale = RATING_SCALE) =>
    send<{ tags: Tag[] }>("PUT", BASE + "/items/" + id + "/tags/rating", { kind, name, rating, scale }),
  /** Mark rating on one moment (scene); null = reset; 0 = mark wrong here. */
  rateMark: (mid: number, name: string, rating: number | null, scale = RATING_SCALE) =>
    send<{ moment: Moment; moments: Moment[]; tags: Tag[] }>("PUT", BASE + "/moments/" + mid + "/marks/rating", { name, rating, scale }),
  roots: () =>
    fetch(BASE + "/roots")
      .then((r) => json<{ items: Root[] }>(r))
      .then((d) => d.items),
  addRoot: (path: string) => send<{ root: Root }>("POST", BASE + "/roots", { path }),
  removeRoot: (id: number) => send<{ ok: boolean }>("DELETE", BASE + "/roots/" + id),
  folders: () =>
    fetch(BASE + "/folders")
      .then((r) => json<{ items: FolderEntry[] }>(r))
      .then((d) => d.items),
  status: () => fetch(BASE + "/status").then((r) => json<Status>(r)),
  scan: () => send<{ ok: boolean }>("POST", BASE + "/scan"),
  /** Rejects (404) until sprite job done. */
  sprites: (id: number) => fetch(BASE + "/items/" + id + "/sprites").then((r) => json<SpriteInfo>(r)),
  prioritize: (ids: number[]) => send<{ ok: boolean }>("POST", BASE + "/prioritize", { ids }),
};

export function thumbUrl(item: OrgItem): string | null {
  return item.thumb_rev ? "/organizer/thumb/" + item.id + "?v=" + item.thumb_rev : null;
}

export function streamUrl(item: OrgItem): string {
  return "/organizer/stream/" + item.id;
}
