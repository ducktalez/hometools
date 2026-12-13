"""Shadow-cache thumbnail generation for audio covers and video frames.

INSTRUCTIONS (local):
- Thumbnails are stored in a *shadow cache directory* that mirrors the
  library folder structure.  Original media files are **never** modified.
- ``check_thumbnail_cached()`` is the **fast path** used during catalog
  building — it only checks whether a thumbnail already exists on disk.
  This keeps server startup instantaneous regardless of library size.
- ``start_background_thumbnail_generation()`` spawns a daemon thread that
  lazily generates missing thumbnails after the server is up.  Callers
  never block on thumbnail extraction.
- ``ensure_thumbnail()`` still exists for one-off / CLI use but should
  **not** be called in hot catalog-build loops.
- Audio covers are extracted via *mutagen* and resized with *Pillow* (both
  optional — missing libraries just mean no thumbnail, never a crash).
- Video thumbnails are extracted via *ffmpeg* (subprocess).  The seek
  position is 20 % of the video duration (ffprobe) to skip intros/logos;
  fallback to 5 s when ffprobe is unavailable.
- All thumbnails are JPEG, max 120 px on the longest side.
- **Failure registry**: ``thumbnail_failures.json`` in the cache dir tracks
  files where generation failed so they are not retried every restart.
  A retry happens only when the source file's mtime is newer.
- **MTime invalidation**: existing thumbnails are regenerated when the
  source file is newer than the cached thumbnail.
- **Exception safety**: every public function in this module is designed to
  *never* raise.  Failures are logged and result in ``None`` / ``False``.
- See ``.github/instructions/shadow_cache.instructions.md`` for the full
  cache layout documentation.
"""

from __future__ import annotations

import json
import logging
import subprocess
import threading
from collections.abc import Iterable
from datetime import datetime, timezone
from pathlib import Path

from hometools.streaming.core.issue_registry import record_issue, resolve_issue

logger = logging.getLogger(__name__)

THUMB_SUFFIX = ".thumb.jpg"
THUMB_MAX_PX = 120

THUMB_LG_SUFFIX = ".thumb-lg.jpg"
THUMB_LG_MAX_PX = 480

SPRITE_SUFFIX = ".sprites.jpg"
SPRITE_META_SUFFIX = ".sprites.json"
SPRITE_FRAME_W = 160  # width of each frame in the sprite grid
SPRITE_MAX_FRAMES = 40  # target number of frames per sprite sheet


# ---------------------------------------------------------------------------
# Pure path helpers
# ---------------------------------------------------------------------------


def get_thumbnail_path(cache_dir: Path, media_type: str, relative_path: str) -> Path:
    """Return the expected thumbnail path inside the shadow cache.

    >>> get_thumbnail_path(Path("/cache"), "audio", "Artist/Song.mp3")
    PosixPath('/cache/audio/Artist/Song.mp3.thumb.jpg')
    """
    return cache_dir / media_type / (relative_path + THUMB_SUFFIX)


def get_thumbnail_lg_path(cache_dir: Path, media_type: str, relative_path: str) -> Path:
    """Return the expected *large* thumbnail path inside the shadow cache.

    >>> get_thumbnail_lg_path(Path("/cache"), "video", "Series/ep01.mp4")
    PosixPath('/cache/video/Series/ep01.mp4.thumb-lg.jpg')
    """
    return cache_dir / media_type / (relative_path + THUMB_LG_SUFFIX)


def get_sprite_path(cache_dir: Path, relative_path: str, *, media_type: str = "video") -> Path:
    """Return the sprite sheet image path inside the shadow cache (video only)."""
    return cache_dir / media_type / (relative_path + SPRITE_SUFFIX)


def get_sprite_meta_path(cache_dir: Path, relative_path: str, *, media_type: str = "video") -> Path:
    """Return the sprite sheet metadata JSON path inside the shadow cache."""
    return cache_dir / media_type / (relative_path + SPRITE_META_SUFFIX)


# ---------------------------------------------------------------------------
# Audio cover extraction (mutagen + Pillow)
# ---------------------------------------------------------------------------


