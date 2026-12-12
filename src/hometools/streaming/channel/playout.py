"""Channel playout — one continuous stream per viewing session.

Like a TV playout server: per item two ffmpeg decoders deliver normalized
raw video (yuv420p, fixed size/fps) and raw audio (s16le 48 kHz stereo).
A Python master clock pushes exactly one frame + one audio chunk per tick
into ONE persistent encoder, paced to the wall clock. Item changes are
invisible to the encoder — no discontinuities, no format switches.

Missing input (decoder slow, item failed, nothing planned) gets filler
(last frame + silence), so the stream never stops while viewers poll.

Stream time maps 1:1 to wall time (``t0``). The encoder runs ``lead``
seconds ahead, so a player 3 segments behind the live edge shows "now".
"""

from __future__ import annotations

import contextlib
import dataclasses
import logging
import queue
import re
import shutil
import socket
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import IO, Any

from hometools.streaming.channel.encoder import (
    OutputFormat,
    build_audio_decode_command,
    build_playout_encoder_command,
    build_still_command,
    build_video_decode_command,
    parse_segment_line,
)
from hometools.streaming.channel.probe import MediaProbe, ProbeCache
from hometools.streaming.channel.timeline import ProgramEntry, Timeline

logger = logging.getLogger(__name__)

SEGMENT_RE = re.compile(r"^seg_\d{6}\.ts$")
SESSION_RE = re.compile(r"^[0-9a-f]{10}$")
_MIN_OFFSET = 2.0
_MIN_REMAINING = 3.0
_FAIL_BACKOFF = 10.0
_FAIL_LIMIT = 3
_STALL_SECONDS = 15.0
_OVERRUN_SECONDS = 3.0
_PREFETCH_SECONDS = 5.0
_BEHIND_RESYNC = 2.0
_ACCEPT_TIMEOUT = 20.0
_FIRST_ITEM_WAIT = 8.0
_BG_Y, _BG_U, _BG_V = 24, 128, 128

WAIT = "wait"
END = "end"


