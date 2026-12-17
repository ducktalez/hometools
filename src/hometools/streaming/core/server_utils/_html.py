"""HTML skeleton builder — ``render_media_page`` is the single page template."""

from __future__ import annotations

import html
import json

from ._css import render_base_css
from ._pwa import render_pwa_head_tags
from ._static import get_static_css_tags, get_static_script_tag
from ._svg import (
    SVG_BACK,
    SVG_BOARD,
    SVG_CAST,
    SVG_CHECK,
    SVG_CHEVRON_RIGHT,
    SVG_CHEVRONS_DOWN,
    SVG_CHEVRONS_UP,
    SVG_CLOSE_X,
    SVG_DOTS,
    SVG_DOWNLOAD,
    SVG_EDIT,
    SVG_EXPAND,
    SVG_FILTER,
    SVG_FLAG_DE,
    SVG_FLAG_EN,
    SVG_FLAG_ES,
    SVG_FLAG_FR,
    SVG_FLAG_IT,
    SVG_FLAG_JA,
    SVG_FLAG_KO,
    SVG_FLAG_PT,
    SVG_FLAG_RU,
    SVG_FLAG_ZH,
    SVG_FOLDER,
    SVG_FOLDER_PLAY,
    SVG_FULLSCREEN,
    SVG_GRID,
    SVG_HIST_BACK,
    SVG_HIST_FWD,
    SVG_HISTORY,
    SVG_HOME,
    SVG_LYRICS,
    SVG_NEXT,
    SVG_PAUSE,
    SVG_PIN,
    SVG_PIP,
    SVG_PLAY,
    SVG_PLAYLIST,
    SVG_PLUS,
    SVG_PREV,
    SVG_QUEUE,
    SVG_REFRESH,
    SVG_REPEAT,
    SVG_SHUFFLE,
    SVG_SIDEBAR,
    SVG_SKIP_INTRO,
    SVG_SMART_PLAYLIST,
    SVG_STAR,
    SVG_STAR_EMPTY,
    SVG_TRASH,
)


