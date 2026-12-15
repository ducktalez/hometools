"""Tests for HTML rendering and path safety in the audio streaming server."""

import os
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from hometools.streaming.audio.server import create_app, render_audio_index_html, resolve_audio_path
from hometools.streaming.core.issue_registry import record_issue
from hometools.streaming.core.models import MediaItem
from hometools.streaming.core.thumbnailer import get_thumbnail_path


def test_render_audio_index_html_contains_filter_controls(tmp_path):
    tracks = [
        MediaItem(
            relative_path="Artist/Song.mp3",
            title="Song",
            artist="Artist",
            stream_url="/audio/stream?path=Artist%2FSong.mp3",
            media_type="audio",
        )
    ]

    html = render_audio_index_html(tracks)

    assert 'id="search-input"' in html
    assert 'id="sort-field"' in html
    assert "<audio" in html


def test_resolve_audio_path_rejects_directory_escape(tmp_path):
    safe_file = tmp_path / "ok.mp3"
    safe_file.write_text("audio")

    with pytest.raises(ValueError, match="escapes"):
        resolve_audio_path(tmp_path, "..%2Foutside.mp3")


def test_resolve_audio_path_rejects_non_audio_file(tmp_path):
    text_file = tmp_path / "note.txt"
    text_file.write_text("not audio")

    with pytest.raises(ValueError, match="Unsupported"):
        resolve_audio_path(tmp_path, "note.txt")


def test_audio_metadata_endpoint_falls_back_when_metadata_reader_breaks(tmp_path):
    audio = tmp_path / "Artist - Song.mp3"
    audio.write_bytes(b"")

    client = TestClient(create_app(tmp_path))

    with patch(
        "hometools.audio.metadata.audiofile_assume_artist_title",
        side_effect=UnicodeDecodeError("cp1252", b"\x81", 0, 1, "boom"),
    ):
        response = client.get("/api/audio/metadata", params={"path": "Artist - Song.mp3"})

    assert response.status_code == 200
    assert response.json() == {"title": "Song", "artist": "Artist", "rating": 0.0}


def test_audio_metadata_endpoint_returns_embedded_values_and_rating(tmp_path):
    audio = tmp_path / "Artist - Song.mp3"
    audio.write_bytes(b"")

    client = TestClient(create_app(tmp_path))

    with (
        patch("hometools.audio.metadata.audiofile_assume_artist_title", return_value=("Meta Artist", "Meta Title")),
        patch("hometools.audio.metadata.get_rating_stars", return_value=5.0),
    ):
        response = client.get("/api/audio/metadata", params={"path": "Artist - Song.mp3"})

    assert response.status_code == 200
    assert response.json() == {"title": "Meta Title", "artist": "Meta Artist", "rating": 5.0}


def test_audio_metadata_endpoint_returns_404_for_missing_file(tmp_path):
    client = TestClient(create_app(tmp_path))

    response = client.get("/api/audio/metadata", params={"path": "Missing - Song.mp3"})

    assert response.status_code == 404
    assert "Media file not found" in response.json()["detail"]


def test_audio_metadata_endpoint_returns_404_for_path_traversal(tmp_path):
    client = TestClient(create_app(tmp_path))

    response = client.get("/api/audio/metadata", params={"path": "../outside.mp3"})

    assert response.status_code == 404
    assert "escapes" in response.json()["detail"]


def test_audio_stream_returns_404_for_missing_file(tmp_path):
    client = TestClient(create_app(tmp_path))

    response = client.get("/audio/stream", params={"path": "Missing - Song.mp3"})

    assert response.status_code == 404
    assert "Media file not found" in response.json()["detail"]


def test_audio_stream_returns_400_for_non_audio_file(tmp_path):
    text_file = tmp_path / "note.txt"
    text_file.write_text("not audio")

    client = TestClient(create_app(tmp_path))

    response = client.get("/audio/stream", params={"path": "note.txt"})

    assert response.status_code == 400
    assert "Unsupported suffix" in response.json()["detail"]