def _extract_cover_bytes(media_path: Path) -> bytes | None:
    """Extract raw embedded cover art bytes from an audio file via mutagen."""
    try:
        from mutagen import File as MutagenFile
    except ImportError:
        logger.debug("mutagen not installed — skipping audio cover extraction")
        return None

    try:
        audio = MutagenFile(media_path)
        if audio is None:
            return None

        # ID3 (MP3) — APIC frames
        if hasattr(audio, "tags") and audio.tags:
            for key in audio.tags:
                if key.startswith("APIC"):
                    return audio.tags[key].data

        # FLAC — pictures list
        if hasattr(audio, "pictures") and audio.pictures:
            return audio.pictures[0].data

        # MP4/M4A — covr atom
        if hasattr(audio, "tags") and audio.tags and "covr" in audio.tags:
            covers = audio.tags["covr"]
            if covers:
                return bytes(covers[0])

    except Exception:
        logger.debug("Could not extract cover from %s", media_path, exc_info=True)
    return None


def _resize_and_save_jpeg(raw_bytes: bytes, dest: Path, *, max_px: int = THUMB_MAX_PX) -> bool:
    """Resize cover art to *max_px* on the longest side and save as JPEG."""
    try:
        import io

        from PIL import Image
    except ImportError:
        # Pillow not available — save raw bytes as-is (may be larger)
        logger.debug("Pillow not installed — saving raw cover bytes")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(raw_bytes)
        return True

    try:
        img = Image.open(io.BytesIO(raw_bytes))
        img.thumbnail((max_px, max_px), Image.LANCZOS)
        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        dest.parent.mkdir(parents=True, exist_ok=True)
        img.save(dest, "JPEG", quality=80)
        return True
    except Exception:
        logger.debug("Failed to resize cover for %s", dest, exc_info=True)
        return False


def extract_audio_cover(media_path: Path, thumb_path: Path, *, max_px: int = THUMB_MAX_PX) -> bool:
    """Extract embedded album cover from an audio file and save as thumbnail.

    Returns True if a thumbnail was created, False otherwise.
    """
    raw = _extract_cover_bytes(media_path)
    if raw is None:
        return False
    return _resize_and_save_jpeg(raw, thumb_path, max_px=max_px)


# ---------------------------------------------------------------------------
# Video thumbnail extraction (ffmpeg)
# ---------------------------------------------------------------------------

_SEEK_FRACTION = 0.20  # seek to 20 % of total duration (skips intros/logos)
_SEEK_FALLBACK_SEC = 5  # used when ffprobe cannot determine the duration


def _get_video_duration(media_path: Path) -> float | None:
    """Return video duration in seconds via ffprobe, or ``None`` on failure."""
    try:
        result = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(media_path),
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
        if result.returncode == 0 and result.stdout.strip():
            return float(result.stdout.strip())
    except (FileNotFoundError, subprocess.TimeoutExpired, ValueError):
        pass
    except Exception:
        logger.debug("ffprobe duration query failed for %s", media_path, exc_info=True)
    return None


def _compute_seek_seconds(media_path: Path) -> int:
    """Return the optimal seek position in seconds for thumbnail extraction.

    Uses 20 % of the video duration (via ffprobe) to skip intros and logos.
    Falls back to ``_SEEK_FALLBACK_SEC`` when ffprobe is unavailable.
    """
    duration = _get_video_duration(media_path)
    if duration is not None and duration > 0:
        seek = int(duration * _SEEK_FRACTION)
        return max(1, seek)  # at least 1 second in
    return _SEEK_FALLBACK_SEC


def extract_video_thumbnail(media_path: Path, thumb_path: Path, seek_sec: float | None = None, *, max_px: int = THUMB_MAX_PX) -> bool:
    """Extract a video frame via ffmpeg and save as a JPEG thumbnail.

    When *seek_sec* is ``None`` (default) the seek position is computed
    automatically as 20 % of the video duration (ffprobe).  Pass an
    explicit value to override.

    Returns True if the thumbnail was created, False otherwise.
    """
    if seek_sec is None:
        seek_sec = _compute_seek_seconds(media_path)

    thumb_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        result = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-ss",
                str(seek_sec),
                "-i",
                str(media_path),
                "-frames:v",
                "1",
                "-vf",
                f"scale={max_px}:-1",
                str(thumb_path),
            ],
            capture_output=True,
            timeout=30,
        )
        if result.returncode == 0 and thumb_path.exists():
            return True
        logger.debug("ffmpeg failed for %s: %s", media_path, result.stderr[:200])
    except FileNotFoundError:
        logger.debug("ffmpeg not found — skipping video thumbnail")
    except subprocess.TimeoutExpired:
        logger.debug("ffmpeg timed out for %s", media_path)
    except Exception:
        logger.debug("Unexpected error extracting video thumb for %s", media_path, exc_info=True)
    return False


