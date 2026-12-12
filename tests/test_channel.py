"""Tests for the channel (TV) server: config, probe, timeline, encoder commands, playout."""

from __future__ import annotations

import io
import itertools
import random
import shutil
import subprocess
import time
from pathlib import Path

import pytest

from hometools.streaming.channel.encoder import (
    OutputFormat,
    build_audio_decode_command,
    build_playout_encoder_command,
    build_still_command,
    build_video_decode_command,
    parse_segment_line,
)
from hometools.streaming.channel.playout import END, WAIT, ItemSource, Playout, solid_frame
from hometools.streaming.channel.probe import MediaProbe, ProbeCache, parse_ffprobe_json
from hometools.streaming.channel.program import ChannelConfig, Source, default_config, load_config, parse_config
from hometools.streaming.channel.timeline import ProgramEntry, Timeline, entry_title, scan_source_files

H264 = MediaProbe(
    duration=100,
    video_index=0,
    video_codec="h264",
    pix_fmt="yuv420p",
    profile="High",
    width=1920,
    height=1080,
    audio_index=1,
    audio_codec="ac3",
)
HEVC = MediaProbe(
    duration=100, video_index=0, video_codec="hevc", pix_fmt="yuv420p10le", profile="Main 10", width=3840, height=2160, audio_index=1
)
SONG = MediaProbe(duration=100, audio_index=0, audio_codec="mp3", title="Song", artist="Band")


# -- program -----------------------------------------------------------------


def test_parse_config_filters_invalid_sources():
    cfg = parse_config(
        {
            "name": "TV",
            "sources": [
                {"library": "video", "path": "/Show/", "mode": "sequential", "block": 99},
                {"library": "books", "path": "x"},
                {"library": "audio", "path": "../etc"},
                {"library": "audio", "mode": "weird"},
                "garbage",
            ],
        }
    )
    assert cfg.name == "TV"
    assert cfg.sources == (Source("video", "Show", "sequential", 50), Source("audio", "", "shuffle", 1))


def test_parse_config_defaults():
    assert parse_config(None) == default_config()
    assert parse_config({"sources": []}).sources == default_config().sources


def test_load_config_missing_and_broken(tmp_path):
    assert load_config(tmp_path / "nope.yaml") == default_config()
    bad = tmp_path / "bad.yaml"
    bad.write_text("name: [unclosed", encoding="utf-8")
    assert load_config(bad) == default_config()
    good = tmp_path / "ok.yaml"
    good.write_text("name: Haus\nsources:\n  - {library: audio, path: Band, block: 2}\n", encoding="utf-8")
    assert load_config(good) == ChannelConfig("Haus", (Source("audio", "Band", "shuffle", 2),))


# -- probe -------------------------------------------------------------------


def test_parse_ffprobe_json_video_with_cover_and_tags():
    data = {
        "format": {"duration": "42.5", "tags": {"TITLE": "T", "Artist": "A"}},
        "streams": [
            {"index": 0, "codec_type": "video", "codec_name": "mjpeg", "disposition": {"attached_pic": 1}},
            {"index": 1, "codec_type": "audio", "codec_name": "mp3"},
        ],
    }
    p = parse_ffprobe_json(data)
    assert p is not None
    assert (p.duration, p.cover_index, p.audio_index, p.has_video, p.title, p.artist) == (42.5, 0, 1, False, "T", "A")


def test_parse_ffprobe_json_rejects_empty():
    assert parse_ffprobe_json({"format": {"duration": "0"}, "streams": []}) is None
    assert parse_ffprobe_json({"format": {"duration": "5"}, "streams": [{"index": 0, "codec_type": "data"}]}) is None


