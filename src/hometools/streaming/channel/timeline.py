"""Virtual program timeline — what airs when, independent of viewers.

Entries are planned back-to-back by wall clock (epoch seconds) and
persisted, so a viewer tuning in always sees "what runs now". Planner
rotates sources round-robin; each turn takes ``source.block`` items.
"""

from __future__ import annotations

import contextlib
import json
import logging
import os
import random
import threading
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from hometools.constants import AUDIO_SUFFIX, VIDEO_SUFFIX
from hometools.streaming.channel.probe import MediaProbe, ProbeCache
from hometools.streaming.channel.program import ChannelConfig, Source

logger = logging.getLogger(__name__)

_SUFFIXES = {"video": {s.lower() for s in VIDEO_SUFFIX}, "audio": {s.lower() for s in AUDIO_SUFFIX}}
_SCAN_TTL = 1800.0
_KEEP_PAST = 3600.0
_MAX_PICK_FAILURES = 200


@dataclass(frozen=True)
class ProgramEntry:
    id: int
    start: float
    duration: float
    library: str
    path: str
    title: str
    source: str

    @property
    def end(self) -> float:
        return self.start + self.duration

    def to_api(self, now: float | None = None) -> dict[str, Any]:
        data = {
            "id": self.id,
            "title": self.title,
            "library": self.library,
            "path": self.path,
            "start": self.start,
            "end": self.end,
            "duration": self.duration,
        }
        if now is not None:
            data["position"] = max(0.0, min(self.duration, now - self.start))
        return data


def scan_source_files(library_dir: Path, source: Source) -> list[str]:
    """Return sorted library-relative POSIX paths of playable files. Never raises."""
    root = library_dir / source.path if source.path else library_dir
    suffixes = _SUFFIXES.get(source.library, set())
    found: list[str] = []
    try:
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
            for name in filenames:
                if name.startswith(".") or Path(name).suffix.lower() not in suffixes:
                    continue
                with contextlib.suppress(ValueError):
                    found.append((Path(dirpath) / name).relative_to(library_dir).as_posix())
    except OSError:
        logger.warning("Cannot scan channel source %s", root, exc_info=True)
    return sorted(found, key=str.lower)


def entry_title(library: str, rel_path: str, probe: MediaProbe | None) -> str:
    p = Path(rel_path)
    if library == "audio" and probe is not None and probe.title:
        return f"{probe.artist} – {probe.title}" if probe.artist else probe.title
    parent = p.parent.name
    return f"{parent} – {p.stem}" if parent else p.stem


