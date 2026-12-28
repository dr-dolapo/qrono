import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { Who, type WhoPerson } from "../../components/Who";
import { CheckDraw } from "../../components/IconSwap";
import { Tip } from "../../components/Tip";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, api, type EventDetail, type Person, type Task } from "../../api";
import { Alert } from "../../components/Form";
import { formatDuration, formatShortClock, formatTime } from "../../time";
import { AgendaItemEditor, type AgendaItemValues } from "./agenda/AgendaItemEditor";
import { TemplatePicker } from "./agenda/TemplatePicker";
import type { PickerPerson } from "./agenda/WhoPicker";
import type { Mutate } from "./EventEditor";
import { AvatarStack, NoPicture } from "../../components/Avatar";
import { Icon } from "../../components/Icon";
import { Logo } from "../../components/Logo";

/** Everyone "Who" can offer: the team's people list, plus anyone already on this event who isn't on it. */
export function pickerPeople(detail: EventDetail, people: Person[]): PickerPerson[] {
  const list: PickerPerson[] = people.map((p) =>
    p.kind === "member"
      ? {
          key: `u:${p.userId}`,
          name: p.name,
          email: p.email,
          ref: { userId: p.userId },
          status: p.status,
        }
      : {
          key: `c:${p.contactId}`,
          name: p.name,
          email: p.email,
          ref: { contactId: p.contactId },
          status: p.status,
        },
  );
  const known = new Set(list.map((p) => p.key));
  for (const part of detail.participants) {
    const key = part.userId ? `u:${part.userId}` : part.contactId ? `c:${part.contactId}` : `p:${part.id}`;
    if (!known.has(key))
      list.push({
        key,
        name: part.name,
        email: part.email,
        ref: { participantId: part.id },
        status: "guest",
      });
  }
  return list;
}

/** The program: What, Duration and Who for each item, in order, with start times worked out. */
function GripIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      {[7, 12, 17].flatMap((y) => [9, 15].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="currentColor" />))}
    </svg>
  );
}

/** One agenda row that can be dragged by its grip. Rows that can't move render a spacer instead. */
function SortableRow({
  id,
  label,
  movable,
  className,
  children,
}: {
  id: string;
  label: string;
  movable: boolean;
  className?: string;
  children: (grip: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !movable });
  const grip = movable ? (
    <button type="button" ref={setActivatorNodeRef} className="agenda-grip" aria-label={`Drag to reorder ${label}`} {...attributes} {...listeners}>
      <GripIcon />
    </button>
  ) : (
    <span className="agenda-grip agenda-grip-off" aria-hidden="true" />
  );
  return (
    <li ref={setNodeRef} data-task-id={id} style={{ transform: CSS.Translate.toString(transform), transition }} className={clsx(className, isDragging && "is-dragging")}>
      {children(grip)}
    </li>
  );
}

