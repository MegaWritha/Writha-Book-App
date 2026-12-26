import React, { useMemo } from "react";
import { ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";

export default function EducationScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();
  const theme = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(theme), [theme]);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <StatusBar barStyle={theme.statusBar} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.eyebrow}>WRITHA EDUCATION</Text>
        <Text style={styles.title}>Learn at your pace.</Text>
        <Text style={styles.subtitle}>
          Find learning resources and study with the Writha community.
        </Text>

        <View style={styles.sectionHeading}>
          <Text style={styles.sectionTitle}>Start learning</Text>
          <Text style={styles.sectionCaption}>Use the reading and community tools already on Writha.</Text>
        </View>

        <TouchableOpacity
          style={styles.actionCard}
          onPress={() => router.push("/(tabs)/library" as any)}
          accessibilityRole="button"
          accessibilityLabel="Open the Writha library"
        >
          <View style={[styles.iconBox, { backgroundColor: theme.accentDim }]}>
            <MaterialCommunityIcons name="bookshelf" size={23} color={theme.accent} />
          </View>
          <View style={styles.actionCopy}>
            <Text style={styles.actionTitle}>Learning library</Text>
            <Text style={styles.actionText}>Browse books and continue reading with Writha’s reader.</Text>
          </View>
          <Ionicons name="chevron-forward" size={19} color={theme.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.actionCard}
          onPress={() => router.push("/(tabs)/friends?section=groups" as any)}
          accessibilityRole="button"
          accessibilityLabel="Open study communities"
        >
          <View style={[styles.iconBox, { backgroundColor: theme.purpleDim }]}>
            <Ionicons name="people-outline" size={23} color={theme.purple} />
          </View>
          <View style={styles.actionCopy}>
            <Text style={styles.actionTitle}>Study communities</Text>
            <Text style={styles.actionText}>Find a group, share resources and learn together.</Text>
          </View>
          <Ionicons name="chevron-forward" size={19} color={theme.textMuted} />
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  content: { paddingHorizontal: 18, paddingTop: 28, paddingBottom: 36 },
  eyebrow: { color: theme.accent, fontSize: 11, fontWeight: "800", letterSpacing: 2.2 },
  title: { color: theme.text, fontSize: 29, fontWeight: "800", marginTop: 10 },
  subtitle: { color: theme.textMuted, fontSize: 15, lineHeight: 22, marginTop: 8, maxWidth: 520 },
  sectionHeading: { marginTop: 32, marginBottom: 13 },
  sectionTitle: { color: theme.text, fontSize: 17, fontWeight: "800" },
  sectionCaption: { color: theme.textMuted, fontSize: 12, lineHeight: 18, marginTop: 4 },
  actionCard: { minHeight: 94, flexDirection: "row", alignItems: "center", gap: 13, padding: 15, marginBottom: 11, backgroundColor: theme.ui, borderWidth: 1, borderColor: theme.border, borderRadius: 17 },
  iconBox: { width: 46, height: 46, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  actionCopy: { flex: 1, minWidth: 0 },
  actionTitle: { color: theme.text, fontSize: 15, fontWeight: "800" },
  actionText: { color: theme.textMuted, fontSize: 12, lineHeight: 17, marginTop: 4 },
});
