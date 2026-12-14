"""Configuration management for hometools.

Loads settings from environment variables / .env file.
Never commit secrets to source control – use .env instead.
"""

import os
from pathlib import Path

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass  # python-dotenv is optional; env vars can be set externally


def _get_path_from_env(name: str, default: Path) -> Path:
    """Return a filesystem path from the environment or a default value."""
    raw = os.environ.get(name)
    return Path(raw).expanduser() if raw else default.expanduser()


def _get_int_from_env(name: str, default: int) -> int:
    """Return an integer environment variable, raising a clear error on invalid input."""
    raw = os.environ.get(name)
    if raw in (None, ""):
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise RuntimeError(f"{name} must be an integer, got: {raw!r}") from exc


def _get_bool_from_env(name: str, default: bool = False) -> bool:
    """Return a boolean environment variable with a permissive parser."""
    raw = os.environ.get(name)
    if raw in (None, ""):
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def get_tmdb_api_key() -> str:
    """Return the TMDB API key from the environment."""
    key = os.environ.get("TMDB_API_KEY", "")
    if not key:
        raise RuntimeError(
            "TMDB_API_KEY is not set. Create a .env file with TMDB_API_KEY=your_key or export it as an environment variable."
        )
    return key


def get_delete_dir() -> Path:
    """Return the soft-delete directory from the environment, with a sensible default."""
    return Path(os.environ.get("HOMETOOLS_DELETE_DIR", Path.home() / "Music" / "DELETE_ME"))


# ---------------------------------------------------------------------------
# Audio streaming
# ---------------------------------------------------------------------------


def get_audio_library_dir() -> Path:
    """Return the local audio library used by the streaming prototype."""
    return _get_path_from_env(
        "HOMETOOLS_AUDIO_LIBRARY_DIR",
        Path.home() / "Music/hometools/audio-library",
    )


def get_audio_nas_dir() -> Path:
    """Return the mounted NAS source directory for manual audio syncs."""
    return _get_path_from_env(
        "HOMETOOLS_AUDIO_NAS_DIR",
        Path.home() / "Music" / "hometools" / "audio-nas",
    )


# ---------------------------------------------------------------------------
# Video streaming
# ---------------------------------------------------------------------------


def get_video_library_dir() -> Path:
    """Return the local video library used by the streaming prototype."""
    return _get_path_from_env(
        "HOMETOOLS_VIDEO_LIBRARY_DIR",
        Path.home() / "Videos/clips",
    )


def get_video_nas_dir() -> Path:
    """Return the mounted NAS source directory for manual video syncs."""
    return _get_path_from_env(
        "HOMETOOLS_VIDEO_NAS_DIR",
        Path.home() / "Videos/clips",
    )


# ---------------------------------------------------------------------------
# Streaming bind
# ---------------------------------------------------------------------------


def get_stream_host() -> str:
    """Return the bind host for the local streaming web server."""
    return os.environ.get("HOMETOOLS_STREAM_HOST", "127.0.0.1")


def get_stream_port() -> int:
    """Return the shared default port (used by single-server commands)."""
    return _get_int_from_env("HOMETOOLS_STREAM_PORT", 8010)


def get_audio_port() -> int:
    """Return the port for the audio streaming server."""
    return _get_int_from_env("HOMETOOLS_AUDIO_PORT", get_stream_port())


def get_video_port() -> int:
    """Return the port for the video streaming server."""
    return _get_int_from_env("HOMETOOLS_VIDEO_PORT", get_stream_port() + 1)


def get_stream_bind() -> tuple[str, int]:
    """Return host and port tuple for the local streaming web server."""
    return get_stream_host(), get_stream_port()


def get_stream_index_cache_ttl() -> int:
    """Return the TTL for cached streaming indexes in seconds.

    A longer TTL avoids expensive full-library rescans on frequent reloads,
    while background refresh keeps stale snapshots up to date.

    Default is 1800 s (30 min) — a reasonable balance for home-NAS usage where
    the library rarely changes during a viewing session.  The indexing toast
    appears for the duration of each background rebuild; lower values increase
    toast frequency.  Override with ``HOMETOOLS_STREAM_INDEX_CACHE_TTL`` (seconds).
    Use the manual "Katalog neu laden" button for immediate updates.
    """
    return _get_int_from_env("HOMETOOLS_STREAM_INDEX_CACHE_TTL", 1800)


