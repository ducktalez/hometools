"""Audio metadata reading and writing helpers."""

import logging
import re
import struct
from dataclasses import dataclass
from pathlib import Path

from mutagen import File
from mutagen.asf import ASFTags
from mutagen.easyid3 import EasyID3
from mutagen.flac import FLAC
from mutagen.id3 import ID3, POPM
from mutagen.mp3 import MP3
from mutagen.mp4 import MP4
from mutagen.oggopus import OggOpus

from hometools.audio.sanitize import split_stem
from hometools.utils import run_text_subprocess

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Tag I/O
# ---------------------------------------------------------------------------


def get_audio_metadata(file_path: Path) -> dict | None:
    """Read basic metadata (title, artist, album, genre) via EasyID3."""
    try:
        audio = EasyID3(file_path)
        return {
            "title": audio.get("title", ["Unknown"])[0],
            "artist": audio.get("artist", ["Unknown"])[0],
            "album": audio.get("album", ["Unknown"])[0],
            "genre": audio.get("genre", ["Unknown"])[0],
        }
    except Exception as e:
        logger.error(f"Error reading metadata from {file_path}: {e}")
        return None


def read_all_tags(p: Path) -> dict:
    """Read every tag from an audio file as a plain dict."""
    audio = File(p)
    if audio is None or not hasattr(audio, "tags") or audio.tags is None:
        return {}
    return dict(audio.tags)


def write_all_tags(p: Path, tags: dict) -> bool:
    """Write a dict of tags back to an audio file."""
    audio = File(p)
    if audio is None:
        logger.error(f"Could not open {p.name}")
        return False
    if audio.tags is None:
        audio.add_tags()
    for key, value in tags.items():
        audio.tags[key] = value
    audio.save()
    logger.info(f"Tags restored for {p.name}")
    return True


# Text tags editable from the UI, per container format.
TEXT_TAG_FIELDS = ("title", "artist", "album", "genre", "year")
_ID3_KEYS = {"title": "TIT2", "artist": "TPE1", "album": "TALB", "genre": "TCON", "year": "TDRC"}
_MP4_KEYS = {"title": "\xa9nam", "artist": "\xa9ART", "album": "\xa9alb", "genre": "\xa9gen", "year": "\xa9day"}
_VORBIS_KEYS = {"title": "title", "artist": "artist", "album": "album", "genre": "genre", "year": "date"}
_ASF_KEYS = {"title": "Title", "artist": "Author", "album": "WM/AlbumTitle", "genre": "WM/Genre", "year": "WM/Year"}


def _set_text_tags(tags, keys: dict[str, str], values: dict[str, str], wrap) -> None:
    """Set each field in *values*; an empty string removes the tag."""
    for field, value in values.items():
        key = keys[field]
        if value:
            tags[key] = wrap(key, value)
        elif key in tags:
            del tags[key]


def _id3_text_frame(key: str, value: str):
    from mutagen import id3

    return getattr(id3, key)(encoding=3, text=value)


def _plain_text_value(_key: str, value: str) -> list[str]:
    return [value]


def write_track_tags(
    p: Path,
    *,
    title: str | None = None,
    artist: str | None = None,
    album: str | None = None,
    genre: str | None = None,
    year: str | None = None,
) -> bool:
    """Write text tags to an audio file.

    Supports MP3/WAV (ID3), M4A/MP4 (iTunes atoms), FLAC/OGG/Opus (Vorbis), WMA (ASF).
    ``None`` leaves a field unchanged, ``""`` removes the tag.
    Never raises — returns False on failure.
    """
    given = {"title": title, "artist": artist, "album": album, "genre": genre, "year": year}
    values = {field: value for field, value in given.items() if value is not None}
    if not values:
        return True  # nothing to do

    ext = p.suffix.lower()
    try:
        if ext == ".mp3":
            from mutagen.id3 import ID3NoHeaderError

            try:
                tags = ID3(p)
            except ID3NoHeaderError:
                tags = ID3()
            _set_text_tags(tags, _ID3_KEYS, values, _id3_text_frame)
            tags.save(p)

        elif ext in (".m4a", ".mp4", ".aac"):
            audio = MP4(p)
            if audio.tags is None:
                audio.add_tags()
            _set_text_tags(audio.tags, _MP4_KEYS, values, _plain_text_value)
            audio.save()

        else:
            audio = File(p)
            if audio is None:
                logger.error("write_track_tags: could not open %s", p.name)
                return False
            if audio.tags is None:
                audio.add_tags()
            if isinstance(audio.tags, ID3):
                _set_text_tags(audio.tags, _ID3_KEYS, values, _id3_text_frame)
            elif isinstance(audio.tags, ASFTags):
                _set_text_tags(audio.tags, _ASF_KEYS, values, _plain_text_value)
            else:
                _set_text_tags(audio.tags, _VORBIS_KEYS, values, _plain_text_value)
                # Some taggers use YEAR instead of DATE; keep them from disagreeing.
                if "year" in values and "year" in audio.tags:
                    del audio.tags["year"]
            audio.save()

        logger.info("write_track_tags: updated %s (%r)", p.name, values)
        return True

    except Exception as exc:
        logger.error("write_track_tags: failed for %s: %s", p.name, exc)
        return False


