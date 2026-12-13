"""Best-effort star rating (0–5) inside original video files.

User-requested exception to "never touch originals". DB stays source of
truth; file tag is a portable copy.

- MP4/M4V/MOV: mutagen freeform atom ``----:com.apple.iTunes:RATING``,
  value ``0..100`` (stars × 20, same scale as POPM-percent tools).
- MKV/WebM: Matroska global ``RATING`` SimpleTag (``0..5``) via
  ``mkvextract`` (read) + ``mkvpropedit`` (write, keeps other tags).
- Other containers: unsupported, DB only.

After writing, original mtime is restored (``os.utime``) so shadow-cache
artefacts stay valid. Every function returns ``None``/``False`` on failure.
"""

from __future__ import annotations

import logging
import os
import queue
import shutil
import subprocess
import tempfile
import threading
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

MP4_SUFFIXES = {".mp4", ".m4v", ".mov"}
MKV_SUFFIXES = {".mkv", ".webm"}
MP4_KEY = "----:com.apple.iTunes:RATING"


def supports_file_rating(path: Path) -> bool:
    suffix = path.suffix.lower()
    if suffix in MP4_SUFFIXES:
        return True
    if suffix in MKV_SUFFIXES:
        return shutil.which("mkvpropedit") is not None
    return False


def read_file_rating(path: Path) -> int | None:
    """Return stars ``1..5`` stored in *path*, or ``None``."""
    try:
        suffix = path.suffix.lower()
        if suffix in MP4_SUFFIXES:
            return _read_mp4(path)
        if suffix in MKV_SUFFIXES:
            return _read_mkv(path)
    except Exception:
        logger.debug("read_file_rating failed for %s", path, exc_info=True)
    return None


def write_file_rating(path: Path, stars: int) -> bool:
    """Write *stars* (0 = remove) into *path*; restore mtime. Never raises."""
    stars = max(0, min(5, int(stars)))
    try:
        st = path.stat()
    except OSError:
        return False
    ok = False
    try:
        suffix = path.suffix.lower()
        if suffix in MP4_SUFFIXES:
            ok = _write_mp4(path, stars)
        elif suffix in MKV_SUFFIXES:
            ok = _write_mkv(path, stars)
    except Exception:
        logger.warning("write_file_rating failed for %s", path, exc_info=True)
        ok = False
    finally:
        try:
            if path.stat().st_mtime_ns != st.st_mtime_ns:
                os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns))
        except OSError:
            logger.debug("mtime restore failed for %s", path, exc_info=True)
    return ok


def _stars_from_value(raw: str) -> int | None:
    try:
        value = float(raw.strip())
    except ValueError:
        return None
    if value <= 0:
        return None
    stars = round(value / 20) if value > 5 else round(value)
    return max(1, min(5, stars))


# -- MP4 ---------------------------------------------------------------------


def _read_mp4(path: Path) -> int | None:
    from mutagen.mp4 import MP4

    tags = MP4(str(path)).tags
    if not tags or MP4_KEY not in tags:
        return None
    values = tags[MP4_KEY]
    if not values:
        return None
    raw = values[0]
    return _stars_from_value(bytes(raw).decode("utf-8", errors="ignore"))


def _write_mp4(path: Path, stars: int) -> bool:
    from mutagen.mp4 import MP4, MP4FreeForm

    mp4 = MP4(str(path))
    if mp4.tags is None:
        mp4.add_tags()
    if stars == 0:
        if MP4_KEY not in mp4.tags:
            return True
        del mp4.tags[MP4_KEY]
    else:
        mp4.tags[MP4_KEY] = [MP4FreeForm(str(stars * 20).encode("ascii"))]
    mp4.save()
    return True


# -- MKV ---------------------------------------------------------------------


def _extract_mkv_tags(path: Path) -> ET.Element | None:
    exe = shutil.which("mkvextract")
    if exe is None:
        return None
    with tempfile.TemporaryDirectory(prefix="ht-mkvtags-") as tmp:
        out = Path(tmp) / "tags.xml"
        proc = subprocess.run([exe, str(path), "tags", str(out)], capture_output=True, timeout=60)
        if proc.returncode not in (0, 1) or not out.exists() or out.stat().st_size == 0:
            return ET.Element("Tags")
        try:
            return ET.parse(out).getroot()
        except ET.ParseError:
            return ET.Element("Tags")


