import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Text } from "react-native";
import { Button, Card, Empty, Field, List, Notice, Row, Screen, StagePill, Title, styles } from "../../components/ui";
import { ApiError, api } from "../../lib/api";
import { useCached } from "../../lib/useCached";
import { shortDate, type Claim } from "../../lib/types";

/** PRD §12.5: claim a church that signed up without your code. Needs a connection. */
export default function Claims() {
  const { data, error, refreshing, reload } = useCached<{ mine: Claim[]; toDecide: Claim[] }>("claims", "/claims");
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? "");
  useEffect(() => {
    if (params.email) setEmail(params.email);
  }, [params.email]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);

  const claim = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api<{ claim: Claim }>("/claims", { body: { email: email.trim() } });
      setMessage({ kind: "success", text: res.claim.status === "approved" ? `${res.claim.team.name} is credited to you.` : `Claim sent for ${res.claim.team.name}. Your City Lead will decide.` });
      setEmail("");
      void reload();
    } catch (err) {
      setMessage({ kind: "error", text: err instanceof ApiError ? (err.code === "network" ? "Claiming needs a connection. Try again when you have signal." : err.message) : "That didn't work." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <Card title="Claim a church">
        <Text style={styles.muted}>For a church you brought in that signed up without your code. Enter the exact email they signed up with, within 30 days of signing up.</Text>
        {message ? <Notice kind={message.kind}>{message.text}</Notice> : null}
        <Field label="Their sign-up email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
        <Button label="Claim" onPress={claim} busy={busy} disabled={!email.trim()} />
      </Card>
      <Notice>{error}</Notice>
      {data && data.toDecide.length > 0 && <Notice kind="info">{data.toDecide.length} claims are waiting for your decision. Decide them on crm.qrono.co.uk.</Notice>}
      <Title>Your claims</Title>
      {!data || data.mine.length === 0 ? (
        <Empty>You haven't claimed any churches.</Empty>
      ) : (
        <List>
          {data.mine.map((c) => (
            <Row
              key={c.id}
              title={c.team.name}
              subtitle={`Claimed ${shortDate(c.createdAt)}${c.decidedBy ? ` · ${c.status} by ${c.decidedBy.name}` : ""}${c.note ? ` · “${c.note}”` : ""}`}
              right={<StagePill stage={c.status === "approved" ? "paid" : c.status === "rejected" ? "cancelled" : "trial"} label={c.status === "pending" ? "Waiting" : c.status === "approved" ? "Approved" : "Rejected"} />}
            />
          ))}
        </List>
      )}
    </Screen>
  );
}
