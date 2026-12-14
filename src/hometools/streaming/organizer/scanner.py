"""Multi-root folder scanner for the organizer.

Phase 1 (fast, per root): walk files, detect new/changed/missing. Missing
items are marked first so a renamed/moved file is relinked by fingerprint
(rating, moments, generated media survive). Phase 2: ffprobe
duration/size + import existing file rating for new/changed items.

Runs in a daemon thread; ``scan()`` is re-entrant-safe (second call while
running sets a rerun flag).
"""

from __future__ import annotations

import glob
import json
import logging
import os
import shutil
import subprocess
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from hometools.constants import VIDEO_SUFFIX
from hometools.streaming.organizer.file_rating import read_file_rating
from hometools.streaming.organizer.fingerprint import compute_fingerprint
from hometools.streaming.organizer.store import OrganizerStore

logger = logging.getLogger(__name__)

_SKIP_DIRS = {".hometools-cache", "@eaDir", "#recycle", "$RECYCLE.BIN", "System Volume Information"}


def iter_video_files(root: Path) -> list[tuple[str, int, float]]:
    """Return ``(rel_posix_path, size, mtime)`` for all videos below *root*."""
    out: list[tuple[str, int, float]] = []
    suffixes = {s.lower() for s in VIDEO_SUFFIX}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in _SKIP_DIRS and not d.startswith(".")]
        for name in filenames:
            if name.startswith(".") or Path(name).suffix.lower() not in suffixes:
                continue
            full = Path(dirpath) / name
            try:
                st = full.stat()
            except OSError:
                continue
            out.append((full.relative_to(root).as_posix(), st.st_size, st.st_mtime))
    return out


def probe_video(path: Path) -> dict[str, Any] | None:
    """Return ``{duration, width, height}`` via ffprobe, or ``None``."""
    try:
        proc = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height:format=duration",
                "-of",
                "json",
                str(path),
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if proc.returncode != 0:
            return None
        data = json.loads(proc.stdout or "{}")
        streams = data.get("streams") or [{}]
        duration = data.get("format", {}).get("duration")
        return {
            "duration": float(duration) if duration not in (None, "N/A") else None,
            "width": streams[0].get("width"),
            "height": streams[0].get("height"),
        }
    except (FileNotFoundError, subprocess.TimeoutExpired, ValueError):
        return None
    except Exception:
        logger.debug("probe failed for %s", path, exc_info=True)
        return None


