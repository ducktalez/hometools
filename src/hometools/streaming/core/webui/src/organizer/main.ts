/** Organizer page — composition root (filters, grid, hover preview, player, folders). */
import "./organizer.css";
import { installClipPreview, invalidateClip, syncClipPins, validClipMeta, type ClipMeta } from "../clipPreview";
import { api, type OrgItem, type Status } from "./api";
import { esc, fmtTime, folderOptions, parseFolderValue, type Icons } from "./format";
import { SORT_LABELS, SORTS, newSeed, parseFilters, serializeFilters, toItemQuery, type FilterState } from "./filters";
import { createGrid } from "./grid";
import { createPlayer } from "./player";
import { createRootsDialog } from "./roots";

interface OrgConfig {
  api: string;
  icons: Icons;
}

const POLL_BUSY_MS = 3000;
const POLL_IDLE_MS = 15000;
const SEARCH_DEBOUNCE_MS = 250;

const cfg = JSON.parse(document.getElementById("org-config")?.textContent || "{}") as OrgConfig;
const icons = cfg.icons || {};
const app = document.getElementById("org-app") as HTMLElement;

app.innerHTML =
  '<header class="org-bar">' +
  '<h1 class="org-logo">Organizer</h1>' +
  '<input class="org-search" type="search" placeholder="Suchen…" aria-label="Suchen">' +
  '<select class="org-folder" aria-label="Ordner"></select>' +
  '<select class="org-min" aria-label="Mindestbewertung">' +
  '<option value="0">Alle Bewertungen</option>' +
  [1, 2, 3, 4, 5].map((n) => '<option value="' + n + '">ab ' + n + " Stern" + (n > 1 ? "e" : "") + "</option>").join("") +
  "</select>" +
  '<label class="org-check"><input type="checkbox" class="org-moments"> mit Momenten</label>' +
  '<select class="org-markf" aria-label="Marke"><option value="">Alle Marken</option></select>' +
  '<select class="org-sort" aria-label="Sortierung">' +
  SORTS.map((s) => '<option value="' + s + '">' + SORT_LABELS[s] + "</option>").join("") +
  "</select>" +
  '<button type="button" class="org-btn org-shuffle" title="Neu mischen">' +
  icons.shuffle +
  "</button>" +
  '<button type="button" class="org-btn org-roots-btn" title="Ordner verwalten">' +
  icons.folder +
  "</button>" +
  '<span class="org-status"></span>' +
  "</header>" +
  '<main class="org-main"><p class="org-count"></p><div class="org-grid-host"></div><p class="org-empty" hidden></p></main>';

const $ = <T extends HTMLElement>(sel: string) => app.querySelector<T>(sel) as T;
const searchEl = $<HTMLInputElement>(".org-search");
const folderEl = $<HTMLSelectElement>(".org-folder");
const minEl = $<HTMLSelectElement>(".org-min");
const momentsEl = $<HTMLInputElement>(".org-moments");
const markEl = $<HTMLSelectElement>(".org-markf");
const sortEl = $<HTMLSelectElement>(".org-sort");
const shuffleBtn = $<HTMLButtonElement>(".org-shuffle");
const rootsBtn = $<HTMLButtonElement>(".org-roots-btn");
const statusEl = $(".org-status");
const countEl = $(".org-count");
const emptyEl = $(".org-empty");

let state: FilterState = parseFilters(location.search);
let items: OrgItem[] = [];
const byId = new Map<number, OrgItem>();
let rootCount = 0;
let loadToken = 0;

function setItems(next: OrgItem[]): void {
  items = next;
  byId.clear();
  for (const it of next) byId.set(it.id, it);
}

function replaceItem(item: OrgItem): void {
  const old = byId.get(item.id);
  if (old && old.preview_rev !== item.preview_rev) invalidateClip(String(item.id));
  byId.set(item.id, item);
  const idx = items.findIndex((x) => x.id === item.id);
  if (idx >= 0) items[idx] = item;
}

