"""SQLite store for the media organizer.

Tables: ``roots`` (watched folders), ``items`` (one row per video file),
``moments`` (key moments per item: ``t`` + ``length`` span (0 = point), note
in ``label``, ``is_thumb`` — exactly one per item while it has moments;
``is_intro`` — max one, range skipped by player; ``is_best`` unused since v5),
``moment_marks`` (free
marks per moment, e.g. "Explosion"; repeatable across moments; ``rating`` pct
or NULL), ``item_tags`` (manual tags per item) + ``tag_ratings`` (pct per
item tag + voter, see :mod:`hometools.streaming.core.tags`; derived tags
computed, not stored). Schema
versioned via ``PRAGMA user_version`` + ordered ``MIGRATIONS``; append new
entries, never edit old ones.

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

from hometools.streaming.core.tags import (
    KIND_MANUAL,
    LOCAL_VOTER,
    TAG_MAX_LEN,
    Rating,
    Tag,
    TagResolver,
    best_rating,
    clamp_pct,
    known_kinds,
    matches_all,
    normalize_tag_name,
    normalize_tag_names,
    vocabulary,
)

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
    # v4: moment marks (free, repeatable per video) + thumbnail as special
    # moment flag. items.thumb_at -> moment with is_thumb (attach to moment
    # within 2 s), column kept but unused. moments.label = free note.
    """
    ALTER TABLE moments ADD COLUMN is_thumb INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE moment_marks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        moment_id INTEGER NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        pos INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX idx_marks_moment ON moment_marks(moment_id);
    CREATE INDEX idx_marks_name ON moment_marks(name COLLATE NOCASE);
    UPDATE moments SET is_thumb = 1 WHERE id IN (
        SELECT m.id FROM moments m JOIN items i ON i.id = m.item_id
        WHERE i.thumb_at IS NOT NULL AND ABS(m.t - i.thumb_at) <= 2
          AND NOT EXISTS (SELECT 1 FROM moments m2 WHERE m2.item_id = m.item_id AND (
              ABS(m2.t - i.thumb_at) < ABS(m.t - i.thumb_at)
              OR (ABS(m2.t - i.thumb_at) = ABS(m.t - i.thumb_at) AND m2.id < m.id)))
    );
    INSERT INTO moments (item_id, t, label, is_best, is_thumb, created_at)
        SELECT i.id, i.thumb_at, '', 0, 1, CAST(strftime('%s', 'now') AS REAL) FROM items i
        WHERE i.thumb_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM moments m WHERE m.item_id = i.id AND m.is_thumb = 1);
    UPDATE items SET thumb_rev = 0, thumb_fail = 0
        WHERE thumb_at IS NOT NULL AND EXISTS (SELECT 1 FROM moments m WHERE m.item_id = items.id AND m.is_best = 1);
    UPDATE items SET thumb_at = NULL;
    """,
    # v5: best scene == thumbnail. Best -> thumb where no thumb; else earliest
    # moment; exactly one thumb per item with moments. is_best unused.
    """
    UPDATE items SET thumb_rev = 0, thumb_fail = 0 WHERE
        NOT EXISTS (SELECT 1 FROM moments m WHERE m.item_id = items.id AND m.is_thumb = 1)
        AND NOT EXISTS (SELECT 1 FROM moments m WHERE m.item_id = items.id AND m.is_best = 1)
        AND EXISTS (SELECT 1 FROM moments m WHERE m.item_id = items.id);
    UPDATE moments SET is_thumb = 1 WHERE is_best = 1
        AND NOT EXISTS (SELECT 1 FROM moments m2 WHERE m2.item_id = moments.item_id AND m2.is_thumb = 1);
    UPDATE moments SET is_thumb = 1 WHERE id IN (
        SELECT m.id FROM moments m
        WHERE NOT EXISTS (SELECT 1 FROM moments x WHERE x.item_id = m.item_id AND x.is_thumb = 1)
          AND NOT EXISTS (SELECT 1 FROM moments e WHERE e.item_id = m.item_id
              AND (e.t < m.t OR (e.t = m.t AND e.id < m.id)))
    );
    UPDATE moments SET is_best = 0;
    """,
    # v6: tags. Manual tags per item + votes on any item tag (derived or manual).
    """
    CREATE TABLE item_tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        name TEXT NOT NULL COLLATE NOCASE,
        created_at REAL NOT NULL,
        UNIQUE(item_id, name)
    );
    CREATE INDEX idx_item_tags_name ON item_tags(name);
    CREATE TABLE tag_votes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        name TEXT NOT NULL COLLATE NOCASE,
        voter TEXT NOT NULL,
        value INTEGER NOT NULL,
        created_at REAL NOT NULL,
        UNIQUE(item_id, kind, name, voter)
    );
    CREATE INDEX idx_tag_votes_item ON tag_votes(item_id);
    """,
    # v7: moment span (``length`` s, 0 = point) + intro flag (max one per item,
    # range [t, t+length) auto-skipped by player). Sprite sheets back for
    # player scrub preview: reset revs (old pre-v2 files not trusted).
    """
    ALTER TABLE moments ADD COLUMN length REAL NOT NULL DEFAULT 0;
    ALTER TABLE moments ADD COLUMN is_intro INTEGER NOT NULL DEFAULT 0;
    UPDATE items SET sprite_rev = 0, sprite_fail = 0;
    """,
    # v8: tag ratings (pct 0..100, NULL = unrated) replace +-1 votes
    # (+1 -> 80, -1 -> 0 = veto). Moment marks get own rating.
    """
    CREATE TABLE tag_ratings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        name TEXT NOT NULL COLLATE NOCASE,
        voter TEXT NOT NULL,
        pct INTEGER NOT NULL,
        created_at REAL NOT NULL,
        UNIQUE(item_id, kind, name, voter)
    );
    CREATE INDEX idx_tag_ratings_item ON tag_ratings(item_id);
    INSERT OR IGNORE INTO tag_ratings (item_id, kind, name, voter, pct, created_at)
        SELECT item_id, kind, name, voter, CASE WHEN value > 0 THEN 80 ELSE 0 END, created_at
        FROM tag_votes WHERE value != 0;
    DROP TABLE tag_votes;
    ALTER TABLE moment_marks ADD COLUMN rating INTEGER;
    """,
]

MERGE_WINDOW = 2.0
MARK_MAX_LEN = TAG_MAX_LEN
MARKS_MAX = 20
TAGS_MAX = 50
_RESOLVER = TagResolver()
NOTE_MAX_LEN = 500
_MOMENT_COLS = "id, item_id, t, length, label, is_thumb, is_intro"

SORTS = ("date", "rating", "duration", "name", "random", "tag_rating")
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
    "sprite_rev",
    "thumb_fail",
    "preview_fail",
    "sprite_fail",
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
                item["thumb_at"] = _thumb_t(item["moments"])
                manual, ratings = self._tag_inputs(item_id)
                item["tags"] = [t.to_dict() for t in _resolve(item, manual, ratings)]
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
        mark: str | None = None,
        tags: Iterable[str] | None = None,
        sort: str = "date",
        seed: int = 0,
    ) -> list[dict[str, Any]]:
        """Filtered items incl. moments + resolved ``tags``.

        *tags* = refs (``kind:name`` or name), AND; only active tags match.
        *mark* = legacy alias for ``mark:<name>``.
        """
        refs = [r for r in (tags or []) if str(r).strip()]
        if mark and mark.strip():
            refs.append("mark:" + mark)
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
                pat = "%" + _like_escape(term) + "%"
                where.append(
                    "(LOWER(i.rel_path) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM moments m "
                    "LEFT JOIN moment_marks mm ON mm.moment_id = m.id WHERE m.item_id = i.id "
                    "AND (LOWER(m.label) LIKE ? ESCAPE '\\' OR LOWER(mm.name) LIKE ? ESCAPE '\\')) "
                    "OR EXISTS (SELECT 1 FROM item_tags it WHERE it.item_id = i.id AND LOWER(it.name) LIKE ? ESCAPE '\\'))"
                )
                params.extend([pat, pat, pat, pat])
        order = {
            "date": "i.mtime DESC",
            "rating": "i.rating DESC, i.mtime DESC",
            "tag_rating": "i.rating DESC, i.mtime DESC",
            "duration": "COALESCE(i.duration, 0) DESC",
            "name": "LOWER(i.rel_path)",
        }.get(sort, "i.mtime DESC")
        sql = f"SELECT i.* FROM items i WHERE {' AND '.join(where)} ORDER BY {order}"
        with self._lock:
            rows = [self._decorate(dict(r)) for r in self._conn.execute(sql, params).fetchall()]
            live = "EXISTS (SELECT 1 FROM items i WHERE i.id = m.item_id AND i.missing_since IS NULL)"
            marks = self._marks_map(
                f"SELECT mm.moment_id, mm.name, mm.rating FROM moment_marks mm JOIN moments m ON m.id = mm.moment_id WHERE {live}"
            )
            moments: dict[int, list[dict[str, Any]]] = {}
            for m in self._conn.execute(f"SELECT {_MOMENT_COLS} FROM moments m WHERE {live} ORDER BY t").fetchall():
                moments.setdefault(m["item_id"], []).append(_moment_dict(m, marks.get(m["id"], [])))
            manual, ratings = self._tag_inputs()
        out: list[dict[str, Any]] = []
        best: dict[int, int] = {}
        for item in rows:
            item["moments"] = moments.get(item["id"], [])
            item["thumb_at"] = _thumb_t(item["moments"])
            resolved = _resolve(item, manual, ratings)
            if refs and not matches_all(resolved, refs):
                continue
            item["tags"] = [t.to_dict() for t in resolved]
            if sort == "tag_rating":
                best[item["id"]] = best_rating(resolved, refs)
            out.append(item)
        rows = out
        if sort == "name":
            rows.sort(key=lambda it: (it["title"].lower(), it["rel_path"].lower()))
        elif sort == "random":
            random.Random(seed).shuffle(rows)
        elif sort == "tag_rating":
            rows.sort(key=lambda it: -best.get(it["id"], 0))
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
        """Item ids still lacking a thumbnail (``thumb``), preview clip (``preview``) or sprite sheet (``sprite``)."""
        col, fail = {"thumb": ("thumb_rev", "thumb_fail"), "sprite": ("sprite_rev", "sprite_fail")}.get(
            kind, ("preview_rev", "preview_fail")
        )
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
                          SUM(CASE WHEN preview_rev > 0 THEN 1 ELSE 0 END) AS previews,
                          SUM(CASE WHEN sprite_rev > 0 THEN 1 ELSE 0 END) AS sprites
                   FROM items WHERE missing_since IS NULL"""
            ).fetchone()
        return {
            "total": row["total"] or 0,
            "thumbs": row["thumbs"] or 0,
            "previews": row["previews"] or 0,
            "sprites": row["sprites"] or 0,
        }

    # -- rating ---------------------------------------------------------------

    @_safe(False)
    def set_rating(self, item_id: int, rating: int, *, synced: bool = False) -> bool:
        rating = max(0, min(5, int(rating)))
        return self.update_item(item_id, rating=rating, file_rating_synced=1 if synced else 0)

    # -- tags -----------------------------------------------------------------

    def _tag_inputs(self, item_id: int | None = None) -> tuple[dict[int, list[str]], dict[int, list[Rating]]]:
        """Manual tag names + ratings per item (all items when *item_id* is None)."""
        cond, params = ("WHERE item_id = ?", (item_id,)) if item_id is not None else ("", ())
        manual: dict[int, list[str]] = {}
        for r in self._conn.execute(f"SELECT item_id, name FROM item_tags {cond} ORDER BY id", params):
            manual.setdefault(int(r["item_id"]), []).append(r["name"])
        ratings: dict[int, list[Rating]] = {}
        for r in self._conn.execute(f"SELECT item_id, kind, name, voter, pct FROM tag_ratings {cond}", params):
            ratings.setdefault(int(r["item_id"]), []).append(Rating(r["kind"], r["name"], int(r["pct"]), r["voter"]))
        return manual, ratings

    def _live(self, item_id: int) -> bool:
        return self._conn.execute("SELECT 1 FROM items WHERE id = ? AND missing_since IS NULL", (item_id,)).fetchone() is not None

    @_safe(None)
    def tags_for(self, item_id: int) -> list[dict[str, Any]] | None:
        """Resolved tags of *item_id* (``None`` if unknown)."""
        item = self.get_item(item_id)
        return None if item is None else item["tags"]

    @_safe(None)
    def add_manual_tag(self, item_id: int, name: str) -> list[dict[str, Any]] | None:
        """Add manual tag (case-insensitive dedupe). ``None`` = unknown item / empty name / limit."""
        name = normalize_tag_name(name)
        if not name:
            return None
        with self._lock, self._conn:
            if not self._live(item_id):
                return None
            existing = [r["name"] for r in self._conn.execute("SELECT name FROM item_tags WHERE item_id = ?", (item_id,))]
            if name.casefold() not in {n.casefold() for n in existing}:
                if len(existing) >= TAGS_MAX:
                    return None
                self._conn.execute("INSERT INTO item_tags (item_id, name, created_at) VALUES (?, ?, ?)", (item_id, name, time.time()))
        return self.tags_for(item_id)

    @_safe(None)
    def remove_manual_tag(self, item_id: int, name: str) -> list[dict[str, Any]] | None:
        """Remove manual tag + its ratings. ``None`` = unknown item."""
        key = normalize_tag_name(name).casefold()
        with self._lock, self._conn:
            if not self._live(item_id):
                return None
            for r in self._conn.execute("SELECT id, name FROM item_tags WHERE item_id = ?", (item_id,)).fetchall():
                if r["name"].casefold() == key:
                    self._conn.execute("DELETE FROM item_tags WHERE id = ?", (r["id"],))
            self._delete_ratings(item_id, KIND_MANUAL, key)
        return self.tags_for(item_id)

    def _delete_ratings(self, item_id: int, kind: str, key: str, voter: str | None = None) -> None:
        sql = "SELECT id, name FROM tag_ratings WHERE item_id = ? AND kind = ?" + (" AND voter = ?" if voter else "")
        params = (item_id, kind, voter) if voter else (item_id, kind)
        for r in self._conn.execute(sql, params).fetchall():
            if r["name"].casefold() == key:
                self._conn.execute("DELETE FROM tag_ratings WHERE id = ?", (r["id"],))

    @_safe(None)
    def rate_tag(self, item_id: int, kind: str, name: str, pct: int | None, *, voter: str = LOCAL_VOTER) -> list[dict[str, Any]] | None:
        """Set *voter*'s rating (pct 0..100; ``None`` = unrated) on an existing item tag. ``None`` = unknown item/tag/bad value."""
        name = normalize_tag_name(name)
        value = None if pct is None else clamp_pct(pct)
        if kind not in known_kinds() or not name or (pct is not None and (value is None or value != pct)):
            return None
        item = self.get_item(item_id)
        if item is None or item.get("missing_since") is not None:
            return None
        key = name.casefold()
        if not any(t["kind"] == kind and t["name"].casefold() == key for t in item["tags"]):
            return None
        with self._lock, self._conn:
            self._delete_ratings(item_id, kind, key, voter)
            if value is not None:
                self._conn.execute(
                    "INSERT INTO tag_ratings (item_id, kind, name, voter, pct, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (item_id, kind, name, voter, value, time.time()),
                )
        return self.tags_for(item_id)

    @_safe(list)
    def tag_vocabulary(self) -> list[dict[str, Any]]:
        """``[{kind, name, count}]`` over live items (active tags only), most used first."""
        return vocabulary([Tag.from_dict(t) for t in it["tags"]] for it in self.list_items())

    # -- moments --------------------------------------------------------------

    def _marks_map(self, sql: str, params: tuple[Any, ...] = ()) -> dict[int, list[tuple[str, int | None]]]:
        """moment_id -> [(name, rating)]; *sql* selects ``moment_id, name, rating``."""
        out: dict[int, list[tuple[str, int | None]]] = {}
        for r in self._conn.execute(sql + " ORDER BY mm.moment_id, mm.pos, mm.id", params).fetchall():
            out.setdefault(int(r["moment_id"]), []).append((r["name"], r["rating"]))
        return out

    def _moment_marks(self, moment_id: int) -> list[tuple[str, int | None]]:
        return self._marks_map("SELECT mm.moment_id, mm.name, mm.rating FROM moment_marks mm WHERE mm.moment_id = ?", (moment_id,)).get(
            moment_id, []
        )

    def _moment(self, moment_id: int) -> dict[str, Any] | None:
        row = self._conn.execute(f"SELECT {_MOMENT_COLS} FROM moments WHERE id = ?", (moment_id,)).fetchone()
        if row is None:
            return None
        return _moment_dict(row, self._moment_marks(moment_id))

    def _moments_for(self, item_id: int) -> list[dict[str, Any]]:
        marks = self._marks_map(
            "SELECT mm.moment_id, mm.name, mm.rating FROM moment_marks mm JOIN moments m ON m.id = mm.moment_id WHERE m.item_id = ?",
            (item_id,),
        )
        rows = self._conn.execute(f"SELECT {_MOMENT_COLS} FROM moments WHERE item_id = ? ORDER BY t", (item_id,)).fetchall()
        return [_moment_dict(r, marks.get(r["id"], [])) for r in rows]

    def _set_marks(self, moment_id: int, names: list[str]) -> None:
        """Replace marks; ratings of kept names (case-insensitive) survive."""
        kept = {n.casefold(): r for n, r in self._moment_marks(moment_id)}
        self._conn.execute("DELETE FROM moment_marks WHERE moment_id = ?", (moment_id,))
        self._conn.executemany(
            "INSERT INTO moment_marks (moment_id, name, pos, rating) VALUES (?, ?, ?, ?)",
            [(moment_id, n, i, kept.get(n.casefold())) for i, n in enumerate(names)],
        )

    def _drop_if_empty(self, moment_id: int) -> None:
        self._conn.execute(
            "DELETE FROM moments WHERE id = ? AND label = '' AND is_thumb = 0 AND is_intro = 0 AND length = 0 "
            "AND NOT EXISTS (SELECT 1 FROM moment_marks WHERE moment_id = ?)",
            (moment_id, moment_id),
        )

    def _claim_intro(self, item_id: int, moment_id: int) -> None:
        """*moment_id* sole intro moment; previous holder dropped if left empty."""
        self._conn.execute("UPDATE moments SET is_intro = 1 WHERE id = ?", (moment_id,))
        prev = [
            int(r["id"])
            for r in self._conn.execute("SELECT id FROM moments WHERE item_id = ? AND is_intro = 1 AND id != ?", (item_id, moment_id))
        ]
        self._conn.execute("UPDATE moments SET is_intro = 0 WHERE item_id = ? AND id != ?", (item_id, moment_id))
        for pid in prev:
            self._drop_if_empty(pid)

    def _clamp_span(self, item_id: int, t: float, length: float) -> tuple[float, float]:
        """``t >= 0``, ``length >= 0``, ``t + length <= duration`` (when known)."""
        t = max(0.0, float(t))
        length = max(0.0, float(length))
        row = self._conn.execute("SELECT duration FROM items WHERE id = ?", (item_id,)).fetchone()
        duration = float(row["duration"]) if row and row["duration"] else 0.0
        if duration > 0:
            t = min(t, duration)
            length = min(length, duration - t)
        return t, length

    def _claim_thumb(self, item_id: int, moment_id: int) -> None:
        """*moment_id* sole thumbnail moment; previous holder dropped if left empty."""
        self._conn.execute("UPDATE moments SET is_thumb = 1 WHERE id = ?", (moment_id,))
        prev = [
            int(r["id"])
            for r in self._conn.execute("SELECT id FROM moments WHERE item_id = ? AND is_thumb = 1 AND id != ?", (item_id, moment_id))
        ]
        self._conn.execute("UPDATE moments SET is_thumb = 0 WHERE item_id = ? AND id != ?", (item_id, moment_id))
        for pid in prev:
            self._drop_if_empty(pid)

    def _ensure_thumb(self, item_id: int) -> None:
        """Invariant: item with moments has exactly one thumb (earliest moment if none)."""
        if self._conn.execute("SELECT 1 FROM moments WHERE item_id = ? AND is_thumb = 1", (item_id,)).fetchone():
            return
        self._conn.execute(
            "UPDATE moments SET is_thumb = 1 WHERE id = (SELECT id FROM moments WHERE item_id = ? ORDER BY t, id LIMIT 1)",
            (item_id,),
        )

    @_safe(list)
    def moments_for(self, item_id: int) -> list[dict[str, Any]]:
        with self._lock:
            return self._moments_for(item_id)

    @_safe(None)
    def get_moment(self, moment_id: int) -> dict[str, Any] | None:
        with self._lock:
            return self._moment(moment_id)

    @_safe(None)
    def add_moment(
        self,
        item_id: int,
        t: float,
        note: str = "",
        *,
        marks: Iterable[str] | None = None,
        is_thumb: bool = False,
        is_intro: bool = False,
        length: float = 0.0,
        merge_window: float = 0.0,
    ) -> dict[str, Any] | None:
        """Add moment; within *merge_window* s of an existing one, marks/note/flags attach there.

        *length* > 0 on merge extends target span to cover ``t + length``.
        First moment of an item becomes thumbnail automatically.
        Returned dict carries ``merged`` (True = existing moment extended).
        """
        names = normalize_marks(marks or [])
        note = (note or "").strip()
        with self._lock, self._conn:
            if self._conn.execute("SELECT 1 FROM items WHERE id = ?", (item_id,)).fetchone() is None:
                return None
            t, length = self._clamp_span(item_id, t, length)
            target = None
            if merge_window > 0:
                target = self._conn.execute(
                    "SELECT id, t, length, label FROM moments WHERE item_id = ? AND ABS(t - ?) <= ? ORDER BY ABS(t - ?) LIMIT 1",
                    (item_id, t, merge_window, t),
                ).fetchone()
            if target is None:
                cur = self._conn.execute(
                    "INSERT INTO moments (item_id, t, length, label, is_thumb, created_at) VALUES (?, ?, ?, ?, 0, ?)",
                    (item_id, t, length, note[:NOTE_MAX_LEN], time.time()),
                )
                mid = int(cur.lastrowid)
                self._set_marks(mid, names)
            else:
                mid = int(target["id"])
                existing = [n for n, _ in self._moment_marks(mid)]
                self._set_marks(mid, normalize_marks(existing + names))
                if note:
                    old = target["label"] or ""
                    self._conn.execute(
                        "UPDATE moments SET label = ? WHERE id = ?", ((old + "; " + note if old else note)[:NOTE_MAX_LEN], mid)
                    )
                if length > 0:
                    t0 = float(target["t"])
                    end = max(t0 + float(target["length"]), t + length)
                    _, span = self._clamp_span(item_id, t0, end - t0)
                    self._conn.execute("UPDATE moments SET length = ? WHERE id = ?", (span, mid))
            if is_thumb:
                self._claim_thumb(item_id, mid)
            if is_intro:
                self._claim_intro(item_id, mid)
            self._ensure_thumb(item_id)
            moment = self._moment(mid)
        if moment is not None:
            moment["merged"] = target is not None
        return moment

    @_safe(None)
    def update_moment(
        self,
        moment_id: int,
        *,
        note: str | None = None,
        marks: Iterable[str] | None = None,
        is_thumb: bool | None = None,
        t: float | None = None,
        length: float | None = None,
        is_intro: bool | None = None,
    ) -> dict[str, Any] | None:
        """Patch moment. ``is_thumb=False`` ignored (thumb only moves by claiming another).

        ``is_intro`` True claims (other intro cleared), False clears. Span clamped to duration.
        """
        with self._lock, self._conn:
            row = self._conn.execute("SELECT * FROM moments WHERE id = ?", (moment_id,)).fetchone()
            if row is None:
                return None
            item_id = int(row["item_id"])
            new_t, new_len = self._clamp_span(
                item_id,
                row["t"] if t is None else t,
                row["length"] if length is None else length,
            )
            self._conn.execute(
                "UPDATE moments SET label = ?, t = ?, length = ? WHERE id = ?",
                (
                    row["label"] if note is None else note.strip()[:NOTE_MAX_LEN],
                    new_t,
                    new_len,
                    moment_id,
                ),
            )
            if marks is not None:
                self._set_marks(moment_id, normalize_marks(marks))
            if is_thumb:
                self._claim_thumb(item_id, moment_id)
            if is_intro:
                self._claim_intro(item_id, moment_id)
            elif is_intro is False:
                self._conn.execute("UPDATE moments SET is_intro = 0 WHERE id = ?", (moment_id,))
            self._ensure_thumb(item_id)
            return self._moment(moment_id)

    @_safe(None)
    def delete_moment(self, moment_id: int) -> dict[str, Any] | None:
        """Delete and return the removed moment; thumb moves to earliest remaining."""
        with self._lock, self._conn:
            moment = self._moment(moment_id)
            if moment is None:
                return None
            self._conn.execute("DELETE FROM moments WHERE id = ?", (moment_id,))
            self._ensure_thumb(moment["item_id"])
        return moment

    @_safe(None)
    def set_thumb(self, item_id: int, t: float) -> dict[str, Any] | None:
        """Move thumbnail to *t* (merged into moment within 2 s)."""
        return self.add_moment(item_id, t, is_thumb=True, merge_window=MERGE_WINDOW)

    @_safe(None)
    def rate_mark(self, moment_id: int, name: str, pct: int | None) -> dict[str, Any] | None:
        """Rate mark *name* (case-insensitive) on moment (pct 0..100, ``None`` = unrated). ``None`` = unknown moment/mark/bad value."""
        value = None if pct is None else clamp_pct(pct)
        if pct is not None and (value is None or value != pct):
            return None
        key = normalize_tag_name(name).casefold()
        if not key:
            return None
        with self._lock, self._conn:
            cur = self._conn.execute(
                "UPDATE moment_marks SET rating = ? WHERE moment_id = ? AND name = ? COLLATE NOCASE",
                (value, moment_id, normalize_tag_name(name)),
            )
            if cur.rowcount == 0:
                return None
            return self._moment(moment_id)

    @_safe(None)
    def thumb_moment_t(self, item_id: int) -> float | None:
        with self._lock:
            row = self._conn.execute("SELECT t FROM moments WHERE item_id = ? AND is_thumb = 1", (item_id,)).fetchone()
        return float(row["t"]) if row else None

    @_safe(list)
    def mark_vocabulary(self) -> list[dict[str, Any]]:
        """All marks (case-insensitive) with occurrence + video counts, most used first."""
        with self._lock:
            rows = self._conn.execute(
                """SELECT MIN(mm.name) AS name, COUNT(*) AS count, COUNT(DISTINCT m.item_id) AS items
                   FROM moment_marks mm JOIN moments m ON m.id = mm.moment_id JOIN items i ON i.id = m.item_id
                   WHERE i.missing_since IS NULL
                   GROUP BY mm.name COLLATE NOCASE ORDER BY count DESC, name COLLATE NOCASE"""
            ).fetchall()
        return [{"name": r["name"], "count": int(r["count"]), "items": int(r["items"])} for r in rows]


def normalize_marks(names: Iterable[str]) -> list[str]:
    """Trim/collapse whitespace, drop empty, dedupe case-insensitively (first spelling wins), cap count."""
    return normalize_tag_names(names, limit=MARKS_MAX)


def _resolve(item: dict[str, Any], manual: dict[int, list[str]], ratings: dict[int, list[Rating]]) -> list[Tag]:
    iid = int(item["id"])
    return _RESOLVER.resolve(item, manual=manual.get(iid, []), ratings=ratings.get(iid, []))


def _thumb_t(moments: list[dict[str, Any]]) -> float | None:
    return next((m["t"] for m in moments if m["is_thumb"]), None)


def _moment_dict(row: sqlite3.Row, marks: list[tuple[str, int | None]] | None = None) -> dict[str, Any]:
    marks = list(marks or [])
    return {
        "id": int(row["id"]),
        "item_id": int(row["item_id"]),
        "t": float(row["t"]),
        "length": float(row["length"] or 0),
        "note": row["label"] or "",
        "marks": [n for n, _ in marks],
        "mark_ratings": {n: int(r) for n, r in marks if r is not None},
        "is_thumb": bool(row["is_thumb"]),
        "is_intro": bool(row["is_intro"]),
    }


def _like_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