# ---------------------------------------------------------------------------
# Sprite sheet generation (video only)
# ---------------------------------------------------------------------------


def _grab_frame(media_path: Path, t: float, frame_w: int, dest: Path) -> bool:
    """Write one JPEG frame at *t* seconds (fast keyframe seek) to *dest*."""
    try:
        result = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-v",
                "error",
                "-noaccurate_seek",
                "-ss",
                f"{max(0.0, t):.3f}",
                "-i",
                str(media_path),
                "-frames:v",
                "1",
                "-an",
                "-sn",
                "-vf",
                f"scale={frame_w}:-2",
                "-q:v",
                "4",
                str(dest),
            ],
            capture_output=True,
            timeout=30,
        )
        return result.returncode == 0 and dest.exists() and dest.stat().st_size > 0
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return False
    except Exception:
        logger.debug("Frame grab failed for %s @ %.1f", media_path, t, exc_info=True)
    return False


def _jpeg_size(path: Path) -> tuple[int, int] | None:
    """Return ``(width, height)`` from JPEG SOF marker, or ``None``."""
    try:
        data = path.read_bytes()
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xC0, 0xC1, 0xC2):
                h = int.from_bytes(data[i + 5 : i + 7], "big")
                w = int.from_bytes(data[i + 7 : i + 9], "big")
                return w, h
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
                i += 2
                continue
            i += 2 + int.from_bytes(data[i + 2 : i + 4], "big")
    except Exception:
        logger.debug("JPEG size parse failed for %s", path, exc_info=True)
    return None


def _build_sprite_by_seeking(
    media_path: Path,
    sprite_path: Path,
    *,
    duration: float,
    count: int,
    cols: int,
    rows: int,
    frame_w: int,
) -> int | None:
    """Seek-based sprite: one keyframe seek per frame, tiled by ffmpeg.

    Much faster than ``fps=`` filter on long files (no full decode), no
    Pillow needed. Returns frame height or ``None`` on failure.
    """
    import shutil
    import tempfile

    if _ffmpeg_path() is None:
        return None
    interval = duration / count
    with tempfile.TemporaryDirectory(prefix="ht-sprite-") as tmp:
        tmp_dir = Path(tmp)
        frames = [tmp_dir / f"f{i:03d}.jpg" for i in range(count)]
        ok = [_grab_frame(media_path, (i + 0.5) * interval, frame_w, frames[i]) for i in range(count)]
        if not any(ok):
            return None
        # Fill gaps with nearest earlier (else later) good frame.
        good = [i for i, v in enumerate(ok) if v]
        for i, v in enumerate(ok):
            if not v:
                src = max((g for g in good if g < i), default=None)
                if src is None:
                    src = min(g for g in good if g > i)
                shutil.copyfile(frames[src], frames[i])
        size = _jpeg_size(frames[good[0]])
        out = tmp_dir / "sheet.jpg"
        result = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-v",
                "error",
                "-framerate",
                "1",
                "-i",
                str(tmp_dir / "f%03d.jpg"),
                "-vf",
                f"scale={frame_w}:{size[1] if size else -2},tile={cols}x{rows}",
                "-frames:v",
                "1",
                "-q:v",
                "4",
                str(out),
            ],
            capture_output=True,
            timeout=120,
        )
        if result.returncode != 0 or not out.exists():
            logger.debug("Sprite tile failed for %s: %s", media_path, result.stderr[:200])
            return None
        sheet = _jpeg_size(out)
        sprite_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(out), str(sprite_path))
    if size:
        return size[1]
    return sheet[1] // rows if sheet else None


def _ffmpeg_path() -> str | None:
    """Return ffmpeg path or ``None`` (patchable for tests)."""
    import shutil

    return shutil.which("ffmpeg")