def test_probe_cache_caches_and_persists(tmp_path):
    media = tmp_path / "a.mp4"
    media.write_bytes(b"x")
    calls = []

    def prober(path):
        calls.append(path)
        return H264

    cache = ProbeCache(tmp_path / "probe.json", prober)
    assert cache.get(media) == H264
    assert cache.get(media) == H264
    assert len(calls) == 1
    cache.save()
    reloaded = ProbeCache(tmp_path / "probe.json", prober)
    assert reloaded.get(media) == H264
    assert len(calls) == 1
    assert reloaded.get(tmp_path / "missing.mp4") is None


# -- timeline ----------------------------------------------------------------


def _library(tmp_path: Path, names: list[str]) -> Path:
    root = tmp_path / "video"
    for n in names:
        f = root / n
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(b"x")
    return root


def _timeline(tmp_path, source: Source, names, *, probe=H264, horizon=450.0, seed=1):
    root = _library(tmp_path, names)
    probes = ProbeCache(tmp_path / "probe.json", lambda p: probe)
    cfg = ChannelConfig("TV", (source,))
    return Timeline(
        cfg, {"video": root, "audio": tmp_path / "audio"}, tmp_path / "timeline.json", probes, horizon=horizon, rng=random.Random(seed)
    )


def test_scan_source_files_filters(tmp_path):
    root = _library(tmp_path, ["S/b.MKV", "S/a.mp4", "S/.hidden.mp4", "S/notes.txt", ".cache/x.mp4"])
    assert scan_source_files(root, Source("video", "S")) == ["S/a.mp4", "S/b.MKV"]
    assert scan_source_files(root, Source("video", "")) == ["S/a.mp4", "S/b.MKV"]
    assert scan_source_files(root, Source("video", "missing")) == []


def test_entry_title():
    assert entry_title("audio", "Band/x.mp3", SONG) == "Band – Song"
    assert entry_title("video", "Show/S01E01.mkv", H264) == "Show – S01E01"


def test_timeline_sequential_plan_and_queries(tmp_path):
    tl = _timeline(tmp_path, Source("video", "", "sequential"), ["a.mp4", "b.mp4", "c.mp4"])
    tl.ensure(1000.0)
    entries = tl.upcoming(1000.0, 10)
    assert [e.path for e in entries] == ["a.mp4", "b.mp4", "c.mp4", "a.mp4", "b.mp4"]
    assert entries[0].start == 1000.0
    assert all(a.end == b.start for a, b in itertools.pairwise(entries))
    entry, offset = tl.locate(1150.0)
    assert (entry.id, offset) == (2, 50.0)
    assert tl.after(2).id == 3
    assert tl.get(3).path == "c.mp4"
    assert tl.locate(500.0) is None


def test_timeline_persists_and_continues(tmp_path):
    tl = _timeline(tmp_path, Source("video", "", "sequential"), ["a.mp4", "b.mp4", "c.mp4"])
    tl.ensure(1000.0)
    again = _timeline(tmp_path, Source("video", "", "sequential"), ["a.mp4", "b.mp4", "c.mp4"])
    assert [e.id for e in again.upcoming(1000.0)] == [e.id for e in tl.upcoming(1000.0)]
    again.ensure(1200.0)
    paths = [e.path for e in again.upcoming(1000.0, 20)]
    assert paths[:6] == ["a.mp4", "b.mp4", "c.mp4", "a.mp4", "b.mp4", "c.mp4"]


def test_timeline_restarts_stale_plan(tmp_path):
    tl = _timeline(tmp_path, Source("video", "", "sequential"), ["a.mp4"])
    tl.ensure(1000.0)
    tl.ensure(1_000_000.0)
    first = tl.upcoming(1_000_000.0)[0]
    assert first.start == 1_000_000.0


def test_timeline_shuffle_avoids_recent(tmp_path):
    tl = _timeline(tmp_path, Source("video", "", "shuffle"), ["a.mp4", "b.mp4", "c.mp4", "d.mp4"], horizon=3000.0)
    tl.ensure(0.0)
    paths = [e.path for e in tl.upcoming(0.0, 30)]
    assert len(paths) >= 20
    for i in range(2, len(paths)):
        assert paths[i] not in paths[i - 2 : i]