def _render_player_config_json(
    *,
    item_noun: str,
    emoji: str,
    api_path: str,
    safe_mode: bool,
    enable_shuffle: bool,
    enable_repeat: bool,
    enable_skip_intro: bool,
    enable_rating_write: bool,
    min_rating: int,
    debug_filter: bool,
    enable_recent: bool,
    enable_auto_resume: bool,
    crossfade_duration: int,
    enable_metadata_edit: bool,
    enable_lyrics: bool,
    enable_playlists: bool,
    playlist_sync_interval_ms: int,
    language_groups_json: str,
    default_language: str,
    bpm_min: int,
    bpm_max: int,
    root_label: str,
) -> str:
    """Build the ``#ht-config`` JSON blob read by ``webui/src/config.ts`` (``PlayerConfig``).

    Includes ``icons`` (``SVG_*`` from ``_svg.py``, keyed by suffix) so icons stay single-sourced.
    """
    try:
        language_groups = json.loads(language_groups_json) if language_groups_json else {}
    except (TypeError, ValueError):
        language_groups = {}
    try:
        from hometools.config import get_audiobook_dirs

        audiobook_dirs = get_audiobook_dirs()
    except Exception:
        audiobook_dirs = []
    icons = {
        "PLAY": SVG_PLAY,
        "PAUSE": SVG_PAUSE,
        "DOWNLOAD": SVG_DOWNLOAD,
        "CHECK": SVG_CHECK,
        "FOLDER_PLAY": SVG_FOLDER_PLAY,
        "PIN": SVG_PIN,
        "STAR": SVG_STAR,
        "STAR_EMPTY": SVG_STAR_EMPTY,
        "REPEAT": SVG_REPEAT,
        "FILTER": SVG_FILTER,
        "EDIT": SVG_EDIT,
        "PLAYLIST": SVG_PLAYLIST,
        "SMART_PLAYLIST": SVG_SMART_PLAYLIST,
        "QUEUE": SVG_QUEUE,
        "TRASH": SVG_TRASH,
        "DOTS": SVG_DOTS,
        "REFRESH": SVG_REFRESH,
        "CHEVRON_RIGHT": SVG_CHEVRON_RIGHT,
        "HOME": SVG_HOME,
        "HISTORY": SVG_HISTORY,
        "FOLDER": SVG_FOLDER,
        "PLUS": SVG_PLUS,
        "CHEVRONS_DOWN": SVG_CHEVRONS_DOWN,
        "CHEVRONS_UP": SVG_CHEVRONS_UP,
        "FLAG_DE": SVG_FLAG_DE,
        "FLAG_EN": SVG_FLAG_EN,
        "FLAG_FR": SVG_FLAG_FR,
        "FLAG_ES": SVG_FLAG_ES,
        "FLAG_IT": SVG_FLAG_IT,
        "FLAG_JA": SVG_FLAG_JA,
        "FLAG_KO": SVG_FLAG_KO,
        "FLAG_ZH": SVG_FLAG_ZH,
        "FLAG_PT": SVG_FLAG_PT,
        "FLAG_RU": SVG_FLAG_RU,
    }
    config = {
        "itemNoun": item_noun,
        "fileEmoji": emoji,
        "apiPath": api_path,
        "enableOffline": not safe_mode,
        "enableShuffle": enable_shuffle,
        "enableRepeat": enable_repeat,
        "enableSkipIntro": enable_skip_intro,
        "enableRatingWrite": enable_rating_write,
        "minRating": min_rating,
        "debugFilter": debug_filter,
        "enableRecent": enable_recent,
        "enableAutoResume": enable_auto_resume,
        "crossfadeDuration": crossfade_duration,
        "enableMetadataEdit": enable_metadata_edit,
        "enableLyrics": enable_lyrics,
        "enablePlaylists": enable_playlists,
        "playlistSyncIntervalMs": playlist_sync_interval_ms,
        "languageGroups": language_groups,
        "defaultLanguage": default_language,
        "rootLabel": root_label,
        "audiobookDirs": audiobook_dirs,
        "bpmMin": bpm_min,
        "bpmMax": bpm_max,
        "icons": icons,
    }
    # "</" -> "<\/" prevents premature </script> termination; valid JSON escape.
    return json.dumps(config).replace("</", "<\\/")


