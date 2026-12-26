import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { collection, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";

type PracticeResult = { id: string; exam?: string; subject?: string; totalQuestions?: number; correctAnswers?: number; incorrectAnswers?: number; unanswered?: number; percentage?: number; timeTakenSeconds?: number; createdAt?: any };

export default function LearningProgressScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const t = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(t), [t]);
  const [results, setResults] = useState<PracticeResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    return onSnapshot(query(collection(db, "practice_results"), where("userId", "==", uid), orderBy("createdAt", "desc"), limit(50)),
      (snapshot) => { setResults(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as PracticeResult))); setError(""); setLoading(false); },
      (reason) => { setError(reason.message || "Could not load your practice history."); setLoading(false); });
  }, []);

  const bySubject = useMemo(() => {
    const map = new Map<string, { exam: string; subject: string; attempts: number; average: number; best: number }>();
    for (const item of results) {
      const exam = item.exam || "Practice";
      const subject = item.subject || "General";
      const key = `${exam}::${subject}`;
      const summary = map.get(key) || { exam, subject, attempts: 0, average: 0, best: 0 };
      summary.average += item.percentage || 0;
      summary.attempts++;
      summary.best = Math.max(summary.best, item.percentage || 0);
      map.set(key, summary);
    }
    return Array.from(map.values()).map((item) => ({ ...item, average: Math.round(item.average / item.attempts) })).sort((a, b) => a.average - b.average);
  }, [results]);

  const formatDuration = (seconds = 0) => `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  const formatDate = (value: any) => { const date = value?.toDate?.(); return date ? date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "Recently"; };

  return <View style={styles.screen}><StatusBar barStyle={t.statusBar} /><View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => safeBack(router)} accessibilityLabel="Back to Education"><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View><Text style={styles.title}>MY LEARNING</Text><Text style={styles.subtitle}>Your practice results and progress</Text></View></View>
    {loading ? <ActivityIndicator color={t.accent} style={{ marginTop: 48 }} /> : !auth.currentUser ? <Text style={styles.error}>Sign in to view your learning progress.</Text> : error ? <Text style={styles.error}>{error}</Text> : <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.summaryRow}><View style={styles.summaryCard}><Text style={styles.summaryValue}>{results.length}</Text><Text style={styles.summaryLabel}>Practice sessions</Text></View><View style={styles.summaryCard}><Text style={styles.summaryValue}>{results.length ? `${Math.round(results.reduce((sum, item) => sum + (item.percentage || 0), 0) / results.length)}%` : "—"}</Text><Text style={styles.summaryLabel}>Average score</Text></View></View>
      <Text style={styles.section}>BY SUBJECT</Text>
      {bySubject.length === 0 ? <View style={styles.empty}><Ionicons name="bar-chart-outline" size={24} color={t.textMuted} /><Text style={styles.muted}>Your subject performance will appear after you finish a practice session.</Text></View> : bySubject.map((item) => <View key={`${item.exam}-${item.subject}`} style={styles.subjectCard}><View style={styles.subjectHeading}><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{item.subject}</Text><Text style={styles.muted}>{item.exam} · {item.attempts} session{item.attempts === 1 ? "" : "s"}</Text></View><Text style={styles.percent}>{item.average}%</Text></View><View style={styles.bar}><View style={[styles.barFill, { width: `${item.average}%` }]} /></View><Text style={styles.muted}>Best score: {item.best}%</Text></View>)}
      <Text style={[styles.section, { marginTop: 25 }]}>RECENT PRACTICE</Text>
      {results.length === 0 ? <Text style={styles.muted}>No completed practice sessions yet.</Text> : results.map((item) => <View key={item.id} style={styles.resultRow}><View style={[styles.resultIcon, { backgroundColor: (item.percentage || 0) >= 50 ? t.green + "22" : t.red + "22" }]}><Ionicons name={(item.percentage || 0) >= 50 ? "checkmark" : "refresh"} size={17} color={(item.percentage || 0) >= 50 ? t.green : t.red} /></View><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{item.subject || "Practice"}</Text><Text style={styles.muted}>{item.exam || ""} · {formatDate(item.createdAt)} · {formatDuration(item.timeTakenSeconds)}</Text><Text style={styles.muted}>{item.correctAnswers || 0} correct · {item.incorrectAnswers || 0} incorrect · {item.unanswered || 0} unanswered</Text></View><Text style={styles.percent}>{item.percentage || 0}%</Text></View>)}
    </ScrollView>}
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 16, paddingTop: 52, paddingBottom: 14, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, letterSpacing: 1.2, fontWeight: "900" }, subtitle: { color: t.textMuted, fontSize: 10, marginTop: 4 }, content: { padding: 15, paddingBottom: 42 }, summaryRow: { flexDirection: "row", gap: 9, marginBottom: 24 }, summaryCard: { flex: 1, minHeight: 80, justifyContent: "center", padding: 14, borderRadius: 14, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, summaryValue: { color: t.accent, fontSize: 23, fontWeight: "900" }, summaryLabel: { color: t.textMuted, fontSize: 10, marginTop: 4 }, section: { color: t.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1.2, marginBottom: 10 }, subjectCard: { padding: 12, marginBottom: 8, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, subjectHeading: { flexDirection: "row", alignItems: "center" }, cardTitle: { color: t.text, fontSize: 12, fontWeight: "800" }, muted: { color: t.textMuted, fontSize: 10, lineHeight: 15, marginTop: 4 }, percent: { color: t.accent, fontSize: 16, fontWeight: "900" }, bar: { height: 6, borderRadius: 4, overflow: "hidden", backgroundColor: t.ui2, marginTop: 10 }, barFill: { height: 6, borderRadius: 4, backgroundColor: t.accent }, resultRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 11, marginBottom: 7, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, resultIcon: { width: 32, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center" }, empty: { flexDirection: "row", alignItems: "center", gap: 10, padding: 15, borderRadius: 12, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, error: { color: t.red, padding: 16, fontSize: 12 },
});
