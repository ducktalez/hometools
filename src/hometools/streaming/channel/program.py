"""Channel program config — ``channel.yaml`` (name + rotating sources).

Example::

    name: Haus-TV
    sources:
      - {library: video, path: "Simpsons", mode: shuffle}
      - {library: video, path: "Breaking Bad", mode: sequential}
      - {library: audio, path: "", mode: shuffle, block: 3}

Missing/broken file: whole video library (shuffle) + audio library
(shuffle, block 3).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

LIBRARIES = ("video", "audio")
MODES = ("shuffle", "sequential")
DEFAULT_NAME = "Haus-TV"


@dataclass(frozen=True)
class Source:
    """One rotation slot: folder inside a library + pick strategy."""

    library: str
    path: str = ""
    mode: str = "shuffle"
    block: int = 1

    @property
    def key(self) -> str:
        return f"{self.library}:{self.path}"


@dataclass(frozen=True)
class ChannelConfig:
    name: str
    sources: tuple[Source, ...]


def default_config() -> ChannelConfig:
    return ChannelConfig(
        name=DEFAULT_NAME,
        sources=(Source("video", "", "shuffle", 1), Source("audio", "", "shuffle", 3)),
    )


def _parse_source(raw: Any) -> Source | None:
    if not isinstance(raw, dict):
        return None
    library = str(raw.get("library", "video")).strip().lower()
    if library not in LIBRARIES:
        logger.warning("channel.yaml: unknown library %r — source skipped", library)
        return None
    path = str(raw.get("path") or "").strip().strip("/\\").replace("\\", "/")
    if ".." in Path(path).parts:
        logger.warning("channel.yaml: path %r leaves library — source skipped", path)
        return None
    mode = str(raw.get("mode", "shuffle")).strip().lower()
    if mode not in MODES:
        mode = "shuffle"
    try:
        block = max(1, min(50, int(raw.get("block", 1))))
    except (TypeError, ValueError):
        block = 1
    return Source(library, path, mode, block)


def parse_config(data: Any) -> ChannelConfig:
    """Build config from parsed YAML. Invalid parts fall back to defaults."""
    if not isinstance(data, dict):
        return default_config()
    name = str(data.get("name") or DEFAULT_NAME).strip() or DEFAULT_NAME
    raw_sources = data.get("sources")
    sources = tuple(s for s in (_parse_source(r) for r in (raw_sources or [])) if s is not None)
    if not sources:
        sources = default_config().sources
    return ChannelConfig(name=name, sources=sources)


def load_config(path: Path | None) -> ChannelConfig:
    """Load ``channel.yaml``. Never raises."""
    if path is None or not path.is_file():
        return default_config()
    try:
        import yaml

        with path.open("r", encoding="utf-8") as fh:
            return parse_config(yaml.safe_load(fh))
    except Exception:
        logger.warning("Failed to read channel config %s — using defaults", path, exc_info=True)
        return default_config()