def generate_sprite_sheet(
    media_path: Path,
    cache_dir: Path,
    relative_path: str,
    *,
    media_type: str = "video",
    frame_w: int = SPRITE_FRAME_W,
    max_frames: int = SPRITE_MAX_FRAMES,
    seek_based: bool = False,
    duration: float | None = None,
) -> bool:
    """Generate a sprite sheet (grid of frames) for video scrubber preview.

    Produces a single JPEG image with evenly-spaced video frames arranged
    in a grid, plus a companion JSON metadata file.  Never raises.

    *seek_based* — one keyframe seek per frame (fast for long/hi-res sheets,
    needs Pillow) instead of decoding the whole file via ``fps=`` filter.

    Returns ``True`` if the sprite sheet was created, ``False`` otherwise.
    """
    import math

    sprite_path = get_sprite_path(cache_dir, relative_path, media_type=media_type)
    meta_path = get_sprite_meta_path(cache_dir, relative_path, media_type=media_type)

    if duration is None:
        duration = _get_video_duration(media_path)
    if duration is None or duration < 2:
        logger.debug("Sprite sheet skipped (too short or no duration): %s", relative_path)
        return False

    # Compute frame count and interval
    count = min(max_frames, max(8, int(duration / 5)))
    interval = duration / count
    cols = min(count, 10)
    rows = math.ceil(count / cols)

    if seek_based:
        try:
            seek_h = _build_sprite_by_seeking(
                media_path, sprite_path, duration=duration, count=count, cols=cols, rows=rows, frame_w=frame_w
            )
        except Exception:
            logger.debug("Seek-based sprite failed for %s", relative_path, exc_info=True)
            seek_h = None
        if seek_h is None:
            return False
        return _write_sprite_meta(
            meta_path,
            relative_path,
            cols=cols,
            rows=rows,
            frame_w=frame_w,
            frame_h=seek_h,
            interval=interval,
            count=count,
            duration=duration,
        )

    sprite_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        result = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(media_path),
                "-vf",
                f"fps=1/{interval:.4f},scale={frame_w}:-1,tile={cols}x{rows}",
                "-frames:v",
                "1",
                "-q:v",
                "5",
                str(sprite_path),
            ],
            capture_output=True,
            timeout=120,
        )
        if result.returncode != 0 or not sprite_path.exists():
            logger.debug("Sprite ffmpeg failed for %s: %s", relative_path, result.stderr[:200])
            return False
    except FileNotFoundError:
        logger.debug("ffmpeg not found — skipping sprite sheet")
        return False
    except subprocess.TimeoutExpired:
        logger.debug("Sprite ffmpeg timed out for %s", relative_path)
        return False
    except Exception:
        logger.debug("Sprite sheet generation error for %s", relative_path, exc_info=True)
        return False

    # Determine actual frame height from the generated image
    frame_h = 90  # fallback
    try:
        from PIL import Image

        with Image.open(sprite_path) as img:
            frame_h = img.height // rows
    except Exception:
        pass  # use fallback

    return _write_sprite_meta(
        meta_path, relative_path, cols=cols, rows=rows, frame_w=frame_w, frame_h=frame_h, interval=interval, count=count, duration=duration
    )


def _write_sprite_meta(
    meta_path: Path,
    relative_path: str,
    *,
    cols: int,
    rows: int,
    frame_w: int,
    frame_h: int,
    interval: float,
    count: int,
    duration: float,
) -> bool:
    """Write sprite metadata JSON.  Never raises."""
    try:
        meta = {
            "cols": cols,
            "rows": rows,
            "frame_w": frame_w,
            "frame_h": frame_h,
            "interval": round(interval, 3),
            "count": count,
            "duration": round(duration, 3),
        }
        meta_path.parent.mkdir(parents=True, exist_ok=True)
        meta_path.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    except Exception:
        logger.debug("Failed to write sprite meta for %s", relative_path, exc_info=True)
        return False

    logger.debug("Sprite sheet generated: %s (%dx%d, %d frames)", relative_path, cols, rows, count)
    return True


# ---------------------------------------------------------------------------
# Unified entry point
# ---------------------------------------------------------------------------