def get_stream_safe_mode() -> bool:
    """Return whether streaming servers should run in minimal no-cache safe mode."""
    return _get_bool_from_env("HOMETOOLS_STREAM_SAFE_MODE", False)


# ---------------------------------------------------------------------------
# Shadow cache directory
# ---------------------------------------------------------------------------


def get_cache_dir() -> Path:
    """Return the shadow cache directory for thumbnails and metadata.

    Mirrors the library directory structures but stores only generated
    artefacts (thumbnails, metadata caches).  Original media files are
    never touched.  Set ``HOMETOOLS_CACHE_DIR`` to override.

    Default: ``.hometools-cache/`` in the repository root (next to ``src/``).

    This directory is fully disposable — ``make clean`` deletes everything
    in it.  Permanent data (audit log) lives in :func:`get_audit_dir`.
    """
    _repo_root = Path(__file__).resolve().parent.parent.parent
    return _get_path_from_env(
        "HOMETOOLS_CACHE_DIR",
        _repo_root / ".hometools-cache",
    )


# ---------------------------------------------------------------------------
# Audit log directory
# ---------------------------------------------------------------------------


def get_audit_dir() -> Path:
    """Return the directory for the append-only audit log (``audit.jsonl``).

    The audit log is **not** re-generatable cache data — it records
    permanent user actions (rating writes, tag edits, renames).
    It therefore lives outside the shadow cache so ``make clean`` cannot
    accidentally destroy it.

    Set ``HOMETOOLS_AUDIT_DIR`` to override.

    Default: ``.hometools-audit/`` in the repository root (next to ``src/``).
    """
    _repo_root = Path(__file__).resolve().parent.parent.parent
    return _get_path_from_env(
        "HOMETOOLS_AUDIT_DIR",
        _repo_root / ".hometools-audit",
    )


# ---------------------------------------------------------------------------
# Player bar style
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# Video PWA display mode
# ---------------------------------------------------------------------------


def get_video_pwa_display_mode() -> str:
    """Return the video PWA display mode: ``'standalone'`` or ``'minimal-ui'``."""
    raw = os.environ.get("HOMETOOLS_VIDEO_PWA_DISPLAY", "minimal-ui").strip().lower()
    if raw not in ("standalone", "minimal-ui"):
        return "minimal-ui"
    return raw


# ---------------------------------------------------------------------------
# Audiobook detection
# ---------------------------------------------------------------------------


def get_audiobook_dirs() -> list[str]:
    """Return folder-name prefixes that identify audiobook directories.

    Matching is case-insensitive prefix match on the folder name.
    Configure via ``HOMETOOLS_AUDIOBOOK_DIRS`` as a comma-separated list.

    Default prefixes: Hörbuch, Hörspiel, Audiobook, Spoken Word
    (stored as Unicode escapes to avoid Windows source-encoding issues)
    """
    # \u00f6 = ö, \u00fc = ü, \u00e4 = ä — ASCII-safe literals for Windows compatibility
    # "Hörbücher" (plural, ü≠u) must be listed separately from "Hörbuch"
    default = "H\u00f6rbuch,H\u00f6rb\u00fccher,H\u00f6rspiel,Audiobook,Spoken Word"
    raw = os.environ.get("HOMETOOLS_AUDIOBOOK_DIRS", default)
    return [s.strip() for s in raw.split(",") if s.strip()]


def is_audiobook_folder(folder_name: str, audiobook_dirs: list[str] | None = None) -> bool:
    """Return *True* if *folder_name* matches any configured audiobook prefix."""
    if audiobook_dirs is None:
        audiobook_dirs = get_audiobook_dirs()
    name_lower = folder_name.lower()
    return any(name_lower.startswith(d.lower()) for d in audiobook_dirs)


# ---------------------------------------------------------------------------
# Playlist behaviour
# ---------------------------------------------------------------------------


