import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { TextInput } from "react-native";
import { Button, Chips, Empty, List, Notice, Row, Screen, StagePill } from "../../components/ui";
import { pendingLeads, useSync } from "../../lib/sync";
import { useCached } from "../../lib/useCached";
import { STAGES, STAGE_LABEL, relative, type Prospect, type Stage } from "../../lib/types";
import { colors, font, radius, space } from "../../theme";

/** My prospects, searchable and filtered by stage. Leads logged offline show as "Not sent yet". */
export default function Prospects() {
  useSync();
  const params = useLocalSearchParams<{ stage?: string }>();
  const [stage, setStage] = useState<Stage | "all">((params.stage as Stage) ?? "all");
  const [q, setQ] = useState("");
  const { data, error, refreshing, reload } = useCached<{ prospects: Prospect[] }>("prospects", "/prospects?owner=me");

  const list = useMemo(() => {
    const all = [...pendingLeads(), ...(data?.prospects ?? [])];
    const needle = q.trim().toLowerCase();
    return all.filter(
      (p) =>
        (stage === "all" || p.stage === stage) &&
        (!needle || p.name.toLowerCase().includes(needle) || (p.contact.name ?? "").toLowerCase().includes(needle) || (p.contact.phone ?? "").includes(needle)),
    );
  }, [data, stage, q]);

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <Button label="+ New lead" onPress={() => router.push("/prospects/new")} />
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="Search by church, contact or phone"
        placeholderTextColor={colors.muted}
        accessibilityLabel="Search prospects"
        style={{ minHeight: 48, borderWidth: 1, borderColor: colors.field, borderRadius: radius.sm, backgroundColor: colors.card, paddingHorizontal: space.md, fontSize: 16, color: colors.text, ...font("400") }}
      />
      <Chips value={stage} onChange={setStage} options={[{ value: "all" as const, label: "All" }, ...STAGES.map((s) => ({ value: s, label: STAGE_LABEL[s] }))]} />
      <Notice>{error}</Notice>
      {list.length === 0 ? (
        <Empty>{q || stage !== "all" ? "No prospects match." : "No prospects yet. Log your first church with “New lead”."}</Empty>
      ) : (
        <List>
          {list.map((p) => (
            <Row
              key={p.id}
              title={p.name}
              subtitle={
                p.id.startsWith("local:")
                  ? "Not sent yet: saved on this phone"
                  : [p.city?.name, p.contact.name, p.stage === "trial" && p.team?.trialEndsAt ? `trial ends ${relative(p.team.trialEndsAt)}` : null].filter(Boolean).join(" · ") || undefined
              }
              right={<StagePill stage={p.stage} />}
              onPress={() => router.push(`/prospects/${encodeURIComponent(p.id)}`)}
            />
          ))}
        </List>
      )}
    </Screen>
  );
}
