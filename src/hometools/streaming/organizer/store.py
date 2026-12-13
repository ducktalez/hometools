"""SQLite store for the media organizer.

Tables: ``roots`` (watched folders), ``items`` (one row per video file),
``moments`` (key moments per item). Schema versioned via
``PRAGMA user_version`` + ordered ``MIGRATIONS``; append new entries, never
edit old ones.

One connection, guarded by an ``RLock`` (``check_same_thread=False``); WAL.
Public methods never raise — they log and return defaults.
"""

from __future__ import annotations

import contextlib
import functools
import logging
import random
import sqlite3
import threading
import time
from collections.abc import Callable, Iterable
from pathlib import Path, PurePosixPath
from typing import Any, TypeVar

logger = logging.getLogger(__name__)

T = TypeVar("T")

MIGRATIONS: list[str] = [
    # v1
    """
    CREATE TABLE roots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL DEFAULT 'ui',
        added_at REAL NOT NULL
    );
    CREATE TABLE items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        root_id INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
        rel_path TEXT NOT NULL,
        size INTEGER NOT NULL DEFAULT 0,
        mtime REAL NOT NULL DEFAULT 0,
        fingerprint TEXT,
        duration REAL,
        width INTEGER,
        height INTEGER,
        probed INTEGER NOT NULL DEFAULT 0,
        rating INTEGER NOT NULL DEFAULT 0,
        file_rating_synced INTEGER NOT NULL DEFAULT 1,
        thumb_at REAL,
        thumb_rev INTEGER NOT NULL DEFAULT 0,
        sprite_rev INTEGER NOT NULL DEFAULT 0,
        thumb_fail INTEGER NOT NULL DEFAULT 0,
        sprite_fail INTEGER NOT NULL DEFAULT 0,
        added_at REAL NOT NULL,
        missing_since REAL,
        UNIQUE(root_id, rel_path)
    );
    CREATE INDEX idx_items_fingerprint ON items(fingerprint);
    CREATE TABLE moments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        t REAL NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        is_best INTEGER NOT NULL DEFAULT 0,
        created_at REAL NOT NULL
    );
    CREATE INDEX idx_moments_item ON moments(item_id);
    """,
    # v2: hover preview clips replace sprite sheets (sprite_* columns unused).
    """
    ALTER TABLE items ADD COLUMN preview_rev INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE items ADD COLUMN preview_fail INTEGER NOT NULL DEFAULT 0;
    """,
    # v3: preview width 320 -> 480 px: regenerate all clips.
    """
    UPDATE items SET preview_rev = 0, preview_fail = 0;
    """,
]

SORTS = ("date", "rating", "duration", "name", "random")
MAX_FAIL = 2

# Columns the generic updater may touch.
_ITEM_COLUMNS = {
    "root_id",
    "rel_path",
    "size",
    "mtime",
    "fingerprint",
    "duration",
    "width",
    "height",
    "probed",
    "rating",
    "file_rating_synced",
    "thumb_at",
    "thumb_rev",
    "preview_rev",
    "thumb_fail",
    "preview_fail",
    "missing_since",
}


def _safe(default: Any) -> Callable[[Callable[..., T]], Callable[..., T]]:
    def deco(fn: Callable[..., T]) -> Callable[..., T]:
        @functools.wraps(fn)
        def wrapper(*args: Any, **kwargs: Any) -> T:
            try:
                return fn(*args, **kwargs)
            except Exception:
                logger.warning("organizer store: %s failed", fn.__name__, exc_info=True)
                return default() if callable(default) else default

        return wrapper

    return deco


def folder_of(rel_path: str) -> str:
    """Parent folder of *rel_path* (``""`` for root level)."""
    parent = str(PurePosixPath(rel_path).parent)
    return "" if parent == "." else parent


def title_of(rel_path: str) -> str:
    return PurePosixPath(rel_path).stem


