# Implementation Plan

Umsetzbare Aufgaben. Ideen + offene Design-Fragen: [IDEAS.md](../IDEAS.md).

**Regeln**
- Reihenfolge = Priorität: oben zuerst abarbeiten.
- Eintrag = `- [ ]` mit klarem Scope. Unklares bleibt in IDEAS.md.
- Verweis „(Frage: X)" = offene Design-Frage in IDEAS.md, vor Umsetzung mit User klären.
- Große Vorhaben: keine Detailpläne vorab, ad hoc planen beim Start (Architektur ändert sich).
- Erledigt -> Eintrag löschen (Historie in `git log`), commit + push.

## Quick Fixes

- [ ] Verschobene Titel bleiben in Ordnerliste sichtbar + abspielbar -> nach Move aus State/Index entfernen
- [ ] Tools aus: Move-/Delete-Buttons im Player (Playerbar unten) bleiben sichtbar -> mit ausblenden
- [ ] „Im Ordner anzeigen" + „Papierkorb" ins `...`-Menü statt eigener Buttons
- [ ] Papierkorb: `send2trash` ist Dependency, landet trotzdem in `DELETE_ME` -> Ursache prüfen (NAS/UNC ohne Papierkorb?), Fallback im UI/Log klar machen
- [ ] Resume: nur zuletzt gesehene Folge einer Serie fortsetzen (Hörbuch: immer). Aktuell starten alte Folgen mitten drin (`resume.ts`, `/recent`)
- [ ] Serien: `S01.E01`-/Varianten per Regex erkennen; Liste zeigt nur Staffel/Folge, einheitliche Einrückung
- [ ] BPM-Anzeige zu groß, Farbe + Balken doppelt -> kompakteres Design (eins von beiden)
- [ ] Track-Anzahl in Suchleiste = Refresh-Button für aktuellen Ordner; Hover zeigt Index-Fortschritt

## UI-Grundlage

Vor weiteren UI-Features, sonst Doppelarbeit. Kontext: Frage „UI-Template-Vereinheitlichung" (L2/L3).

- [ ] Einheitliche Track-Row: Liste/Detail × Tools an/aus = heute 4 Höhen -> eine Basis, Höhe fix beim Tools-Toggle. Links Nr + Cover, Mitte view-spezifisch, rechts aktive Standardaktionen (Download/Favorit/...), ganz rechts `...`
- [ ] Tools in Detailansicht nutzbar (nicht nur Liste)
- [ ] Pille splitten: „Oberfläche" (User-Einstellungen, nicht deaktivierbar, Quick-Toggles z. B. Liste/Detail) vs. „Tools" (Admin, Dateisystem-Änderungen, toggelbar) (Frage: Admin-Tools mobil/Desktop)
- [ ] Regel: jede Standardaktion auch im `...`-Menü — `.github/instructions/streaming.instructions.md` ergänzen
- [ ] Listentypen erkennbar: Ordner = Ordner-Overlay über Cover, Playlist = eigenes Cover (wie Ordner), Smart-Playlist = Icon (da)
- [ ] Funktionales Farbkonzept (Pioneer-Stil, Fokus Audio) + Instructions: Farben = Zugehörigkeit; Warnung/Vorschlag = Blink/Glow; Blink bei Zustandswechsel (up aktiv, kurz down inaktiv); Cover entsättigt (per `.env`); Sterne weniger satt; Queue-Handle blinkt grün bei Add, glüht solange Queue nicht leer
- [ ] Ordner-Farben (Regenbogen, nur Cover-Rand + Move-Buttons) — erst nach Farbkonzept
- [ ] Table-View: Spalten wählbar (wie Explorer)
- [ ] Inline-Edit restliche Metadaten (Album, Interpret, Genre, Jahr)

## Core-Scheduler + Indizierung