def get_playlist_insert_position() -> str:
    """Return where new items are inserted into a playlist: ``'bottom'`` or ``'top'``.

    ``bottom`` (default, consistent with Spotify) — appends new items at the end.
    ``top`` — inserts new items at index 0.
    Set ``HOMETOOLS_PLAYLIST_INSERT_POSITION`` to override.
    """
    raw = os.environ.get("HOMETOOLS_PLAYLIST_INSERT_POSITION", "bottom").strip().lower()
    if raw not in ("top", "bottom"):
        return "bottom"
    return raw


def get_playlist_sync_interval() -> int:
    """Return the playlist sync polling interval in seconds.

    Clients poll ``GET /api/<media>/playlists/version`` at this interval
    to detect cross-device changes.  Minimum 5 seconds to prevent flooding.
    Set ``HOMETOOLS_PLAYLIST_SYNC_INTERVAL`` to override.  Default: 30.
    """
    val = _get_int_from_env("HOMETOOLS_PLAYLIST_SYNC_INTERVAL", 30)
    return max(5, val)


# ---------------------------------------------------------------------------
# Rating threshold
# ---------------------------------------------------------------------------


def get_min_rating() -> int:
    """Return the minimum star rating for tracks to be visible.

    Tracks that **have been rated** but whose rating is **at or below**
    this threshold are hidden from the UI.  Unrated tracks (``rating == 0``)
    are always shown regardless of this setting.

    Value range: 0–5.  Default ``0`` means no tracks are hidden.
    Set ``HOMETOOLS_MIN_RATING`` to override (e.g. ``2`` hides 1★ and 2★ tracks).
    """
    val = _get_int_from_env("HOMETOOLS_MIN_RATING", 0)
    return max(0, min(val, 5))


def get_debug_filter() -> bool:
    """Return whether filtered items should be shown greyed-out with reason.

    When ``True``, items that are hidden by ``MIN_RATING`` or Quick-Filters
    are **not** removed from the track list.  Instead, they appear dimmed
    with a short text explaining why they would normally be hidden.

    Useful for debugging rating issues and understanding filter behaviour.
    Set ``HOMETOOLS_DEBUG_FILTER=true`` in ``.env`` to enable.
    """
    return _get_bool_from_env("HOMETOOLS_DEBUG_FILTER", False)


# ---------------------------------------------------------------------------
# BPM (beats per minute) display range
# ---------------------------------------------------------------------------


def get_bpm_min() -> int:
    """Return the lower bound of the BPM display/heatmap range (audio only).

    Used to normalize the BPM pill's fill/heatmap-color in the streaming UI
    (a track at or below this value renders as "slowest"). Purely a display
    range — does **not** hide or filter tracks whose BPM falls outside it.
    Set ``HOMETOOLS_BPM_MIN`` to override.  Default: ``0``.
    """
    val = _get_int_from_env("HOMETOOLS_BPM_MIN", 0)
    return max(0, val)


def get_bpm_max() -> int:
    """Return the upper bound of the BPM display/heatmap range (audio only).

    A track at or above this value renders as "fastest". See
    :func:`get_bpm_min`.  Set ``HOMETOOLS_BPM_MAX`` to override.
    Default: ``180``.  Always clamped to be greater than ``get_bpm_min()``
    (falls back to ``min + 1`` if misconfigured, never crashes the caller).
    """
    val = _get_int_from_env("HOMETOOLS_BPM_MAX", 180)
    lower = get_bpm_min()
    return val if val > lower else lower + 1


# ---------------------------------------------------------------------------
# Default language
# ---------------------------------------------------------------------------


def get_default_language() -> str:
    """Return the default language code for multi-language folder navigation.

    When a folder has multiple language variants (e.g. German + English),
    clicking the folder card navigates into the variant matching this
    language by default.

    Value: ISO 639-1 code (e.g. ``de``, ``en``).  Default ``de``.
    Set ``HOMETOOLS_DEFAULT_LANGUAGE`` to override.
    """
    raw = os.environ.get("HOMETOOLS_DEFAULT_LANGUAGE", "de").strip().lower()
    return raw if raw else "de"


