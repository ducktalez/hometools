"""Media organizer FastAPI server (``serve-organizer``, default :8013).

Page ``/`` (own Vite bundle), JSON API under ``/api/organizer/*`` (lists
use ``"items"``), generated media under ``/organizer/thumb/{id}`` and
playback under ``/organizer/stream/{id}`` (shared
:func:`~hometools.streaming.core.video_serve.build_video_response`).
"""

from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field, model_validator

from hometools.config import get_organizer_dirs, get_organizer_state_dir
from hometools.streaming.core.preview_clip import read_preview_meta
from hometools.streaming.core.server_utils import (
    SVG_BAN,
    SVG_BOOKMARK,
    SVG_CHECK,
    SVG_CHEVRON_RIGHT,
    SVG_CLOSE_X,
    SVG_DOTS,
    SVG_EDIT,
    SVG_FILM,
    SVG_FOLDER,
    SVG_FULLSCREEN,
    SVG_GRID,
    SVG_IMAGE,
    SVG_MUSIC,
    SVG_MUTED,
    SVG_NEXT,
    SVG_PAUSE,
    SVG_PIP,
    SVG_PLAY,
    SVG_PLUS,
    SVG_PREV,
    SVG_REFRESH,
    SVG_SHRINK,
    SVG_SHUFFLE,
    SVG_SIDEBAR,
    SVG_SKIP_INTRO,
    SVG_STAR,
    SVG_STAR_EMPTY,
    SVG_TAG,
    SVG_TRASH,
    SVG_VOLUME,
    SW_KILL_SWITCH,
    get_organizer_bundle_tags,
    mount_static_assets,
)
from hometools.streaming.core.tags import KIND_MARK, RATING_MAX, RATING_SCALE, stars_to_pct
from hometools.streaming.organizer.file_rating import RatingSync, supports_file_rating
from hometools.streaming.organizer.jobs import (
    PRI_BACKGROUND,
    GenerationQueue,
    cleanup_media_dir,
    preview_path,
    read_sprite_meta,
    sprite_path,
    thumb_path,
)
from hometools.streaming.organizer.scanner import Scanner
from hometools.streaming.organizer.store import MERGE_WINDOW, SORTS, OrganizerStore

logger = logging.getLogger(__name__)

_IMMUTABLE = "public, max-age=31536000, immutable"

_HIDDEN_FIELDS = (
    "fingerprint",
    "thumb_fail",
    "preview_fail",
    "sprite_fail",
    "probed",
    "missing_since",
    "file_rating_synced",
)

ICONS = {
    "play": SVG_PLAY,
    "pause": SVG_PAUSE,
    "prev": SVG_PREV,
    "next": SVG_NEXT,
    "close": SVG_CLOSE_X,
    "star": SVG_STAR,
    "starEmpty": SVG_STAR_EMPTY,
    "ban": SVG_BAN,
    "bookmark": SVG_BOOKMARK,
    "image": SVG_IMAGE,
    "check": SVG_CHECK,
    "plus": SVG_PLUS,
    "folder": SVG_FOLDER,
    "refresh": SVG_REFRESH,
    "shuffle": SVG_SHUFFLE,
    "trash": SVG_TRASH,
    "volume": SVG_VOLUME,
    "muted": SVG_MUTED,
    "fullscreen": SVG_FULLSCREEN,
    "shrink": SVG_SHRINK,
    "pip": SVG_PIP,
    "grid": SVG_GRID,
    "edit": SVG_EDIT,
    "tag": SVG_TAG,
    "film": SVG_FILM,
    "music": SVG_MUSIC,
    "skipIntro": SVG_SKIP_INTRO,
    "chevron": SVG_CHEVRON_RIGHT,
    "dots": SVG_DOTS,
    "sidebar": SVG_SIDEBAR,
}


class RatingBody(BaseModel):
    rating: int = Field(ge=0, le=5)


