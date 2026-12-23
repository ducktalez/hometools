# hometools – Architecture Reference

> Framework overview for developers and AI assistants.
> Behavioral rules: `.github/copilot-instructions.md` + `.github/instructions/*.instructions.md`.
> Open tasks: `docs/IMPLEMENTATION_PLAN.md`.

---

## 1. What is hometools?

CLI tool collection + two local FastAPI **streaming servers** (audio &
video) sharing one core, a live "TV channel" server (§5), a media organizer
(§5a), plus a dark-theme PWA UI and native clients.

``
Input:  media library on disk (audio/video files, optional NAS mount)
Output: browsable/streamable catalog via REST API + generated web UI
``

---

## 2. Module overview

``
src/hometools/
├── cli.py                    # entry point (`hometools` console script)
├── config.py                 # HOMETOOLS_* env vars, single source of paths/ports
├── audio/, video/             # standalone file CLI tools (sanitize, metadata,
│                              #   compare, merger, silence, organizer)
├── streaming/
│   ├── core/                 # shared by audio+video servers (~80%)
│   │   ├── models.py         # MediaItem, build_*_index, sort_items
│   │   ├── catalog cache     # IndexCache — GET/refresh, TTL
│   │   ├── media_overrides.py, playlists.py, smart_playlists.py
│   │   ├── issue_registry.py, episode_gaps.py, library_scan.py
│   │   ├── thumbnailer.py, waveform.py, remux.py
│   │   ├── bpm_hints.py, openapi_schema.py
│   │   ├── server_factory.py # register_* shared routes: health, PWA, progress, shortcuts, playlists, folder-order, todos, audit list, reveal, delete-file, index list/refresh/status, thumb
│   │   └── server_utils/     # HTML skeleton, PWA, SVG icons, static serving (Python)
│   │   └── webui/            # Vite/TypeScript player UI source (built to core/static/)
│   ├── audio/                # catalog.py, server.py, sync.py (thin wrapper)
│   ├── video/                 # catalog.py, server.py, sync.py (thin wrapper)
│   ├── channel/               # live HLS "TV channel" server (own architecture, §5)
│   └── organizer/             # video collection organizer (own SQLite state, §5a)
└── clients/                   # native apps consuming the JSON API
    └── androidtv/              # Kotlin + Compose for TV + Media3 (active)
``

---

## 3. Core concepts

- **`MediaItem`** (`streaming/core/models.py`) — frozen dataclass, the single
  item shape shared by audio+video. Never mutated; every transform returns a
  new instance. Fields: `relative_path`, `title`, `artist` (video: folder
  name), `season`/`episode`, `language`/`subtitle_language`, `genre`,
  `rating`, `duration`, `bitrate`, `file_size`, `mtime`, `intro_start/end`,
  `bpm`. All API responses expose items under `"items"`.
- **Index cache** — catalog build is expensive (filesystem scan + ffprobe),
  so each server keeps an in-memory + on-disk (`indexes/`) snapshot with a
  TTL (`HOMETOOLS_STREAM_INDEX_CACHE_TTL`). Only `POST /refresh` forces a
  full rebuild. Delete/move/rename patch the served items at once
  (`IndexCache.remove_item` / `move_item`), also over a running build.
- **Shadow cache (`.hometools-cache/`, `HOMETOOLS_CACHE_DIR`)** — mirrors the
  library layout for every *generated* artefact (thumbnails, waveforms,
  faststart/remux MP4s, index snapshots, issues, logs). Original media files
  are never touched; invalidation is mtime-based.
- **`#ht-config` bridge** — `_html.py` embeds one JSON blob (`CFG`) per page;
  the TS app reads config/API paths/icons from it (`config.ts`) instead of
  Python string-interpolating values; `app.ts` derives every `*_API_PATH`
  from `cfg.apiPath` (see §7).
- **Issue pipeline** — background scans/servers feed warnings into
  `issue_registry.py` (`issues/open_issues.json` + append-only event log);
  bundled into `todos`, exposed for monitoring/CLI only, never in the
  browser UI.