# ---------------------------------------------------------------------------
# Recently played
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# Crossfade
# ---------------------------------------------------------------------------


def get_crossfade_duration() -> int:
    """Return the crossfade duration in seconds.

    ``0`` means crossfade is disabled (hard cut between tracks).
    Typical values: 3–5 seconds.
    Set ``HOMETOOLS_CROSSFADE_DURATION`` to override.  Default: 0.
    """
    val = _get_int_from_env("HOMETOOLS_CROSSFADE_DURATION", 0)
    return max(0, min(val, 12))


# ---------------------------------------------------------------------------
# Skip Intro (video)
# ---------------------------------------------------------------------------


def get_skip_intro_enabled() -> bool:
    """Return whether the Netflix-style "Skip Intro" button is enabled (video).

    When enabled, the video player shows a "Intro überspringen" button while
    playback is inside an episode's intro window (``intro_start``–``intro_end``).
    Markers come from manual UI input, ``hometools_overrides.yaml`` or
    chapter-based auto-detection.

    Set ``HOMETOOLS_SKIP_INTRO=false`` to disable.  Default: ``True``.
    """
    return _get_bool_from_env("HOMETOOLS_SKIP_INTRO", True)


def get_intro_autodetect_enabled() -> bool:
    """Return whether chapter-based intro auto-detection runs in the background.

    Requires ``ffprobe`` on PATH.  Scans video files for chapters named like
    "Intro" / "Opening" and stores derived markers.  Disable to avoid the
    background ffprobe sweep.

    Set ``HOMETOOLS_INTRO_AUTODETECT=false`` to disable.  Default: ``True``.
    """
    return _get_bool_from_env("HOMETOOLS_INTRO_AUTODETECT", True)


# ---------------------------------------------------------------------------
# Pre-transcode (video)
# ---------------------------------------------------------------------------


def get_pretranscode_enabled() -> bool:
    """Return whether non-native videos are pre-remuxed/transcoded in background.

    Browsers (especially iOS Safari) need HTTP Range support to play video,
    which only works when serving a complete MP4 file (``FileResponse``).  The
    live remux pipe cannot do Range, so ``.avi`` / ``.mkv`` episodes fail to
    load on phones.  When enabled, the server pre-builds Range-capable MP4
    copies of non-native files in the shadow cache at startup (one ffmpeg at a
    time), so they are ready when requested.  Requires ``ffmpeg`` on PATH.

    Transcoding (e.g. XviD ``.avi``) is CPU-intensive; pre-building the whole
    library at startup can also fill the cache disk (a large ``.avi`` collection
    easily produces tens of GB of MP4 copies).  Therefore this **startup sweep is
    opt-in**: by default only files that are actually requested get an on-demand
    background transcode (see ``start_background_remux``), so the cache stays
    proportional to what is watched.

    Set ``HOMETOOLS_PRETRANSCODE=true`` to pre-build the entire library at
    startup.  Default: ``False``.  Requires ``ffmpeg`` on PATH.
    """
    return _get_bool_from_env("HOMETOOLS_PRETRANSCODE", False)


# ---------------------------------------------------------------------------
# Channel (TV) server
# ---------------------------------------------------------------------------


def get_channel_port() -> int:
    """Return the port for the channel (TV) streaming server.

    Default: one above the video port (8012).
    Set ``HOMETOOLS_CHANNEL_PORT`` to override.
    """
    return _get_int_from_env("HOMETOOLS_CHANNEL_PORT", get_video_port() + 1)


def get_channel_config_file() -> Path:
    """Return the channel program config (YAML: name + sources).

    Default: ``channel.yaml`` in the repository root. Missing file = whole
    video + audio library in rotation.
    Set ``HOMETOOLS_CHANNEL_CONFIG`` to override.
    """
    _repo_root = Path(__file__).resolve().parent.parent.parent
    return _get_path_from_env("HOMETOOLS_CHANNEL_CONFIG", _repo_root / "channel.yaml")