def test_timeline_no_media_gives_empty_plan(tmp_path):
    tl = _timeline(tmp_path, Source("video", "", "shuffle"), [])
    tl.ensure(0.0)
    assert tl.upcoming(0.0) == []


# -- encoder commands ---------------------------------------------------------

FMT = OutputFormat(width=64, height=36, fps=25, segment_time=2)


def _argv_has(cmd, *seq):
    n = len(seq)
    return any(tuple(cmd[i : i + n]) == seq for i in range(len(cmd) - n + 1))


def test_output_format_sizes():
    fmt = OutputFormat()
    assert fmt.frame_bytes == 1280 * 720 * 3 // 2
    assert fmt.audio_chunk_bytes == 1920 * 4
    assert fmt.gop == 50
    assert len(solid_frame(FMT)) == FMT.frame_bytes


def test_decode_commands_seek_and_normalize():
    v = build_video_decode_command(Path("in.mkv"), 0, FMT, offset=32)
    assert _argv_has(v, "-ss", "32.000", "-i", "in.mkv")
    vf = v[v.index("-vf") + 1]
    assert "scale=64:36:force_original_aspect_ratio=decrease" in vf
    assert "pad=64:36" in vf and vf.endswith("fps=25")
    assert _argv_has(v, "-f", "rawvideo", "pipe:1")
    a = build_audio_decode_command(Path("in.mkv"), 1, offset=32)
    assert _argv_has(a, "-ss", "32.000", "-i", "in.mkv", "-map", "0:1")
    assert _argv_has(a, "-ac", "2", "-f", "s16le", "pipe:1")
    assert "-ss" not in build_video_decode_command(Path("in.mkv"), 0, FMT)
    still = build_still_command(Path("s.mp3"), 1, FMT)
    assert _argv_has(still, "-frames:v", "1")


def test_playout_encoder_command(tmp_path):
    cmd = build_playout_encoder_command(tmp_path, FMT, "tcp://127.0.0.1:5000")
    assert _argv_has(cmd, "-s", "64x36", "-framerate", "25")
    assert _argv_has(cmd, "-i", "pipe:0")
    assert _argv_has(cmd, "-i", "tcp://127.0.0.1:5000")
    assert _argv_has(cmd, "-c:v", "libx264")
    assert _argv_has(cmd, "-g", "50", "-keyint_min", "50")
    assert _argv_has(cmd, "-segment_list", "pipe:1", "-segment_list_type", "csv")
    assert _argv_has(cmd, "-individual_header_trailer", "0")
    assert cmd[-1] == str(tmp_path / "seg_%06d.ts")
    vaapi = build_playout_encoder_command(tmp_path, FMT, "tcp://x", encoder="h264_vaapi")
    assert _argv_has(vaapi, "-vaapi_device", "/dev/dri/renderD128")
    assert vaapi.index("-vaapi_device") < vaapi.index("pipe:0")


def test_parse_segment_line():
    assert parse_segment_line("seg_000001.ts,2.000000,4.080000\n") == ("seg_000001.ts", 2.0, 4.08)
    assert parse_segment_line("C:\\x\\seg_000002.ts,4,6") == ("seg_000002.ts", 4.0, 6.0)
    assert parse_segment_line("garbage") is None
    assert parse_segment_line("seg.ts,4,4") is None
    assert parse_segment_line("seg.ts,a,b") is None


# -- item source --------------------------------------------------------------


class FakeDecoder:
    def __init__(self, data: bytes) -> None:
        self.stdout = io.BytesIO(data)
        self.returncode = 0

    def poll(self):
        return 0

    def kill(self):
        pass

    def wait(self, timeout=None):
        return 0


def _fake_popen(frames: int, audio_chunks: int, calls: list | None = None):
    def popen(cmd, **_kw):
        if calls is not None:
            calls.append(cmd)
        if "rawvideo" in cmd:
            return FakeDecoder(bytes([1]) * FMT.frame_bytes * frames)
        return FakeDecoder(bytes([2]) * (FMT.audio_chunk_bytes * audio_chunks - 10))

    return popen