# ---------------------------------------------------------------------------
# POPM (rating) helpers
# ---------------------------------------------------------------------------

# Windows Media Player / foobar2000 / MusicBee / Mp3tag standard mapping.
# Using this instead of a linear scale ensures interoperability with all
# major tagging tools and Windows Explorer.
_POPM_TO_STARS: list[tuple[int, float]] = [
    # (upper_bound_exclusive, stars)
    (1, 0.0),  # 0         = unrated
    (32, 1.0),  # 1  – 31   = 1★
    (96, 2.0),  # 32 – 95   = 2★
    (160, 3.0),  # 96 – 159  = 3★
    (224, 4.0),  # 160 – 223 = 4★
]
# 224–255 = 5★ (handled as fallback)

_STARS_TO_POPM: dict[int, int] = {0: 0, 1: 1, 2: 64, 3: 128, 4: 196, 5: 255}


def popm_raw_to_stars(raw: int) -> float:
    """Convert a raw POPM value (0–255) to a 0–5 star rating.

    Uses the Windows Media Player standard step mapping so ratings are
    compatible with foobar2000, MusicBee, Mp3tag, and Windows Explorer.
    """
    for upper, stars in _POPM_TO_STARS:
        if raw < upper:
            return stars
    return 5.0


def stars_to_popm_raw(stars: float) -> int:
    """Convert a 0–5 star rating to a raw POPM value (0–255).

    Uses the Windows Media Player standard canonical values:
    0→0, 1→1, 2→64, 3→128, 4→196, 5→255.
    """
    rounded = max(0, min(5, round(stars)))
    return _STARS_TO_POPM.get(rounded, 0)


def get_popm_rating(p: Path) -> int:
    """Return the raw POPM rating (0–255) of an audio file.

    Only MP3 files carry ID3 POPM frames.  M4A/FLAC/other formats
    return 0 silently because they have no equivalent tag.
    """
    if p.suffix.lower() != ".mp3":
        return 0
    try:
        audio = MP3(p, ID3=ID3)
        popm_tags = audio.tags.getall("POPM")
        if not popm_tags:
            return 0
        return popm_tags[0].rating
    except Exception as e:
        logger.error(f"Error reading POPM from {p.name}: {e}")
        return 0


def set_popm_rating(p: Path, rating: int, email: str = "default", playcount: int = 0) -> bool:
    """Set the POPM rating (0–255) of an MP3 file."""
    if not 0 <= rating <= 255:
        raise ValueError("Rating must be between 0 and 255.")
    try:
        audio = MP3(p, ID3=ID3)
        if audio.tags is None:
            audio.add_tags()
        popm = POPM(email=email, rating=rating, count=playcount)
        audio.tags.setall("POPM", [popm])
        audio.save()
        logger.info(f"{p.name}: rating set to {rating}")
        return True
    except Exception as e:
        logger.error(f"Error writing POPM to {p.name}: {e}")
        return False


# ---------------------------------------------------------------------------
# M4A / FLAC / OGG rating atoms
# ---------------------------------------------------------------------------

_M4A_RATING_ATOM = "----:com.apple.iTunes:RATING"

# Canonical write values for the 0-100 percentage scale used by
# Mp3tag, MediaMonkey, foobar2000 and other MP4-aware taggers.
_STARS_TO_M4A: dict[int, int] = {0: 0, 1: 20, 2: 40, 3: 60, 4: 80, 5: 100}


def _m4a_rating_to_stars(raw_value: int) -> float:
    """Convert an M4A freeform rating value to 0–5 stars.

    Values ≤ 5 are treated as a direct star count (some tools store 1–5).
    Values > 5 are treated as a 0–100 percentage scale (20 per star).
    """
    if raw_value <= 0:
        return 0.0
    if raw_value <= 5:
        return float(raw_value)
    return min(5.0, round(raw_value / 20))


def _read_m4a_rating(p: Path) -> float:
    """Read star rating from an M4A/MP4 file (0.0–5.0).

    Reading priority:

    1. **Windows Xtra box** — ``WM/SharedUserRating`` (what Windows Explorer
       shows).  This is the user-visible "ground truth" on Windows.
    2. **iTunes freeform atom** — ``----:com.apple.iTunes:RATING`` (0–100
       scale), used by Mp3tag / MediaMonkey / macOS.

    Handles both UTF-8 text values (e.g. ``b"80"``) written by tagging tools
    and raw binary values (e.g. ``\\x50``) from other sources.
    """
    # 1) Prefer Windows Xtra box (ground truth for Windows Explorer)
    xtra = _read_xtra_rating(p)
    if xtra is not None:
        return xtra

    # 2) Fallback: iTunes freeform atom
    try:
        audio = MP4(p)
        return _m4a_atom_rating(audio.tags)
    except Exception as exc:
        logger.debug("_read_m4a_rating %s: %s", p.name, exc)
    return 0.0


