"""Generic item tags: derived (providers) + manual, with per-tag votes.

Storage-agnostic pure logic. Each area (organizer, later audio/video) stores
manual tags + votes itself and calls :meth:`TagResolver.resolve` per item.

- **Kinds:** ``manual``, ``mark`` (moment marks), ``folder`` (every parent
  folder segment), ``type`` (Video/Audio/Bild by suffix). More via
  :func:`register_kind` + own provider.
- **Votes:** ``(voter, value in {-1, +1})`` per item tag. ``score`` = sum.
  ``score < 0`` = inactive (filters/cards ignore it). ``score > 0`` = confirmed.
  Single-user now (:data:`LOCAL_VOTER`).
- **Refs:** ``"kind:name"`` (kind optional, only known kinds count as prefix).
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Any

from hometools.constants import AUDIO_SUFFIX, IMAGE_SUFFIX, VIDEO_SUFFIX

logger = logging.getLogger(__name__)

TAG_MAX_LEN = 60
LOCAL_VOTER = "local"

KIND_MANUAL = "manual"
KIND_MARK = "mark"
KIND_FOLDER = "folder"
KIND_TYPE = "type"

_KIND_ORDER: list[str] = [KIND_MANUAL, KIND_MARK, KIND_FOLDER, KIND_TYPE]

MEDIA_TYPE_LABELS = {"video": "Video", "audio": "Audio", "image": "Bild"}


def register_kind(kind: str) -> None:
    """Make *kind* known (ref prefix + sort order, appended last)."""
    if kind and kind not in _KIND_ORDER:
        _KIND_ORDER.append(kind)


def known_kinds() -> list[str]:
    return list(_KIND_ORDER)


def _kind_rank(kind: str) -> int:
    try:
        return _KIND_ORDER.index(kind)
    except ValueError:
        return len(_KIND_ORDER)


@dataclass(frozen=True)
class Tag:
    kind: str
    name: str
    source: str = "derived"  # "derived" | "manual"
    score: int = 0
    my_vote: int = 0
    count: int = 1  # occurrences on the item (marks repeat)

    @property
    def key(self) -> tuple[str, str]:
        return (self.kind, self.name.casefold())

    @property
    def active(self) -> bool:
        return self.score >= 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "name": self.name,
            "source": self.source,
            "score": self.score,
            "my_vote": self.my_vote,
            "count": self.count,
        }


@dataclass(frozen=True)
class Vote:
    kind: str
    name: str
    value: int
    voter: str = LOCAL_VOTER


TagProvider = Callable[[Mapping[str, Any]], Iterable[Tag]]


# -- normalization --------------------------------------------------------------


def normalize_tag_name(name: Any) -> str:
    """Collapse whitespace, cap length. ``""`` for junk."""
    try:
        return " ".join(str(name).split())[:TAG_MAX_LEN]
    except Exception:
        return ""


def normalize_tag_names(names: Iterable[Any], limit: int = 0) -> list[str]:
    """Normalize, drop empty, dedupe case-insensitively (first spelling wins)."""
    out: list[str] = []
    seen: set[str] = set()
    for raw in names or []:
        name = normalize_tag_name(raw)
        key = name.casefold()
        if not name or key in seen:
            continue
        seen.add(key)
        out.append(name)
        if limit and len(out) >= limit:
            break
    return out


# -- builtin providers ----------------------------------------------------------


def media_type_of(path: str) -> str:
    """``"video"``/``"audio"``/``"image"`` by suffix (video wins on overlap), else ``""``."""
    suffix = PurePosixPath(str(path).replace("\\", "/")).suffix.lower()
    if not suffix:
        return ""
    for kind, suffixes in (("video", VIDEO_SUFFIX), ("audio", AUDIO_SUFFIX), ("image", IMAGE_SUFFIX)):
        if suffix in suffixes:
            return kind
    return ""


def folder_tags(rel_path: str) -> list[str]:
    """Every parent folder segment of *rel_path* (``a/b/c.mp4`` -> ``["a", "b"]``)."""
    parts = PurePosixPath(str(rel_path).replace("\\", "/")).parts[:-1]
    return normalize_tag_names(p for p in parts if p not in ("", ".", "/"))


def folder_provider(item: Mapping[str, Any]) -> list[Tag]:
    return [Tag(KIND_FOLDER, n) for n in folder_tags(item.get("rel_path") or "")]


def type_provider(item: Mapping[str, Any]) -> list[Tag]:
    mt = item.get("media_type") or media_type_of(item.get("rel_path") or "")
    label = MEDIA_TYPE_LABELS.get(mt)
    return [Tag(KIND_TYPE, label)] if label else []


def marks_provider(item: Mapping[str, Any]) -> list[Tag]:
    """Marks of all moments (``item["moments"][*]["marks"]``); repeats counted."""
    out: list[Tag] = []
    for m in item.get("moments") or []:
        out.extend(Tag(KIND_MARK, n) for n in normalize_tag_names(m.get("marks") or []))
    return out


DEFAULT_PROVIDERS: tuple[TagProvider, ...] = (marks_provider, folder_provider, type_provider)


# -- resolver -------------------------------------------------------------------


def tally(votes: Iterable[Vote], voter: str = LOCAL_VOTER) -> tuple[int, int]:
    """(score, my_vote) of *votes*; values clamped to -1/+1."""
    score = mine = 0
    for v in votes:
        val = 1 if v.value > 0 else -1 if v.value < 0 else 0
        score += val
        if v.voter == voter:
            mine = val
    return score, mine


class TagResolver:
    """Derived tags from providers + manual names, votes applied."""

    def __init__(self, providers: Iterable[TagProvider] = DEFAULT_PROVIDERS) -> None:
        self._providers: list[TagProvider] = list(providers)

    def register(self, provider: TagProvider) -> None:
        self._providers.append(provider)

    def resolve(
        self,
        item: Mapping[str, Any],
        *,
        manual: Iterable[str] = (),
        votes: Iterable[Vote] = (),
        voter: str = LOCAL_VOTER,
    ) -> list[Tag]:
        merged: dict[tuple[str, str], Tag] = {}
        for provider in self._providers:
            try:
                produced = list(provider(item) or [])
            except Exception:
                logger.warning("tag provider %r failed", provider, exc_info=True)
                continue
            for tag in produced:
                prev = merged.get(tag.key)
                merged[tag.key] = tag if prev is None else Tag(prev.kind, prev.name, prev.source, count=prev.count + tag.count)
        for name in normalize_tag_names(manual):
            tag = Tag(KIND_MANUAL, name, "manual")
            merged.setdefault(tag.key, tag)
        by_key: dict[tuple[str, str], list[Vote]] = {}
        for v in votes or []:
            by_key.setdefault((v.kind, normalize_tag_name(v.name).casefold()), []).append(v)
        out: list[Tag] = []
        for key, tag in merged.items():
            score, mine = tally(by_key.get(key, []), voter)
            out.append(Tag(tag.kind, tag.name, tag.source, score, mine, tag.count))
        out.sort(key=lambda t: (_kind_rank(t.kind), t.name.casefold()))
        return out


# -- refs / filter / vocabulary ---------------------------------------------------


def parse_tag_ref(ref: str) -> tuple[str | None, str]:
    """``"mark:Explosion"`` -> ``("mark", "Explosion")``; unknown prefix = part of name."""
    text = normalize_tag_name(ref)
    kind, sep, rest = text.partition(":")
    if sep and kind in _KIND_ORDER:
        return kind, normalize_tag_name(rest)
    return None, text


def format_tag_ref(kind: str | None, name: str) -> str:
    return f"{kind}:{name}" if kind else name


def matches_ref(tags: Iterable[Tag], ref: str) -> bool:
    kind, name = parse_tag_ref(ref)
    if not name:
        return True
    key = name.casefold()
    return any(t.active and t.name.casefold() == key and (kind is None or t.kind == kind) for t in tags)


def matches_all(tags: Iterable[Tag], refs: Iterable[str]) -> bool:
    """Every ref hit by an active tag (AND)."""
    tags = list(tags)
    return all(matches_ref(tags, r) for r in refs or [])


def vocabulary(tag_lists: Iterable[Iterable[Tag]]) -> list[dict[str, Any]]:
    """``[{kind, name, count}]`` — items with active tag, most used first."""
    counts: dict[tuple[str, str], list[Any]] = {}
    for tags in tag_lists:
        for t in {t.key: t for t in tags if t.active}.values():
            entry = counts.setdefault(t.key, [t.kind, t.name, 0])
            entry[2] += 1
    rows = [{"kind": k, "name": n, "count": c} for k, n, c in counts.values()]
    rows.sort(key=lambda r: (-r["count"], _kind_rank(r["kind"]), r["name"].casefold()))
    return rows
