/**
 * Player-bar actions + BPM-adjust menu markup.
 * and
 */

type Esc = (s: unknown) => string;

export function playerBarActionsHtml(t: CatalogItem, esc: Esc, icDots: string): string {
  return (
    '<button class="player-bar-kebab-btn" id="player-bar-kebab" ' +
    'data-relative-path="' + esc(t.relative_path || "") + '" ' +
    'data-title="' + esc(t.title || "") + '" ' +
    'title="Mehr Optionen">' + icDots + "</button>"
  );
}

export interface BpmMenuIcons {
  chevronsDown: string;
  refresh: string;
  chevronsUp: string;
}

export function bpmAdjustMenuHtml(curBpm: number, ic: BpmMenuIcons): string {
  const has = curBpm > 0;
  const dis = has ? "" : " disabled";
  return (
    '<div class="bpm-adjust-current">' + (has ? Math.round(curBpm) + " BPM" : "BPM unbekannt") + "</div>" +
    '<div class="bpm-adjust-actions">' +
    '<button type="button" class="bpm-adjust-btn" data-action="slower"' + dis +
    ' title="Wert halbieren \u2014 falls doppelt so schnell erkannt wurde">' + ic.chevronsDown + "<span>Langsamer</span></button>" +
    '<button type="button" class="bpm-adjust-btn" data-action="reload" title="BPM neu berechnen">' +
    ic.refresh + "<span>Neu berechnen</span></button>" +
    '<button type="button" class="bpm-adjust-btn" data-action="faster"' + dis +
    ' title="Wert verdoppeln \u2014 falls halb so schnell erkannt wurde">' + ic.chevronsUp + "<span>Schneller</span></button>" +
    "</div>" +
    '<div class="bpm-adjust-manual">' +
    '<input type="number" class="bpm-adjust-input" min="0" max="400" step="1" inputmode="numeric" ' +
    'value="' + (has ? Math.round(curBpm) : "") + '" placeholder="BPM manuell">' +
    '<button type="button" class="bpm-adjust-apply">\u00dcbernehmen</button>' +
    "</div>"
  );
}

