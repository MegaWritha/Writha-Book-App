import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { addDoc, collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";
import { useAdminAccess } from "@/lib/useAdminAccess";

type Question = { id: string; exam?: string; subject?: string; topic?: string; difficulty?: string; questionText?: string; options?: string[]; answerIndex?: number; explanation?: string; source?: string; status?: string };
const blank = { exam: "", subject: "", topic: "", difficulty: "", questionText: "", options: ["", "", "", ""], answerIndex: 0, explanation: "", source: "" };

export default function QuestionBankAdminScreen() {
  const router = useRouter();
  const access = useAdminAccess();
  const { isDark } = useTheme();
  const t = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(t), [t]);
  const [rows, setRows] = useState<Question[]>([]);
  const [draft, setDraft] = useState(blank);
  const [editing, setEditing] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (access !== "allowed") return;
    return onSnapshot(query(collection(db, "question_bank"), orderBy("updatedAt", "desc"), limit(150)),
      (snapshot) => setRows(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Question))),
      (reason) => setError(reason.message));
  }, [access]);

  const setOption = (index: number, value: string) => setDraft((old) => ({ ...old, options: old.options.map((option, i) => i === index ? value : option) }));
  const resetForm = () => { setDraft(blank); setEditing(""); setError(""); };
  const editQuestion = (item: Question) => {
    setEditing(item.id);
    setDraft({ exam: item.exam || "", subject: item.subject || "", topic: item.topic || "", difficulty: item.difficulty || "", questionText: item.questionText || "", options: Array.from({ length: 4 }, (_, i) => item.options?.[i] || ""), answerIndex: item.answerIndex || 0, explanation: item.explanation || "", source: item.source || "" });
  };
  const saveQuestion = async (publish: boolean) => {
    const clean = { ...draft, exam: draft.exam.trim(), subject: draft.subject.trim(), topic: draft.topic.trim(), questionText: draft.questionText.trim(), options: draft.options.map((option) => option.trim()) };
    if (!clean.exam || !clean.subject || !clean.questionText || clean.options.some((option) => !option)) { setError("Add the exam, subject, question and all four answer options."); return; }
    if (clean.answerIndex < 0 || clean.answerIndex >= clean.options.length) { setError("Choose the correct answer."); return; }
    setSaving(true); setError("");
    try {
      const uid = auth.currentUser?.uid || "";
      const payload = { ...clean, status: publish ? "published" : "draft", updatedAt: serverTimestamp(), updatedBy: uid, ...(editing ? {} : { createdAt: serverTimestamp(), createdBy: uid }) };
      if (editing) await updateDoc(doc(db, "question_bank", editing), payload);
      else await addDoc(collection(db, "question_bank"), payload);
      resetForm();
    } catch (reason: any) { setError(reason?.message || "Could not save this question."); }
    finally { setSaving(false); }
  };
  const archive = async (item: Question) => {
    setError("");
    try { await updateDoc(doc(db, "question_bank", item.id), { status: item.status === "archived" ? "draft" : "archived", updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid || "" }); }
    catch (reason: any) { setError(reason?.message || "Could not archive this question."); }
  };
  const confirmArchive = (item: Question) => {
    const run = () => void archive(item);
    if (Platform.OS === "web") { if (window.confirm(`${item.status === "archived" ? "Restore" : "Archive"} this question?`)) run(); }
    else Alert.alert(item.status === "archived" ? "Restore question?" : "Archive question?", item.questionText || "", [{ text: "Cancel", style: "cancel" }, { text: item.status === "archived" ? "Restore" : "Archive", onPress: run }]);
  };

  if (access !== "allowed") return <View style={styles.screen}><ActivityIndicator color={t.accent} style={{ marginTop: 80 }} /><Text style={styles.muted}>{access === "error" ? "Could not verify administrator access." : "Verifying administrator access…"}</Text></View>;
  return <View style={styles.screen}>
    <View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => safeBack(router)} accessibilityLabel="Back to admin dashboard"><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View style={{ flex: 1 }}><Text style={styles.title}>QUESTION BANK</Text><Text style={styles.muted}>Only published questions enter practice sessions</Text></View></View>
    {!!error && <Text style={styles.error}>{error}</Text>}
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.section}>{editing ? "EDIT QUESTION" : "ADD A QUESTION"}</Text>
      <Text style={styles.disclaimer}>Use original or properly licensed material. Correct answers stay private from learners until submission.</Text>
      <TextInput value={draft.exam} onChangeText={(exam) => setDraft((old) => ({ ...old, exam }))} placeholder="Examination (e.g. WAEC)" placeholderTextColor={t.textMuted} style={styles.input} />
      <TextInput value={draft.subject} onChangeText={(subject) => setDraft((old) => ({ ...old, subject }))} placeholder="Subject" placeholderTextColor={t.textMuted} style={styles.input} />
      <TextInput value={draft.topic} onChangeText={(topic) => setDraft((old) => ({ ...old, topic }))} placeholder="Topic (optional)" placeholderTextColor={t.textMuted} style={styles.input} />
      <TextInput value={draft.difficulty} onChangeText={(difficulty) => setDraft((old) => ({ ...old, difficulty }))} placeholder="Difficulty (optional)" placeholderTextColor={t.textMuted} style={styles.input} />
      <TextInput value={draft.questionText} onChangeText={(questionText) => setDraft((old) => ({ ...old, questionText }))} placeholder="Question" placeholderTextColor={t.textMuted} multiline style={[styles.input, styles.multiline]} />
      <Text style={styles.label}>Answer options · tap the circle beside the correct answer</Text>
      {draft.options.map((option, index) => <View key={index} style={styles.optionRow}><TouchableOpacity onPress={() => setDraft((old) => ({ ...old, answerIndex: index }))} accessibilityRole="radio" accessibilityState={{ selected: draft.answerIndex === index }} accessibilityLabel={`Mark option ${index + 1} correct`}><Ionicons name={draft.answerIndex === index ? "radio-button-on" : "radio-button-off"} size={22} color={draft.answerIndex === index ? t.green : t.textMuted} /></TouchableOpacity><TextInput value={option} onChangeText={(value) => setOption(index, value)} placeholder={`Option ${index + 1}`} placeholderTextColor={t.textMuted} style={[styles.input, { flex: 1, marginBottom: 0 }]} /></View>)}
      <TextInput value={draft.explanation} onChangeText={(explanation) => setDraft((old) => ({ ...old, explanation }))} placeholder="Answer explanation (optional)" placeholderTextColor={t.textMuted} multiline style={[styles.input, styles.multiline]} />
      <TextInput value={draft.source} onChangeText={(source) => setDraft((old) => ({ ...old, source }))} placeholder="Source / attribution (optional)" placeholderTextColor={t.textMuted} style={styles.input} />
      <View style={styles.actions}><TouchableOpacity disabled={saving} onPress={() => void saveQuestion(false)} style={[styles.button, styles.secondary]}><Text style={styles.secondaryText}>Save draft</Text></TouchableOpacity><TouchableOpacity disabled={saving} onPress={() => void saveQuestion(true)} style={styles.button}>{saving ? <ActivityIndicator color={t.bg} /> : <Text style={styles.buttonText}>Publish question</Text>}</TouchableOpacity></View>
      {!!editing && <TouchableOpacity onPress={resetForm} style={styles.cancel}><Text style={styles.muted}>Cancel editing</Text></TouchableOpacity>}
      <Text style={[styles.section, { marginTop: 28 }]}>QUESTIONS · {rows.length}</Text>
      {rows.length === 0 ? <Text style={styles.muted}>No questions have been added yet.</Text> : rows.map((item) => <View key={item.id} style={styles.card}><View style={{ flex: 1 }}><Text style={styles.cardTitle} numberOfLines={3}>{item.questionText || "Untitled question"}</Text><Text style={styles.muted}>{item.exam || "Exam"} · {item.subject || "Subject"} · {item.status || "draft"}</Text></View><TouchableOpacity onPress={() => editQuestion(item)} style={styles.smallAction} accessibilityLabel="Edit question"><Ionicons name="create-outline" size={19} color={t.blue} /></TouchableOpacity><TouchableOpacity onPress={() => confirmArchive(item)} style={styles.smallAction} accessibilityLabel={item.status === "archived" ? "Restore question" : "Archive question"}><Ionicons name={item.status === "archived" ? "refresh" : "archive-outline"} size={19} color={t.red} /></TouchableOpacity></View>)}
    </ScrollView>
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 16, paddingTop: 54, paddingBottom: 15, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1.1 }, content: { padding: 16, paddingBottom: 45 }, section: { color: t.accent, fontSize: 11, fontWeight: "900", letterSpacing: 1.2, marginBottom: 8 }, disclaimer: { color: t.textMuted, fontSize: 11, lineHeight: 17, marginBottom: 12 }, input: { minHeight: 43, borderRadius: 11, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui, color: t.text, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 9, fontSize: 13 }, multiline: { minHeight: 76, textAlignVertical: "top" }, label: { color: t.text, fontSize: 12, fontWeight: "700", marginVertical: 7 }, optionRow: { flexDirection: "row", alignItems: "center", gap: 9, marginBottom: 8 }, actions: { flexDirection: "row", gap: 9, marginTop: 4 }, button: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 }, buttonText: { color: t.bg, fontWeight: "900", fontSize: 12 }, secondary: { backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, secondaryText: { color: t.text, fontWeight: "800", fontSize: 12 }, cancel: { alignSelf: "center", padding: 12 }, card: { flexDirection: "row", alignItems: "center", gap: 7, padding: 11, marginBottom: 8, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, cardTitle: { color: t.text, fontSize: 12, lineHeight: 17, fontWeight: "700", marginBottom: 4 }, smallAction: { padding: 8 }, muted: { color: t.textMuted, fontSize: 10, marginTop: 4 }, error: { color: t.red, fontSize: 12, paddingHorizontal: 16, paddingTop: 10 },
});