- [ ] Core-Scheduler mit Prioritätsqueue: User-Titel (fehlende Metadaten) > User-Ordner/Playlist > Rest (Start / lange her). Vereinheitlicht Indexer, Thumbnail-Warmup, `stream-scheduler`-Stub, Organizer-`jobs.py`
- [ ] Ordner/Playlist/Titel laden oder Reload während Indizierung -> sofort nach vorn
- [ ] Vorhandene Thumbnails/Waveforms nie automatisch neu generieren, nur auf User-Request
- [ ] Topbar-Statusicon mit Fortschritt statt wegklickbarem Toast (`indexingToast.ts`); Klick = Details
- [ ] „Alle Titel anzeigen" (Server-Filter aus) als Tools-Option — Voll-Index über Scheduler drosseln (Frage: Server- vs. User-Filter)

## Dashboard

Braucht Scheduler + `issue_registry`/todos. (Frage: Ports vereinen / Dashboard)

- [ ] Übersichtsseite mit Links zu allen Servern
- [ ] Letzte Sync/Indizierung + laufender Fortschritt (z. B. 10/100)
- [ ] Duplikate (Link zur Duplikat-Ansicht)
- [ ] User-Flag „Warnung" im `...`-Menü -> Eintrag im Dashboard
- [ ] Konvertierungsvorschläge (nicht streambar -> mp4), Klick führt aus, altes File in Papierkorb
- [ ] Fehlende Serienfolgen
- [ ] Dateinamen-Warnungen (z. B. `S01.E01`)
- [ ] `DELETE_ME`-Inhalt final löschbar
- [ ] Metadaten-Vorschläge aus externen APIs (Cover, Genre, Jahr), nie automatisch übernehmen

## Analyse + Tags in Audio/Video

- [ ] BPM: `librosa` (extra) vs. eigene Implementierung entscheiden, fehlende Installation sauber melden
- [ ] Tonart-Erkennung
- [ ] Waveform-Peaks-Generator (ffmpeg `astats`/peaks) — gemeinsam für Organizer-Seekbar + Audio
- [ ] `core/tags.py` an Audio-/Video-Server: Provider Genre/Artist/Sprache/Serie, manuelle Tags + Bewertungen, Tag-Filter + Wolke, `?tag=` in Catalog-API (Frage: Tags vs. Smart-Playlists, Tag-Speicher)
- [ ] Soft-Filter (Ranking statt hartem Filter), gespeicherte Ansichten

## Playlist-Graph

- [ ] Smart-Playlist-Kaskaden umsetzen (Frage: Smart-Playlist-Kaskaden)
- [ ] Shift-Click Mehrfachauswahl Playlists -> Session-/Smart-Playlist erzeugen
- [ ] „used in"-Hinweis an Quell-Playlists

## Web UI: app.ts typisieren

- [ ] `app.ts`: `any` + late-bound `var`-Wrapper schrittweise typisieren, Wrapper durch direkte Wiring-Deps ersetzen
- [ ] Restliche Endpoint-Pfade (intro, recent, lyrics, playlists, bpm, waveform) per cfg -> `apiUrl()` aus `apiPaths.ts`, `*_API_PATH`-Konstanten in `app.ts` entfernen

## Streaming UI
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

## Video
- [ ] Multi-Language-Linking Phase 2: Fuzzy-Name-Matching
- [ ] Englische Serien: Metadaten/Titel in Englisch
- [ ] Untertitelfiles + TMDB-Integration bei Umbenennungen
- [ ] `hometools_overrides.yaml`: weitere Felder bei Bedarf (`tmdb_id`, `imdb_id`)
- [ ] Momente/Clips aus Organizer auf Video-Server bringen (Frage: Core-Player-Migration, Punkt 2)

