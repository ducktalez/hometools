/** Filter state <-> URL query (pure) for the organizer grid. */
import type { ItemQuery } from "./api";

export interface FilterState {
  q: string;
  root: number | null;
  folder: string;
  min: number;
  moments: boolean;
  /** Moment mark filter ("" = any). */
  mark: string;
  sort: string;
  seed: number;
}

export const SORTS = ["date", "rating", "duration", "name", "random"];

export const SORT_LABELS: Record<string, string> = {
  date: "Neueste",
  rating: "Bewertung",
  duration: "Länge",
  name: "Name",
  random: "Zufall",
};

export function defaultFilters(): FilterState {
  return { q: "", root: null, folder: "", min: 0, moments: false, mark: "", sort: "date", seed: 0 };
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
  st.mark = (p.get("mark") || "").trim();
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
  if (st.mark) p.set("mark", st.mark);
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
    mark: st.mark || undefined,
    sort: st.sort,
    seed: st.sort === "random" ? st.seed : undefined,
  };
}

export function newSeed(): number {
  return 1 + Math.floor(Math.random() * 2147483646);
}
