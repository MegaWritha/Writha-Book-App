import { safeBack } from "@/lib/navigation";
import React, { useMemo } from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";

export default function GenericActivityScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router)}><Ionicons name="arrow-back" size={26} color={THEME.accent} /></TouchableOpacity>
        <Text style={styles.title}>The Collective Archive</Text>
      </View>
      <View style={styles.empty}>
        <Ionicons name="journal-outline" size={80} color={THEME.ui3} />
        <Text style={styles.emptyText}>Nothing has echoed here yet.</Text>
      </View>
    </View>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  header: { padding: 25, paddingTop: 60, flexDirection: 'row', alignItems: 'center', gap: 15 },
  title: { fontSize: 22, fontWeight: 'bold', color: THEME.accent },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 },
  emptyText: { color: THEME.textMuted, textAlign: 'center', marginTop: 20, fontSize: 16 }
});