def _m4a_atom_rating(tags) -> float:
    """Star rating from the iTunes freeform atom of already loaded MP4 *tags*."""
    val = tags.get(_M4A_RATING_ATOM) if tags else None
    if not val:
        return 0.0
    raw_bytes = bytes(val[0])
    try:
        raw = int(raw_bytes.decode("utf-8", errors="ignore").strip())
    except ValueError:
        raw = int.from_bytes(raw_bytes, byteorder="big")
    return _m4a_rating_to_stars(raw)


def _write_m4a_rating(p: Path, stars: float) -> bool:
    """Write star rating to an M4A/MP4 file.

    Updates **both** the iTunes freeform atom (``----:com.apple.iTunes:RATING``,
    0–100 scale) and the Microsoft Xtra box (``WM/SharedUserRating``,
    0/1/25/50/75/99 scale) so the rating is visible in iTunes-compatible
    players **and** in Windows Explorer.
    """
    from mutagen.mp4 import MP4FreeForm

    rounded = max(0, min(5, round(stars)))
    value = _STARS_TO_M4A.get(rounded, 0)
    ok = False
    try:
        audio = MP4(p)
        if audio.tags is None:
            audio.add_tags()
        audio.tags[_M4A_RATING_ATOM] = [
            MP4FreeForm(str(value).encode("utf-8"), dataformat=1)  # 1 = UTF-8
        ]
        audio.save()
        logger.info("%s: M4A iTunes rating set to %d (stars=%s)", p.name, value, stars)
        ok = True
    except Exception as exc:
        logger.error("Error writing M4A iTunes rating to %s: %s", p.name, exc)

    # Always attempt to sync the Windows Xtra box regardless of iTunes atom result
    xtra_ok = _write_xtra_rating(p, stars)
    return ok or xtra_ok


# ---------------------------------------------------------------------------
# Windows Xtra box (WM/SharedUserRating) — MP4/M4A
# ---------------------------------------------------------------------------
#
# Windows Explorer stores user ratings in a Microsoft-proprietary ``Xtra``
# box inside ``moov/udta/``.  The attribute ``WM/SharedUserRating`` uses the
# Windows Media standard scale:  0 (unrated), 1 (1★), 25 (2★), 50 (3★),
# 75 (4★), 99 (5★).  The value is stored as a **little-endian int64**
# (type 0x0013) inside the Xtra attribute structure.
#
# Because mutagen does not know about the Xtra box, we parse and write it
# as raw binary.  Mutagen preserves unknown boxes when saving, so the two
# operations (mutagen save → Xtra patch) are safe to chain.
# ---------------------------------------------------------------------------

_WM_RATING_ATTR = "WM/SharedUserRating"
_XTRA_TYPE_INT64 = 0x0013

_STARS_TO_WM: dict[int, int] = {0: 0, 1: 1, 2: 25, 3: 50, 4: 75, 5: 99}

# Boundary-based reverse mapping: midpoints between canonical WM values.
_WM_TO_STARS: list[tuple[int, float]] = [
    (1, 0.0),  # 0         = unrated
    (13, 1.0),  # 1 – 12   = 1★
    (38, 2.0),  # 13 – 37  = 2★
    (63, 3.0),  # 38 – 62  = 3★
    (87, 4.0),  # 63 – 86  = 4★
]
# 87–99 = 5★ (handled as fallback)


def _wm_rating_to_stars(raw: int) -> float:
    """Convert a ``WM/SharedUserRating`` value to 0–5 stars."""
    for upper, stars in _WM_TO_STARS:
        if raw < upper:
            return stars
    return 5.0


def _find_mp4_box(data: bytes | bytearray, name: bytes, start: int, end: int) -> int | None:
    """Find an MP4 box by *name* within *data[start:end]*.

    Returns the offset of the box header (4-byte size field) or ``None``.
    """
    pos = start
    while pos + 8 <= end:
        size = struct.unpack(">I", data[pos : pos + 4])[0]
        if size < 8:
            break
        if data[pos + 4 : pos + 8] == name:
            return pos
        pos += size
    return None


def _read_moov_box(p: Path) -> bytes:
    """Return the raw ``moov`` box without loading the media data (``b""`` if absent)."""
    with p.open("rb") as fh:
        while True:
            header = fh.read(8)
            if len(header) < 8:
                return b""
            size, name = struct.unpack(">I4s", header)
            header_len = 8
            if size == 1:  # 64-bit size follows
                large = fh.read(8)
                if len(large) < 8:
                    return b""
                size = struct.unpack(">Q", large)[0]
                header_len = 16
            if size < header_len:
                return b""
            if name == b"moov":
                return header + fh.read(size - header_len) if header_len == 8 else b""
            fh.seek(size - header_len, 1)


