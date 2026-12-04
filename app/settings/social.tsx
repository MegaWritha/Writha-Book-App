import { safeBack } from "@/lib/navigation";
import React from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "@/contexts/ThemeContext";

export default function SocialSettings() {
  const router = useRouter();
  const { colors } = useTheme();
  const styles = StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.background, padding: 20, paddingTop: 60 },
    header: { flexDirection: "row", alignItems: "center", gap: 14, marginBottom: 26 },
    back: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
    title: { color: colors.text, fontSize: 19, fontWeight: "900" },
    description: { color: colors.textMuted, fontSize: 14, lineHeight: 21, marginBottom: 22 },
    row: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 12, flexDirection: "row", alignItems: "center", gap: 13 },
    icon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.surfaceSecondary, alignItems: "center", justifyContent: "center" },
    text: { flex: 1, color: colors.text, fontSize: 15, fontWeight: "700" },
  });
  return <View style={styles.page}>
    <View style={styles.header}>
      <TouchableOpacity style={styles.back} onPress={() => safeBack(router)}><Ionicons name="chevron-back" size={22} color={colors.primary} /></TouchableOpacity>
      <Text style={styles.title}>Social & safety</Text>
    </View>
    <Text style={styles.description}>Manage the parts of your account that control who can find you and who you have blocked.</Text>
    <TouchableOpacity style={styles.row} onPress={() => router.push("/blocked-users" as any)}>
      <View style={styles.icon}><Ionicons name="person-remove-outline" size={19} color={colors.primary} /></View>
      <Text style={styles.text}>Blocked users</Text><Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
    </TouchableOpacity>
    <TouchableOpacity style={styles.row} onPress={() => router.push("/edit-profile" as any)}>
      <View style={styles.icon}><Ionicons name="eye-off-outline" size={19} color={colors.primary} /></View>
      <Text style={styles.text}>Profile visibility</Text><Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
    </TouchableOpacity>
  </View>;
}
