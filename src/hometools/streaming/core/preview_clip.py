"""Hover preview clips: short muted MP4 stitched from evenly spaced segments.

One ffmpeg call: N input-seeked segments (``-ss``/``-t`` per input) →
scale/pad into a fixed box → ``concat`` → small H.264, keyframe at every
segment start (instant scrub seeks), ``+faststart``. Companion JSON holds
segment length + source start times so the UI can map mouse X to a segment.

Output lives in the shadow cache next to thumbnails; never raises.
"""

from __future__ import annotations

import json
import logging
import shutil
import subprocess
from pathlib import Path

logger = logging.getLogger(__name__)

PREVIEW_SUFFIX = ".preview.mp4"
PREVIEW_META_SUFFIX = ".preview.json"

PREVIEW_W = 480
PREVIEW_SEGMENTS = 10
PREVIEW_SEG_LEN = 1.6  # multiple of 1/PREVIEW_FPS: exact segment boundaries
PREVIEW_FPS = 25
_UNKNOWN_DURATION_LEN = 6.0
_TIMEOUT_S = 300


def get_preview_path(cache_dir: Path, relative_path: str, *, media_type: str = "video") -> Path:
    return cache_dir / media_type / (relative_path + PREVIEW_SUFFIX)


def get_preview_meta_path(cache_dir: Path, relative_path: str, *, media_type: str = "video") -> Path:
    return cache_dir / media_type / (relative_path + PREVIEW_META_SUFFIX)


def plan_segments(duration: float | None, count: int = PREVIEW_SEGMENTS, seg_len: float = PREVIEW_SEG_LEN) -> tuple[list[float], float]:
    """Return ``(source start times, segment length)``.

    Segments spread over 5–95 % of the file (skips intro/outro). Short files
    get fewer segments; unknown duration → one segment from the start.
    """
    if not duration or duration <= 0:
        return [0.0], _UNKNOWN_DURATION_LEN
    if duration <= seg_len:
        return [0.0], round(duration, 3)
    count = max(1, min(count, int(duration // (seg_len * 2))))
    latest = duration - seg_len
    starts = []
    for i in range(count):
        center = duration * (0.05 + 0.9 * (i + 0.5) / count)
        starts.append(round(min(latest, max(0.0, center - seg_len / 2)), 3))
    return starts, seg_len


def box_size(width: int | None, height: int | None, box_w: int = PREVIEW_W) -> tuple[int, int]:
    """Even output size keeping the source aspect (16:9 fallback)."""
    if width and height and width > 0 and height > 0:
        h = round(box_w * height / width / 2) * 2
        return box_w, max(2, min(h, box_w * 2))
    return box_w, round(box_w * 9 / 16 / 2) * 2


def build_preview_argv(source: Path, dest: Path, starts: list[float], seg_len: float, box: tuple[int, int]) -> list[str]:
    w, h = box
    argv = ["ffmpeg", "-y", "-v", "error"]
    # -noaccurate_seek: start at keyframe, skip decoding up to exact time (2-3x faster over SMB).
    for s in starts:
        argv += ["-noaccurate_seek", "-ss", f"{s:.3f}", "-t", f"{seg_len:.3f}", "-i", str(source)]
    chains = [
        f"[{i}:v:0]scale={w}:{h}:force_original_aspect_ratio=decrease,"
        f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={PREVIEW_FPS},format=yuv420p,setpts=PTS-STARTPTS[v{i}]"
        for i in range(len(starts))
    ]
    concat = "".join(f"[v{i}]" for i in range(len(starts))) + f"concat=n={len(starts)}:v=1:a=0[out]"
    argv += [
        "-filter_complex",
        ";".join([*chains, concat]),
        "-map",
        "[out]",
        "-an",
        "-sn",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "30",
        "-force_key_frames",
        f"expr:gte(t,n_forced*{seg_len:.3f})",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        str(dest),
    ]
    return argv


def generate_preview_clip(
    source: Path,
    cache_dir: Path,
    relative_path: str,
    *,
    media_type: str = "video",
    duration: float | None = None,
    width: int | None = None,
    height: int | None = None,
    count: int = PREVIEW_SEGMENTS,
    seg_len: float = PREVIEW_SEG_LEN,
) -> bool:
    """Write preview MP4 + meta JSON. Returns success, never raises."""
    if shutil.which("ffmpeg") is None:
        return False
    dest = get_preview_path(cache_dir, relative_path, media_type=media_type)
    meta_path = get_preview_meta_path(cache_dir, relative_path, media_type=media_type)
    tmp = dest.with_name(dest.name + ".tmp")
    starts, seg = plan_segments(duration, count, seg_len)
    try:
        dest.parent.mkdir(parents=True, exist_ok=True)
        argv = build_preview_argv(source, tmp, starts, seg, box_size(width, height))
        result = subprocess.run(argv, capture_output=True, timeout=_TIMEOUT_S)
        if result.returncode != 0 or not tmp.exists() or tmp.stat().st_size == 0:
            logger.info("preview clip failed for %s: %s", source.name, result.stderr[-300:].decode("utf-8", "replace").strip())
            return False
        tmp.replace(dest)
        meta = {"seg_len": seg, "starts": starts, "count": len(starts)}
        meta_path.write_text(json.dumps(meta), encoding="utf-8")
        return True
    except (FileNotFoundError, subprocess.TimeoutExpired):
        logger.info("preview clip failed for %s (ffmpeg missing or timeout)", source.name)
        return False
    except Exception:
        logger.warning("preview clip failed for %s", source, exc_info=True)
        return False
    finally:
        tmp.unlink(missing_ok=True)


def read_preview_meta(cache_dir: Path, relative_path: str, *, media_type: str = "video") -> dict | None:
    try:
        meta = json.loads(get_preview_meta_path(cache_dir, relative_path, media_type=media_type).read_text(encoding="utf-8"))
        if isinstance(meta.get("seg_len"), int | float) and isinstance(meta.get("starts"), list):
            return meta
    except (OSError, ValueError):
        pass
    return None