def _read_xtra_rating(p: Path) -> float | None:
    """Read ``WM/SharedUserRating`` from the Xtra box in an MP4/M4A file.

    Returns the star rating (0.0–5.0) or ``None`` when the attribute is
    not present.
    """
    try:
        data = _read_moov_box(p)
        if not data:
            return None

        udta = _find_mp4_box(data, b"udta", 8, len(data))
        if udta is None:
            return None
        udta_size = struct.unpack(">I", data[udta : udta + 4])[0]

        xtra = _find_mp4_box(data, b"Xtra", udta + 8, udta + udta_size)
        if xtra is None:
            return None
        xtra_size = struct.unpack(">I", data[xtra : xtra + 4])[0]
        xtra_end = xtra + xtra_size

        # Walk Xtra attributes
        pos = xtra + 8  # skip box header
        while pos + 8 < xtra_end:
            entry_size = struct.unpack(">I", data[pos : pos + 4])[0]
            if entry_size < 12 or pos + entry_size > xtra_end:
                break
            name_len = struct.unpack(">I", data[pos + 4 : pos + 8])[0]
            attr_name = data[pos + 8 : pos + 8 + name_len].decode("ascii", errors="replace")

            if attr_name == _WM_RATING_ATTR:
                vpos = pos + 8 + name_len
                val_count = struct.unpack(">I", data[vpos : vpos + 4])[0]
                vpos += 4
                if val_count >= 1:
                    val_size = struct.unpack(">I", data[vpos : vpos + 4])[0]
                    val_type = struct.unpack(">H", data[vpos + 4 : vpos + 6])[0]
                    if val_type == _XTRA_TYPE_INT64 and val_size >= 10:
                        raw = struct.unpack("<q", data[vpos + 6 : vpos + 14])[0]
                        return _wm_rating_to_stars(raw)
            pos += entry_size
    except Exception as exc:
        logger.debug("_read_xtra_rating %s: %s", p.name, exc)
    return None


def _build_xtra_rating_attr(stars: float) -> bytes:
    """Build a complete ``WM/SharedUserRating`` attribute entry for the Xtra box."""
    rounded = max(0, min(5, round(stars)))
    wm_value = _STARS_TO_WM.get(rounded, 0)

    name = _WM_RATING_ATTR.encode("ascii")
    name_len = len(name)

    # Value entry: 4(size) + 2(type) + 8(int64 LE) = 14 bytes
    val_entry = struct.pack(">I", 14) + struct.pack(">H", _XTRA_TYPE_INT64) + struct.pack("<q", wm_value)

    # Attribute: 4(entry_size) + 4(name_len) + name + 4(val_count=1) + val_entry
    total = 4 + 4 + name_len + 4 + len(val_entry)
    return struct.pack(">I", total) + struct.pack(">I", name_len) + name + struct.pack(">I", 1) + val_entry


def _write_xtra_rating(p: Path, stars: float) -> bool:
    """Write ``WM/SharedUserRating`` to the Xtra box in an MP4/M4A file.

    Handles three cases:

    1. Xtra box exists with ``WM/SharedUserRating`` → in-place value update
       (no size change — the value is always an 8-byte int64).
    2. Xtra box exists without ``WM/SharedUserRating`` → append attribute,
       then update parent box sizes (Xtra, udta, moov).
    3. No Xtra box → create one inside ``moov/udta`` and update parent sizes.
    """
    rounded = max(0, min(5, round(stars)))
    wm_value = _STARS_TO_WM.get(rounded, 0)

    try:
        data = bytearray(p.read_bytes())

        moov = _find_mp4_box(data, b"moov", 0, len(data))
        if moov is None:
            logger.debug("_write_xtra_rating: no moov box in %s", p.name)
            return False
        moov_size = struct.unpack(">I", data[moov : moov + 4])[0]

        udta = _find_mp4_box(data, b"udta", moov + 8, moov + moov_size)
        if udta is None:
            logger.debug("_write_xtra_rating: no udta box in %s", p.name)
            return False
        udta_size = struct.unpack(">I", data[udta : udta + 4])[0]

        xtra = _find_mp4_box(data, b"Xtra", udta + 8, udta + udta_size)

        if xtra is not None:
            xtra_size = struct.unpack(">I", data[xtra : xtra + 4])[0]
            xtra_end = xtra + xtra_size

            # Walk Xtra attributes to find WM/SharedUserRating
            pos = xtra + 8
            while pos + 8 < xtra_end:
                entry_size = struct.unpack(">I", data[pos : pos + 4])[0]
                if entry_size < 12 or pos + entry_size > xtra_end:
                    break
                name_len = struct.unpack(">I", data[pos + 4 : pos + 8])[0]
                attr_name = data[pos + 8 : pos + 8 + name_len].decode("ascii", errors="replace")

                if attr_name == _WM_RATING_ATTR:
                    # Case 1: in-place update (value offset is fixed)
                    vpos = pos + 8 + name_len + 4  # past val_count
                    val_offset = vpos + 4 + 2  # past val_size + val_type
                    struct.pack_into("<q", data, val_offset, wm_value)
                    p.write_bytes(data)
                    logger.info("%s: Xtra WM/SharedUserRating updated to %d (stars=%s)", p.name, wm_value, stars)
                    return True

                pos += entry_size

            # Case 2: Xtra exists but no WM/SharedUserRating → append
            new_attr = _build_xtra_rating_attr(stars)
            delta = len(new_attr)
            data[xtra_end:xtra_end] = new_attr
            struct.pack_into(">I", data, xtra, xtra_size + delta)
            struct.pack_into(">I", data, udta, udta_size + delta)
            struct.pack_into(">I", data, moov, moov_size + delta)
            p.write_bytes(data)
            logger.info("%s: Xtra WM/SharedUserRating added (%d, stars=%s)", p.name, wm_value, stars)
            return True
        else:
            # Case 3: no Xtra box → create one inside udta
            new_attr = _build_xtra_rating_attr(stars)
            xtra_box = struct.pack(">I", 8 + len(new_attr)) + b"Xtra" + new_attr
            delta = len(xtra_box)
            insert_pos = udta + udta_size
            data[insert_pos:insert_pos] = xtra_box
            struct.pack_into(">I", data, udta, udta_size + delta)
            struct.pack_into(">I", data, moov, moov_size + delta)
            p.write_bytes(data)
            logger.info("%s: Xtra box created with WM/SharedUserRating=%d (stars=%s)", p.name, wm_value, stars)
            return True

    except Exception as exc:
        logger.error("_write_xtra_rating %s: %s", p.name, exc)
    return False