## Channel (TV)
- [ ] NAS-Test: Echtzeit-Playout (Decode + Encode 720p) auf Synology-CPU? `h264_vaapi` (`/dev/dri`) ungetestet; sonst `HOMETOOLS_CHANNEL_RESOLUTION` senken
- [ ] Deinterlace (`yadif`) für interlaced Quellen fehlt
- [ ] Raw-Frames durch Python ≈ 35 MB/s bei 720p — bei Bedarf Frame-Pipe optimieren
- [ ] Android-TV-Client: `/live.m3u8` + `/api/channel/now` (Media3 HLS)
- [ ] Zeitslots/Sendeplan (z. B. 20:15 Film) + EPG-Ansicht über `upcoming()`
- [ ] Audiospur-Wahl (Sprache) statt erster Audiospur; Untertitel
- [ ] Audio-Stills: Titel/Artist per `drawtext` einblenden
- [ ] PWA/Manifest für Channel-Seite

## Organizer
- [ ] Tag-/Marken-Vokabular verwalten (umbenennen/zusammenführen über alle Videos)
- [ ] Tags: NOT-Filter (`-kind:name`), eigene Tag-Arten (Personen/Orte) als weitere `kind`s
- [ ] Tags: Mehrbenutzer-Bewertung (Voter = User statt fix `local`; `aggregate` = gerundeter Mittelwert, Veto-Regel bei mehreren Usern klären)
- [ ] Tags: Bewertungsskala wählbar im UI (0–10, Prozent) — API kann schon `scale`, UI fix 5 Sterne
- [ ] Tags: Marke umbenennen/zusammenführen muss `moment_marks.rating` mitnehmen; Ordner umbenennen verliert Ordner-Tag-Bewertungen (`tag_ratings` per Name)
- [ ] Tags: Bild-Typ greift erst mit Fotos als Medientyp (Scanner nur Video)
- [ ] Clips/Szenen-Export (Start/Ende pro Moment, ffmpeg-Schnitt ins Schattenverzeichnis)
- [ ] Fotos als zweiter Medientyp (Folge-Ideen: [IDEAS.md](../IDEAS.md#fotos--organizer))
- [ ] Löschen/Verschieben aus dem UI (mit Bestätigung)
- [ ] Root entfernen: verwaiste generierte Medien unter `<cache>/organizer/media/<root_id>/` aufräumen
- [ ] Root entfernen löscht Bewertungen/Momente — ggf. Soft-Delete/Export
- [ ] MKV-Bewertung braucht `mkvpropedit` (aktuell übersprungen); große MP4s: Tag-Write evtl. teuer
- [ ] Android-TV-Client (read/playback)
- [ ] Auth/Pfad-Whitelist für `POST /api/organizer/roots` bei LAN-Betrieb
- [ ] Verwaiste `sprites.jpg/.json` aus Organizer-Schema v1 (vor Vorschau-Clips) ggf. aufräumen — Sprites seit v7 wieder genutzt (Scrub-Vorschau), Pfad/Format prüfen
- [ ] Vorschau-Clips (`core/preview_clip.py` + `clipPreview.ts`) auch im Video-Server statt Sprites?
- [ ] Momente: Waveform im Seekbar-Slot (`seekbar.ts` `.ht-pl-wave`) — braucht Peaks-Generator (oben)
- [ ] Intro-Skip: nur ein Intro-Moment pro Video; ggf. Outro/Recap als weitere Flags

## Infrastruktur
- [ ] webui Toolchain-Major-Upgrade (vite 5→6+/7, vitest 2→4+): schließt `npm audit`-Advisories (esbuild Dev-Server, @vitest/mocker). Aktuell nicht ausnutzbar (nur `vite build`/`vitest run`, keine Mocks) — siehe `webui/README.md`. Braucht Node-Baseline-Check fürs Docker-Image.
- [ ] Optionales HTTPS
- [ ] `_library_tools.py` (~2300 Zeilen) weiter splitten, sobald sichere Grenze gefunden
- [ ] `test_streaming_player_ui.py` (~2100 Zeilen) thematisch splitten