def ensure_thumbnail(
    media_path: Path,
    cache_dir: Path,
    media_type: str,
    relative_path: str,
) -> Path | None:
    """Return the thumbnail path if available, generating it lazily if needed.

    Returns ``None`` when no thumbnail could be generated (missing cover,
    ffmpeg not installed, etc.).  Never raises.

    .. note::
        For hot-path catalog building use :func:`check_thumbnail_cached`
        instead — it avoids blocking on extraction.
    """
    try:
        thumb_path = get_thumbnail_path(cache_dir, media_type, relative_path)

        # Already cached — skip extraction
        if thumb_path.exists():
            return thumb_path

        if media_type == "audio":
            ok = extract_audio_cover(media_path, thumb_path)
        elif media_type == "video":
            ok = extract_video_thumbnail(media_path, thumb_path)
        else:
            ok = False

        return thumb_path if ok else None
    except Exception:
        logger.debug("ensure_thumbnail failed for %s", relative_path, exc_info=True)
        return None


# ---------------------------------------------------------------------------
# Non-blocking helpers (for server startup)
# ---------------------------------------------------------------------------


def check_thumbnail_cached(
    cache_dir: Path,
    media_type: str,
    relative_path: str,
) -> Path | None:
    """Return the thumbnail path *only* if it already exists on disk.

    This is the fast path used during catalog building — no extraction is
    attempted, so it never blocks.  Returns ``None`` if the thumbnail has
    not been generated yet.
    """
    try:
        thumb_path = get_thumbnail_path(cache_dir, media_type, relative_path)
        return thumb_path if thumb_path.exists() else None
    except Exception:
        logger.debug("check_thumbnail_cached failed for %s", relative_path, exc_info=True)
        return None


def check_thumbnail_lg_cached(
    cache_dir: Path,
    media_type: str,
    relative_path: str,
) -> Path | None:
    """Return the *large* thumbnail path only if it already exists on disk."""
    try:
        thumb_path = get_thumbnail_lg_path(cache_dir, media_type, relative_path)
        return thumb_path if thumb_path.exists() else None
    except Exception:
        logger.debug("check_thumbnail_lg_cached failed for %s", relative_path, exc_info=True)
        return None


# Global lock to ensure only one background generation runs at a time
_bg_lock = threading.Lock()
_bg_running = False

# ---------------------------------------------------------------------------
# Failure registry — persistent JSON file in the cache directory
# ---------------------------------------------------------------------------

FAILURE_FILE = "thumbnail_failures.json"


def _failure_key(media_type: str, relative_path: str) -> str:
    """Return the dict key for a failure entry."""
    return f"{media_type}::{relative_path}"


def load_failures(cache_dir: Path) -> dict[str, dict]:
    """Load the failure registry from disk.  Returns empty dict on any error."""
    try:
        path = cache_dir / FAILURE_FILE
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        logger.debug("Could not load failure registry", exc_info=True)
    return {}


def save_failures(cache_dir: Path, failures: dict[str, dict]) -> None:
    """Persist the failure registry to disk.  Never raises."""
    try:
        path = cache_dir / FAILURE_FILE
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(failures, indent=2, ensure_ascii=False), encoding="utf-8")
    except Exception:
        logger.debug("Could not save failure registry", exc_info=True)


def record_failure(
    failures: dict[str, dict],
    media_type: str,
    relative_path: str,
    reason: str,
    source_mtime: float,
    cache_dir: Path | None = None,
) -> None:
    """Add or update a failure entry in *failures* (in-memory dict)."""
    key = _failure_key(media_type, relative_path)
    failures[key] = {
        "media_type": media_type,
        "relative_path": relative_path,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "reason": reason,
        "source_mtime": source_mtime,
    }
    if cache_dir is not None:
        record_issue(
            cache_dir,
            source="hometools.streaming.core.thumbnailer",
            severity="WARNING",
            message=f"Thumbnail generation failed for {media_type}:{relative_path}",
            issue_key=f"thumbnail::{key}",
            details={
                "media_type": media_type,
                "relative_path": relative_path,
                "reason": reason,
                "source_mtime": source_mtime,
            },
        )


def should_skip_failure(
    failures: dict[str, dict],
    media_type: str,
    relative_path: str,
    current_source_mtime: float,
) -> bool:
    """Return True if this file failed before and the source has NOT changed."""
    key = _failure_key(media_type, relative_path)
    entry = failures.get(key)
    if entry is None:
        return False
    # Retry if the source file was modified since the last failure
    return current_source_mtime <= entry.get("source_mtime", 0.0)


