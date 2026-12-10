import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { shareCode } from "../../lib/share";
import { Button, Card, Empty, List, Notice, Row, Screen, StagePill, Title, styles } from "../../components/ui";
import { useCached } from "../../lib/useCached";
import { pendingLeads, useSync } from "../../lib/sync";
import { STAGES, STAGE_LABEL, naira, relative, shortDate, type Dashboard } from "../../lib/types";
import { useUser } from "../../auth";
import { colors, font, radius, space } from "../../theme";

/** PRD §12.7: my pipeline, follow-ups due and trials ending soon. */
export default function Home() {
  const user = useUser();
  useSync();
  const { data, error, refreshing, reload, savedAt } = useCached<Dashboard>("dashboard", "/dashboard");
  const offlineLeads = pendingLeads().length;
  const rate = data?.conversion.rate == null ? "—" : `${Math.round(data.conversion.rate * 100)}%`;

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <View style={{ backgroundColor: colors.brand, borderRadius: radius.lg, padding: space.lg, flexDirection: "row", alignItems: "center", gap: space.md }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: "#fff", opacity: 0.85, fontSize: 14, ...font("500") }}>Your agent code</Text>
          <Text style={{ color: "#fff", fontSize: 32, letterSpacing: 4, ...font("800") }} accessibilityLabel={`Agent code ${user.agentCode.split("").join(" ")}`}>
            {user.agentCode}
          </Text>
          <Text style={{ color: "#fff", opacity: 0.85, fontSize: 13, ...font("400") }}>Churches enter it when they sign up, so you're credited.</Text>
        </View>
        <Pressable onPress={() => shareCode(user.agentCode)} accessibilityRole="button" style={{ backgroundColor: "#fff", borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Text style={{ color: colors.brandDark, ...font("700") }}>Share</Text>
        </Pressable>
      </View>

      <Button label="+ New lead" onPress={() => router.push("/prospects/new")} />
      <Notice>{error}</Notice>

      {data ? (
        <>
          <Title>My pipeline</Title>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
            {STAGES.map((s) => (
              <Pressable key={s} onPress={() => router.push({ pathname: "/prospects", params: { stage: s } })} style={{ width: "31.5%", backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.md }}>
                <Text style={{ fontSize: 26, color: s === "paid" ? colors.ok : s === "trial" ? "#a86a00" : colors.text, ...font("800") }}>{data.counts[s] + (s === "lead" ? offlineLeads : 0)}</Text>
                <Text style={styles.muted}>{STAGE_LABEL[s]}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flexDirection: "row", gap: space.sm }}>
            {[
              { n: naira(data.revenue.monthKobo), l: "Credited this month" },
              data.commission
                ? { n: naira(data.commission.monthKobo), l: "Commission this month" }
                : { n: naira(data.revenue.totalKobo), l: "Credited in total" },
              { n: rate, l: `Trials paid (${data.conversion.paid}/${data.conversion.trialsStarted})` },
            ].map((x) => (
              <View key={x.l} style={{ flex: 1, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.md }}>
                <Text style={{ fontSize: 17, color: colors.text, ...font("700") }}>{x.n}</Text>
                <Text style={[styles.muted, { fontSize: 13 }]}>{x.l}</Text>
              </View>
            ))}
          </View>

          <Title>Follow-ups due</Title>
          {data.followUps.length === 0 ? (
            <Empty>Nothing due today.{data.upcomingFollowUps ? ` ${data.upcomingFollowUps} coming up this week.` : ""}</Empty>
          ) : (
            <List>
              {data.followUps.map((f) => (
                <Row
                  key={f.id}
                  title={f.prospect.name}
                  subtitle={f.body || "Follow up"}
                  right={<Text style={{ color: f.overdue ? colors.danger : colors.text2, ...font("600") }}>{f.overdue ? `Overdue ${shortDate(f.dueAt)}` : "Today"}</Text>}
                  onPress={() => router.push(`/prospects/${f.prospect.id}`)}
                />
              ))}
            </List>
          )}

          <Title>Trials ending soon</Title>
          {data.trialsEndingSoon.length === 0 ? (
            <Empty>No trials end in the next 3 days.</Empty>
          ) : (
            <List>
              {data.trialsEndingSoon.map((t) => (
                <Row key={t.id} title={t.name} subtitle="Help them choose a plan" right={<StagePill stage="trial" label={`Ends ${relative(t.trialEndsAt)}`} />} onPress={() => router.push(`/prospects/${t.id}`)} />
              ))}
            </List>
          )}

          {data.waitingForContact.length > 0 && (
            <Card title="Waiting for the church">
              <Text style={styles.muted}>You started these trials, but the church's contact hasn't chosen a password yet.</Text>
              {data.waitingForContact.map((w) => (
                <Pressable key={w.id} onPress={() => router.push(`/prospects/${w.id}`)}>
                  <Text style={styles.link}>
                    {w.name} · link sent {relative(w.since)}
                  </Text>
                </Pressable>
              ))}
            </Card>
          )}
          {savedAt ? <Text style={[styles.muted, { textAlign: "center", fontSize: 13 }]}>Updated {relative(new Date(savedAt).toISOString())}. Pull down to refresh.</Text> : null}
        </>
      ) : !error ? (
        <Text style={styles.muted}>Loading…</Text>
      ) : null}
    </Screen>
  );
}
