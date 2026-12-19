# hometools

A collection of Python tools for managing personal media libraries — music file sanitization, video organizing with TMDB, and local audio & video streaming prototypes with a shared core.

## 📚 Dokumentation

- **[docs/plans/](docs/plans/)** — Roadmap, Feature-Pläne (Offline, Native App, Server Refactoring, PWA Shortcuts, ...)
- **[docs/ios/](docs/ios/)** — iOS/PWA-Entscheidungen, Gerätetests, Test-Runbooks
- **[docs/docker.md](docs/docker.md)** — Docker-Deployment (Synology + generisch)
- **[.github/copilot-instructions.md](.github/copilot-instructions.md)** — Coding-Regeln für Copilot/Agents

## Docker (Quickstart)

```bash
cp docker/.env.example .env
# in .env: AUDIO_LIBRARY_PATH + VIDEO_LIBRARY_PATH eintragen
docker compose up -d --build
```

Audio auf Port 8010, Video auf Port 8011. Details und Synology-Anleitung in
[docs/docker.md](docs/docker.md).

## Plan & Ideen

- **[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)** — umsetzbare TODOs (Quick Fixes, Roadmap, Backlog, Design Discussions)
- **[docs/IDEAS.md](docs/IDEAS.md)** — Brainstorm, noch nicht ausgearbeitet

## Server starten

Es gibt vier Server: **Audio** (`:8010`), **Video** (`:8011`), **Channel/TV** (`:8012`) und **Organizer** (`:8013`).

### 1. Einmalig: Setup

```powershell
pip install -e ".[dev]"
Copy-Item .env.example .env     # Bibliothekspfade eintragen (siehe "Streaming")
hometools build-webui           # Web-UI-Bundle bauen (braucht Node.js/npm)
```

> **`build-webui` ist Pflicht bei lokalen Starts.** Die Player-Oberfläche wird
> teilweise aus `streaming/core/webui/` (TypeScript/CSS via Vite) gebaut und
> landet in `streaming/core/static/`. Ohne aktuelles Bundle startet der Server
> zwar, aber im Browser fehlen Styles und bereits portierte JS-Module werfen
> `ReferenceError`. Der Befehl ist inkrementell — er baut nur neu, wenn sich
> unter `webui/src/` etwas geändert hat (`--force` erzwingt den Build).
> Im Docker-Image passiert das automatisch in einer eigenen Build-Stage.

### 2. Starten

```powershell
hometools serve-audio             # nur Audio   → http://127.0.0.1:8010
hometools serve-video             # nur Video   → http://127.0.0.1:8011
hometools serve-channel           # nur Channel → http://127.0.0.1:8012
hometools serve-organizer --dir D:/Videos/Urlaub   # Organizer → http://127.0.0.1:8013
hometools serve-all               # alle gleichzeitig (Organizer nur wenn Ordner konfiguriert)
```

> **Channel/TV:** Live-Sender aus Video- + Audio-Bibliothek (ffmpeg nötig).
> Programm: `channel.example.yaml` → `channel.yaml` kopieren und anpassen
> (ohne Datei: ganze Bibliothek gemischt). Browser: `http://HOST:8012/`,
> VLC/Smart-TV: `http://HOST:8012/live.m3u8`. Extra-Optionen:
> `--audio-dir`, `--config`.

> **Organizer:** Übersicht über beliebige Video-Ordner (Grid mit Thumbnails,
> Hover-Vorschau als kurze Video-Clips mit Maus-Scrubbing;
> Klick/Ziehen auf die Abschnitts-Striche spielt nur diese Abschnitte dauerhaft ab, Leertaste
> den ganzen Clip (bis zu 6 gleichzeitig zum Vergleichen), `Esc` löst alle; Sterne-Bewertung, Key-Momente).
> Ordner per `--dir` (mehrfach), `HOMETOOLS_ORGANIZER_DIRS` oder im UI
> (Ordner-Button). Thumbnails/Vorschau-Clips/DB liegen im Schattenverzeichnis
> (`<cache>/organizer/`). Tasten im Player: `M` Moment, `B` beste Szene,
> `T` Thumbnail, `N`/`P` nächstes/voriges, `Esc` schließen.

Jeder `serve-*`-Befehl akzeptiert Overrides, die Vorrang vor der `.env` haben:

| Option | Bedeutung | Default (aus `.env`) |
|---|---|---|
| `--library-dir PATH` | Medienverzeichnis | `HOMETOOLS_{AUDIO,VIDEO}_LIBRARY_DIR` |
| `--host HOST` | Bind-Adresse | `HOMETOOLS_STREAM_HOST` (`127.0.0.1`) |
| `--port PORT` | Port | `HOMETOOLS_{AUDIO,VIDEO,CHANNEL,ORGANIZER}_PORT` |
| `--safe-mode` | Caches/PWA aus, minimaler Fallback | `HOMETOOLS_STREAM_SAFE_MODE` (`false`) |

```powershell
hometools serve-video --port 9000 --library-dir D:/Filme
hometools streaming-config        # zeigt, welche Pfade/Ports gerade aktiv sind
```

Für Zugriff von anderen Geräten im LAN (Handy, TV) `HOMETOOLS_STREAM_HOST=0.0.0.0`
setzen — sonst lauscht der Server nur lokal.

### 3. Nach Änderungen an der Web-UI

```powershell
hometools build-webui             # nach jeder Änderung unter webui/src/
```

In PyCharm passiert das automatisch: die `Serve *`-Konfigurationen haben
**Build WebUI** als Before-Launch-Task.

## PyCharm Run-Konfigurationen

`.idea/` ist git-ignoriert — die Konfigurationen werden daher **generiert**,
nicht mitgeliefert. Nach dem Klonen einmal:

```powershell
hometools setup-pycharm           # danach PyCharm neu starten
```

| Konfiguration | Beschreibung |
|---|---|
| **Serve All** | Audio + Video + Channel + Organizer starten (Compound, je eigener Stop-Button) |
| **Serve Audio** | Nur Audio-Server |
| **Serve Video** | Nur Video-Server |
| **Serve Channel** | Nur Channel (TV)-Server |
| **Serve Organizer** | Nur Organizer-Server (Ordner im UI oder `HOMETOOLS_ORGANIZER_DIRS`) |
| **Build WebUI** | Vite-Bundle bauen — läuft automatisch vor jedem `Serve *` |
| **Run Tests** | Vollständige Test-Suite (`pytest -q`) |
| **Feature Parity Tests** | Audio↔Video Drift-Erkennung |
| **Ruff Check + Format** | Lint + Auto-Fix |
| **Dashboard** | CLI-Issues/TODOs Dashboard |
| **Streaming Config** | Aktuelle Konfiguration anzeigen |

Der Generator liest den aktuell in PyCharm eingestellten Interpreter aus
`.idea/*.iml`. Wird kein Interpreter gefunden (Projekt noch nie in PyCharm
geöffnet), setzt er einen Platzhalter — dann Projekt einmal in PyCharm öffnen
und `hometools setup-pycharm` erneut ausführen.

## Features

### Music Library
- **Filename sanitization** — normalize `feat.`/`prod.`/`vs.` variants, remove emojis, website URLs, bitrate tags, and fix spacing
- **Duplicate detection** — find and remove duplicate audio files across folders
- **Silence trimming** — losslessly remove leading/trailing silence using ffmpeg
- **MP3 merging** — concatenate multi-part audio files
- **Metadata management** — read/write ID3 tags, POPM ratings, BPM analysis