- **Tags** (`streaming/core/tags.py` + `webui/src/tags.ts`) — storage-agnostic
  tag model: `Tag(kind, name, source, rating, effective, count, scene_rating)`. Derived tags come
  from pluggable providers (`TagResolver.register`; defaults: `folder` = every
  path segment, `type` = Video/Audio/Bild, `mark` = moment marks), never stored;
  `manual` tags + ratings are stored by the consumer. Ratings = percent `0..100`
  (`RATING_SCALE` 5 stars in UI/API, other scales via `scale`; `pct_to_stars`
  half up), per voter (fixed `local`; several voters → rounded mean).
  `effective_rating`: explicit item rating 0 = veto (inactive, filters/vocabulary
  skip); else max of explicit item rating + best scene (mark) rating; none = 60
  (3/5). Mark rated 0 on a moment = occurrence dropped. `best_rating(tags, refs)`
  = ranking key for "best items for X". Refs `kind:name` (no known kind prefix =
  any kind), filters AND (`matches_all`). TS side: pills + star bar, kind groups,
  card line (confirmed = rated >= 4/5). Used by the organizer (§5a); audio/video servers planned.

---

## 4. Request lifecycle (audio/video server)

``
startup            → mount static assets, load cached index if fresh, start
                      background thumbnail/waveform generation (daemon threads)
