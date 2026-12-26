import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { addDoc, arrayUnion, collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";
import { useAdminAccess } from "@/lib/useAdminAccess";

type Lesson = { id: string; title: string; content: string; videoUrl?: string; order: number };
type Course = { id: string; title: string; description?: string; subject?: string; objectives?: string[]; lessons?: Lesson[]; status: "draft" | "published" | "archived"; updatedAt?: any };

export default function CoursesAdminScreen() {
  const router = useRouter();
  const access = useAdminAccess();
  const { isDark } = useTheme();
  const t = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(t), [t]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [objectives, setObjectives] = useState("");
  const [lessonTitle, setLessonTitle] = useState("");
  const [lessonContent, setLessonContent] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = courses.find((item) => item.id === selectedId);

  useEffect(() => {
    if (access !== "allowed") return;
    return onSnapshot(query(collection(db, "courses"), orderBy("updatedAt", "desc"), limit(100)),
      (snapshot) => setCourses(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Course))),
      (reason) => setError(reason.message));
  }, [access]);

  const beginEdit = (course: Course) => { setSelectedId(course.id); setTitle(course.title); setSubject(course.subject || ""); setDescription(course.description || ""); setObjectives((course.objectives || []).join("\n")); };
  const clear = () => { setSelectedId(""); setTitle(""); setSubject(""); setDescription(""); setObjectives(""); setLessonTitle(""); setLessonContent(""); setVideoUrl(""); setError(""); };
  const saveCourse = async () => {
    if (!title.trim() || !subject.trim() || !description.trim()) { setError("Add a course title, subject and description."); return; }
    setBusy(true); setError("");
    try {
      const payload = { title: title.trim(), subject: subject.trim(), description: description.trim(), objectives: objectives.split("\n").map((line) => line.trim()).filter(Boolean), updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid || "" };
      if (selectedId) await updateDoc(doc(db, "courses", selectedId), payload);
      else {
        const created = await addDoc(collection(db, "courses"), { ...payload, lessons: [], status: "draft", isFree: true, createdAt: serverTimestamp(), createdBy: auth.currentUser?.uid || "" });
        setSelectedId(created.id);
      }
    } catch (reason: any) { setError(reason?.message || "Could not save this course."); }
    finally { setBusy(false); }
  };
  const addLesson = async () => {
    if (!selected || !lessonTitle.trim() || !lessonContent.trim()) { setError("Save the course first, then enter a lesson title and content."); return; }
    setBusy(true); setError("");
    try {
      const lesson: Lesson = { id: doc(collection(db, "courses")).id, title: lessonTitle.trim(), content: lessonContent.trim(), videoUrl: videoUrl.trim(), order: (selected.lessons || []).length };
      await updateDoc(doc(db, "courses", selected.id), { lessons: arrayUnion(lesson), updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid || "" });
      setLessonTitle(""); setLessonContent(""); setVideoUrl("");
    } catch (reason: any) { setError(reason?.message || "Could not add this lesson."); }
    finally { setBusy(false); }
  };
  const setStatus = async (course: Course, status: Course["status"]) => {
    setBusy(true); setError("");
    try { await updateDoc(doc(db, "courses", course.id), { status, updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid || "" }); }
    catch (reason: any) { setError(reason?.message || "Could not update this course."); }
    finally { setBusy(false); }
  };
  const confirmPublish = (course: Course) => {
    const status = course.status === "published" ? "archived" : "published";
    const run = () => void setStatus(course, status);
    if (Platform.OS === "web") { if (window.confirm(`${status === "published" ? "Publish" : "Archive"} “${course.title}”?`)) run(); }
    else Alert.alert(`${status === "published" ? "Publish" : "Archive"} course?`, course.title, [{ text: "Cancel", style: "cancel" }, { text: status === "published" ? "Publish" : "Archive", onPress: run }]);
  };

  if (access !== "allowed") return <View style={styles.screen}><ActivityIndicator color={t.accent} style={{ marginTop: 75 }} /><Text style={styles.muted}>Verifying administrator access…</Text></View>;
  return <View style={styles.screen}><View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => safeBack(router)} accessibilityLabel="Back to admin dashboard"><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View><Text style={styles.title}>COURSES & LESSONS</Text><Text style={styles.muted}>Manage free learning courses</Text></View></View>{!!error && <Text style={styles.error}>{error}</Text>}
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.section}>{selected ? "COURSE DETAILS" : "NEW COURSE"}</Text>
      <TextInput value={title} onChangeText={setTitle} placeholder="Course title" placeholderTextColor={t.textMuted} style={styles.input} />
      <TextInput value={subject} onChangeText={setSubject} placeholder="Subject or category" placeholderTextColor={t.textMuted} style={styles.input} />
      <TextInput value={description} onChangeText={setDescription} placeholder="Course description" placeholderTextColor={t.textMuted} multiline style={[styles.input, styles.multiline]} />
      <TextInput value={objectives} onChangeText={setObjectives} placeholder="Learning objectives (one per line)" placeholderTextColor={t.textMuted} multiline style={[styles.input, styles.multiline]} />
      <TouchableOpacity disabled={busy} style={styles.primary} onPress={() => void saveCourse()}>{busy ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>{selected ? "Save course details" : "Create course draft"}</Text>}</TouchableOpacity>
      {selected && <><Text style={[styles.section, { marginTop: 23 }]}>LESSONS · {selected.lessons?.length || 0}</Text>{selected.lessons?.map((lesson, index) => <View key={lesson.id} style={styles.lessonRow}><Text style={styles.lessonOrder}>{index + 1}.</Text><View style={{ flex: 1 }}><Text style={styles.rowTitle}>{lesson.title}</Text><Text style={styles.muted} numberOfLines={2}>{lesson.content}</Text></View></View>)}
        <TextInput value={lessonTitle} onChangeText={setLessonTitle} placeholder="New lesson title" placeholderTextColor={t.textMuted} style={styles.input} />
        <TextInput value={lessonContent} onChangeText={setLessonContent} placeholder="Lesson text or study notes" placeholderTextColor={t.textMuted} multiline style={[styles.input, styles.multiline, { minHeight: 115 }]} />
        <TextInput value={videoUrl} onChangeText={setVideoUrl} placeholder="Optional video link" placeholderTextColor={t.textMuted} style={styles.input} />
        <TouchableOpacity disabled={busy} style={styles.secondary} onPress={() => void addLesson()}><Text style={styles.secondaryText}>Add lesson</Text></TouchableOpacity>
      </>}
      <TouchableOpacity onPress={clear} style={styles.cancel}><Text style={styles.muted}>Start another course</Text></TouchableOpacity>
      <Text style={[styles.section, { marginTop: 24 }]}>COURSE LIBRARY · {courses.length}</Text>
      {courses.length === 0 ? <Text style={styles.muted}>No courses yet.</Text> : courses.map((course) => <View key={course.id} style={styles.courseRow}><TouchableOpacity style={{ flex: 1 }} onPress={() => beginEdit(course)}><Text style={styles.rowTitle}>{course.title}</Text><Text style={styles.muted}>{course.subject} · {course.lessons?.length || 0} lessons · {course.status}</Text></TouchableOpacity><TouchableOpacity disabled={busy || (course.status !== "published" && !(course.lessons?.length))} onPress={() => confirmPublish(course)} style={styles.statusButton}><Text style={[styles.statusText, { color: course.status === "published" ? t.red : t.green }]}>{course.status === "published" ? "Archive" : "Publish"}</Text></TouchableOpacity></View>)}
    </ScrollView>
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({ screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 15, paddingTop: 52, paddingBottom: 13, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1 }, content: { padding: 15, paddingBottom: 42 }, section: { color: t.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1.2, marginBottom: 9 }, input: { minHeight: 43, borderRadius: 11, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui, color: t.text, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 9, fontSize: 12 }, multiline: { minHeight: 75, textAlignVertical: "top" }, primary: { minHeight: 43, borderRadius: 11, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 }, primaryText: { color: t.bg, fontSize: 11, fontWeight: "900" }, secondary: { minHeight: 41, borderRadius: 11, backgroundColor: t.ui2, alignItems: "center", justifyContent: "center" }, secondaryText: { color: t.text, fontSize: 11, fontWeight: "800" }, lessonRow: { flexDirection: "row", gap: 9, padding: 10, borderRadius: 10, backgroundColor: t.ui, marginBottom: 6 }, lessonOrder: { color: t.accent, fontWeight: "900" }, rowTitle: { color: t.text, fontSize: 12, fontWeight: "800" }, muted: { color: t.textMuted, fontSize: 10, marginTop: 4 }, courseRow: { flexDirection: "row", alignItems: "center", gap: 8, padding: 11, borderRadius: 11, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, marginBottom: 7 }, statusButton: { padding: 8 }, statusText: { fontSize: 10, fontWeight: "900" }, cancel: { alignSelf: "center", padding: 12 }, error: { color: t.red, padding: 12, fontSize: 11 } });
