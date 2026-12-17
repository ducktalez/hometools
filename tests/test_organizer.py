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

    m1 = store.add_moment(a, 5.0, "intro")
    assert m1["is_thumb"] is True  # first moment = thumbnail
    m2 = store.add_moment(a, 8.0, is_thumb=True)
    moments = store.moments_for(a)
    assert [m["is_thumb"] for m in moments] == [False, True]  # exclusive
    assert moments[0]["note"] == "intro" and moments[0]["marks"] == []
    assert [i["id"] for i in store.list_items(has_moments=True)] == [a]
    assert store.update_moment(m2["id"], is_thumb=False)["is_thumb"] is True  # unset ignored
    assert store.update_moment(m1["id"], is_thumb=True)["is_thumb"] is True
    assert store.thumb_moment_t(a) == 5.0
    assert store.get_moment(m2["id"]) is None  # lost thumb, empty -> dropped
    assert store.delete_moment(m1["id"])["id"] == m1["id"]
    assert store.get_moment(m1["id"]) is None
    assert store.add_moment(9999, 1.0) is None

    folders = {f["folder"]: f["count"] for f in store.folders()}
    assert folders == {"x": 2, "x/y": 1}


def test_store_safe_on_closed_connection(store):
    store.close()
    assert store.list_items() == []
    assert store.get_item(1) is None


def test_store_moment_marks_merge_and_search(store, tmp_path):
    rid = store.add_root(tmp_path)["id"]
    a = store.insert_item(rid, "film.mp4", size=1, mtime=1, fingerprint="a")
    b = store.insert_item(rid, "other.mp4", size=1, mtime=2, fingerprint="b")

    m1 = store.add_moment(a, 10.0, marks=[" Explosion ", "schuss", "EXPLOSION", ""], merge_window=2.0)
    assert m1["marks"] == ["Explosion", "schuss"] and m1["merged"] is False
    m2 = store.add_moment(a, 11.5, "laut", marks=["Schuss", "Auto"], merge_window=2.0)
    assert m2["id"] == m1["id"] and m2["merged"] is True
    assert m2["marks"] == ["Explosion", "schuss", "Auto"] and m2["note"] == "laut"
    m3 = store.add_moment(a, 40.0, marks=["schuss"], merge_window=2.0)
    assert m3["id"] != m1["id"]  # repeatable across moments
    store.add_moment(b, 3.0, marks=["Auto"])

    vocab = {v["name"].lower(): (v["count"], v["items"]) for v in store.mark_vocabulary()}
    assert vocab == {"schuss": (2, 1), "auto": (2, 2), "explosion": (1, 1)}
    assert [i["id"] for i in store.list_items(mark="SCHUSS")] == [a]
    assert sorted(i["id"] for i in store.list_items(mark="auto")) == [a, b]
    assert [i["id"] for i in store.list_items(q="explo")] == [a]  # q hits marks
    assert [i["id"] for i in store.list_items(q="laut")] == [a]  # q hits note
    assert [i["id"] for i in store.list_items(q="film explo")] == [a]

    up = store.update_moment(m1["id"], marks=["Neu"], note="")
    assert up["marks"] == ["Neu"] and up["note"] == ""
    assert store.update_moment(m1["id"], t=12.0)["marks"] == ["Neu"]  # marks untouched


