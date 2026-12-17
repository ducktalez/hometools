/** Organizer page — composition root (filters, grid, hover preview, player, folders). */
import "./organizer.css";
import "../styles/tags.css";
import "../styles/player.css";
import { installClipPreview, invalidateClip, syncClipPins, validClipMeta, type ClipMeta } from "../clipPreview";
import { api, type FolderEntry as ApiFolderEntry, type OrgItem, type Root, type Status } from "./api";
import { esc, fmtTime, folderOptions, parseFolderValue, type Icons } from "./format";
import {
  SORT_LABELS,
  SORTS,
  newSeed,
  parseFilters,
  serializeFilters,
  toItemQuery,
  withTag,
  withoutTag,
  type FilterState,
} from "./filters";
import { createGrid } from "./grid";
import { createPlayer } from "./player";
import { createRootsDialog } from "./roots";
import { groupVocabulary, parseTagRef, tagPillHtml, tagRef, TAG_KINDS, type TagVocab } from "../tags";
import "../styles/sidebar.css";
import { createSidebar } from "../sidebar/sidebar";
import { TAG_PREFIX, activeFolderId, folderSection, parseFolderNodeId, revealFolderIds, tagSection } from "./navSections";

interface OrgConfig {
  api: string;
  icons: Icons;
}

const POLL_BUSY_MS = 3000;
const POLL_IDLE_MS = 15000;
const POLL_KICK_MS = 600;
const THUMB_WAIT_POLLS = 5;
let thumbWait = 0;
const SEARCH_DEBOUNCE_MS = 250;

const cfg = JSON.parse(document.getElementById("org-config")?.textContent || "{}") as OrgConfig;
const icons = cfg.icons || {};
const app = document.getElementById("org-app") as HTMLElement;

app.innerHTML =
  '<header class="org-bar">' +
  '<button type="button" class="org-btn org-sb-toggle sidebar-toggle" title="Navigation ein-/ausblenden" aria-controls="org-sidebar" aria-expanded="false">' +
  (icons.sidebar || "") +
  "</button>" +
  '<h1 class="org-logo">Organizer</h1>' +
  '<input class="org-search" type="search" placeholder="Suchen…" aria-label="Suchen">' +
  '<select class="org-folder" aria-label="Ordner"></select>' +
  '<select class="org-min" aria-label="Mindestbewertung">' +
  '<option value="0">Alle Bewertungen</option>' +
  [1, 2, 3, 4, 5].map((n) => '<option value="' + n + '">ab ' + n + " Stern" + (n > 1 ? "e" : "") + "</option>").join("") +
  "</select>" +
  '<label class="org-check"><input type="checkbox" class="org-moments"> mit Momenten</label>' +
  '<div class="org-tagf">' +
  '<span class="org-tagf-pills"></span>' +
  '<input type="text" class="org-tagf-input" list="org-tagf-dl" maxlength="80" autocomplete="off" placeholder="Tag filtern…" aria-label="Tag-Filter">' +
  '<datalist id="org-tagf-dl"></datalist>' +
  '<button type="button" class="org-btn org-tagf-cloud-btn" aria-expanded="false" title="Alle Tags">' +
  icons.tag +
  "</button>" +
  "</div>" +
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
  '<div class="org-cloud" hidden></div>' +
  "</header>" +
  '<div class="ht-shell org-shell">' +
  '<aside class="ht-sidebar org-sidebar" id="org-sidebar" aria-label="Navigation"></aside>' +
  '<main class="org-main ht-content"><p class="org-count"></p><div class="org-grid-host"></div><p class="org-empty" hidden></p></main>' +
  "</div>";

