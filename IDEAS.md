# Dashboard
- Dashboard. Ich will eine Übersichtsseite, die einem einen Überblick über die wichtigsten Funktionen gibt. - Dashboards sehen bei den jeweiligen Servern ähnlich aus (Fortschritt indizierung, Servereinstellungen, Todos, ...) können aber auch spezifische Unterfunktionen abbilden (zB. beim "Channel" den Sendeplan).
  - Hier sind auch Admin-funktionen möglich
- Zentrales dashboard: Gibt übersicht über alle Server. Hier könnten auch die Server-spezifischen Dashboards angezeigt werden. 
- Zu den jeweiligen Servern sollten hier auch Aufgaben angezeigt werden. Diese wären zB.
  - Video-server:
    - Konvertierungen vorschlagen (zB. Konvertierung zu .mp4 bei nicht streambaren files, die sonst gemuxed werden müssen). Würde per Klick direkt erledigt werden (altes file löschen).
    - fehlenden Folgen einer Serie
  - Audio-server
    - Liste mit Duplikaten bei Liedern (Hier könnte ein Link zur Playliste mit Duplikaten führen)
    - "Titel melden": Der Nutzer soll bei Titeln/Videos bei den Optionen "Warnung/flaggen/mdelden" (oder soetwas) haben. Zum Beispiel, wenn ein Song mittendrin aufhört oder rauscht. Der Song wird dann im Dashboard angezeigt.

# Scheduler und Indizierungsprozess (nachdem Dashboard fertig ist)
Der Indizierungsprozess soll neu strukturiert werden. Er soll ebenfalls Teil eines Schedulers werden.
- Indizierungs-plan
  - Hier soll eine grundlegende Strategie zur Indizierung der Medien festgelegt werden. unterschieden werden soll zwischen:
    - Serverstart/Laden einer Liste durch User/Laden einer Datei durch User/neu-laden durch user-anfrage
    - Klickt der nutzer zB. eine Liste an, so wird diese Aufgabe sofort in der queue nach oben geschoben - er soll nicht warten müssen, bis alle Thumbnails von irrelevanten serien generiert wurden. Ebenso, wenn zB. ein video gestartet wird, werden die videodaten sofort generiert.
  - Indizierungs-historie: Es soll eine Historie geben, die anzeigt, wann welche Ordner zuletzt indiziert wurden.
  - Beim Klick auf einen Ordner wird der cache geladen - nur, wenn der User auf "reload" klickt, wird der Ordner neu indiziert.
  - Thumbnails/Audio-scrolls sollen generell nicht erneuert werden, wenn sie bereits vorhanden sind. Diese Neugenerierung wäre nur bei User-Request nötig. 
- Eintrag/Übersicht im Dashboard
  - Zeitpunkte der letzten Synchronisierung und Indizierung. 
  - Fortschrittsbalken, was schon erledigt worden ist und was noch aussteht. (zB. 10 von 100 Dateien synchronisiert). 
- Topbar-Statusicon mit Fortschritt statt wegklickbarem Toast (`indexingToast.ts`); Klick = Details
- „Alle Titel anzeigen" (Server-Filter aus) als Tools-Option — Voll-Index über Scheduler drosseln (Design-Frage „Server-Filter vs. User-Filter" im Plan)
- Umsetzung Scheduler ist noch Unklar (zuerst scheduler, dann Indizierung, oder andersrum).
 
  ==> Dies ist nur eine Ansammlung von Gedanken. Vermutlich kennst du dich bei dem Thema viel besser aus, deshalb unterbreite gerne VOrschläge.

# Media-organizer Tools
  - Aus Video/mp3s können direkt clips rausgecuttet werden.

# Media-organizer Fotos
  - Bei Fotos sollte es "Gruppierung" geben - zB., wenn man mehrere Gruppenfotos hat, aber zur Übersichtlichkeit nur das beste sehen will, ohne die anderen löschen zu müssen.
  - Zu Fotos sollte man Geschichten verknüpfen können (.md-files B.)
  - Bei Fotos sollte es die Möglichkeit eines Zeitstrahles geben - so könnte man über ein Jahr hinwegfahren und die besten AUfnahmen nehmen immer proportional Zeit ein.