def test_store_tags_derived_manual_ratings_filter(store, tmp_path):
    rid = store.add_root(tmp_path)["id"]
    a = store.insert_item(rid, "Filme/Action/a.mp4", size=1, mtime=2, fingerprint="a")
    b = store.insert_item(rid, "Filme/b.mkv", size=1, mtime=1, fingerprint="b")
    store.add_moment(a, 5.0, marks=["Explosion", "Schuss"])
    store.add_moment(a, 50.0, marks=["schuss"])

    def keys(tags):
        return [(t["kind"], t["name"], t["effective"], t["count"]) for t in tags]

    assert keys(store.tags_for(a)) == [
        ("mark", "Explosion", 60, 1),
        ("mark", "Schuss", 60, 2),
        ("folder", "Action", 60, 1),
        ("folder", "Filme", 60, 1),
        ("type", "Video", 60, 1),
    ]
    tags = store.add_manual_tag(b, " Lieblinge ")
    assert tags[0] == {
        "kind": "manual",
        "name": "Lieblinge",
        "source": "manual",
        "rating": None,
        "effective": 60,
        "stars": 3,
        "scene_rating": None,
        "count": 1,
    }
    assert len(store.add_manual_tag(b, "LIEBLINGE")) == len(tags)  # dedupe
    assert store.add_manual_tag(b, "  ") is None
    assert store.add_manual_tag(9999, "x") is None

    assert [i["id"] for i in store.list_items(tags=["folder:Filme"])] == [a, b]
    assert [i["id"] for i in store.list_items(tags=["schuss", "type:video"])] == [a]
    assert [i["id"] for i in store.list_items(mark="SCHUSS")] == [a]  # legacy alias
    assert [i["id"] for i in store.list_items(tags=["manual:lieblinge"])] == [b]
    assert [i["id"] for i in store.list_items(q="liebl")] == [b]  # q hits manual tags
    assert store.list_items(tags=["nope"]) == []

    up = store.rate_tag(a, "folder", "action", 80)
    action = next(t for t in up if t["name"] == "Action")
    assert action["rating"] == 80 and action["effective"] == 80 and action["stars"] == 4
    store.rate_tag(a, "folder", "Filme", 0)  # wrong tag: veto, inactive
    assert [i["id"] for i in store.list_items(tags=["folder:Filme"])] == [b]
    vocab = {(v["kind"], v["name"]): v["count"] for v in store.tag_vocabulary()}
    assert vocab[("folder", "Filme")] == 1 and vocab[("type", "Video")] == 2 and vocab[("mark", "Schuss")] == 1
    store.rate_tag(a, "folder", "Filme", None)  # back to unrated
    assert [i["id"] for i in store.list_items(tags=["folder:Filme"])] == [a, b]
    assert store.rate_tag(a, "folder", "Nope", 80) is None  # tag not on item
    assert store.rate_tag(a, "bogus", "Action", 80) is None
    assert store.rate_tag(a, "folder", "Action", 101) is None

    store.rate_tag(b, "manual", "Lieblinge", 100)
    after = store.remove_manual_tag(b, "lieblinge")
    assert all(t["kind"] != "manual" for t in after)
    store.add_manual_tag(b, "Lieblinge")
    assert store.tags_for(b)[0]["rating"] is None  # old rating gone with tag
    assert store.tags_for(9999) is None


def test_store_mark_ratings_survive_edits_and_sort(store, tmp_path):
    rid = store.add_root(tmp_path)["id"]
    a = store.insert_item(rid, "Urlaub/a.mp4", size=1, mtime=3, fingerprint="a")
    b = store.insert_item(rid, "Urlaub/b.mp4", size=1, mtime=2, fingerprint="b")
    c = store.insert_item(rid, "Urlaub/c.mp4", size=1, mtime=1, fingerprint="c")
    ma = store.add_moment(a, 5.0, marks=["Ski", "Sturz"])
    mb = store.add_moment(b, 5.0, marks=["Ski"])
    store.add_moment(c, 5.0, marks=["Ski"])

    got = store.rate_mark(ma["id"], "ski", 100)
    assert got["mark_ratings"] == {"Ski": 100} and got["marks"] == ["Ski", "Sturz"]
    assert store.rate_mark(ma["id"], "nope", 80) is None
    assert store.rate_mark(ma["id"], "Ski", 120) is None
    assert store.rate_mark(99999, "Ski", 80) is None
    # marks edit + merge keep ratings of surviving names
    store.update_moment(ma["id"], marks=["Sturz", "Ski", "Neu"])
    assert store.get_moment(ma["id"])["mark_ratings"] == {"Ski": 100}
    store.add_moment(a, 5.5, marks=["Extra"], merge_window=2.0)
    assert store.get_moment(ma["id"])["mark_ratings"] == {"Ski": 100}
    ski = next(t for t in store.tags_for(a) if t["name"] == "Ski")
    assert ski["scene_rating"] == 100 and ski["effective"] == 100 and ski["rating"] is None

    store.rate_mark(mb["id"], "Ski", 0)  # only occurrence 0 -> tag gone on b
    assert not any(t["name"] == "Ski" for t in store.tags_for(b))
    store.rate_tag(c, "mark", "Ski", 80)
    ids = [i["id"] for i in store.list_items(tags=["mark:Ski"], sort="tag_rating")]
    assert ids == [a, c]
    store.rate_tag(a, "mark", "Ski", 0)  # veto beats scene 100
    assert [i["id"] for i in store.list_items(tags=["mark:Ski"], sort="tag_rating")] == [c]
    store.rate_mark(mb["id"], "Ski", None)
    assert [i["id"] for i in store.list_items(tags=["mark:Ski"], sort="tag_rating")] == [c, b]


