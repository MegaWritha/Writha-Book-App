import React, { useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useRouter } from "expo-router";
import { useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { auth } from "@/lib/firebase";
import { groupsService } from "@/app/_social/services/firebaseService";
import { useTheme } from "@/contexts/ThemeContext";

export default function JoinGroupScreen() {
  const { isDark } = useTheme();
  const c = isDark
    ? { bg: "#0F071A", surface: "#1E1135", accent: "#FFD700", text: "#EDE8F5", muted: "#A99BBE", border: "#3B2560", buttonText: "#24143A", error: "#F87171" }
    : { bg: "#F8FAFC", surface: "#FFFFFF", accent: "#6D28D9", text: "#0F172A", muted: "#64748B", border: "#E2E8F0", buttonText: "#FFFFFF", error: "#B91C1C" };
  const styles = useMemo(() => createStyles(c), [isDark]);
  const router = useRouter();
  const params = useLocalSearchParams<{ code?: string | string[] }>();
  const paramCode = Array.isArray(params.code) ? params.code[0] : params.code;
  const [code, setCode] = useState(paramCode?.toUpperCase() || "");
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");

  const join = async () => {
    const userId = auth.currentUser?.uid;
    if (!userId) {
      setError("Sign in before joining a group.");
      return;
    }
    if (!code.trim() || joining) return;
    setJoining(true);
    setError("");
    try {
      const groupId = await groupsService.joinPrivateGroupByCode(code, userId);
      router.replace(`/group/${groupId}` as any);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not join this group.");
    } finally {
      setJoining(false);
    }
  };

  return (
    <View style={styles.container}>
      <TouchableOpacity style={styles.back} onPress={() => router.back()} accessibilityLabel="Go back">
        <Ionicons name="chevron-back" size={23} color={c.text} />
      </TouchableOpacity>
      <View style={styles.card}>
        <View style={styles.icon}><Ionicons name="key-outline" size={25} color={c.accent} /></View>
        <Text style={styles.title}>Join a private group</Text>
        <Text style={styles.description}>Enter the invite code shared by a group member.</Text>
        <TextInput
          style={styles.input}
          value={code}
          onChangeText={(value) => { setCode(value.toUpperCase()); setError(""); }}
          placeholder="INVITE CODE"
          placeholderTextColor={c.muted}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={24}
        />
        {!!error && <Text style={styles.error}>{error}</Text>}
        <TouchableOpacity style={[styles.button, (!code.trim() || joining) && styles.disabled]} onPress={join} disabled={!code.trim() || joining}>
          {joining ? <ActivityIndicator color={c.buttonText} /> : <Text style={styles.buttonText}>Join group</Text>}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const createStyles = (c: { bg: string; surface: string; accent: string; text: string; muted: string; border: string; buttonText: string; error: string }) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.bg, padding: 20, justifyContent: "center" },
  back: { position: "absolute", top: 50, left: 18, width: 42, height: 42, borderRadius: 14, backgroundColor: c.surface, justifyContent: "center", alignItems: "center" },
  card: { width: "100%", maxWidth: 460, alignSelf: "center", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: 22, padding: 24 },
  icon: { width: 52, height: 52, borderRadius: 17, backgroundColor: c.bg, justifyContent: "center", alignItems: "center", marginBottom: 16 },
  title: { color: c.text, fontSize: 23, fontWeight: "900" },
  description: { color: c.muted, fontSize: 14, lineHeight: 20, marginTop: 7, marginBottom: 20 },
  input: { height: 52, borderWidth: 1, borderColor: c.border, borderRadius: 13, backgroundColor: c.bg, color: c.text, paddingHorizontal: 14, fontWeight: "800", letterSpacing: 1.5 },
  error: { color: c.error, fontSize: 13, marginTop: 10 },
  button: { height: 50, borderRadius: 13, backgroundColor: c.accent, alignItems: "center", justifyContent: "center", marginTop: 16 },
  buttonText: { color: c.buttonText, fontWeight: "800", fontSize: 15 },
  disabled: { opacity: 0.5 },
});