def solid_frame(fmt: OutputFormat, y: int = _BG_Y, u: int = _BG_U, v: int = _BG_V) -> bytes:
    luma = fmt.width * fmt.height
    return bytes([y]) * luma + bytes([u]) * (luma // 4) + bytes([v]) * (luma // 4)


class ItemSource:
    """Decoders for one program item. Single consumer (``take``)."""

    def __init__(
        self,
        entry: ProgramEntry,
        offset: float,
        path: Path,
        probe: MediaProbe,
        fmt: OutputFormat,
        log_dir: Path,
        *,
        popen=subprocess.Popen,
    ) -> None:
        self.entry = entry
        self.offset = offset
        self.path = path
        self.probe = probe
        self.remaining = max(0.0, probe.duration - offset)
        self._fmt = fmt
        self._log_dir = log_dir
        self._popen = popen
        self._stop = threading.Event()
        self._video_q: queue.Queue[bytes] = queue.Queue(maxsize=fmt.fps)
        self._audio_q: queue.Queue[bytes] = queue.Queue(maxsize=fmt.fps * 10)
        self._video_done = threading.Event()
        self._audio_done = threading.Event()
        self._still: bytes | None = None
        self._procs: list[Any] = []
        self._logs: list[IO[bytes]] = []
        self._silence = bytes(fmt.audio_chunk_bytes)
        self.frames = 0
        self.start_tick: int | None = None
        self._waits = 0

    @property
    def audio_only(self) -> bool:
        return not self.probe.has_video

    @property
    def max_frames(self) -> int:
        return int((self.remaining + _OVERRUN_SECONDS) * self._fmt.fps)

    def start(self) -> bool:
        """Spawn decoders. ``False`` if ffmpeg cannot start."""
        fmt = self._fmt
        try:
            if self.audio_only:
                self._still = self._load_still()
                self._video_done.set()
            else:
                cmd = build_video_decode_command(self.path, self.probe.video_index, fmt, offset=self.offset)
                self._spawn(cmd, "v", self._video_q, fmt.frame_bytes, self._video_done, pad=False)
            if self.probe.has_audio:
                cmd = build_audio_decode_command(self.path, self.probe.audio_index, offset=self.offset)
                self._spawn(cmd, "a", self._audio_q, fmt.audio_chunk_bytes, self._audio_done, pad=True)
            else:
                self._audio_done.set()
        except OSError:
            logger.warning("Cannot start decoders for %s", self.path, exc_info=True)
            self.close()
            return False
        return True

    def _load_still(self) -> bytes:
        fmt = self._fmt
        if self.probe.cover_index >= 0:
            try:
                proc = subprocess.run(
                    build_still_command(self.path, self.probe.cover_index, fmt),
                    capture_output=True,
                    timeout=20,
                )
                if len(proc.stdout) >= fmt.frame_bytes:
                    return proc.stdout[: fmt.frame_bytes]
            except (OSError, subprocess.TimeoutExpired):
                logger.debug("Cover extract failed for %s", self.path, exc_info=True)
        return solid_frame(fmt)

    def _spawn(self, cmd: list[str], tag: str, q: queue.Queue[bytes], size: int, done: threading.Event, *, pad: bool) -> None:
        log = (self._log_dir / f"item{self.entry.id}_{tag}.log").open("wb")
        self._logs.append(log)
        proc = self._popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=log)
        self._procs.append(proc)
        threading.Thread(target=self._reader, args=(proc, q, size, done, pad), name=f"channel-dec-{tag}", daemon=True).start()

    def _reader(self, proc: Any, q: queue.Queue[bytes], size: int, done: threading.Event, pad: bool) -> None:
        try:
            while not self._stop.is_set():
                chunk = proc.stdout.read(size)
                if not chunk:
                    break
                if len(chunk) < size:
                    if not pad:
                        break
                    chunk += bytes(size - len(chunk))
                while not self._stop.is_set():
                    try:
                        q.put(chunk, timeout=0.5)
                        break
                    except queue.Full:
                        continue
        except (OSError, ValueError):
            logger.debug("Decoder reader for %s ended with error", self.path, exc_info=True)
        finally:
            done.set()

    def ready(self) -> bool:
        """Both decoders delivered data (or finished)."""
        video = self.audio_only or not self._video_q.empty() or self._video_done.is_set()
        audio = not self.probe.has_audio or not self._audio_q.empty() or self._audio_done.is_set()
        return video and audio

    def take(self) -> tuple[bytes, bytes] | str:
        """Next ``(frame, audio)``, ``WAIT`` (not buffered yet) or ``END``."""
        if self.frames >= self.max_frames:
            return END
        if self.audio_only:
            if self._audio_q.empty():
                return END if self._audio_done.is_set() else self._wait()
            frame = self._still or b""
        else:
            if self._video_q.empty():
                return END if self._video_done.is_set() else self._wait()
            if self._audio_q.empty() and not self._audio_done.is_set():
                return self._wait()
            frame = self._video_q.get_nowait()
        try:
            audio = self._audio_q.get_nowait()
        except queue.Empty:
            audio = self._silence
        self.frames += 1
        self._waits = 0
        return frame, audio

    def _wait(self) -> str:
        self._waits += 1
        if self._waits > _STALL_SECONDS * self._fmt.fps:
            logger.warning("Channel decoder stalled for %s", self.path)
            return END
        return WAIT

    def log_tail(self) -> str:
        parts = []
        for log in self._logs:
            with contextlib.suppress(OSError):
                parts.append(Path(log.name).read_text(encoding="utf-8", errors="replace")[-200:].strip())
        return " | ".join(p for p in parts if p)

    def close(self) -> None:
        self._stop.set()
        for proc in self._procs:
            with contextlib.suppress(OSError):
                if proc.poll() is None:
                    proc.kill()
        for q in (self._video_q, self._audio_q):
            with contextlib.suppress(queue.Empty):
                while True:
                    q.get_nowait()
        for proc in self._procs:
            with contextlib.suppress(OSError, subprocess.TimeoutExpired):
                proc.wait(timeout=5)
            with contextlib.suppress(OSError, ValueError, AttributeError):
                proc.stdout.close()
        for log in self._logs:
            with contextlib.suppress(OSError):
                log.close()
            with contextlib.suppress(OSError):
                Path(log.name).unlink()
        self._procs.clear()
        self._logs.clear()


