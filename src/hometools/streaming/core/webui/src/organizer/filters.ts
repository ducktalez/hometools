/** Filter state <-> URL query (pure) for the organizer grid. */
import type { ItemQuery } from "./api";

export interface FilterState {
  q: string;
  root: number | null;
  folder: string;
  min: number;
  moments: boolean;
  /** Tag refs ("kind:name"), AND. */
  tags: string[];
  sort: string;
  seed: number;
}

export const SORTS = ["date", "rating", "tag_rating", "duration", "name", "random"];

export const SORT_LABELS: Record<string, string> = {
  date: "Neueste",
  rating: "Bewertung",
  /** Best rating of filter tags (no tag filter: best of all tags). */
  tag_rating: "Tag-Bewertung",
  duration: "Länge",
  name: "Name",
  random: "Zufall",
};

export function defaultFilters(): FilterState {
  return { q: "", root: null, folder: "", min: 0, moments: false, tags: [], sort: "date", seed: 0 };
}

export function parseFilters(search: string): FilterState {
  const p = new URLSearchParams(search);
  const st = defaultFilters();
  st.q = p.get("q") || "";
  const root = parseInt(p.get("root") || "", 10);
  st.root = isFinite(root) ? root : null;
  st.folder = st.root === null ? "" : p.get("folder") || "";
  const min = parseInt(p.get("min") || "0", 10);
  st.min = isFinite(min) ? Math.max(0, Math.min(5, min)) : 0;
  st.moments = p.get("moments") === "1";
  const tags = p.getAll("tag").map((t) => t.trim());
  const legacy = (p.get("mark") || "").trim();
  if (legacy) tags.push("mark:" + legacy);
  st.tags = uniqueRefs(tags);
  const sort = p.get("sort") || "date";
  st.sort = SORTS.indexOf(sort) >= 0 ? sort : "date";
  const seed = parseInt(p.get("seed") || "0", 10);
  st.seed = isFinite(seed) ? seed : 0;
  return st;
}

export function serializeFilters(st: FilterState): string {
  const p = new URLSearchParams();
  if (st.q) p.set("q", st.q);
  if (st.root !== null) {
    p.set("root", String(st.root));
    if (st.folder) p.set("folder", st.folder);
  }
  if (st.min) p.set("min", String(st.min));
  if (st.moments) p.set("moments", "1");
  for (const t of st.tags) p.append("tag", t);
  if (st.sort !== "date") p.set("sort", st.sort);
  if (st.sort === "random" && st.seed) p.set("seed", String(st.seed));
  const qs = p.toString();
  return qs ? "?" + qs : "";
}

export function toItemQuery(st: FilterState): ItemQuery {
  return {
    q: st.q.trim() || undefined,
    root: st.root,
    folder: st.folder || undefined,
    min_rating: st.min || undefined,
    has_moments: st.moments || undefined,
    tags: st.tags.length ? st.tags.slice() : undefined,
    sort: st.sort,
    seed: st.sort === "random" ? st.seed : undefined,
  };
}

/** Drop empties + case-insensitive duplicates, keep first spelling. */
export function uniqueRefs(refs: string[]): string[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    const key = r.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function withTag(st: FilterState, ref: string): FilterState {
  return { ...st, tags: uniqueRefs(st.tags.concat(ref)) };
}

export function withoutTag(st: FilterState, ref: string): FilterState {
  const key = ref.toLowerCase();
  return { ...st, tags: st.tags.filter((t) => t.toLowerCase() !== key) };
}

export function newSeed(): number {
  return 1 + Math.floor(Math.random() * 2147483646);
}
