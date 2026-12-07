import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, type User } from "../../api";
import { useAuth } from "../../auth/AuthContext";
import { Alert, AuthLayout, SubmitButton, TextField } from "../../components/Form";
import { useForm } from "../../useForm";

/**
 * For church contacts whose team a Qrono sales agent set up (PRD §12.4): choose a password from
 * the emailed link, then go straight to the team.
 */
export function Welcome() {
  const [params] = useSearchParams();
  const token = params.get("token");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const form = useForm();
  const { refresh } = useAuth();
  const navigate = useNavigate();

  const submit = form.handle(async () => {
    if (password !== confirm) {
      form.setFields({ confirm: "The passwords don't match." });
      return;
    }
    await api<{ user: User }>("/auth/setup-account", { body: { token, password } });
    await refresh();
    navigate("/admin", { replace: true });
  });

  if (!token) {
    return (
      <AuthLayout title="This link isn't complete">
        <Alert>Open the link from the email again, or ask your Qrono agent to send a new one.</Alert>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Welcome to Qrono" subtitle="Your team is ready, with a free 7-day trial. Choose a password to get started.">
      <form onSubmit={submit} noValidate>
        <Alert>
          {form.error}
          {form.error?.includes("expired") && (
            <>
              {" "}
              <Link to="/forgot-password">Get a new link</Link>
            </>
          )}
        </Alert>
        <TextField label="Password" type="password" value={password} onChange={setPassword} error={form.fields.password} hint="At least 10 characters." autoComplete="new-password" required />
        <TextField label="Confirm password" type="password" value={confirm} onChange={setConfirm} error={form.fields.confirm} autoComplete="new-password" required />
        <SubmitButton busy={form.busy}>Start using Qrono</SubmitButton>
      </form>
    </AuthLayout>
  );
}