def test_store_migration_v8_votes_to_ratings(tmp_path):
    import sqlite3

    from hometools.streaming.organizer.store import MIGRATIONS

    db = tmp_path / "old.db"
    conn = sqlite3.connect(db)
    conn.executescript(";".join(MIGRATIONS[:7]) + "; PRAGMA user_version=7;")
    conn.execute("INSERT INTO roots (path, added_at) VALUES ('/x', 0)")
    conn.execute("INSERT INTO items (root_id, rel_path, added_at) VALUES (1, 'Ski/a.mp4', 0)")
    conn.execute("INSERT INTO moments (item_id, t, created_at, is_thumb) VALUES (1, 4.0, 0, 1)")
    conn.execute("INSERT INTO moment_marks (moment_id, name) VALUES (1, 'Boom')")
    conn.execute("INSERT INTO tag_votes (item_id, kind, name, voter, value, created_at) VALUES (1, 'mark', 'Boom', 'local', 1, 0)")
    conn.execute("INSERT INTO tag_votes (item_id, kind, name, voter, value, created_at) VALUES (1, 'folder', 'Ski', 'local', -1, 0)")
    conn.commit()
    conn.close()
    s = OrganizerStore(db)
    try:
        assert s.schema_version == len(MIGRATIONS)
        tags = {(t["kind"], t["name"]): t for t in s.tags_for(1)}
        assert tags[("mark", "Boom")]["rating"] == 80 and tags[("mark", "Boom")]["effective"] == 80
        assert tags[("folder", "Ski")]["effective"] == 0
        assert tags[("type", "Video")]["rating"] is None
        assert s.get_item(1)["moments"][0]["mark_ratings"] == {}
    finally:
        s.close()


def test_store_thumb_flag_exclusive_and_cleanup(store, tmp_path):
    rid = store.add_root(tmp_path)["id"]
    a = store.insert_item(rid, "v.mp4", size=1, mtime=1, fingerprint="a")
    assert store.get_item(a)["thumb_at"] is None
    store.add_moment(a, 20.0, marks=["Szene"])
    assert store.get_item(a)["thumb_at"] == 20.0  # auto
    t1 = store.set_thumb(a, 21.0)  # merges into existing moment
    assert t1["merged"] is True and t1["is_thumb"] is True and t1["t"] == 20.0
    t2 = store.set_thumb(a, 50.0)  # new empty thumb moment
    assert t2["merged"] is False
    assert [m["is_thumb"] for m in store.moments_for(a)] == [False, True]
    store.set_thumb(a, 80.0)  # empty previous thumb moment dropped
    assert [m["t"] for m in store.moments_for(a)] == [20.0, 80.0]
    assert store.thumb_moment_t(a) == 80.0
    m90 = store.add_moment(a, 90.0, marks=["Ende"])
    assert m90["is_thumb"] is False
    store.delete_moment(store.moments_for(a)[1]["id"])  # thumb deleted -> earliest takes over
    assert [(m["t"], m["is_thumb"]) for m in store.moments_for(a)] == [(20.0, True), (90.0, False)]
    store.delete_moment(store.moments_for(a)[0]["id"])
    assert store.get_item(a)["thumb_at"] == 90.0
    store.delete_moment(m90["id"])
    assert store.get_item(a)["thumb_at"] is None


