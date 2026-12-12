"""ffprobe wrapper + persistent probe cache (mtime/size invalidated)."""

from __future__ import annotations

import contextlib
import json
import logging
import os
import subprocess
import threading
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class MediaProbe:
    duration: float
    video_index: int = -1
    video_codec: str = ""
    pix_fmt: str = ""
    profile: str = ""
    width: int = 0
    height: int = 0
    cover_index: int = -1
    audio_index: int = -1
    audio_codec: str = ""
    title: str = ""
    artist: str = ""

    @property
    def has_video(self) -> bool:
        return self.video_index >= 0

    @property
    def has_audio(self) -> bool:
        return self.audio_index >= 0


def _float(value: Any) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def parse_ffprobe_json(data: dict[str, Any]) -> MediaProbe | None:
    """Turn ``ffprobe -show_format -show_streams`` JSON into MediaProbe."""
    fmt = data.get("format") or {}
    streams = data.get("streams") or []
    duration = _float(fmt.get("duration"))
    fields: dict[str, Any] = {}
    for st in streams:
        idx = st.get("index")
        if not isinstance(idx, int):
            continue
        kind = st.get("codec_type")
        attached = (st.get("disposition") or {}).get("attached_pic") == 1
        if kind == "video" and attached and "cover_index" not in fields:
            fields["cover_index"] = idx
        elif kind == "video" and not attached and "video_index" not in fields:
            fields.update(
                video_index=idx,
                video_codec=str(st.get("codec_name") or "").lower(),
                pix_fmt=str(st.get("pix_fmt") or "").lower(),
                profile=str(st.get("profile") or ""),
                width=int(st.get("width") or 0),
                height=int(st.get("height") or 0),
            )
            if duration <= 0:
                duration = _float(st.get("duration"))
        elif kind == "audio" and "audio_index" not in fields:
            fields.update(audio_index=idx, audio_codec=str(st.get("codec_name") or "").lower())
            if duration <= 0:
                duration = _float(st.get("duration"))
    if duration <= 0 or ("video_index" not in fields and "audio_index" not in fields):
        return None
    tags = {str(k).lower(): str(v) for k, v in (fmt.get("tags") or {}).items()}
    return MediaProbe(duration=duration, title=tags.get("title", ""), artist=tags.get("artist", ""), **fields)


def probe_media(path: Path, *, timeout: float = 30) -> MediaProbe | None:
    """Run ffprobe. ``None`` on any failure (missing ffprobe, broken file)."""
    try:
        proc = subprocess.run(
            ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
            capture_output=True,
            timeout=timeout,
        )
        if proc.returncode != 0:
            logger.debug("ffprobe failed for %s: %s", path, proc.stderr[:200])
            return None
        return parse_ffprobe_json(json.loads(proc.stdout.decode("utf-8", errors="replace")))
    except FileNotFoundError:
        logger.error("ffprobe not found — channel needs ffmpeg/ffprobe on PATH")
        return None
    except (subprocess.TimeoutExpired, OSError, ValueError):
        logger.debug("ffprobe error for %s", path, exc_info=True)
        return None


class ProbeCache:
    """JSON-backed probe cache. Thread-safe. Failed probes cached too."""

    def __init__(self, cache_file: Path, prober=probe_media) -> None:
        self._file = cache_file
        self._prober = prober
        self._lock = threading.Lock()
        self._data: dict[str, dict[str, Any]] = {}
        self._dirty = False
        with contextlib.suppress(OSError, ValueError):
            loaded = json.loads(cache_file.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                self._data = loaded

    def get(self, path: Path) -> MediaProbe | None:
        try:
            st = path.stat()
        except OSError:
            return None
        key = str(path)
        stamp = [st.st_mtime, st.st_size]
        with self._lock:
            hit = self._data.get(key)
        if hit is not None and hit.get("stamp") == stamp:
            probe = hit.get("probe")
            if probe is None:
                return None
            with contextlib.suppress(TypeError):
                return MediaProbe(**probe)
        result = self._prober(path)
        with self._lock:
            self._data[key] = {"stamp": stamp, "probe": asdict(result) if result else None}
            self._dirty = True
        return result

    def save(self) -> None:
        with self._lock:
            if not self._dirty:
                return
            payload = json.dumps(self._data)
            self._dirty = False
        try:
            self._file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._file.with_suffix(".tmp")
            tmp.write_text(payload, encoding="utf-8")
            os.replace(tmp, self._file)
        except OSError:
            logger.warning("Failed to save probe cache %s", self._file, exc_info=True)