def _source_mtime(media_path: Path) -> float:
    """Return the mtime of *media_path*, or 0.0 on error."""
    try:
        return media_path.stat().st_mtime
    except OSError:
        return 0.0


def _generate_large_thumbnail(
    media_path: Path,
    cache_dir: Path,
    media_type: str,
    relative_path: str,
    src_mt: float,
) -> bool:
    """Generate a large thumbnail alongside the small one.  Never raises."""
    try:
        lg_path = get_thumbnail_lg_path(cache_dir, media_type, relative_path)
        if lg_path.exists():
            try:
                lg_mt = lg_path.stat().st_mtime
            except OSError:
                lg_mt = 0.0
            if src_mt <= lg_mt:
                return True  # already up-to-date

        if media_type == "audio":
            ok = extract_audio_cover(media_path, lg_path, max_px=THUMB_LG_MAX_PX)
        elif media_type == "video":
            ok = extract_video_thumbnail(media_path, lg_path, max_px=THUMB_LG_MAX_PX)
        else:
            ok = False

        if ok:
            logger.debug("Large thumbnail generated: %s", relative_path)
        return ok
    except Exception:
        logger.debug("Large thumbnail generation failed for %s", relative_path, exc_info=True)
        return False


def _generate_sprite_if_needed(
    media_path: Path,
    cache_dir: Path,
    relative_path: str,
    src_mt: float,
) -> bool:
    """Generate sprite sheet if missing or stale.  Never raises."""
    try:
        sprite_path = get_sprite_path(cache_dir, relative_path)
        if sprite_path.exists():
            try:
                sprite_mt = sprite_path.stat().st_mtime
            except OSError:
                sprite_mt = 0.0
            if src_mt <= sprite_mt:
                return True  # already up-to-date

        return generate_sprite_sheet(media_path, cache_dir, relative_path)
    except Exception:
        logger.debug("Sprite sheet generation failed for %s", relative_path, exc_info=True)
        return False


def _prewarm_faststart_if_needed(
    media_path: Path,
    cache_dir: Path,
    relative_path: str,
) -> None:
    """Pre-build the faststart cache for MP4 files lacking ``moov`` up-front.

    The video stream endpoint serves such files via a cached
    ``-c copy -movflags +faststart`` rewrite (so HTTP Range works on iOS
    Safari).  Building that copy synchronously inside the request handler
    can take many seconds for large episodes on slow NAS storage, which
    makes the first playback request feel like a hang.

    Running it here — inside the background thumbnail worker that already
    walks every video file — means the cache is warm by the time the user
    presses Play.  Best-effort only; never raises.
    """
    try:
        # Lazy import to keep thumbnailer import-time side-effect-free
        # and avoid a hard dependency for audio-only servers.
        from hometools.streaming.core.remux import (
            ensure_faststart_cache,
            get_faststart_cache_path,
            has_faststart,
            needs_remux,
        )

        if needs_remux(media_path):
            return  # MKV/AVI/… → handled by live remux_stream, no cache needed
        if has_faststart(media_path):
            return  # already streamable as-is
        # Cheap mtime check before invoking ffmpeg
        cached = get_faststart_cache_path(cache_dir, relative_path)
        if cached.exists():
            try:
                if cached.stat().st_mtime >= media_path.stat().st_mtime:
                    return  # cache fresh
            except OSError:
                pass
        # Skip the heavy rewrite for tiny files (already fast either way).
        try:
            if media_path.stat().st_size < 8 * 1024 * 1024:  # 8 MiB
                return
        except OSError:
            return
        ensure_faststart_cache(media_path, cache_dir, relative_path)
    except Exception:
        logger.debug("Faststart pre-warm failed for %s", relative_path, exc_info=True)