def _entry(eid=1, duration=10.0, path="a.mp4") -> ProgramEntry:
    return ProgramEntry(eid, 0.0, duration, "video", path, path, "video:")


def _drain(src: ItemSource, limit: float = 5.0) -> list:
    out = []
    deadline = time.monotonic() + limit
    while time.monotonic() < deadline:
        r = src.take()
        if r == WAIT:
            time.sleep(0.005)
            continue
        out.append(r)
        if r == END:
            break
    return out


def test_item_source_video_with_short_audio(tmp_path):
    probe = MediaProbe(duration=1, video_index=0, audio_index=1)
    calls: list = []
    src = ItemSource(_entry(), 0.0, Path("a.mp4"), probe, FMT, tmp_path, popen=_fake_popen(5, 3, calls))
    assert src.start()
    assert len(calls) == 2
    out = _drain(src)
    src.close()
    assert out[-1] == END
    frames = out[:-1]
    assert len(frames) == 5
    assert all(len(f) == FMT.frame_bytes and len(a) == FMT.audio_chunk_bytes for f, a in frames)
    assert frames[0][1][:1] == b"\x02"
    assert frames[2][1][-1:] == b"\x00"  # partial chunk padded
    assert frames[4][1] == bytes(FMT.audio_chunk_bytes)  # audio ended: silence
    assert not list(tmp_path.glob("*.log"))


def test_item_source_video_without_audio(tmp_path):
    probe = MediaProbe(duration=1, video_index=0)
    calls: list = []
    src = ItemSource(_entry(), 0.0, Path("a.mp4"), probe, FMT, tmp_path, popen=_fake_popen(3, 0, calls))
    assert src.start()
    assert len(calls) == 1
    out = _drain(src)
    src.close()
    assert len(out) == 4 and out[0][1] == bytes(FMT.audio_chunk_bytes)


def test_item_source_audio_only_uses_still(tmp_path):
    probe = MediaProbe(duration=1, audio_index=0)
    src = ItemSource(_entry(), 0.0, Path("s.mp3"), probe, FMT, tmp_path, popen=_fake_popen(0, 4))
    assert src.start()
    out = _drain(src)
    src.close()
    assert len(out) == 5
    assert out[0][0] == solid_frame(FMT)


def test_item_source_caps_runaway_decoder(tmp_path):
    probe = MediaProbe(duration=0.1, video_index=0)
    src = ItemSource(_entry(), 0.0, Path("a.mp4"), probe, FMT, tmp_path, popen=_fake_popen(200, 0))
    assert src.start()
    out = _drain(src)
    src.close()
    assert out[-1] == END
    assert len(out) - 1 == src.max_frames == int((0.1 + 3.0) * 25)


def test_item_source_start_fails_without_ffmpeg(tmp_path):
    def popen(cmd, **_kw):
        raise FileNotFoundError("ffmpeg")

    src = ItemSource(_entry(), 0.0, Path("a.mp4"), MediaProbe(duration=1, video_index=0), FMT, tmp_path, popen=popen)
    assert not src.start()


# -- playout -------------------------------------------------------------------


class FakeClock:
    def __init__(self, t: float) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


def _playout(tmp_path, clock, *, duration=30.0, **kw) -> Playout:
    probe = MediaProbe(duration=duration, video_index=0, audio_index=1)
    tl = _timeline(tmp_path, Source("video", "", "sequential"), ["a.mp4", "b.mp4"], probe=probe, horizon=600)
    tl.ensure(1000.0)
    return Playout(tl, ProbeCache(tmp_path / "probe.json", lambda p: probe), tmp_path / "live", fmt=FMT, clock=clock, **kw)


