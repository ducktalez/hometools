# Ideas (Brainstorm)

Rohe Ideen, nicht ausgearbeitet, keine Reihenfolge. Umsetzbare Aufgaben
stehen in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

**Promotion:** Idee wird erst Plan-Eintrag, wenn Scope + TODO-Liste klar
sind. Dann hier entfernen.

## Embedding-/Feature-Space-Ansicht

Voraussetzung: Tags in Audio/Video, BPM/Tonart-Analyse, erweiterte
Filter/Sortierung (Plan Phase 4).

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

Voraussetzung: Smart-Playlist-Kaskaden (Design Discussion im Plan).
Mehrfachauswahl/Session-Playlist selbst steht im Plan (Phase 5).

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
- Native iOS Apps (WebView-Wrapper) → [plans/native_app_plan.md](plans/native_app_plan.md) (postponed)