def _is_global(tag: ET.Element) -> bool:
    targets = tag.find("Targets")
    if targets is None:
        return True
    uid_children = [c for c in targets if c.tag.endswith("UID")]
    return not uid_children


def _read_mkv(path: Path) -> int | None:
    root = _extract_mkv_tags(path)
    if root is None:
        return None
    for tag in root.findall("Tag"):
        if not _is_global(tag):
            continue
        for simple in tag.findall("Simple"):
            if (simple.findtext("Name") or "").upper() == "RATING":
                return _stars_from_value(simple.findtext("String") or "")
    return None


def _write_mkv(path: Path, stars: int) -> bool:
    exe = shutil.which("mkvpropedit")
    root = _extract_mkv_tags(path)
    if exe is None or root is None:
        return False
    target: ET.Element | None = None
    for tag in root.findall("Tag"):
        if _is_global(tag):
            for simple in list(tag.findall("Simple")):
                if (simple.findtext("Name") or "").upper() == "RATING":
                    tag.remove(simple)
            target = target or tag
    if stars > 0:
        if target is None:
            target = ET.SubElement(root, "Tag")
            ET.SubElement(ET.SubElement(target, "Targets"), "TargetTypeValue").text = "50"
        simple = ET.SubElement(target, "Simple")
        ET.SubElement(simple, "Name").text = "RATING"
        ET.SubElement(simple, "String").text = str(stars)
    # Drop now-empty global tags (mkvpropedit rejects Tag without Simple).
    for tag in list(root.findall("Tag")):
        if not tag.findall("Simple"):
            root.remove(tag)
    with tempfile.TemporaryDirectory(prefix="ht-mkvtags-") as tmp:
        xml_path = Path(tmp) / "tags.xml"
        if root.findall("Tag"):
            ET.ElementTree(root).write(xml_path, encoding="utf-8", xml_declaration=True)
            arg = f"all:{xml_path}"
        else:
            arg = "all:"
        proc = subprocess.run([exe, str(path), "--tags", arg], capture_output=True, timeout=300)
    if proc.returncode != 0:
        logger.warning("mkvpropedit failed for %s: %s", path.name, proc.stdout[-300:])
        return False
    return True


class RatingSync:
    """Single background thread writing DB ratings into files.

    After write: DB ``size``/``fingerprint`` refreshed (mtime restored by
    :func:`write_file_rating`) so the scanner sees no change.
    """

    def __init__(self, store: Any) -> None:
        self.store = store
        self._queue: queue.Queue[int] = queue.Queue()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(target=self._run, name="organizer-rating", daemon=True)
            self._thread.start()

    def submit(self, item_id: int) -> None:
        self._queue.put(item_id)

    def stop(self) -> None:
        self._queue.put(-1)

    def _run(self) -> None:
        while True:
            item_id = self._queue.get()
            if item_id < 0:
                return
            try:
                self.sync(item_id)
            except Exception:
                logger.exception("rating sync failed for item %s", item_id)

    def sync(self, item_id: int) -> bool:
        from hometools.streaming.organizer.fingerprint import compute_fingerprint

        item = self.store.get_item(item_id, with_moments=False)
        if item is None or item["file_rating_synced"]:
            return False
        path = Path(item["root_path"]) / item["rel_path"]
        if not supports_file_rating(path) or not path.is_file():
            self.store.update_item(item_id, file_rating_synced=1)
            return False
        ok = write_file_rating(path, item["rating"])
        fields: dict[str, Any] = {"file_rating_synced": 1}
        try:
            st = path.stat()
            fields.update(size=st.st_size, mtime=st.st_mtime, fingerprint=compute_fingerprint(path))
        except OSError:
            pass
        # Rating changed again meanwhile → leave unsynced for next submit.
        latest = self.store.get_item(item_id, with_moments=False)
        if latest is not None and latest["rating"] != item["rating"]:
            fields.pop("file_rating_synced")
        self.store.update_item(item_id, **fields)
        return ok
