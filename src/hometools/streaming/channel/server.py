"""Channel (TV) FastAPI server — continuous live stream from own library.

Endpoints: ``/`` (player page), ``/live.m3u8`` (live playlist, also for
VLC/TV), ``/seg/{session}/{name}``, ``/api/channel/now``, ``/sw.js``
(service-worker kill switch), ``/health``.
"""

from __future__ import annotations

import html
import json
import logging
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from hometools.config import (
    get_audio_library_dir,
    get_channel_config_file,
    get_channel_encoder,
    get_channel_idle_timeout,
    get_channel_resolution,
    get_channel_state_dir,
    get_video_library_dir,
)
from hometools.streaming.channel.encoder import OutputFormat
from hometools.streaming.channel.playout import Playout, purge_live_root
from hometools.streaming.channel.probe import ProbeCache
from hometools.streaming.channel.program import load_config
from hometools.streaming.channel.timeline import Timeline
from hometools.streaming.core.server_utils import (
    SVG_FULLSCREEN,
    SVG_MUTED,
    SVG_PLAY,
    SVG_VOLUME,
    get_channel_bundle_tags,
    mount_static_assets,
)

logger = logging.getLogger(__name__)

_PLAYLIST_WAIT = 25.0
_PLANNER_INTERVAL = 60.0
_HLS_MIME = "application/vnd.apple.mpegurl"

# Stale service workers (other hometools servers on same origin) intercept
# requests; this one replaces them, unregisters itself and reloads clients.
SW_KILL_SWITCH = """self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await self.registration.unregister();
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach((c) => c.navigate(c.url));
  })());
});
"""


def render_channel_page(name: str) -> str:
    css, script = get_channel_bundle_tags()
    config = json.dumps({"name": name, "playlist": "/live.m3u8", "api": "/api/channel/now"})
    safe_name = html.escape(name)
    missing = "" if script else '<p class="ch-error">Web-UI nicht gebaut: npm run build in streaming/core/webui</p>'
    return f"""<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0f1115">
  <link rel="icon" href="data:,">
  <title>{safe_name}</title>
  {css}
</head>
<body class="ch-body">
  <main class="ch-main">
    <header class="ch-header">
      <h1 class="ch-title">{safe_name}</h1>
    </header>
    <div id="ch-player" class="ch-player">
      <video id="ch-video" playsinline></video>
      <button id="ch-start" class="ch-start" type="button" aria-label="Einschalten" hidden>{SVG_PLAY}</button>
      <div class="ch-bar">
        <button id="ch-live" class="ch-live" type="button" title="Zum Live-Bild springen">LIVE</button>
        <span id="ch-status" class="ch-status"></span>
        <button id="ch-mute" class="ch-icon" type="button" aria-label="Ton an/aus" data-muted="0">
          <span class="ic-on">{SVG_VOLUME}</span><span class="ic-off">{SVG_MUTED}</span>
        </button>
        <input id="ch-volume" class="ch-volume" type="range" min="0" max="1" step="0.05" value="1" aria-label="Lautstärke">
        <button id="ch-fullscreen" class="ch-icon" type="button" aria-label="Vollbild">{SVG_FULLSCREEN}</button>
      </div>
    </div>
    <section class="ch-info">
      <div id="ch-now" class="ch-now"></div>
      <ol id="ch-next" class="ch-next"></ol>
      <p class="ch-hint">Stream-URL für VLC/TV: <code id="ch-url"></code></p>
    </section>
    {missing}
  </main>
  <script id="ch-config" type="application/json">{html.escape(config, quote=False)}</script>
  {script}
</body>
</html>"""


def create_app(
    *,
    config_file: Path | None = None,
    video_dir: Path | None = None,
    audio_dir: Path | None = None,
    state_dir: Path | None = None,
) -> Any:
    from fastapi import FastAPI, HTTPException, Query
    from fastapi.concurrency import run_in_threadpool
    from fastapi.responses import FileResponse, HTMLResponse, Response

    config = load_config(config_file or get_channel_config_file())
    state = (state_dir or get_channel_state_dir()).expanduser()
    library_dirs = {
        "video": (video_dir or get_video_library_dir()).expanduser(),
        "audio": (audio_dir or get_audio_library_dir()).expanduser(),
    }
    probes = ProbeCache(state / "probe_cache.json")
    timeline = Timeline(config, library_dirs, state / "timeline.json", probes)
    live_root = state / "live"
    width, height = get_channel_resolution()
    playout = Playout(
        timeline,
        probes,
        live_root,
        encoder=get_channel_encoder(),
        fmt=OutputFormat(width=width, height=height),
        idle_timeout=float(get_channel_idle_timeout()),
    )
    planner_stop = threading.Event()

    def _planner() -> None:
        while not planner_stop.is_set():
            try:
                timeline.ensure(time.time())
            except Exception:
                logger.exception("Channel planner failed")
            planner_stop.wait(_PLANNER_INTERVAL)

    @asynccontextmanager
    async def lifespan(_app):
        purge_live_root(live_root)
        threading.Thread(target=_planner, name="channel-planner", daemon=True).start()
        logger.info(
            "Channel '%s' ready: sources=%d video=%s audio=%s",
            config.name,
            len(config.sources),
            library_dirs["video"],
            library_dirs["audio"],
        )
        yield
        planner_stop.set()
        playout.stop()
        probes.save()

    app = FastAPI(title="hometools channel", lifespan=lifespan)
    mount_static_assets(app)

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {"status": "ok", "server": "channel", "live": playout.active}

    @app.get("/", response_class=HTMLResponse)
    def home() -> HTMLResponse:
        return HTMLResponse(render_channel_page(config.name))

    @app.get("/sw.js")
    def service_worker_kill_switch() -> Response:
        return Response(SW_KILL_SWITCH, media_type="application/javascript", headers={"Cache-Control": "no-store"})

    @app.get("/live.m3u8")
    async def live_playlist() -> Response:
        playout.touch()
        text = await run_in_threadpool(playout.wait_playlist, _PLAYLIST_WAIT)
        if text is None:
            return Response("stream starting", status_code=503, headers={"Retry-After": "2", "Cache-Control": "no-store"})
        return Response(text, media_type=_HLS_MIME, headers={"Cache-Control": "no-store"})

    @app.get("/seg/{session}/{name}")
    def segment(session: str, name: str) -> FileResponse:
        path = playout.segment_file(session, name)
        if path is None:
            raise HTTPException(status_code=404)
        return FileResponse(path, media_type="video/mp2t", headers={"Cache-Control": "public, max-age=600"})

    @app.get("/api/channel/now")
    def now_playing(t: float | None = Query(default=None)) -> dict[str, Any]:
        now = time.time()
        at = t if t is not None and abs(t - now) < 3600 else now
        current = playout.program_at(at)
        payload: dict[str, Any] = {"name": config.name, "time": at, "now": None, "items": []}
        current_id = 0
        if current is not None:
            entry, position = current
            current_id = entry.id
            payload["now"] = {**entry.to_api(), "position": max(0.0, min(entry.duration, position))}
        payload["items"] = [e.to_api() for e in timeline.upcoming(at, 11) if e.id > current_id][:10]
        return payload

    return app