def _read_vorbis_rating(p: Path) -> float:
    """Read star rating from a FLAC/OGG file via Vorbis comments (0.0–5.0)."""
    try:
        audio = File(p)
        if audio is None or not audio.tags:
            return 0.0
        return _vorbis_tags_rating(audio.tags)
    except Exception as exc:
        logger.debug("_read_vorbis_rating %s: %s", p.name, exc)
    return 0.0


def _vorbis_tags_rating(tags) -> float:
    """Star rating from already loaded Vorbis comment *tags*."""
    try:
        # 1. FMPS_RATING — 0.0–1.0 float (Free Music Player Specifications)
        for key in ("FMPS_RATING", "fmps_rating"):
            val = tags.get(key)
            if val:
                fval = float(val[0] if isinstance(val, list) else val)
                return min(5.0, round(fval * 5))

        # 2. RATING — direct integer 1–5 (foobar2000, others)
        for key in ("RATING", "rating"):
            val = tags.get(key)
            if val:
                ival = float(val[0] if isinstance(val, list) else val)
                if ival <= 5:
                    return float(max(0, round(ival)))
                # 0–100 percentage scale
                return min(5.0, round(ival / 20))
    except (TypeError, ValueError) as exc:
        logger.debug("_vorbis_tags_rating: %s", exc)
    return 0.0


def _write_vorbis_rating(p: Path, stars: float) -> bool:
    """Write star rating to a FLAC/OGG file as Vorbis comments."""
    rounded = max(0, min(5, round(stars)))
    fmps_value = str(rounded / 5)  # 0.0–1.0
    try:
        audio = File(p)
        if audio is None:
            logger.error("_write_vorbis_rating: could not open %s", p.name)
            return False
        if audio.tags is None:
            audio.add_tags()
        audio.tags["FMPS_RATING"] = [fmps_value]
        audio.tags["RATING"] = [str(rounded)]
        audio.save()
        logger.info("%s: Vorbis rating set to %s (FMPS=%s)", p.name, rounded, fmps_value)
        return True
    except Exception as exc:
        logger.error("Error writing Vorbis rating to %s: %s", p.name, exc)
        return False


# ---------------------------------------------------------------------------
# Format-aware rating access (unified)
# ---------------------------------------------------------------------------


def get_rating_stars(p: Path) -> float:
    """Read star rating (0.0–5.0) from any supported audio format.

    Supported formats:
    - **MP3**: ID3 POPM frame (WMP standard step mapping via ``popm_raw_to_stars``)
    - **M4A/MP4**: ``----:com.apple.iTunes:RATING`` freeform atom (0–100 scale)
    - **FLAC/OGG**: ``FMPS_RATING`` (0.0–1.0) or ``RATING`` (1–5) Vorbis comment

    Returns ``0.0`` (unrated) for unsupported formats or on any error.
    """
    ext = p.suffix.lower()
    if ext == ".mp3":
        return popm_raw_to_stars(get_popm_rating(p))
    if ext in (".m4a", ".mp4", ".aac"):
        return _read_m4a_rating(p)
    if ext in (".flac", ".ogg", ".opus"):
        return _read_vorbis_rating(p)
    return 0.0


def set_rating_stars(p: Path, stars: float) -> bool:
    """Write star rating (0.0–5.0) to any supported audio format.

    Supported formats:
    - **MP3**: ID3 POPM frame (WMP canonical values via ``stars_to_popm_raw``)
    - **M4A/MP4**: ``----:com.apple.iTunes:RATING`` freeform atom (0–100 scale)
    - **FLAC/OGG**: ``FMPS_RATING`` + ``RATING`` Vorbis comments

    Returns ``False`` for unsupported formats or on any error.
    """
    ext = p.suffix.lower()
    if ext == ".mp3":
        return set_popm_rating(p, stars_to_popm_raw(stars))
    if ext in (".m4a", ".mp4", ".aac"):
        return _write_m4a_rating(p, stars)
    if ext in (".flac", ".ogg", ".opus"):
        return _write_vorbis_rating(p, stars)
    logger.warning("set_rating_stars: unsupported format %s for %s", ext, p.name)
    return False


# ---------------------------------------------------------------------------
# Format-aware tag access
# ---------------------------------------------------------------------------


