import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { doc, onSnapshot } from "firebase/firestore";
import { Ionicons } from "@expo/vector-icons";
import { db } from "@/lib/firebase";
import { safeBack } from "@/lib/navigation";
import { useTheme } from "@/contexts/ThemeContext";

const getTheme = (isDark: boolean) => isDark ? {
  bg: "#0F071A", surface: "#1E1135", border: "#3B2560", text: "#EDE8F5", muted: "#A99BBE", accent: "#FFD700",
} : {
  bg: "#F8FAFC", surface: "#FFFFFF", border: "#E2E8F0", text: "#0F172A", muted: "#64748B", accent: "#2563EB",
};

export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { isDark } = useTheme();
  const theme = getTheme(isDark);
  const styles = useMemo(() => createStyles(theme), [isDark]);
  const [post, setPost] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!id) {
      setError(true);
      setLoading(false);
      return;
    }
    return onSnapshot(doc(db, "feed", id), (snapshot) => {
      setPost(snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null);
      setError(false);
      setLoading(false);
    }, () => {
      setError(true);
      setLoading(false);
    });
  }, [id]);

  const openSource = () => {
    if (!post?.originalId) return;
    const sourceId = post.originalId;
    switch (post.sourceType || post.type) {
      case "article": router.push(`/article/${sourceId}` as any); break;
      case "research": router.push(`/research/${sourceId}` as any); break;
      case "weave": router.push(`/weave/${sourceId}` as any); break;
      case "discussion": router.push(`/discussion/${sourceId}` as any); break;
      case "book":
      case "book_update": router.push(`/book/${post.bookId || sourceId}` as any); break;
      case "re-weave": router.push(`/post/${sourceId}` as any); break;
      default:
        if (post.bookId) router.push(`/book/${post.bookId}` as any);
    }
  };

  if (loading) return (
    <View style={styles.center}>
      <ActivityIndicator color={theme.accent} />
      <Text style={styles.muted}>Loading post…</Text>
    </View>
  );

  if (error || !post) return (
    <View style={styles.center}>
      <Ionicons name="alert-circle-outline" size={38} color={theme.accent} />
      <Text style={styles.title}>This post could not be opened</Text>
      <TouchableOpacity onPress={() => safeBack(router, "/(tabs)/feed")} style={styles.backButton}>
        <Text style={styles.backText}>Go back</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />
      <View style={styles.header}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => safeBack(router, "/(tabs)/feed")} style={styles.backButton}>
          <Ionicons name="chevron-back" size={22} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.headerLabel}>POST</Text>
      </View>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.card}>
          <Text style={styles.type}>{String(post.sourceType || post.type || "POST").replaceAll("_", " ").toUpperCase()}</Text>
          {!!post.title && <Text style={styles.title}>{post.title}</Text>}
          <Text style={styles.byline}>{post.authorName || post.displayName || "Writha member"}</Text>
          {!!post.content && <Text style={styles.body}>{post.content}</Text>}
          {!!post.caption && !post.content && <Text style={styles.body}>{post.caption}</Text>}
          {!!post.originalId && !!post.sourceType && (
            <TouchableOpacity accessibilityRole="button" onPress={openSource} style={styles.sourceButton}>
              <Text style={styles.sourceText}>Open original {post.sourceType}</Text>
              <Ionicons name="arrow-forward" size={16} color={theme.accent} />
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24, backgroundColor: theme.bg },
  header: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingTop: 48, paddingBottom: 12, borderBottomWidth: 1, borderColor: theme.border, backgroundColor: theme.surface },
  headerLabel: { color: theme.text, fontSize: 14, fontWeight: "800", letterSpacing: 1 },
  backButton: { minWidth: 40, minHeight: 40, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: theme.border, paddingHorizontal: 12 },
  backText: { color: theme.text, fontWeight: "700" },
  scroll: { padding: 18 },
  card: { backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, borderRadius: 20, padding: 20, gap: 12 },
  type: { color: theme.accent, fontSize: 11, fontWeight: "800", letterSpacing: 1.5 },
  title: { color: theme.text, fontSize: 22, lineHeight: 29, fontWeight: "800", textAlign: "center" },
  byline: { color: theme.muted, fontSize: 13 },
  body: { color: theme.text, fontSize: 16, lineHeight: 25, marginTop: 8 },
  muted: { color: theme.muted },
  sourceButton: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 14, borderRadius: 12, borderWidth: 1, borderColor: theme.border, marginTop: 10 },
  sourceText: { color: theme.accent, fontWeight: "700" },
});