def render_media_page(
    *,
    title: str,
    emoji: str,
    items_json: str,
    media_element_tag: str,
    extra_css: str = "",
    api_path: str,
    item_noun: str = "track",
    theme_color: str = "#1db954",
    safe_mode: bool = False,
    enable_shuffle: bool = False,
    enable_repeat: bool = False,
    enable_rating_write: bool = False,
    enable_metadata_edit: bool = False,
    enable_recent: bool = True,
    enable_lyrics: bool = False,
    enable_playlists: bool = False,
    playlist_sync_interval_ms: int = 30000,
    min_rating: int = 0,
    enable_auto_resume: bool = True,
    crossfade_duration: int = 0,
    debug_filter: bool = False,
    language_groups_json: str = "{}",
    default_language: str = "de",
    enable_skip_intro: bool = False,
    bpm_min: int = 60,
    bpm_max: int = 180,
) -> str:
    """Build the complete HTML page for a media streaming UI.

    The page starts in folder-grid view.  Clicking a folder shows the
    track list with the player.  A back button returns to the grid.
    *media_element_tag* should be ``audio`` or ``video``.

    *enable_rating_write* adds clickable rating stars to the player bar
    and wires up the ``POST /api/<media>/rating`` endpoint (audio only).

    *enable_metadata_edit* adds a pencil edit button per track that opens
    an inline modal for editing title / artist / album tags (audio only).
    Wires up to ``POST /api/<media>/metadata/edit``.
    """
    css = render_base_css() + extra_css
    config_json = _render_player_config_json(
        item_noun=item_noun,
        emoji=emoji,
        api_path=api_path,
        safe_mode=safe_mode,
        enable_shuffle=enable_shuffle,
        enable_repeat=enable_repeat,
        enable_skip_intro=enable_skip_intro,
        enable_rating_write=enable_rating_write,
        min_rating=min_rating,
        debug_filter=debug_filter,
        enable_recent=enable_recent,
        enable_auto_resume=enable_auto_resume,
        crossfade_duration=crossfade_duration,
        enable_metadata_edit=enable_metadata_edit,
        enable_lyrics=enable_lyrics,
        enable_playlists=enable_playlists,
        playlist_sync_interval_ms=playlist_sync_interval_ms,
        language_groups_json=language_groups_json,
        default_language=default_language,
        bpm_min=bpm_min,
        bpm_max=bpm_max,
        root_label="Video" if media_element_tag == "video" else "Audio",
    )
    # Vite/TS migration Phase 4/5 (docs/IMPLEMENTATION_PLAN.md): the built
    # webui bundle (if present — see server_utils/_static.py) provides
    # already-ported symbols (fmtTime/escHtml/formatBytes, ...) as `window.*`
    # globals. It must load BEFORE the inline script below so the legacy
    # concatenated JS's bare identifier references resolve via the scope
    # chain. Empty string (no tag rendered) when the bundle hasn't been
    # built yet — see webui/README.md for the local build command.
    static_script_tag = get_static_script_tag()
    # Ported CSS modules — linked after the inline <style> so they win.
    static_css_tags = get_static_css_tags()
    is_video = media_element_tag == "video"
    pwa_tags = "" if safe_mode else render_pwa_head_tags(theme_color=theme_color, standalone=not is_video)
    shuffle_btn_html = (
        f'<button class="ctrl-btn shuffle-btn" id="btn-shuffle" title="Shuffle">{SVG_SHUFFLE}</button>' if enable_shuffle else ""
    )
    repeat_btn_html = (
        f'<button class="ctrl-btn repeat-btn" id="btn-repeat" title="Wiederholen">{SVG_REPEAT}</button>' if enable_repeat else ""
    )
    queue_peek_html = (
        '<div class="queue-peek-handle" id="queue-peek-handle" title="Warteschlange \u00f6ffnen">'
        '<div class="queue-peek-bar"></div>'
        '<span class="queue-peek-badge" id="queue-peek-badge"></span>'
        "</div>"
    )

    sw_register = (
        ""
        if safe_mode
        else """
  <script>
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(function(){});
    }
  </script>"""
    )
    _tools_toggle_btn = '<button type="button" class="tools-pill-toggle" id="tools-pill-toggle" title="Tool-Modus aktivieren"></button>'
    mode_controls_html = (
        '<span class="downloaded-pill is-offline" id="downloaded-pill">Safe Mode</span>'
        f'<span class="tools-pill-wrap" id="tools-pill-wrap">'
        f'<span class="tools-pill" id="tools-pill" title="Tools &amp; Einstellungen \u00f6ffnen">Tools</span>'
        f"{_tools_toggle_btn}</span>"
        if safe_mode
        else (
            f'<span class="tools-pill-wrap" id="tools-pill-wrap">'
            f'<span class="tools-pill" id="tools-pill" title="Tools &amp; Einstellungen \u00f6ffnen">Tools</span>'
            f"{_tools_toggle_btn}</span>"
        )
    )
    board_link_html = (
        f'<a class="audit-btn" id="board-btn" href="/board" title="Aufgaben-Board (fehlende Folgen)">{SVG_BOARD}</a>' if is_video else ""
    )
    tools_panel_html = f"""
  <div class="tools-panel-backdrop" id="tools-panel-backdrop" hidden>
    <div class="tools-panel">
      <div class="tools-panel-header">
        <div class="tools-panel-title">Tools &amp; Einstellungen</div>
        {board_link_html}<a class="audit-btn" id="audit-btn" href="/audit" title="\u00c4nderungsverlauf">{SVG_HISTORY}</a>
      </div>
      <button class="tools-activate-all" id="tools-activate-all" title="Tool-Modus mit den konfigurierten Einstellungen aktivieren">Tool-Modus aktivieren</button>

      <div class="tools-section-heading">Titelbearbeitung</div>
      <div class="tools-item">
        <div>
          <div class="tools-item-label">Inline-Ratings</div>
          <div class="tools-item-desc">Bewertungssterne direkt in der Track-Liste anzeigen</div>
        </div>
        <label class="tools-toggle">
          <input type="checkbox" id="tool-inline-ratings">
          <span class="tools-toggle-track"></span>
        </label>
      </div>
      <div class="tools-item">
        <div>
          <div class="tools-item-label">BPM berechnen</div>
          <div class="tools-item-desc">Fehlende BPM-Werte per Klick auf die Pille automatisch berechnen und speichern</div>
        </div>
        <label class="tools-toggle">
          <input type="checkbox" id="tool-bpm-calc">
          <span class="tools-toggle-track"></span>
        </label>
      </div>
      <div class="tools-item">
        <div>
          <div class="tools-item-label">Dateien verschieben</div>
          <div class="tools-item-desc">Songs in andere Ordner verschieben (2x2 Schnellwahl + Dropdown)</div>
        </div>
        <label class="tools-toggle">
          <input type="checkbox" id="tool-file-mover">
          <span class="tools-toggle-track"></span>
        </label>
      </div>

      <div class="tools-section-heading">Bibliothek</div>
      <div class="tools-item">
        <div>
          <div class="tools-item-label">Downloads</div>
          <div class="tools-item-desc">Download-Buttons pro Track anzeigen</div>
        </div>
        <label class="tools-toggle">
          <input type="checkbox" id="tool-downloads" checked>
          <span class="tools-toggle-track"></span>
        </label>
      </div>
      <div class="tools-item">
        <div>
          <div class="tools-item-label">Zur Playlist hinzuf&uuml;gen</div>
          <div class="tools-item-desc">Playlist-Buttons pro Track anzeigen</div>
        </div>
        <label class="tools-toggle">
          <input type="checkbox" id="tool-playlists" checked>
          <span class="tools-toggle-track"></span>
        </label>
      </div>
      <div class="tools-item">
        <div>
          <div class="tools-item-label">Duplikate suchen</div>
          <div class="tools-item-desc">Doppelte Dateien in der Bibliothek finden</div>
          <button class="dupe-show-link" id="dupe-show-link"></button>
        </div>
        <label class="tools-toggle">
          <input type="checkbox" id="tool-duplicates">
          <span class="tools-toggle-track"></span>
        </label>
      </div>

      <div class="tools-section-heading">Globale Tools</div>
      <div class="tools-item">
        <div>
          <div class="tools-item-label">Ordnerdaten aller Ordner erneuern</div>
          <div class="tools-item-desc">Katalog komplett neu einlesen und Ordnermetadaten aktualisieren</div>
        </div>
        <button type="button" class="tools-global-refresh-btn" id="tools-global-refresh-btn">Jetzt erneuern</button>
      </div>

      <button class="tools-panel-close" id="tools-panel-close">Schlie&szlig;en</button>
    </div>
  </div>
  <div class="dupe-panel-backdrop" id="dupe-panel-backdrop" hidden>
    <div class="dupe-panel">
      <div class="dupe-panel-title">Duplikate</div>
      <div class="dupe-panel-subtitle" id="dupe-panel-subtitle"></div>
      <div id="dupe-panel-body"></div>
      <button class="dupe-panel-play-all" id="dupe-panel-play-all">Alle Duplikate abspielen</button>
      <button class="dupe-panel-close" id="dupe-panel-close">Schließen</button>
    </div>
  </div>"""
    offline_library_html = (
        ""
        if safe_mode
        else """
  <div class="offline-library" id="offline-library" hidden>
    <div class="offline-panel">
      <div class="offline-head">
        <div class="offline-title-wrap">
          <div class="offline-title">Offline-Bibliothek</div>
          <div class="offline-subtitle">Gespeicherte Downloads verwalten und direkt offline abspielen</div>
        </div>
        <button class="offline-close" id="offline-close" title="Schließen">Schließen</button>
      </div>
      <div class="offline-summary" id="offline-storage-summary">Noch keine Offline-Downloads.</div>
      <div class="offline-summary-detail" id="offline-storage-detail"></div>
      <div class="offline-toolbar">
        <select id="offline-sort">
          <option value="newest">Neueste zuerst</option>
          <option value="oldest">Älteste zuerst</option>
          <option value="title">Titel A–Z</option>
          <option value="size">Größte zuerst</option>
        </select>
        <button class="offline-action-btn" id="offline-persist-btn" type="button">Speicher persistent halten</button>
        <button class="offline-action-btn" id="offline-prune-btn" type="button">Alte Downloads aufräumen</button>
      </div>
      <ul class="offline-download-list" id="offline-download-list"></ul>
    </div>
  </div>"""
    )

    edit_modal_html = (
        ""
        if not enable_metadata_edit
        else """
  <!-- metadata edit modal -->
  <div class="edit-modal-backdrop" id="edit-modal-backdrop" hidden>
    <div class="edit-modal" role="dialog" aria-modal="true" aria-labelledby="edit-modal-heading">
      <div class="edit-modal-heading" id="edit-modal-heading">Metadaten bearbeiten</div>
      <div class="edit-field">
        <label for="edit-modal-title-input">Titel</label>
        <input id="edit-modal-title-input" type="text" autocomplete="off" />
      </div>
      <div class="edit-field">
        <label for="edit-modal-artist-input">Interpret</label>
        <input id="edit-modal-artist-input" type="text" autocomplete="off" />
      </div>
      <div class="edit-field">
        <label for="edit-modal-album-input">Album <span style="color:var(--sub);font-size:0.75rem">(optional)</span></label>
        <input id="edit-modal-album-input" type="text" autocomplete="off" />
      </div>
      <div class="edit-field" id="edit-modal-rating-field">
        <label>Bewertung</label>
        <div class="edit-modal-rating" id="edit-modal-rating"></div>
      </div>
      <input type="hidden" id="edit-modal-path" />
      <input type="hidden" id="edit-modal-idx" />
      <div class="edit-modal-actions">
        <button class="edit-modal-cancel" id="edit-modal-cancel-btn">Abbrechen</button>
        <button class="edit-modal-save" id="edit-modal-save-btn">Speichern</button>
      </div>
    </div>
  </div>"""
    )

    playlist_pill_html = ""  # Pill entfernt — Playlists als Pseudo-Ordner unter Downloaded

    playlist_library_html = ""  # Library-Panel entfernt — Playlists als Pseudo-Ordner

    playlist_modal_html = (
        ""
        if not enable_playlists or safe_mode
        else """
  <div class="playlist-modal-backdrop" id="playlist-modal-backdrop" hidden>
    <div class="playlist-modal" role="dialog" aria-modal="true">
      <div class="playlist-modal-heading">Zur Playlist hinzuf\u00fcgen</div>
      <ul class="playlist-modal-list" id="playlist-modal-list"></ul>
      <div class="playlist-modal-new">
        <input id="playlist-modal-new-name" type="text" placeholder="Neue Playlist\u2026" autocomplete="off" />
        <button id="playlist-modal-new-btn">Erstellen</button>
      </div>
      <div class="playlist-modal-close"><button id="playlist-modal-close-btn">Abbrechen</button></div>
    </div>
  </div>"""
    )

    recent_section_html = (
        """  <div class="recent-section" id="recent-section" hidden>
    <div class="recent-section-title">Zuletzt gespielt</div>
    <div class="recent-scroll"></div>
  </div>"""
        if enable_recent
        else ""
    )

    lyrics_btn_html = (
        f'<button class="ctrl-btn lyrics-btn" id="btn-lyrics" title="Songtext anzeigen">{SVG_LYRICS}</button>' if enable_lyrics else ""
    )
    lyrics_panel_html = (
        f"""  <div class="lyrics-panel" id="lyrics-panel">
    <div class="lyrics-panel-head">
      <span class="lyrics-panel-title">Songtext</span>
      <button class="lyrics-close-btn" id="lyrics-close-btn" title="Schlie\u00dfen">{SVG_CLOSE_X}</button>
    </div>
    <div class="lyrics-body" id="lyrics-body">
      <div class="lyrics-loading">Lade Songtext\u2026</div>
    </div>
  </div>"""
        if enable_lyrics
        else ""
    )

    queue_panel_html = """  <div class="queue-panel" id="queue-panel">
    <div class="queue-drag-handle" id="queue-drag-handle"><div class="queue-drag-handle-bar"></div></div>
    <div class="queue-panel-head">
      <span class="queue-panel-title">Warteschlange</span>
      <div style="display:flex;align-items:center;gap:0.5rem">
        <button class="queue-close-btn" id="queue-clear-btn" title="Alle entfernen" style="font-size:0.72rem;display:none">Leeren</button>
        <button class="queue-close-btn" id="queue-close-btn" title="Schlie\u00dfen">\u00d7</button>
      </div>
    </div>
    <div class="queue-body" id="queue-body">
      <div class="queue-empty">Die Warteschlange ist leer.</div>
    </div>
  </div>"""

    player_bar_html = f"""
  <div class="player-bar classic{" view-hidden" if is_video else ""}">
    {queue_peek_html}
    <img class="track-thumb player-thumb-clickable" id="player-thumb" src="" alt="" style="visibility:hidden" title="Zum aktuellen Titel in der Liste springen">
    <div class="player-info">
      <div class="player-title"  id="player-title">No {item_noun} selected</div>
      <div class="player-artist" id="player-artist">&ndash;</div>
      <div class="player-meta-row">
        <div class="player-rating" id="player-rating" hidden></div>
        {lyrics_btn_html}
      </div>
    </div>
    <div class="player-controls">
      <button class="ctrl-btn"            id="btn-prev" title="Previous">{SVG_PREV}</button>
      <button class="ctrl-btn play-pause" id="btn-play" title="Play / Pause">{SVG_PLAY}</button>
      <button class="ctrl-btn"            id="btn-next" title="Next">{SVG_NEXT}</button>
      <button class="ctrl-btn pip-btn"    id="btn-pip"  title="Bild-in-Bild" hidden>{SVG_PIP}</button>
      {shuffle_btn_html}
      {repeat_btn_html}
    </div>
    <div class="progress-wrap">
      <span class="time-label"     id="time-cur">0:00</span>
      <div class="progress-track" id="progress-track">
        <canvas id="waveform-canvas" class="waveform-canvas"></canvas>
        <input type="range" id="progress-bar" min="0" step="0.1" value="0" />
        <div class="thumb-preview" id="thumb-preview">
          <canvas id="thumb-canvas" width="160" height="90"></canvas>
          <span class="thumb-time" id="thumb-time"></span>
        </div>
      </div>
      <span class="time-label end" id="time-dur">0:00</span>
    </div>
    <div class="player-bar-actions" id="player-bar-actions"></div>
{lyrics_panel_html}
  </div>"""

    # Build the player section: video mode → overlay modal, audio mode → inline bar
    if is_video:
        skip_intro_html = (
            '\n    <button class="video-skip-intro-btn" id="video-skip-intro-btn" hidden>'
            f"{SVG_SKIP_INTRO}<span>Intro \u00fcberspringen</span></button>"
            if enable_skip_intro
            else ""
        )
        player_section_html = f"""  <!-- Video overlay (replaces bottom player bar in video mode) -->
  <div class="video-overlay view-hidden" id="video-overlay">
    <div class="video-overlay-header">
      <button class="video-overlay-close" id="video-close-btn" title="Zur\u00fcck zur Liste">{SVG_BACK}</button>
      <span class="video-overlay-title-text" id="video-overlay-title-text"></span>
      <button class="video-cast-btn" id="video-cast-btn" title="Auf Fernseher streamen" hidden>{SVG_CAST}</button>
      <button class="video-fs-btn" id="video-fs-btn" title="Vollbild">{SVG_FULLSCREEN}</button>
    </div>
    <div class="video-wrap">
      <video id="player" preload="auto" playsinline autopictureinpicture></video>{skip_intro_html}
    </div>
{player_bar_html}
  </div>
  <!-- Floating mini-player (when exiting overlay via Escape / fullscreenchange) -->
  <div class="video-float-container" id="video-float-container">
    <div id="video-float-wrap" style="width:100%;height:100%"></div>
    <div class="video-float-controls">
      <button class="video-float-btn" id="float-expand-btn" title="Zur\u00fcck zum Video">{SVG_EXPAND}</button>
      <button class="video-float-btn" id="float-close-btn" title="Schlie\u00dfen">{SVG_CLOSE_X}</button>
    </div>
  </div>
  <!-- Video mini bar (compact strip when overlay is closed but video active) -->
  <div class="video-mini-bar" id="video-mini-bar" hidden>
    <img class="track-thumb" id="mini-thumb" src="" alt="" style="display:none">
    <div class="mini-info">
      <div class="mini-title" id="mini-title"></div>
      <div class="mini-artist" id="mini-artist"></div>
    </div>
    <button class="mini-btn mini-expand-btn" id="mini-expand-btn" title="Video \u00f6ffnen">{SVG_EXPAND}</button>
    <button class="mini-btn mini-play-btn" id="mini-play-btn">{SVG_PLAY}</button>
  </div>"""
    else:
        player_section_html = f"""  <audio id="player" preload="auto" playsinline></audio>
{player_bar_html}"""

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>{html.escape(title)}</title>
{pwa_tags}
  <style>{css}</style>
  {static_css_tags}
