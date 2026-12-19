# Implementation Plan

Nur umsetzbare Aufgaben. Brainstorm/rohe Ideen: [IDEAS.md](IDEAS.md).

**Regeln**
- Eintrag = `- [ ]` mit klarem Scope. Unklares -> Design Discussions oder IDEAS.md.
- Erledigt -> Eintrag löschen (Historie in `git log`), commit + push.
- Neue Idee ohne Ausarbeitung -> IDEAS.md. Promotion in Plan erst mit TODO-Liste.
- Reihenfolge: Quick Fixes jederzeit. Roadmap-Phasen in Reihenfolge (spätere
  bauen auf früheren auf). Backlog unabhängig, nach Bedarf.

## Quick Fixes

Klein, unabhängig, sofort machbar.

- [ ] Verschobene Titel bleiben in Ordnerliste sichtbar + abspielbar -> nach Move aus State/Index entfernen
- [ ] Tools aus: Move-/Delete-Buttons im Player (Playerbar unten) bleiben sichtbar -> mit ausblenden
- [ ] „Im Ordner anzeigen" + „Papierkorb" ins `...`-Menü statt eigener Buttons
- [ ] Papierkorb: `send2trash` ist Dependency, landet trotzdem in `DELETE_ME` -> Ursache prüfen (NAS/UNC ohne Papierkorb?), Fallback im UI/Log klar machen
- [ ] Resume: nur zuletzt gesehene Folge einer Serie fortsetzen (Hörbuch: immer). Aktuell starten alte Folgen mitten drin (`resume.ts`, `/recent`)
- [ ] Serien: `S01.E01`-/Varianten per Regex erkennen; Liste zeigt nur Staffel/Folge, einheitliche Einrückung
- [ ] BPM-Anzeige zu groß, Farbe + Balken doppelt -> kompakteres Design (eins von beiden)
- [ ] Track-Anzahl in Suchleiste = Refresh-Button für aktuellen Ordner; Hover zeigt Index-Fortschritt

## Roadmap

### Phase 1 — UI-Grundlage

Zuerst, sonst Doppelarbeit bei allen späteren UI-Features. Verknüpft mit
Design Discussion „UI-Template-Vereinheitlichung" (L2/L3).

- [ ] Einheitliche Track-Row: Liste/Detail × Tools an/aus = heute 4 Höhen -> eine Basis, Höhe fix beim Tools-Toggle. Links Nr + Cover, Mitte view-spezifisch, rechts aktive Standardaktionen (Download/Favorit/...), ganz rechts `...`
- [ ] Tools in Detailansicht nutzbar (nicht nur Liste)
- [ ] Pille splitten: „Oberfläche" (User-Einstellungen, nicht deaktivierbar, Quick-Toggles z. B. Liste/Detail) vs. „Tools" (Admin, Dateisystem-Änderungen, toggelbar)
- [ ] Regel: jede Standardaktion auch im `...`-Menü — `.github/instructions/streaming.instructions.md` ergänzen
- [ ] Listentypen erkennbar: Ordner = Ordner-Overlay über Cover, Playlist = eigenes Cover (wie Ordner), Smart-Playlist = Icon (da)
- [ ] Funktionales Farbkonzept (Pioneer-Stil, Fokus Audio) + Instructions: Farben = Zugehörigkeit; Warnung/Vorschlag = Blink/Glow; Blink bei Zustandswechsel (up aktiv, kurz down inaktiv); Cover entsättigt (per `.env`); Sterne weniger satt; Queue-Handle blinkt grün bei Add, glüht solange Queue nicht leer
- [ ] Ordner-Farben (Regenbogen, nur Cover-Rand + Move-Buttons) — erst nach Farbkonzept
- [ ] Table-View: Spalten wählbar (wie Explorer)
- [ ] Inline-Edit restliche Metadaten (Album, Interpret, Genre, Jahr)

### Phase 2 — Core-Scheduler + Indizierung