def test_audio_home_renders_error_page_when_library_unavailable(tmp_path):
    client = TestClient(create_app(tmp_path))

    with patch("hometools.streaming.audio.server.check_library_accessible", return_value=(False, "NAS offline")):
        response = client.get("/")

    assert response.status_code == 200
    assert "NAS offline" in response.text
    assert "Server läuft weiter" in response.text


def test_audio_home_renders_shell_without_building_index(tmp_path):
    client = TestClient(create_app(tmp_path))

    with patch("hometools.streaming.audio.server.build_audio_index", side_effect=AssertionError("must not run during shell render")):
        response = client.get("/")

    assert response.status_code == 200
    assert 'id="initial-data"' in response.text
    assert "/static/player." in response.text  # shell links bundle; "Loading library" lives in webui/src/catalogFetch.ts


def test_audio_tracks_returns_refreshing_state_with_quick_scan_while_index_builds(tmp_path):
    # Create a test audio file so quick scan finds it
    sub = tmp_path / "TestArtist"
    sub.mkdir()
    (sub / "song.mp3").write_bytes(b"")

    client = TestClient(create_app(tmp_path))

    with (
        patch("hometools.streaming.audio.server._audio_index_cache.ensure_background_refresh", return_value=True),
        patch("hometools.streaming.audio.server._audio_index_cache.get_cached", return_value=[]),
        patch("hometools.streaming.audio.server._audio_index_cache.is_building", return_value=True),
        patch("hometools.streaming.audio.server.check_library_accessible", return_value=(True, "ok")),
    ):
        response = client.get("/api/audio/tracks")

    assert response.status_code == 200
    data = response.json()
    assert data["refreshing"] is True
    assert len(data["items"]) >= 1
    assert "loading" not in data


def test_audio_status_endpoint_returns_cache_diagnostics(tmp_path):
    client = TestClient(create_app(tmp_path))

    with (
        patch("hometools.streaming.audio.server._audio_index_cache.status", return_value={"building": True, "cached_count": 0}),
        patch(
            "hometools.streaming.core.issue_registry.summarize_issue_and_todos",
            return_value={
                "issues": {
                    "count": 1,
                    "warnings": 1,
                    "errors": 0,
                    "criticals": 0,
                    "items": [],
                    "top_issue": None,
                    "min_severity": "WARNING",
                },
                "todos": {
                    "count": 1,
                    "source_issue_count": 1,
                    "active_count": 1,
                    "acknowledged_count": 0,
                    "snoozed_count": 0,
                    "cooldown_count": 0,
                    "items": [{"todo_key": "todo::1", "state": "active", "message": "test"}],
                    "top_todo": None,
                    "min_severity": "WARNING",
                },
            },
        ),
    ):
        response = client.get("/api/audio/status")

    assert response.status_code == 200
    data = response.json()
    assert "detail" in data
    assert "cache" in data
    assert "issues" in data
    assert "todos" in data
    assert data["cache"]["building"] is True