GET /               → render_media_page() (HTML skeleton + #ht-config + JS)
GET /api/.../items  → IndexCache (rebuild only if stale/missing/forced)
GET /thumb          → shadow cache lookup → background-generate if missing
                      (video: size=sprite → sprite sheet; GET /api/video/sprites → meta;
                       webui/src/hoverPreview.ts cycles frames on `[data-preview-path]` hover)
GET /video/stream   → direct file, or faststart/remux cache, or live fallback
POST /refresh       → IndexCache.invalidate() → full rebuild
``

Client side: `localStorage` catalog cache (stale-while-revalidate, 5 min) →
instant render → silent background fetch reconciles → Service Worker caches
static assets only (never API responses) → IndexedDB stores offline blobs.

---

## 5. Channel server (different architecture)

Third server (`serve-channel`, :8012): TV-like live HLS stream from video +
audio library. Fire & forget — viewer joins "what runs now", not the start.

``
channel.yaml → program.py (ChannelConfig: rotating sources, shuffle/sequential, block)
             → timeline.py (Timeline: wall-clock plan, 6 h horizon, persisted
                            <cache>/channel/timeline.json; runs virtually w/o viewers)
             → probe.py   (ProbeCache: ffprobe JSON, <cache>/channel/probe_cache.json)
             → playout.py (Playout: master clock + ItemSource decoders + 1 encoder)
             → encoder.py (ffmpeg argv: decoders, cover still, playout encoder)
             → server.py  (FastAPI + page; webui bundle src/channel/)
``

- **Playout (like a TV playout server):** per item, `ItemSource` runs ffmpeg
  *decoders* normalizing to raw `yuv420p` WxH@25 fps (`-s`
  `HOMETOOLS_CHANNEL_RESOLUTION`, letterboxed) + `s16le` 48 kHz stereo.
  Python master clock (`Playout._loop`) pushes exactly 1 frame + 40 ms audio
  per tick into **one persistent encoder** (video via stdin, audio via local
  TCP) → one continuous H.264/AAC stream, no per-item restarts, no
  discontinuities. Missing input → filler (last frame + silence), A/V stays
  in sync. Audio-only items → cover still (or solid frame).
- **Segments:** encoder `-f segment` (2 s, `individual_header_trailer 0`)
  into `<cache>/channel/live/<session>/`; CSV list on stdout → Python builds
  the sliding `live.m3u8` (+ `PROGRAM-DATE-TIME` = `t0 + start`).
- **Clock:** stream time = wall time since `t0`; encoder runs ~6.5 s ahead,
  so a player 3 segments behind the edge shows wall "now". Next item
  prefetched 5 s before end in a background thread.
- **Viewer-driven:** `/live.m3u8` calls `touch()`; no request for
  `HOMETOOLS_CHANNEL_IDLE_TIMEOUT` → processes killed, session folder deleted.
  Timeline keeps running virtually; new session tunes into `locate(now)`.
- **Endpoints:** `/` (player page, hls.js light, no seek bar), `/live.m3u8`
  (also VLC/TV), `/seg/{session}/{name}`, `/api/channel/now?t=` (now + next),
  `/sw.js` (kill switch for stale service workers on that origin), `/health`.

---

## 5a. Media organizer (different architecture)

Fourth server (`serve-organizer`, :8013): YouTube-style overview of arbitrary
video folders (not the video library). Folders = one pool; folders only filter.

``
roots (--dir / HOMETOOLS_ORGANIZER_DIRS / UI) → store.py (SQLite
        <cache>/organizer/organizer.db: roots, items, moments,
        item_tags, tag_ratings)
      → scanner.py (background walk; fingerprint.py = size + head/tail hash
                     → moved/renamed files relink, keep rating/moments)
      → jobs.py   (GenerationQueue: 1 worker, priority visible > background,
                    thumb via core thumbnailer, hover clip via core
                    preview_clip; RatingSync worker)
      → file_rating.py (best-effort rating into file tags, mtime preserved)
      → server.py (FastAPI + page; webui bundle src/organizer/)
``

- **State:** DB = source of truth (rating 0–5, moments). Moment = `t` + free
  marks (`moment_marks`, repeatable per video, case-insensitive dedupe per moment)
  + optional note (DB col `label`, API `note`) + flag `is_thumb`: exactly one
  per video while it has moments (first moment auto-thumb; deleting thumb →
  earliest takes over; only movable, not unsettable; losing flag + empty →
  moment dropped). New moment within `MERGE_WINDOW` (2 s) merges into nearest.
  Migration v4: `thumb_at` → thumb moment; v5: old "best scene" → thumb
  (`is_best` col unused). `items.thumb_at` in API derived from thumb moment.
  v7: moment `length` (s, 0 = point, span `t..t+length`) + `is_intro` (max one
  per video, auto-skip in player); items `sprite_rev`/`sprite_fail` reset.
  Generated media under `<cache>/organizer/media/<root_id>/<rel>.*`
  (`thumb-lg.jpg`, `preview.mp4/.json`) — small artefacts only, never full
  video copies (stream = original direct / live remux pipe, `cache=False`).
  Startup sweep `jobs.py::cleanup_media_dir` drops `.tmp` partials + legacy
  faststart/remux copies. Source folders
  are never written to, except the opt-in rating tag write.
- **Thumbnail frame:** thumb moment > 20 % of duration
  (`server.py::_thumb_watch` regenerates only if effective frame changed).
- **Marks:** `GET /api/organizer/marks` = vocabulary `[{name, count, items}]`
  (moment editor autocomplete); `q` also matches marks, notes, manual tags.
- **Tags:** core tags (§3) via `store.py::_RESOLVER`; migration v6 adds
  `item_tags` (manual); v8 replaces `tag_votes` by `tag_ratings` (pct, +1 → 80,
  −1 → 0) + `moment_marks.rating` (scene rating per mark, kept across mark edits).
  Every item carries `tags`; moment add/patch/delete responses too; moments carry
  `mark_ratings` (explicit only). `GET /api/organizer/tags` = vocabulary
  `[{kind, name, count}]`; `POST/DELETE items/{id}/tags` (manual, max 50),
  `PUT items/{id}/tags/rating` + `PUT moments/{mid}/marks/rating`
  (`{kind?, name, rating: stars|null, scale=5}`; null = reset to default).
  Items filter `?tag=` repeatable (AND, in Python); legacy `?mark=X` = `mark:X`;
  `sort=tag_rating` = `best_rating` over filter refs (all tags without filter).
- **Prioritizing:** grid reports visible cards (`POST /api/organizer/prioritize`);
  missing thumb/preview request → 404 + prioritized.
- **Hover preview clip:** `core/preview_clip.py` = one ffmpeg call, N inputs
  (`-noaccurate_seek -ss/-t`), 10 × 1.6 s segments over 5–95 % of the file,
  480 px, muted H.264, keyframe per segment; meta `{seg_len, starts, count}`.
- **Scrub sprites:** job kind `sprite` (`jobs.py::_make_sprite`, core
  `thumbnailer.generate_sprite_sheet`), background prio low, player open →
  `prioritize_sprite`. `GET items/{id}/sprites` = meta + url (404 + prioritize
  while missing; UI retries), image `/organizer/sprite/{id}`.
- **Endpoints:** `/`, `/sw.js` (kill switch), `/health`,
  `/api/organizer/{items,items/{id},items/{id}/rating|thumbnail|preview|sprites|moments,
  items/{id}/tags[/rating],moments/{mid}[/marks/rating],marks,tags,roots,folders,scan,status,prioritize}`,
  `/organizer/thumb/{id}`, `/organizer/preview/{id}`, `/organizer/sprite/{id}`, `/organizer/stream/{id}`
  (`core/video_serve.py::build_video_response(cache=False)`, shared with video server).
- **UI:** flat grid (chunked render), hover clip preview (looping muted
  `<video>`, mouse X jumps to segment, segment ticks; `webui/src/clipPreview.ts`);
  click/drag on segment ticks selects segments (session only) → clip pins and
  loops only those; double-click on ticks selects all / clears all; hovering a tick
  opens a bubble (clip freezes on segment-middle frame) → image button (hover hint "Als Thumbnail") sets
  thumb moment (`tickAction` option); `Space` pins whole clip; pins compare side by side (max 6,
  oldest evicted, offscreen paused, survive re-render via `syncClipPins`), `Esc` unpins all.
  Player (`player.ts`) modes: default "float" = in-page window (`position: fixed` on body, drag via
  head, width via corner grip, rect clamped + stored in localStorage `hometools.organizer.float`;
  player keys only while window active = last pointerdown inside, else grid/clip keys); "pip" button =
  Document Picture-in-Picture window (Chromium desktop, secure context; styles copied, keydown on PiP
  document, closing window closes player); "inline" button = clicked card expands 2x2 (`grid.expand`,
  `grid-auto-flow: dense` reflow, FLIP animation), box moved into card; `F` toggles float/overlay.
  Player = composition of core player blocks (§7 "Core player"): control bar
  (volume key `hometools.organizer.volume`, fullscreen of box / dblclick, intro-skip
  toggle), seekbar (drag-seek, hover time + sprite frame from `items/{id}/sprites`),
  moment lane (bubbles = marks/note text only, no icon, display only, raised 40 px above
  track; rows max 3; new moment = bar; marks/stems pointer-transparent → seekbar seeks/scrubs
  normally, hover detected by time (`hitMoment`) → WYSIWYG lollipops: 1px stem at exact time,
  head at its outer edge (start head right of stem, end head left; flip on overlap/edge).
  Drag only at the stem part above the track (`.ht-mom-hit`): start stem → start (span: end
  fixed; point moves), end stem or grip in start pill → end (extends point moments). Start head = pill (time, click → editor); end head
  same size, span opacity, end time; span moments = wide bar), chip row below timeline ("Moment" add pill left; chip click seeks +
  edit tab; mark select left of chips = focus: only that mark's scenes, best rated first, chip
  shows its stars), editor inside box (works in PiP): mark pills (+ scene stars, same star again =
  reset) + datalist, note,
  "Ende hier" (length = now − t), thumb (set only), intro toggle, delete.
  `data-mid` links mark ↔ bubble ↔ chip (`.hl`), playing moment `.active`.
  New moment (`M`/pill, merge ≤ 2 s) opens editor. Player starts at thumb moment;
  intro moment auto-skipped (toggle global). Keys `M`, `T` thumbnail, `N`/`P`, Esc. Tag row
  under player head: all tags as pills (inactive greyed) with star bar (unrated = dim default
  3/5; same star again = reset) + ban toggle (veto), `x` for manual,
  input + datalist adds manual tags (comma-separated). Cards show confirmed tags (rated >= 4/5)
  as subtle line; sort "Tag-Bewertung". Roots dialog, filter state in URL (`tag=` repeatable): tag filter = pills +
  input (datalist of `kind:name`, Enter, Backspace removes last) + toggleable tag cloud
  grouped by kind (top 12, "mehr").

---

## 6. Native clients

Thin REST clients over the same API — no business logic duplicated.
Read/playback subset only (`items`, `continue`, `metadata`, `progress`,
`intro`, `/video/stream`, `/thumb`); admin writes (rating/tag/move/delete/
playlists) stay web-only. Contract = `clients/shared/openapi/*.json`
(`hometools export-openapi`) + live `/openapi.json`/`/docs`.

Android TV (`clients/androidtv/`): Kotlin + Jetpack Compose for TV +
Media3/ExoPlayer, three screens (setup → browse → player), data layer
mirrors `MediaItem.to_dict()`.

---

## 7. Web UI (Vite/TypeScript)

All player JS/CSS is real TypeScript/CSS in `streaming/core/webui/` (Vite),
built to `core/static/` and served at `/static` by `server_utils/_static.py`.
Python only renders the HTML skeleton (`_html.py`), PWA files and SVG icons.
Details + usage: `webui/README.md`.

- **Entry:** `src/main.ts` (CSS imports, click guard, hover preview) calls
  `startApp()` in `src/app.ts`, the composition root: reads `#ht-config`
  (`config.ts::readConfig`), builds the `create*Wiring` factories and hands
  them thunk-style deps (late-bound, so cross-wiring cycles resolve per call).
- **API URLs:** `apiPaths.ts` = single endpoint map. `app.ts` calls
  `initApiPaths(apiPath)` once; modules import `apiUrl(key)` directly, no path
  fields in cfg/hook interfaces (library ops, rating, edit modal, inline edit,
  folder order, reveal).
- **Wiring factories** (`*Wiring.ts`): `playlistWiring`, `folderWiring`,
  `searchFilterWiring`, `trackRenderWiring`, `libraryWiring`, `catalogWiring`,
  `playbackWiring`. `cfg` = eager constants; `deps` = callbacks resolved per
  call. Factories must not call into deps during construction (use `start()`).
- **State:** `playbackState.ts::createPlaybackState` (`_pb` in `app.ts`: items,
  index, path, shuffle/repeat, queue, playlists, favorites), exposed as
  `window.htState` (`stateBridge.ts`); `dom.ts` (DOM refs), `viewState.ts`
  (persisted filter/view state). `window.originalTitle` is the only other
  window global (`globals.d.ts`).
- **Feature modules:** one file per concern (`queue.ts`, `filterChain.ts`,
  `folderContents.ts`, `viewLocation.ts` (pure location model for header breadcrumb), `trackRows.ts`, `router.ts`, `navHistory.ts` (header back/forward buttons), `offlineDb.ts`, ...);
  pure ones take explicit params. `offlineDb.ts` name/version = contract with
  the SW in `_pwa.py`.
- **Track lists (one architecture for folder, playlist, favorites, duplicates,
  search, offline; audio + video; detail + table view):**
  `trackLayout.ts::trackLayout()` computes one `TrackLayout` (visible columns,
  buttons, editable parts, grid template) from settings, edit mode, view mode
  and width. Row template `trackRows.ts::trackRowHtml`, table header, render
  guard and windowed renderer (`trackRenderWindow.ts`) all read only that object.
  Every view: `viewEntry.ts::enterTrackListView` → `applyFilter` → `renderTracks`,
  same filter bar. Search adds folder hits on top (`leadingRows`).
  - `trackActions.ts::TRACK_ACTIONS` = action registry: row buttons (right edge),
    kebab menu and click handling (`[data-act]`, `trackListDelegation.ts`).
    `display` actions always in kebab, as row button if switched on; `edit`
    actions only in edit mode, own kebab section.
  - `trackColumns.ts::TRACK_COLUMNS` = column registry: header, cells, widths,
    sort, picker (`columnPicker.ts`, button "Spalten" in filter bar). Choice +
    order = ID list in `localStorage['ht-columns']`; reorder by dragging table
    header or picker grip (`columnDrag.ts`). Detail view: only `folder` so far.
    Narrow list drops columns by `prio`; below 720 px kebab only.
  - `metadataSave.ts` = only write path for tags/BPM (edit modal, inline cells,
    BPM menu); patches all lists copy-on-write with values stored by server.
- **Header pills "Layout" / "Tools"** (independent; text = menu, dot = on/off):
  - Layout: dot = all direct row buttons, last segment = view toggle. State
    `displaySettings.ts` (`ht-display`; `active` = master, single choices kept).
  - Tools: dot = edit mode. Menu blocks "Bibliothek" (rescan, duplicate list,
    mark duplicates; no edit mode needed) and "Edit-Tools" (changes files).
    State `editSettings.ts` (`ht-tools`).
  - `settingsRegistry.ts::SETTING_BLOCKS` = all menu entries (label, storage,
    parent, availability); `toolsPanel.ts` = open/close, pill dots, apply.
- **View refresh:** after any catalog change (delete, move, gone track,
  background/manual refresh) call `viewRefresh.ts::refreshCurrentView` (app:
  `_refreshView`), never `showFolderView()`. Recomputes items of the open view
  (folder, playlist, favorites, duplicates, all titles, search), keeps view,
  playing index and scroll position.
- **Removed tracks:** deleted/moved/gone files stay in the open list as
  unplayable placeholder rows ("gelöscht" / "verschoben") until it is loaded
  again (list reopened, catalog refresh, page reload). `removedItems.ts`:
  rendered only, never in `playlistItems`/`filteredItems`; also owns the
  `locallyDeletedPaths` marks that filter stale catalog responses.
- **Icons:** `_svg.py` (`SVG_*`) is the single source; `_html.py` puts them in
  `#ht-config.icons` (key = suffix, e.g. `PLAY`, `FLAG_DE`). Inline-only icons
  stay in `app.ts` (`IC_*`).
- **Core player** (`src/player/`, CSS `styles/player.css`, classes `ht-pl-*`/`ht-mom-*`):
  building blocks, each `*Html()` markup + `create*()` wiring with `destroy()`,
  no `document` listeners (PiP-safe): `time.ts` (fmt/esc/seekFraction),
  `seekbar.ts` (progress, drag-seek, marks + waveform slot, buffered layer
  `setBuffered`), `buffered.ts` (pure: `media.buffered` -> fraction spans,
  split at playhead; also drives audio/video canvas bar via `waveform.ts`
  hook `bufferedSpans`), `scrubPreview.ts`
  (hover time + sprite frame), `controls.ts` (play/time/volume/fullscreen,
  caps), `introSkip.ts` (auto-skip, toggle `hometools.player.introSkip`),
  `moments/model.ts` (pure: spans, `dragPin`, `activeMoment`, bubble layout,
  `introSkipTarget`), `moments/lane.ts` (bubbles/lollipop pins/chips),
  `moments/editor.ts`. Moment I/O via `MomentActions{patch, remove, seek}`.
  Audio/video player bar (shared `_html.py` markup): `#progress-track` =
  core seekbar (`timeline.ts`, `keyStep` = focusable slider) + scrub
  (`spritePreview.ts`, video sprites via `<api>/sprites`, audio time only) +
  waveform canvas in `.ht-pl-wave` (`waveform.ts`, `.has-wave` hides seekbar
  fill); transport buttons stay own (`playerControls.ts`). Moments: organizer
  only; channel not migrated (live only).
- **CSS:** `src/styles/*.css`, one stylesheet linked by `_static.py`.
- **Nav sidebar** (generic, `src/sidebar/` + `styles/sidebar.css`): Explorer/Spotify-style
  left tree, content right. `model.ts` (pure: `SidebarNode`/`SidebarSection`,
  persistence `ht-sidebar-<scope>`, `buildPathTree`), `html.ts` (pure ARIA tree
  markup, `data-sb-*` delegation), `sidebar.ts::createSidebar` (controller:
  lazy children, roving tabindex/keys, layout classes on shell, `destroy()`).
  Layout: `.ht-shell` > `.ht-sidebar` + `.ht-content`; viewport >= 900px docked
  + collapsible (persisted), narrower = off-canvas drawer (z 55, below modals).
  Consumers only build sections + map callbacks onto existing view actions:
  player `navSidebarWiring.ts` (Mediathek/Playlists/Ordner; active node from
  `router.ts` hook `onChange`; docked hides root tools row + playlist cards via
  `FolderViewHooks.sidebarDocked`), organizer `organizer/navSections.ts`
  (folder tree + tags as toggle filters, synced with header selects).
- **Tests:** `webui/test/*.test.ts` (vitest, `npm test`; pytest wrapper
  `tests/test_webui_unit.py`). Typecheck: `npm run typecheck`.

---
## 8. Feature location index

Quick "where does X live" lookup — one line each, grouped by area.

**UI/rendering** (`server_utils/`): header `<header>` (`_html.py`, 3 zones
`.hdr-nav` (hist back/fwd, Home, `>` up) | `.breadcrumb` (address bar) |
`.hdr-actions` (Layout pill incl. view-toggle, Tools pill, Suche; phone: address bar + search in 2nd row); identical in every view, audio+video;
`rootLabel` from `#ht-config`; no unicode icons) · location model
`viewLocation.ts::buildLocation` → `breadcrumb.ts::renderBreadcrumb` ·
header state: `applyHeaderState()` (`viewEntry.ts`) is the
ONLY writer of header controls; the two view entry points
`enterTrackListView()` / `enterFolderGridView()` delegate to it, so every
view shows the same controls (incl. global search) and differs only in
content/enabled state · **view hierarchy / audio-video boundary**: L1 header
= shared core; L4 player = shared building blocks (`webui/src/player/`), layout per media,
see §7 "Core player" · kebab menu `_openCtxMenu()`
(`ctxMenu.ts`) · playlists `playlists.py` +
`playlistWiring.ts` · smart playlists `smart_playlists.py` +
`smartPlaylist.ts` · queue `queue.ts` · track row/table: layout `trackLayout.ts`,
row HTML `trackRows.ts`, actions `trackActions.ts`, columns `trackColumns.ts` +
`columnPicker.ts` + `columnDrag.ts`, view switch + header `trackViewMode.ts`, CSS
`styles/trackList.css` + `styles/tableView.css` · pills + menus Layout/Tools
(`_html.py::_pill_html`/`_menu_html`): entries `settingsRegistry.ts`, wiring
`toolsPanel.ts`, state `displaySettings.ts` (`ht-display`) + `editSettings.ts` (`ht-tools`) · edit modal (tags, BPM, rating, filename)
`editModal.ts` · tag/BPM write client `metadataSave.ts`, server
`POST /api/audio/metadata/edit` (`audio/metadata.py`, audit + undo) ·
"Hinzugefügt" timestamp `core/added_at.py` (`<cache>/added_at/<media>.json`) · duplicate detection `dupeUtils.ts`,
list + panel `dupePanel.ts` (`DUPLICATES_ID`, URL `?view=duplicates` via `router.ts`) ·
in-place refresh of the open view `viewRefresh.ts` · removed-track placeholders `removedItems.ts` · file mover
`POST /api/audio/move-file` · file rename `POST /api/audio/rename-file`
(same folder, extension fixed, audit `file_rename` + undo) · table inline edit
(tools mode, audio) `inlineEdit.ts` + `trackListDelegation.ts::isSlowSecondClick`:
cells locked, Explorer-style slow second click on selected row unlocks; column
`Dateiname` (joins automatically in edit mode) = rename, all others = tag write · windowed rendering `trackRenderWindow.ts` ·
catalog cache `localStorage` (`webui/src/catalogCache.ts`, TTL `CATALOG_MAX_AGE_MS`) · skip-intro
`GET/POST/DELETE /api/video/intro` · video extra folders (outside library;
virtual top-level folder `<alias>/…`, stored `<cache>/extra_folders/video.json`)
`core/extra_folders.py` + `GET/POST/DELETE /api/video/folders` +
`video/catalog.py::_collect_video_entries` + `resolve_video_path_extra` +
tools-row buttons `rootCards.ts` / `extraFolders.ts` (no YAML overrides
for extra folders) · root cards (folder/favorites/playlist) share one layout:
`cardCoverHtml` + `countLabel(n, itemNoun)` `folderCards.ts`, `.card-cover`/`.card-cover-play`/`.card-kebab`
`styles/playlistCards.css`; playlists/favorites marked by accent-tinted cover tile (`.playlist-folder-icon`) · BPM `audio/metadata.py` +
`audio/bpm.py` + `bpm_hints.py` + `metricPill.ts` · video hover preview
(sprite frames on thumbnail hover) `webui/src/hoverPreview.ts` +
`thumbnailer.generate_sprite_sheet` + `GET /api/video/sprites` · nav sidebar (left tree, content right) generic
`webui/src/sidebar/{model,html,sidebar}.ts` + `styles/sidebar.css`, player
`navSidebarWiring.ts` (wired `app.ts`, `router.ts` `onChange`), shell
`_html.py` (`#ht-shell`/`#nav-sidebar`/`#ht-content`, toggle `#sidebar-toggle`,
icon `SVG_SIDEBAR`), tests `webui/test/sidebar.test.ts`, `navSidebar.test.ts`.

**Backend features**: missing-episodes board `episode_gaps.py` +
`GET /api/video/board` + `/board` · library scan `library_scan.py` +
`hometools scan-library` · issue dashboard `issue_registry.py` +
`hometools stream-dashboard` · waveform `waveform.py` +
`GET /api/audio/waveform` · remux/faststart `remux.py` +
`GET /video/stream`.

**Channel (TV)** (`streaming/channel/`, §5): program config `program.py` +
`channel.example.yaml` · plan `timeline.py` · probe cache `probe.py` · ffmpeg
argv `encoder.py` · playout session/playlist `playout.py` · app `server.py` · page
bundle `webui/src/channel/` (`main.ts`, `epg.ts`) built by
`vite.channel.config.ts` → `static/.vite/channel-manifest.json` →
`_static.py::get_channel_bundle_tags` · tests `tests/test_channel.py`,
`webui/test/channelEpg.test.ts`.

**Organizer** (`streaming/organizer/`, §5a): DB `store.py` · scan
`scanner.py` + `fingerprint.py` · generation/rating workers `jobs.py` · tag
write `file_rating.py` · app `server.py` · config `config.py::get_organizer_*`
· shared stream response `core/video_serve.py` · hover clips
`core/preview_clip.py` + `webui/src/clipPreview.ts` (generic: selector/keyOf/load) · page bundle
`webui/src/organizer/` (`main.ts`, `grid.ts`, `player.ts`, `roots.ts`,
`filters.ts`, `format.ts`, `api.ts`, `navSections.ts` = nav sidebar folder tree + tag filters) built by `vite.organizer.config.ts` →
`static/.vite/organizer-manifest.json` → `_static.py::get_organizer_bundle_tags`
· `serve-all` starts it when dirs configured or DB exists · tests
`tests/test_organizer.py`, `webui/test/organizer.test.ts`,
`webui/test/clipPreview.test.ts`.

**Core player** (§7): `webui/src/player/` (`time`, `seekbar`, `buffered`, `scrubPreview`,
`controls`, `introSkip`, `moments/{model,lane,editor}`) + `styles/player.css`
(imported by `main.ts` + organizer) · audio/video player bar on core blocks:
seekbar `timeline.ts`, scrub `spritePreview.ts` (`GET /api/video/sprites`),
waveform slot `waveform.ts` (`GET /api/audio/waveform`) · tests
`webui/test/{timeline,spritePreview,waveform}.test.ts` ·
buffered-range display (loaded left = accent, loaded ahead = faint, gaps = base)
`player/buffered.ts` + `seekbar.setBuffered` + `waveform.ts` (`bufferedSpans` hook,
wired `app.ts`, redraw on `progress` in `timeline.ts`) · tests `webui/test/buffered.test.ts` ·
moment span/intro storage `organizer/store.py` (migration v7) · scrub sprites
`organizer/jobs.py` + `GET /api/organizer/items/{id}/sprites` · tests
`webui/test/player.test.ts`.

**Tags (core)**: model/providers/ratings/refs `core/tags.py` · TS helpers
`webui/src/tags.ts` (`starBarHtml`, `pctToStars`) + `webui/src/styles/tags.css` · scene
ranking `player/moments/model.ts::rankByMark` · organizer storage
`organizer/store.py` (tags section, migrations v6/v8, `rate_tag`, `rate_mark`) + endpoints `organizer/server.py`
(`RateBody`) · icons `SVG_TAG`/`SVG_FILM`/`SVG_MUSIC`/`SVG_BAN` (`_svg.py`) · tests `tests/test_core_tags.py`,
`tests/test_organizer.py`, `webui/test/tags.test.ts`, `webui/test/player.test.ts`.

**Ops**: Docker `Dockerfile` (multi-stage incl. `webui-builder`) +
`docker-compose.yml` (services `audio`/`video`/`channel`, `organizer` commented) · PWA `_pwa.py`
(manifest/SW/icons) + IndexedDB offline downloads · local webui build
`streaming/webui_build.py` + `hometools build-webui` (mtime-based staleness
check; wired as PyCharm before-launch task) · webui JS unit tests
`webui/test/` (vitest, `npm test`; pytest wrapper `tests/test_webui_unit.py`)
· PyCharm run configs generated
by `streaming/setup.py::generate_pycharm_configs` + `hometools setup-pycharm`
(`.idea/` is git-ignored, so nothing is committed).

**Icons**: `_svg.py` (`SVG_*`) is the single source; delivered to the app via `#ht-config.icons` — no independent literals in TS (past bug, see git log).

---

## 9. Adding a new media type

1. `streaming/<type>/catalog.py` → `list[MediaItem]`
2. `streaming/<type>/sync.py` → delegate to `core.sync`
3. `streaming/<type>/server.py` → call `render_media_page()`
4. CLI in `cli.py`, config in `config.py`, tests in `tests/`


