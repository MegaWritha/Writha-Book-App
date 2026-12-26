import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Linking, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { arrayUnion, collection, doc, onSnapshot, query, setDoc, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";

type Lesson = { id: string; title: string; content: string; videoUrl?: string; order: number };
type Course = { id: string; title: string; description?: string; subject?: string; objectives?: string[]; lessons?: Lesson[] };

export default function EducationCoursesScreen() {
  const router = useRouter();
  const uid = auth.currentUser?.uid || "";
  const { isDark } = useTheme();
  const t = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(t), [t]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [completed, setCompleted] = useState<Record<string, string[]>>({});
  const [selected, setSelected] = useState<Course | null>(null);
  const [lessonIndex, setLessonIndex] = useState(0);
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const unsubscribeCourses = onSnapshot(query(collection(db, "courses"), where("status", "==", "published")),
      (snapshot) => { setCourses(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Course))); setLoading(false); },
      (reason) => { setError(reason.message || "Courses could not load."); setLoading(false); });
    const unsubscribeProgress = uid ? onSnapshot(collection(db, "users", uid, "learningProgress"),
      (snapshot) => setCompleted(Object.fromEntries(snapshot.docs.map((item) => [item.id, item.data().completedLessonIds || []]))),
      (reason) => setError(reason.message || "Learning progress could not load.")) : undefined;
    return () => { unsubscribeCourses(); unsubscribeProgress?.(); };
  }, [uid]);

  const openCourse = (course: Course) => { setSelected(course); setLessonIndex(0); };
  const markComplete = async (course: Course, lesson: Lesson) => {
    if (!uid) { setError("Sign in to save your lesson progress."); return; }
    setBusy(lesson.id); setError("");
    try { await setDoc(doc(db, "users", uid, "learningProgress", course.id), { courseId: course.id, completedLessonIds: arrayUnion(lesson.id), updatedAt: new Date() }, { merge: true }); }
    catch (reason: any) { setError(reason?.message || "Could not save lesson progress."); }
    finally { setBusy(""); }
  };

  if (selected) {
    const lesson = [...(selected.lessons || [])].sort((a, b) => a.order - b.order)[lessonIndex];
    return <View style={styles.screen}><StatusBar barStyle={t.statusBar} /><View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => setSelected(null)} accessibilityLabel="Back to courses"><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View style={{ flex: 1 }}><Text style={styles.title}>{selected.title}</Text><Text style={styles.subtitle}>{lesson ? `Lesson ${lessonIndex + 1} of ${selected.lessons?.length || 0}` : selected.subject}</Text></View></View>
      {!lesson ? <Text style={styles.error}>This course has no lessons yet.</Text> : <ScrollView contentContainerStyle={styles.content}><Text style={styles.lessonTitle}>{lesson.title}</Text><Text style={styles.lessonBody}>{lesson.content}</Text>{lesson.videoUrl ? <TouchableOpacity onPress={() => void Linking.openURL(lesson.videoUrl!)} style={styles.videoLink}><Ionicons name="play-circle-outline" size={20} color={t.blue} /><Text style={styles.videoText}>Open lesson video</Text></TouchableOpacity> : null}<TouchableOpacity disabled={!!busy || completed[selected.id]?.includes(lesson.id)} onPress={() => void markComplete(selected, lesson)} style={[styles.primary, completed[selected.id]?.includes(lesson.id) && styles.done]}>{busy === lesson.id ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>{completed[selected.id]?.includes(lesson.id) ? "Lesson completed" : "Mark lesson complete"}</Text>}</TouchableOpacity><View style={styles.lessonNav}><TouchableOpacity disabled={lessonIndex === 0} onPress={() => setLessonIndex((i) => i - 1)} style={styles.navButton}><Text style={styles.navText}>Previous lesson</Text></TouchableOpacity><TouchableOpacity disabled={lessonIndex >= (selected.lessons?.length || 0) - 1} onPress={() => setLessonIndex((i) => i + 1)} style={styles.navButton}><Text style={styles.navText}>Next lesson</Text></TouchableOpacity></View></ScrollView>}
    </View>;
  }
  return <View style={styles.screen}><StatusBar barStyle={t.statusBar} /><View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => safeBack(router)} accessibilityLabel="Back to Education"><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View><Text style={styles.title}>COURSES & LESSONS</Text><Text style={styles.subtitle}>Free learning programmes from Writha</Text></View></View>{!!error && <Text style={styles.error}>{error}</Text>}{loading ? <ActivityIndicator color={t.accent} style={{ marginTop: 45 }} /> : <ScrollView contentContainerStyle={styles.content}>{courses.length === 0 ? <View style={styles.empty}><Ionicons name="school-outline" size={24} color={t.textMuted} /><Text style={styles.emptyText}>No courses are published yet. Check back as new lessons are added.</Text></View> : courses.map((course) => { const lessons = course.lessons || []; const done = completed[course.id]?.length || 0; return <TouchableOpacity key={course.id} style={styles.courseCard} onPress={() => openCourse(course)} accessibilityRole="button"><View style={styles.courseIcon}><Ionicons name="book-outline" size={22} color={t.accent} /></View><View style={{ flex: 1 }}><Text style={styles.courseTitle}>{course.title}</Text><Text style={styles.courseMeta}>{course.subject || "Learning"} · {lessons.length} lesson{lessons.length === 1 ? "" : "s"}</Text><Text style={styles.courseDescription} numberOfLines={2}>{course.description}</Text>{lessons.length > 0 && <Text style={styles.progress}>{Math.min(done, lessons.length)} of {lessons.length} lessons completed</Text>}</View><Ionicons name="chevron-forward" size={18} color={t.textMuted} /></TouchableOpacity>; })}</ScrollView>}</View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({ screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 15, paddingTop: 52, paddingBottom: 13, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1 }, subtitle: { color: t.textMuted, fontSize: 10, marginTop: 4 }, content: { padding: 15, paddingBottom: 40 }, courseCard: { flexDirection: "row", alignItems: "center", gap: 11, padding: 13, borderRadius: 14, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, marginBottom: 9 }, courseIcon: { width: 42, height: 42, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: t.ui2 }, courseTitle: { color: t.text, fontSize: 13, fontWeight: "800" }, courseMeta: { color: t.accent, fontSize: 10, marginTop: 4 }, courseDescription: { color: t.textMuted, fontSize: 11, lineHeight: 16, marginTop: 5 }, progress: { color: t.green, fontSize: 10, fontWeight: "700", marginTop: 6 }, empty: { flexDirection: "row", alignItems: "center", gap: 10, padding: 16, backgroundColor: t.ui, borderRadius: 13 }, emptyText: { flex: 1, color: t.textMuted, fontSize: 12, lineHeight: 18 }, lessonTitle: { color: t.text, fontSize: 23, lineHeight: 30, fontWeight: "900", marginBottom: 17 }, lessonBody: { color: t.text, fontSize: 15, lineHeight: 25 }, videoLink: { flexDirection: "row", gap: 8, alignItems: "center", paddingVertical: 13 }, videoText: { color: t.blue, fontSize: 12, fontWeight: "700" }, primary: { minHeight: 43, paddingHorizontal: 14, borderRadius: 11, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", marginTop: 20 }, done: { backgroundColor: t.green }, primaryText: { color: t.bg, fontSize: 11, fontWeight: "900" }, lessonNav: { flexDirection: "row", justifyContent: "space-between", marginTop: 16 }, navButton: { minHeight: 39, justifyContent: "center", paddingHorizontal: 10, borderRadius: 10, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, navText: { color: t.text, fontSize: 10, fontWeight: "700" }, error: { color: t.red, fontSize: 11, padding: 14 } });
