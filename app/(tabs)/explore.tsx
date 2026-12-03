import React, { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import GlobalFeedTab from "./feed";
import DiscoverScreen from "./discover";

type ExploreSection = "feed" | "activities";

export default function ExploreScreen() {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const insets = useSafeAreaInsets();
  const { section } = useLocalSearchParams<{ section?: string; eventId?: string }>();
  const requestedSection: ExploreSection = section === "activities" ? "activities" : "feed";
  const [activeSection, setActiveSection] = useState<ExploreSection>(requestedSection);
  const [visited, setVisited] = useState<Record<ExploreSection, boolean>>({
    feed: requestedSection === "feed",
    activities: requestedSection === "activities",
  });

  useEffect(() => {
    setActiveSection(requestedSection);
    setVisited((current) => ({ ...current, [requestedSection]: true }));
  }, [requestedSection]);

  const selectSection = (next: ExploreSection) => {
    setActiveSection(next);
    setVisited((current) => ({ ...current, [next]: true }));
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.sectionBar} accessibilityRole="tablist">
        <TouchableOpacity
          style={[styles.sectionButton, activeSection === "feed" && styles.sectionButtonActive]}
          onPress={() => selectSection("feed")}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeSection === "feed" }}
        >
          <Ionicons name="newspaper-outline" size={16} color={activeSection === "feed" ? THEME.accentText : THEME.textMuted} />
          <Text style={[styles.sectionText, activeSection === "feed" && styles.sectionTextActive]}>Feed</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.sectionButton, activeSection === "activities" && styles.sectionButtonActive]}
          onPress={() => selectSection("activities")}
          accessibilityRole="tab"
          accessibilityState={{ selected: activeSection === "activities" }}
        >
          <Ionicons name="calendar-outline" size={16} color={activeSection === "activities" ? THEME.accentText : THEME.textMuted} />
          <Text style={[styles.sectionText, activeSection === "activities" && styles.sectionTextActive]}>Activities</Text>
        </TouchableOpacity>
      </View>

      <View style={[styles.sectionContent, activeSection !== "feed" && styles.hiddenSection]}>
        {visited.feed && <GlobalFeedTab embedded />}
      </View>
      <View style={[styles.sectionContent, activeSection !== "activities" && styles.hiddenSection]}>
        {visited.activities && <DiscoverScreen embedded />}
      </View>
    </View>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: THEME.bg },
  sectionBar: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingVertical: 9, backgroundColor: THEME.bg, borderBottomWidth: 1, borderBottomColor: THEME.border },
  sectionButton: { flex: 1, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 7, minHeight: 38, borderRadius: 12, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border },
  sectionButtonActive: { backgroundColor: THEME.accent, borderColor: THEME.accent },
  sectionText: { color: THEME.textMuted, fontSize: 12, fontWeight: "800" },
  sectionTextActive: { color: THEME.accentText },
  sectionContent: { flex: 1 },
  hiddenSection: { display: "none" },
});
