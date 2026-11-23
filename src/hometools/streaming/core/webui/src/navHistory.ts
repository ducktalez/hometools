/**
 * Header history buttons (back/forward next to home).
 * Router stamps every history entry with `_i` (position); max position kept in
 * sessionStorage so forward availability survives reload. Buttons always
 * visible, disabled (greyed) when the direction is not possible.
 */

export const NAV_EVENT = "ht-nav";
const MAX_KEY = "ht-nav-max";

export function navIndex(): number {
  try {
    const i = history.state && history.state._i;
    return typeof i === "number" && i >= 0 ? i : 0;
  } catch {
    return 0;
  }
}

export function navMax(): number {
  try {
    const n = parseInt(sessionStorage.getItem(MAX_KEY) || "0", 10);
    return isNaN(n) || n < 0 ? 0 : n;
  } catch {
    return 0;
  }
}

export function setNavMax(n: number): void {
  try {
    sessionStorage.setItem(MAX_KEY, String(n));
  } catch {
    /* private mode */
  }
}

export function canGoBack(): boolean {
  return navIndex() > 0;
}

export function canGoForward(): boolean {
  return navIndex() < navMax();
}

export function notifyNavChange(): void {
  try {
    window.dispatchEvent(new Event(NAV_EVENT));
  } catch {
    /* no DOM */
  }
}

/** Wire buttons; returns cleanup. */
export function initNavButtons(back: HTMLElement | null, fwd: HTMLElement | null): () => void {
  if (!back || !fwd) return () => {};
  const sync = (): void => {
    (back as HTMLButtonElement).disabled = !canGoBack();
    (fwd as HTMLButtonElement).disabled = !canGoForward();
  };
  const onBack = (): void => history.back();
  const onFwd = (): void => history.forward();
  back.addEventListener("click", onBack);
  fwd.addEventListener("click", onFwd);
  window.addEventListener(NAV_EVENT, sync);
  window.addEventListener("popstate", sync);
  sync();
  return () => {
    back.removeEventListener("click", onBack);
    fwd.removeEventListener("click", onFwd);
    window.removeEventListener(NAV_EVENT, sync);
    window.removeEventListener("popstate", sync);
  };
}
