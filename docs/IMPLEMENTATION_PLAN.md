# Implementation Plan

Backlog + open design discussions only. Completed items removed, history
in `git log`.

## Backlog — Medium

### Web UI: app.ts typisieren

`app.ts` nutzt noch viele `any` + late-bound `var`-Wrapper. Schrittweise typisieren, Wrapper durch direkte Wiring-Deps ersetzen. Vite 6+/vitest 4+ Update wegen npm-audit-Hinweisen (siehe `webui/README.md`).

Restliche Endpoint-Pfade (intro, recent, lyrics, playlists, bpm, waveform) noch per cfg durchgereicht — auf `apiUrl()` aus `apiPaths.ts` umstellen, `*_API_PATH`-Konstanten in `app.ts` entfernen.

### Streaming UI
- „Ähnliche Titel" vorschlagen (Artist/Genre/Album/TMDB) — zurückgestellt
- Nav-Sidebar Phase 2 (`webui/src/sidebar/`, Basis fertig):
  - Breite per Drag-Handle (persistiert, `--ht-sb-w`)
  - Icon-Rail im eingeklappten Zustand statt komplett weg
  - Drag & Drop von Titeln auf Playlist-Knoten (zur Playlist hinzufügen)
  - Angepinnte Ordner / „Favoriten-Ordner" als eigene Sektion
  - Filterfeld über dem Baum (Ordner/Playlists eintippen)
  - Now-Playing-Indikator am Ordner/Playlist-Knoten des laufenden Titels
  - Zuletzt-gespielt-Einträge mit Mini-Thumbnail
  - Kontextmenü (Rechtsklick) auf Ordnerknoten: abspielen, offline speichern, umbenennen
  - Organizer: gespeicherte Suchen/Filter-Presets als Sektion, Bewertungs-/Momente-Filter in Sidebar
  - Rename-Refresh: `renameUserPlaylist` ist async, Sidebar-Refresh kommt evtl. vor Abschluss (Sync-Intervall korrigiert) — Promise zurückgeben
  - Controller-Tests mit DOM (happy-dom) für Layout/Keyboard/destroy

### Video
- Multi-Language-Linking Phase 2: Fuzzy-Name-Matching
- Englische Serien: Metadaten/Titel in Englisch
- Untertitelfiles + TMDB-Integration bei Umbenennungen
- `hometools_overrides.yaml`: weitere Felder bei Bedarf (`tmdb_id`, `imdb_id`)

### Channel (TV)
- NAS-Test: Echtzeit-Playout (Decode + Encode 720p) auf Synology-CPU? `h264_vaapi` (`/dev/dri`) ungetestet; sonst `HOMETOOLS_CHANNEL_RESOLUTION` senken
- Deinterlace (`yadif`) für interlaced Quellen fehlt
- Raw-Frames durch Python ≈ 35 MB/s bei 720p — bei Bedarf Frame-Pipe optimieren
- Android-TV-Client: `/live.m3u8` + `/api/channel/now` (Media3 HLS)
- Zeitslots/Sendeplan (z. B. 20:15 Film) + EPG-Ansicht über `upcoming()`
- Audiospur-Wahl (Sprache) statt erster Audiospur; Untertitel
- Audio-Stills: Titel/Artist per `drawtext` einblenden
- PWA/Manifest für Channel-Seite

