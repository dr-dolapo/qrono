import QRCode from "qrcode";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { ApiError, api, type Me, type Staff } from "../api";
import { useAuth } from "../auth";
import { Alert, AuthCard } from "../components";

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run, setError };
}

/** Step 1: email and password. */
export function SignIn() {
  const { refresh, setMe } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { busy, error, run } = useSubmit();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const signedOut = (location.state as { signedOut?: string } | null)?.signedOut;

  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      const res = await api<{ next: "code" | "setup" | "done"; staff?: Staff; sessionEndsAt?: string }>("/auth/login", { body: { email, password } });
      if (res.next === "done") {
        // Two-step sign-in is off for now: the password was enough.
        setMe({ staff: res.staff!, stage: "full", sessionEndsAt: res.sessionEndsAt });
        await refresh();
        navigate("/", { replace: true });
        return;
      }
      await refresh();
      navigate(res.next === "setup" ? "/sign-in/setup" : "/sign-in/code", { replace: true });
    });
  }
  return (
    <AuthCard title="Sign in">
      <Alert kind="info">{signedOut}</Alert>
      <Alert>{error}</Alert>
      <form onSubmit={submit} className="form">
        <label>
          Email
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </label>
        <label>
          Password
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <button className="button primary" disabled={busy}>
          {busy ? "Checking…" : "Continue"}
        </button>
      </form>
      <p className="small">
        <Link to="/forgot-password">Forgot password, or first time here?</Link>
      </p>
    </AuthCard>
  );
}

/** Step 2: the code from the authenticator app, or a recovery code. */
export function SignInCode() {
  const { me, setMe } = useAuth();
  const navigate = useNavigate();
  const { busy, error, run } = useSubmit();
  const [recovery, setRecovery] = useState(false);
  const [value, setValue] = useState("");
  useEffect(() => {
    if (me && me.stage !== "password") navigate(me.stage === "full" ? "/" : "/sign-in", { replace: true });
  }, [me, navigate]);

  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      const res = await api<{ staff: Staff; sessionEndsAt: string; recoveryCodesLeft?: number }>("/auth/code", { body: recovery ? { recoveryCode: value } : { code: value } });
      setMe({ staff: res.staff, stage: "full", sessionEndsAt: res.sessionEndsAt, recoveryCodesLeft: res.recoveryCodesLeft });
      navigate("/", { replace: true });
    });
  }
  return (
    <AuthCard
      title={recovery ? "Use a recovery code" : "Enter your code"}
      intro={recovery ? "One of the 10 codes you saved when you set up two-step sign-in. Each works once." : "Open your authenticator app and enter the 6-digit code for Qrono Console."}
    >
      <Alert>{error}</Alert>
      <form onSubmit={submit} className="form">
        <label>
          {recovery ? "Recovery code" : "6-digit code"}
          <input
            key={String(recovery)}
            className={recovery ? "code-input" : "code-input code-digits"}
            inputMode={recovery ? "text" : "numeric"}
            autoComplete="one-time-code"
            placeholder={recovery ? "K7MX-9TPD" : "123 456"}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
            autoFocus
          />
        </label>
        <button className="button primary" disabled={busy}>
          {busy ? "Checking…" : "Sign in"}
        </button>
      </form>
      <p className="small">
        <button type="button" className="link" onClick={() => (setRecovery(!recovery), setValue(""))}>
          {recovery ? "Use the authenticator app instead" : "Lost your phone? Use a recovery code"}
        </button>
      </p>
    </AuthCard>
  );
}

