/**
 * Core moment editor panel: start time (seek), span length + "Ende hier",
 * flag buttons (thumbnail / intro per capability), marks pills (+ scene
 * stars when `actions.rateMark` set) + input (datalist autocomplete), note,
 * delete. Opens on moment creation.
 * Markup via `editorHtml()`, behaviour via `createMomentEditor(el, opts)`.
 */
import { esc, fmtTime, type Icons } from "../time";
import { pctToStars, starBarHtml } from "../../tags";
import {
  INTRO_LABEL,
  MARK_RATING_DEFAULT,
  THUMB_LABEL,
  lengthLabel,
  markRating,
  mergeMarks,
  parseMarks,
  spanLen,
  type MomentActions,
  type MomentLike,
} from "./model";

export interface EditorCaps {
  thumb?: boolean;
  intro?: boolean;
}

function btn(cls: string, icon: string, label: string, text = ""): string {
  return '<button type="button" class="ht-pl-btn ' + cls + '" aria-label="' + label + '" title="' + label + '">' + icon + text + "</button>";
}

export function editorHtml(icons: Icons, caps: EditorCaps = {}, listId = "ht-mom-marks-dl"): string {
  return (
    '<div class="ht-mom-ed" hidden>' +
    '<div class="ht-mom-ed-head">' +
    '<button type="button" class="ht-mom-ed-t" title="Zum Start springen"></button>' +
    '<span class="ht-mom-ed-len"></span>' +
    btn("ht-mom-ed-end", "", "Ende auf aktuelle Zeit setzen (Länge)", "<span>Ende hier</span>") +
    (caps.thumb ? btn("ht-mom-ed-thumb", icons.image || "", "Als Thumbnail setzen (genau 1 pro Video)", "<span>" + THUMB_LABEL + "</span>") : "") +
    (caps.intro ? btn("ht-mom-ed-intro", icons.skipIntro || "", "Als Intro markieren (wird übersprungen)", "<span>" + INTRO_LABEL + "</span>") : "") +
    '<span class="ht-pl-spacer"></span>' +
    btn("ht-mom-ed-del", icons.trash || "", "Moment löschen") +
    btn("ht-mom-ed-close", icons.close || "", "Editor schließen (Esc)") +
    "</div>" +
    '<div class="ht-mom-ed-marks"><span class="ht-mom-ed-pills"></span>' +
    '<input type="text" class="ht-mom-ed-input" list="' +
    listId +
    '" maxlength="200" autocomplete="off" ' +
    'placeholder="Marke + Enter (z.B. Explosion, Schuss)" aria-label="Marken"></div>' +
    '<input type="text" class="ht-mom-ed-note" maxlength="500" placeholder="Kommentar (optional)" aria-label="Kommentar">' +
    '<datalist id="' +
    listId +
    '"></datalist>' +
    "</div>"
  );
}

export interface EditorOpts<M extends MomentLike> {
  icons: Icons;
  actions: MomentActions;
  moment(id: number): M | null;
  /** Current playback time ("Ende hier"). */
  now(): number;
  /** Focus target after close when focus was inside editor. */
  focusBack?(): void;
  /** Editor opened/closed (chip state, layout). */
  onState?(id: number | null): void;
}

export interface MomentEditor {
  open(id: number, focus?: boolean): void;
  close(): void;
  render(): void;
  editing(): number | null;
  setVocab(names: string[]): void;
  destroy(): void;
}

