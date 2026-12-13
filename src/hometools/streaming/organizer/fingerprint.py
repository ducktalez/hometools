"""Cheap content fingerprint: size + sha1(first 64 KiB + last 64 KiB).

Survives rename/move; reads at most 128 KiB (fine on NAS).
"""

from __future__ import annotations

import hashlib
import logging
from pathlib import Path

logger = logging.getLogger(__name__)

CHUNK = 64 * 1024


def compute_fingerprint(path: Path) -> str | None:
    """Return ``"<size>:<sha1-hex>"`` or ``None`` on read error."""
    try:
        size = path.stat().st_size
        h = hashlib.sha1(usedforsecurity=False)
        with path.open("rb") as fh:
            h.update(fh.read(CHUNK))
            if size > CHUNK:
                fh.seek(max(CHUNK, size - CHUNK))
                h.update(fh.read(CHUNK))
        return f"{size}:{h.hexdigest()}"
    except OSError:
        logger.debug("fingerprint failed for %s", path, exc_info=True)
        return None