# Tags zum Filtern und ordnen.
  - tags können nicht nur "hart" gefiltert werden, sondern auch soft. (zB. bei Filmen: 2x Action, 1x zeichentrick -> rangliste/embedding wird angezeigt)
  - Soll auch für Embedding-ansiche verwendet werden können
  - Logik überschneidet sich mit der Umsetzung von intelligenten Wiedergabelisten im Audioserver. Potentielle Kern-Architektur sollte überdacht werden. 
  - In ANsichten können Hauptkategorien können mit einem Filter versehen werden (entweder hart (zB. Personen) mit Zustimmungswert (Personen-tag hat Zustimmungswert > 0.5)). Zusätzlich kann man die aktiven Filter zum Ordnen verwenden
    Beispiel:
    - Harter Filter: alle Songs mit Genre = Techno und Bewertung >= 3 Sternen
    - Ordnen nach:
  - Nützlich für alle Funktionen, in denen man häufiger die Medien wechselt (Audio, Organizer)

# Audio-Server
- Embedding-ansicht: Alle angezeigten Elemente einer Liste werden in einem 2D-Plot angezeigt, der die Ähnlichkeit der Elemente zueinander darstellt (Elemente als Kreisen mit Coverbild, Titel/Künstler).
  - Erweitertes Filtern/Sortierung sollte bereits umgesetzt sein
  - Die beiden höchstpriorisierten Kategorien werden automatisch für die Achsen ausgewählt. Die anderen Kategorien können per Filter ein- und ausgeblendet werden.
  - Neben Achsen wären Deckungsgrad variieren zB. eine Option, eine dritte Kategorie einzuordnen
  - Für weitere Kategorien könnte man eine Farbe zuordnen und diese stark/schwächer einfärben.
  - Im AUdioserver wäre diese ANsicht denkbar, um eine AUtomatische Playerfunktion zu implementieren. Die letzen/nächsten Tracks wären als Pfad im Embedding sichtbar. Welcher die nächsten Tracks werden, wird durch die nächsten potentiellen tracks bestimmt. Jeder Track hat von Haus aus ihm ähnliche Tracks, die versuchen, sich ihm anzunähern.
    - Der nächste Titel wird dann mit einem konfigurierbaren random-wert ausgewählt. bei einem random-wert von 0 schaut die playliste immmer gleich aus - bei höheren Werten wird einer der nächsten Tracks zufällig ausgewählt.
    - Zwischen Tracks gibt es einen Übergang. Diese können die Stimmung/BPM/etc. verändern. Um ein Set spannend zu halten, sollte in manchen Bereichen absichtlich ABwechslung stattfinden (so denke ich) - wie zum Beispiel unbekannte SOngs oder Stimmungswechsel einstreuen, oder aber auch ein Set nicht zu schnell (oder absichtlich) schneller oder langsamer werden lassen.
    - Als DJ sollte man deswegen einfach einstellen können, was man verändern will - zB. mehr Fokus auf Melodic, schneller, etc.
    - für die "nächsten" Tracks werden auch potentielle entwicklungen vorgeschlagen (standard-weg ist gleich dem bisherigen, anderer Hauptweg wäre zB. schneller/mehr bpm, ..)

- DJ-Mix Warteschlange (DJ-Alternative zur normalen Warteschlange)
  - Tracks in der Warteschlange werden als zusammenhängendes DJ-Set interpretiert
  - Track Metadaten (Titel, Interpret) sind ausgegraut im Hintergrund, im Vordergrund sieht man die Sinus-Waves der Tracks. (Vorbild Serato DJ)
  - Am Anfang und Ende der Tracks wird ein Fade-in und Fade-out angezeigt (Überlagerung der Track-kurven, immer 10 sek). In der Mitte des Übergangs soll auch der Track-Wechsel/Zeilenwechsel sein.  
    - während ein Track abspielt, sieht man das nicht nur unten im Player - sondern auch in der Liste.
  - Zwischen allen Songs werden potenzielle Übergänge analysiert. 
    - Bei gleichem BPM: überblenden
    - Bei unterschiedlichen BPM: über Pitching (Tempo anpassen)
    - Sind die Übergänge schlecht möglich, zum Beispiel wegen BPM, soll der Übergang in Signalfarbe eingefärbt werden (Je intensiver, desto schlimmer)
  - Vermutlich ist eine schönere Track-Analyse hilfreich. 

