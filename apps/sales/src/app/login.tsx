import { Link } from "expo-router";
import { useState } from "react";
import { Image, Text, View } from "react-native";
import { useAuth } from "../auth";
import { Button, Field, Notice, Screen, styles } from "../components/ui";
import { ApiError } from "../lib/api";
import { colors, font } from "../theme";

export default function Login() {
  const { logIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await logIn(email, password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't log in.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen edges={["top", "bottom", "left", "right"]}>
      <View style={{ alignItems: "center", gap: 10, marginTop: 40, marginBottom: 12 }}>
        <Image source={require("../../assets/icon.png")} style={{ width: 72, height: 72, borderRadius: 18 }} />
        <Text style={{ fontSize: 26, color: colors.text, ...font("800") }}>
          Qrono <Text style={{ color: colors.brand, ...font("600") }}>Sales</Text>
        </Text>
        <Text style={styles.muted}>For Qrono's sales team</Text>
      </View>
      <Notice>{error}</Notice>
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="username" />
      <Field label="Password" value={password} onChangeText={setPassword} secret autoComplete="current-password" textContentType="password" onSubmitEditing={submit} />
      <Button label="Log in" onPress={submit} busy={busy} />
      <Link href="/forgot-password" style={[styles.link, { textAlign: "center", paddingVertical: 12 }]}>
        Forgot password, or setting one for the first time?
      </Link>
    </Screen>
  );
}