def test_audio_todo_state_endpoint_acknowledges_and_returns_updated_todos(monkeypatch, tmp_path):
    monkeypatch.setenv("HOMETOOLS_CACHE_DIR", str(tmp_path))
    record_issue(tmp_path, source="hometools.streaming.core.thumbnailer", severity="ERROR", message="thumbnail failed")
    client = TestClient(create_app(tmp_path))

    todo_key = client.get("/api/audio/status").json()["todos"]["items"][0]["todo_key"]
    response = client.post(
        "/api/audio/todos/state",
        json={"todo_key": todo_key, "action": "acknowledge", "reason": "known"},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["ok"] is True
    assert data["result"]["state"] == "acknowledged"
    assert data["todos"]["acknowledged_count"] == 1


def test_audio_home_safe_mode_omits_service_worker_registration(tmp_path):
    client = TestClient(create_app(tmp_path, safe_mode=True))

    response = client.get("/")

    assert response.status_code == 200
    assert "serviceWorker.register('/sw.js')" not in response.text
    assert 'id="downloaded-pill"' in response.text
    assert "Safe Mode" in response.text


def test_audio_tracks_safe_mode_reports_flag(tmp_path):
    audio = tmp_path / "Artist - Song.mp3"
    audio.write_bytes(b"")
    client = TestClient(create_app(tmp_path, safe_mode=True))

    response = client.get("/api/audio/tracks")

    assert response.status_code == 200
    assert response.json()["safe_mode"] is True


def test_thumb_returns_404_when_thumbnail_is_missing(tmp_path):
    client = TestClient(create_app(tmp_path))

    response = client.get("/thumb", params={"path": "Artist/Song.mp3"})

    assert response.status_code == 404
    assert response.json() == {"detail": "Thumbnail not found"}


def test_thumb_serves_cached_thumbnail_from_shadow_cache(tmp_path):
    cache_dir = tmp_path / "cache"
    thumb_path = get_thumbnail_path(cache_dir, "audio", "Artist/Song.mp3")
    thumb_path.parent.mkdir(parents=True, exist_ok=True)
    thumb_path.write_bytes(b"fake-jpeg")

    with patch.dict(os.environ, {"HOMETOOLS_CACHE_DIR": str(cache_dir)}):
        client = TestClient(create_app(tmp_path))
        response = client.get("/thumb", params={"path": "Artist/Song.mp3"})

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("image/jpeg")
    assert response.content == b"fake-jpeg"


# ---------------------------------------------------------------------------
# Waveform endpoint
# ---------------------------------------------------------------------------


def test_waveform_returns_404_when_not_cached_and_file_missing(tmp_path):
    client = TestClient(create_app(tmp_path))

    response = client.get("/api/audio/waveform", params={"path": "nonexistent/Song.mp3"})

    assert response.status_code == 404


def test_waveform_serves_cached_json_from_shadow_cache(tmp_path):
    import json as _json

    from hometools.streaming.core.waveform import get_waveform_path

    cache_dir = tmp_path / "cache"
    wf_path = get_waveform_path(cache_dir, "audio", "Artist/Song.mp3")
    wf_path.parent.mkdir(parents=True, exist_ok=True)
    peaks_l = [float(i) / 255 for i in range(256)]
    peaks_r = [float(255 - i) / 255 for i in range(256)]
    wf_path.write_text(
        _json.dumps({"peaks_l": peaks_l, "peaks_r": peaks_r, "segments": 256}),
        encoding="utf-8",
    )

    with patch.dict(os.environ, {"HOMETOOLS_CACHE_DIR": str(cache_dir)}):
        client = TestClient(create_app(tmp_path))
        response = client.get("/api/audio/waveform", params={"path": "Artist/Song.mp3"})

    assert response.status_code == 200
    data = response.json()
    assert "peaks_l" in data
    assert "peaks_r" in data
    assert len(data["peaks_l"]) == 256
    assert len(data["peaks_r"]) == 256
    assert data["segments"] == 256


def test_waveform_empty_path_returns_400(tmp_path):
    client = TestClient(create_app(tmp_path))

    response = client.get("/api/audio/waveform", params={"path": ""})

    assert response.status_code == 400


def test_audio_progress_save_and_load(tmp_path):
    """POST progress and GET it back."""
    client = TestClient(create_app(tmp_path))

    resp = client.post(
        "/api/audio/progress",
        json={"relative_path": "Artist/Song.mp3", "position_seconds": 42.5, "duration": 180.0},
    )
    assert resp.status_code == 200
    assert resp.json()["ok"] is True

    resp = client.get("/api/audio/progress", params={"path": "Artist/Song.mp3"})
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["items"]) == 1
    assert data["items"][0]["position_seconds"] == 42.5


def test_audio_progress_empty_path_rejected(tmp_path):
    """POST with empty relative_path returns 400."""
    client = TestClient(create_app(tmp_path))

    resp = client.post(
        "/api/audio/progress",
        json={"relative_path": "", "position_seconds": 10.0},
    )
    assert resp.status_code == 400