- Klangart/Tonart Mit Python herausfinden 
- BPM: `librosa` (extra) vs. eigene Implementierung entscheiden, fehlende Installation sauber melden
- "Tools"-funktionen immer am rechten Song-rand. 
  - Die "Tools"-Funktionen können momentan nur in der Listenansicht genutzt werden. Das soll auch in der Detailansicht möglich sein. 
  - Es gibt standardfunktionen, die unabhängig von der Listen- oder Detailansicht sind. Diese sollten immer am rechten Rand zu finden sein. Als Teil dieser Funktionen könnte man auch die Tools einblenden. 
  - Standardfunktionen sind zum Beispiel (Download/zu Favoriten hinzufügen/Optionen)
- "Tools & Einstellungen" Beinhaltet momentan Admin Tools (zb. Titelbearbeitung) sowie Einstellungen bezüglich der Benutzeroberfläche. Diese sollen getrennt werden. 
  - ANzeige/UserInterface:
    - Wenn aktiv -> blendet die Funktionen in den Tracks zum direkten benutzen ein (zB. Buttons zum Download, Favoriten, ...)
    - Diese Funktionen sollen auch immer im 3-Punkte-Menu verfügbar gemacht werden (instructions anpassen). 
  - Edit-Tools / Admin-Tools:
    - Hier befinden sich alle Funktionen, die Änderungen im Fallsystem nach sich ziehen. 
    - Auf der mobilen Version würde das bedeuten, dass nun Tasks an den Server geschickt werden. In der Desktop-Version können sie direkt geändert werden.
    
    
- Entwicklung+Planung: Dynamische Audio-Wiedergabelisten
  - Mit Shift+click sollen mehrere Wiedergabelisten ausgewählt werden können. Diese kann man dann zu einer intelligenten/Embedded-playlist zusammenführen. Diese Playlist wäre eine art Session-playlist.
  - Die ertellte Playlist erscheint zusammen mit den anderen.
  - Zusätzlich erscheint diese neue Playlist als kleiner Hint in den Playlisten, aus denen sie besteht. 
  Beispiel: Die Songs mit +4 Sternen aus 'HipHip -2000s'/'Pop -2000s' werden mit Schlagern kombiniert. Dann erscheint ein "used in"-Hinweis.
  Eventuell könnte man auch eine Art Vernetzung der Playlisten einführen (Graph). 

# WIlde ideen

- Allen Ordnern im Audio-Tool soll beim Start entsprechend des Regenbogens eine Farbe zugeordnet werden. Diese hat lediglich eine Bedeutung bei der Umrandung des Covers und bei den Buttons zum Verschieben der Tracks.




# Video-server

- Die "letzte Wiedergabe fortsetzen" soll nur bei der zuletzt gesehenen Folge (bei Hörbüchern immer) angewandt werden. Momentan starten willkürliche Folgen oft mittendrin, weil sie vor Ewigkeiten mal gesehen wurden.
- Bei serien (ducktales: staffel 1) erschienen die Folgen in der Liste mit unterschiedlichem Format links als Nummern (1-17), danach ging es weiter als „S01E12“. Das Problem waren falsche Dateinamen ("S01.E01" statt "S01E02"). Die Einrückung sollte aber trotzdem passen. Für solche Fälle sollte im Dashboard zusätzlich eine Warnung für die Datei erscheinen. Auch eine bessere Staffel/Folgeerkennung aus Strings über Regex wäre denkbar. 

- Idee: Fundamental-erweiterung:
  - My-history - die Fotos, Stammbaum, etc, werden erfasst. Dabei kann man zu einzelnen Urlauben, etc, Geschichten niederschreiben.
  - Fappify: Alle Bilder, die andere niemals sehen sollten, die aber deine sexualle Vorliebe abbilden.