const grid = createGrid($(".org-grid-host"), icons, {
  onOpen: (id) => player.open(id),
  onRate: (id, rating) => {
    void api
      .setRating(id, rating)
      .then((r) => {
        const it = byId.get(id);
        if (!it) return;
        const next = { ...it, rating: r.item.rating };
        replaceItem(next);
        grid.patchItems([next]);
      })
      .catch(() => undefined);
  },
  onVisibleMissing: (ids) => void api.prioritize(ids).catch(() => undefined),
});

const player = createPlayer(document.body, icons, {
  ids: () => items.map((it) => it.id),
  item: (id) => byId.get(id),
  onItemChanged: (item) => {
    replaceItem(item);
    grid.patchItems([item]);
  },
  onMarksChanged: () => void loadMarks(),
  inlineHost: (id) => grid.expand(id),
  inlineRelease: () => grid.collapse(),
});

const roots = createRootsDialog(document.body, icons, () => {
  void loadFolders();
  void loadItems();
});

installClipPreview({
  selector: "[data-org-preview]",
  keyOf: (el) => el.dataset.orgPreview || "",
  scrub: true,
  keysEnabled: () => !player.keysActive() && !document.querySelector("dialog[open]"),
  load: (key): Promise<ClipMeta | null> =>
    fetch(cfg.api + "/items/" + key + "/preview")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: unknown) => (validClipMeta(d) ? d : null)),
  tickAction: {
    html: (t) => icons.image + "<small>" + fmtTime(t) + "</small>",
    label: "Als Thumbnail",
    doneIcon: icons.check,
    run: async (key, t) => {
      const id = Number(key);
      const r = await api.setThumbnail(id, t);
      const it = byId.get(id);
      if (!it) return "Thumbnail gesetzt";
      const next = { ...it, thumb_at: t, moments: r.moments };
      replaceItem(next);
      grid.patchItems([next]);
      return "Thumbnail gesetzt";
    },
  },
});

function syncControls(): void {
  searchEl.value = state.q;
  minEl.value = String(state.min);
  momentsEl.checked = state.moments;
  if (state.mark && !Array.from(markEl.options).some((o) => o.value === state.mark)) markEl.add(new Option(state.mark, state.mark));
  markEl.value = state.mark;
  sortEl.value = state.sort;
  shuffleBtn.hidden = state.sort !== "random";
  folderEl.value = state.root === null ? "" : state.root + ":" + state.folder;
}

function applyState(push = true): void {
  if (push) history.replaceState(null, "", location.pathname + serializeFilters(state));
  syncControls();
  void loadItems();
}

async function loadItems(): Promise<void> {
  const token = ++loadToken;
  try {
    const next = await api.items(toItemQuery(state));
    if (token !== loadToken) return;
    if (player.mode() === "inline") player.close(); // inline player lives in a grid card
    setItems(next);
    grid.setItems(next);
    syncClipPins();
    renderCount();
  } catch (err) {
    countEl.textContent = "Fehler beim Laden: " + (err as Error).message;
  }
}

function renderCount(): void {
  countEl.textContent = items.length + " Video" + (items.length === 1 ? "" : "s");
  emptyEl.hidden = items.length > 0;
  if (!items.length) emptyEl.textContent = rootCount ? "Keine Treffer." : "Noch keine Ordner. Oben rechts Ordner hinzufügen.";
}

async function loadFolders(): Promise<void> {
  try {
    const [rs, fs] = await Promise.all([api.roots(), api.folders()]);
    rootCount = rs.length;
    folderEl.innerHTML =
      '<option value="">Alle Ordner</option>' +
      folderOptions(rs, fs)
        .map((o) => '<option value="' + esc(o.value) + '">' + "\u00a0\u00a0".repeat(o.depth) + esc(o.label) + "</option>")
        .join("");
    syncControls();
    renderCount();
  } catch {
    /* status poll retries */
  }
}

