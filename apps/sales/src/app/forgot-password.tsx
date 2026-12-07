import { useState } from "react";
import { Button, Field, Notice, Screen, styles } from "../components/ui";
import { ApiError, api } from "../lib/api";
import { Text } from "react-native";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/auth/forgot-password", { body: { email: email.trim() } });
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen>
      <Text style={styles.body}>Enter the email your Head of Sales used for your account. We'll email you a link to choose a password; open it on this phone, then come back and log in.</Text>
      {sent ? (
        <Notice kind="success">If {email} has a sales account, a link is on its way. It works for 1 hour.</Notice>
      ) : (
        <>
          <Notice>{error}</Notice>
          <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
          <Button label="Email me a link" onPress={submit} busy={busy} />
        </>
      )}
    </Screen>
  );
}
