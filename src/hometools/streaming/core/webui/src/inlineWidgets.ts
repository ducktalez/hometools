/** Star rating widget of a track row (rating column / edit tools area). */

/** `editable` = clickable stars; otherwise display only. */
export function inlineRatingHtml(rating: number | undefined, editable: boolean, icFilled: string, icEmpty: string): string {
  const rounded = Math.round(rating || 0);
  const tag = editable ? "button" : "span";
  let html = '<span class="track-inline-rating' + (editable ? "" : " is-static") + '">';
  for (let i = 1; i <= 5; i++) {
    const on = i <= rounded;
    html +=
      "<" + tag + (editable ? ' type="button"' : "") + ' class="track-inline-rating-star' + (on ? " active" : "") + '" data-star="' + i + '"' +
      (editable ? ' title="' + i + (i === 1 ? " Stern" : " Sterne") + '"' : "") + ">" +
      (on ? icFilled : icEmpty) + "</" + tag + ">";
  }
  return html + "</span>";
}