- [ ] Core-Scheduler mit Prioritätsqueue: User-Titel (fehlende Metadaten) > User-Ordner/Playlist > Rest (Start / lange her). Vereinheitlicht Indexer, Thumbnail-Warmup, `stream-scheduler`-Stub, Organizer-`jobs.py`
- [ ] Ordner/Playlist/Titel laden oder Reload während Indizierung -> sofort nach vorn
- [ ] Vorhandene Thumbnails/Waveforms nie automatisch neu generieren, nur auf User-Request
- [ ] Topbar-Statusicon mit Fortschritt statt wegklickbarem Toast (`indexingToast.ts`); Klick = Details
- [ ] „Alle Titel anzeigen" (Server-Filter aus) als Tools-Option — Voll-Index über Scheduler drosseln

### Phase 3 — Dashboard

Braucht Phase 2 + `issue_registry`/todos. Vorher Design Discussion „Ports/Dashboard" klären.

- [ ] Übersichtsseite mit Links zu allen Servern
- [ ] Letzte Sync/Indizierung + laufender Fortschritt (z. B. 10/100)
- [ ] Duplikate (Link zur Duplikat-Ansicht)
- [ ] User-Flag „Warnung" im `...`-Menü -> Eintrag im Dashboard
- [ ] Konvertierungsvorschläge (nicht streambar -> mp4), Klick führt aus, altes File in Papierkorb
- [ ] Fehlende Serienfolgen
- [ ] Dateinamen-Warnungen (z. B. `S01.E01`)
- [ ] `DELETE_ME`-Inhalt final löschbar
- [ ] Metadaten-Vorschläge aus externen APIs (Cover, Genre, Jahr), nie automatisch übernehmen

### Phase 4 — Analyse + Tags in Audio/Video

- [ ] BPM: `librosa` (extra) vs. eigene Implementierung entscheiden, fehlende Installation sauber melden
- [ ] Tonart-Erkennung
- [ ] Waveform-Peaks-Generator (ffmpeg `astats`/peaks) — gemeinsam für Organizer-Seekbar + Audio
- [ ] `core/tags.py` an Audio-/Video-Server: Provider Genre/Artist/Sprache/Serie, manuelle Tags + Bewertungen, Tag-Filter + Wolke, `?tag=` in Catalog-API (Speicherfrage: Design Discussion)
- [ ] Soft-Filter (Ranking statt hartem Filter), gespeicherte Ansichten

### Phase 5 — Playlist-Graph

- [ ] Smart-Playlist-Kaskaden (Design Discussion) umsetzen
- [ ] Shift-Click Mehrfachauswahl Playlists -> Session-/Smart-Playlist erzeugen
- [ ] „used in"-Hinweis an Quell-Playlists

Danach: Embedding-Ansicht, Auto-DJ, DJ-Mix-Queue -> [IDEAS.md](IDEAS.md).

## Backlog

Unabhängig von Roadmap, nach Bedarf.

### Web UI: app.ts typisieren

- [ ] `app.ts`: `any` + late-bound `var`-Wrapper schrittweise typisieren, Wrapper durch direkte Wiring-Deps ersetzen
- [ ] Restliche Endpoint-Pfade (intro, recent, lyrics, playlists, bpm, waveform) per cfg -> `apiUrl()` aus `apiPaths.ts`, `*_API_PATH`-Konstanten in `app.ts` entfernen

### Streaming UI
- [ ] „Ähnliche Titel" vorschlagen (Artist/Genre/Album/TMDB) — zurückgestellt
- Nav-Sidebar Phase 2 (`webui/src/sidebar/`, Basis fertig):
  - [ ] Breite per Drag-Handle (persistiert, `--ht-sb-w`)
  - [ ] Icon-Rail im eingeklappten Zustand statt komplett weg
  - [ ] Drag & Drop von Titeln auf Playlist-Knoten (zur Playlist hinzufügen)
  - [ ] Angepinnte Ordner / „Favoriten-Ordner" als eigene Sektion
  - [ ] Filterfeld über dem Baum (Ordner/Playlists eintippen)
  - [ ] Now-Playing-Indikator am Ordner/Playlist-Knoten des laufenden Titels
  - [ ] Zuletzt-gespielt-Einträge mit Mini-Thumbnail
  - [ ] Kontextmenü (Rechtsklick) auf Ordnerknoten: abspielen, offline speichern, umbenennen
  - [ ] Organizer: gespeicherte Suchen/Filter-Presets als Sektion, Bewertungs-/Momente-Filter in Sidebar
  - [ ] Rename-Refresh: `renameUserPlaylist` ist async, Sidebar-Refresh kommt evtl. vor Abschluss (Sync-Intervall korrigiert) — Promise zurückgeben
  - [ ] Controller-Tests mit DOM (happy-dom) für Layout/Keyboard/destroy

