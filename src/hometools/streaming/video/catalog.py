"""Catalog helpers for the video streaming prototype.

Built on top of :mod:`hometools.streaming.core` — same query/sort/filter
logic as the audio streaming component.

INSTRUCTIONS (local):
- ``_title_from_filename`` strips codec/resolution tags. Keep the regex list
  updated when new common tags appear. Test via ``test_streaming_video.py``.
- ``_folder_as_artist`` uses the first subfolder as category. Videos at the
  library root get ``artist=""``.
- Default sort is **title** (not artist) because video folders are less
  meaningful than music artists.
- Thumbnail lookups are **non-blocking**: ``build_video_index`` only checks
  the on-disk cache.  Background generation is triggered separately via
  ``start_background_thumbnail_generation(collect_thumbnail_work(...))``.
"""

from __future__ import annotations

import contextlib
import json
import logging
import re
import time
from collections.abc import Callable
from pathlib import Path

from hometools.constants import VIDEO_SUFFIX
from hometools.streaming.core.added_at import AddedAtTracker
from hometools.streaming.core.catalog import list_artists, parse_season_episode
from hometools.streaming.core.catalog import query_items as query_videos
from hometools.streaming.core.catalog import sort_items as sort_videos
from hometools.streaming.core.language import parse_language_tag, parse_subtitle_hint
from hometools.streaming.core.media_overrides import apply_overrides
from hometools.streaming.core.models import MediaItem, encode_relative_path
from hometools.streaming.core.server_utils import safe_resolve
from hometools.streaming.core.thumbnailer import check_thumbnail_cached, check_thumbnail_lg_cached
from hometools.utils import get_files_in_folder

logger = logging.getLogger(__name__)

_METADATA_CACHE_FILE = "video_metadata_cache.json"

__all__ = [
    "MediaItem",
    "build_video_index",
    "collect_intro_detection_work",
    "collect_remux_work",
    "collect_thumbnail_work",
    "encode_relative_path",
    "list_artists",
    "query_videos",
    "sort_videos",
]


def _title_from_filename(stem: str) -> str:
    """Extract a human-readable title from a video filename stem.

    Strips common codec / resolution tags and normalises separators.
    """
    # Replace dots and underscores used as word separators
    title = re.sub(r"[._]", " ", stem)
    # Strip resolution, codec, source tags
    title = re.sub(r"\b(1080|720|480|2160|4k)p?\b", "", title, flags=re.IGNORECASE)
    title = re.sub(
        r"\b(x264|x265|h\.?264|h\.?265|hevc|avc|BluRay|BDRip|WEBRip|WEB-DL|HDRip|DVDRip|DD5\.?1|AAC|DTS)\b",
        "",
        title,
        flags=re.IGNORECASE,
    )
    title = re.sub(r"\[.*?]", "", title)
    title = re.sub(r"\(.*?\)", "", title)
    # Collapse whitespace
    title = re.sub(r"\s{2,}", " ", title).strip()
    return title or stem


def _folder_as_artist(file_path: Path, library_root: Path) -> str:
    """Use the first directory level below the library root as 'artist' (folder name)."""
    try:
        relative = safe_resolve(file_path).relative_to(safe_resolve(library_root))
        parts = relative.parts
        if len(parts) > 1:
            return parts[0]
    except ValueError:
        pass
    return ""


def _read_metadata_fast(p: Path) -> dict[str, str] | None:
    """Read embedded metadata using mutagen only — no ffprobe subprocess.

    This is used during index building where speed matters more than
    completeness.  The full ``read_embedded_metadata`` (with ffprobe
    fallback) is reserved for single-track metadata refresh requests.
    """
    from mutagen import File

    from hometools.audio.metadata import _find_tag

    try:
        audio = File(p)
        if audio is not None and audio.tags:
            title = _find_tag(
                audio.tags,
                "\xa9nam",
                "title",
                "TITLE",
                "TIT2",
                "Title",
            )
            artist = _find_tag(
                audio.tags,
                "\xa9ART",
                "artist",
                "ARTIST",
                "TPE1",
                "Author",
            )
            if title or artist:
                return {"title": title, "artist": artist}
    except Exception:
        pass
    return None


