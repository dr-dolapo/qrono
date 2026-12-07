import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { ROLE_LABEL, api } from "../api";
import { useAuth, useMe } from "../auth";
import { Alert, Shell, Submit, TextField } from "../components/ui";
import { useForm } from "../useForm";
import { shareCode } from "./Dashboard";

export function Me() {
  const { user, reportsTo, cities } = useMe();
  const { refresh, logout } = useAuth();
  const navigate = useNavigate();
  const [f, setF] = useState({ firstName: user.firstName, lastName: user.lastName, phone: user.phone ?? "" });
  const form = useForm();
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = form.handle(async () => {
    await api("/auth/me", { method: "PATCH", body: f });
    await refresh();
    toast.success("Saved.");
  });
  return (
    <Shell title="Me">
      <section className="code-card">
        <div>
          <p className="label">Your agent code</p>
          <p className="code">{user.agentCode}</p>
          <p className="muted small">
            {ROLE_LABEL[user.role]}
            {reportsTo ? ` · reports to ${reportsTo.name}` : ""}
            {cities.length ? ` · ${cities.map((c) => c.name).join(", ")}` : ""}
          </p>
        </div>
        <button type="button" className="button button-secondary button-small" onClick={() => shareCode(user.agentCode)}>
          Share
        </button>
      </section>
      <form onSubmit={submit} noValidate className="card form">
        <h2 className="card-title">Your details</h2>
        <Alert>{form.error}</Alert>
        <div className="two">
          <TextField label="First name" value={f.firstName} onChange={set("firstName")} error={form.fields.firstName} />
          <TextField label="Last name" value={f.lastName} onChange={set("lastName")} error={form.fields.lastName} />
        </div>
        <TextField label="Phone" type="tel" value={f.phone} onChange={set("phone")} error={form.fields.phone} />
        <p className="small muted">Email: {user.email}</p>
        <Submit busy={form.busy}>Save</Submit>
      </form>
      <button
        type="button"
        className="button button-secondary"
        onClick={async () => {
          await logout();
          navigate("/login", { replace: true });
        }}
      >
        Log out
      </button>
    </Shell>
  );
}