def _open_audio(p: Path):
    """Open an audio file with the correct mutagen class for its format."""
    ext = p.suffix.lower()
    if ext == ".mp3":
        return MP3(p, ID3=EasyID3)
    elif ext == ".flac":
        return FLAC(p)
    elif ext in (".m4a", ".mp4"):
        return MP4(p)
    else:
        raise ValueError(f"Unsupported audio format: {ext}")


# ---------------------------------------------------------------------------
# Generic embedded metadata reading
# ---------------------------------------------------------------------------


def _first_text(value) -> str:
    """Extract the first text string from a mutagen tag value.

    Handles ID3 text frames (``.text`` attribute), MP4/Vorbis lists,
    and plain strings.
    """
    if isinstance(value, list):
        return str(value[0]).strip() if value else ""
    if hasattr(value, "text"):  # ID3 TextFrame (TIT2, TPE1, …)
        return str(value.text[0]).strip() if value.text else ""
    return str(value).strip()


def _find_tag(tags, *keys: str) -> str:
    """Return the first matching tag value from *tags* for the given *keys*."""
    for key in keys:
        try:
            if key in tags:
                return _first_text(tags[key])
        except ValueError:
            continue  # Vorbis rejects non-ASCII keys such as MP4's "\xa9nam"
    return ""


def _read_metadata_ffprobe(p: Path) -> dict[str, str] | None:
    """Try to read title/artist via ``ffprobe`` (useful for video containers)."""
    import json
    import subprocess

    try:
        result = run_text_subprocess(
            ["ffprobe", "-v", "quiet", "-print_format", "json", "-show_format", str(p)],
            capture_output=True,
            timeout=10,
        )
        if result.returncode != 0:
            return None

        data = json.loads(result.stdout)
        fmt_tags = data.get("format", {}).get("tags", {})
        # ffprobe tag keys can vary in case — normalise to lower
        tags_lower = {k.lower(): v for k, v in fmt_tags.items()}
        title = tags_lower.get("title", "")
        artist = tags_lower.get("artist", "") or tags_lower.get("album_artist", "")

        if title or artist:
            return {"title": title, "artist": artist}
    except (FileNotFoundError, subprocess.TimeoutExpired, json.JSONDecodeError, Exception):
        pass

    return None


def read_embedded_metadata(p: Path) -> dict[str, str] | None:
    """Read *title* and *artist* from embedded file metadata.

    Supports every format that **mutagen** can open (MP3, M4A/MP4, FLAC,
    OGG, Opus, WMA, …).  For container formats mutagen cannot handle
    (e.g. MKV, AVI) a ``ffprobe`` fallback is attempted.

    Returns ``{'title': …, 'artist': …}`` or ``None`` when nothing useful
    was found.
    """
    # 1) Try mutagen — works for audio and MP4-based containers
    try:
        audio = File(p)
        if audio is not None and audio.tags:
            title = _find_tag(
                audio.tags,
                "\xa9nam",  # MP4/M4A (©nam)
                "title",
                "TITLE",  # Vorbis (FLAC/OGG)
                "TIT2",  # ID3 (MP3)
                "Title",  # ASF (WMA)
            )
            artist = _find_tag(
                audio.tags,
                "\xa9ART",  # MP4/M4A (©ART)
                "artist",
                "ARTIST",  # Vorbis (FLAC/OGG)
                "TPE1",  # ID3 (MP3)
                "Author",  # ASF (WMA)
            )
            if title or artist:
                return {"title": title, "artist": artist}
    except Exception:
        pass

    # 2) Fallback: ffprobe (for video formats mutagen cannot read)
    return _read_metadata_ffprobe(p)


def get_audio_file_info(p: Path) -> tuple[float, int]:
    """Return ``(duration_seconds, bitrate_kbps)`` from an audio file.

    Uses mutagen to read playback length and average bitrate.
    Bitrate is converted from bps → kbps and rounded.
    Returns ``(0.0, 0)`` for unsupported formats or on any error.
    Never raises.
    """
    try:
        audio = File(p)
        if audio is not None and hasattr(audio, "info"):
            duration = float(getattr(audio.info, "length", 0.0) or 0.0)
            bitrate_bps = int(getattr(audio.info, "bitrate", 0) or 0)
            return duration, bitrate_bps // 1000
    except Exception as exc:
        logger.debug("get_audio_file_info %s: %s", p.name, exc)
    return 0.0, 0


def get_genre(p: Path) -> str:
    """Read the genre tag from an audio file.

    Supports MP3 (ID3 TCON), M4A/MP4 (©gen), FLAC/OGG (genre/GENRE).
    Returns an empty string when no genre is found.
    Never raises — returns ``""`` on any error.
    """
    try:
        audio = File(p)
        if audio is None or not audio.tags:
            return ""
        return _find_tag(
            audio.tags,
            "\xa9gen",  # MP4/M4A (©gen)
            "genre",
            "GENRE",  # Vorbis (FLAC/OGG)
            "TCON",  # ID3 (MP3)
            "WM/Genre",  # ASF (WMA)
        )
    except Exception as exc:
        logger.debug("get_genre %s: %s", p.name, exc)
    return ""


# ---------------------------------------------------------------------------
# BPM (beats per minute) tag access
# ---------------------------------------------------------------------------


