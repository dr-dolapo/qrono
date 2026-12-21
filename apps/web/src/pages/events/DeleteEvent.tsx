import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { ApiError, api } from "../../api";
import { refreshComingUp } from "../../components/AppShell";
import { Alert } from "../../components/Form";

/**
 * At the very bottom of a draft (or a past event): a pale red "Delete this draft" button.
 * It asks once before deleting. Nobody is emailed: a draft was never sent out.
 */
/** alsoIds: the other services in its group, deleted with it from the All tab (drafts only). */
export function DeleteEvent({ eventId, past, alsoIds = [] }: { eventId: string; past: boolean; alsoIds?: string[] }) {
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api(`/events/${eventId}`, { method: "DELETE" });
      for (const id of alsoIds) await api(`/events/${id}`, { method: "DELETE" }).catch(() => undefined);
      refreshComingUp();
      toast.success(past ? "Event deleted" : "Draft deleted");
      navigate("/admin", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't delete the event.");
      setBusy(false);
    }
  }

  return (
    <section className="delete-event" aria-label={past ? "Delete this event" : "Delete this draft"}>
      <Alert>{error}</Alert>
      {confirming ? (
        <div className="delete-event-confirm">
          <p>
            {past
              ? "This takes the event off everyone's list, with its agenda and messages. Nobody is notified."
              : alsoIds.length
                ? `This removes all ${alsoIds.length + 1} services' drafts and their agendas. Nobody has been emailed about them yet.`
                : "This removes the draft and its agenda. Nobody has been emailed about it yet."}
          </p>
          <div className="delete-event-actions">
            <button type="button" className="button button-danger button-small" disabled={busy} onClick={remove}>
              {busy ? "Deleting…" : past ? "Yes, delete event" : "Yes, delete draft"}
            </button>
            <button type="button" className="button button-soft button-small" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="delete-event-button" onClick={() => setConfirming(true)}>
          {past ? "Delete this event" : "Delete this draft"}
        </button>
      )}
    </section>
  );
}