class MomentBody(BaseModel):
    t: float = Field(ge=0)
    length: float = Field(default=0, ge=0)
    note: str = ""
    marks: list[str] = Field(default_factory=list)
    is_thumb: bool = False
    is_intro: bool = False
    merge: bool = True


class MomentPatch(BaseModel):
    t: float | None = Field(default=None, ge=0)
    length: float | None = Field(default=None, ge=0)
    note: str | None = None
    marks: list[str] | None = None
    is_thumb: bool | None = None
    is_intro: bool | None = None


class ThumbBody(BaseModel):
    t: float = Field(ge=0)


class TagBody(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class RateBody(BaseModel):
    """Tag/mark rating on display scale; ``rating`` None = unrated (default)."""

    kind: str = KIND_MARK
    name: str = Field(min_length=1, max_length=200)
    rating: float | None = Field(default=None, ge=0)
    scale: int = Field(default=RATING_SCALE, ge=1, le=RATING_MAX)

    @model_validator(mode="after")
    def _in_scale(self) -> RateBody:
        if self.rating is not None and self.rating > self.scale:
            raise ValueError(f"rating must be 0..{self.scale}")
        return self

    def pct(self) -> int | None:
        return None if self.rating is None else stars_to_pct(self.rating, self.scale)


class RootBody(BaseModel):
    path: str


class IdsBody(BaseModel):
    ids: list[int] = Field(default_factory=list)


def public_item(item: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in item.items() if k not in _HIDDEN_FIELDS}
    out["rating_in_file"] = supports_file_rating(Path(item["rel_path"])) if "rel_path" in item else False
    return out


def render_organizer_page() -> str:
    css, script = get_organizer_bundle_tags()
    # <script> content is raw text: escape "<" in JSON, not HTML entities.
    config = json.dumps({"api": "/api/organizer", "icons": ICONS, "sorts": list(SORTS)}).replace("<", "\\u003c")
    missing = "" if script else '<p class="org-error">Web-UI nicht gebaut: npm run build in streaming/core/webui</p>'
    return f"""<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0f1115">
  <link rel="icon" href="data:,">
  <title>Organizer</title>
  {css}
</head>
<body class="org-body">
  <div id="org-app" class="org-app"></div>
  {missing}
  <script id="org-config" type="application/json">{config}</script>
  {script}
</body>
</html>"""


def create_app(
    *,
    dirs: list[Path] | None = None,
    state_dir: Path | None = None,
    start_workers: bool = True,
) -> Any:
    from fastapi import FastAPI, HTTPException, Query
    from fastapi.responses import FileResponse, HTMLResponse, Response

    from hometools.streaming.core.video_serve import build_video_response

    state = (state_dir or get_organizer_state_dir()).expanduser()
    media_dir = state / "media"
    store = OrganizerStore(state / "organizer.db")
    queue = GenerationQueue(store, media_dir)
    ratings = RatingSync(store)

    def _on_item_changed(item_id: int) -> None:
        queue.enqueue(item_id, "thumb")
        queue.enqueue(item_id, "preview", PRI_BACKGROUND + 10)
        queue.enqueue(item_id, "sprite", PRI_BACKGROUND + 20)

    scanner = Scanner(store, media_dir, on_item_changed=_on_item_changed)

    initial_dirs = list(dirs) if dirs is not None else get_organizer_dirs()
    for d in initial_dirs:
        if d.is_dir():
            store.add_root(d, source="cli")
        else:
            logger.warning("organizer dir not found, ignored: %s", d)

    @asynccontextmanager
    async def lifespan(_app):
        if start_workers:
            cleanup_media_dir(media_dir)  # before queue.start: no job writes .tmp yet
            queue.start()
            ratings.start()
            for item_id in store.unsynced_ratings():
                ratings.submit(item_id)
            scanner.scan()
        logger.info("Organizer ready: %d folder(s), state=%s", len(store.list_roots()), state)
        yield
        queue.stop()
        ratings.stop()
        store.close()

    app = FastAPI(title="hometools organizer", lifespan=lifespan)
    app.state.store = store
    app.state.queue = queue
    app.state.scanner = scanner
    app.state.ratings = ratings
    mount_static_assets(app)

    def _item_or_404(item_id: int) -> dict[str, Any]:
        item = store.get_item(item_id)
        if item is None or item.get("missing_since") is not None:
            raise HTTPException(status_code=404, detail="item not found")
        return item

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {"status": "ok", "server": "organizer"}

    @app.get("/", response_class=HTMLResponse)
    def home() -> HTMLResponse:
        return HTMLResponse(render_organizer_page())

    @app.get("/sw.js")
    def service_worker_kill_switch() -> Response:
        return Response(SW_KILL_SWITCH, media_type="application/javascript", headers={"Cache-Control": "no-store"})

    # -- items ----------------------------------------------------------------

    @app.get("/api/organizer/items")
    def list_items(
        q: str | None = None,
        root: int | None = None,
        folder: str | None = None,
        min_rating: int = Query(default=0, ge=0, le=5),
        has_moments: bool = False,
        mark: str | None = None,
        tag: list[str] = Query(default=[]),  # noqa: B008 - repeatable ?tag=
        sort: str = "date",
        seed: int = 0,
    ) -> dict[str, Any]:
        if sort not in SORTS:
            raise HTTPException(status_code=400, detail=f"sort must be one of {', '.join(SORTS)}")
        items = store.list_items(
            q=q,
            root_id=root,
            folder=folder,
            min_rating=min_rating,
            has_moments=has_moments,
            mark=mark,
            tags=tag,
            sort=sort,
            seed=seed,
        )
        return {"items": [public_item(i) for i in items]}

    @app.get("/api/organizer/items/{item_id}")
    def get_item(item_id: int) -> dict[str, Any]:
        return {"item": public_item(_item_or_404(item_id))}

    @app.put("/api/organizer/items/{item_id}/rating")
    def set_rating(item_id: int, body: RatingBody) -> dict[str, Any]:
        _item_or_404(item_id)
        store.set_rating(item_id, body.rating)
        ratings.submit(item_id)
        return {"ok": True, "item": public_item(_item_or_404(item_id))}

    @app.put("/api/organizer/items/{item_id}/thumbnail")
    def set_thumbnail(item_id: int, body: ThumbBody) -> dict[str, Any]:
        _item_or_404(item_id)
        with _thumb_watch(item_id):
            store.set_thumb(item_id, body.t)
        return {"ok": True, "moments": store.moments_for(item_id)}

    @app.get("/api/organizer/items/{item_id}/preview")
    def preview_meta(item_id: int) -> dict[str, Any]:
        item = _item_or_404(item_id)
        meta = read_preview_meta(media_dir, item["rel_path"], media_type=str(item["root_id"])) if item["preview_rev"] else None
        if meta is None or not preview_path(media_dir, item).exists():
            queue.prioritize([item_id])
            raise HTTPException(status_code=404, detail="preview not generated yet")
        return {"ok": True, "url": f"/organizer/preview/{item_id}?v={item['preview_rev']}", **meta}

    @app.get("/api/organizer/items/{item_id}/sprites")
    def sprite_meta(item_id: int) -> dict[str, Any]:
        """Scrub sprite sheet meta + image URL; 404 + high-priority job when missing."""
        item = _item_or_404(item_id)
        meta = read_sprite_meta(media_dir, item) if item["sprite_rev"] else None
        if meta is None or not sprite_path(media_dir, item).exists():
            queue.prioritize_sprite(item_id)
            raise HTTPException(status_code=404, detail="sprite not generated yet")
        return {"ok": True, "url": f"/organizer/sprite/{item_id}?v={item['sprite_rev']}", **meta}

    # -- tags -----------------------------------------------------------------

    @app.get("/api/organizer/tags")
    def tag_vocabulary() -> dict[str, Any]:
        return {"items": store.tag_vocabulary()}

    @app.post("/api/organizer/items/{item_id}/tags")
    def add_tag(item_id: int, body: TagBody) -> dict[str, Any]:
        _item_or_404(item_id)
        tags = store.add_manual_tag(item_id, body.name)
        if tags is None:
            raise HTTPException(status_code=400, detail="invalid tag or limit reached")
        return {"ok": True, "tags": tags}

    @app.delete("/api/organizer/items/{item_id}/tags")
    def remove_tag(item_id: int, name: str = Query(min_length=1)) -> dict[str, Any]:
        _item_or_404(item_id)
        return {"ok": True, "tags": store.remove_manual_tag(item_id, name) or []}

    @app.put("/api/organizer/items/{item_id}/tags/rating")
    def rate_tag(item_id: int, body: RateBody) -> dict[str, Any]:
        _item_or_404(item_id)
        tags = store.rate_tag(item_id, body.kind, body.name, body.pct())
        if tags is None:
            raise HTTPException(status_code=404, detail="tag not found on item")
        return {"ok": True, "tags": tags}

    # -- moments --------------------------------------------------------------

    @contextmanager
    def _thumb_watch(item_id: int):
        """Regenerate thumbnail when the thumb moment frame changed."""
        before = store.thumb_moment_t(item_id)
        yield
        if store.thumb_moment_t(item_id) != before:
            queue.regenerate_thumb(item_id)

    @app.get("/api/organizer/marks")
    def marks() -> dict[str, Any]:
        return {"items": store.mark_vocabulary()}

    @app.post("/api/organizer/items/{item_id}/moments")
    def add_moment(item_id: int, body: MomentBody) -> dict[str, Any]:
        _item_or_404(item_id)
        with _thumb_watch(item_id):
            moment = store.add_moment(
                item_id,
                body.t,
                body.note,
                marks=body.marks,
                is_thumb=body.is_thumb,
                is_intro=body.is_intro,
                length=body.length,
                merge_window=MERGE_WINDOW if body.merge else 0.0,
            )
        if moment is None:
            raise HTTPException(status_code=400, detail="could not add moment")
        merged = bool(moment.pop("merged", False))
        return {"ok": True, "moment": moment, "merged": merged, "moments": store.moments_for(item_id), "tags": store.tags_for(item_id)}

    @app.patch("/api/organizer/moments/{moment_id}")
    def patch_moment(moment_id: int, body: MomentPatch) -> dict[str, Any]:
        before = store.get_moment(moment_id)
        if before is None:
            raise HTTPException(status_code=404, detail="moment not found")
        with _thumb_watch(before["item_id"]):
            moment = store.update_moment(
                moment_id,
                note=body.note,
                marks=body.marks,
                is_thumb=body.is_thumb,
                t=body.t,
                length=body.length,
                is_intro=body.is_intro,
            )
        if moment is None:
            raise HTTPException(status_code=404, detail="moment not found")
        iid = moment["item_id"]
        return {"ok": True, "moment": moment, "moments": store.moments_for(iid), "tags": store.tags_for(iid)}

    @app.put("/api/organizer/moments/{moment_id}/marks/rating")
    def rate_mark(moment_id: int, body: RateBody) -> dict[str, Any]:
        if store.get_moment(moment_id) is None:
            raise HTTPException(status_code=404, detail="moment not found")
        moment = store.rate_mark(moment_id, body.name, body.pct())
        if moment is None:
            raise HTTPException(status_code=404, detail="mark not found on moment")
        iid = moment["item_id"]
        return {"ok": True, "moment": moment, "moments": store.moments_for(iid), "tags": store.tags_for(iid)}

    @app.delete("/api/organizer/moments/{moment_id}")
    def delete_moment(moment_id: int) -> dict[str, Any]:
        before = store.get_moment(moment_id)
        if before is None:
            raise HTTPException(status_code=404, detail="moment not found")
        with _thumb_watch(before["item_id"]):
            removed = store.delete_moment(moment_id)
        if removed is None:
            raise HTTPException(status_code=404, detail="moment not found")
        iid = removed["item_id"]
        return {"ok": True, "moments": store.moments_for(iid), "tags": store.tags_for(iid)}

    # -- media ----------------------------------------------------------------

    @app.get("/organizer/thumb/{item_id}")
    def thumb(item_id: int) -> FileResponse:
        item = _item_or_404(item_id)
        path = thumb_path(media_dir, item)
        if not item["thumb_rev"] or not path.exists():
            queue.prioritize([item_id])
            raise HTTPException(status_code=404, detail="not generated yet")
        return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": _IMMUTABLE})

    @app.get("/organizer/preview/{item_id}")
    def preview(item_id: int) -> FileResponse:
        item = _item_or_404(item_id)
        path = preview_path(media_dir, item)
        if not item["preview_rev"] or not path.exists():
            queue.prioritize([item_id])
            raise HTTPException(status_code=404, detail="not generated yet")
        return FileResponse(path, media_type="video/mp4", headers={"Cache-Control": _IMMUTABLE})

    @app.get("/organizer/sprite/{item_id}")
    def sprite(item_id: int) -> FileResponse:
        item = _item_or_404(item_id)
        path = sprite_path(media_dir, item)
        if not item["sprite_rev"] or not path.exists():
            queue.prioritize_sprite(item_id)
            raise HTTPException(status_code=404, detail="not generated yet")
        return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": _IMMUTABLE})

    @app.get("/organizer/stream/{item_id}")
    def stream(item_id: int):
        item = _item_or_404(item_id)
        source = Path(item["root_path"]) / item["rel_path"]
        if not source.is_file():
            raise HTTPException(status_code=404, detail="file unavailable")
        return build_video_response(source, media_dir, item["rel_path"], media_type=str(item["root_id"]), cache=False)

    @app.post("/api/organizer/prioritize")
    def prioritize(body: IdsBody) -> dict[str, Any]:
        queue.prioritize(body.ids)
        return {"ok": True, "pending": queue.pending}

    # -- roots / folders / status ---------------------------------------------

    @app.get("/api/organizer/roots")
    def list_roots() -> dict[str, Any]:
        roots = store.list_roots()
        for r in roots:
            r["available"] = Path(r["path"]).is_dir()
        return {"items": roots}

    @app.post("/api/organizer/roots")
    def add_root(body: RootBody) -> dict[str, Any]:
        raw = body.path.strip().strip('"')
        path = Path(raw).expanduser()
        if not raw or not path.is_dir():
            raise HTTPException(status_code=400, detail="Ordner existiert nicht")
        root = store.add_root(path, source="ui")
        if root is None:
            raise HTTPException(status_code=500, detail="Ordner konnte nicht gespeichert werden")
        scanner.scan()
        return {"ok": True, "root": root}

    @app.delete("/api/organizer/roots/{root_id}")
    def remove_root(root_id: int) -> dict[str, Any]:
        if not store.remove_root(root_id):
            raise HTTPException(status_code=404, detail="root not found")
        return {"ok": True}

    @app.get("/api/organizer/folders")
    def folders() -> dict[str, Any]:
        return {"items": store.folders()}

    @app.post("/api/organizer/scan")
    def rescan() -> dict[str, Any]:
        scanner.scan()
        return {"ok": True}

    @app.get("/api/organizer/status")
    def status() -> dict[str, Any]:
        current = queue.current
        return {
            "scanning": scanner.running,
            "scan": scanner.progress,
            "last_scan": scanner.last_scan,
            "queue": {"pending": queue.pending, "current": list(current) if current else None, "done": queue.done},
            "counts": store.counts(),
        }

    return app