def _find_txxx_tag(tags, *descs: str) -> str:
    """Return the text of the first ID3 ``TXXX`` (user-defined text) frame
    whose description matches one of *descs* (case-insensitive).

    Several taggers (Mp3tag "BPM" custom field, Traktor, Serato, MusicBee, …)
    write BPM/tempo as a free-text ``TXXX`` frame instead of the native
    ``TBPM`` frame. Mutagen exposes these as dict keys formatted
    ``"TXXX:<description>"`` — a plain ``"BPM" in tags`` lookup never matches
    them, so they need this dedicated (case-insensitive) scan.
    """
    wanted = {d.lower() for d in descs}
    for key, value in tags.items():
        if not isinstance(key, str) or not key.startswith("TXXX:"):
            continue
        if key[len("TXXX:") :].lower() in wanted:
            text = _first_text(value)
            if text:
                return text
    return ""


def get_bpm(p: Path) -> float:
    """Read the BPM (beats per minute) tag from an audio file.

    Supports MP3 (ID3 ``TBPM``, falling back to a ``TXXX:BPM``/``TXXX:TEMPO``
    user-defined text frame), M4A/MP4 (``tmpo`` atom, integer), FLAC/OGG
    (``BPM``/``TBPM`` Vorbis comment), and WMA/ASF (``WM/BeatsPerMinute``).
    Returns ``0.0`` (unknown/not analyzed) when no BPM tag is found or the
    value can't be parsed as a positive number.  Never raises.
    """
    ext = p.suffix.lower()
    try:
        if ext in (".m4a", ".mp4", ".aac"):
            audio = MP4(p)
            if audio.tags and "tmpo" in audio.tags:
                raw = audio.tags["tmpo"]
                if raw:
                    return float(raw[0])
            return 0.0
        audio = File(p)
        if audio is None or not audio.tags:
            return 0.0
        return _bpm_from_tags(audio.tags)
    except Exception as exc:
        logger.debug("get_bpm %s: %s", p.name, exc)
    return 0.0


def _bpm_from_tags(tags) -> float:
    raw_text = _find_tag(tags, "tmpo", "TBPM", "BPM", "bpm", "WM/BeatsPerMinute")
    if not raw_text:
        raw_text = _find_txxx_tag(tags, "BPM", "TEMPO", "BEATS PER MINUTE")
    # Some taggers store "128.00" or "128 BPM" — keep only the leading number.
    match = re.match(r"\d+(\.\d+)?", raw_text.strip())
    return float(match.group()) if match else 0.0


def set_bpm(p: Path, bpm: float) -> bool:
    """Write the BPM (beats per minute) tag to an audio file.

    Supports MP3 (ID3 ``TBPM``), M4A/MP4 (``tmpo`` atom, integer),
    FLAC/OGG (``BPM`` Vorbis comment). ``bpm <= 0`` is rejected (use a
    positive, analyzed/measured value).  Returns ``False`` for unsupported
    formats, invalid input, or on any error — never raises.
    """
    if bpm <= 0:
        logger.warning("set_bpm: refusing to write non-positive bpm=%r for %s", bpm, p.name)
        return False
    rounded = round(bpm)
    ext = p.suffix.lower()
    try:
        if ext == ".mp3":
            from mutagen.id3 import TBPM, ID3NoHeaderError

            try:
                tags = ID3(p)
            except ID3NoHeaderError:
                tags = ID3()
            tags["TBPM"] = TBPM(encoding=3, text=str(rounded))
            tags.save(p)
            return True
        if ext in (".m4a", ".mp4", ".aac"):
            audio = MP4(p)
            if audio.tags is None:
                audio.add_tags()
            audio.tags["tmpo"] = [rounded]
            audio.save()
            return True
        if ext in (".flac", ".ogg", ".opus"):
            audio = File(p)
            if audio is None:
                logger.warning("set_bpm: could not open %s", p.name)
                return False
            if audio.tags is None:
                audio.add_tags()
            audio.tags["BPM"] = [str(rounded)]
            audio.save()
            return True
    except Exception as exc:
        logger.error("set_bpm: failed for %s: %s", p.name, exc)
        return False
    logger.warning("set_bpm: unsupported format %s for %s", ext, p.name)
    return False


def get_lyrics(p: Path) -> str | None:
    """Read embedded lyrics from an audio file.

    Supports:
    - MP3: ID3 USLT (Unsynchronized Lyrics) frames
    - M4A/MP4: ``©lyr`` atom
    - FLAC/OGG: ``LYRICS`` or ``UNSYNCEDLYRICS`` Vorbis comment

    Returns the lyrics text or ``None`` if not found.
    Never raises — returns ``None`` on any error.
    """
    ext = p.suffix.lower()
    try:
        if ext == ".mp3":
            from mutagen.id3 import ID3

            tags = ID3(p)
            uslt_frames = tags.getall("USLT")
            if uslt_frames:
                return str(uslt_frames[0].text).strip() or None
            return None
        elif ext in (".m4a", ".mp4", ".aac"):
            audio = MP4(p)
            if audio.tags and "\xa9lyr" in audio.tags:
                text = audio.tags["\xa9lyr"]
                return str(text[0]).strip() if text else None
            return None
        else:
            # FLAC, OGG, Opus — Vorbis comments
            audio = File(p)
            if audio is None or not audio.tags:
                return None
            for key in ("lyrics", "LYRICS", "unsyncedlyrics", "UNSYNCEDLYRICS"):
                val = audio.tags.get(key)
                if val:
                    text = val[0] if isinstance(val, list) else str(val)
                    return str(text).strip() or None
    except Exception as exc:
        logger.debug("get_lyrics %s: %s", p.name, exc)
    return None


