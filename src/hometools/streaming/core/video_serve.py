"""Shared video stream response logic (direct / faststart / remux / live).

Used by video server and organizer.  Decision order:

1. MP4 without faststart: cached ``-c copy +faststart`` copy (Range-capable).
2. Non-native container / codec: cached remux (copy sync, transcode in
   background) else live fragmented-MP4 pipe.
3. Native with faststart: serve file directly.

Cache layout: ``<cache_dir>/<media_type>/<relative_path><suffix>``.

``cache=False`` (organizer): never write full video copies — original
served directly (browser Range-seeks to moov), non-native via live pipe.
"""

from __future__ import annotations

import logging
import mimetypes
from pathlib import Path

from fastapi.responses import FileResponse, StreamingResponse

logger = logging.getLogger(__name__)


def _live_remux_response(file_path: Path) -> StreamingResponse:
    from hometools.streaming.core.remux import remux_stream

    return StreamingResponse(
        remux_stream(file_path),
        media_type="video/mp4",
        headers={
            "Content-Disposition": f'inline; filename="{file_path.stem}.mp4"',
            "Cache-Control": "no-store",
        },
    )


def build_video_response(
    file_path: Path,
    cache_dir: Path,
    relative_path: str,
    *,
    media_type: str = "video",
    cache: bool = True,
) -> FileResponse | StreamingResponse:
    """Return best browser-playable response for *file_path*.

    iOS Safari needs HTTP Range (``FileResponse``); live pipe is last resort.
    """
    if not cache:
        from hometools.streaming.core.remux import needs_remux

        if needs_remux(file_path):
            logger.info("stream — remuxing %s live (no cache)", file_path.name)
            return _live_remux_response(file_path)
        mime = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
        return FileResponse(file_path, media_type=mime, filename=file_path.name)

    from hometools.streaming.core.remux import (
        can_copy_codecs,
        ensure_faststart_cache,
        ensure_remux_cache,
        get_faststart_cache_path,
        get_remux_cache_path,
        has_faststart,
        needs_remux,
        start_background_remux,
    )

    if not needs_remux(file_path) and not has_faststart(file_path):
        logger.info("stream — %s lacks fast-start, using shadow-cache faststart copy", file_path.name)
        cached = get_faststart_cache_path(cache_dir, relative_path, media_type=media_type)
        try:
            fresh = cached.exists() and cached.stat().st_mtime >= file_path.stat().st_mtime
        except OSError:
            fresh = False
        if not fresh:
            # ffmpeg -c copy: seconds, ok to block
            cached = ensure_faststart_cache(file_path, cache_dir, relative_path, media_type=media_type)
        if cached is not None and cached.exists():
            return FileResponse(cached, media_type="video/mp4", filename=file_path.name)
        logger.warning("stream — faststart cache failed for %s, falling back to live pipe", file_path.name)
        return _live_remux_response(file_path)

    if needs_remux(file_path):
        cached = get_remux_cache_path(cache_dir, relative_path, media_type=media_type)
        try:
            cache_fresh = cached.exists() and cached.stat().st_mtime >= file_path.stat().st_mtime
        except OSError:
            cache_fresh = False
        if cache_fresh:
            return FileResponse(cached, media_type="video/mp4", filename=file_path.stem + ".mp4")

        copyable = can_copy_codecs(file_path)
        if copyable:
            logger.info("stream — building copy-remux cache for %s", file_path.name)
            out = ensure_remux_cache(file_path, cache_dir, relative_path, copy=True, media_type=media_type)
            if out is not None and out.exists():
                return FileResponse(out, media_type="video/mp4", filename=file_path.stem + ".mp4")

        # Transcode too slow for request: warm cache in background, live pipe now.
        start_background_remux(file_path, cache_dir, relative_path, copy=False if not copyable else None, media_type=media_type)
        logger.info("stream — remuxing %s live (cache warming in background)", file_path.name)
        return _live_remux_response(file_path)

    mime = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    return FileResponse(file_path, media_type=mime, filename=file_path.name)
