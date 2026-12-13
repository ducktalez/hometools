/** Folder (root) management dialog: list, add by server path, remove, rescan. */
import { api, type Root } from "./api";
import { esc, type Icons } from "./format";

export interface RootsDialog {
  open(): void;
  destroy(): void;
}

export function rootsListHtml(roots: Root[], icons: Icons): string {
  if (!roots.length) return '<p class="org-empty">Noch keine Ordner. Pfad auf dem Server eingeben:</p>';
  return (
    '<ul class="org-roots">' +
    roots
      .map(
        (r) =>
          '<li data-root="' +
          r.id +
          '"' +
          (r.available ? "" : ' class="offline"') +
          ">" +
          icons.folder +
          '<span class="org-root-path" title="' +
          esc(r.path) +
          '">' +
          esc(r.path) +
          "</span>" +
          '<span class="org-root-count">' +
          r.count +
          (r.available ? "" : " · offline") +
          (r.source === "cli" ? " · CLI" : "") +
          "</span>" +
          '<button type="button" class="org-btn org-root-del" title="Entfernen">' +
          icons.trash +
          "</button></li>"
      )
      .join("") +
    "</ul>"
  );
}

export function createRootsDialog(host: HTMLElement, icons: Icons, onChanged: () => void): RootsDialog {
  host.insertAdjacentHTML(
    "beforeend",
    '<dialog class="org-dialog">' +
      '<div class="org-dialog-head"><h2>Ordner</h2>' +
      '<button type="button" class="org-btn org-dlg-scan" title="Neu scannen">' +
      icons.refresh +
      "</button>" +
      '<button type="button" class="org-btn org-dlg-close" title="Schließen">' +
      icons.close +
      "</button></div>" +
      '<div class="org-dlg-list"></div>' +
      '<form class="org-dlg-add"><input name="path" placeholder="z. B. D:\\Videos\\Urlaub" autocomplete="off">' +
      '<button type="submit" class="org-btn org-primary">' +
      icons.plus +
      "<span>Hinzufügen</span></button></form>" +
      '<p class="org-dlg-msg"></p>' +
      "</dialog>"
  );
  const dlg = host.querySelector<HTMLDialogElement>(".org-dialog") as HTMLDialogElement;
  const list = dlg.querySelector<HTMLElement>(".org-dlg-list") as HTMLElement;
  const form = dlg.querySelector<HTMLFormElement>(".org-dlg-add") as HTMLFormElement;
  const msg = dlg.querySelector<HTMLElement>(".org-dlg-msg") as HTMLElement;

  async function refresh(): Promise<void> {
    try {
      list.innerHTML = rootsListHtml(await api.roots(), icons);
    } catch (err) {
      msg.textContent = "Fehler: " + (err as Error).message;
    }
  }

  async function onSubmit(e: Event): Promise<void> {
    e.preventDefault();
    const input = form.elements.namedItem("path") as HTMLInputElement;
    const path = input.value.trim();
    if (!path) return;
    try {
      await api.addRoot(path);
      input.value = "";
      msg.textContent = "Hinzugefügt, Scan läuft.";
      await refresh();
      onChanged();
    } catch (err) {
      msg.textContent = (err as Error).message;
    }
  }

  function onSubmitSync(e: Event): void {
    void onSubmit(e);
  }

  function onClick(e: Event): void {
    const t = e.target as HTMLElement;
    if (t === dlg || t.closest(".org-dlg-close")) {
      dlg.close();
      return;
    }
    if (t.closest(".org-dlg-scan")) {
      void api.scan().then(() => (msg.textContent = "Scan gestartet."));
      return;
    }
    const del = t.closest<HTMLElement>(".org-root-del");
    const li = del && del.closest<HTMLElement>("[data-root]");
    if (li) {
      if (!confirm("Ordner aus dem Organizer entfernen? (Dateien bleiben unberührt; Bewertungen/Momente dieses Ordners gehen verloren)")) return;
      void api
        .removeRoot(Number(li.dataset.root))
        .then(refresh)
        .then(onChanged)
        .catch((err: Error) => (msg.textContent = err.message));
    }
  }

  form.addEventListener("submit", onSubmitSync);
  dlg.addEventListener("click", onClick);

  return {
    open() {
      msg.textContent = "";
      void refresh();
      dlg.showModal();
    },
    destroy() {
      form.removeEventListener("submit", onSubmitSync);
      dlg.removeEventListener("click", onClick);
      dlg.remove();
    },
  };
}