const $ = <T extends HTMLElement>(sel: string) => app.querySelector<T>(sel) as T;
const searchEl = $<HTMLInputElement>(".org-search");
const folderEl = $<HTMLSelectElement>(".org-folder");
const minEl = $<HTMLSelectElement>(".org-min");
const momentsEl = $<HTMLInputElement>(".org-moments");
const tagPillsEl = $(".org-tagf-pills");
const tagInput = $<HTMLInputElement>(".org-tagf-input");
const tagDl = $("#org-tagf-dl");
const cloudBtn = $<HTMLButtonElement>(".org-tagf-cloud-btn");
const cloudEl = $(".org-cloud");
const sortEl = $<HTMLSelectElement>(".org-sort");
const shuffleBtn = $<HTMLButtonElement>(".org-shuffle");
const rootsBtn = $<HTMLButtonElement>(".org-roots-btn");
const statusEl = $(".org-status");
const countEl = $(".org-count");
const emptyEl = $(".org-empty");
const barEl = $(".org-bar");

let state: FilterState = parseFilters(location.search);
let items: OrgItem[] = [];
const byId = new Map<number, OrgItem>();
let rootCount = 0;
let loadToken = 0;
let vocab: TagVocab[] = [];
let navRoots: Root[] = [];
let navFolders: ApiFolderEntry[] = [];
const cloudOpen = new Set<string>();
const CLOUD_TOP = 12;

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
    const thumbMoved = byId.get(item.id)?.thumb_at !== item.thumb_at;
    replaceItem(item);
    grid.patchItems([item]);
    if (thumbMoved) kickPoll();
  },
  onTagsChanged: () => void loadTags(),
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
  renderTagFilter();
  sortEl.value = state.sort;
  shuffleBtn.hidden = state.sort !== "random";
  folderEl.value = state.root === null ? "" : state.root + ":" + state.folder;
  renderNav();
}

// -- nav sidebar (folder tree + tag filters) ----------------------------------

const nav = createSidebar({
  host: $("#org-sidebar"),
  shell: $(".org-shell"),
  scope: "organizer",
  icons: { chevron: icons.chevron || "", more: icons.dots || "", play: icons.play || "" },
  toggleBtn: $(".org-sb-toggle"),
  onSelect: (node) => {
    if (node.id.startsWith(TAG_PREFIX)) {
      const ref = node.id.slice(TAG_PREFIX.length);
      if (isSelected(ref)) removeTagFilter(ref);
      else addTagFilter(ref);
      return;
    }
    const v = parseFolderNodeId(node.id);
    if (v.root === state.root && v.folder === state.folder) return;
    state = { ...state, root: v.root, folder: v.folder };
    applyState();
  },
  onAction: (_sec, action) => {
    if (action === "roots") roots.open();
  },
});

function renderNav(): void {
  nav.setSections([folderSection(navRoots, navFolders, icons), tagSection(vocab, isSelected, icons)]);
  nav.setActive(activeFolderId(state), revealFolderIds(state));
}

// sticky sidebar below the (wrapping) toolbar
function syncBarHeight(): void {
  document.documentElement.style.setProperty("--ht-sb-top", barEl.offsetHeight + "px");
}
const barObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncBarHeight) : null;
if (barObserver) barObserver.observe(barEl);
syncBarHeight();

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
    navRoots = rs;
    navFolders = fs;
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

// -- tag filter + cloud ---------------------------------------------------------

function isSelected(ref: string): boolean {
  const key = ref.toLowerCase();
  return state.tags.some((t) => t.toLowerCase() === key);
}

function renderTagFilter(): void {
  tagPillsEl.innerHTML = state.tags
    .map((ref, i) => {
      const r = parseTagRef(ref);
      return '<span class="org-tagf-p" data-i="' + i + '">' + tagPillHtml({ kind: r.kind || "any", name: r.name }, icons, { remove: true }) + "</span>";
    })
    .join("");
  renderCloud();
}

