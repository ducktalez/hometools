/** Channel now/next rendering — pure helpers (DOM-free, unit-tested). */

export interface ChannelEntry {
  id: number;
  title: string;
  library: string;
  start: number;
  end: number;
  duration: number;
  position?: number;
}

export interface ChannelNow {
  name: string;
  time: number;
  now: ChannelEntry | null;
  items: ChannelEntry[];
}

export function escHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

export function fmtClock(epochSeconds: number): string {
  const d = new Date(epochSeconds * 1000);
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

export function progressPercent(entry: ChannelEntry | null): number {
  if (!entry || !entry.duration || entry.position === undefined) return 0;
  return Math.max(0, Math.min(100, (entry.position / entry.duration) * 100));
}

export function renderNowHtml(data: ChannelNow): string {
  if (!data.now) return '<div class="ch-label">Jetzt</div><div class="ch-now-title">Programm wird geplant …</div>';
  const pct = progressPercent(data.now).toFixed(1);
  return (
    '<div class="ch-label">Jetzt · bis ' + fmtClock(data.now.end) + "</div>" +
    '<div class="ch-now-title">' + escHtml(data.now.title) + "</div>" +
    '<div class="ch-progress"><div style="width:' + pct + '%"></div></div>'
  );
}

export function renderNextHtml(items: ChannelEntry[]): string {
  return items
    .map((e) => '<li><time>' + fmtClock(e.start) + "</time><span>" + escHtml(e.title) + "</span></li>")
    .join("");
}

/** Delay until next EPG poll: item end (+0.5 s) if sooner than `maxMs`, else `maxMs`. */
export function nextRefreshDelayMs(data: ChannelNow | null, maxMs: number): number {
  if (!data || !data.now) return maxMs;
  const untilEnd = (data.now.end - data.time) * 1000 + 500;
  return Math.max(1000, Math.min(maxMs, untilEnd));
}