- Idee: Anzeige eines Art "Embeddings" für Lieder
  - Lieder werden in einem 2D-Plot angezeigt, der die Ähnlichkeit der Lieder zueinander darstellt (Lieder als Kreisen mit Coverbild, Titel/Künstler)
  - Wichtig für das Embedding könnte zB. die BPM, das Genre, der Interpret, die Tonart, die Länge, Erscheinungsjahr, Hinzugefügt-am-Zeitpunkt, die Lautstärke, die Stimmung (zB. fröhlich, traurig, aggressiv) sein. Auch die Popularität (zB. Bewertung) könnte ein Faktor sein. Ebenfalls wären tags möglich.
  - Der Algorithmus könnte sich nun durch-"crawlen" und ähnliche Lieder in der Nähe anzeigen und diese als nächstes abspielen
  - Als Nutzer sollte man die insgesamt möglichen Lieder per Filter bestimmen können. Auch die Richtung (schneller, fröhlicher, ...) wären interessant
  - Die Embeddings könnten auch für die Suche genutzt werden. ZB. "ähnliche Lieder wie XY" oder "ähnliche Lieder wie das gerade gespielte Lied"
  - Es würde sich vermutlich um kein echtes Embedding handeln, sondern eher um eine Art "Feature-Space", der die Lieder in einem 2D-Raum anordnet. Die Ähnlichkeit könnte zB. über eine gewichtete Summe der Features berechnet werden. Zwei Embedding-faktoren wären 2d-mäßig anzeigbar, die Sterne könnten durch Farbe oder Größe dargestellt werden. Die anderen Faktoren könnten per Filter ein- und ausgeblendet werden.
  - Dieses Feature-space-embedding sollte titel - sowie Listenspezifische Features abbilden.  Für WIedergabelisten sollte man in einer Tabelle diese Features jeweils bewerten können. (zB. happy (rank 0-5), energy (0-5), party (0-5), sing (0-5))
  - Manche Playlists, zum Beispiel Hip Hop und Punk Rock, können beide das selbe Tempo haben, würden aber dennoch nicht zueinander passen. Hier könnte man entweder eine Distanz zueinander definieren oder auch schauen, ob die Embedding-Schritte zwischen den Playlisten ausreichen, um einen Weg vom einen zum anderen zu erstellen. 
  
- Layout/UX Instructions: funktionale Farben
  - Das folgende soll umgesetzt werden, insbesondere sollen aber auch die .github-Instructions dafür angepasst werden. Meine Anweisungen sind Vorschläge, vermutlich kennst du weitere/bessere UI-Sachen.
  - In der Gesamterfahrung sollen Farben nicht allzu dominant und auf Funktionalität ausgelegt sein (ähnlich wie bei einem Pioneer-DJ-Pult. Fokus auf Audio-server, da hier mehr gearbeitet wird als bei Video). Das heißt zB.::
    - zusammenhängende Funktionen haben ähnliche Farben.
      - Hat sich etwas wichtiges verändert, sollte es dort kurz blinken (blink-up wenn aktiv oder blink-down-short wenn inaktiviert)
      - Farben sind eher Zugehörigkeiten - Warnungen/Vorschläge sollten durch blinken/Glow sichtbar gemacht werden
    - Bei Farb-Änderungen sollte zur besseren Aufmerksamkeit die Elemente kurz blinken
    - Cover sollten [optionalerweise im .env-File einstellbar]  weniger gesättigt angezeigt werden, damit Signalfarben immer Signalfarben bleiben.
    - Wird ein neuer Titel zur Warteschlange hinzugefügt, sollte der Handle sanft grün blinken. SOlang Titel in der Warteschlange sind, glowt der Handle grün.
  - Die Bewertungs-Sterne sollten weniger Sättigung haben als bisher. dennoch passt die Farbe Gelb, da diese Info wichtig ist.
  - Bitte frage bei konkreten Ideen oder Problemen nach