def test_store_moment_span_and_intro(store, tmp_path):
    rid = store.add_root(tmp_path)["id"]
    a = store.insert_item(rid, "v.mp4", size=1, mtime=1, fingerprint="a")
    store.update_item(a, duration=100.0)
    m = store.add_moment(a, 10.0)
    assert m["length"] == 0.0 and m["is_intro"] is False  # new = point
    assert store.update_moment(m["id"], length=15.0)["length"] == 15.0
    # left pin: start later, end fixed (client sends both)
    moved = store.update_moment(m["id"], t=12.0, length=13.0)
    assert (moved["t"], moved["length"]) == (12.0, 13.0)
    # clamp to duration
    clamped = store.update_moment(m["id"], t=95.0, length=30.0)
    assert (clamped["t"], clamped["length"]) == (95.0, 5.0)
    assert store.update_moment(m["id"], t=200.0)["t"] == 100.0
    # merge with length extends span
    p = store.add_moment(a, 40.0, merge_window=0)
    merged = store.add_moment(a, 41.0, length=9.0, merge_window=2.0)
    assert merged["id"] == p["id"] and merged["length"] == 10.0  # covers 41+9 from 40

    intro = store.add_moment(a, 0.0, length=30.0, is_intro=True)
    assert intro["is_intro"] is True and intro["length"] == 30.0
    store.update_moment(p["id"], is_intro=True)  # exclusive; old intro kept (has span)
    flags = {x["id"]: x["is_intro"] for x in store.moments_for(a)}
    assert flags[p["id"]] is True and flags[intro["id"]] is False
    assert store.update_moment(p["id"], is_intro=False)["is_intro"] is False

    # empty moment with span or intro flag survives losing thumb
    q = store.add_moment(a, 70.0, is_intro=True, merge_window=0)
    store.set_thumb(a, 70.0)
    store.set_thumb(a, 80.0)
    assert store.get_moment(q["id"]) is not None


def test_store_migration_v7_moment_columns(tmp_path):
    import sqlite3

    from hometools.streaming.organizer.store import MIGRATIONS

    db = tmp_path / "old.db"
    conn = sqlite3.connect(db)
    conn.executescript(";".join(MIGRATIONS[:6]) + "; PRAGMA user_version=6;")
    conn.execute("INSERT INTO roots (path, added_at) VALUES ('/x', 0)")
    conn.execute("INSERT INTO items (root_id, rel_path, added_at, sprite_rev, sprite_fail) VALUES (1, 'a.mp4', 0, 5, 3)")
    conn.execute("INSERT INTO moments (item_id, t, created_at, is_thumb) VALUES (1, 4.0, 0, 1)")
    conn.commit()
    conn.close()
    s = OrganizerStore(db)
    try:
        assert s.schema_version == len(MIGRATIONS)
        item = s.get_item(1)
        assert item["sprite_rev"] == 0 and item["sprite_fail"] == 0
        assert item["moments"][0]["length"] == 0.0 and item["moments"][0]["is_intro"] is False
        assert s.pending_generation("sprite") == [1]
    finally:
        s.close()


def test_store_migration_v4_thumb_at(tmp_path):
    import sqlite3

    from hometools.streaming.organizer import store as store_mod

    db = tmp_path / "old.db"
    conn = sqlite3.connect(db)
    for idx, script in enumerate(store_mod.MIGRATIONS[:3]):
        conn.executescript("BEGIN;" + script + f"; PRAGMA user_version={idx + 1}; COMMIT;")
    conn.execute("INSERT INTO roots (id, path, added_at) VALUES (1, 'x', 0)")
    for iid, thumb_at in ((1, 10.0), (2, 30.0), (3, None)):
        conn.execute(
            "INSERT INTO items (id, root_id, rel_path, added_at, thumb_at, thumb_rev) VALUES (?, 1, ?, 0, ?, 5)",
            (iid, f"{iid}.mp4", thumb_at),
        )
    conn.execute("INSERT INTO moments (item_id, t, label, is_best, created_at) VALUES (1, 11.0, 'x', 1, 0)")
    conn.execute("INSERT INTO moments (item_id, t, label, is_best, created_at) VALUES (2, 90.0, '', 1, 0)")
    conn.commit()
    conn.close()

    s = OrganizerStore(db)
    try:
        assert s.schema_version == len(store_mod.MIGRATIONS)
        one = s.moments_for(1)
        assert len(one) == 1 and one[0]["is_thumb"]  # attached within 2 s
        two = s.moments_for(2)
        assert [(m["t"], m["is_thumb"]) for m in two] == [(30.0, True), (90.0, False)]
        assert s.get_item(2)["thumb_rev"] == 0  # frame changed: thumb > best
        assert s.get_item(1)["thumb_rev"] == 0
        assert s.get_item(3)["thumb_rev"] == 5 and s.moments_for(3) == []
    finally:
        s.close()