@dataclass
class _Segment:
    seq: int
    name: str
    duration: float
    wall_start: float


@dataclass(frozen=True)
class _Aired:
    entry: ProgramEntry
    offset: float
    wall_start: float


class Playout:
    """Viewer-driven playout session + live playlist. Thread-safe."""

    def __init__(
        self,
        timeline: Timeline,
        probes: ProbeCache,
        live_root: Path,
        *,
        encoder: str = "libx264",
        fmt: OutputFormat | None = None,
        idle_timeout: float = 60.0,
        window: int = 10,
        live_offset_segments: int = 3,
        min_start_segments: int = 3,
        clock=time.time,
        popen=subprocess.Popen,
    ) -> None:
        self._timeline = timeline
        self._probes = probes
        self._root = live_root
        self._encoder = encoder
        self._fmt = fmt or OutputFormat()
        self._idle_timeout = idle_timeout
        self._window = window
        self._lead = live_offset_segments * self._fmt.segment_time + 0.5
        self._min_start = min_start_segments
        self._clock = clock
        self._popen = popen
        self._cond = threading.Condition()
        self._shutdown = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_touch = 0.0
        self._backoff_until = 0.0
        self._reset()

    # -- public -----------------------------------------------------------

    @property
    def fmt(self) -> OutputFormat:
        return self._fmt

    @property
    def active(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def touch(self) -> None:
        """Mark viewer activity; start playout session if needed."""
        with self._cond:
            self._last_touch = self._clock()
            if self._shutdown.is_set() or self.active or self._clock() < self._backoff_until:
                return
            self._thread = threading.Thread(target=self._run, name="channel-playout", daemon=True)
            self._thread.start()

    def wait_playlist(self, timeout: float) -> str | None:
        """Block until enough segments exist (or timeout)."""
        deadline = time.monotonic() + timeout
        with self._cond:
            while True:
                remaining = deadline - time.monotonic()
                if len(self._segments) >= self._min_start or (remaining <= 0 and self._segments):
                    return self._render_locked()
                if remaining <= 0 or (not self.active and self._clock() < self._backoff_until):
                    return None
                self._cond.wait(min(remaining, 0.5))

    def render_playlist(self) -> str | None:
        with self._cond:
            return self._render_locked() if self._segments else None

    def segment_file(self, session: str, name: str) -> Path | None:
        if not SESSION_RE.match(session) or not SEGMENT_RE.match(name):
            return None
        with self._cond:
            if session != self._session or self._session_dir is None:
                return None
            path = self._session_dir / name
        return path if path.is_file() else None

    def program_at(self, t: float) -> tuple[ProgramEntry, float] | None:
        """What the stream shows at wall time *t* (falls back to timeline)."""
        with self._cond:
            for aired in reversed(self._aired):
                if aired.wall_start <= t:
                    entry = dataclasses.replace(aired.entry, start=aired.wall_start - aired.offset)
                    return entry, min(entry.duration, t - entry.start)
        return self._timeline.locate(t)

    def stop(self) -> None:
        self._shutdown.set()
        thread = self._thread
        if thread is not None:
            thread.join(timeout=15)

    # -- state ------------------------------------------------------------

    def _reset(self) -> None:
        self._session = ""
        self._session_dir: Path | None = None
        self._segments: list[_Segment] = []
        self._files: list[str] = []
        self._aired: list[_Aired] = []
        self._seq = 0
        self._t0 = 0.0
        self._target = self._fmt.segment_time
        self._last_entry_id = 0
        self._failures = 0
        self._pick_after = 0.0
        self._current: ItemSource | None = None
        self._next: ItemSource | None = None
        self._preparing = False
        self._filler = 0
        self._error = threading.Event()

    def _render_locked(self) -> str:
        win = self._segments[-self._window :]
        first = win[0]
        stamp = datetime.fromtimestamp(first.wall_start, tz=timezone.utc).isoformat(timespec="milliseconds")
        lines = [
            "#EXTM3U",
            "#EXT-X-VERSION:3",
            f"#EXT-X-TARGETDURATION:{self._target}",
            f"#EXT-X-MEDIA-SEQUENCE:{first.seq}",
            f"#EXT-X-PROGRAM-DATE-TIME:{stamp}",
        ]
        for seg in win:
            lines.append(f"#EXTINF:{seg.duration:.3f},")
            lines.append(f"seg/{self._session}/{seg.name}")
        return "\n".join(lines) + "\n"

    # -- session ----------------------------------------------------------

    def _run(self) -> None:
        with self._cond:
            self._reset()
            self._session = uuid.uuid4().hex[:10]
            self._session_dir = self._root / self._session
        session_dir = self._session_dir
        server: socket.socket | None = None
        proc: Any = None
        enc_log: IO[bytes] | None = None
        video_q: queue.Queue[bytes | None] = queue.Queue(maxsize=8)
        audio_q: queue.Queue[bytes | None] = queue.Queue(maxsize=self._fmt.fps * 10)
        writers: list[threading.Thread] = []
        logger.info(
            "Channel playout %s starting (%dx%d@%d, %s)", self._session, self._fmt.width, self._fmt.height, self._fmt.fps, self._encoder
        )
        try:
            session_dir.mkdir(parents=True, exist_ok=True)
            server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            server.bind(("127.0.0.1", 0))
            server.listen(1)
            server.settimeout(_ACCEPT_TIMEOUT)
            port = server.getsockname()[1]
            cmd = build_playout_encoder_command(session_dir, self._fmt, f"tcp://127.0.0.1:{port}", encoder=self._encoder)
            enc_log = (session_dir / "encoder.log").open("wb")
            try:
                proc = self._popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=enc_log)
            except FileNotFoundError:
                logger.error("ffmpeg not found — channel needs ffmpeg on PATH")
                self._backoff_until = self._clock() + 60
                return
            writers = [
                threading.Thread(target=self._video_writer, args=(proc, video_q), name="channel-vw", daemon=True),
                threading.Thread(target=self._audio_writer, args=(server, audio_q), name="channel-aw", daemon=True),
                threading.Thread(target=self._segment_reader, args=(proc,), name="channel-seg", daemon=True),
            ]
            for w in writers:
                w.start()
            self._loop(proc, video_q, audio_q)
        except Exception:
            logger.exception("Channel playout crashed")
        finally:
            self._teardown(proc, server, video_q, audio_q, writers, enc_log)

    def _loop(self, proc: Any, video_q: queue.Queue[bytes | None], audio_q: queue.Queue[bytes | None]) -> None:
        fps = self._fmt.fps
        filler_frame = solid_frame(self._fmt)
        silence = bytes(self._fmt.audio_chunk_bytes)
        last_frame = filler_frame
        self._await_first_item()
        self._t0 = self._clock()
        n = 0
        while not self._shutdown.is_set() and not self._error.is_set():
            now = self._clock()
            if n % fps == 0:
                with self._cond:
                    idle = now - self._last_touch > self._idle_timeout
                if idle:
                    logger.info("Channel playout %s idle — stopping", self._session)
                    return
                if proc.poll() is not None:
                    logger.warning("Channel encoder exited rc=%s: %s", proc.returncode, self._encoder_log_tail())
                    self._backoff_until = self._clock() + _FAIL_BACKOFF
                    return
            due = self._t0 + n / fps
            if now < due - self._lead:
                self._shutdown.wait(min(0.2, due - self._lead - now))
                continue
            if now > due + _BEHIND_RESYNC:
                logger.warning("Channel playout behind real time by %.1fs — encoder too slow?", now - due)
                self._t0 = now - n / fps
            frame, audio = self._tick(n)
            if frame is None:
                frame, audio = last_frame, silence
                self._filler += 1
            else:
                last_frame = frame
            if not self._put(video_q, frame) or not self._put(audio_q, audio):
                return
            n += 1

    def _await_first_item(self) -> None:
        """Avoid filler at tune-in: start clock once first item has data."""
        self._prepare(self._clock())
        deadline = time.monotonic() + _FIRST_ITEM_WAIT
        while time.monotonic() < deadline and not self._shutdown.is_set():
            if not self._preparing and (self._next is None or self._next.ready()):
                return
            time.sleep(0.02)

    def _tick(self, n: int) -> tuple[bytes | None, bytes | None]:
        fps = self._fmt.fps
        cur = self._current
        if cur is None and self._next is not None and not self._preparing:
            cur = self._current = self._next
            self._next = None
        if cur is None:
            if not self._preparing and self._clock() >= self._pick_after:
                self._prepare(self._t0 + n / fps)
            return None, None
        result = cur.take()
        if result == WAIT:
            return None, None
        if result == END:
            self._finish(cur)
            self._current = None
            return self._tick(n) if self._next is not None and not self._preparing else (None, None)
        if cur.start_tick is None:
            cur.start_tick = n
            with self._cond:
                self._aired.append(_Aired(cur.entry, cur.offset, self._t0 + n / fps))
                del self._aired[:-50]
            logger.info("Channel on air: %s (offset %.0fs, filler before: %d frames)", cur.entry.title, cur.offset, self._filler)
            self._filler = 0
        expected_end = cur.start_tick + int(cur.remaining * fps)
        if self._next is None and not self._preparing and n >= expected_end - _PREFETCH_SECONDS * fps:
            self._prepare(self._t0 + expected_end / fps)
        frame, audio = result  # type: ignore[misc]
        return frame, audio

    def _finish(self, src: ItemSource) -> None:
        if src.frames == 0:
            self._register_failure(f"no frames from {src.path} ({src.log_tail()})")
        else:
            self._failures = 0
        src.close()

    def _register_failure(self, message: str) -> None:
        logger.warning("Channel item failed: %s", message)
        self._failures += 1
        if self._failures >= _FAIL_LIMIT:
            self._failures = 0
            self._pick_after = self._clock() + _FAIL_BACKOFF

    # -- next item --------------------------------------------------------

    def _prepare(self, cursor: float) -> None:
        self._preparing = True
        threading.Thread(target=self._prepare_worker, args=(cursor,), name="channel-prepare", daemon=True).start()

    def _prepare_worker(self, cursor: float) -> None:
        source: ItemSource | None = None
        try:
            source = self._open_next(cursor)
        except Exception:
            logger.exception("Channel prepare failed")
        finally:
            if source is None:
                self._pick_after = max(self._pick_after, self._clock() + 1.0)
            if self._shutdown.is_set() or self._error.is_set():
                if source is not None:
                    source.close()
                source = None
            self._next = source
            self._preparing = False

    def _choose_next(self, cursor: float) -> tuple[ProgramEntry, float] | None:
        loc = self._timeline.locate(cursor)
        entry, offset = loc if loc is not None else (None, 0.0)
        if entry is None or entry.id <= self._last_entry_id:
            entry, offset = self._timeline.after(self._last_entry_id), 0.0
        if entry is None:
            return None
        if offset < _MIN_OFFSET:
            offset = 0.0
        if entry.duration - offset < _MIN_REMAINING:
            entry, offset = self._timeline.after(entry.id), 0.0
        return (entry, offset) if entry is not None else None

    def _open_next(self, cursor: float) -> ItemSource | None:
        self._timeline.ensure(cursor)
        choice = self._choose_next(cursor)
        if choice is None:
            return None
        entry, offset = choice
        self._last_entry_id = entry.id
        path = self._timeline.resolve_path(entry)
        probe = self._probes.get(path) if path is not None else None
        if path is None or probe is None or self._session_dir is None:
            self._register_failure(f"cannot probe {entry.path}")
            return None
        source = ItemSource(entry, offset, path, probe, self._fmt, self._session_dir, popen=self._popen)
        if not source.start():
            self._register_failure(f"cannot start decoders for {entry.path}")
            return None
        return source

    # -- encoder IO -------------------------------------------------------

    def _put(self, q: queue.Queue[bytes | None], data: bytes | None) -> bool:
        while not self._shutdown.is_set() and not self._error.is_set():
            try:
                q.put(data, timeout=0.5)
                return True
            except queue.Full:
                continue
        return False

    def _video_writer(self, proc: Any, q: queue.Queue[bytes | None]) -> None:
        try:
            while True:
                data = q.get()
                if data is None:
                    break
                proc.stdin.write(data)
        except (OSError, ValueError):
            if not self._shutdown.is_set():
                logger.warning("Channel encoder video input closed")
            self._error.set()
        finally:
            with contextlib.suppress(OSError, ValueError):
                proc.stdin.close()

    def _audio_writer(self, server: socket.socket, q: queue.Queue[bytes | None]) -> None:
        conn: socket.socket | None = None
        try:
            conn, _ = server.accept()
            while True:
                data = q.get()
                if data is None:
                    break
                conn.sendall(data)
        except OSError:
            if not self._shutdown.is_set():
                logger.warning("Channel encoder audio input closed")
            self._error.set()
        finally:
            if conn is not None:
                with contextlib.suppress(OSError):
                    conn.close()

    def _segment_reader(self, proc: Any) -> None:
        try:
            for raw in proc.stdout:
                parsed = parse_segment_line(raw.decode("utf-8", errors="replace"))
                if parsed is None:
                    continue
                name, start, end = parsed
                self._add_segment(name, start, end)
        except (OSError, ValueError):
            logger.debug("Channel segment reader ended", exc_info=True)

    def _add_segment(self, name: str, start: float, end: float) -> None:
        drop: list[Path] = []
        with self._cond:
            duration = end - start
            self._segments.append(_Segment(self._seq, name, duration, self._t0 + start))
            self._files.append(name)
            self._seq += 1
            self._target = max(self._target, int(duration + 0.5))
            del self._segments[: -self._window * 2]
            keep = self._window + 6
            if len(self._files) > keep and self._session_dir is not None:
                drop = [self._session_dir / f for f in self._files[:-keep]]
                del self._files[:-keep]
            self._cond.notify_all()
        for path in drop:
            with contextlib.suppress(OSError):
                path.unlink()

    def _encoder_log_tail(self) -> str:
        if self._session_dir is None:
            return ""
        try:
            return (self._session_dir / "encoder.log").read_text(encoding="utf-8", errors="replace")[-300:].strip()
        except OSError:
            return ""

    def _teardown(self, proc: Any, server: socket.socket | None, video_q, audio_q, writers: list[threading.Thread], enc_log) -> None:
        self._error.set()
        for src in (self._current, self._next):
            if src is not None:
                src.close()
        for q in (video_q, audio_q):
            with contextlib.suppress(queue.Empty):
                while True:
                    q.get_nowait()
            with contextlib.suppress(queue.Full):
                q.put_nowait(None)
        if server is not None:
            with contextlib.suppress(OSError):
                server.close()
        if proc is not None:
            with contextlib.suppress(OSError, ValueError):
                proc.stdin.close()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                with contextlib.suppress(subprocess.TimeoutExpired):
                    proc.wait(timeout=5)
        for w in writers:
            w.join(timeout=5)
        # Late prepare worker may still hand over a source.
        deadline = time.monotonic() + 5
        while self._preparing and time.monotonic() < deadline:
            time.sleep(0.05)
        if self._next is not None:
            self._next.close()
        if enc_log is not None:
            with contextlib.suppress(OSError):
                enc_log.close()
        with self._cond:
            session = self._session
            session_dir = self._session_dir
            self._reset()
            self._cond.notify_all()
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        logger.info("Channel playout %s stopped", session)


def purge_live_root(live_root: Path) -> None:
    """Remove leftover session folders from previous runs."""
    if live_root.is_dir():
        shutil.rmtree(live_root, ignore_errors=True)
