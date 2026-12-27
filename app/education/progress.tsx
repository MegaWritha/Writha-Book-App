import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { collection, getDocs, limit, onSnapshot, orderBy, query, startAfter, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";

type PracticeResult = { id: string; exam?: string; subject?: string; totalQuestions?: number; correctAnswers?: number; incorrectAnswers?: number; unanswered?: number; percentage?: number; timeTakenSeconds?: number; createdAt?: any; review?: { topic?: string; correct?: boolean }[]; practiceType?: string };

export default function LearningProgressScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const t = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(t), [t]);
  const [recentResults, setRecentResults] = useState<PracticeResult[]>([]);
  const [olderResults, setOlderResults] = useState<PracticeResult[]>([]);
  const [pageCursor, setPageCursor] = useState<any>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    return onSnapshot(query(collection(db, "practice_results"), where("userId", "==", uid), orderBy("createdAt", "desc"), limit(50)),
      (snapshot) => { setRecentResults(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as PracticeResult))); setPageCursor((old: any) => old || snapshot.docs.at(-1) || null); setHasMore(snapshot.size === 50); setError(""); setLoading(false); },
      (reason) => { setError(reason.message || "Could not load your practice history."); setLoading(false); });
  }, []);

  const results = useMemo(() => {
    const unique = new Map<string, PracticeResult>();
    [...recentResults, ...olderResults].forEach((item) => unique.set(item.id, item));
    return Array.from(unique.values());
  }, [recentResults, olderResults]);

  const loadMore = async () => {
    const uid = auth.currentUser?.uid;
    if (!uid || !pageCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await getDocs(query(collection(db, "practice_results"), where("userId", "==", uid), orderBy("createdAt", "desc"), startAfter(pageCursor), limit(50)));
      setOlderResults((old) => [...old, ...page.docs.map((item) => ({ id: item.id, ...item.data() } as PracticeResult))]);
      setPageCursor(page.docs.at(-1) || pageCursor);
      setHasMore(page.size === 50);
    } catch (reason: any) { setError(reason?.message || "Could not load older practice history."); }
    finally { setLoadingMore(false); }
  };

  const bySubject = useMemo(() => {
    const map = new Map<string, { exam: string; subject: string; attempts: number; correct: number; answered: number; best: number }>();
    for (const item of results) {
      const exam = item.exam || "Practice";
      const subject = item.subject || "General";
      const key = `${exam}::${subject}`;
      const summary = map.get(key) || { exam, subject, attempts: 0, correct: 0, answered: 0, best: 0 };
      summary.correct += item.correctAnswers || 0;
      summary.answered += Math.max(0, (item.totalQuestions || 0) - (item.unanswered || 0));
      summary.attempts++;
      summary.best = Math.max(summary.best, item.percentage || 0);
      map.set(key, summary);
    }
    return Array.from(map.values()).map((item) => ({ ...item, average: item.answered ? Math.round(item.correct / item.answered * 100) : 0 })).sort((a, b) => a.average - b.average);
  }, [results]);

  const topicPerformance = useMemo(() => {
    const map = new Map<string, { correct: number; total: number }>();
    results.forEach((result) => (result.review || []).forEach((item) => {
      if (!item.topic?.trim()) return;
      const current = map.get(item.topic) || { correct: 0, total: 0 };
      current.total++; if (item.correct) current.correct++;
      map.set(item.topic, current);
    }));
    return Array.from(map.entries()).map(([topic, value]) => ({ topic, ...value, percentage: Math.round(value.correct / value.total * 100) })).sort((a, b) => a.percentage - b.percentage);
  }, [results]);

  const formatDuration = (seconds = 0) => `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  const formatDate = (value: any) => { const date = value?.toDate?.(); return date ? date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "Recently"; };

  return <View style={styles.screen}><StatusBar barStyle={t.statusBar} /><View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => safeBack(router)} accessibilityLabel="Back to Education"><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View><Text style={styles.title}>MY LEARNING</Text><Text style={styles.subtitle}>Your practice results and progress</Text></View></View>
    {loading ? <ActivityIndicator color={t.accent} style={{ marginTop: 48 }} /> : !auth.currentUser ? <Text style={styles.error}>Sign in to view your learning progress.</Text> : error ? <Text style={styles.error}>{error}</Text> : <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.summaryRow}><View style={styles.summaryCard}><Text style={styles.summaryValue}>{results.length}</Text><Text style={styles.summaryLabel}>Sessions</Text></View><View style={styles.summaryCard}><Text style={styles.summaryValue}>{results.reduce((sum, item) => sum + Math.max(0, (item.totalQuestions || 0) - (item.unanswered || 0)), 0)}</Text><Text style={styles.summaryLabel}>Questions answered</Text></View><View style={styles.summaryCard}><Text style={styles.summaryValue}>{(() => { const answered = results.reduce((sum, item) => sum + Math.max(0, (item.totalQuestions || 0) - (item.unanswered || 0)), 0); const correct = results.reduce((sum, item) => sum + (item.correctAnswers || 0), 0); return answered ? `${Math.round(correct / answered * 100)}%` : "—"; })()}</Text><Text style={styles.summaryLabel}>Accuracy</Text></View></View>
      <Text style={styles.section}>BY SUBJECT</Text>
      {bySubject.length === 0 ? <View style={styles.empty}><Ionicons name="bar-chart-outline" size={24} color={t.textMuted} /><Text style={styles.muted}>Your subject performance will appear after you finish a practice session.</Text></View> : bySubject.map((item) => <View key={`${item.exam}-${item.subject}`} style={styles.subjectCard}><View style={styles.subjectHeading}><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{item.subject}</Text><Text style={styles.muted}>{item.exam} · {item.attempts} session{item.attempts === 1 ? "" : "s"}</Text></View><Text style={styles.percent}>{item.average}%</Text></View><View style={styles.bar}><View style={[styles.barFill, { width: `${item.average}%` }]} /></View><Text style={styles.muted}>Best score: {item.best}%</Text></View>)}
      {!!topicPerformance.length && <><Text style={[styles.section, { marginTop: 22 }]}>TOPIC PERFORMANCE</Text>{topicPerformance.map((item) => <View key={item.topic} style={styles.subjectCard}><View style={styles.subjectHeading}><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{item.topic}</Text><Text style={styles.muted}>{item.correct} correct of {item.total} answered across your history</Text></View><Text style={[styles.percent, { color: item.percentage < 60 ? t.red : item.percentage >= 80 ? t.green : t.accent }]}>{item.percentage}%</Text></View><View style={styles.bar}><View style={[styles.barFill, { width: `${item.percentage}%`, backgroundColor: item.percentage < 60 ? t.red : t.green }]} /></View>{item.percentage < 60 && <Text style={styles.muted}>Suggested next step: practise more questions on this topic.</Text>}</View>)}</>}
      {results.length >= 2 && <><Text style={[styles.section, { marginTop: 22 }]}>SCORE TREND · RECENT SESSIONS</Text><View style={styles.trendRow}>{results.slice(0, 8).reverse().map((item) => <View key={`trend-${item.id}`} style={styles.trendItem}><View style={styles.trendTrack}><View style={[styles.trendFill, { height: `${Math.max(5, item.percentage || 0)}%`, backgroundColor: (item.percentage || 0) >= 60 ? t.green : t.red }]} /></View><Text style={styles.trendScore}>{item.percentage || 0}%</Text></View>)}</View><Text style={styles.muted}>Each bar is one completed session, oldest to newest.</Text></>}
      <Text style={[styles.section, { marginTop: 25 }]}>MY PRACTICE HISTORY</Text>
      {results.length === 0 ? <Text style={styles.muted}>No completed practice sessions yet.</Text> : results.map((item) => <TouchableOpacity key={item.id} accessibilityRole="button" accessibilityLabel={`Open ${item.exam || "practice"} ${item.subject || "result"} corrections`} onPress={() => router.push({ pathname: "/education/practice", params: { resultId: item.id } })} style={styles.resultRow}><View style={[styles.resultIcon, { backgroundColor: (item.percentage || 0) >= 50 ? t.green + "22" : t.red + "22" }]}><Ionicons name={(item.percentage || 0) >= 50 ? "checkmark" : "refresh"} size={17} color={(item.percentage || 0) >= 50 ? t.green : t.red} /></View><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{item.subject || "Practice"}{item.practiceType === "mistakes" ? " · Mistakes" : ""}</Text><Text style={styles.muted}>{item.exam || ""} · {formatDate(item.createdAt)} · {formatDuration(item.timeTakenSeconds)}</Text><Text style={styles.muted}>{item.correctAnswers || 0} correct · {item.incorrectAnswers || 0} incorrect · {item.unanswered || 0} unanswered</Text><Text style={styles.muted}>Tap to review corrections</Text></View><Text style={styles.percent}>{item.percentage || 0}%</Text></TouchableOpacity>)}
      {hasMore && <TouchableOpacity disabled={loadingMore} style={[styles.moreButton, { opacity: loadingMore ? 0.6 : 1 }]} onPress={() => void loadMore()}>{loadingMore ? <ActivityIndicator color={t.accent} /> : <Text style={styles.moreText}>Load older practice</Text>}</TouchableOpacity>}
    </ScrollView>}
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 16, paddingTop: 52, paddingBottom: 14, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, letterSpacing: 1.2, fontWeight: "900" }, subtitle: { color: t.textMuted, fontSize: 10, marginTop: 4 }, content: { padding: 15, paddingBottom: 42 }, summaryRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 24 }, summaryCard: { flex: 1, minWidth: 90, minHeight: 76, justifyContent: "center", padding: 10, borderRadius: 14, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, summaryValue: { color: t.accent, fontSize: 20, fontWeight: "900" }, summaryLabel: { color: t.textMuted, fontSize: 9, marginTop: 4 }, section: { color: t.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1.2, marginBottom: 10 }, subjectCard: { padding: 12, marginBottom: 8, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, subjectHeading: { flexDirection: "row", alignItems: "center" }, cardTitle: { color: t.text, fontSize: 12, fontWeight: "800" }, muted: { color: t.textMuted, fontSize: 10, lineHeight: 15, marginTop: 4 }, percent: { color: t.accent, fontSize: 16, fontWeight: "900" }, bar: { height: 6, borderRadius: 4, overflow: "hidden", backgroundColor: t.ui2, marginTop: 10 }, barFill: { height: 6, borderRadius: 4, backgroundColor: t.accent }, trendRow: { height: 112, flexDirection: "row", alignItems: "flex-end", gap: 8, padding: 9, borderRadius: 11, backgroundColor: t.ui }, trendItem: { flex: 1, height: "100%", alignItems: "center", justifyContent: "flex-end", gap: 4 }, trendTrack: { flex: 1, width: "100%", alignItems: "center", justifyContent: "flex-end", backgroundColor: t.ui2, borderRadius: 5, overflow: "hidden" }, trendFill: { width: "100%", minHeight: 5, borderRadius: 5 }, trendScore: { color: t.textMuted, fontSize: 8 }, resultRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 11, marginBottom: 7, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, resultIcon: { width: 32, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center" }, moreButton: { minHeight: 42, borderRadius: 10, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, alignItems: "center", justifyContent: "center", marginTop: 6 }, moreText: { color: t.accent, fontSize: 11, fontWeight: "800" }, empty: { flexDirection: "row", alignItems: "center", gap: 10, padding: 15, borderRadius: 12, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, error: { color: t.red, padding: 16, fontSize: 12 },
});
