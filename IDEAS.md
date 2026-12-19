# Ideas (Brainstorm)

Schnellablage für Ideen + offene Design-Fragen. Keine Reihenfolge.
Umsetzbare Aufgaben: [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).

**Promotion:** Idee wird Plan-Eintrag, sobald Scope + TODOs klar und
zugehörige Design-Fragen mit User geklärt. Dann hier entfernen.

## Embedding-/Feature-Space-Ansicht

Voraussetzung: Tags in Audio/Video, BPM/Tonart-Analyse, erweiterte
Filter/Sortierung (Plan: „Analyse + Tags").

- Alle Elemente einer Liste als 2D-Plot nach Ähnlichkeit (Kreise mit Cover,
  Titel/Künstler).
- Kein echtes Embedding, eher gewichteter Feature-Space: BPM, Genre,
  Interpret, Tonart, Länge, Jahr, hinzugefügt-am, Lautstärke, Stimmung,
  Bewertung, Tags.
- Achsen = zwei höchstpriorisierte Kategorien. Weitere Kategorien über
  Deckkraft, Farbe (Intensität), Größe (z. B. Sterne). Per Filter ein-/ausblendbar.
- Playlist-Features in Tabelle bewerten (happy/energy/party/sing 0–5).
- Distanzen zwischen Playlists definierbar (Hip-Hop vs Punk: gleiches Tempo,
  passt trotzdem nicht) oder Pfad-Erreichbarkeit über Embedding-Schritte.
- Suche: „ähnlich wie XY" / „ähnlich wie aktueller Titel" (vgl. Plan-Backlog
  „Ähnliche Titel").
- Auch im Organizer nutzbar (Soft-Tags: 2x Action, 1x Zeichentrick -> Rangliste).

## Auto-DJ (auf Embedding)

- Letzte/nächste Tracks als Pfad im Embedding sichtbar.
- Jeder Track hat Nachbarn, nächster Titel per konfigurierbarem Random-Wert
  (0 = deterministisch).
- Bewusste Abwechslung: unbekannte Songs, Stimmungswechsel, Tempo-Kurve
  steuerbar (nicht zu schnell schneller werden — oder absichtlich).
- DJ-Regler: mehr Melodic, schneller, ...; Vorschläge für alternative
  Entwicklungen (Standard-Weg vs. „schneller/mehr BPM").

## DJ-Mix-Warteschlange

Alternative zur normalen Queue. Braucht Waveform-Peaks + BPM.

- Queue = zusammenhängendes Set. Metadaten ausgegraut, Waveforms im
  Vordergrund (Vorbild Serato).
- Fade-in/-out 10 s als Überlagerung, Zeilenwechsel in Übergangsmitte.
  Aktueller Track auch in Liste sichtbar, nicht nur Player.
- Übergänge analysieren: gleiches BPM überblenden, sonst Pitching. Schlechte
  Übergänge in Signalfarbe (Intensität = Schwere).
- wav/mp3-Organisation für DJs.

## Dynamische Playlist-Vernetzung

Voraussetzung: Smart-Playlist-Kaskaden (Frage unten).
Mehrfachauswahl/Session-Playlist selbst steht im Plan („Playlist-Graph").

- Graph-Ansicht der Playlists (welche Playlist speist welche).

## Fotos / Organizer

- Fotos als Medientyp (auch im Plan-Backlog).
- Gruppierung: mehrere ähnliche Fotos, nur bestes sichtbar, Rest behalten.
- Geschichten verknüpfen (`.md`-Dateien).
- Zeitstrahl: über ein Jahr scrollen, beste Aufnahmen bekommen proportional Zeit.
- Clips aus mp3s schneiden (Video-Clips: Plan-Backlog Organizer).

## Fundamental-Erweiterungen

- My-History: Fotos, Stammbaum, Urlaube mit Geschichten.
- Privater Bereich für sensible Bilder — braucht vorher Auth/Privat-Modus +
  getrennten Speicher (siehe Plan „Optionales HTTPS", Organizer-Auth).
- Photo-Management-Server.

## Channel / TV

- „Wer wird Millionär"-Stream aus Quiz-Repository, zufällige Person nimmt online teil.
- „MTV"-Modus, „Sleep Mode".

## Audio

- Musik und Podcast/Hörbuch parallel abspielen (zwei Audio-Elemente,
  Ducking; Media Session kennt nur eins).
- Hörbuch aus Metadaten erkennen (Genre/Länge), nicht nur Ordner-Präfix
  (`HOMETOOLS_AUDIOBOOK_DIRS`) — evtl. Abspielzeit > 15 min.
- Drei-???-Alben = aufeinanderfolgende Titel: automatisch erkennen/mergen?
- Anreicherung über YouTube-Downloads.
- Original-Downloadname vs. syntaktisch korrekter Name parallel behalten.

## UX

- Strg+Z: letzte Aktion rückgängig (braucht Aktions-Log mit Inverse für
  Move/Rename/Rating — Aufwand hoch).

## Infrastruktur / Sonstiges

- Alle Docs ins Englische übersetzen.
- Tests ohne Auswirkung auf Server-Zustand (besseres Mocking/Temp-Dirs).
- HTTP-Obscurification (Port-Knock).
- Pro-Nutzer-Ordnerstruktur (N8N).
- DJ-Extension (Mixing, Stems).
- Lennyface-Board.
- Native iOS Apps (WebView-Wrapper), iOS Background Video Playback

## Offene Design-Fragen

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
Bestätigungs-Queue auf Mobilgeräten. Klären vor Plan-Punkt „Pille splitten".

### Server-Filter („Ausgeblendet") vs. User-Filter

Getrennt lassen: Server steuert, was überhaupt geladen/indiziert wird.
„Alle Titel anzeigen" als Tools-Option (Plan: Scheduler), Voll-Index über
Scheduler drosseln.

### Ordner ohne Lieder anzeigen?

Aktuell ausgeblendet. Nutzen (Ziel für Move, Struktur sichtbar) vs. Rauschen
in Liste. Option: nur im Tools-Modus anzeigen.

### Tags vs. Smart-Playlists: gemeinsamer Kern?

Smart-Playlist-Regeln und Tag-Filter (hart + Zustimmungswert, Sortierung
nach aktiven Filtern) überschneiden sich. Vor Plan „Analyse + Tags" prüfen,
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
2. Listen-Item-Templates (Folder/Playlist/Smart-Playlist/Duplicate-Card, Track-Row rows|table) — Umsetzung: Plan „UI-Grundlage"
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