class Scanner:
    """Background scanner bound to a store and generated-media dir."""

    def __init__(
        self,
        store: OrganizerStore,
        media_dir: Path,
        *,
        on_item_changed: Callable[[int], None] | None = None,
    ) -> None:
        self.store = store
        self.media_dir = media_dir
        self.on_item_changed = on_item_changed
        self._lock = threading.Lock()
        self._running = False
        self._rerun = False
        self.last_scan: float | None = None
        self.progress: dict[str, Any] = {"phase": "idle", "done": 0, "total": 0}

    @property
    def running(self) -> bool:
        return self._running

    def scan(self, *, background: bool = True) -> None:
        with self._lock:
            if self._running:
                self._rerun = True
                return
            self._running = True
        if background:
            threading.Thread(target=self._loop, name="organizer-scan", daemon=True).start()
        else:
            self._loop()

    def _loop(self) -> None:
        try:
            while True:
                try:
                    self.scan_once()
                except Exception:
                    logger.exception("organizer scan failed")
                with self._lock:
                    if not self._rerun:
                        self._running = False
                        return
                    self._rerun = False
        finally:
            self.progress = {"phase": "idle", "done": 0, "total": 0}

    # -- core -----------------------------------------------------------------

    def scan_once(self) -> dict[str, int]:
        stats = {"new": 0, "changed": 0, "missing": 0, "relinked": 0}
        roots = self.store.list_roots()
        seen: dict[int, list[tuple[str, int, float]]] = {}
        known: dict[int, dict[str, dict[str, Any]]] = {}

        self.progress = {"phase": "walk", "done": 0, "total": len(roots)}
        for idx, root in enumerate(roots):
            root_path = Path(root["path"])
            if not root_path.is_dir():
                logger.warning("organizer root unavailable, skipped: %s", root_path)
                continue
            try:
                seen[root["id"]] = iter_video_files(root_path)
            except OSError:
                logger.warning("organizer walk failed: %s", root_path, exc_info=True)
                continue
            known[root["id"]] = self.store.items_for_root(root["id"])
            self.progress = {"phase": "walk", "done": idx + 1, "total": len(roots)}

        # Mark missing first so moved files can relink in the same pass.
        for root_id, files in seen.items():
            present = {rel for rel, _, _ in files}
            gone = [it["id"] for rel, it in known[root_id].items() if rel not in present and it["missing_since"] is None]
            stats["missing"] += self.store.mark_missing(gone)

        roots_by_id = {r["id"]: Path(r["path"]) for r in roots}
        work = [(rid, f) for rid, files in seen.items() for f in files]
        self.progress = {"phase": "index", "done": 0, "total": len(work)}
        for n, (root_id, (rel, size, mtime)) in enumerate(work, 1):
            if n % 200 == 0:
                self.progress = {"phase": "index", "done": n, "total": len(work)}
            existing = known[root_id].get(rel)
            full = roots_by_id[root_id] / rel
            if existing is not None:
                unchanged = existing["size"] == size and abs(existing["mtime"] - mtime) < 1e-3
                if unchanged:
                    if existing["missing_since"] is not None:
                        self.store.update_item(existing["id"], missing_since=None)
                    continue
                fp = compute_fingerprint(full)
                self.store.update_item(
                    existing["id"],
                    size=size,
                    mtime=mtime,
                    fingerprint=fp,
                    probed=0,
                    missing_since=None,
                    thumb_rev=0,
                    preview_rev=0,
                    sprite_rev=0,
                    thumb_fail=0,
                    preview_fail=0,
                    sprite_fail=0,
                )
                stats["changed"] += 1
                self._notify(existing["id"])
                continue

            fp = compute_fingerprint(full)
            orphan = self.store.find_missing_by_fingerprint(fp) if fp else None
            if orphan is not None:
                self._relink(orphan, root_id, rel, size, mtime)
                stats["relinked"] += 1
                continue
            if self.store.insert_item(root_id, rel, size=size, mtime=mtime, fingerprint=fp) is not None:
                stats["new"] += 1

        self._probe_pending(roots_by_id)
        self.last_scan = time.time()
        logger.info(
            "organizer scan: %d new, %d changed, %d missing, %d relinked",
            stats["new"],
            stats["changed"],
            stats["missing"],
            stats["relinked"],
        )
        return stats

    def _relink(self, orphan: dict[str, Any], root_id: int, rel: str, size: int, mtime: float) -> None:
        old_prefix = self.media_dir / str(orphan["root_id"]) / orphan["rel_path"]
        new_prefix = self.media_dir / str(root_id) / rel
        moved = _move_generated(old_prefix, new_prefix)
        self.store.update_item(
            orphan["id"],
            root_id=root_id,
            rel_path=rel,
            size=size,
            mtime=mtime,
            missing_since=None,
            **({} if moved else {"thumb_rev": 0, "preview_rev": 0, "sprite_rev": 0}),
        )
        logger.info("organizer relinked: %s -> %s", orphan["rel_path"], rel)
        self._notify(orphan["id"])

    def _probe_pending(self, roots_by_id: dict[int, Path]) -> None:
        pending = self.store.unprobed()
        self.progress = {"phase": "probe", "done": 0, "total": len(pending)}
        for n, item_id in enumerate(pending, 1):
            item = self.store.get_item(item_id, with_moments=False)
            if item is None or item["root_id"] not in roots_by_id:
                continue
            full = roots_by_id[item["root_id"]] / item["rel_path"]
            info = probe_video(full) or {}
            fields: dict[str, Any] = {"probed": 1, **{k: v for k, v in info.items() if v is not None}}
            if item["rating"] == 0:
                stars = read_file_rating(full)
                if stars:
                    fields["rating"] = stars
                    fields["file_rating_synced"] = 1
            self.store.update_item(item_id, **fields)
            self.progress = {"phase": "probe", "done": n, "total": len(pending)}
            if n % 25 == 0:
                logger.debug("organizer probe %d/%d", n, len(pending))

    def _notify(self, item_id: int) -> None:
        if self.on_item_changed is not None:
            try:
                self.on_item_changed(item_id)
            except Exception:
                logger.debug("on_item_changed failed", exc_info=True)


def _move_generated(old_prefix: Path, new_prefix: Path) -> bool:
    """Move ``<old_prefix>.*`` cache files to ``<new_prefix>.*``. Best-effort."""
    try:
        parent = old_prefix.parent
        if not parent.is_dir():
            return False
        moved = False
        for f in parent.glob(glob.escape(old_prefix.name) + ".*"):
            target = new_prefix.parent / (new_prefix.name + f.name[len(old_prefix.name) :])
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(f), str(target))
            moved = True
        return moved
    except Exception:
        logger.debug("move generated failed %s -> %s", old_prefix, new_prefix, exc_info=True)
        return False
