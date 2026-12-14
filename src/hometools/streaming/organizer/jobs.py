"""Background generation queue (thumbnail, hover preview clip, scrub sprite sheet) for the organizer.

One worker thread = one ffmpeg at a time. Priority heap: visible cards
(``prioritize``), open player (``prioritize_sprite``) and explicit
regenerations jump ahead of the background fill. Duplicate requests
collapse to the best priority.

Thumbnail frame: thumbnail moment (``is_thumb``) > 20 % frame.
Revisions (``thumb_rev``/``preview_rev``/``sprite_rev``) are ms timestamps —
used as cache-busting ``?v=`` in URLs; ``0`` = not generated.
"""

from __future__ import annotations

import heapq
import itertools
import json
import logging
import threading
import time
from pathlib import Path
from typing import Any

from hometools.streaming.core.preview_clip import generate_preview_clip, get_preview_path
from hometools.streaming.core.thumbnailer import (
    extract_video_thumbnail,
    generate_sprite_sheet,
    get_sprite_meta_path,
    get_sprite_path,
    get_thumbnail_lg_path,
)
from hometools.streaming.organizer.store import MAX_FAIL, OrganizerStore

logger = logging.getLogger(__name__)

THUMB_PX = 640

PRI_VISIBLE = 0
PRI_BACKGROUND = 10
KINDS = ("thumb", "preview", "sprite")


def thumb_path(media_dir: Path, item: dict[str, Any]) -> Path:
    return get_thumbnail_lg_path(media_dir, str(item["root_id"]), item["rel_path"])


def preview_path(media_dir: Path, item: dict[str, Any]) -> Path:
    return get_preview_path(media_dir, item["rel_path"], media_type=str(item["root_id"]))


def sprite_path(media_dir: Path, item: dict[str, Any]) -> Path:
    return get_sprite_path(media_dir, item["rel_path"], media_type=str(item["root_id"]))


def read_sprite_meta(media_dir: Path, item: dict[str, Any]) -> dict[str, Any] | None:
    """Sprite sheet metadata (cols/rows/frame_w/frame_h/count/interval) or ``None``. Never raises."""
    try:
        meta = json.loads(get_sprite_meta_path(media_dir, item["rel_path"], media_type=str(item["root_id"])).read_text(encoding="utf-8"))
        return meta if isinstance(meta, dict) and meta.get("cols") else None
    except Exception:
        return None


# Partials (crash/kill) + legacy full-video copies (organizer streams originals directly).
_STALE_PATTERNS = ("*.tmp", "*.tmp.mp4", "*.faststart.mp4", "*.remux.mp4")


def cleanup_media_dir(media_dir: Path) -> int:
    """Delete stale partials and full-video copies below *media_dir*. Never raises."""
    removed = 0
    freed = 0
    try:
        if not media_dir.is_dir():
            return 0
        for pattern in _STALE_PATTERNS:
            for f in media_dir.rglob(pattern):
                try:
                    size = f.stat().st_size
                    f.unlink()
                    removed += 1
                    freed += size
                except OSError:
                    logger.debug("cleanup_media_dir — could not remove %s", f)
    except Exception:
        logger.debug("cleanup_media_dir — sweep failed", exc_info=True)
    if removed:
        logger.info("organizer cleanup: removed %d stale file(s), %.1f MB freed", removed, freed / 1e6)
    return removed


def _rev() -> int:
    return time.time_ns() // 1_000_000