def _generate_thumbnails_worker(
    items: list[tuple[Path, Path, str, str]],
) -> None:
    """Worker that generates thumbnails sequentially in a daemon thread.

    *items* is a list of ``(media_path, cache_dir, media_type, relative_path)``
    tuples.

    Features:
    - **MTime invalidation**: regenerates thumbnails when the source file is
      newer than the existing thumbnail.
    - **Failure tracking**: records failed extractions in
      ``thumbnail_failures.json`` so they are not retried until the source
      file changes.
    """
    global _bg_running
    generated = 0
    skipped = 0
    errors = 0
    regenerated = 0

    # Determine cache_dir from the first item (all items share the same cache)
    cache_dir = items[0][1] if items else None
    failures = load_failures(cache_dir) if cache_dir else {}

    try:
        for media_path, cache_dir, media_type, relative_path in items:
            try:
                src_mt = _source_mtime(media_path)

                # Check failure registry — skip if source unchanged
                if should_skip_failure(failures, media_type, relative_path, src_mt):
                    skipped += 1
                    continue

                thumb_path = get_thumbnail_path(cache_dir, media_type, relative_path)

                # MTime invalidation: regenerate if source is newer
                if thumb_path.exists():
                    try:
                        thumb_mt = thumb_path.stat().st_mtime
                    except OSError:
                        thumb_mt = 0.0
                    if src_mt <= thumb_mt:
                        skipped += 1
                        continue
                    # Source is newer — delete old thumbnail and regenerate
                    logger.debug(
                        "Source newer than thumbnail, regenerating: %s",
                        relative_path,
                    )
                    regenerated += 1

                if media_type == "audio":
                    ok = extract_audio_cover(media_path, thumb_path)
                elif media_type == "video":
                    ok = extract_video_thumbnail(media_path, thumb_path)
                else:
                    ok = False

                if ok:
                    generated += 1
                    # Clear any previous failure entry on success
                    key = _failure_key(media_type, relative_path)
                    failures.pop(key, None)
                    resolve_issue(cache_dir, f"thumbnail::{key}", resolution="thumbnail generated successfully")

                    # Also generate the large thumbnail
                    _generate_large_thumbnail(media_path, cache_dir, media_type, relative_path, src_mt)

                    # Generate sprite sheet for video scrubber previews
                    if media_type == "video":
                        _generate_sprite_if_needed(media_path, cache_dir, relative_path, src_mt)
                        # Pre-warm the faststart cache for MP4 files whose
                        # moov atom sits at the end of the file.  Without this
                        # the first playback request blocks for many seconds
                        # while ffmpeg rewrites the file (especially noticeable
                        # for series episodes on slow NAS storage).
                        _prewarm_faststart_if_needed(media_path, cache_dir, relative_path)
                else:
                    skipped += 1
                    record_failure(
                        failures,
                        media_type,
                        relative_path,
                        "extraction returned False",
                        src_mt,
                        cache_dir,
                    )
            except Exception:
                errors += 1
                record_failure(
                    failures,
                    media_type,
                    relative_path,
                    "unexpected exception",
                    _source_mtime(media_path),
                    cache_dir,
                )
                logger.debug(
                    "Background thumb generation failed for %s",
                    relative_path,
                    exc_info=True,
                )
    finally:
        if cache_dir:
            save_failures(cache_dir, failures)
        with _bg_lock:
            _bg_running = False
        logger.info(
            "Background thumbnail generation finished: %d generated, %d regenerated, %d skipped, %d errors",
            generated,
            regenerated,
            skipped,
            errors,
        )


def start_background_thumbnail_generation(
    items: Iterable[tuple[Path, Path, str, str]],
) -> bool:
    """Spawn a daemon thread that generates missing thumbnails in the background.

    *items* is an iterable of ``(media_path, cache_dir, media_type, relative_path)``
    tuples — typically produced by scanning the library directory.

    Returns ``True`` if a new thread was started, ``False`` if one is already
    running (only one background generation at a time).

    Never raises.
    """
    global _bg_running

    try:
        work = list(items)
        if not work:
            return False

        with _bg_lock:
            if _bg_running:
                logger.debug("Background thumbnail generation already in progress")
                return False
            _bg_running = True

        logger.info("Starting background thumbnail generation for %d items", len(work))
        thread = threading.Thread(
            target=_generate_thumbnails_worker,
            args=(work,),
            daemon=True,
            name="thumbnailer-bg",
        )
        thread.start()
        return True
    except Exception:
        logger.debug("Failed to start background thumbnail generation", exc_info=True)
        with _bg_lock:
            _bg_running = False
        return False
