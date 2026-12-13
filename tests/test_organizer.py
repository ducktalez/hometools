"""Tests for the media organizer backend (store, scanner, jobs, rating, server)."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from hometools.streaming.organizer import file_rating
from hometools.streaming.organizer import scanner as scanner_mod
from hometools.streaming.organizer.fingerprint import compute_fingerprint
from hometools.streaming.organizer.jobs import PRI_VISIBLE, GenerationQueue, cleanup_media_dir
from hometools.streaming.organizer.scanner import Scanner, iter_video_files
from hometools.streaming.organizer.store import OrganizerStore, folder_of, title_of


@pytest.fixture
def store(tmp_path):
    s = OrganizerStore(tmp_path / "state" / "organizer.db")
    yield s
    s.close()


def _write(path: Path, data: bytes = b"x" * 1000) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


@pytest.fixture(autouse=True)
def _no_probe(monkeypatch):
    monkeypatch.setattr(scanner_mod, "probe_video", lambda p: {"duration": 60.0, "width": 640, "height": 360})
    monkeypatch.setattr(scanner_mod, "read_file_rating", lambda p: None)


# -- helpers / fingerprint ------------------------------------------------------


def test_title_and_folder():
    assert title_of("a/b/My_Clip.mp4") == "My_Clip"
    assert folder_of("a/b/c.mp4") == "a/b"
    assert folder_of("c.mp4") == ""


def test_fingerprint_stable_and_content_sensitive(tmp_path):
    a = _write(tmp_path / "a.mp4", b"A" * 200_000)
    b = _write(tmp_path / "b.mp4", b"A" * 200_000)
    c = _write(tmp_path / "c.mp4", b"A" * 199_999 + b"B")
    assert compute_fingerprint(a) == compute_fingerprint(b)
    assert compute_fingerprint(a) != compute_fingerprint(c)
    assert compute_fingerprint(tmp_path / "missing.mp4") is None


# -- store -------------------------------------------------------------------------


def test_store_migrates_and_roots(store, tmp_path):
    assert store.schema_version >= 1
    root = store.add_root(tmp_path, source="cli")
    assert root and root["source"] == "cli"
    assert store.add_root(tmp_path)["id"] == root["id"]  # idempotent
    assert [r["path"] for r in store.list_roots()] == [str(tmp_path.resolve())]
    assert store.remove_root(root["id"]) is True
    assert store.list_roots() == []


def test_store_filters_sorts_and_moments(store, tmp_path):
    rid = store.add_root(tmp_path)["id"]
    a = store.insert_item(rid, "x/alpha.mp4", size=1, mtime=100, fingerprint="a")
    b = store.insert_item(rid, "x/y/beta.mp4", size=1, mtime=300, fingerprint="b")
    c = store.insert_item(rid, "gamma_1.mp4", size=1, mtime=200, fingerprint="c")
    store.update_item(a, duration=10.0)
    store.update_item(b, duration=30.0)
    store.set_rating(c, 4)

    assert [i["id"] for i in store.list_items()] == [b, c, a]  # date desc
    assert [i["id"] for i in store.list_items(sort="name")] == [a, b, c]
    assert [i["id"] for i in store.list_items(sort="duration")][:2] == [b, a]
    assert [i["id"] for i in store.list_items(min_rating=3)] == [c]
    assert [i["id"] for i in store.list_items(root_id=rid, folder="x")] == [b, a]
    assert [i["id"] for i in store.list_items(q="ALPHA")] == [a]
    assert [i["id"] for i in store.list_items(q="_1")] == [c]  # LIKE escape
    r1 = [i["id"] for i in store.list_items(sort="random", seed=7)]
    assert r1 == [i["id"] for i in store.list_items(sort="random", seed=7)]

    m1 = store.add_moment(a, 5.0, "intro", is_best=True)
    m2 = store.add_moment(a, 8.0, is_best=True)
    moments = store.moments_for(a)
    assert [m["is_best"] for m in moments] == [False, True]  # best exclusive
    assert store.best_moment_t(a) == 8.0
    assert [i["id"] for i in store.list_items(has_moments=True)] == [a]
    assert store.update_moment(m1["id"], is_best=True)["is_best"] is True
    assert store.best_moment_t(a) == 5.0
    assert store.delete_moment(m2["id"])["id"] == m2["id"]
    assert store.get_moment(m2["id"]) is None
    assert store.add_moment(9999, 1.0) is None

    folders = {f["folder"]: f["count"] for f in store.folders()}
    assert folders == {"x": 2, "x/y": 1}


def test_store_safe_on_closed_connection(store):
    store.close()
    assert store.list_items() == []
    assert store.get_item(1) is None


# -- scanner -------------------------------------------------------------------------


def test_iter_video_files_skips_hidden_and_non_video(tmp_path):
    _write(tmp_path / "a.mp4")
    _write(tmp_path / "sub" / "b.MKV")
    _write(tmp_path / ".hidden" / "c.mp4")
    _write(tmp_path / "@eaDir" / "d.mp4")
    _write(tmp_path / "e.txt")
    assert sorted(rel for rel, _, _ in iter_video_files(tmp_path)) == ["a.mp4", "sub/b.MKV"]


def test_scanner_new_changed_missing_and_relink(store, tmp_path):
    lib = tmp_path / "lib"
    media = tmp_path / "media"
    f = _write(lib / "a" / "clip.mp4", b"C" * 5000)
    _write(lib / "other.mp4", b"O" * 5000)
    rid = store.add_root(lib)["id"]
    changed: list[int] = []
    sc = Scanner(store, media, on_item_changed=changed.append)

    assert sc.scan_once()["new"] == 2
    items = {i["rel_path"]: i for i in store.list_items()}
    clip = items["a/clip.mp4"]
    assert clip["duration"] == 60.0
    assert sc.scan_once() == {"new": 0, "changed": 0, "missing": 0, "relinked": 0}

    # generated artefacts follow a moved file; rating/moments are kept
    store.set_rating(clip["id"], 5)
    store.update_item(clip["id"], thumb_rev=123)
    _write(media / str(rid) / "a" / "clip.mp4.thumb-lg.jpg", b"jpg")
    store.add_moment(clip["id"], 3.0)
    (lib / "b").mkdir()
    f.rename(lib / "b" / "renamed.mp4")
    stats = sc.scan_once()
    assert stats["missing"] == 1 and stats["relinked"] == 1
    moved = store.get_item(clip["id"])
    assert moved["rel_path"] == "b/renamed.mp4" and moved["rating"] == 5 and len(moved["moments"]) == 1
    assert moved["thumb_rev"] == 123
    assert (media / str(rid) / "b" / "renamed.mp4.thumb-lg.jpg").exists()
    assert changed == [clip["id"]]

    # content change resets generated revisions
    other = lib / "other.mp4"
    other.write_bytes(b"P" * 6000)
    os.utime(other, (1_000_000, 1_000_000))
    assert sc.scan_once()["changed"] == 1
    oth = next(i for i in store.list_items() if i["rel_path"] == "other.mp4")
    assert oth["thumb_rev"] == 0 and oth["size"] == 6000

    other.unlink()
    assert sc.scan_once()["missing"] == 1
    assert [i["rel_path"] for i in store.list_items()] == ["b/renamed.mp4"]


# -- jobs ---------------------------------------------------------------------------


def test_queue_dedupes_and_keeps_force(store, tmp_path):
    q = GenerationQueue(store, tmp_path / "media")
    q.enqueue(1, "thumb", 10)
    q.enqueue(1, "thumb", 10)
    q.enqueue(1, "thumb", PRI_VISIBLE)
    q.enqueue(1, "thumb", 20, force=True)
    q.enqueue(1, "bogus")
    assert q.pending == 1
    q._stop.clear()
    job = q._pop()
    assert job == (1, "thumb", True)
    assert q.pending == 0


def test_queue_process_uses_best_moment(store, tmp_path, monkeypatch):
    from hometools.streaming.organizer import jobs

    lib = tmp_path / "lib"
    _write(lib / "v.mp4")
    rid = store.add_root(lib)["id"]
    iid = store.insert_item(rid, "v.mp4", size=1, mtime=1, fingerprint="f")
    store.add_moment(iid, 42.0, is_best=True)
    seen = {}

    def fake_extract(src, dest, seek_sec=None, max_px=0):
        seen["seek"] = seek_sec
        _write(Path(dest), b"jpg")
        return True

    monkeypatch.setattr(jobs, "extract_video_thumbnail", fake_extract)
    q = GenerationQueue(store, tmp_path / "media")
    assert q.process(iid, "thumb") is True
    assert seen["seek"] == 42.0
    rev = store.get_item(iid)["thumb_rev"]
    assert rev > 0
    assert q.process(iid, "thumb") is True and store.get_item(iid)["thumb_rev"] == rev  # skip existing

    monkeypatch.setattr(jobs, "extract_video_thumbnail", lambda *a, **k: False)
    assert q.process(iid, "thumb", force=True) is False
    assert store.get_item(iid)["thumb_fail"] == 1


def test_queue_process_preview(store, tmp_path, monkeypatch):
    from hometools.streaming.organizer import jobs

    lib = tmp_path / "lib"
    _write(lib / "v.mp4")
    rid = store.add_root(lib)["id"]
    iid = store.insert_item(rid, "v.mp4", size=1, mtime=1, fingerprint="f")
    store.update_item(iid, duration=60.0, width=640, height=360)
    seen = {}

    def fake_gen(src, cache_dir, rel, *, media_type, duration, width, height):
        seen.update(duration=duration, width=width, media_type=media_type)
        dest = jobs.get_preview_path(cache_dir, rel, media_type=media_type)
        _write(dest, b"mp4")
        return True

    monkeypatch.setattr(jobs, "generate_preview_clip", fake_gen)
    q = GenerationQueue(store, tmp_path / "media")
    assert q.process(iid, "preview") is True
    assert seen == {"duration": 60.0, "width": 640, "media_type": str(rid)}
    assert store.get_item(iid)["preview_rev"] > 0
    assert store.counts()["previews"] == 1

    monkeypatch.setattr(jobs, "generate_preview_clip", lambda *a, **k: False)
    assert q.process(iid, "preview", force=True) is False
    assert store.get_item(iid)["preview_fail"] == 1


def test_store_migrates_v1_to_preview_columns(tmp_path):
    import sqlite3

    from hometools.streaming.organizer.store import MIGRATIONS

    db = tmp_path / "old.db"
    conn = sqlite3.connect(db)
    conn.executescript(MIGRATIONS[0] + "; PRAGMA user_version=1;")
    conn.close()
    s = OrganizerStore(db)
    try:
        assert s.schema_version == len(MIGRATIONS)
        rid = s.add_root(tmp_path)["id"]
        iid = s.insert_item(rid, "a.mp4", size=1, mtime=1, fingerprint="a")
        assert s.get_item(iid)["preview_rev"] == 0
        assert list(s.pending_generation("preview")) == [iid]
    finally:
        s.close()


# -- preview clips ----------------------------------------------------------------------


def test_plan_segments():
    from hometools.streaming.core.preview_clip import PREVIEW_SEG_LEN, plan_segments

    starts, seg = plan_segments(100.0)
    assert seg == PREVIEW_SEG_LEN and len(starts) == 10
    assert starts == sorted(starts) and starts[0] >= 0 and starts[-1] + seg <= 100.0
    assert plan_segments(None) == ([0.0], 6.0)
    assert plan_segments(1.0) == ([0.0], 1.0)
    assert len(plan_segments(10.0)[0]) == 3  # short file: fewer segments
    starts, seg = plan_segments(3.3)
    assert len(starts) == 1 and starts[0] + seg <= 3.3


def test_box_size_and_argv(tmp_path):
    from hometools.streaming.core.preview_clip import box_size, build_preview_argv

    assert box_size(1920, 1080) == (480, 270)
    assert box_size(360, 640) == (480, 854)
    assert box_size(None, None) == (480, 270)
    assert box_size(10, 1000) == (480, 960)  # capped
    argv = build_preview_argv(tmp_path / "s.mkv", tmp_path / "d.mp4", [1.0, 5.0], 1.6, (480, 270))
    assert argv.count("-i") == 2 and argv.count("-ss") == 2 and "-noaccurate_seek" in argv
    fc = argv[argv.index("-filter_complex") + 1]
    assert "concat=n=2:v=1:a=0" in fc and "scale=480:270" in fc
    assert "-an" in argv and argv[-1] == str(tmp_path / "d.mp4")


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg missing")
def test_generate_preview_clip_real(tmp_path):
    from hometools.streaming.core.preview_clip import generate_preview_clip, get_preview_path, read_preview_meta

    src = tmp_path / "s.mkv"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=d=12:s=160x90:r=10", "-pix_fmt", "yuv420p", str(src)],
        check=True,
    )
    cache = tmp_path / "cache"
    assert generate_preview_clip(src, cache, "s.mkv", duration=12.0, width=160, height=90) is True
    assert get_preview_path(cache, "s.mkv").stat().st_size > 0
    meta = read_preview_meta(cache, "s.mkv")
    assert meta and meta["count"] == len(meta["starts"]) == 3
    assert generate_preview_clip(tmp_path / "missing.mkv", cache, "m.mkv", duration=12.0) is False


# -- file rating ----------------------------------------------------------------------


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg missing")
def test_mp4_rating_roundtrip_keeps_mtime(tmp_path):
    clip = tmp_path / "c.mp4"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=d=1:s=64x36", "-pix_fmt", "yuv420p", str(clip)],
        check=True,
    )
    os.utime(clip, ns=(1_600_000_000_000_000_000, 1_600_000_000_000_000_000))
    assert file_rating.supports_file_rating(clip)
    assert file_rating.read_file_rating(clip) is None
    assert file_rating.write_file_rating(clip, 4) is True
    assert file_rating.read_file_rating(clip) == 4
    assert clip.stat().st_mtime_ns == 1_600_000_000_000_000_000


def test_rating_sync_marks_synced(store, tmp_path, monkeypatch):
    lib = tmp_path / "lib"
    _write(lib / "v.mp4")
    rid = store.add_root(lib)["id"]
    iid = store.insert_item(rid, "v.mp4", size=1, mtime=1, fingerprint="f")
    store.set_rating(iid, 3)
    monkeypatch.setattr(file_rating, "write_file_rating", lambda p, s: True)
    assert iid in store.unsynced_ratings()
    assert file_rating.RatingSync(store).sync(iid) is True
    assert store.unsynced_ratings() == []


# -- server ---------------------------------------------------------------------------


@pytest.fixture
def client(tmp_path):
    from fastapi.testclient import TestClient

    from hometools.streaming.organizer.server import create_app

    lib = tmp_path / "lib"
    _write(lib / "f" / "one.mp4", b"1" * 3000)
    _write(lib / "two.mp4", b"2" * 3000)
    app = create_app(dirs=[lib], state_dir=tmp_path / "state", start_workers=False)
    app.state.scanner.scan(background=False)
    with TestClient(app) as c:
        c.app_state = app.state
        yield c


def test_server_page_and_health(client):
    assert client.get("/health").json()["server"] == "organizer"
    page = client.get("/")
    assert page.status_code == 200 and 'id="org-config"' in page.text
    raw = page.text.split('id="org-config" type="application/json">', 1)[1].split("</script>", 1)[0]
    cfg = json.loads(raw)
    assert "<" not in raw and cfg["icons"]["star"].startswith("<svg")
    assert "unregister" in client.get("/sw.js").text


def test_server_items_rating_moments(client, monkeypatch):
    items = client.get("/api/organizer/items", params={"sort": "name"}).json()["items"]
    assert [i["title"] for i in items] == ["one", "two"]
    assert "fingerprint" not in items[0]
    iid = items[0]["id"]

    assert client.get("/api/organizer/items", params={"sort": "nope"}).status_code == 400
    assert client.put(f"/api/organizer/items/{iid}/rating", json={"rating": 6}).status_code == 422
    assert client.put(f"/api/organizer/items/{iid}/rating", json={"rating": 4}).json()["item"]["rating"] == 4

    regen: list[int] = []
    monkeypatch.setattr(client.app_state.queue, "regenerate_thumb", regen.append)
    r = client.post(f"/api/organizer/items/{iid}/moments", json={"t": 12.5, "is_best": True}).json()
    mid = r["moment"]["id"]
    assert regen == [iid]
    assert client.patch(f"/api/organizer/moments/{mid}", json={"label": "top"}).json()["moment"]["label"] == "top"
    assert client.delete(f"/api/organizer/moments/{mid}").json()["moments"] == []
    assert regen == [iid, iid, iid]
    assert client.delete(f"/api/organizer/moments/{mid}").status_code == 404

    assert client.put(f"/api/organizer/items/{iid}/thumbnail", json={"t": 3}).json()["ok"] is True
    assert client.get(f"/api/organizer/items/{iid}").json()["item"]["thumb_at"] == 3
    assert client.get("/api/organizer/items/99999").status_code == 404


def test_server_media_404_until_generated(client):
    iid = client.get("/api/organizer/items").json()["items"][0]["id"]
    assert client.get(f"/organizer/thumb/{iid}").status_code == 404
    assert client.get(f"/api/organizer/items/{iid}/preview").status_code == 404
    assert client.get(f"/organizer/preview/{iid}").status_code == 404
    assert client.app_state.queue.pending >= 1  # prioritized
    r = client.get(f"/organizer/stream/{iid}")
    assert r.status_code in (200, 206)


def test_server_stream_writes_no_cache_copy(client, tmp_path, monkeypatch):
    from hometools.streaming.core import remux

    monkeypatch.setattr(remux, "has_faststart", lambda _p: False)
    monkeypatch.setattr(remux, "ensure_faststart_cache", lambda *a, **k: pytest.fail("organizer must not copy videos"))
    iid = client.get("/api/organizer/items").json()["items"][0]["id"]
    assert client.get(f"/organizer/stream/{iid}").status_code in (200, 206)
    media = tmp_path / "state" / "media"
    assert not media.exists() or not any(media.rglob("*.faststart.mp4"))


def test_cleanup_media_dir(tmp_path):
    media = tmp_path / "media" / "1" / "f"
    media.mkdir(parents=True)
    keep = ["a.mp4.thumb-lg.jpg", "a.mp4.preview.mp4", "a.mp4.preview.json"]
    drop = ["a.mp4.faststart.mp4", "a.mp4.faststart.tmp.mp4", "a.mp4.preview.mp4.tmp", "b.mkv.remux.mp4"]
    for name in keep + drop:
        (media / name).write_bytes(b"x")
    assert cleanup_media_dir(tmp_path / "media") == len(drop)
    assert sorted(p.name for p in media.iterdir()) == sorted(keep)
    assert cleanup_media_dir(tmp_path / "nope") == 0


def test_server_roots_folders_status(client, tmp_path):
    roots = client.get("/api/organizer/roots").json()["items"]
    assert len(roots) == 1 and roots[0]["available"] is True and roots[0]["count"] == 2
    assert client.post("/api/organizer/roots", json={"path": str(tmp_path / "nope")}).status_code == 400
    extra = tmp_path / "extra"
    extra.mkdir()
    assert client.post("/api/organizer/roots", json={"path": str(extra)}).json()["root"]["source"] == "ui"
    assert len(client.get("/api/organizer/roots").json()["items"]) == 2
    assert client.get("/api/organizer/folders").json()["items"] == [{"root_id": roots[0]["id"], "folder": "f", "count": 1}]
    status = client.get("/api/organizer/status").json()
    assert status["counts"]["total"] == 2 and "queue" in status
    assert client.delete(f"/api/organizer/roots/{roots[0]['id']}").json()["ok"] is True
    assert client.get("/api/organizer/items").json()["items"] == []