### Video Library
- **TMDB integration** — automatically match movie & series files against [The Movie Database](https://www.themoviedb.org/)
- **Smart renaming** — rename files to `Title (Year) [tmdbid-ID].ext` format, compatible with Jellyfin/Plex
- **Series support** — parse `S01E03` patterns and fetch episode names

### Streaming (Audio & Video)
- **Shared streaming core** — common `MediaItem` model, catalog query/sort/filter, NAS sync and dark-theme UI used by both servers
- **Manual NAS sync** — copy new or changed media files from a mounted NAS folder into a local library on demand
- **Browser-based audio player** — dark-theme web UI with search, artist filter, sort, and bottom player bar
- **Browser-based video player** — same UI as audio but with an inline `<video>` element, folder-based filtering
- **PWA offline support** — download tracks/videos for offline playback via IndexedDB
- **Shadow cache** — thumbnails, failure tracking, and metadata caches in a mirror directory

## Quick Start

```bash
git clone https://github.com/ducktalez/hometools.git
cd hometools
python -m venv .venv
.venv\Scripts\activate          # Windows
pip install -e ".[dev]"

# Configure secrets and paths
Copy-Item .env.example .env
# Edit .env with your TMDB_API_KEY and library paths

hometools build-webui           # build the player UI bundle (needs Node.js)
pytest
```

Zum Starten der Server siehe [Server starten](#server-starten).

## Streaming

Configure library paths, NAS sources and bind address in `.env`:

```dotenv
HOMETOOLS_AUDIO_LIBRARY_DIR=C:/Media/audio-library
HOMETOOLS_AUDIO_NAS_DIR=Z:/Music
HOMETOOLS_VIDEO_LIBRARY_DIR=C:/Media/video-library
HOMETOOLS_VIDEO_NAS_DIR=Z:/Video
HOMETOOLS_STREAM_HOST=0.0.0.0
HOMETOOLS_AUDIO_PORT=8010
HOMETOOLS_VIDEO_PORT=8011
HOMETOOLS_CHANNEL_PORT=8012
```

```powershell
hometools streaming-config        # show current config overview
hometools serve-all               # start audio (:8010) + video (:8011) + channel (:8012)
hometools sync-audio --dry-run    # preview audio sync
hometools sync-video              # copy video files from NAS
```

### Wartung / Debugging

- `make reset-hard SERVER=audio` — löscht generierte Audio-Artefakte (Logs, Index-Snapshot, Thumbnails, Failure-Registry-Einträge)
- `make reset-all-hard` — harter Reset für beide Streaming-Server
- `make prewarm SERVER=video MODE=missing SCOPE=all` — baut Index-Snapshot + fehlende Thumbnails vor, ohne den Server zu starten
- `make video-reindex` — erzwingt kompletten Neuaufbau des Video-Index-Snapshots
- `make serve-all-safe` — startet beide Server im Safe-Mode
- `make issues` — zeigt aktuell offene Unregelmäßigkeiten aus Warnungen/Errors an
- `make issues-json` — gibt offene Unregelmäßigkeiten als JSON für Scheduler aus
- `make issues-errors` — liefert Exit-Code `1`, wenn offene Error/Critical-Issues existieren
- `make todos` — leitet priorisierte TODO-Kandidaten aus offenen Unregelmäßigkeiten ab
- `make scheduler-once` — führt den ersten Scheduler-Stub einmal aus, schreibt `todo_candidates.json` und berücksichtigt den TODO-Cooldown
- `make todo-state TODO_KEY=... TODO_ACTION=acknowledge|snooze|clear` — verwaltet manuelle TODO-Zustände

Für Automatisierung/Scheduler:

```powershell
hometools stream-issues --json
hometools stream-todos --json
hometools stream-scheduler --json
hometools stream-todo-state --todo-key todo::... --action acknowledge --reason "known issue"
hometools stream-todo-state --todo-key todo::... --action snooze --seconds 7200 --reason "later"
hometools stream-issues --only-errors --fail-on-match
```

Die Status-Endpunkte (`/api/audio/status`, `/api/video/status`) enthalten zusätzlich kompakte `issues`- und `todos`-Summaries, damit spätere Dashboards offene Unregelmäßigkeiten und aktive/snoozed/acknowledged Aufgaben direkt mit anzeigen können.

Die gemeinsame Streaming-UI nutzt diese `todos`-Summary inzwischen direkt und kann den obersten Task über denselben Shared-Core-Flow bestätigen, snoozen oder zurücksetzen. Beide Server verwenden dafür identische Endpunkte: `POST /api/audio/todos/state` bzw. `POST /api/video/todos/state`.

Safe-Mode (`HOMETOOLS_STREAM_SAFE_MODE=true` oder `--safe-mode`) deaktiviert absichtlich Snapshot-/Thumbnail-Warmups sowie Service-Worker-/Offline-Features. Gedacht als robuster Fallback, wenn NAS/UNC-Pfade oder Cache-Artefakte Probleme machen.

## Project Structure

```
src/hometools/
├── audio/              # Sanitization, metadata, silence removal, merging
├── streaming/
│   ├── core/           # Shared MediaItem model, catalog, sync, UI helpers
│   ├── audio/          # Audio catalog, sync and FastAPI server
│   └── video/          # Video catalog, sync and FastAPI server
├── video/              # TMDB-based movie & series renaming
├── cli.py              # CLI commands
├── config.py           # Environment-based configuration
├── constants.py        # Shared constants
├── utils.py            # File/path utilities
└── print_tools.py      # Terminal colors & diff highlighting
```

## Requirements

- Python >= 3.10
- ffmpeg (for silence removal / trimming / video thumbnails)
- A mounted NAS/share path if you want to use the manual sync workflow

## License

See [LICENSE](LICENSE).