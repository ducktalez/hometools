---
applyTo: "src/hometools/streaming/**"
---
# Streaming

## Core design rules

- **`MediaItem` is frozen.** Never mutate; create new instances.
- **`artist` is overloaded.** Audio: actual artist. Video: folder name. Handle empty strings.
- **`render_media_page()`** is the single HTML skeleton — never duplicate per media type.
- **API responses use `items` key** (not `tracks` or `videos`).

## Audio ↔ Video parity

Audio and video servers share ~80% of their code via `streaming/core/`.
When adding or changing a feature:

1. **Check if it belongs in `core/`.** Catalog query/sort/filter, sync logic,
   UI rendering, PWA support, thumbnail handling — all shared.
2. **If it's media-type-specific**, put it in `streaming/audio/` or
   `streaming/video/` but keep the interface consistent (same endpoint
   patterns, same response shapes).
3. **Never duplicate endpoints.** `/health`, `/manifest.json`, `/sw.js`,
   `/icon-*.png`, `/thumb` — these are generic. If both servers need it,
   it belongs in `core/server_factory.py`.

## Track lists: rows, buttons, columns

Architecture: `docs/architecture.md` §7. Rules:

- **New per-track action = one entry in `trackActions.ts::TRACK_ACTIONS`.**
  Never hand-write a row button, kebab entry or click branch.
- **Kebab always complete:** every row button also in kebab menu. "Layout"
  toggles only hide the direct button, never the menu entry.
- **Actions sit at right edge**, same order in detail and table view. Edit tools
  left of standard buttons.
- **Layout vs. Edit-Tools vs. Bibliothek:** pure UI/playback/user data =
  `display` (`displaySettings.ts`, menu "Layout"). Anything changing files or
  tags = `edit` (`editSettings.ts`), visible only in edit mode. Read-only library
  functions (rescan, duplicates) = block "Bibliothek", independent of edit mode.
- **New setting = one entry in `settingsRegistry.ts::SETTING_BLOCKS`.** No
  hand-written toggles in `_html.py`, no wiring per checkbox.
- **New column = one entry in `trackColumns.ts::TRACK_COLUMNS`** (header, cell,
  width, sort, picker, drag follow). Order = user choice, never rely on registry order.
- **Every track list = same base display** (folder, playlist, favorites, all
  titles, duplicates, search, offline): enter via `enterTrackListView`, render via
  `applyFilter` → `renderTracks` → `trackRowHtml`. Same filter bar (search, sort,
  "Filtern", "Spalten"), header, rows. View sets only title + items. No own row
  templates, no per-view option hiding/collapsing bar parts. Extra rows only via
  `leadingRows`. New list → extend `test_every_list_has_same_filter_bar`.
- **Row height constant:** edit mode must not shift rows. Row parts depend on
  `TrackLayout` only; new layout input → add to `layoutKey`.
- **Tag/BPM writes only via `metadataSave.ts`.**
- Size constants in `trackLayout.ts` and `styles/trackList.css` must match.

## Adding a new media type

1. `streaming/<type>/catalog.py` → `list[MediaItem]`
2. `streaming/<type>/sync.py` → delegate to `core.sync`
3. `streaming/<type>/server.py` → call `render_media_page()`
4. CLI in `cli.py`, config in `config.py`, tests in `tests/`

## Client caching contract

- **Service Worker** caches static assets (HTML/CSS/JS) and serves
  IndexedDB blobs for offline media playback.
- **API responses** are NOT cached by the Service Worker — always fresh.
- **Thumbnails** are served from the shadow cache directory on disk.
  Cache-busting is handled by MTime comparison in the background worker.
- When changing API response shapes, the Service Worker and frontend JS
  must both be updated (SW in `server_utils/_pwa.py`, frontend in `core/webui/src`).

## Catalog caching — stale-while-revalidate (IMPORTANT — recurring bug area)

**Problem (occurred multiple times):** Every page reload triggered a full
catalog fetch from the server because the HTML `initial-data` is always
rendered with an empty list and `loadInitialCatalog()` always called
`fetch(API_PATH, { cache: 'no-store' })`.

**Correct behavior:**
1. `loadInitialCatalog()` reads from `localStorage` first (`_loadCatalogCache()`).
2. If a fresh snapshot is found (< 5 min old), it is displayed **immediately**
   without any loading spinner or network request.