def _fake_session(po: Playout, tmp_path: Path) -> Path:
    po._session = "abcdef0123"
    po._session_dir = tmp_path / "live" / po._session
    po._session_dir.mkdir(parents=True)
    po._t0 = 1000.0
    return po._session_dir


def test_playout_playlist_window_and_cleanup(tmp_path):
    po = _playout(tmp_path, FakeClock(1000.0), window=4)
    folder = _fake_session(po, tmp_path)
    assert po.render_playlist() is None
    for i in range(15):
        name = f"seg_{i:06d}.ts"
        (folder / name).write_bytes(b"ts")
        po._add_segment(name, i * 2.0, i * 2.0 + (2.08 if i == 0 else 2.0))
    text = po.render_playlist()
    assert text is not None
    assert text.count("#EXTINF") == 4
    assert "#EXT-X-MEDIA-SEQUENCE:11" in text
    assert "#EXT-X-TARGETDURATION:2" in text
    assert "#EXT-X-DISCONTINUITY" not in text
    assert "#EXT-X-PROGRAM-DATE-TIME:1970-01-01T00:17:02.000+00:00" in text
    assert text.rstrip().endswith("seg/abcdef0123/seg_000014.ts")
    # window + 6 files kept on disk
    assert len(list(folder.glob("seg_*.ts"))) == 10
    assert po.segment_file("abcdef0123", "seg_000014.ts") is not None
    assert po.segment_file("abcdef0123", "seg_000000.ts") is None
    assert po.segment_file("abcdef0123", "../x.ts") is None
    assert po.segment_file("ABCDEF0123", "seg_000014.ts") is None
    assert po.segment_file("abcdef0124", "seg_000014.ts") is None


def test_playout_wait_playlist_needs_min_segments(tmp_path):
    po = _playout(tmp_path, FakeClock(1000.0), min_start_segments=2)
    folder = _fake_session(po, tmp_path)
    (folder / "seg_000000.ts").write_bytes(b"ts")
    po._add_segment("seg_000000.ts", 0, 2)
    assert po.wait_playlist(0.05) is not None  # timeout: return what exists
    po._segments.clear()
    assert po.wait_playlist(0.05) is None


def test_playout_choose_next_tune_in_and_sequence(tmp_path):
    po = _playout(tmp_path, FakeClock(1000.0), duration=100.0)
    entry, offset = po._choose_next(1032.0)
    assert (entry.id, offset) == (1, 32.0)
    assert po._choose_next(1001.0)[1] == 0.0  # tiny offset snaps to start
    po._last_entry_id = 1
    entry, offset = po._choose_next(1099.0)  # behind schedule: next item, not repeat
    assert (entry.id, offset) == (2, 0.0)
    po._last_entry_id = 0
    entry, offset = po._choose_next(1098.5)  # < 3 s left: skip to next
    assert (entry.id, offset) == (2, 0.0)


def test_playout_program_at_uses_aired_items(tmp_path):
    from hometools.streaming.channel.playout import _Aired

    po = _playout(tmp_path, FakeClock(1000.0), duration=100.0)
    assert po.program_at(1010.0)[0].id == 1  # timeline fallback
    po._aired = [_Aired(_entry(7, 50.0), 20.0, 2000.0), _Aired(_entry(8, 40.0), 0.0, 2030.0)]
    entry, pos = po.program_at(2010.0)
    assert (entry.id, entry.start, pos) == (7, 1980.0, 30.0)
    entry, pos = po.program_at(2100.0)
    assert (entry.id, pos) == (8, 40.0)