- Strg+Z um die letzte Aktion rückgängig machen zu können? (Gute Idee? Zu komplex?)
- Ich hätte gerne eine zusätzliche Funktion bei Videos: die Möglichkeit, Clips zu erstellen. Die Idee ist, dass man einfach eine normale Serie schaut und Momente sieht, die sich gut für einen Clip eignen, ausgeschneiden werden können. Auch das Markieren interessanter Momente wäre hilfreich. Es handelt sich um eine etwas separate Entwicklung. Das ist mir klar.
- Im tools-modus sollen die anderen Metadaten wysiwig geändert werden können (z.B. Album, Interpret, Genre, Jahr, etc.). Das ist teilweise schon möglich, aber noch nicht vollständig umgesetzt.
- Es soll eine Listenansicht für Titel geben, in der (wie im windows ordner) die Metadaten Spaltenmäßig angezeigt werden. Die Spalten sollen auch ausgewählt werden können.
- wav/mp3 Organisation für DJs.
- bug: Deleted files landen in delete_me statt in den Papierkorb. Da es oft keinen gibt: Hier ist eigentlich der Windows-Papierkorb gemeint. Bitte prüfen, ob das möglich ist. Sonst würde der delete_me Ordner passen oder die Titel könnten umbenannt werden (leading-".", damit versteckt und nicht mehr in Liste sichtbar). Papierkorb-dateien im delete-me Ordner sollten im Dashboard als final löschbar angezeigt werden.
- Bei Serien sollte in der Listenanzeige nur Staffel/Folge 
- original-downloadname vs. syntaktisch korrekter Name
- podcast & Musik gleichzeitig laufen lassen
- TV-Idee: Stream der Wer wird Millionär Show aus dem Quiz Repository. Hier kann eine zufällige Person online teilnehmen. 
- Check if audiobook from metadata is possible too 
- Option zur Erweiterung/Anreicherung mit YouTube Downloads. 
- Drei ??? Alben sind aufeinanderfolgende Titel . automatisch erkennen/automatisch mergen?
- Tests haben immer eine Auswirkung auf den Serverzustand. Kann man tests iwie besser mocken?
- Musik abspielen, während man ein Hörbuch hört?
- Layout Erweiterung: In Spotify und iTunes sind Wiedergabelisten üblicherweise an der linken Seite und die Titel in einem Fenster an der rechten. Dieses Design soll hier auch so umgesetzt werden. 
- alle docs ins englische überseetzen.

- Funktion: Metadaten zu Liedern/Serien aus bestimmten Schnittstellen laden und in die Datenbank eintragen. (zB. Albumcover, Interpret, Genre, Jahr, ...). Metadaten nicht automatisch ändern (Eintrag im Dashboard)



### Channel (TV)
- NAS-Test: Echtzeit-Playout (Decode + Encode 720p) auf Synology-CPU? `h264_vaapi` (`/dev/dri`) ungetestet; sonst `HOMETOOLS_CHANNEL_RESOLUTION` senken
- Deinterlace (`yadif`) für interlaced Quellen fehlt
- Raw-Frames durch Python ≈ 35 MB/s bei 720p — bei Bedarf Frame-Pipe optimieren
- Android-TV-Client: `/live.m3u8` + `/api/channel/now` (Media3 HLS)
- Zeitslots/Sendeplan (z. B. 20:15 Film) + EPG-Ansicht über `upcoming()`
- Audiospur-Wahl (Sprache) statt erster Audiospur; Untertitel
- Audio-Stills: Titel/Artist per `drawtext` einblenden
- PWA/Manifest für Channel-Seite
- Core-Player: nur Live — falls migriert, `controls` mit `time:false`, Seekbar `seekable:false`, kein Seek; Momente sinnlos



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


## Backlog — Low / Experimental

- „MTV"-Modus, „Sleep Mode", Photo-Management-Server
- HTTP-Obscurification (Port-Knock)

---

Vollständiger Implementierungsplan mit Backlog: **[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)**

**Aktuell:** Management-Server & Scheduler, Metadata-Editing
**Nächste:** Phase 3 — Native iOS Apps

- Für folgende Medien soll der letzte Abspielzeitpunkt gespeichert werden
  - Serien: Die letzte Folge + Zeitstempel
  - Hörbücher: Das letzte Kapitel + Zeitstempel. Hörbücher müssen markiert werden, befinden sich in passenden Ordnern befinden sich in passenden Ordnern (einstellbar) oder werden erkannt (Bei abspielzeit > 15min?)