3. A silent background fetch verifies against the server; `allItems` and
   `localStorage` are updated if the item count differs.
4. Only when no localStorage snapshot exists does the function fetch normally
   (showing a loading spinner).

**Rules — never break these:**
- `_saveCatalogCache(allItems)` must be called after every successful
  catalog fetch: in `loadInitialCatalog()`, `scheduleBackgroundRefresh()`,
  and `_refreshPoll()`.
- `_clearCatalogCache()` must be called at the start of `refreshCatalog()`
  (user-triggered explicit refresh) so the next load fetches fresh data.
  Also clear `locallyDeletedPaths` in place (`clearLocallyDeleted()`) in `refreshCatalog()` so the user
  gets the real server state.
- The cache key is `'ht-catalog-' + API_PATH.replace(/\W+/g, '_')` — unique
  per server (audio ≠ video).
- Max age is `_CATALOG_MAX_AGE_MS = 5 * 60 * 1000` (5 minutes).
- All localStorage access is wrapped in try/catch (`QuotaExceededError`
  for large libraries, private-mode restrictions).
- **Client-side mutation tracking (`removedItems.ts::locallyDeletedPaths`, one shared object):** After a
  successful `POST /delete`, the relative path is added to `locallyDeletedPaths`
  (an object used as a Set). Every background/silent fetch passes its result
  through `_applyLocalMutations(items)` which filters these paths out, so
  deleted items never reappear before the server has rescanned.
  Confirmed deletions (server no longer returns them) are pruned automatically.
- **Fresh fetch on folder navigation (`_triggerSilentRefresh()`):** Called by
  `navigateInto()` and the file-card click handler instead of the old
  `forceBackgroundRefresh()`. It always fetches with `cache: 'no-store'`,
  applies `_applyLocalMutations`, and re-renders only when something changed.
  A `_silentRefreshInFlight` flag prevents concurrent fetches.
- Tests: `tests/test_streaming_player_ui.py::TestCatalogLocalStorageCache`
  — run after any change to `loadInitialCatalog`, `scheduleBackgroundRefresh`,
  `_refreshPoll`, or `refreshCatalog`.

## Channel streaming (Fernsehsender)

Architecture: `docs/architecture.md` §5. Rules:

- **One persistent encoder per session, fed raw frames by Python clock**
  (`playout.py`). Never per-item encoders, concat demuxer or ffmpeg-written
  `live.m3u8` (old approaches — gaps, restarts, rejected).
- **Raw encoder inputs need `-probesize 32 -analyzeduration 0`** — otherwise
  ffmpeg deadlocks probing pipes. Keep `individual_header_trailer 0` on the
  segment muxer (else CC errors at segment joins).
- **Every tick emits exactly 1 frame + 1 audio chunk** (filler if source not
  ready) — never skip, A/V sync depends on it.
- **Never block `_loop`:** ffprobe/timeline/decoder start in prefetch thread.
- **Encode only with viewers** (`touch()` from `/live.m3u8`); timeline keeps
  running virtually. No ffmpeg at server startup.
- **Encoder argv changes → `tests/test_channel.py`** incl. ffmpeg integration test.

## Organizer

Architecture: `docs/architecture.md` §5a. Rules:

- **Own state, separate from video server:** SQLite `store.py` is source of
  truth; generated media only under `get_organizer_state_dir()/media`. Never
  write into source folders except `file_rating.py` (best-effort, mtime kept).
- **No full video copies in cache.** Cache = small artefacts (thumb, preview
  clip). Stream via `build_video_response(..., cache=False)`.
- **All generation via `GenerationQueue`** (`jobs.py`), never inline in a
  request. Missing thumb/preview → 404 + `prioritize`, client retries.
- **Scanner never blocks startup** (background thread); relink moved files via
  fingerprint before treating them as new (keeps rating/moments).
- **Reuse core:** thumbnails `thumbnailer.py`, hover clips `preview_clip.py`
  + `clipPreview.ts`, streaming `video_serve.py` — extend those, don't fork.
- **Store/API changes → `tests/test_organizer.py`**; UI helpers →
  `webui/test/organizer.test.ts`.