def test_playout_tick_switches_items_without_filler(tmp_path):
    po = _playout(tmp_path, FakeClock(1000.0))
    _fake_session(po, tmp_path)
    probe = MediaProbe(duration=0.2, video_index=0, audio_index=1)
    first = ItemSource(_entry(1, 0.2), 0.0, Path("a"), probe, FMT, tmp_path, popen=_fake_popen(5, 5))
    second = ItemSource(_entry(2, 0.2), 0.0, Path("b"), probe, FMT, tmp_path, popen=_fake_popen(5, 5))
    for s in (first, second):
        s.start()
    deadline = time.monotonic() + 5
    while not (first.ready() and second.ready()) and time.monotonic() < deadline:
        time.sleep(0.005)
    po._current, po._next = first, second
    po._prepare = lambda cursor: None
    results = [po._tick(n) for n in range(10)]
    assert all(f is not None for f, _ in results)
    assert [a.entry.id for a in po._aired] == [1, 2]
    assert po._aired[1].wall_start == pytest.approx(1000.0 + 5 / 25)
    second.close()


# -- server ------------------------------------------------------------------


def test_server_endpoints_without_media(tmp_path):
    from fastapi.testclient import TestClient

    from hometools.streaming.channel.server import create_app

    cfg = tmp_path / "channel.yaml"
    cfg.write_text("name: 'Test <TV>'\n", encoding="utf-8")
    app = create_app(config_file=cfg, video_dir=tmp_path / "v", audio_dir=tmp_path / "a", state_dir=tmp_path / "state")
    client = TestClient(app)
    assert client.get("/health").json() == {"status": "ok", "server": "channel", "live": False}
    page = client.get("/").text
    assert "Test &lt;TV&gt;" in page
    assert 'id="ch-video"' in page
    assert " controls" not in page
    now = client.get("/api/channel/now").json()
    assert now["name"] == "Test <TV>"
    assert now["now"] is None
    assert client.get("/seg/abcdef0123/seg_000000.ts").status_code == 404
    sw = client.get("/sw.js")
    assert sw.status_code == 200
    assert "unregister" in sw.text


# -- ffmpeg integration ------------------------------------------------------


@pytest.mark.skipif(shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None, reason="ffmpeg not installed")
def test_real_playout_continuous_across_items(tmp_path):
    """Real ffmpeg: video item then audio item, one continuous stream."""
    lib = tmp_path / "video"
    lib.mkdir()
    gen = {
        "a.mp4": ["-f", "lavfi", "-i", "testsrc2=s=320x240:r=30:d=3", "-f", "lavfi", "-i", "sine=d=3", "-c:v", "libx264", "-c:a", "aac"],
        "b.mkv": ["-f", "lavfi", "-i", "testsrc2=s=640x360:r=24:d=3", "-c:v", "libx264", "-pix_fmt", "yuv444p"],
    }
    for name, args in gen.items():
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args, str(lib / name)], check=True, timeout=60)
    cfg = ChannelConfig("TV", (Source("video", "", "sequential"),))
    probes = ProbeCache(tmp_path / "probe.json")
    tl = Timeline(cfg, {"video": lib}, tmp_path / "timeline.json", probes, horizon=60)
    tl.ensure(time.time())
    fmt = OutputFormat(width=160, height=90)
    po = Playout(tl, probes, tmp_path / "live", fmt=fmt, idle_timeout=30, min_start_segments=1)
    try:
        po.touch()
        assert po.wait_playlist(30) is not None
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline and len(po._aired) < 3:
            po.touch()
            time.sleep(0.2)
        text = po.render_playlist()
        assert text is not None
        assert "#EXT-X-DISCONTINUITY" not in text
        assert len(po._aired) >= 3
        durations = [float(ln[8:].rstrip(",")) for ln in text.splitlines() if ln.startswith("#EXTINF:")]
        assert durations and all(1.5 <= d <= 2.5 for d in durations)
        uri = [ln for ln in text.splitlines() if ln.startswith("seg/")][-1]
        _, session, name = uri.split("/")
        seg = po.segment_file(session, name)
        assert seg is not None
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", str(seg)],
            capture_output=True,
            text=True,
            timeout=30,
        ).stdout
        assert "h264,160,90" in probe and "aac" in probe
    finally:
        po.stop()
    assert not po.active
    assert not any((tmp_path / "live").iterdir())
