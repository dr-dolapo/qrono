import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { ApiError, api } from "../../api";
import { refreshComingUp } from "../../components/AppShell";
import { Icon } from "../../components/Icon";

/** How long to hold before it deletes. */
export const HOLD_TO_DELETE_MS = 2_000;

/**
 * At the foot of the event's sidebar, kept in view as the window changes size: a quiet red
 * "Delete this draft" (or "Delete this event", once it's past). Hovering shows "Hold to delete";
 * holding fills it over 2 seconds, then it deletes. Letting go early does nothing. Nobody is
 * emailed: a draft was never sent out.
 * alsoIds: the other services in its group, deleted with it from the All tab (drafts only).
 */
export function DeleteEvent({ eventId, past, alsoIds = [] }: { eventId: string; past: boolean; alsoIds?: string[] }) {
  const navigate = useNavigate();
  const [holding, setHolding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const what = past ? "event" : alsoIds.length ? `${alsoIds.length + 1} drafts` : "draft";

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  useEffect(() => stop, []);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api(`/events/${eventId}`, { method: "DELETE" });
      for (const id of alsoIds) await api(`/events/${id}`, { method: "DELETE" }).catch(() => undefined);
      refreshComingUp();
      toast.success(past ? "Event deleted" : alsoIds.length ? "Drafts deleted" : "Draft deleted");
      navigate("/admin", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't delete it. Check the connection and try again.");
      setBusy(false);
    }
  }

  const start = () => {
    if (busy || timer.current) return;
    setError(null);
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      void remove();
    }, HOLD_TO_DELETE_MS);
  };

  const label = past ? "Delete this event" : alsoIds.length ? `Delete all ${alsoIds.length + 1} drafts` : "Delete this draft";
  return (
    <div className="delete-event">
      <button
        type="button"
        className={clsx("delete-event-button", (holding || busy) && "is-holding")}
        disabled={busy}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          start();
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onKeyDown={(e) => {
          if ((e.key === " " || e.key === "Enter") && !e.repeat) {
            e.preventDefault();
            start();
          }
        }}
        onKeyUp={(e) => (e.key === " " || e.key === "Enter") && stop()}
        onBlur={stop}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={`${label}: press and hold for 2 seconds`}
      >
        <span className="delete-event-fill" aria-hidden="true" />
        <span className="delete-event-label delete-event-rest" aria-hidden="true">
          <Icon name="trash" size={16} /> {label}
        </span>
        <span className="delete-event-label delete-event-hold" aria-hidden="true">
          <Icon name="trash" size={16} /> {busy ? "Deleting…" : "Hold to delete"}
        </span>
      </button>
      <span className="visually-hidden" role="status">
        {holding ? `Keep holding to delete the ${what}` : ""}
      </span>
      {error && (
        <p className="delete-event-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