async function loadMarks(): Promise<void> {
  try {
    const vocab = await api.marks();
    markEl.innerHTML =
      '<option value="">Alle Marken</option>' +
      vocab.map((v) => '<option value="' + esc(v.name) + '">' + esc(v.name) + " (" + v.items + ")</option>").join("");
    markEl.hidden = !vocab.length && !state.mark;
    syncControls();
  } catch {
    /* keep old list */
  }
}

// -- status polling ----------------------------------------------------------

let lastStatus: Status | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;

function statusText(st: Status): string {
  if (st.scanning) {
    const s = st.scan;
    return "Scan: " + s.phase + (s.total ? " " + s.done + "/" + s.total : "");
  }
  const missing = st.counts.total - Math.min(st.counts.thumbs, st.counts.previews);
  if (st.queue.pending || st.queue.current) return "Vorschauen: " + missing + " offen";
  return "";
}

async function refreshFromServer(full: boolean): Promise<void> {
  const next = await api.items(toItemQuery(state));
  const sameOrder = next.length === items.length && next.every((it, i) => it.id === items[i].id);
  if (!sameOrder && (full || window.scrollY < 100) && !player.isOpen()) {
    setItems(next);
    grid.setItems(next);
    syncClipPins();
    renderCount();
    return;
  }
  const changed = next.filter((it) => {
    const old = byId.get(it.id);
    return old && (old.thumb_rev !== it.thumb_rev || old.preview_rev !== it.preview_rev || old.duration !== it.duration);
  });
  changed.forEach(replaceItem);
  if (changed.length) grid.patchItems(changed);
}

async function poll(): Promise<void> {
  let busy = false;
  try {
    const st = await api.status();
    busy = st.scanning || st.queue.pending > 0 || !!st.queue.current;
    statusEl.textContent = statusText(st);
    const prev = lastStatus;
    lastStatus = st;
    if (prev) {
      const scanDone = prev.scanning && !st.scanning;
      const countsChanged =
        prev.counts.total !== st.counts.total ||
        prev.counts.thumbs !== st.counts.thumbs ||
        prev.counts.previews !== st.counts.previews ||
        prev.queue.done !== st.queue.done;
      if (scanDone) void loadFolders();
      if (scanDone || countsChanged) await refreshFromServer(scanDone);
    }
  } catch {
    statusEl.textContent = "Server nicht erreichbar";
  }
  pollTimer = setTimeout(poll, busy ? POLL_BUSY_MS : POLL_IDLE_MS);
}

// -- controls ----------------------------------------------------------------

let searchTimer: ReturnType<typeof setTimeout> | null = null;
searchEl.addEventListener("input", () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state = { ...state, q: searchEl.value };
    applyState();
  }, SEARCH_DEBOUNCE_MS);
});
folderEl.addEventListener("change", () => {
  const v = parseFolderValue(folderEl.value);
  state = { ...state, root: v.root, folder: v.folder };
  applyState();
});
minEl.addEventListener("change", () => {
  state = { ...state, min: Number(minEl.value) };
  applyState();
});
momentsEl.addEventListener("change", () => {
  state = { ...state, moments: momentsEl.checked };
  applyState();
});
markEl.addEventListener("change", () => {
  state = { ...state, mark: markEl.value };
  applyState();
});
sortEl.addEventListener("change", () => {
  state = { ...state, sort: sortEl.value, seed: sortEl.value === "random" ? newSeed() : 0 };
  applyState();
});
shuffleBtn.addEventListener("click", () => {
  state = { ...state, seed: newSeed() };
  applyState();
});
rootsBtn.addEventListener("click", () => roots.open());
window.addEventListener("popstate", () => {
  state = parseFilters(location.search);
  applyState(false);
});
window.addEventListener("pagehide", () => {
  if (pollTimer) clearTimeout(pollTimer);
});

if (state.sort === "random" && !state.seed) state.seed = newSeed();
syncControls();
void loadFolders().then(() => {
  if (!rootCount) roots.open();
});
void loadItems();
void loadMarks();
void poll();