def test_store_migration_v5_best_to_thumb(tmp_path):
    import sqlite3

    from hometools.streaming.organizer import store as store_mod

    db = tmp_path / "v4.db"
    conn = sqlite3.connect(db)
    for idx, script in enumerate(store_mod.MIGRATIONS[:4]):
        conn.executescript("BEGIN;" + script + f"; PRAGMA user_version={idx + 1}; COMMIT;")
    conn.execute("INSERT INTO roots (id, path, added_at) VALUES (1, 'x', 0)")
    for iid in (1, 2, 3, 4):
        conn.execute("INSERT INTO items (id, root_id, rel_path, added_at, thumb_rev) VALUES (?, 1, ?, 0, 5)", (iid, f"{iid}.mp4"))
    rows = [
        (1, 40.0, 1, 0),  # best only -> thumb
        (1, 10.0, 0, 0),
        (2, 50.0, 0, 0),  # nothing -> earliest
        (2, 20.0, 0, 0),
        (3, 15.0, 1, 0),  # thumb wins over best
        (3, 60.0, 0, 1),
    ]
    conn.executemany("INSERT INTO moments (item_id, t, label, is_best, is_thumb, created_at) VALUES (?, ?, 'n', ?, ?, 0)", rows)
    conn.commit()
    conn.close()

    s = OrganizerStore(db)
    try:
        assert s.thumb_moment_t(1) == 40.0 and s.get_item(1)["thumb_rev"] == 5
        assert s.thumb_moment_t(2) == 20.0 and s.get_item(2)["thumb_rev"] == 0  # frame changed
        assert s.thumb_moment_t(3) == 60.0 and s.get_item(3)["thumb_rev"] == 5
        assert s.get_item(4)["thumb_rev"] == 5 and s.moments_for(4) == []
        assert all(sum(m["is_thumb"] for m in s.moments_for(i)) == 1 for i in (1, 2, 3))
    finally:
        s.close()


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


def test_queue_process_uses_thumb_moment(store, tmp_path, monkeypatch):
    from hometools.streaming.organizer import jobs

    lib = tmp_path / "lib"
    _write(lib / "v.mp4")
    rid = store.add_root(lib)["id"]
    iid = store.insert_item(rid, "v.mp4", size=1, mtime=1, fingerprint="f")
    store.add_moment(iid, 42.0)  # first moment = thumbnail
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

    store.set_thumb(iid, 7.0)
    assert q.process(iid, "thumb", force=True) is True
    assert seen["seek"] == 7.0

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