def test_audio_progress_not_found(tmp_path):
    """GET progress for unknown track returns empty items."""
    client = TestClient(create_app(tmp_path))

    resp = client.get("/api/audio/progress", params={"path": "unknown.mp3"})
    assert resp.status_code == 200
    assert resp.json()["items"] == []


# ---------------------------------------------------------------------------
# metadata edit endpoint
# ---------------------------------------------------------------------------


def test_metadata_edit_missing_path_returns_400(tmp_path):
    """POST /api/audio/metadata/edit without path → 400."""
    client = TestClient(create_app(tmp_path))
    resp = client.post("/api/audio/metadata/edit", json={"title": "T"})
    assert resp.status_code == 400


def test_metadata_edit_nonexistent_file_returns_404(tmp_path):
    """POST /api/audio/metadata/edit for a missing file → 404."""
    client = TestClient(create_app(tmp_path))
    resp = client.post("/api/audio/metadata/edit", json={"path": "ghost.mp3", "title": "T"})
    assert resp.status_code == 404


def test_metadata_edit_writes_tags(tmp_path):
    """POST /api/audio/metadata/edit calls write_track_tags and returns ok=True."""
    audio = tmp_path / "Artist - Song.mp3"
    audio.write_bytes(b"ID3" + b"\x00" * 32)

    from unittest.mock import patch

    with (
        patch("hometools.audio.metadata.write_track_tags", return_value=True) as mock_write,
        patch("hometools.audio.metadata.audiofile_assume_artist_title", return_value=("Artist", "Song")),
    ):
        client = TestClient(create_app(tmp_path))
        resp = client.post(
            "/api/audio/metadata/edit",
            json={"path": "Artist - Song.mp3", "title": "New Title", "artist": "New Artist"},
        )

    assert resp.status_code == 200
    data = resp.json()
    assert data["ok"] is True
    mock_write.assert_called_once()


# ---------------------------------------------------------------------------
# rename-file endpoint
# ---------------------------------------------------------------------------