def get_channel_state_dir() -> Path:
    """Return the channel state dir (timeline, probe cache, live segments).

    Default: ``<cache>/channel/``.
    """
    return get_cache_dir() / "channel"


def get_channel_encoder() -> str:
    """Return the H.264 encoder of the playout stream.

    ``libx264`` (default, software), ``h264_qsv`` (Intel Quick Sync),
    ``h264_vaapi`` (Linux/Synology Intel), ``h264_nvenc`` (NVIDIA).
    Set ``HOMETOOLS_CHANNEL_ENCODER`` to override.
    """
    raw = os.environ.get("HOMETOOLS_CHANNEL_ENCODER", "libx264").strip().lower()
    return raw if raw else "libx264"


def get_channel_resolution() -> tuple[int, int]:
    """Return playout output size (every item is scaled/padded to it).

    Default ``1280x720``. Set ``HOMETOOLS_CHANNEL_RESOLUTION`` (``WxH``).
    Invalid values fall back to the default.
    """
    raw = os.environ.get("HOMETOOLS_CHANNEL_RESOLUTION", "").strip().lower()
    try:
        w, h = (int(v) for v in raw.split("x", 1))
    except ValueError:
        return 1280, 720
    if not (160 <= w <= 3840 and 90 <= h <= 2160):
        return 1280, 720
    return w - w % 2, h - h % 2


def get_channel_idle_timeout() -> int:
    """Return seconds without playlist requests before encoding stops.

    Program timeline keeps running virtually. Default: 60.
    Set ``HOMETOOLS_CHANNEL_IDLE_TIMEOUT`` to override.
    """
    return max(10, _get_int_from_env("HOMETOOLS_CHANNEL_IDLE_TIMEOUT", 60))


# ---------------------------------------------------------------------------
# Media organizer server
# ---------------------------------------------------------------------------


def get_organizer_port() -> int:
    """Return the port for the media organizer server.

    Default: one above the channel port (8013).
    Set ``HOMETOOLS_ORGANIZER_PORT`` to override.
    """
    return _get_int_from_env("HOMETOOLS_ORGANIZER_PORT", get_channel_port() + 1)


def get_organizer_dirs() -> list[Path]:
    """Return organizer folders from ``HOMETOOLS_ORGANIZER_DIRS``.

    ``os.pathsep``-separated list (``;`` on Windows, ``:`` on Linux).
    Empty/unset = no folders (UI can add some).
    """
    raw = os.environ.get("HOMETOOLS_ORGANIZER_DIRS", "")
    return [Path(p.strip()).expanduser() for p in raw.split(os.pathsep) if p.strip()]


def get_organizer_state_dir() -> Path:
    """Return organizer state dir (SQLite DB + generated media).

    Default: ``<cache>/organizer/``. Set ``HOMETOOLS_ORGANIZER_STATE_DIR`` to override.
    """
    raw = os.environ.get("HOMETOOLS_ORGANIZER_STATE_DIR", "").strip()
    if raw:
        return Path(raw).expanduser()
    return get_cache_dir() / "organizer"


def get_recent_video_limit() -> int:
    """Return max number of recently played video items shown on the start screen.

    Default 20 — one episode per series, last 14 days.  Effectively shows all
    series from the last two weeks in practice.
    Set ``HOMETOOLS_RECENT_VIDEO_LIMIT`` to override.
    """
    return _get_int_from_env("HOMETOOLS_RECENT_VIDEO_LIMIT", 20)


def get_recent_max_age_days() -> int:
    """Return max age in days for recently played video items.

    Items older than this threshold are excluded from the start-screen
    suggestions.  Set ``HOMETOOLS_RECENT_MAX_AGE_DAYS`` to override.
    """
    return _get_int_from_env("HOMETOOLS_RECENT_MAX_AGE_DAYS", 14)


def get_recent_max_per_series() -> int:
    """Return max number of recently played episodes per series shown.

    Default 1 — only the most-recently-seen episode of each series is kept.
    Set ``HOMETOOLS_RECENT_MAX_PER_SERIES`` to override.
    """
    return _get_int_from_env("HOMETOOLS_RECENT_MAX_PER_SERIES", 1)