</head>
<body>
  <header>
    <div class="hdr-nav">
      <button class="hist-btn sidebar-toggle" id="sidebar-toggle" title="Navigation ein-/ausblenden" aria-controls="nav-sidebar" aria-expanded="false">{SVG_SIDEBAR}</button>
      <button class="hist-btn" id="hist-back-btn" title="Seite zurück" disabled>{SVG_HIST_BACK}</button>
      <button class="hist-btn" id="hist-fwd-btn" title="Seite vorwärts" disabled>{SVG_HIST_FWD}</button>
      <button class="logo-home-btn" id="header-logo" title="Zurück zur Startseite">{SVG_HOME}</button>
      <button class="back-btn" id="back-btn" title="Eine Ebene nach oben" disabled>{SVG_CHEVRON_RIGHT}</button>
    </div>
    <nav class="breadcrumb" id="breadcrumb"></nav>
    <div class="hdr-actions">
      <button class="view-toggle" id="view-toggle" title="Ansicht wechseln">{SVG_GRID}</button>
      {mode_controls_html}
      {playlist_pill_html}
      <input id="global-search-input" class="header-search ht-search-box view-hidden" type="search" autocomplete="off" />
    </div>
  </header>

  <!-- shell: nav sidebar (left) + content pane (right); layout classes set by webui/src/sidebar -->
  <div class="ht-shell" id="ht-shell">
  <aside class="ht-sidebar" id="nav-sidebar" aria-label="Navigation"></aside>
  <main class="ht-content" id="ht-content">

  <!-- recently played (root view only, hidden until JS populates) -->
  {recent_section_html}

  <!-- folder grid (default view) -->
  <div class="folder-grid" id="folder-grid"></div>

  <!-- filter bar (visible inside a folder) -->
  <div class="filter-bar view-hidden">
    <div class="search-wrap">
      <input id="search-input" class="ht-search-box" type="search" placeholder="Suche\u2026" autocomplete="off" />
      <span class="track-count" id="track-count"></span>
    </div>
    <select id="sort-field">
      <option value="custom">Liste &#x21C5;</option>
      <option value="title">Title &#x21C5;</option>
      <option value="artist">Artist &#x21C5;</option>
      <option value="path">Path &#x21C5;</option>
      <option value="recent">Neueste &#x21C5;</option>
    </select>
    <button class="filter-chip" id="filter-combined" title="Filtern (Bewertung, Favoriten, Genre)"></button>
    <button class="filter-chip" id="filter-hidden" title="Ausgeblendete Songs anzeigen" style="display:none"></button>
  </div>

  <!-- track list (visible inside a folder) -->
  <div class="track-list-wrap view-hidden" id="track-view">
    <ul class="track-list" id="track-list"></ul>
  </div>

  </main>
  </div>

{offline_library_html}
{tools_panel_html}
{edit_modal_html}
{queue_panel_html}
{playlist_library_html}
{playlist_modal_html}

{player_section_html}

  <script id="ht-config" type="application/json">{config_json}</script>
  <script id="initial-data" type="application/json">{items_json}</script>
  {static_script_tag}
{sw_register}
</body>
</html>
"""