export function createMomentEditor<M extends MomentLike>(el: HTMLElement, opts: EditorOpts<M>): MomentEditor {
  const q = <T extends HTMLElement>(sel: string) => el.querySelector<T>(sel);
  const edTime = q<HTMLButtonElement>(".ht-mom-ed-t") as HTMLButtonElement;
  const edLen = q(".ht-mom-ed-len") as HTMLElement;
  const edThumb = q<HTMLButtonElement>(".ht-mom-ed-thumb");
  const edIntro = q<HTMLButtonElement>(".ht-mom-ed-intro");
  const edPills = q(".ht-mom-ed-pills") as HTMLElement;
  const edInput = q<HTMLInputElement>(".ht-mom-ed-input") as HTMLInputElement;
  const edNote = q<HTMLInputElement>(".ht-mom-ed-note") as HTMLInputElement;
  const datalist = q("datalist") as HTMLElement;
  let mid: number | null = null;

  const editing = (): M | null => (mid === null ? null : opts.moment(mid));

  function render(): void {
    const m = editing();
    if (!m) {
      if (mid !== null) close();
      return;
    }
    el.hidden = false;
    edTime.textContent = fmtTime(m.t) || "0:00";
    edTime.dataset.t = String(m.t);
    edLen.textContent = lengthLabel(m);
    if (edThumb) {
      edThumb.classList.toggle("on", !!m.is_thumb);
      edThumb.title = m.is_thumb ? "Thumbnail dieses Videos (anderen Moment wählen zum Wechseln)" : "Als Thumbnail setzen (genau 1 pro Video)";
    }
    if (edIntro) {
      edIntro.classList.toggle("on", !!m.is_intro);
      edIntro.title = m.is_intro
        ? spanLen(m)
          ? "Intro (wird übersprungen) - Klick entfernt Markierung"
          : "Intro ohne Länge - rechten Pin ziehen oder 'Ende hier'"
        : "Als Intro markieren (wird übersprungen, max. 1 pro Video)";
    }
    const rate = !!opts.actions.rateMark;
    edPills.innerHTML = (m.marks || [])
      .map((name, i) => {
        const own = markRating(m, name);
        const stars = rate
          ? starBarHtml(pctToStars(own === null ? MARK_RATING_DEFAULT : own), opts.icons, "ht-mom-star", {
              dim: own === null,
              label: own === null ? "Szene bewerten (Standard 3/5)" : "Gleichen Stern erneut: zurücksetzen",
            })
          : "";
        return (
          '<span class="ht-mom-pill-tag" data-i="' +
          i +
          '">' +
          esc(name) +
          stars +
          '<button type="button" class="ht-mom-pill-x" data-i="' +
          i +
          '" aria-label="Entfernen" title="Entfernen">' +
          (opts.icons.close || "") +
          "</button></span>"
        );
      })
      .join("");
    if (edNote.ownerDocument.activeElement !== edNote) edNote.value = m.note || "";
  }

  function open(id: number, focus = true): void {
    mid = id;
    edInput.value = "";
    edNote.value = "";
    render();
    if (opts.onState) opts.onState(mid);
    if (focus && !el.hidden) edInput.focus();
  }

  function close(): void {
    const was = mid;
    mid = null;
    el.hidden = true;
    edInput.value = "";
    if (el.contains(el.ownerDocument.activeElement) && opts.focusBack) opts.focusBack();
    if (was !== null && opts.onState) opts.onState(null);
  }

  function patch(p: Parameters<MomentActions["patch"]>[1]): void {
    const m = editing();
    if (m) void opts.actions.patch(m.id, p);
  }

  function addMarks(text: string): void {
    const m = editing();
    const add = parseMarks(text);
    if (!m || !add.length) return;
    patch({ marks: mergeMarks(m.marks || [], add) });
  }

  function removeMark(i: number): void {
    const m = editing();
    if (!m || !m.marks || i < 0 || i >= m.marks.length) return;
    patch({ marks: m.marks.filter((_, j) => j !== i) });
  }

  /** Star click on mark pill: same star as own rating = reset. */
  function rateMark(b: HTMLElement): void {
    const m = editing();
    const pill = b.closest<HTMLElement>(".ht-mom-pill-tag");
    const name = m && pill && m.marks ? m.marks[Number(pill.dataset.i)] : undefined;
    if (!m || name === undefined || !opts.actions.rateMark) return;
    const star = Number(b.dataset.star);
    const own = markRating(m, name);
    void opts.actions.rateMark(m.id, name, own !== null && pctToStars(own) === star ? null : star);
  }

  function setEndHere(): void {
    const m = editing();
    if (!m) return;
    const now = opts.now();
    if (now <= m.t) return;
    patch({ length: now - m.t });
  }

  function onClick(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b || !el.contains(b)) return;
    const m = editing();
    if (b.classList.contains("ht-mom-ed-close")) return close();
    if (!m) return;
    if (b === edTime) return opts.actions.seek(m.t);
    if (b.classList.contains("ht-mom-ed-end")) return setEndHere();
    if (b === edThumb) return void (!m.is_thumb && patch({ is_thumb: true }));
    if (b === edIntro) return patch({ is_intro: !m.is_intro });
    if (b.classList.contains("ht-mom-pill-x")) return removeMark(Number(b.dataset.i));
    if (b.classList.contains("ht-mom-star")) return rateMark(b);
    if (b.classList.contains("ht-mom-ed-del")) {
      const id = m.id;
      close();
      void opts.actions.remove(id);
    }
  }

  function onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (t === edInput) {
      if (e.key === "Enter") {
        e.preventDefault();
        const v = edInput.value.trim();
        edInput.value = "";
        if (v) addMarks(v);
        else close();
      } else if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "Backspace" && !edInput.value) {
        const m = editing();
        if (m && m.marks && m.marks.length) removeMark(m.marks.length - 1);
      } else return;
      e.stopPropagation();
    } else if (t === edNote) {
      if (e.key === "Enter") {
        e.preventDefault();
        edNote.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        const m = editing();
        edNote.value = (m && m.note) || "";
        close();
      } else return;
      e.stopPropagation();
    }
  }

  function onNoteChange(): void {
    const m = editing();
    const note = edNote.value.trim();
    if (m && note !== (m.note || "")) patch({ note });
  }

  el.addEventListener("click", onClick);
  el.addEventListener("keydown", onKey);
  edNote.addEventListener("change", onNoteChange);

  return {
    open,
    close,
    render,
    editing: () => mid,
    setVocab(names: string[]) {
      datalist.innerHTML = names.map((n) => '<option value="' + esc(n) + '"></option>').join("");
    },
    destroy() {
      el.removeEventListener("click", onClick);
      el.removeEventListener("keydown", onKey);
      edNote.removeEventListener("change", onNoteChange);
    },
  };
}