def test_queue_process_sprite(store, tmp_path, monkeypatch):
    from hometools.streaming.organizer import jobs

    lib = tmp_path / "lib"
    _write(lib / "v.mp4")
    rid = store.add_root(lib)["id"]
    iid = store.insert_item(rid, "v.mp4", size=1, mtime=1, fingerprint="f")
    store.update_item(iid, duration=60.0)
    seen = {}

    def fake_sprite(src, cache_dir, rel, *, media_type, seek_based, duration):
        seen.update(media_type=media_type, seek_based=seek_based, duration=duration)
        _write(jobs.get_sprite_path(cache_dir, rel, media_type=media_type), b"jpg")
        meta = jobs.get_sprite_meta_path(cache_dir, rel, media_type=media_type)
        meta.write_text(json.dumps({"cols": 4, "rows": 1, "frame_w": 160, "frame_h": 90, "count": 4, "interval": 15}))
        return True

    monkeypatch.setattr(jobs, "generate_sprite_sheet", fake_sprite)
    q = GenerationQueue(store, tmp_path / "media")
    assert q.process(iid, "sprite") is True
    assert seen == {"media_type": str(rid), "seek_based": True, "duration": 60.0}
    item = store.get_item(iid)
    assert item["sprite_rev"] > 0 and store.counts()["sprites"] == 1
    assert jobs.read_sprite_meta(tmp_path / "media", item)["cols"] == 4
    q.prioritize_sprite(iid)
    assert q.pending == 1

    monkeypatch.setattr(jobs, "generate_sprite_sheet", lambda *a, **k: False)
    assert q.process(iid, "sprite", force=True) is False
    assert store.get_item(iid)["sprite_fail"] == 1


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
    # nav sidebar (generic component) icons
    assert all(cfg["icons"][k].startswith("<svg") for k in ("chevron", "dots", "sidebar", "play"))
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
    r = client.post(f"/api/organizer/items/{iid}/moments", json={"t": 12.5, "marks": ["Explosion"]}).json()
    mid = r["moment"]["id"]
    assert regen == [iid] and r["merged"] is False and r["moment"]["marks"] == ["Explosion"]
    assert client.patch(f"/api/organizer/moments/{mid}", json={"note": "top"}).json()["moment"]["note"] == "top"
    assert regen == [iid]  # frame unchanged
    r = client.post(f"/api/organizer/items/{iid}/moments", json={"t": 13.0, "marks": ["Schuss"]}).json()
    assert r["merged"] is True and r["moment"]["marks"] == ["Explosion", "Schuss"] and len(r["moments"]) == 1
    r = client.post(f"/api/organizer/items/{iid}/moments", json={"t": 13.0, "merge": False}).json()
    assert r["merged"] is False and len(r["moments"]) == 2
    assert [m["is_thumb"] for m in r["moments"]] == [True, False]
    vocab = client.get("/api/organizer/marks").json()["items"]
    assert {v["name"] for v in vocab} == {"Explosion", "Schuss"}
    assert [i["id"] for i in client.get("/api/organizer/items", params={"mark": "schuss"}).json()["items"]] == [iid]
    client.delete(f"/api/organizer/moments/{r['moment']['id']}")
    assert client.delete(f"/api/organizer/moments/{mid}").json()["moments"] == []
    assert regen == [iid, iid]
    assert client.delete(f"/api/organizer/moments/{mid}").status_code == 404
    assert client.patch(f"/api/organizer/moments/{mid}", json={"note": "x"}).status_code == 404

    r = client.put(f"/api/organizer/items/{iid}/thumbnail", json={"t": 3}).json()
    assert r["ok"] is True and r["moments"][0]["is_thumb"] is True
    assert regen == [iid, iid, iid]
    assert client.get(f"/api/organizer/items/{iid}").json()["item"]["thumb_at"] == 3
    assert client.put(f"/api/organizer/items/{iid}/thumbnail", json={"t": None}).status_code == 422
    assert client.get("/api/organizer/items/99999").status_code == 404


def test_server_moment_span_intro_and_sprites(client, monkeypatch):
    from hometools.streaming.organizer import jobs

    iid = client.get("/api/organizer/items").json()["items"][0]["id"]
    r = client.post(f"/api/organizer/items/{iid}/moments", json={"t": 2, "length": 20, "is_intro": True, "merge": False}).json()
    assert r["moment"]["length"] == 20 and r["moment"]["is_intro"] is True
    mid = r["moment"]["id"]
    r = client.patch(f"/api/organizer/moments/{mid}", json={"t": 5, "length": 17}).json()
    assert (r["moment"]["t"], r["moment"]["length"]) == (5, 17)
    assert client.patch(f"/api/organizer/moments/{mid}", json={"length": -1}).status_code == 422
    assert client.patch(f"/api/organizer/moments/{mid}", json={"is_intro": False}).json()["moment"]["is_intro"] is False

    app_state = client.app_state
    item = app_state.store.get_item(iid)
    media = app_state.queue.media_dir
    _write(jobs.sprite_path(media, item), b"jpg")
    meta = jobs.get_sprite_meta_path(media, item["rel_path"], media_type=str(item["root_id"]))
    meta.write_text(json.dumps({"cols": 2, "rows": 1, "frame_w": 160, "frame_h": 90, "count": 2, "interval": 5}))
    app_state.store.update_item(iid, sprite_rev=123)
    got = client.get(f"/api/organizer/items/{iid}/sprites").json()
    assert got["url"] == f"/organizer/sprite/{iid}?v=123" and got["cols"] == 2
    assert client.get(f"/organizer/sprite/{iid}").status_code == 200
    assert client.get(f"/api/organizer/items/{iid}").json()["item"]["sprite_rev"] == 123