/** First sign-in: scan the QR code, enter the first code, then save the recovery codes. */
export function SignInSetup() {
  const { me, setMe } = useAuth();
  const navigate = useNavigate();
  const { busy, error, run, setError } = useSubmit();
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [done, setDone] = useState<{ me: Me; codes: string[] } | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (done) return;
    if (me && me.stage !== "setup") {
      navigate(me.stage === "full" ? "/" : "/sign-in", { replace: true });
      return;
    }
    if (me?.stage === "setup" && !setup) {
      api<{ secret: string; uri: string }>("/auth/setup")
        .then(async (s) => setSetup({ ...s, qr: await QRCode.toString(s.uri, { type: "svg", margin: 1, color: { dark: "#08090c", light: "#ffffff" } }) }))
        .catch((err) => setError(err instanceof ApiError ? err.message : "Couldn't start setting up. Sign in again."));
    }
  }, [me, setup, done, navigate, setError]);

  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      const res = await api<{ staff: Staff; sessionEndsAt: string; recoveryCodes: string[] }>("/auth/setup", { body: { code } });
      setDone({ me: { staff: res.staff, stage: "full", sessionEndsAt: res.sessionEndsAt, recoveryCodesLeft: res.recoveryCodes.length }, codes: res.recoveryCodes });
    });
  }

  if (done) {
    const text = ["Qrono Console recovery codes", `For ${done.me.staff!.email}. Each code works once.`, "", ...done.codes].join("\n");
    return (
      <AuthCard title="Save your recovery codes" intro="If you lose your phone, each of these lets you sign in once. They won't be shown again.">
        <ol className="codes">
          {done.codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ol>
        <div className="row">
          <button type="button" className="button" onClick={() => void navigator.clipboard?.writeText(text)}>
            Copy
          </button>
          <a className="button" download="qrono-console-recovery-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}>
            Download
          </a>
        </div>
        <label className="check">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I've saved them somewhere safe, away from my phone
        </label>
        <button
          className="button primary"
          disabled={!saved}
          onClick={() => {
            setMe(done.me);
            navigate("/", { replace: true });
          }}
        >
          Go to the Console
        </button>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Set up two-step sign-in" intro="The Console needs a code from an authenticator app every time you sign in.">
      <Alert>{error}</Alert>
      <ol className="steps">
        <li>Install an authenticator app if you don't have one: Google Authenticator, Microsoft Authenticator or 1Password.</li>
        <li>In the app, add an account and scan this code.</li>
      </ol>
      <div className="qr" aria-busy={!setup}>
        {setup ? <div dangerouslySetInnerHTML={{ __html: setup.qr }} role="img" aria-label="QR code for your authenticator app" /> : null}
      </div>
      {setup && (
        <details className="small">
          <summary>Can't scan it? Type this key instead</summary>
          <code className="secret">{setup.secret.match(/.{1,4}/g)!.join(" ")}</code>
        </details>
      )}
      <form onSubmit={submit} className="form">
        <label>
          3. Enter the 6-digit code it shows
          <input className="code-input code-digits" inputMode="numeric" autoComplete="one-time-code" placeholder="123 456" value={code} onChange={(e) => setCode(e.target.value)} required />
        </label>
        <button className="button primary" disabled={busy || !setup}>
          {busy ? "Checking…" : "Turn on two-step sign-in"}
        </button>
      </form>
    </AuthCard>
  );
}

export function ForgotPassword() {
  const { busy, error, run } = useSubmit();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  return (
    <AuthCard title="Choose a password" intro="We'll email a link to choose a password, if that email belongs to a Qrono staff account.">
      <Alert>{error}</Alert>
      {sent ? (
        <Alert kind="success">If {email} is a staff account, a link is on its way. It works for 1 hour.</Alert>
      ) : (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api("/auth/forgot-password", { body: { email } });
              setSent(true);
            });
          }}
        >
          <label>
            Email
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
          <button className="button primary" disabled={busy}>
            {busy ? "Sending…" : "Email me a link"}
          </button>
        </form>
      )}
      <p className="small">
        <Link to="/sign-in">Back to sign in</Link>
      </p>
    </AuthCard>
  );
}

export function SetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { busy, error, run } = useSubmit();
  const [password, setPassword] = useState("");
  return (
    <AuthCard title="Choose a password" intro="At least 12 characters. A few unrelated words make a good one.">
      <Alert>{error}</Alert>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api("/auth/set-password", { body: { token: params.get("token") ?? "", password } });
            navigate("/sign-in", { replace: true, state: { signedOut: "Password saved. Sign in with it now." } });
          });
        }}
      >
        <label>
          New password
          <input type="password" autoComplete="new-password" minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
        </label>
        <button className="button primary" disabled={busy}>
          {busy ? "Saving…" : "Save password"}
        </button>
      </form>
    </AuthCard>
  );
}
