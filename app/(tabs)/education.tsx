import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Image, ScrollView, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { db } from "@/lib/firebase";

type EducationalMaterial = {
  id: string;
  bookId: string;
  title: string;
  subject?: string;
  level?: string;
  examination?: string;
  topic?: string;
  coverUrl?: string;
  authorName?: string;
};

export default function EducationScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();
  const theme = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [materials, setMaterials] = useState<EducationalMaterial[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => onSnapshot(
    query(collection(db, "educational_materials"), where("status", "==", "published"), where("isFree", "==", true), limit(50)),
    (snapshot) => {
      setMaterials(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as EducationalMaterial)));
      setLoadError("");
      setLoading(false);
    },
    (error) => {
      console.error("Could not load Education materials:", error);
      setLoadError("Learning materials could not load. Check your connection and try again.");
      setLoading(false);
    },
  ), []);

  const visibleMaterials = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    if (!term) return materials;
    return materials.filter((item) => `${item.title} ${item.subject || ""} ${item.level || ""} ${item.examination || ""} ${item.topic || ""} ${item.authorName || ""}`.toLocaleLowerCase().includes(term));
  }, [materials, search]);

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
          <Text style={styles.sectionTitle}>Learning library</Text>
          <Text style={styles.sectionCaption}>Free materials open in Writha’s existing book reader.</Text>
        </View>

        <View style={styles.searchBox}>
          <Ionicons name="search" size={17} color={theme.textMuted} />
          <TextInput value={search} onChangeText={setSearch} placeholder="Search title, subject or topic" placeholderTextColor={theme.textMuted} style={styles.searchInput} accessibilityLabel="Search learning materials" />
          {!!search && <TouchableOpacity onPress={() => setSearch("")} accessibilityLabel="Clear search"><Ionicons name="close-circle" size={18} color={theme.textMuted} /></TouchableOpacity>}
        </View>

        {loading ? <ActivityIndicator color={theme.accent} style={{ marginVertical: 28 }} /> : loadError ? (
          <View style={styles.emptyCard}><Ionicons name="cloud-offline-outline" size={23} color={theme.textMuted} /><Text style={styles.emptyText}>{loadError}</Text></View>
        ) : visibleMaterials.length ? visibleMaterials.map((item) => (
          <TouchableOpacity key={item.id} style={styles.materialCard} onPress={() => router.push(`/book/${item.bookId}` as any)} accessibilityRole="button" accessibilityLabel={`Open ${item.title}`}>
            {item.coverUrl ? <Image source={{ uri: item.coverUrl }} style={styles.materialCover} /> : <View style={[styles.materialCover, styles.coverFallback]}><MaterialCommunityIcons name="book-open-page-variant" size={22} color={theme.accent} /></View>}
            <View style={styles.actionCopy}>
              <Text style={styles.actionTitle} numberOfLines={2}>{item.title}</Text>
              <Text style={styles.actionText} numberOfLines={1}>{[item.subject, item.level, item.examination].filter(Boolean).join(" · ") || item.authorName || "Free learning material"}</Text>
              {!!item.topic && <Text style={styles.topicText} numberOfLines={1}>{item.topic}</Text>}
            </View>
            <Ionicons name="chevron-forward" size={19} color={theme.textMuted} />
          </TouchableOpacity>
        )) : <View style={styles.emptyCard}><MaterialCommunityIcons name="bookshelf" size={24} color={theme.textMuted} /><Text style={styles.emptyText}>{search ? "No materials match this search." : "No free learning materials have been added yet."}</Text></View>}

        <View style={styles.sectionHeading}>
          <Text style={styles.sectionTitle}>Practice centre</Text>
          <Text style={styles.sectionCaption}>Prepare with questions published by Writha administrators.</Text>
        </View>
        <TouchableOpacity
          style={styles.actionCard}
          onPress={() => router.push("/education/practice" as any)}
          accessibilityRole="button"
          accessibilityLabel="Open solo practice"
        >
          <View style={[styles.iconBox, { backgroundColor: theme.ui2 }]}>
            <Ionicons name="school-outline" size={23} color={theme.blue} />
          </View>
          <View style={styles.actionCopy}>
            <Text style={styles.actionTitle}>Solo practice</Text>
            <Text style={styles.actionText}>Choose a subject, answer questions and review your result.</Text>
          </View>
          <Ionicons name="chevron-forward" size={19} color={theme.textMuted} />
        </TouchableOpacity>

        <View style={styles.sectionHeading}>
          <Text style={styles.sectionTitle}>Study together</Text>
          <Text style={styles.sectionCaption}>Use Writha’s existing groups to find study partners and share resources.</Text>
        </View>

        <TouchableOpacity
          style={styles.actionCard}
          onPress={() => router.push("/education/communities" as any)}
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
        <TouchableOpacity
          style={styles.actionCard}
          onPress={() => router.push("/education/challenges" as any)}
          accessibilityRole="button"
          accessibilityLabel="Open study challenges"
        >
          <View style={[styles.iconBox, { backgroundColor: theme.purpleDim }]}>
            <Ionicons name="trophy-outline" size={23} color={theme.purple} />
          </View>
          <View style={styles.actionCopy}>
            <Text style={styles.actionTitle}>Study challenges</Text>
            <Text style={styles.actionText}>Challenge a mutual friend or schedule practice with your group.</Text>
          </View>
          <Ionicons name="chevron-forward" size={19} color={theme.textMuted} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.actionCard}
          onPress={() => router.push("/education/progress" as any)}
          accessibilityRole="button"
          accessibilityLabel="Open learning progress"
        >
          <View style={[styles.iconBox, { backgroundColor: theme.purpleDim }]}>
            <Ionicons name="stats-chart-outline" size={23} color={theme.purple} />
          </View>
          <View style={styles.actionCopy}>
            <Text style={styles.actionTitle}>My learning progress</Text>
            <Text style={styles.actionText}>Review practice results and see how you’re improving by subject.</Text>
          </View>
          <Ionicons name="chevron-forward" size={19} color={theme.textMuted} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.actionCard}
          onPress={() => router.push("/education/courses" as any)}
          accessibilityRole="button"
          accessibilityLabel="Open courses and lessons"
        >
          <View style={[styles.iconBox, { backgroundColor: theme.ui2 }]}>
            <Ionicons name="book-outline" size={23} color={theme.accent} />
          </View>
          <View style={styles.actionCopy}>
            <Text style={styles.actionTitle}>Courses & lessons</Text>
            <Text style={styles.actionText}>Follow structured learning programmes and track completed lessons.</Text>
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
  searchBox: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 12, backgroundColor: theme.ui, borderWidth: 1, borderColor: theme.border, borderRadius: 13, marginBottom: 12 },
  searchInput: { flex: 1, color: theme.text, paddingVertical: 10, fontSize: 13 },
  materialCard: { minHeight: 88, flexDirection: "row", alignItems: "center", gap: 12, padding: 11, marginBottom: 9, backgroundColor: theme.ui, borderWidth: 1, borderColor: theme.border, borderRadius: 15 },
  materialCover: { width: 48, height: 66, borderRadius: 7, backgroundColor: theme.ui2 },
  coverFallback: { alignItems: "center", justifyContent: "center" },
  topicText: { color: theme.purple, fontSize: 11, marginTop: 4 },
  emptyCard: { minHeight: 82, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, padding: 16, backgroundColor: theme.ui, borderWidth: 1, borderColor: theme.border, borderRadius: 15 },
  emptyText: { color: theme.textMuted, fontSize: 12, lineHeight: 18, flexShrink: 1 },
});