class GenerationQueue:
    def __init__(self, store: OrganizerStore, media_dir: Path, *, idle_poll: float = 10.0) -> None:
        self.store = store
        self.media_dir = media_dir
        self.idle_poll = idle_poll
        self._heap: list[tuple[int, int, int, str, bool]] = []
        self._best: dict[tuple[int, str], tuple[int, int, bool]] = {}  # key -> (priority, seq, force)
        self._seq = itertools.count()
        self._cond = threading.Condition()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.current: tuple[int, str] | None = None
        self.done = 0

    # -- control --------------------------------------------------------------

    def start(self) -> None:
        if self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, name="organizer-gen", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        with self._cond:
            self._cond.notify_all()

    @property
    def pending(self) -> int:
        with self._cond:
            return len(self._best)

    def enqueue(self, item_id: int, kind: str, priority: int = PRI_BACKGROUND, *, force: bool = False) -> None:
        if kind not in KINDS:
            return
        key = (item_id, kind)
        with self._cond:
            old = self._best.get(key)
            if old is not None:
                if old[0] <= priority and (old[2] or not force):
                    return
                priority = min(priority, old[0])
                force = force or old[2]
            seq = next(self._seq)
            self._best[key] = (priority, seq, force)
            heapq.heappush(self._heap, (priority, seq, item_id, kind, force))
            self._cond.notify()

    def prioritize(self, item_ids: list[int]) -> None:
        """Visible cards first: thumb then preview clip (skips already generated)."""
        for item_id in item_ids[:200]:
            self.enqueue(item_id, "thumb", PRI_VISIBLE)
            self.enqueue(item_id, "preview", PRI_VISIBLE + 1)

    def regenerate_thumb(self, item_id: int) -> None:
        self.enqueue(item_id, "thumb", PRI_VISIBLE, force=True)

    def prioritize_sprite(self, item_id: int) -> None:
        """Player open: scrub sprite sheet next (skips already generated)."""
        self.enqueue(item_id, "sprite", PRI_VISIBLE)

    def fill_background(self) -> int:
        n = 0
        for kind, pri in (("thumb", PRI_BACKGROUND), ("preview", PRI_BACKGROUND + 10), ("sprite", PRI_BACKGROUND + 20)):
            for item_id in self.store.pending_generation(kind):
                self.enqueue(item_id, kind, pri)
                n += 1
        return n

    # -- worker ---------------------------------------------------------------

    def _pop(self) -> tuple[int, str, bool] | None:
        with self._cond:
            while not self._stop.is_set():
                while self._heap:
                    _, seq, item_id, kind, force = heapq.heappop(self._heap)
                    current = self._best.get((item_id, kind))
                    if current is None or current[1] != seq:
                        continue  # superseded entry
                    del self._best[(item_id, kind)]
                    return item_id, kind, force
                if not self._cond.wait(timeout=self.idle_poll):
                    return None
            return None

    def _run(self) -> None:
        while not self._stop.is_set():
            job = self._pop()
            if job is None:
                if not self._stop.is_set():
                    self.fill_background()
                continue
            item_id, kind, force = job
            self.current = (item_id, kind)
            try:
                self.process(item_id, kind, force=force)
            except Exception:
                logger.exception("organizer generation failed: item=%s kind=%s", item_id, kind)
            finally:
                self.current = None

    def process(self, item_id: int, kind: str, *, force: bool = False) -> bool:
        """Generate one artefact synchronously. Returns success."""
        item = self.store.get_item(item_id, with_moments=False)
        if item is None or item.get("missing_since") is not None:
            return False
        source = Path(item["root_path"]) / item["rel_path"]
        if not source.is_file():
            return False  # root offline — retry on later fill, no fail count
        if kind == "thumb":
            return self._make_thumb(item, source, force=force)
        if kind == "sprite":
            return self._make_sprite(item, source, force=force)
        return self._make_preview(item, source, force=force)

    def _make_sprite(self, item: dict[str, Any], source: Path, *, force: bool) -> bool:
        dest = sprite_path(self.media_dir, item)
        if not force and item["sprite_rev"] and dest.exists():
            return True
        if not force and item["sprite_fail"] >= MAX_FAIL:
            return False
        ok = generate_sprite_sheet(
            source,
            self.media_dir,
            item["rel_path"],
            media_type=str(item["root_id"]),
            seek_based=True,
            duration=item.get("duration"),
        )
        if ok:
            self.store.update_item(item["id"], sprite_rev=_rev(), sprite_fail=0)
            self.done += 1
        else:
            self.store.update_item(item["id"], sprite_fail=item["sprite_fail"] + 1)
        return ok

    def _make_thumb(self, item: dict[str, Any], source: Path, *, force: bool) -> bool:
        dest = thumb_path(self.media_dir, item)
        if not force and item["thumb_rev"] and dest.exists():
            return True
        if not force and item["thumb_fail"] >= MAX_FAIL:
            return False
        seek = self.store.thumb_moment_t(item["id"])
        ok = extract_video_thumbnail(source, dest, seek_sec=seek, max_px=THUMB_PX)
        if ok:
            self.store.update_item(item["id"], thumb_rev=_rev(), thumb_fail=0)
            self.done += 1
        else:
            self.store.update_item(item["id"], thumb_fail=item["thumb_fail"] + 1)
        return ok

    def _make_preview(self, item: dict[str, Any], source: Path, *, force: bool) -> bool:
        dest = preview_path(self.media_dir, item)
        if not force and item["preview_rev"] and dest.exists():
            return True
        if not force and item["preview_fail"] >= MAX_FAIL:
            return False
        ok = generate_preview_clip(
            source,
            self.media_dir,
            item["rel_path"],
            media_type=str(item["root_id"]),
            duration=item.get("duration"),
            width=item.get("width"),
            height=item.get("height"),
        )
        if ok:
            self.store.update_item(item["id"], preview_rev=_rev(), preview_fail=0)
            self.done += 1
        else:
            self.store.update_item(item["id"], preview_fail=item["preview_fail"] + 1)
        return ok
