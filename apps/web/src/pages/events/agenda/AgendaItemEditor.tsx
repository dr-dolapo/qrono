import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, type Task } from "../../../api";
import { CheckDraw } from "../../../components/IconSwap";
import { DurationSelect } from "./DurationSelect";
import { WhatField } from "./WhatField";
import { WhoPicker, type PickerPerson, type WhoRef } from "./WhoPicker";

export interface AgendaItemValues {
  title: string;
  /** Null: no length yet (drafts only). */
  durationMinutes: number | null;
  who: WhoRef[];
  /** The people chosen, with their names, so a new item can be shown before it's saved. */
  people: PickerPerson[];
}

const AUTOSAVE_MS = 700;
const keyOf = (title: string, duration: number | null, who: PickerPerson[]) => JSON.stringify([title.trim(), duration, who.map((p) => p.key)]);

/**
 * Add or edit one agenda item: What, Duration and Who. There's no Save or Cancel: an item
 * that's open saves as you go, and clicking anywhere else (or Escape) closes it and keeps what
 * you typed. In a draft only What is needed; once published, all three are. If something
 * needed is missing, the item stays open and says what to add, so nothing typed is lost.
 */
export function AgendaItemEditor({
  teamId,
  people,
  initial,
  initialWho = [],
  startWith,
  needEmailForNew,
  onCreatePerson,
  onSave,
  onClose,
  onDelete,
  autoFocus = true,
  draft = false,
}: {
  teamId: string;
  people: PickerPerson[];
  /** The item being edited. Without it, this adds a new one. */
  initial?: Task;
  initialWho?: PickerPerson[];
  /** A new item to start from: what was typed before a save that didn't go through. */
  startWith?: AgendaItemValues;
  needEmailForNew: boolean;
  onCreatePerson: (name: string, email: string | null) => Promise<PickerPerson>;
  /** Editing: saves a change (called as you go). Adding: adds the item. */
  onSave: (values: AgendaItemValues) => Promise<void>;
  /** Close the editor (what's typed has already been kept). */
  onClose: () => void;
  onDelete?: () => Promise<void>;
  autoFocus?: boolean;
  /** A draft: only the title is needed for now. */
  draft?: boolean;
}) {
  const editing = !!initial;
  const [title, setTitle] = useState(initial?.title ?? startWith?.title ?? "");
  const [duration, setDuration] = useState<number | null>(initial?.durationMinutes ?? startWith?.durationMinutes ?? null);
  const [who, setWho] = useState<PickerPerson[]>(startWith?.people ?? initialWho);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // What the server has now, so an unchanged item isn't sent again.
  const savedKey = useRef(editing ? keyOf(initial.title, initial.durationMinutes, initialWho) : keyOf("", null, []));
  const latest = useRef({ title, duration, who });
  latest.current = { title, duration, who };

  const isComplete = (v = latest.current) => v.title.trim().length > 0 && (draft || (v.duration !== null && v.who.length > 0));
  const needs = (v = latest.current) => {
    const gaps = [!v.title.trim() && "What", !draft && v.duration === null && "Duration", !draft && !v.who.length && "Who"].filter(Boolean) as string[];
    return gaps.length ? `Add ${gaps.join(" and ")} to save this item.` : null;
  };
  const values = (v = latest.current): AgendaItemValues => ({ title: v.title.trim(), durationMinutes: v.duration, who: v.who.map((p) => p.ref), people: v.who });

  async function save(): Promise<boolean> {
    const v = latest.current;
    const key = keyOf(v.title, v.duration, v.who);
    if (key === savedKey.current) return true;
    if (!isComplete(v)) return false;
    savedKey.current = key;
    setState("saving");
    setError(null);
    setFields({});
    try {
      await onSave(values(v));
      setState("saved");
      return true;
    } catch (err) {
      savedKey.current = "";
      setState("idle");
      if (err instanceof ApiError) {
        setError(err.message);
        setFields(err.fields);
      } else setError("Couldn't save this item. Please try again.");
      return false;
    }
  }

  // Editing: save a moment after each change.
  useEffect(() => {
    if (!editing) return;
    setMissing(null);
    const timer = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, duration, who]);

  /** Clicking away or Escape: keep what's typed and close, unless something needed is missing. */
  function finish() {
    const v = latest.current;
    const blank = !v.title.trim() && v.duration === null && !v.who.length;
    if (!editing && blank) return onClose();
    if (!isComplete(v)) return setMissing(needs(v));
    if (editing) void save();
    else void onSave(values(v)).catch(() => {});
    onClose();
  }
  const finishRef = useRef(finish);
  finishRef.current = finish;

  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null;
      // The suggestion and people lists open in a layer of their own: they're part of the item.
      if (!t || formRef.current?.contains(t) || t.closest?.(".combo-positioner")) return;
      finishRef.current();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, []);

  // Enter: editing closes the item; adding adds it and starts the next one.
  function submit(e: FormEvent) {
    e.preventDefault();
    if (editing) return finish();
    const v = latest.current;
    if (!isComplete(v)) return setMissing(needs(v));
    void onSave(values(v)).catch(() => {});
  }

  const status = error ? null : missing ? (
    <span className="agenda-status is-missing">{missing}</span>
  ) : editing ? (
    <span className="agenda-status">
      {state === "saved" ? <CheckDraw size={13} className="agenda-saved-tick" /> : <i className={state === "saving" ? "is-saving" : ""} aria-hidden="true" />}
      {state === "saving" ? "Saving…" : state === "saved" ? "Saved just now" : "Changes save as you type"}
    </span>
  ) : (
    <span className="agenda-status">Press Enter to add it and start the next one</span>
  );

  return (
    <form
      ref={formRef}
      className="agenda-editor"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) finish();
      }}
      noValidate
      aria-label={initial ? `Edit ${initial.title}` : "New agenda item"}
    >
      <div className="agenda-editor-grid">
        <div className="agenda-field agenda-what">
          <span className="agenda-label" aria-hidden="true">What</span>
          <WhatField teamId={teamId} value={title} onChange={setTitle} invalid={!!fields.title} autoFocus={autoFocus} />
        </div>
        <div className="agenda-field agenda-duration">
          <span className="agenda-label" aria-hidden="true">Duration</span>
          <DurationSelect value={duration} onChange={setDuration} invalid={!!fields.durationMinutes} />
        </div>
        <div className="agenda-field agenda-who">
          <span className="agenda-label" aria-hidden="true">Who</span>
          <WhoPicker people={people} value={who} onChange={setWho} onCreate={onCreatePerson} needEmailForNew={needEmailForNew} invalid={!!fields.who} />
        </div>
      </div>
      {/* Lets Enter in What submit the form. */}
      <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
      <div className="agenda-editor-foot">
        {error ? (
          <p className="field-error" role="alert">
            {Object.values(fields)[0] ?? error}
          </p>
        ) : (
          <span aria-live="polite">{status}</span>
        )}
        <span className="agenda-editor-actions">
          <span className="agenda-close-hint">Click anywhere else to close</span>
          {onDelete && (
            <button type="button" className="link-button danger-link" onClick={() => onDelete().catch(() => setError("Couldn't delete this item."))}>
              Delete item
            </button>
          )}
        </span>
      </div>
    </form>
  );
}
