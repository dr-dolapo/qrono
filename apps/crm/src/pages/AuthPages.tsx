import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import { Alert, AuthCard, Submit, TextField } from "../components/ui";
import { useForm } from "../useForm";

export function Login() {
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const form = useForm();
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const next = params.get("next");
  const submit = form.handle(async () => {
    await api("/auth/login", { body: { email, password } });
    await refresh();
    navigate(next?.startsWith("/") ? next : "/", { replace: true });
  });
  return (
    <AuthCard title="Log in" subtitle="For Qrono's sales team.">
      <form onSubmit={submit} noValidate>
        <Alert>{form.error}</Alert>
        <TextField label="Email" type="email" inputMode="email" autoComplete="email" value={email} onChange={setEmail} error={form.fields.email} required />
        <TextField label="Password" type="password" autoComplete="current-password" value={password} onChange={setPassword} error={form.fields.password} required />
        <Submit busy={form.busy}>Log in</Submit>
      </form>
      <p className="auth-foot">
        <Link to="/forgot-password">Forgot password, or setting one for the first time?</Link>
      </p>
    </AuthCard>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const form = useForm();
  const submit = form.handle(async () => {
    await api("/auth/forgot-password", { body: { email } });
    setSent(true);
  });
  return (
    <AuthCard title="Choose a password" subtitle="Enter the email your Head of Sales used for your account. We'll email you a link.">
      {sent ? (
        <Alert kind="success">If {email} has a sales account, a link is on its way. It works for 1 hour. Check your spam folder if it doesn't arrive.</Alert>
      ) : (
        <form onSubmit={submit} noValidate>
          <Alert>{form.error}</Alert>
          <TextField label="Email" type="email" inputMode="email" autoComplete="email" value={email} onChange={setEmail} error={form.fields.email} required />
          <Submit busy={form.busy}>Email me a link</Submit>
        </form>
      )}
      <p className="auth-foot">
        <Link to="/login">Back to log in</Link>
      </p>
    </AuthCard>
  );
}

export function SetPassword() {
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
    await api("/auth/set-password", { body: { token, password } });
    await refresh();
    navigate("/", { replace: true });
  });
  if (!token) {
    return (
      <AuthCard title="This link isn't complete">
        <Alert>Open the link from the email again, or ask for a new one.</Alert>
        <Link className="button button-primary" to="/forgot-password">
          Get a new link
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Choose your password" subtitle="You'll use it to log in to Qrono Sales on your phone or computer.">
      <form onSubmit={submit} noValidate>
        <Alert>
          {form.error}
          {form.lastError?.code === "token_invalid" && (
            <>
              {" "}
              <Link to="/forgot-password">Get a new link</Link>
            </>
          )}
        </Alert>
        <TextField label="Password" type="password" autoComplete="new-password" value={password} onChange={setPassword} error={form.fields.password} hint="At least 10 characters." required />
        <TextField label="Confirm password" type="password" autoComplete="new-password" value={confirm} onChange={setConfirm} error={form.fields.confirm} required />
        <Submit busy={form.busy}>Save and log in</Submit>
      </form>
    </AuthCard>
  );
}