def _read_media_info_fast(p: Path) -> tuple[float, int]:
    """Return ``(duration_seconds, bitrate_kbps)`` from a media file via mutagen.

    Works reliably for MP4/M4A/MP3; returns ``(0.0, 0)`` for containers
    that mutagen cannot read (e.g. MKV, AVI).  Never raises.
    """
    from mutagen import File

    try:
        audio = File(p)
        if audio is not None and hasattr(audio, "info"):
            duration = float(getattr(audio.info, "length", 0.0) or 0.0)
            bitrate_bps = int(getattr(audio.info, "bitrate", 0) or 0)
            return duration, bitrate_bps // 1000
    except Exception:
        pass
    return 0.0, 0


def _metadata_cache_path(cache_dir: Path) -> Path:
    """Return the on-disk metadata cache path inside the shadow cache."""
    return cache_dir / _METADATA_CACHE_FILE


def _load_metadata_cache(cache_dir: Path) -> dict[str, dict[str, object]]:
    """Load the persistent metadata cache from disk.

    Returns an empty dict on any error or schema mismatch.
    """
    try:
        path = _metadata_cache_path(cache_dir)
        if not path.exists():
            return {}
        raw = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and isinstance(raw.get("items"), dict):
            return raw["items"]
        if isinstance(raw, dict):
            return raw
    except Exception:
        logger.debug("Could not load video metadata cache from %s", cache_dir, exc_info=True)
    return {}


def _save_metadata_cache(cache_dir: Path, cache: dict[str, dict[str, object]]) -> None:
    """Persist the metadata cache to disk.  Never raises."""
    try:
        path = _metadata_cache_path(cache_dir)
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"version": 1, "items": cache}
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        logger.debug("Could not save video metadata cache to %s", cache_dir, exc_info=True)


def _file_signature(p: Path) -> tuple[int, int]:
    """Return a stable file signature based on mtime and size."""
    try:
        stat = p.stat()
        return getattr(stat, "st_mtime_ns", int(stat.st_mtime * 1_000_000_000)), stat.st_size
    except OSError:
        return 0, 0


def _collect_video_entries(library_dir: Path, cache_dir: Path | None) -> list[tuple[Path, str, str]]:
    """Return ``(file, relative_path, artist)`` for the main library + extra folders.

    Extra folders (``core/extra_folders.py``) appear as virtual top-level
    folders: ``relative_path = "<alias>/<sub path>"``.
    """
    from hometools.streaming.core.extra_folders import extra_roots

    root = safe_resolve(library_dir)
    entries: list[tuple[Path, str, str]] = []
    for f in get_files_in_folder(root, suffix_accepted=VIDEO_SUFFIX):
        entries.append((f, safe_resolve(f).relative_to(root).as_posix(), _folder_as_artist(f, root)))
    for alias, xroot in extra_roots(cache_dir, "video").items():
        if not xroot.is_dir():
            continue
        try:
            for f in get_files_in_folder(xroot, suffix_accepted=VIDEO_SUFFIX):
                sub = safe_resolve(f).relative_to(xroot)
                artist = sub.parts[0] if len(sub.parts) > 1 else alias
                entries.append((f, f"{alias}/{sub.as_posix()}", artist))
        except Exception:
            logger.debug("Scan of extra folder %s failed", xroot, exc_info=True)
    return entries