### Video
- [ ] Multi-Language-Linking Phase 2: Fuzzy-Name-Matching
- [ ] Englische Serien: Metadaten/Titel in Englisch
- [ ] Untertitelfiles + TMDB-Integration bei Umbenennungen
- [ ] `hometools_overrides.yaml`: weitere Felder bei Bedarf (`tmdb_id`, `imdb_id`)
- [ ] Momente/Clips aus Organizer auf Video-Server bringen (siehe Design Discussion „Core-Player-Migration" Punkt 2)

### Channel (TV)
- [ ] NAS-Test: Echtzeit-Playout (Decode + Encode 720p) auf Synology-CPU? `h264_vaapi` (`/dev/dri`) ungetestet; sonst `HOMETOOLS_CHANNEL_RESOLUTION` senken
- [ ] Deinterlace (`yadif`) für interlaced Quellen fehlt
- [ ] Raw-Frames durch Python ≈ 35 MB/s bei 720p — bei Bedarf Frame-Pipe optimieren
- [ ] Android-TV-Client: `/live.m3u8` + `/api/channel/now` (Media3 HLS)
- [ ] Zeitslots/Sendeplan (z. B. 20:15 Film) + EPG-Ansicht über `upcoming()`
- [ ] Audiospur-Wahl (Sprache) statt erster Audiospur; Untertitel
- [ ] Audio-Stills: Titel/Artist per `drawtext` einblenden
- [ ] PWA/Manifest für Channel-Seite

### Organizer
- [ ] Tag-/Marken-Vokabular verwalten (umbenennen/zusammenführen über alle Videos)
- [ ] Tags: NOT-Filter (`-kind:name`), eigene Tag-Arten (Personen/Orte) als weitere `kind`s
- [ ] Tags: Mehrbenutzer-Bewertung (Voter = User statt fix `local`; `aggregate` = gerundeter Mittelwert, Veto-Regel bei mehreren Usern klären)
- [ ] Tags: Bewertungsskala wählbar im UI (0–10, Prozent) — API kann schon `scale`, UI fix 5 Sterne
- [ ] Tags: Marke umbenennen/zusammenführen muss `moment_marks.rating` mitnehmen; Ordner umbenennen verliert Ordner-Tag-Bewertungen (`tag_ratings` per Name)
- [ ] Tags: Bild-Typ greift erst mit Fotos als Medientyp (Scanner nur Video)
- [ ] Clips/Szenen-Export (Start/Ende pro Moment, ffmpeg-Schnitt ins Schattenverzeichnis)
- [ ] Fotos als zweiter Medientyp (Folge-Ideen: [IDEAS.md](IDEAS.md#fotos--organizer))
- [ ] Löschen/Verschieben aus dem UI (mit Bestätigung)
- [ ] Root entfernen: verwaiste generierte Medien unter `<cache>/organizer/media/<root_id>/` aufräumen
- [ ] Root entfernen löscht Bewertungen/Momente — ggf. Soft-Delete/Export
- [ ] MKV-Bewertung braucht `mkvpropedit` (aktuell übersprungen); große MP4s: Tag-Write evtl. teuer
- [ ] Android-TV-Client (read/playback)
- [ ] Auth/Pfad-Whitelist für `POST /api/organizer/roots` bei LAN-Betrieb
- [ ] Verwaiste `sprites.jpg/.json` aus Organizer-Schema v1 (vor Vorschau-Clips) ggf. aufräumen — Sprites seit v7 wieder genutzt (Scrub-Vorschau), Pfad/Format prüfen
- [ ] Vorschau-Clips (`core/preview_clip.py` + `clipPreview.ts`) auch im Video-Server statt Sprites?
- [ ] Momente: Waveform im Seekbar-Slot (`seekbar.ts` `.ht-pl-wave`) — braucht Peaks-Generator (Roadmap Phase 4)
- [ ] Intro-Skip: nur ein Intro-Moment pro Video; ggf. Outro/Recap als weitere Flags

### Infrastruktur
- [ ] webui Toolchain-Major-Upgrade (vite 5→6+/7, vitest 2→4+): schließt `npm audit`-Advisories (esbuild Dev-Server, @vitest/mocker). Aktuell nicht ausnutzbar (nur `vite build`/`vitest run`, keine Mocks) — siehe `webui/README.md`. Braucht Node-Baseline-Check fürs Docker-Image.
- [ ] Optionales HTTPS
- [ ] iOS Background Video Playback → [plans/background_video_playback.md](plans/background_video_playback.md)
- [ ] `_library_tools.py` (~2300 Zeilen) weiter splitten, sobald sichere Grenze gefunden
- [ ] `test_streaming_player_ui.py` (~2100 Zeilen) thematisch splitten

## Design Discussions

### Ports vereinen / Dashboard als Startseite

Idee: alle Server unter einem Port, Dashboard als Einstieg. Gegen: ein
Origin = Service-Worker-, IndexedDB- und PWA-Scope geteilt (Offline-Daten
Audio/Video kollidieren ggf.), Docker-Port-Mapping, Isolation bei Absturz.
Vorschlag: Dashboard zuerst als eigene leichte Route/Server mit Links +
Status-Aggregation über bestehende `/api/*/status`; Port-Merge getrennt
entscheiden (Pfad-Präfixe `/audio`, `/video` + SW-Scope pro Präfix).

### Admin-Tools: „mobil = Task an Server, Desktop = direkt"

Web-UI geht immer über Server-API — kein direkter Dateizugriff im
Browser. Vermutlich gemeint: Server lokal vs. NAS/remote, oder
Bestätigungs-Queue auf Mobilgeräten. Klären vor Phase 1 „Pille splitten".

### Server-Filter („Ausgeblendet") vs. User-Filter

Getrennt lassen: Server steuert, was überhaupt geladen/indiziert wird.
„Alle Titel anzeigen" als Tools-Option (Roadmap Phase 2), Voll-Index über
Scheduler drosseln.

### Ordner ohne Lieder anzeigen?

Aktuell ausgeblendet. Nutzen (Ziel für Move, Struktur sichtbar) vs. Rauschen
in Liste. Option: nur im Tools-Modus anzeigen.

### Tags vs. Smart-Playlists: gemeinsamer Kern?

Smart-Playlist-Regeln und Tag-Filter (hart + Zustimmungswert, Sortierung
nach aktiven Filtern) überschneiden sich. Vor Roadmap Phase 4/5 prüfen,
ob Smart-Playlist-Regeln auf `core/tags.py`-Abfragen abbilden. Hängt an
Tag-Speicher-Frage (Organizer-DB vs. Shadow-Cache-JSON).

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

Phase 2 (Toolbar) teilweise. Phase 3+ offen.

Offline/„Downloaded"-View (`openOfflineLibrary()`) ging
bisher über `showPlaylist()` + manuellen `headerTitle.textContent`-Patch
danach (gleicher Drift-Bug wie das alte `playUserPlaylist()`) — jetzt direkt
über `_enterTrackListView({title:'Downloaded', ...})`, wie Favoriten/Titel/
Duplikate. Spart nebenbei einen sinnlosen Folder-Order-Netzwerkaufruf für
den virtuellen `__offline__`-Pfad.

Geklärt: kein Home-Emoji; Filtern (Rating+Favorit+Genre) ein Popover-Button;
Video-3-Wege-Toggle vorbereitet, keine Priorität.

Offen:
1. Sortieren als eigene Komponente (aktuell ad hoc pro Aufrufer)
2. Listen-Item-Templates (Folder/Playlist/Smart-Playlist/Duplicate-Card, Track-Row rows|table) — Umsetzung: Roadmap Phase 1
3. Video-Parity-Tests
4. `_applyTrackViewMode`s Tabellen-Header-Inject-Hack aufräumen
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
