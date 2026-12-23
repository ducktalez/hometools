"""Shared media item model used by both audio and video streaming."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from pathlib import Path
from urllib.parse import quote


@dataclass(frozen=True, slots=True)
class MediaItem:
    """Universal read-only representation of a streamable media file.

    Used by both audio and video catalogs so that shared query/sort/sync
    logic only needs to be written once.

    INSTRUCTIONS (local):
    - Frozen: never mutate, always create a new instance.
    - ``artist`` is overloaded: actual artist for audio, folder name for video.
      Core code must tolerate empty strings.
    - Add new fields at the end to keep backward compatibility with to_dict().
    - Every new field must be JSON-serializable (str/int/float/bool/None).
    """

    relative_path: str
    title: str
    artist: str  # audio: artist name, video: top-level folder (may be "")
    stream_url: str
    media_type: str  # "audio" or "video"
    thumbnail_url: str = ""  # URL to shadow-cached thumbnail (empty = no thumb)
    rating: float = 0.0  # 0.0–5.0 star rating (POPM for audio, 0.0 = unrated)
    season: int = 0  # series season number (0 = not a series episode)
    episode: int = 0  # series episode number (0 = not a series episode)
    mtime: float = 0.0  # file modification time (Unix timestamp, 0.0 = unknown)
    thumbnail_lg_url: str = ""  # URL to large (480 px) shadow-cached thumbnail
    genre: str = ""  # music genre tag (empty = unset; audio only)
    language: str = ""  # ISO 639-1 language code from folder tag (empty = unset)
    subtitle_language: str = ""  # ISO 639-1 subtitle language from folder tag (empty = none)
    file_size: int = 0  # file size in bytes (0 = unknown)
    duration: float = 0.0  # playback duration in seconds (0.0 = unknown)
    bitrate: int = 0  # average bitrate in kbps (0 = unknown / lossless)
    intro_start: float = 0.0  # series intro start in seconds (0.0 = unset)
    intro_end: float = 0.0  # series intro end in seconds (0.0 = no skippable intro)
    bpm: float = 0.0  # beats per minute (audio only; 0.0 = unknown/not analyzed)
    album: str = ""  # album tag (audio only)
    year: int = 0  # release year (audio only; 0 = unknown)
    sample_rate: int = 0  # audio sample rate in Hz (0 = unknown)
    added_at: float = 0.0  # first seen in library (Unix timestamp, 0.0 = unknown)

    def to_dict(self) -> dict[str, str]:
        """Return a JSON-serializable representation."""
        return asdict(self)


def normalize_relative_path(relative_path: str | Path) -> str:
    """Normalize a relative path to a stable POSIX-style string."""
    if isinstance(relative_path, Path):
        return relative_path.as_posix()
    return str(relative_path).replace("\\", "/")


def encode_relative_path(relative_path: str | Path) -> str:
    """Encode a relative path for use in query parameters."""
    return quote(normalize_relative_path(relative_path), safe="")