def test_rename_file_renames_in_place_and_logs_audit(tmp_path):
    (tmp_path / "A").mkdir()
    (tmp_path / "A" / "old.mp3").write_bytes(b"ID3")
    client = TestClient(create_app(tmp_path, cache_dir=tmp_path / "cache", audit_dir=tmp_path / "audit"))
    resp = client.post("/api/audio/rename-file", json={"path": "A/old.mp3", "new_name": "new name.mp3"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["ok"] is True
    assert data["new_path"] == "A/new name.mp3"
    assert data["entry_id"]
    assert (tmp_path / "A" / "new name.mp3").exists()
    assert not (tmp_path / "A" / "old.mp3").exists()

    undo = client.post("/api/audio/audit/undo", json={"entry_id": data["entry_id"]})
    assert undo.status_code == 200
    assert (tmp_path / "A" / "old.mp3").exists()


@pytest.mark.parametrize("new_name", ["x.flac", "../x.mp3", "a/b.mp3", "bad?.mp3", ".mp3", "x.mp3."])
def test_rename_file_rejects_invalid_names(tmp_path, new_name):
    (tmp_path / "old.mp3").write_bytes(b"ID3")
    client = TestClient(create_app(tmp_path, cache_dir=tmp_path / "cache", audit_dir=tmp_path / "audit"))
    resp = client.post("/api/audio/rename-file", json={"path": "old.mp3", "new_name": new_name})
    assert resp.status_code == 400
    assert (tmp_path / "old.mp3").exists()


def test_rename_file_conflict_returns_409(tmp_path):
    (tmp_path / "old.mp3").write_bytes(b"ID3")
    (tmp_path / "other.mp3").write_bytes(b"ID3")
    client = TestClient(create_app(tmp_path, cache_dir=tmp_path / "cache", audit_dir=tmp_path / "audit"))
    resp = client.post("/api/audio/rename-file", json={"path": "old.mp3", "new_name": "other.mp3"})
    assert resp.status_code == 409


def test_rename_file_missing_source_returns_404(tmp_path):
    client = TestClient(create_app(tmp_path, cache_dir=tmp_path / "cache", audit_dir=tmp_path / "audit"))
    resp = client.post("/api/audio/rename-file", json={"path": "ghost.mp3", "new_name": "x.mp3"})
    assert resp.status_code == 404


def test_metadata_edit_render_includes_edit_button(tmp_path):
    """The rendered audio page must contain the edit modal markup."""
    from hometools.streaming.audio.server import render_audio_index_html

    html = render_audio_index_html([])
    assert "edit-modal-backdrop" in html
    assert "edit-modal-title-input" in html
    assert "enableMetadataEdit" in html


def test_audio_recent_always_returns_empty(tmp_path):
    """Audio recent endpoint always returns empty — no 'recently played' section for audio.
    Audiobooks resume via loadAndSeekProgress on every playItem call instead.
    """
    from fastapi.testclient import TestClient

    client = TestClient(create_app(tmp_path))
    resp = client.get("/api/audio/recent")
    assert resp.status_code == 200
    assert resp.json()["items"] == []


# ---------------------------------------------------------------------------
# Lazy per-item rating refresh endpoint
# ---------------------------------------------------------------------------


def test_refresh_ratings_endpoint_returns_updated_ratings(tmp_path):
    """POST /api/audio/refresh-ratings re-reads ratings from files."""
    audio = tmp_path / "Artist - Song.mp3"
    audio.write_bytes(b"ID3" + b"\x00" * 32)

    from unittest.mock import patch

    with (
        patch("hometools.audio.metadata.get_rating_stars", return_value=3.0),
    ):
        client = TestClient(create_app(tmp_path))
        resp = client.post(
            "/api/audio/refresh-ratings",
            json={"paths": ["Artist - Song.mp3"]},
        )

    assert resp.status_code == 200
    data = resp.json()
    assert data["ok"] is True
    assert data["ratings"]["Artist - Song.mp3"] == 3.0


def test_refresh_ratings_requires_paths(tmp_path):
    """POST /api/audio/refresh-ratings rejects empty paths."""
    client = TestClient(create_app(tmp_path))
    resp = client.post("/api/audio/refresh-ratings", json={"paths": []})
    assert resp.status_code == 400


def test_refresh_ratings_skips_unresolvable(tmp_path):
    """Unresolvable paths are silently skipped, not errors."""
    client = TestClient(create_app(tmp_path))
    resp = client.post(
        "/api/audio/refresh-ratings",
        json={"paths": ["nonexistent/file.mp3"]},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ok"] is True
    assert data["ratings"] == {}
    assert data["changed"] == 0


def test_refresh_ratings_patches_index_cache(tmp_path):
    """The endpoint must patch the in-memory index cache with new ratings."""
    audio = tmp_path / "Song.mp3"
    audio.write_bytes(b"ID3" + b"\x00" * 32)

    from unittest.mock import patch

    with (
        patch("hometools.audio.metadata.get_rating_stars", return_value=5.0),
    ):
        client = TestClient(create_app(tmp_path))
        resp = client.post(
            "/api/audio/refresh-ratings",
            json={"paths": ["Song.mp3"]},
        )

    assert resp.status_code == 200
    assert resp.json()["ratings"]["Song.mp3"] == 5.0


# ---------------------------------------------------------------------------
# Debug filter mode
# ---------------------------------------------------------------------------


def test_debug_filter_js_variable_injected(tmp_path, monkeypatch):
    """When HOMETOOLS_DEBUG_FILTER=true, the rendered page's #ht-config
    blob has debugFilter: true (Vite/TS migration Phase 3 — DEBUG_FILTER is
    now read at runtime via CFG.debugFilter, not a Python-interpolated
    literal)."""
    import json
    import re

    monkeypatch.setenv("HOMETOOLS_DEBUG_FILTER", "true")
    html = render_audio_index_html([])
    m = re.search(r'<script id="ht-config" type="application/json">(.*?)</script>', html, re.S)
    assert m
    assert json.loads(m.group(1))["debugFilter"] is True


def test_debug_filter_default_is_false(tmp_path, monkeypatch):
    """By default, CFG.debugFilter should be false."""
    import json
    import re

    monkeypatch.delenv("HOMETOOLS_DEBUG_FILTER", raising=False)
    html = render_audio_index_html([])
    m = re.search(r'<script id="ht-config" type="application/json">(.*?)</script>', html, re.S)
    assert m
    assert json.loads(m.group(1))["debugFilter"] is False


def test_debug_filter_css_present(tmp_path, monkeypatch):
    """Debug-filtered CSS class must be present — HTML markup class from
    webui/src/trackRows.ts, styling in
    webui/src/styles/tableView.css."""
    from pathlib import Path

    monkeypatch.setenv("HOMETOOLS_DEBUG_FILTER", "true")
    html = render_audio_index_html([])
    assert '"debugFilter": true' in html or '"debugFilter":true' in html
    src = Path(__file__).resolve().parent.parent / "src" / "hometools" / "streaming" / "core" / "webui" / "src"
    assert "debug-filtered" in (src / "trackRows.ts").read_text(encoding="utf-8")
    assert "debug-filtered" in (src / "trackRenderWindow.ts").read_text(encoding="utf-8")
    css = (src / "styles" / "tableView.css").read_text(encoding="utf-8")
    assert ".debug-reason" in css


# ---------------------------------------------------------------------------
# Refresh log
# ---------------------------------------------------------------------------


def test_refresh_ratings_returns_last_refresh_timestamp(tmp_path):
    """POST /api/audio/refresh-ratings includes last_refresh in response."""
    audio = tmp_path / "Song.mp3"
    audio.write_bytes(b"ID3" + b"\x00" * 32)

    with (
        patch("hometools.audio.metadata.get_rating_stars", return_value=3.0),
    ):
        client = TestClient(create_app(tmp_path))
        resp = client.post(
            "/api/audio/refresh-ratings",
            json={"paths": ["Song.mp3"]},
        )

    assert resp.status_code == 200
    data = resp.json()
    assert "last_refresh" in data
    assert data["last_refresh"]  # non-empty timestamp
    assert "folder" in data


def test_refresh_log_endpoint_returns_persisted_data(tmp_path):
    """GET /api/audio/refresh-log returns data written by refresh-ratings."""
    audio = tmp_path / "Funsongs" / "Song.mp3"
    audio.parent.mkdir()
    audio.write_bytes(b"ID3" + b"\x00" * 32)

    with (
        patch("hometools.audio.metadata.get_rating_stars", return_value=5.0),
    ):
        client = TestClient(create_app(tmp_path))
        # First refresh to create the log entry
        client.post(
            "/api/audio/refresh-ratings",
            json={"paths": ["Funsongs/Song.mp3"]},
        )
        # Now read the log
        resp = client.get("/api/audio/refresh-log")

    assert resp.status_code == 200
    data = resp.json()
    assert "Funsongs" in data
    assert "last_refresh" in data["Funsongs"]
    assert data["Funsongs"]["total"] == 1


def test_refresh_log_endpoint_returns_empty_when_no_log(tmp_path):
    """GET /api/audio/refresh-log returns {} when no log exists."""
    cache_dir = tmp_path / "clean-cache"
    cache_dir.mkdir()
    client = TestClient(create_app(tmp_path, cache_dir=cache_dir))
    resp = client.get("/api/audio/refresh-log")
    assert resp.status_code == 200
    assert resp.json() == {}


def test_refresh_info_element_not_in_html(tmp_path):
    """The refresh-info span has been removed from the header to save space."""
    html = render_audio_index_html([])
    assert 'id="refresh-info"' not in html