### Organizer
- Tag-/Marken-Vokabular verwalten (umbenennen/zusammenführen über alle Videos)
- Tags: NOT-Filter (`-kind:name`), eigene Tag-Arten (Personen/Orte) als weitere `kind`s
- Tags: Mehrbenutzer-Bewertung (Voter = User statt fix `local`; `aggregate` = gerundeter Mittelwert, Veto-Regel bei mehreren Usern klären)
- Tags: Bewertungsskala wählbar im UI (0–10, Prozent) — API kann schon `scale`, UI fix 5 Sterne
- Tags: Marke umbenennen/zusammenführen muss `moment_marks.rating` mitnehmen; Ordner umbenennen verliert Ordner-Tag-Bewertungen (`tag_ratings` per Name)
- Tags: Bild-Typ greift erst mit Fotos als Medientyp (Scanner nur Video)
- Soft-Filter (z. B. „unbewertet zuerst", Ähnlichkeit) und gespeicherte Ansichten
- Clips/Szenen-Export (Start/Ende pro Moment, ffmpeg-Schnitt ins Schattenverzeichnis)
- Fotos als zweiter Medientyp
- Löschen/Verschieben aus dem UI (mit Bestätigung)
- Root entfernen: verwaiste generierte Medien unter `<cache>/organizer/media/<root_id>/` aufräumen
- Root entfernen löscht Bewertungen/Momente — ggf. Soft-Delete/Export
- MKV-Bewertung braucht `mkvpropedit` (aktuell übersprungen); große MP4s: Tag-Write evtl. teuer
- Android-TV-Client (read/playback)
- Auth/Pfad-Whitelist für `POST /api/organizer/roots` bei LAN-Betrieb
- Verwaiste `sprites.jpg/.json` aus Organizer-Schema v1 (vor Vorschau-Clips) ggf. aufräumen — Sprites seit v7 wieder genutzt (Scrub-Vorschau), Pfad/Format prüfen
- Vorschau-Clips (`core/preview_clip.py` + `clipPreview.ts`) auch im Video-Server statt Sprites?
- Momente: Waveform/Audiokurve im Seekbar-Slot (`seekbar.ts` `.ht-pl-wave`) — Generator (ffmpeg `astats`/peaks) fehlt
- Intro-Skip: nur ein Intro-Moment pro Video; ggf. Outro/Recap als weitere Flags

### Tags (core) in Audio/Video
- `core/tags.py` an Audio-/Video-Server anbinden: Provider für Genre/Artist/Sprache/Serie, manuelle Tags + Bewertungen (Speicher pro Server), Tag-Filter + Wolke in `app.ts`, `?tag=` in Catalog-API
- Tag-Speicher teilen? (Organizer-DB vs. Shadow-Cache-JSON) — vor Umsetzung klären

### Infrastruktur
- webui Toolchain-Major-Upgrade (vite 5→6+/7, vitest 2→4+): schließt
  `npm audit`-Advisories (esbuild Dev-Server, @vitest/mocker). Aktuell nicht
  ausnutzbar (nur `vite build`/`vitest run`, keine Mocks) — siehe
  `webui/README.md`. Braucht Node-Baseline-Check fürs Docker-Image.
- Optionales HTTPS
- iOS Background Video Playback → [plans/background_video_playback.md](plans/background_video_playback.md)
- `_library_tools.py` (~2300 Zeilen) weiter splitten, sobald sichere Grenze gefunden
- `test_streaming_player_ui.py` (~2100 Zeilen) thematisch splitten

## Backlog — Low / Experimental

- DJ-Extension (Mixing, Stems, Auto-DJ)
- „MTV"-Modus, „Sleep Mode", Photo-Management-Server
- HTTP-Obscurification (Port-Knock)
- Pro-Nutzer Ordnerstruktur (N8N)
- Lennyface-Board

## Mobile Features (postponed)

- Native iOS Apps (WebView-Wrapper) → [plans/native_app_plan.md](plans/native_app_plan.md)

## Design Discussions

### Tag-Bewertung: Index-/Schattentabelle bei großen Bibliotheken

`sort=tag_rating` + `?tag=` laufen in Python über alle Items (`list_items`
löst Tags pro Item auf). Bei vielen Tausend Items ggf. langsam. Option:
materialisierte Tabelle `item_tag_index(item_id, kind, name, effective)`,
aktualisiert bei Moment-/Tag-/Rating-Änderung + Scan → Filter/Sort in SQL.
Erst messen, dann bauen (Invalidierung bei Ordner-Moves beachten).

### Große Video-Derivate außerhalb des Shadow-Cache

Shadow-Cache = kleine, wegwerfbare Artefakte. Vollkopien (faststart/remux)
dort = Zweckentfremdung + Speicherrisiko (Organizer: ~5 GB in einer Session,
jetzt abgeschaltet via `cache=False`).

Offen:
1. Video-Server nutzt noch Faststart-/Remux-Cache (`video_serve.py`). Grund
   vermutlich iOS Safari. Prüfen, ob direkter Range-Stream reicht — v.a. wenn
   Server später auf NAS läuft (dann kein Netzwerk-Kopieren mehr).
2. Proxy-Versionen niedriger Qualität (YouTube-Stil, z.B. 480p) nur bei
   knapper Bandbreite (unterwegs/mobil). Falls ja: eigenes Verzeichnis +
   eigene Env-Var + Größenlimit, opt-in, nie in `.hometools-cache`.

### UI-Template-Vereinheitlichung: Header, List-Toolbar, List-Item

**Status:** Phase 1 (Header) fertig — Location-Modell: `viewLocation.ts::buildLocation(rootLabel, path, title?)`
liefert Crumbs + `canUp`; `applyHeaderState()` (`viewEntry.ts`) ist der einzige
Schreiber und rendert Breadcrumb (`breadcrumb.ts`) + `>`-Button. Header =
3 feste Zonen `.hdr-nav | .breadcrumb | .hdr-actions`, in jedem View identisch
(Audio und Video, gleicher Core, nur `rootLabel` unterscheidet). Virtuelle Views
(Playlist, Suche, Downloaded, Duplikate) hängen direkt unter der Root-Crumb.
Play-All-Button entfernt (war immer versteckt).
Regel: **jedes Control existiert in jedem View**, nur
Inhalt/enabled-Zustand unterscheidet sich.

Roadmap (Hierarchie, je Ebene Core + Plug-ins):
- L0 Shell · L1 Header (fertig) · L2 Toolbar/Filterleiste (nächster Schritt, Core + Capability-Flags)
- L3 Content-Templates (Core; medienspezifische Plug-ins, z.B. Video-Sprachtabelle, Audio-Playlist-Tools)
- L4 Player: Bausteine geteilt (`webui/src/player/`: Seekbar, Scrub-Vorschau,
  Controls, Momente, Intro-Skip), Layout bleibt medienspezifisch
  (Audio-Playerbar vs. Video-Overlay). Siehe „Core-Player-Migration".

Phase 2 (Toolbar) teilweise. Phase 3+ offen.Offline/„Downloaded"-View (`openOfflineLibrary()`) ging
bisher über `showPlaylist()` + manuellen `headerTitle.textContent`-Patch
danach (gleicher Drift-Bug wie das alte `playUserPlaylist()`) — jetzt direkt
über `_enterTrackListView({title:'Downloaded', ...})`, wie Favoriten/Titel/
Duplikate. Spart nebenbei einen sinnlosen Folder-Order-Netzwerkaufruf für
den virtuellen `__offline__`-Pfad.

Geklärt: kein Home-Emoji; Filtern (Rating+Favorit+Genre) ein Popover-Button;
Video-3-Wege-Toggle vorbereitet, keine Priorität.

Offen:
1. Sortieren als eigene Komponente (aktuell ad hoc pro Aufrufer)
2. Listen-Item-Templates (Folder/Playlist/Smart-Playlist/Duplicate-Card, Track-Row rows|table)
3. Track-Count-als-Refresh-Button
4. Video-Parity-Tests
5. `_applyTrackViewMode`s Tabellen-Header-Inject-Hack aufräumen
   (totes `folder-filter-bar`-Div bereits entfernt, 2026-08-08)

### Core-Player-Migration (Audio/Video/Channel)

**Status:** Core-Bausteine in `webui/src/player/` fertig, nur Organizer nutzt sie.

Offen:
1. Video-Server: `timeline.ts`/`playerControls.ts`/`spritePreview.ts` →
   `seekbar`/`controls`/`scrubPreview`. Sprites existieren schon
   (`/api/video/sprites`). `timeline.ts::seekFraction` weicht bei Breite 0 ab — angleichen.
2. Momente für Audio/Video: Speicher? (Shadow-Cache-JSON pro Server vs.
   Organizer-DB teilen) + Endpunkte analog `/api/organizer/moments`. Bestehendes
   Skip-Intro (`/api/video/intro`) → Intro-Moment mappen oder parallel lassen?
3. Audio: Seekbar in Playerbar, Waveform-Slot statt Sprites.
4. Channel: nur Live — Controls mit `time:false`, kein Seek; Momente sinnlos?
5. CSS: Audio/Video-Bundle muss `styles/player.css` importieren; Variablen `--ht-*`.

### Smart-Playlist-Kaskaden (Phase 2)

**Status:** offen. Aktuell (Phase 1) liefern `in_playlist`-Regeln auf andere
Smart Playlists immer `false` (keine Zyklen möglich, keine Topologie nötig).

Bei Bedarf: Graph `pl_id → referenzierte pl_ids`, DFS-Zyklencheck, topologisch
sortiert auswerten, Tiefenlimit ~5, Memoization pro Refresh-Zyklus.
Trade-off: Komplexität/UX (Zyklus-Fehlermeldung) vs. Power-User-Nutzen.

### `added_at`-Feld auf MediaItem (Phase 2)

**Status:** offen. Smart Playlists nutzen `mtime` als Proxy für „hinzugefügt"
— Tag-Edits/Resync setzen das zurück.

Vorschlag: `first_seen_at: float`, beim ersten Index-Build gesetzt, nie
überschrieben; `catalog.py` übernimmt Wert aus vorigem Snapshot. Fallback
auf `mtime` bei Cache-Wipe.

### Skip-Intro Phase 2: Audio-Fingerprinting

**Status:** offen. Phase 1: manuelle Marker, YAML-Overrides, ffprobe-Kapitel
(nur Minderheit der Releases hat benannte Kapitel).

Keine freie API für Intro-Timestamps. Robuste Technik: Cross-Episode-Audio-
Fingerprinting (chromaprint/fpcalc, vgl. Jellyfin Intro Skipper) — pro
Staffel gemeinsames Audiosegment über Episoden suchen. Rechenintensiv →
Daemon-Thread, persistenter Cache, optionales `HOMETOOLS_INTRO_FINGERPRINT`-Flag.
Trade-off: hoher CPU/IO-Aufwand vs. Komfort ganz ohne manuelle Pflege.