def build_video_index(
    library_dir: Path,
    *,
    cache_dir: Path | None = None,
    progress: Callable[[int, int, str], None] | None = None,
) -> list[MediaItem]:
    """Build a read-only video index from a local video library.

    Thumbnail URLs are only included when a cached thumbnail already exists
    on disk — no extraction is attempted here so startup stays fast.

    Uses mutagen-only metadata reading (no ffprobe subprocess) to avoid
    blocking for minutes on large libraries.

    *progress* is an optional callback ``(processed, total, phase)`` invoked
    during the build so callers (e.g. the index cache) can surface a live
    "Building index … X / Y" status to the UI.
    """
    if not library_dir.exists() or not library_dir.is_dir():
        return []

    def _progress(processed: int, total: int, phase: str) -> None:
        if progress is not None:
            with contextlib.suppress(Exception):
                progress(processed, total, phase)

    t0 = time.monotonic()
    root = safe_resolve(library_dir)
    _progress(0, 0, "scanning")
    scan_t0 = time.monotonic()
    video_files = _collect_video_entries(library_dir, cache_dir)
    scan_elapsed = time.monotonic() - scan_t0
    items: list[MediaItem] = []
    meta_hits = 0
    metadata_cache = _load_metadata_cache(cache_dir) if cache_dir is not None else {}
    metadata_cache_loaded = len(metadata_cache)
    metadata_cache_dirty = False
    metadata_cache_hits = 0
    metadata_cache_misses = 0
    stale_cache_entries = 0
    mutagen_reads = 0
    seen_relative_paths: set[str] = set()
    added_at = AddedAtTracker(cache_dir, "video")

    total_files = len(video_files)
    # Report progress every ~0.5 % (and at least every 25 files) to keep it cheap.
    progress_step = max(25, total_files // 200) if total_files else 1
    _progress(0, total_files, "metadata")

    logger.info(
        "Building video index for %s — %d files discovered in %.2fs",
        root,
        len(video_files),
        scan_elapsed,
    )

    for file_index, (video_file, relative_path, default_folder) in enumerate(video_files):
        seen_relative_paths.add(relative_path)

        meta = None
        file_mtime = 0.0
        file_size = 0
        duration = 0.0
        bitrate = 0
        if cache_dir is not None:
            sig_mtime_ns, sig_size = _file_signature(video_file)
            file_mtime = sig_mtime_ns / 1e9
            file_size = sig_size
            cached = metadata_cache.get(relative_path)
            if isinstance(cached, dict) and cached.get("mtime_ns") == sig_mtime_ns and cached.get("size") == sig_size:
                metadata_cache_hits += 1
                cached_title = str(cached.get("title") or "")
                cached_artist = str(cached.get("artist") or "")
                duration = float(cached.get("duration") or 0.0)
                bitrate = int(cached.get("bitrate") or 0)
                if cached_title or cached_artist:
                    meta = {"title": cached_title, "artist": cached_artist}
            else:
                metadata_cache_misses += 1
                mutagen_reads += 1
                meta = _read_metadata_fast(video_file)
                duration, bitrate = _read_media_info_fast(video_file)
                metadata_cache[relative_path] = {
                    "mtime_ns": sig_mtime_ns,
                    "size": sig_size,
                    "title": meta.get("title", "") if meta else "",
                    "artist": meta.get("artist", "") if meta else "",
                    "duration": duration,
                    "bitrate": bitrate,
                }
                metadata_cache_dirty = True
        else:
            mutagen_reads += 1
            meta = _read_metadata_fast(video_file)
            duration, bitrate = _read_media_info_fast(video_file)
            try:
                stat = video_file.stat()
                file_mtime = stat.st_mtime
                file_size = stat.st_size
            except OSError:
                file_mtime = 0.0
                file_size = 0

        meta_title = str(meta.get("title") or "") if meta else ""
        if meta_title.strip():
            title = meta_title.strip()
            meta_hits += 1
        else:
            title = _title_from_filename(video_file.stem)

        meta_artist = str(meta.get("artist") or "") if meta else ""
        if meta_artist.strip():
            folder = meta_artist.strip()
        else:
            folder = default_folder

        # Detect language tag from folder name (e.g. "(engl)" → "en")
        _clean_folder, lang_code = parse_language_tag(folder)
        # Detect subtitle hint from folder name (e.g. "(engl, gersub)" → "de")
        sub_lang_code = parse_subtitle_hint(folder)

        thumbnail_url = ""
        thumbnail_lg_url = ""
        if cache_dir is not None:
            thumb = check_thumbnail_cached(cache_dir, "video", relative_path)
            if thumb is not None:
                thumbnail_url = f"/thumb?path={encode_relative_path(relative_path)}"
            thumb_lg = check_thumbnail_lg_cached(cache_dir, "video", relative_path)
            if thumb_lg is not None:
                thumbnail_lg_url = f"/thumb?path={encode_relative_path(relative_path)}&size=lg"

        season, episode = parse_season_episode(video_file.name)

        items.append(
            MediaItem(
                relative_path=relative_path,
                title=title,
                artist=folder,
                stream_url=f"/video/stream?path={encode_relative_path(relative_path)}",
                media_type="video",
                thumbnail_url=thumbnail_url,
                season=season,
                episode=episode,
                mtime=file_mtime,
                thumbnail_lg_url=thumbnail_lg_url,
                language=lang_code,
                subtitle_language=sub_lang_code,
                file_size=file_size,
                duration=duration,
                bitrate=bitrate,
                added_at=added_at.stamp(relative_path, video_file),
            )
        )

        if (file_index % progress_step) == 0:
            _progress(file_index + 1, total_files, "metadata")

    added_at.save()
    _progress(total_files, total_files, "finalizing")

    if cache_dir is not None:
        stale_keys = [key for key in metadata_cache if key not in seen_relative_paths]
        if stale_keys:
            stale_cache_entries = len(stale_keys)
            for key in stale_keys:
                metadata_cache.pop(key, None)
            metadata_cache_dirty = True
        if metadata_cache_dirty:
            save_t0 = time.monotonic()
            _save_metadata_cache(cache_dir, metadata_cache)
            logger.info(
                "Video metadata cache updated: %d entries written to %s in %.2fs",
                len(metadata_cache),
                _metadata_cache_path(cache_dir),
                time.monotonic() - save_t0,
            )
        logger.info(
            "Video metadata cache stats: loaded=%d hits=%d misses=%d stale_removed=%d mutagen_reads=%d",
            metadata_cache_loaded,
            metadata_cache_hits,
            metadata_cache_misses,
            stale_cache_entries,
            mutagen_reads,
        )

    elapsed = time.monotonic() - t0
    logger.info(
        "Video index built: %d items (%d with embedded metadata) in %.1fs [scan=%.2fs, mutagen_reads=%d, cache_hits=%d, cache_misses=%d]",
        len(items),
        meta_hits,
        elapsed,
        scan_elapsed,
        mutagen_reads,
        metadata_cache_hits,
        metadata_cache_misses,
    )

    # Apply per-folder YAML overrides (title, season, episode, series_title)
    items = apply_overrides(items, root)

    return sort_videos(items, sort_by="title")


def collect_thumbnail_work(
    library_dir: Path,
    cache_dir: Path,
) -> list[tuple[Path, Path, str, str]]:
    """Return a list of ``(media_path, cache_dir, media_type, relative_path)``
    tuples for all video files in the library — ready for
    :func:`~hometools.streaming.core.thumbnailer.start_background_thumbnail_generation`.
    """
    if not library_dir.exists() or not library_dir.is_dir():
        return []

    work: list[tuple[Path, Path, str, str]] = []

    for video_file, relative_path, _artist in _collect_video_entries(library_dir, cache_dir):
        work.append((video_file, cache_dir, "video", relative_path))

    return work


def collect_intro_detection_work(library_dir: Path, cache_dir: Path | None = None) -> list[tuple[Path, str]]:
    """Return ``(absolute_path, relative_path)`` tuples for all video files.

    Ready for
    :func:`~hometools.streaming.core.intro_markers.start_background_intro_detection`.
    """
    if not library_dir.exists() or not library_dir.is_dir():
        return []

    work: list[tuple[Path, str]] = []
    for video_file, relative_path, _artist in _collect_video_entries(library_dir, cache_dir):
        work.append((video_file, relative_path))
    return work


def collect_remux_work(library_dir: Path, cache_dir: Path) -> list[tuple[Path, Path, str]]:
    """Return ``(file_path, cache_dir, relative_path)`` for non-native videos.

    Only files whose container is not browser-native (``.avi``, ``.mkv``,
    ``.flv``, …) are included — these are the ones that need a Range-capable
    MP4 cache for mobile playback.  Ready for
    :func:`~hometools.streaming.core.remux.start_background_remux_generation`.
    """
    if not library_dir.exists() or not library_dir.is_dir():
        return []

    from hometools.streaming.core.remux import needs_remux

    work: list[tuple[Path, Path, str]] = []
    for video_file, relative_path, _artist in _collect_video_entries(library_dir, cache_dir):
        if not needs_remux(video_file):
            continue
        work.append((video_file, cache_dir, relative_path))
    return work
