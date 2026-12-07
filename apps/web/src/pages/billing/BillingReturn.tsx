import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { ApiError, api, type BillingSummary } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { AppShell } from "../../components/AppShell";
import { Alert } from "../../components/Form";
import { Skeleton } from "../../components/Skeleton";
import { billingChanged, forgetCheckout, pendingCheckout } from "../../billing";

/**
 * Flutterwave sends the payer back here (?status=…&tx_ref=…&transaction_id=…). The API checks
 * the payment with Flutterwave itself before giving anything; this page only reports back.
 */
export function BillingReturn() {
  const [params] = useSearchParams();
  const { currentTeam, setCurrentTeam } = useAuth();
  const navigate = useNavigate();
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const status = params.get("status");
    const txRef = params.get("tx_ref");
    const transactionId = params.get("transaction_id") ?? undefined;
    const pending = pendingCheckout();
    const teamId = pending?.txRef === txRef ? pending.teamId : currentTeam?.id;

    if (status === "cancelled") {
      forgetCheckout();
      setMessage({ kind: "info", text: "Payment cancelled. Nothing was charged." });
      return;
    }
    if (!txRef || !teamId) {
      setMessage({ kind: "error", text: "We couldn't tell which payment this was. If you paid, your receipt will arrive by email shortly." });
      return;
    }
    api<BillingSummary & { outcome: string }>(`/teams/${teamId}/billing/confirm`, { body: { txRef, ...(transactionId && /^\d+$/.test(transactionId) ? { transactionId } : {}) } })
      .then((res) => {
        forgetCheckout();
        if (res.outcome === "applied" || res.outcome === "duplicate") {
          const { outcome: _o, ...summary } = res;
          billingChanged(teamId, summary);
          setCurrentTeam(teamId);
          toast.success(`Thank you! ${summary.subscription.plan.name} is active. A receipt is on its way to your email.`);
          navigate("/admin/billing", { replace: true });
        } else if (res.outcome === "not_successful") {
          setMessage({ kind: "error", text: "The payment didn't go through, so nothing was charged. You can try again from the Billing page." });
        } else {
          setMessage({ kind: "info", text: "We're still confirming your payment with Flutterwave. This can take a few minutes; you'll get a receipt by email once it's done." });
        }
      })
      .catch((err) => {
        setMessage({
          kind: "info",
          text:
            err instanceof ApiError && err.status !== 502
              ? err.message
              : "We're still confirming your payment with Flutterwave. This can take a few minutes; you'll get a receipt by email once it's done.",
        });
      });
  }, [params, currentTeam, navigate, setCurrentTeam]);

  return (
    <AppShell>
      <h1>Billing</h1>
      {message ? (
        <>
          <Alert kind={message.kind}>{message.text}</Alert>
          <Link to="/admin/billing" className="button button-secondary button-auto">
            Back to Billing
          </Link>
        </>
      ) : (
        <>
          <p className="muted">Confirming your payment…</p>
          <Skeleton />
        </>
      )}
    </AppShell>
  );
}
