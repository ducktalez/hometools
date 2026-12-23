"""Text-tag round trips on real (generated) audio files, one-pass reading, added_at."""

import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from hometools.audio.metadata import parse_year, read_text_tags, read_track_info, set_bpm, set_rating_stars, write_track_tags
from hometools.streaming.audio.catalog import build_audio_index
from hometools.streaming.audio.server import _audio_index_cache, create_app
from hometools.streaming.core.added_at import AddedAtTracker, move_added_at

FORMATS = ["mp3", "m4a", "flac", "ogg", "opus", "wma"]
TAGS = {"title": "Lied", "artist": "Künstler", "album": "Platte", "genre": "Jazz", "year": "1999"}

needs_ffmpeg = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed")


def make_audio(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    codec = {".ogg": ["-c:a", "libvorbis"], ".opus": ["-c:a", "libopus"]}.get(path.suffix, [])
    result = subprocess.run(
        ["ffmpeg", "-y", "-f", "lavfi", "-i", "sine=duration=1:sample_rate=48000", *codec, str(path)],
        capture_output=True,
    )
    if result.returncode:
        pytest.skip(f"ffmpeg cannot encode {path.suffix}")
    return path


@pytest.fixture
def library(tmp_path):
    lib = tmp_path / "lib"
    lib.mkdir()
    yield lib
    _audio_index_cache.invalidate()


def make_client(tmp_path, lib):
    return TestClient(create_app(lib, cache_dir=tmp_path / "cache", audit_dir=tmp_path / "audit"))


@needs_ffmpeg
@pytest.mark.parametrize("ext", FORMATS)
def test_text_tags_round_trip(tmp_path, ext):
    f = make_audio(tmp_path / f"x.{ext}")
    assert write_track_tags(f, **TAGS)
    assert read_text_tags(f) == TAGS

    info = read_track_info(f)
    assert (info.title, info.artist, info.album, info.genre, info.year) == ("Lied", "Künstler", "Platte", "Jazz", 1999)
    assert info.duration > 0.5
    assert info.sample_rate == 48000

    assert write_track_tags(f, album="")
    assert read_text_tags(f) == {**TAGS, "album": ""}


@needs_ffmpeg
@pytest.mark.parametrize("ext", ["mp3", "m4a", "flac", "ogg"])
def test_track_info_reads_rating_and_bpm(tmp_path, ext):
    f = make_audio(tmp_path / f"x.{ext}")
    assert set_rating_stars(f, 4)
    assert set_bpm(f, 128)
    info = read_track_info(f)
    assert info.rating == 4.0
    assert info.bpm == 128.0


def test_track_info_falls_back_to_filename(tmp_path):
    f = tmp_path / "Artist - Song.mp3"
    f.write_bytes(b"\x00" * 64)
    info = read_track_info(f)
    assert (info.artist, info.title) == ("Artist", "Song")


@pytest.mark.parametrize("text, year", [("2021", 2021), ("2021-05-03", 2021), ("", 0), ("n/a", 0)])
def test_parse_year(text, year):
    assert parse_year(text) == year


@needs_ffmpeg
def test_edit_undo_restores_previous_album(tmp_path, library):
    f = make_audio(library / "a.mp3")
    write_track_tags(f, title="T", album="Alt")
    client = make_client(tmp_path, library)

    data = client.post("/api/audio/metadata/edit", json={"path": "a.mp3", "title": "T", "album": "Neu", "genre": "Rock"}).json()
    assert data["ok"] is True
    assert data["item"]["album"] == "Neu"
    assert len(data["entry_ids"]) == 2  # unchanged title is not logged

    for entry_id in data["entry_ids"]:
        assert client.post("/api/audio/audit/undo", json={"entry_id": entry_id}).status_code == 200
    assert read_text_tags(f)["album"] == "Alt"
    assert read_text_tags(f)["genre"] == ""


@needs_ffmpeg
def test_edit_patches_cached_catalog(tmp_path, library):
    make_audio(library / "a.mp3")
    client = make_client(tmp_path, library)
    _audio_index_cache.get(library, cache_dir=tmp_path / "cache")
    client.post("/api/audio/metadata/edit", json={"path": "a.mp3", "genre": "Rock", "year": "2001"})
    item = _audio_index_cache.get_cached(library, cache_dir=tmp_path / "cache")[0]
    assert (item.genre, item.year) == ("Rock", 2001)


@needs_ffmpeg
def test_same_year_keeps_full_date(tmp_path, library):
    f = make_audio(library / "a.mp3")
    write_track_tags(f, year="2001-05-03")
    data = make_client(tmp_path, library).post("/api/audio/metadata/edit", json={"path": "a.mp3", "year": "2001"}).json()
    assert data["ok"] is True
    assert read_text_tags(f)["year"] == "2001-05-03"


@pytest.mark.parametrize("payload", [{"title": " "}, {"year": "99"}])
def test_edit_rejects_invalid_values(tmp_path, library, payload):
    (library / "a.mp3").write_bytes(b"\x00")
    resp = make_client(tmp_path, library).post("/api/audio/metadata/edit", json={"path": "a.mp3", **payload})
    assert resp.status_code == 400


def test_added_at_survives_edit_and_move(tmp_path):
    f = tmp_path / "a.mp3"
    f.write_bytes(b"1")
    first = AddedAtTracker(tmp_path, "audio")
    stamp = first.stamp("a.mp3", f)
    first.save()
    assert stamp > 0

    f.unlink()
    f.write_bytes(b"22")
    assert AddedAtTracker(tmp_path, "audio").stamp("a.mp3", f) == stamp

    move_added_at(tmp_path, "audio", "a.mp3", "b/a.mp3")
    assert AddedAtTracker(tmp_path, "audio").stamp("b/a.mp3", f) == stamp


def test_added_at_keeps_move_made_during_build(tmp_path):
    f = tmp_path / "a.mp3"
    f.write_bytes(b"1")
    seed = AddedAtTracker(tmp_path, "audio")
    stamp = seed.stamp("a.mp3", f)
    seed.save()

    build = AddedAtTracker(tmp_path, "audio")
    move_added_at(tmp_path, "audio", "a.mp3", "b.mp3")
    build.stamp("b.mp3", f)
    build.save()
    assert AddedAtTracker(tmp_path, "audio").stamp("b.mp3", f) == stamp


def test_audio_index_fills_added_at(tmp_path, library):
    (library / "a.mp3").write_bytes(b"\x00")
    (item,) = build_audio_index(library, cache_dir=tmp_path / "cache")
    assert item.added_at > 0