class OrganizerStore:
    """Thread-safe SQLite wrapper."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._lock = threading.RLock()
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False, timeout=30)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA foreign_keys=ON")
            self._conn.execute("PRAGMA synchronous=NORMAL")
            self._migrate()

    # -- schema ---------------------------------------------------------------

    def _migrate(self) -> None:
        version = self._conn.execute("PRAGMA user_version").fetchone()[0]
        for idx in range(version, len(MIGRATIONS)):
            logger.info("organizer store: migrating schema to v%d", idx + 1)
            self._conn.executescript("BEGIN;" + MIGRATIONS[idx] + f"; PRAGMA user_version={idx + 1}; COMMIT;")

    @property
    def schema_version(self) -> int:
        with self._lock:
            return int(self._conn.execute("PRAGMA user_version").fetchone()[0])

    def close(self) -> None:
        with self._lock, contextlib.suppress(Exception):
            self._conn.close()

    # -- roots ----------------------------------------------------------------

    @_safe(None)
    def add_root(self, path: Path, source: str = "ui") -> dict[str, Any] | None:
        norm = str(Path(path).expanduser().resolve())
        with self._lock, self._conn:
            row = self._conn.execute("SELECT * FROM roots WHERE path = ?", (norm,)).fetchone()
            if row is None:
                cur = self._conn.execute("INSERT INTO roots (path, source, added_at) VALUES (?, ?, ?)", (norm, source, time.time()))
                row = self._conn.execute("SELECT * FROM roots WHERE id = ?", (cur.lastrowid,)).fetchone()
            return dict(row)

    @_safe(False)
    def remove_root(self, root_id: int) -> bool:
        with self._lock, self._conn:
            cur = self._conn.execute("DELETE FROM roots WHERE id = ?", (root_id,))
            return cur.rowcount > 0

    @_safe(list)
    def list_roots(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """SELECT r.*, (SELECT COUNT(*) FROM items i
                                WHERE i.root_id = r.id AND i.missing_since IS NULL) AS count
                   FROM roots r ORDER BY r.path"""
            ).fetchall()
        return [dict(r) for r in rows]

    @_safe(None)
    def get_root(self, root_id: int) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM roots WHERE id = ?", (root_id,)).fetchone()
        return dict(row) if row else None

    # -- items ----------------------------------------------------------------

    @_safe(dict)
    def items_for_root(self, root_id: int) -> dict[str, dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM items WHERE root_id = ?", (root_id,)).fetchall()
        return {r["rel_path"]: dict(r) for r in rows}

    @_safe(None)
    def insert_item(self, root_id: int, rel_path: str, *, size: int, mtime: float, fingerprint: str | None) -> int | None:
        with self._lock, self._conn:
            cur = self._conn.execute(
                """INSERT INTO items (root_id, rel_path, size, mtime, fingerprint, added_at)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (root_id, rel_path, size, mtime, fingerprint, time.time()),
            )
            return int(cur.lastrowid)

    @_safe(False)
    def update_item(self, item_id: int, **fields: Any) -> bool:
        cols = [k for k in fields if k in _ITEM_COLUMNS]
        if not cols:
            return False
        sql = "UPDATE items SET " + ", ".join(f"{c} = ?" for c in cols) + " WHERE id = ?"
        with self._lock, self._conn:
            cur = self._conn.execute(sql, [fields[c] for c in cols] + [item_id])
            return cur.rowcount > 0

    @_safe(0)
    def mark_missing(self, item_ids: Iterable[int], ts: float | None = None) -> int:
        ids = list(item_ids)
        if not ids:
            return 0
        stamp = ts if ts is not None else time.time()
        with self._lock, self._conn:
            self._conn.executemany("UPDATE items SET missing_since = ? WHERE id = ? AND missing_since IS NULL", [(stamp, i) for i in ids])
        return len(ids)

    @_safe(None)
    def find_missing_by_fingerprint(self, fingerprint: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM items WHERE fingerprint = ? AND missing_since IS NOT NULL ORDER BY missing_since DESC LIMIT 1",
                (fingerprint,),
            ).fetchone()
        return dict(row) if row else None

    @_safe(False)
    def delete_item(self, item_id: int) -> bool:
        with self._lock, self._conn:
            return self._conn.execute("DELETE FROM items WHERE id = ?", (item_id,)).rowcount > 0

    @_safe(None)
    def get_item(self, item_id: int, *, with_moments: bool = True) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT i.*, r.path AS root_path FROM items i JOIN roots r ON r.id = i.root_id WHERE i.id = ?",
                (item_id,),
            ).fetchone()
            if row is None:
                return None
            item = self._decorate(dict(row))
            if with_moments:
                item["moments"] = self._moments_for(item_id)
        return item

    @staticmethod
    def _decorate(item: dict[str, Any]) -> dict[str, Any]:
        item["title"] = title_of(item["rel_path"])
        item["folder"] = folder_of(item["rel_path"])
        return item

    @_safe(list)
    def list_items(
        self,
        *,
        q: str | None = None,
        root_id: int | None = None,
        folder: str | None = None,
        min_rating: int = 0,
        has_moments: bool = False,
        sort: str = "date",
        seed: int = 0,
    ) -> list[dict[str, Any]]:
        where = ["i.missing_since IS NULL"]
        params: list[Any] = []
        if root_id is not None:
            where.append("i.root_id = ?")
            params.append(root_id)
            if folder:
                folder = folder.strip("/")
                where.append("(i.rel_path LIKE ? ESCAPE '\\')")
                params.append(_like_escape(folder) + "/%")
        if min_rating > 0:
            where.append("i.rating >= ?")
            params.append(min_rating)
        if has_moments:
            where.append("EXISTS (SELECT 1 FROM moments m WHERE m.item_id = i.id)")
        if q:
            for term in q.lower().split():
                where.append("LOWER(i.rel_path) LIKE ? ESCAPE '\\'")
                params.append("%" + _like_escape(term) + "%")
        order = {
            "date": "i.mtime DESC",
            "rating": "i.rating DESC, i.mtime DESC",
            "duration": "COALESCE(i.duration, 0) DESC",
            "name": "LOWER(i.rel_path)",
        }.get(sort, "i.mtime DESC")
        sql = f"SELECT i.* FROM items i WHERE {' AND '.join(where)} ORDER BY {order}"
        with self._lock:
            rows = [self._decorate(dict(r)) for r in self._conn.execute(sql, params).fetchall()]
            moments: dict[int, list[dict[str, Any]]] = {}
            for m in self._conn.execute(
                "SELECT id, item_id, t, label, is_best FROM moments m WHERE EXISTS "
                "(SELECT 1 FROM items i WHERE i.id = m.item_id AND i.missing_since IS NULL) ORDER BY t"
            ).fetchall():
                moments.setdefault(m["item_id"], []).append(_moment_dict(m))
        for item in rows:
            item["moments"] = moments.get(item["id"], [])
        if sort == "name":
            rows.sort(key=lambda it: (it["title"].lower(), it["rel_path"].lower()))
        elif sort == "random":
            random.Random(seed).shuffle(rows)
        return rows

    @_safe(list)
    def folders(self) -> list[dict[str, Any]]:
        """All folders (incl. ancestors) per root with recursive item counts."""
        with self._lock:
            rows = self._conn.execute("SELECT root_id, rel_path FROM items WHERE missing_since IS NULL").fetchall()
        counts: dict[tuple[int, str], int] = {}
        for r in rows:
            parts = PurePosixPath(r["rel_path"]).parts[:-1]
            for depth in range(1, len(parts) + 1):
                key = (r["root_id"], "/".join(parts[:depth]))
                counts[key] = counts.get(key, 0) + 1
        return [{"root_id": rid, "folder": f, "count": c} for (rid, f), c in sorted(counts.items())]

    @_safe(list)
    def pending_generation(self, kind: str) -> list[int]:
        """Item ids still lacking a thumbnail (``thumb``) or preview clip (``preview``)."""
        col, fail = ("thumb_rev", "thumb_fail") if kind == "thumb" else ("preview_rev", "preview_fail")
        with self._lock:
            rows = self._conn.execute(
                f"SELECT id FROM items WHERE missing_since IS NULL AND {col} = 0 AND {fail} < ? ORDER BY mtime DESC",
                (MAX_FAIL,),
            ).fetchall()
        return [int(r["id"]) for r in rows]

    @_safe(list)
    def unprobed(self) -> list[int]:
        with self._lock:
            rows = self._conn.execute("SELECT id FROM items WHERE missing_since IS NULL AND probed = 0").fetchall()
        return [int(r["id"]) for r in rows]

    @_safe(list)
    def unsynced_ratings(self) -> list[int]:
        with self._lock:
            rows = self._conn.execute("SELECT id FROM items WHERE missing_since IS NULL AND file_rating_synced = 0").fetchall()
        return [int(r["id"]) for r in rows]

    @_safe(dict)
    def counts(self) -> dict[str, int]:
        with self._lock:
            row = self._conn.execute(
                """SELECT COUNT(*) AS total,
                          SUM(CASE WHEN thumb_rev > 0 THEN 1 ELSE 0 END) AS thumbs,
                          SUM(CASE WHEN preview_rev > 0 THEN 1 ELSE 0 END) AS previews
                   FROM items WHERE missing_since IS NULL"""
            ).fetchone()
        return {"total": row["total"] or 0, "thumbs": row["thumbs"] or 0, "previews": row["previews"] or 0}

    # -- rating ---------------------------------------------------------------

    @_safe(False)
    def set_rating(self, item_id: int, rating: int, *, synced: bool = False) -> bool:
        rating = max(0, min(5, int(rating)))
        return self.update_item(item_id, rating=rating, file_rating_synced=1 if synced else 0)

    # -- moments --------------------------------------------------------------

    def _moments_for(self, item_id: int) -> list[dict[str, Any]]:
        rows = self._conn.execute("SELECT id, item_id, t, label, is_best FROM moments WHERE item_id = ? ORDER BY t", (item_id,)).fetchall()
        return [_moment_dict(r) for r in rows]

    @_safe(list)
    def moments_for(self, item_id: int) -> list[dict[str, Any]]:
        with self._lock:
            return self._moments_for(item_id)

    @_safe(None)
    def get_moment(self, moment_id: int) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT id, item_id, t, label, is_best FROM moments WHERE id = ?", (moment_id,)).fetchone()
        return _moment_dict(row) if row else None

    @_safe(None)
    def add_moment(self, item_id: int, t: float, label: str = "", is_best: bool = False) -> dict[str, Any] | None:
        with self._lock, self._conn:
            if self._conn.execute("SELECT 1 FROM items WHERE id = ?", (item_id,)).fetchone() is None:
                return None
            if is_best:
                self._conn.execute("UPDATE moments SET is_best = 0 WHERE item_id = ?", (item_id,))
            cur = self._conn.execute(
                "INSERT INTO moments (item_id, t, label, is_best, created_at) VALUES (?, ?, ?, ?, ?)",
                (item_id, max(0.0, float(t)), label[:200], 1 if is_best else 0, time.time()),
            )
            row = self._conn.execute("SELECT id, item_id, t, label, is_best FROM moments WHERE id = ?", (cur.lastrowid,)).fetchone()
        return _moment_dict(row)

    @_safe(None)
    def update_moment(
        self, moment_id: int, *, label: str | None = None, is_best: bool | None = None, t: float | None = None
    ) -> dict[str, Any] | None:
        with self._lock, self._conn:
            row = self._conn.execute("SELECT * FROM moments WHERE id = ?", (moment_id,)).fetchone()
            if row is None:
                return None
            if is_best:
                self._conn.execute("UPDATE moments SET is_best = 0 WHERE item_id = ?", (row["item_id"],))
            self._conn.execute(
                "UPDATE moments SET label = ?, is_best = ?, t = ? WHERE id = ?",
                (
                    row["label"] if label is None else label[:200],
                    row["is_best"] if is_best is None else (1 if is_best else 0),
                    row["t"] if t is None else max(0.0, float(t)),
                    moment_id,
                ),
            )
            row = self._conn.execute("SELECT id, item_id, t, label, is_best FROM moments WHERE id = ?", (moment_id,)).fetchone()
        return _moment_dict(row)

    @_safe(None)
    def delete_moment(self, moment_id: int) -> dict[str, Any] | None:
        """Delete and return the removed moment (for thumb invalidation)."""
        with self._lock, self._conn:
            row = self._conn.execute("SELECT id, item_id, t, label, is_best FROM moments WHERE id = ?", (moment_id,)).fetchone()
            if row is None:
                return None
            self._conn.execute("DELETE FROM moments WHERE id = ?", (moment_id,))
        return _moment_dict(row)

    @_safe(None)
    def best_moment_t(self, item_id: int) -> float | None:
        with self._lock:
            row = self._conn.execute("SELECT t FROM moments WHERE item_id = ? AND is_best = 1", (item_id,)).fetchone()
        return float(row["t"]) if row else None


def _moment_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "item_id": int(row["item_id"]),
        "t": float(row["t"]),
        "label": row["label"] or "",
        "is_best": bool(row["is_best"]),
    }


def _like_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