export function AgendaSection({
  detail,
  mutate,
  people,
  reloadPeople,
  others = [],
  onEditing,
  liveStatus,
  live = false,
  liveTimes,
  liveEndsAt,
  liveTone,
  renderEnds,
}: {
  detail: EventDetail;
  mutate: Mutate;
  people: Person[];
  reloadPeople: () => void;
  /** Drafts: the other Admins and Planners with it open, and the item each has open. */
  others?: { userId: string; name: string; taskId: string | null }[];
  /** Tells the others which item you have open. */
  onEditing?: (taskId: string | null) => void;
  /** While live: each item's status as it happens (done items are crossed out). */
  liveStatus?: Map<string, string>;
  /** Running the event: quieter (no hints), and "Ends …" becomes the hold-to-end button. */
  live?: boolean;
  /** While live: when each item started, or is now expected to (replaces the planned times). */
  liveTimes?: Map<string, { startAt: string; endAt: string }>;
  /** While live: when the event is now expected to end. */
  liveEndsAt?: string;
  /** The timer's colour, so the item on now turns amber or red with it. */
  liveTone?: "soon" | "over" | null;
  renderEnds?: (text: string) => ReactNode;
}) {
  const { participants, permissions, event, schedule } = detail;
  // While a drag is being saved, show the new order straight away.
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  // Edits show straight away (the editor closes on Save) while the server catches up.
  const [savingEdits, setSavingEdits] = useState<Map<string, AgendaItemValues>>(new Map());
  const tasks = useMemo(() => {
    let ordered = pendingOrder ? retime(pendingOrder.map((id) => detail.tasks.find((t) => t.id === id)).filter((t): t is Task => !!t), detail.tasks) : detail.tasks;
    if (savingEdits.size) ordered = withEdits(ordered, savingEdits);
    // The live room knows first when an item starts or finishes.
    if (liveStatus?.size) ordered = ordered.map((t) => ({ ...t, status: (liveStatus.get(t.id) as Task["status"] | undefined) ?? t.status }));
    // While live, times come from what's actually happening, not the plan.
    if (liveTimes?.size) ordered = ordered.map((t) => ({ ...t, ...(liveTimes.get(t.id) ?? {}) }));
    return ordered;
  }, [pendingOrder, detail.tasks, liveStatus, liveTimes, savingEdits]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  // A moved item slides to its new place (the one it passed slides the other way), then glows
  // for a moment so someone looking up a second later can still see what moved.
  const listRef = useRef<HTMLOListElement>(null);
  // The row that just changed glows once, so you can see where it landed.
  const [glowId, setGlowId] = useState<string | null>(null);
  const glowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const changed = useRef(new Set<string>());
  const glow = (id: string) => {
    if (glowTimer.current) clearTimeout(glowTimer.current);
    setGlowId(null);
    requestAnimationFrame(() => setGlowId(id));
    glowTimer.current = setTimeout(() => setGlowId(null), 1400);
  };
  useEffect(() => () => void (glowTimer.current && clearTimeout(glowTimer.current)), []);
  const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /** Deleting: the row fades and slides aside, then the rows below close the gap, then it's deleted. */
  async function removeTask(task: Task) {
    setEditingId(null);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const li = listRef.current?.querySelector<HTMLElement>(`li[data-task-id="${task.id}"]`);
    let anims: Animation[] = [];
    if (li && !reduceMotion()) {
      const h = li.offsetHeight;
      li.style.overflow = "hidden";
      anims = [
        li.animate([{ opacity: 1, translate: "0 0" }, { opacity: 0, translate: "14px 0" }], { duration: 160, easing: "ease-out", fill: "forwards" }),
        li.animate([{ height: `${h}px` }, { height: "0px", paddingTop: "0px", paddingBottom: "0px", borderTopWidth: "0px", borderBottomWidth: "0px", marginTop: "0px", marginBottom: "0px" }], {
          duration: 220,
          delay: 140,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "forwards",
        }),
      ];
      await Promise.all(anims.map((a) => a.finished.catch(() => undefined)));
    }
    try {
      await mutate(`/tasks/${task.id}`, "DELETE");
    } catch (err) {
      anims.forEach((a) => a.cancel());
      if (li) li.style.overflow = "";
      setError(`Couldn't delete "${task.title}". ${err instanceof ApiError ? err.message : "Please try again."}`);
    }
  }
  const moving = useRef<{ id: string; tops: Map<string, number> } | null>(null);
  const [moveNote, setMoveNote] = useState("");
  useLayoutEffect(() => {
    const m = moving.current;
    const list = listRef.current;
    if (!m || !list) return;
    moving.current = null;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const el of list.querySelectorAll<HTMLElement>("[data-task-id]")) {
      const before = m.tops.get(el.dataset.taskId!);
      const dy = before === undefined ? 0 : before - el.getBoundingClientRect().top;
      if (dy && !reduce) {
        el.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
      }
      if (el.dataset.taskId === m.id) {
        if (!reduce) el.animate([{ zIndex: 2, position: "relative" }, { zIndex: 2, position: "relative" }], { duration: 260 });
        el.animate(
          [
            { boxShadow: "inset 0 0 0 999px rgba(164, 75, 233, 0.24)" },
            { boxShadow: "inset 0 0 0 999px rgba(164, 75, 233, 0.24)", offset: 0.15 },
            { boxShadow: "inset 0 0 0 999px rgba(164, 75, 233, 0)" },
          ],
          { duration: 1600, delay: reduce ? 0 : 200, easing: "ease-out", fill: "backwards" },
        );
      }
    }
  }, [tasks]);
  // Before the order changes: where every item is now, and which one is moving.
  const noteMove = (id: string, slide: boolean) => {
    const tops = new Map<string, number>();
    if (slide) for (const el of listRef.current?.querySelectorAll<HTMLElement>("[data-task-id]") ?? []) tops.set(el.dataset.taskId!, el.getBoundingClientRect().top);
    moving.current = { id, tops };
  };
  useEffect(() => onEditing?.(editingId), [editingId, onEditing]);
  const editorOf = (taskId: string) => others.find((o) => o.taskId === taskId)?.name.split(" ")[0] ?? null;
  const [adding, setAdding] = useState(false);
  // After approval there's no "Add an item" row: hovering between two items offers "Insert here".
  // The index of the item the new one goes after (-1: before the first).
  const [insertAt, setInsertAt] = useState<number | null>(null);
  // New items show straight away, marked "Saving…", while the server catches up.
  const [pending, setPending] = useState<{ key: number; values: AgendaItemValues }[]>([]);
  // A fresh form after each add, and what to put back in it if an add fails.
  const [formKey, setFormKey] = useState(0);
  const [retry, setRetry] = useState<AgendaItemValues | null>(null);
  // Adds are sent one at a time, in order, so each reply builds on the one before.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const nextKey = useRef(0);
  const [choosingTemplate, setChoosingTemplate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickable = useMemo(() => pickerPeople(detail, people), [detail, people]);
  // Who on an existing item, as picker entries.
  const whoFor = (task: Task): PickerPerson[] =>
    task.assigneeIds.flatMap((pid) => {
      const part = participants.find((p) => p.id === pid);
      if (!part) return [];
      const key = part.userId ? `u:${part.userId}` : part.contactId ? `c:${part.contactId}` : `p:${part.id}`;
      return [
        pickable.find((p) => p.key === key) ?? {
          key,
          name: part.name,
          email: part.email,
          ref: { participantId: part.id },
          status: "guest" as const,
        },
      ];
    });
  const whoOf = (pid: string): WhoPerson => {
    const saving = pid.startsWith("saving:") ? JSON.parse(pid.slice(7)) as WhoPerson : null;
    if (saving) return saving;
    const p = participants.find((x) => x.id === pid);
    return { name: p?.name ?? "Removed", offApp: p?.kind === "guest" };
  };

  const published = event.status === "approved" || event.status === "live";
  // While an edit is saving, the end moves with it.
  const endsAt = liveEndsAt ?? (savingEdits.size && tasks.length ? tasks.at(-1)!.endAt : schedule.endsAt);
  const createPerson = async (name: string, email: string | null): Promise<PickerPerson> => {
    const { person } = await api<{ person: Person }>(`/teams/${event.teamId}/people`, { method: "POST", body: email ? { name, email } : { name } });
    reloadPeople();
    return person.kind === "member"
      ? {
          key: `u:${person.userId}`,
          name: person.name,
          email: person.email,
          ref: { userId: person.userId },
          status: "member",
        }
      : {
          key: `c:${person.contactId}`,
          name: person.name,
          email: person.email,
          ref: { contactId: person.contactId },
          status: person.status,
        };
  };

  // In a draft, length and who can be left for later (null and none).
  const toBody = (v: AgendaItemValues) => ({
    title: v.title,
    durationMinutes: v.durationMinutes,
    ...(v.who.length ? { who: v.who } : { assigneeIds: [] }),
  });

  // Once live, items that have started stay where they are (the API enforces this too).
  const firstMovable = tasks.findIndex((t) => t.status === "upcoming");
  const editable = (t: Task) => permissions.canEdit && t.status !== "done" && t.status !== "skipped";
  const STATUS_TAG: Record<string, string> = {
    done: "Done",
    in_progress: "Now",
    skipped: "Skipped",
  };

  const movable = (t: Task, index: number) => editable(t) && t.status === "upcoming" && editingId === null && (firstMovable < 0 || index >= firstMovable);

  function add(values: AgendaItemValues) {
    const key = nextKey.current++;
    setError(null);
    setRetry(null);
    setPending((p) => [...p, { key, values }]);
    setFormKey((k) => k + 1);
    const done = () => setPending((p) => p.filter((x) => x.key !== key));
    queue.current = queue.current.then(() =>
      mutate("/tasks", "POST", toBody(values))
        .then((res) => {
          done();
          reloadPeople();
          if (res?.taskId) glow(res.taskId as string);
        })
        .catch((err) => {
          done();
          setError(`Couldn't add "${values.title}". ${err instanceof ApiError ? err.message : "Please try again."}`);
          setRetry(values);
          setAdding(true);
          setFormKey((k) => k + 1);
        }),
    );
  }

  // Changes save as they're made, while the item stays open, and show in the list at once;
  // the server is told in the background (in order with any adds). If it fails, the item goes
  // back to how it was and says so.
  function saveEdit(task: Task, values: AgendaItemValues): Promise<void> {
    setError(null);
    changed.current.add(task.id);
    setSavingEdits((m) => new Map(m).set(task.id, values));
    const clear = () =>
      setSavingEdits((m) => {
        if (m.get(task.id) !== values) return m;
        const next = new Map(m);
        next.delete(task.id);
        return next;
      });
    const run = queue.current.then(() =>
      mutate(`/tasks/${task.id}`, "PATCH", toBody(values))
        .then(() => {
          clear();
          reloadPeople();
        })
        .catch((err) => {
          clear();
          setError(`Couldn't save the changes to "${values.title}". ${err instanceof ApiError ? err.message : "Please try again."}`);
          throw err;
        }),
    );
    queue.current = run.catch(() => {});
    return run;
  }

  // Where each item that's still saving will land: after the last item, one after another.
  const pendingRows = pending.map((p, i, all) => {
    let start = tasks.at(-1)?.endAt ?? event.startAt;
    for (const prev of all.slice(0, i)) start = new Date(Date.parse(start) + (prev.values.durationMinutes ?? 0) * 60_000).toISOString();
    const task: Task = {
      id: `saving-${p.key}`,
      stageId: null,
      title: p.values.title,
      description: null,
      durationMinutes: p.values.durationMinutes,
      status: "upcoming",
      startAt: start,
      endAt: new Date(Date.parse(start) + (p.values.durationMinutes ?? 0) * 60_000).toISOString(),
      assigneeIds: [],
    };
    return { key: p.key, task, who: p.values.people.map((x): WhoPerson => ({ name: x.name, offApp: x.status !== "member" })) };
  });

  async function saveOrder(ids: string[]) {
    setError(null);
    setPendingOrder(ids);
    try {
      await mutate("/tasks/order", "PUT", { taskIds: ids });
    } catch {
      setError("Couldn't move that item. Reload the page and try again.");
    } finally {
      setPendingOrder(null);
    }
  }

  function move(task: Task, delta: -1 | 1) {
    const ids = tasks.map((t) => t.id);
    const i = ids.indexOf(task.id);
    const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    noteMove(task.id, true);
    const startAt = tasks[j]!.startAt;
    setMoveNote(`${task.title} moved ${delta < 0 ? "up" : "down"}, now at ${formatShortClock(startAt, event.timezone)}.`);
    void saveOrder(arrayMove(ids, i, j));
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const ids = tasks.map((t) => t.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    // Items that have already started or finished stay put.
    if (firstMovable >= 0 && to < firstMovable) return;
    // Dragging already shows the items sliding; the dropped one just glows.
    noteMove(String(active.id), false);
    void saveOrder(arrayMove(ids, from, to));
  }

  // After approval: an item can go in between any two that haven't started yet (or after the last).
  const canInsertAfter = (i: number) =>
    published && permissions.canEdit && editingId === null && insertAt === null && (i === tasks.length - 1 || (firstMovable >= 0 && i + 1 >= firstMovable));

  async function insert(after: number, v: AgendaItemValues) {
    setError(null);
    try {
      await insertNow(after, v);
    } catch (err) {
      setInsertAt(after);
      setError(`Couldn't add "${v.title}". ${err instanceof ApiError ? err.message : "Please try again."}`);
    }
  }

  async function insertNow(after: number, v: AgendaItemValues) {
    const res = await mutate("/tasks", "POST", toBody(v));
    const id = res.taskId as string;
    const ids = res.tasks.map((t) => t.id).filter((x) => x !== id);
    ids.splice(after + 1, 0, id);
    // New items go to the end; put it where it was asked for.
    if (after + 1 < ids.length - 1 || after < 0) await mutate("/tasks/order", "PUT", { taskIds: ids });
    setInsertAt(null);
    reloadPeople();
    glow(id);
  }

  const gap = (i: number) =>
    insertAt === i ? (
      <li className="agenda-insert">
        <AgendaItemEditor {...editorProps} onClose={() => setInsertAt(null)} onSave={(v) => insert(i, v)} />
      </li>
    ) : canInsertAfter(i) ? (
      <li className="agenda-gap">
        <button
          type="button"
          className="agenda-gap-button"
          onClick={() => {
            setAdding(false);
            setInsertAt(i);
          }}
          aria-label={i < 0 ? "Add an item at the start" : `Add an item after ${tasks[i]!.title}`}
        >
          <span className="agenda-gap-line" aria-hidden="true" />
          <span className="agenda-gap-plus" aria-hidden="true">
            <Icon name="plus" size={13} />
          </span>
          <span className="agenda-gap-text" aria-hidden="true">
            Insert here
          </span>
        </button>
      </li>
    ) : null;
  const withGap = (i: number, row: ReactNode) => (
    <Fragment key={tasks[i]!.id}>
      {row}
      {gap(i)}
    </Fragment>
  );

  const editorProps = {
    teamId: event.teamId,
    people: pickable,
    // Nobody needs an email to be added, even after approval: the Planner knows who's taking part.
    needEmailForNew: false,
    onCreatePerson: createPerson,
    draft: event.status === "draft",
  };

  return (
    <section className="section agenda-section" aria-labelledby="agenda-heading">
      <h2 id="agenda-heading" className="visually-hidden">
        Agenda
      </h2>
      <Alert>{error}</Alert>
      <p className="visually-hidden" aria-live="polite">
        {moveNote}
      </p>

      {tasks.length + pendingRows.length > 0 && (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
            <ol className="agenda-list" ref={listRef}>
              {gap(-1)}
              {tasks.map((task, index) =>
                withGap(index, editingId === task.id ? (
                  <SortableRow key={task.id} id={task.id} label={task.title} movable={false}>
                    {() => (
                      <>
                        <AgendaItemEditor
                          {...editorProps}
                          initial={task}
                          initialWho={whoFor(task)}
                          onClose={() => {
                            setEditingId((id) => (id === task.id ? null : id));
                            if (changed.current.delete(task.id)) glow(task.id);
                          }}
                          onSave={(v) => saveEdit(task, v)}
                          onDelete={task.status === "upcoming" ? () => removeTask(task) : undefined}
                        />
                      </>
                    )}
                  </SortableRow>
                ) : (
                  <SortableRow
                    key={task.id}
                    id={task.id}
                    label={task.title}
                    movable={movable(task, index)}
                    className={clsx("agenda-card", `task-${task.status}`, task.status === "in_progress" && liveTone && `is-${liveTone}`, glowId === task.id && "is-glow")}
                  >
                    {(grip) => (
                      <>
                        <div className="agenda-card-row">
                          {permissions.canEdit && grip}
                          <Tip label={`${formatTime(task.startAt, event.timezone)} – ${formatTime(task.endAt, event.timezone)}`}>
                            <span className="agenda-time" tabIndex={-1}>
                              {formatShortClock(task.startAt, event.timezone)}
                            </span>
                          </Tip>
                          {editable(task) ? (
                            <button
                              type="button"
                              className="agenda-card-main"
                              onClick={() => {
                                setAdding(false);
                                setEditingId(task.id);
                              }}
                              aria-label={`Edit ${task.title}`}
                            >
                              <CardCells task={task} who={task.assigneeIds.map(whoOf)} tag={STATUS_TAG[task.status]} editor={editorOf(task.id)} />
                            </button>
                          ) : (
                            <div className="agenda-card-main">
                              <CardCells task={task} who={task.assigneeIds.map(whoOf)} tag={STATUS_TAG[task.status]} editor={editorOf(task.id)} />
                            </div>
                          )}
                          {/* Keeps the columns lined up on rows that can't move (done, on now). */}
                          <div className={clsx("agenda-card-actions", permissions.canEdit && "is-reserved")}>
                            {editable(task) && (
                              <>
                                <Tip label="Move up">
                                  <button
                                    type="button"
                                    className="agenda-icon"
                                    aria-label={`Move ${task.title} up`}
                                    disabled={task.status !== "upcoming" || index === 0 || index <= firstMovable}
                                    onClick={() => move(task, -1)}
                                  >
                                    ↑
                                  </button>
                                </Tip>
                                <Tip label="Move down">
                                  <button
                                    type="button"
                                    className="agenda-icon"
                                    aria-label={`Move ${task.title} down`}
                                    disabled={task.status !== "upcoming" || index === tasks.length - 1}
                                    onClick={() => move(task, 1)}
                                  >
                                    ↓
                                  </button>
                                </Tip>
                              </>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </SortableRow>
                )),
              )}
              {pendingRows.map(({ key, task, who }) => (
                <li key={`saving-${key}`} className="agenda-card is-saving" aria-busy="true">
                  <div className="agenda-card-row">
                    {permissions.canEdit && <span className="agenda-grip-space" aria-hidden="true" />}
                    <span className="agenda-time">{formatShortClock(task.startAt, event.timezone)}</span>
                    <div className="agenda-card-main">
                      <CardCells task={task} who={who} />
                    </div>
                    <div className={clsx("agenda-card-actions", permissions.canEdit && "is-reserved")}>
                      <span className="agenda-saving">Saving…</span>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}

      {tasks.length === 0 && !permissions.canEdit && <p className="muted">Nothing on the agenda yet.</p>}

      {permissions.canEdit &&
        !published &&
        (adding ? (
          <AgendaItemEditor
            // A fresh form after each add, for quick entry.
            key={formKey}
            {...editorProps}
            startWith={retry ?? undefined}
            onClose={() => {
              setAdding(false);
              setRetry(null);
            }}
            onSave={async (v) => add(v)}
          />
        ) : choosingTemplate ? (
          <TemplatePicker
            teamId={event.teamId}
            eventId={event.id}
            onClose={() => setChoosingTemplate(false)}
            onUse={async (sourceEventId) => {
              await mutate("/copy-from", "POST", { sourceEventId });
              setChoosingTemplate(false);
            }}
          />
        ) : (
          <div className="agenda-add-row">
            <button
              type="button"
              className="agenda-add"
              onClick={() => {
                setEditingId(null);
                setAdding(true);
              }}
            >
              <Icon name="plus" /> Add an item
            </button>
            {tasks.length === 0 && (
              <>
                <span className="muted">or</span>
                <button type="button" className="text-link" onClick={() => setChoosingTemplate(true)}>
                  start from a template
                </button>
              </>
            )}
          </div>
        ))}
      {tasks.length > 0 && (
        <p className="agenda-foot">
          {/* While live, adding between items is left for the planner to discover. */}
          <span>{permissions.canEdit && !live ? (published ? "Hover between items to add one" : "Drag handle to reorder") : ""}</span>
          {schedule.endedAt ? (
            <span className="agenda-ended">
              <Logo size={18} wordmark={false} mood="asleep" /> Ended {formatTime(schedule.endedAt, event.timezone)}
            </span>
          ) : renderEnds ? (
            renderEnds(`Ends ${formatTime(endsAt, event.timezone)}`)
          ) : (
            <span>Ends {formatTime(endsAt, event.timezone)}</span>
          )}
        </p>
      )}
    </section>
  );
}

function CardCells({ task, who, tag, editor }: { task: Task; who: WhoPerson[]; tag?: string; editor?: string | null }) {
  return (
    <>
      <span className="agenda-cell-what">
        {task.title}
        {tag && (
          <span className={`task-tag task-${task.status}`}>
            {task.status === "done" && <CheckDraw size={11} />}
            {tag}
          </span>
        )}
        {editor && <span className="task-editing">{editor} is editing</span>}
      </span>
      <span className={clsx("agenda-cell-duration", task.durationMinutes === null && "is-missing")}>
        {task.durationMinutes === null ? "Add length" : formatDuration(task.durationMinutes)}
      </span>
      <span className="agenda-cell-who">
        {who.length ? (
          <>
            {who.some((p) => !p.offApp) ? <AvatarStack names={who.filter((p) => !p.offApp).map((p) => p.name)} /> : <NoPicture size={22} />}
            <span className="agenda-who-names">
              <Who people={who} />
            </span>
          </>
        ) : (
          <span className="muted">Nobody yet</span>
        )}
      </span>
    </>
  );
}

/**
 * The agenda with unsaved edits applied: new title, length and who (shown by name until the
 * server has them), and the times after them moved along when a length changes.
 */
function withEdits(tasks: Task[], edits: Map<string, AgendaItemValues>): Task[] {
  let shift = 0;
  return tasks.map((t) => {
    const e = edits.get(t.id);
    let next: Task = shift ? { ...t, startAt: plusMs(t.startAt, shift), endAt: plusMs(t.endAt, shift) } : t;
    if (e) {
      const was = t.durationMinutes ?? 0;
      const now = e.durationMinutes ?? 0;
      next = {
        ...next,
        title: e.title,
        durationMinutes: e.durationMinutes,
        endAt: plusMs(next.endAt, (now - was) * 60_000),
        assigneeIds: e.people.map((p) => `saving:${JSON.stringify({ name: p.name, offApp: p.status !== "member" } satisfies WhoPerson)}`),
      };
      shift += (now - was) * 60_000;
    }
    return next;
  });
}
/** A new order shows its new times straight away: from the first item that moved, back to back. */
function retime(ordered: Task[], before: Task[]): Task[] {
  const k = ordered.findIndex((t, i) => t.id !== before[i]?.id);
  if (k < 0) return ordered;
  let at = k > 0 ? ordered[k - 1]!.endAt : before[0]!.startAt;
  return ordered.map((t, i) => {
    if (i < k) return t;
    const startAt = at;
    at = plusMs(startAt, (t.durationMinutes ?? 0) * 60_000);
    return { ...t, startAt, endAt: at };
  });
}
const plusMs = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