def audiofile_assume_artist_title(p: Path, lut: dict | None = None) -> tuple[str, str]:
    """Determine artist and title, preferring embedded metadata over filename parsing.

    Priority (highest wins):
      1. LUT (lookup-table) overrides — when provided and the file is listed.
      2. Embedded file metadata (ID3, MP4 tags, Vorbis comments, …).
      3. Filename parsing via :func:`split_stem`.
    """
    # Fallback: derive from filename
    parts = split_stem(p.stem)
    artist = parts[0] if parts else "Unknown"
    title = parts[1] if len(parts) > 1 else "MISSING"

    # Try embedded metadata
    meta = read_embedded_metadata(p)
    if meta:
        if meta.get("artist", "").strip():
            artist = meta["artist"].strip()
        if meta.get("title", "").strip():
            title = meta["title"].strip()

    # LUT overrides (highest priority)
    if lut and p.as_posix() in lut:
        tag = lut[p.as_posix()].get("TAG", {})
        artist = re.sub(r"\| - Topic", "", tag.get("artist", artist))
        title = tag.get("title", title)

    return artist, title


# ---------------------------------------------------------------------------
# One-pass reading (catalog build)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class TrackInfo:
    """Everything the audio catalog needs from one file."""

    title: str
    artist: str
    album: str = ""
    genre: str = ""
    year: int = 0
    bpm: float = 0.0
    rating: float = 0.0
    duration: float = 0.0
    bitrate: int = 0  # kbps
    sample_rate: int = 0  # Hz


def _text_tags(tags) -> dict[str, str]:
    """Text tags by field name; missing tags are ``""``."""
    result = {}
    for field in TEXT_TAG_FIELDS:
        keys = [mapping[field] for mapping in (_MP4_KEYS, _VORBIS_KEYS, _ID3_KEYS, _ASF_KEYS)]
        if field == "year":
            keys.append("year")
        result[field] = _find_tag(tags, *keys) if tags else ""
    return result


def read_text_tags(p: Path) -> dict[str, str]:
    """Raw text tags of a file, without filename fallbacks. Never raises."""
    try:
        audio = File(p)
        return _text_tags(audio.tags if audio is not None else None)
    except Exception as exc:
        logger.debug("read_text_tags %s: %s", p.name, exc)
        return dict.fromkeys(TEXT_TAG_FIELDS, "")


def parse_year(text: str) -> int:
    """First four-digit year in *text* (``2021-05-03`` gives 2021), 0 if none."""
    match = re.search(r"\d{4}", text or "")
    return int(match.group()) if match else 0


def _rating_from_audio(p: Path, tags) -> float:
    ext = p.suffix.lower()
    if ext == ".mp3":
        popm = tags.getall("POPM") if tags else []
        return popm_raw_to_stars(popm[0].rating) if popm else 0.0
    if ext in (".m4a", ".mp4", ".aac"):
        xtra = _read_xtra_rating(p)
        return xtra if xtra is not None else _m4a_atom_rating(tags)
    if ext in (".flac", ".ogg", ".opus"):
        return _vorbis_tags_rating(tags) if tags else 0.0
    return 0.0


def read_track_info(p: Path) -> TrackInfo:
    """Read all catalog fields while opening the file with mutagen only once.

    Title/artist fall back to ffprobe, then to the filename. Never raises.
    """
    parts = split_stem(p.stem)
    artist = parts[0] if parts else "Unknown"
    title = parts[1] if len(parts) > 1 else "MISSING"

    try:
        audio = File(p)
    except Exception as exc:
        logger.debug("read_track_info %s: %s", p.name, exc)
        audio = None
    tags = audio.tags if audio is not None else None
    info = getattr(audio, "info", None)

    text = _text_tags(tags)
    if not text["title"] and not text["artist"]:
        text.update(_read_metadata_ffprobe(p) or {})

    try:
        rating = _rating_from_audio(p, tags)
    except Exception as exc:
        logger.debug("read_track_info rating %s: %s", p.name, exc)
        rating = 0.0

    return TrackInfo(
        title=text["title"].strip() or title,
        artist=text["artist"].strip() or artist,
        album=text["album"],
        genre=text["genre"],
        year=parse_year(text["year"]),
        bpm=_bpm_from_tags(tags) if tags else 0.0,
        rating=rating,
        duration=float(getattr(info, "length", 0.0) or 0.0),
        bitrate=int(getattr(info, "bitrate", 0) or 0) // 1000,
        sample_rate=int(getattr(info, "sample_rate", 0) or (48000 if isinstance(audio, OggOpus) else 0)),
    )
