/** Channel (TV) page — live HLS player (TV-style controls, no seek bar) + now/next. */
import "./channel.css";
import Hls from "hls.js/light";
import { nextRefreshDelayMs, renderNextHtml, renderNowHtml, type ChannelNow } from "./epg";

interface ChannelConfig {
  name: string;
  playlist: string;
  api: string;
}

const EPG_INTERVAL_MS = 15000;
const VOLUME_KEY = "ht-channel-volume";
const BEHIND_LIVE_S = 12;

function readConfig(): ChannelConfig {
  const el = document.getElementById("ch-config");
  return JSON.parse(el?.textContent || "{}") as ChannelConfig;
}

const cfg = readConfig();
const player = document.getElementById("ch-player") as HTMLElement;
const video = document.getElementById("ch-video") as HTMLVideoElement;
const statusEl = document.getElementById("ch-status");
const startBtn = document.getElementById("ch-start") as HTMLButtonElement;
const liveBtn = document.getElementById("ch-live") as HTMLButtonElement;
const muteBtn = document.getElementById("ch-mute") as HTMLButtonElement;
const volumeEl = document.getElementById("ch-volume") as HTMLInputElement;
const fullscreenBtn = document.getElementById("ch-fullscreen") as HTMLButtonElement;
const playlistUrl = new URL(cfg.playlist, location.href).href;
let hls: Hls | null = null;

function setStatus(text: string): void {
  if (statusEl) statusEl.textContent = text;
}

function syncMuteUi(): void {
  const muted = video.muted || video.volume === 0;
  muteBtn.dataset.muted = muted ? "1" : "0";
  volumeEl.value = String(muted ? 0 : video.volume);
}

function liveEdge(): number | null {
  if (hls && hls.liveSyncPosition) return hls.liveSyncPosition;
  if (video.seekable.length) return video.seekable.end(video.seekable.length - 1) - 6;
  return null;
}

function syncLiveUi(): void {
  const edge = liveEdge();
  const behind = edge !== null && edge - video.currentTime > BEHIND_LIVE_S;
  liveBtn.classList.toggle("is-behind", behind || video.paused);
}

function goLive(): void {
  const edge = liveEdge();
  if (edge !== null) video.currentTime = edge;
  tryPlay();
}

function tryPlay(): void {
  video.play().then(
    () => {
      startBtn.hidden = true;
    },
    () => {
      // Autoplay with sound blocked: start muted (TV picture first), unmute on click.
      video.muted = true;
      syncMuteUi();
      video.play().then(
        () => {
          startBtn.hidden = true;
        },
        () => {
          startBtn.hidden = false;
        },
      );
    },
  );
}

function startHls(): void {
  if (hls) hls.destroy();
  const retry = { maxNumRetry: 20, retryDelayMs: 1000, maxRetryDelayMs: 8000 };
  hls = new Hls({
    liveSyncDurationCount: 3,
    liveMaxLatencyDurationCount: 8,
    maxLiveSyncPlaybackRate: 1.1,
    backBufferLength: 30,
    manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 40000, maxLoadTimeMs: 45000, timeoutRetry: retry, errorRetry: retry } },
    playlistLoadPolicy: { default: { maxTimeToFirstByteMs: 30000, maxLoadTimeMs: 35000, timeoutRetry: retry, errorRetry: retry } },
  });
  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    setStatus("");
    tryPlay();
  });
  hls.on(Hls.Events.ERROR, (_evt, data) => {
    if (!data.fatal || !hls) return;
    if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
      hls.recoverMediaError();
      return;
    }
    setStatus("Verbindung unterbrochen – neuer Versuch …");
    window.setTimeout(startHls, 3000);
  });
  hls.loadSource(playlistUrl);
  hls.attachMedia(video);
}

function startPlayer(): void {
  setStatus("Sender wird eingeschaltet …");
  if (Hls.isSupported()) {
    startHls();
  } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
    video.src = playlistUrl;
    video.addEventListener(
      "loadedmetadata",
      () => {
        setStatus("");
        tryPlay();
      },
      { once: true },
    );
  } else {
    setStatus("Browser unterstützt kein HLS – Stream-URL in VLC öffnen.");
  }
}

function playbackEpoch(): number | null {
  const date = hls?.playingDate;
  return date ? date.getTime() / 1000 : null;
}

async function refreshEpg(): Promise<void> {
  let data: ChannelNow | null = null;
  try {
    const t = playbackEpoch();
    const url = cfg.api + (t ? "?t=" + t.toFixed(1) : "");
    const res = await fetch(url, { cache: "no-store" });
    if (res.ok) {
      data = (await res.json()) as ChannelNow;
      const nowEl = document.getElementById("ch-now");
      const nextEl = document.getElementById("ch-next");
      if (nowEl) nowEl.innerHTML = renderNowHtml(data);
      if (nextEl) nextEl.innerHTML = data.items.length ? '<li class="ch-label">Danach</li>' + renderNextHtml(data.items.slice(0, 6)) : "";
    }
  } catch {
    /* offline — keep last state */
  }
  window.setTimeout(() => void refreshEpg(), nextRefreshDelayMs(data, EPG_INTERVAL_MS));
}

function toggleMute(): void {
  if (video.muted || video.volume === 0) {
    video.muted = false;
    if (video.volume === 0) video.volume = 1;
  } else {
    video.muted = true;
  }
  if (video.paused) tryPlay();
}

function toggleFullscreen(): void {
  if (document.fullscreenElement) {
    void document.exitFullscreen();
  } else if (player.requestFullscreen) {
    void player.requestFullscreen();
  }
}

function restoreVolume(): void {
  const stored = Number(localStorage.getItem(VOLUME_KEY));
  if (stored > 0 && stored <= 1) video.volume = stored;
  syncMuteUi();
}

const urlEl = document.getElementById("ch-url");
if (urlEl) urlEl.textContent = playlistUrl;
startBtn.addEventListener("click", () => {
  video.muted = false;
  goLive();
});
liveBtn.addEventListener("click", goLive);
muteBtn.addEventListener("click", toggleMute);
volumeEl.addEventListener("input", () => {
  video.volume = Number(volumeEl.value);
  video.muted = video.volume === 0;
});
fullscreenBtn.addEventListener("click", toggleFullscreen);
video.addEventListener("dblclick", toggleFullscreen);
video.addEventListener("volumechange", () => {
  syncMuteUi();
  if (!video.muted && video.volume > 0) localStorage.setItem(VOLUME_KEY, String(video.volume));
});
video.addEventListener("timeupdate", syncLiveUi);
video.addEventListener("pause", syncLiveUi);
video.addEventListener("playing", () => {
  setStatus("");
  syncLiveUi();
});
video.addEventListener("waiting", () => setStatus("Puffern …"));
document.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === "f") toggleFullscreen();
  else if (e.key === "m") toggleMute();
});

restoreVolume();
startPlayer();
void refreshEpg();