class Timeline:
    """Planned program. Thread-safe; ``ensure`` may block (scan + ffprobe)."""

    def __init__(
        self,
        config: ChannelConfig,
        library_dirs: dict[str, Path],
        state_file: Path,
        probes: ProbeCache,
        *,
        horizon: float = 6 * 3600,
        rng: random.Random | None = None,
        scanner=scan_source_files,
    ) -> None:
        self._config = config
        self._dirs = library_dirs
        self._state_file = state_file
        self._probes = probes
        self._horizon = horizon
        self._rng = rng or random.Random()
        self._scanner = scanner
        self._lock = threading.RLock()
        self._entries: list[ProgramEntry] = []
        self._next_id = 1
        self._rr = 0
        self._seq_last: dict[str, str] = {}
        self._history: dict[str, list[str]] = {}
        self._scan_cache: dict[str, tuple[float, list[str]]] = {}
        self._load()

    # -- persistence ------------------------------------------------------

    def _load(self) -> None:
        try:
            data = json.loads(self._state_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        try:
            self._entries = [ProgramEntry(**e) for e in data.get("entries", [])]
            self._next_id = int(data.get("next_id", 1))
            self._rr = int(data.get("rr", 0))
            self._seq_last = dict(data.get("seq_last", {}))
            self._history = {k: list(v) for k, v in data.get("history", {}).items()}
        except (TypeError, ValueError):
            logger.warning("Channel timeline state corrupt — starting fresh")
            self._entries = []
        if self._entries:
            self._next_id = max(self._next_id, self._entries[-1].id + 1)

    def _save(self) -> None:
        payload = {
            "entries": [asdict(e) for e in self._entries],
            "next_id": self._next_id,
            "rr": self._rr,
            "seq_last": self._seq_last,
            "history": self._history,
        }
        try:
            self._state_file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._state_file.with_suffix(".tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, self._state_file)
        except OSError:
            logger.warning("Failed to save channel timeline %s", self._state_file, exc_info=True)

    # -- planning ---------------------------------------------------------

    def _files(self, source: Source) -> list[str]:
        now = time.monotonic()
        hit = self._scan_cache.get(source.key)
        if hit is not None and now - hit[0] < _SCAN_TTL:
            return hit[1]
        library_dir = self._dirs.get(source.library)
        files = self._scanner(library_dir, source) if library_dir is not None else []
        self._scan_cache[source.key] = (now, files)
        return files

    def _pick(self, source: Source, files: list[str]) -> str:
        if source.mode == "sequential":
            last = self._seq_last.get(source.key, "")
            lowered = last.lower()
            choice = next((f for f in files if f.lower() > lowered), files[0])
            self._seq_last[source.key] = choice
            return choice
        hist = self._history.setdefault(source.key, [])
        keep = min(len(files) // 2, 50)
        recent = set(hist[-keep:]) if keep else set()
        pool = [f for f in files if f not in recent] or files
        choice = self._rng.choice(pool)
        hist.append(choice)
        del hist[:-50]
        return choice

    def _plan_one(self, start: float) -> list[ProgramEntry]:
        sources = self._config.sources
        source = sources[self._rr % len(sources)]
        self._rr = (self._rr + 1) % len(sources)
        files = self._files(source)
        if not files:
            return []
        planned: list[ProgramEntry] = []
        for _ in range(source.block):
            rel = self._pick(source, files)
            path = self._dirs[source.library] / rel
            probe = self._probes.get(path)
            if probe is None or probe.duration < 1:
                continue
            planned.append(
                ProgramEntry(
                    id=self._next_id,
                    start=start,
                    duration=probe.duration,
                    library=source.library,
                    path=rel,
                    title=entry_title(source.library, rel, probe),
                    source=source.key,
                )
            )
            self._next_id += 1
            start += probe.duration
        return planned

    def ensure(self, now: float) -> None:
        """Prune old entries, extend until ``now + horizon``. Persist on change."""
        with self._lock:
            changed = False
            keep_from = now - _KEEP_PAST
            if self._entries and self._entries[0].end < keep_from:
                self._entries = [e for e in self._entries if e.end >= keep_from]
                changed = True
            if self._entries and self._entries[-1].end < now:
                # Server was off: old plan useless; restart at now.
                self._entries = []
                changed = True
            failures = 0
            while (not self._entries or self._entries[-1].end < now + self._horizon) and failures < _MAX_PICK_FAILURES:
                start = self._entries[-1].end if self._entries else now
                planned = self._plan_one(start)
                if planned:
                    self._entries.extend(planned)
                    changed = True
                    failures = 0
                else:
                    failures += 1
            if failures >= _MAX_PICK_FAILURES:
                logger.warning("Channel planner: no playable media in configured sources")
            if changed:
                self._save()
                self._probes.save()

    # -- queries ----------------------------------------------------------

    def locate(self, t: float) -> tuple[ProgramEntry, float] | None:
        with self._lock:
            for e in self._entries:
                if e.start <= t < e.end:
                    return e, t - e.start
        return None

    def after(self, entry_id: int) -> ProgramEntry | None:
        with self._lock:
            for e in self._entries:
                if e.id > entry_id:
                    return e
        return None

    def get(self, entry_id: int) -> ProgramEntry | None:
        with self._lock:
            return next((e for e in self._entries if e.id == entry_id), None)

    def upcoming(self, now: float, limit: int = 10) -> list[ProgramEntry]:
        with self._lock:
            return [e for e in self._entries if e.end > now][:limit]

    def resolve_path(self, entry: ProgramEntry) -> Path | None:
        base = self._dirs.get(entry.library)
        return base / entry.path if base is not None else None