function renderCloud(): void {
  if (cloudEl.hidden) return;
  const groups = groupVocabulary(vocab);
  cloudEl.innerHTML = groups.length
    ? groups
        .map((g) => {
          const all = cloudOpen.has(g.kind);
          const shown = all ? g.items : g.items.slice(0, CLOUD_TOP);
          const more = g.items.length - shown.length;
          return (
            '<div class="org-cloud-g"><span class="org-cloud-l">' +
            esc(g.label) +
            "</span>" +
            shown
              .map((v) => {
                const ref = tagRef(v.kind, v.name);
                return tagPillHtml(v, icons, { button: true, ref, cls: isSelected(ref) ? "sel" : "" });
              })
              .join("") +
            (more > 0 || all
              ? '<button type="button" class="org-cloud-more" data-kind="' + esc(g.kind) + '">' + (all ? "weniger" : "+" + more + " mehr") + "</button>"
              : "") +
            "</div>"
          );
        })
        .join("")
    : '<p class="org-cloud-empty">Noch keine Tags.</p>';
}

async function loadTags(): Promise<void> {
  try {
    vocab = await api.tags();
    tagDl.innerHTML = vocab
      .map(
        (v) =>
          '<option value="' +
          esc(tagRef(v.kind, v.name)) +
          '" label="' +
          esc(v.name + " · " + (TAG_KINDS[v.kind] || { label: v.kind }).label + " (" + v.count + ")") +
          '"></option>'
      )
      .join("");
    renderCloud();
    renderNav();
  } catch {
    /* keep old vocabulary */
  }
}

function addTagFilter(ref: string): void {
  const text = ref.trim();
  if (!text) return;
  state = withTag(state, text);
  applyState();
}

function removeTagFilter(ref: string): void {
  state = withoutTag(state, ref);
  applyState();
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

let forceRefresh = false;

/** Thumb frame changed: fetch new `thumb_rev` soon (job runs server-side). */
function kickPoll(): void {
  forceRefresh = true;
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, POLL_KICK_MS);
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
      if (scanDone || countsChanged || forceRefresh) await refreshFromServer(scanDone);
    }
    // keep fast polling until the regenerated thumb arrives
    if (forceRefresh) {
      forceRefresh = false;
      busy = true;
      thumbWait = THUMB_WAIT_POLLS;
    } else if (thumbWait > 0) {
      thumbWait--;
      busy = true;
      forceRefresh = true;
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
tagInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    const v = tagInput.value;
    tagInput.value = "";
    addTagFilter(v);
  } else if (e.key === "Backspace" && !tagInput.value && state.tags.length) {
    removeTagFilter(state.tags[state.tags.length - 1]);
  } else if (e.key === "Escape") tagInput.value = "";
});
// datalist pick: value equals a known ref -> apply at once
tagInput.addEventListener("input", () => {
  const v = tagInput.value;
  if (vocab.some((t) => tagRef(t.kind, t.name) === v)) {
    tagInput.value = "";
    addTagFilter(v);
  }
});
tagPillsEl.addEventListener("click", (e) => {
  const wrap = (e.target as HTMLElement).closest<HTMLElement>(".org-tagf-p");
  if (wrap && (e.target as HTMLElement).closest(".tag-x")) removeTagFilter(state.tags[Number(wrap.dataset.i)] || "");
});
cloudBtn.addEventListener("click", () => {
  cloudEl.hidden = !cloudEl.hidden;
  cloudBtn.setAttribute("aria-expanded", String(!cloudEl.hidden));
  cloudBtn.classList.toggle("on", !cloudEl.hidden);
  renderCloud();
});
cloudEl.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  const more = t.closest<HTMLElement>(".org-cloud-more");
  if (more) {
    const kind = more.dataset.kind || "";
    if (cloudOpen.has(kind)) cloudOpen.delete(kind);
    else cloudOpen.add(kind);
    return renderCloud();
  }
  const pill = t.closest<HTMLElement>("[data-ref]");
  if (!pill) return;
  const ref = pill.dataset.ref || "";
  if (isSelected(ref)) removeTagFilter(ref);
  else addTagFilter(ref);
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
window.addEventListener("pagehide", (e) => {
  if (pollTimer) clearTimeout(pollTimer);
  if (e.persisted) return; // bfcache: page may come back
  barObserver?.disconnect();
  nav.destroy();
});

if (state.sort === "random" && !state.seed) state.seed = newSeed();
syncControls();
void loadFolders().then(() => {
  if (!rootCount) roots.open();
});
void loadItems();
void loadTags();
void poll();