def test_server_tags(client):
    iid = client.get("/api/organizer/items").json()["items"][0]["id"]
    item = client.get(f"/api/organizer/items/{iid}").json()["item"]
    assert {"kind": "type", "name": "Video"}.items() <= item["tags"][-1].items()
    r = client.post(f"/api/organizer/items/{iid}/moments", json={"t": 1, "marks": ["Boom"]}).json()
    assert any(t["kind"] == "mark" and t["name"] == "Boom" for t in r["tags"])
    r = client.post(f"/api/organizer/items/{iid}/tags", json={"name": "Lieblinge"}).json()
    assert r["tags"][0]["name"] == "Lieblinge" and r["tags"][0]["source"] == "manual"
    assert client.post(f"/api/organizer/items/{iid}/tags", json={"name": "   "}).status_code == 400
    assert client.post("/api/organizer/items/99999/tags", json={"name": "x"}).status_code == 404
    r = client.put(f"/api/organizer/items/{iid}/tags/rating", json={"kind": "mark", "name": "boom", "rating": 4}).json()
    assert [(t["rating"], t["stars"]) for t in r["tags"] if t["name"] == "Boom"] == [(80, 4)]
    r = client.put(f"/api/organizer/items/{iid}/tags/rating", json={"kind": "mark", "name": "boom", "rating": 7, "scale": 10}).json()
    assert [t["rating"] for t in r["tags"] if t["name"] == "Boom"] == [70]
    assert client.put(f"/api/organizer/items/{iid}/tags/rating", json={"kind": "mark", "name": "x", "rating": 1}).status_code == 404
    assert client.put(f"/api/organizer/items/{iid}/tags/rating", json={"kind": "mark", "name": "Boom", "rating": 6}).status_code == 422
    r = client.put(f"/api/organizer/items/{iid}/tags/rating", json={"kind": "mark", "name": "Boom", "rating": None}).json()
    assert [t["rating"] for t in r["tags"] if t["name"] == "Boom"] == [None]
    mid = next(m["id"] for m in client.get(f"/api/organizer/items/{iid}").json()["item"]["moments"] if "Boom" in m["marks"])
    r = client.put(f"/api/organizer/moments/{mid}/marks/rating", json={"name": "boom", "rating": 5}).json()
    assert r["moment"]["mark_ratings"] == {"Boom": 100}
    assert [t["effective"] for t in r["tags"] if t["name"] == "Boom"] == [100]
    assert client.put(f"/api/organizer/moments/{mid}/marks/rating", json={"name": "nope", "rating": 5}).status_code == 404
    assert client.put("/api/organizer/moments/99999/marks/rating", json={"name": "Boom", "rating": 5}).status_code == 404
    assert client.get("/api/organizer/items", params={"sort": "tag_rating", "tag": "Boom"}).status_code == 200
    ids = [i["id"] for i in client.get("/api/organizer/items", params=[("tag", "manual:lieblinge"), ("tag", "Boom")]).json()["items"]]
    assert ids == [iid]
    vocab = {(v["kind"], v["name"]): v["count"] for v in client.get("/api/organizer/tags").json()["items"]}
    assert vocab[("manual", "Lieblinge")] == 1 and vocab[("mark", "Boom")] == 1
    r = client.delete(f"/api/organizer/items/{iid}/tags", params={"name": "lieblinge"}).json()
    assert all(t["kind"] != "manual" for t in r["tags"])


def test_server_media_404_until_generated(client):
    iid = client.get("/api/organizer/items").json()["items"][0]["id"]
    assert client.get(f"/organizer/thumb/{iid}").status_code == 404
    assert client.get(f"/api/organizer/items/{iid}/preview").status_code == 404
    assert client.get(f"/organizer/preview/{iid}").status_code == 404
    assert client.get(f"/api/organizer/items/{iid}/sprites").status_code == 404
    assert client.get(f"/organizer/sprite/{iid}").status_code == 404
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
