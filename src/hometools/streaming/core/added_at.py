"""When a media file was first seen in the library.

``mtime`` changes with every tag edit, so it cannot answer "added when?".
Timestamps live in ``<cache>/added_at/<media_type>.json`` keyed by relative path.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from pathlib import Path

logger = logging.getLogger(__name__)

_lock = threading.Lock()


def _store_path(cache_dir: Path, media_type: str) -> Path:
    return cache_dir / "added_at" / f"{media_type}.json"


def _load(path: Path) -> dict[str, float]:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        return {str(key): float(value) for key, value in raw.items()}
    except FileNotFoundError:
        return {}
    except Exception:
        logger.warning("Could not read %s", path, exc_info=True)
        return {}


def _save(path: Path, data: dict[str, float]) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    except Exception:
        logger.warning("Could not write %s", path, exc_info=True)


def _created_at(stat: os.stat_result) -> float:
    """File creation time, 0.0 where the platform does not provide it."""
    if hasattr(stat, "st_birthtime"):
        return float(stat.st_birthtime)
    return float(stat.st_ctime) if os.name == "nt" else 0.0


class AddedAtTracker:
    """Collects timestamps during one index build; call :meth:`save` at the end."""

    def __init__(self, cache_dir: Path | None, media_type: str) -> None:
        self._path = _store_path(cache_dir, media_type) if cache_dir is not None else None
        self._known = _load(self._path) if self._path else {}
        self._first_run = not self._known
        self._new: dict[str, float] = {}

    def stamp(self, relative_path: str, file: Path) -> float:
        """Return the first-seen time of a file, recording it when unknown."""
        known = self._known.get(relative_path)
        if known is not None:
            return known
        try:
            stat = file.stat()
        except OSError:
            return 0.0
        # First run: all files are "new", so the current time would be meaningless.
        value = _created_at(stat) or (stat.st_mtime if self._first_run else time.time())
        self._new[relative_path] = value
        return value

    def save(self) -> None:
        if self._path is None or not self._new:
            return
        with _lock:
            # Re-read: a file may have been moved while the build was running.
            self._new.update(_load(self._path))
            _save(self._path, self._new)


def move_added_at(cache_dir: Path, media_type: str, old_path: str, new_path: str) -> None:
    """Carry the timestamp over after a move or rename. Never raises."""
    path = _store_path(cache_dir, media_type)
    with _lock:
        data = _load(path)
        if old_path in data:
            data[new_path] = data.pop(old_path)
            _save(path, data)
