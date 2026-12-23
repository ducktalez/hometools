"""MP4 rating reader loads only the ``moov`` box."""

from hometools.audio.metadata import _read_moov_box


def _box(name: bytes, payload: bytes) -> bytes:
    return (8 + len(payload)).to_bytes(4, "big") + name + payload


def test_read_moov_box_skips_media_data(tmp_path):
    moov = _box(b"moov", b"x" * 4)
    path = tmp_path / "a.m4a"
    path.write_bytes(_box(b"ftyp", b"M4A ") + _box(b"mdat", b"0" * 64) + moov)
    assert _read_moov_box(path) == moov

    path.write_bytes(_box(b"ftyp", b"M4A "))
    assert _read_moov_box(path) == b""
