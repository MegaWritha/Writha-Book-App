import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { addDoc, collection, doc, documentId, getDoc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";
import { useAdminAccess } from "@/lib/useAdminAccess";
import { CsvImportPreview, CsvQuestionRow, previewQuestionCsv, questionCsvDocumentId } from "@/lib/questionCsvImport";
import { previewPastedQuestions } from "@/lib/questionPasteImport";

type Question = { id: string; exam?: string; subject?: string; topic?: string; difficulty?: string; questionText?: string; options?: string[]; answerIndex?: number; explanation?: string; source?: string; imageUrl?: string; status?: string };
const blank = { exam: "", subject: "", topic: "", difficulty: "", questionText: "", options: ["", "", "", ""], answerIndex: 0, explanation: "", source: "", imageUrl: "" };

type ReadyCsvRow = CsvQuestionRow & { documentId: string; existingDocumentId?: string; existingStatus?: string };
type QuestionImportReview = { label: string; valid: ReadyCsvRow[]; rejected: CsvImportPreview["rejected"] };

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
  const [csvPreview, setCsvPreview] = useState<QuestionImportReview | null>(null);
  const [pastePreview, setPastePreview] = useState<QuestionImportReview | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [checkingCsv, setCheckingCsv] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [questionCountOptions, setQuestionCountOptions] = useState("5, 10, 20");
  const [durationMinuteOptions, setDurationMinuteOptions] = useState("0, 15, 30");
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (access !== "allowed") return;
    return onSnapshot(query(collection(db, "question_bank"), orderBy("updatedAt", "desc"), limit(500)),
      (snapshot) => setRows(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Question))),
      (reason) => setError(reason.message));
  }, [access]);

  useEffect(() => {
    if (access !== "allowed") return;
    getDoc(doc(db, "education_config", "practice")).then((snapshot) => {
      if (!snapshot.exists()) return;
      const data = snapshot.data();
      if (Array.isArray(data.questionCounts)) setQuestionCountOptions(data.questionCounts.join(", "));
      if (Array.isArray(data.durationOptionsSeconds)) setDurationMinuteOptions(data.durationOptionsSeconds.map((seconds: number) => seconds / 60).join(", "));
    }).catch((reason: any) => setError(reason?.message || "Could not load practice settings."));
  }, [access]);

  const savePracticeSettings = async () => {
    const counts = questionCountOptions.split(",").map((part) => Number(part.trim()));
    const minutes = durationMinuteOptions.split(",").map((part) => Number(part.trim()));
    if (!counts.length || counts.some((value) => !Number.isInteger(value) || value < 1 || value > 100)) { setError("Question counts must be whole numbers from 1 to 100, separated by commas."); return; }
    if (!minutes.length || minutes.some((value) => !Number.isInteger(value) || value < 0 || value > 120)) { setError("Durations must be whole minutes from 0 to 120. Use 0 for untimed."); return; }
    setSavingSettings(true); setError(""); setNotice("");
    try {
      await setDoc(doc(db, "education_config", "practice"), {
        questionCounts: Array.from(new Set(counts)).sort((a, b) => a - b),
        durationOptionsSeconds: Array.from(new Set(minutes.map((value) => value * 60))).sort((a, b) => a - b),
        updatedBy: auth.currentUser?.uid || "",
        updatedAt: serverTimestamp(),
      });
      setNotice("Practice choices saved. New solo practices and challenges will use these settings.");
    } catch (reason: any) { setError(reason?.message || "Could not save practice settings."); }
    finally { setSavingSettings(false); }
  };

  const setOption = (index: number, value: string) => setDraft((old) => ({ ...old, options: old.options.map((option, i) => i === index ? value : option) }));
  const resetForm = () => { setDraft(blank); setEditing(""); setError(""); setNotice(""); };
  const editQuestion = (item: Question) => {
    setEditing(item.id);
    setDraft({ exam: item.exam || "", subject: item.subject || "", topic: item.topic || "", difficulty: item.difficulty || "", questionText: item.questionText || "", options: Array.from({ length: 4 }, (_, i) => item.options?.[i] || ""), answerIndex: item.answerIndex || 0, explanation: item.explanation || "", source: item.source || "", imageUrl: item.imageUrl || "" });
  };
  const saveQuestion = async (publish: boolean) => {
    const clean = { ...draft, exam: draft.exam.trim(), subject: draft.subject.trim(), topic: draft.topic.trim(), questionText: draft.questionText.trim(), options: draft.options.map((option) => option.trim()) };
    if (!clean.exam || !clean.subject || !clean.questionText || clean.options.some((option) => !option)) { setError("Add the exam, subject, question and all four answer options."); return; }
    if (clean.answerIndex < 0 || clean.answerIndex >= clean.options.length) { setError("Choose the correct answer."); return; }
    setSaving(true); setError(""); setNotice("");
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
  const openCsvPicker = () => {
    if (Platform.OS !== "web") { setError("CSV file import is available in the Writha web admin page."); return; }
    setError(""); setNotice("");
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = ".csv,text/csv,application/vnd.ms-excel";
    picker.onchange = () => {
      const file = picker.files?.[0];
      if (!file) return;
      if (!file.name.toLowerCase().endsWith(".csv")) { setError("Choose a .csv file."); return; }
      if (file.size > 5 * 1024 * 1024) { setError("This CSV is larger than 5 MB. Split it into smaller files and try again."); return; }
      void reviewCsvFile(file);
    };
    picker.click();
  };

  const reviewCsvFile = async (file: File) => {
    setCheckingCsv(true); setCsvPreview(null); setError(""); setNotice("");
    try {
      const parsed = previewQuestionCsv(await file.text());
      setCsvPreview(await reviewQuestionRows(parsed, file.name));
    } catch (reason: any) {
      setError(reason?.message || "Could not read or validate this CSV file.");
    } finally { setCheckingCsv(false); }
  };

  const reviewQuestionRows = async (parsed: CsvImportPreview, label: string, allowDraftPromotion = false): Promise<QuestionImportReview> => {
    const rowKey = (item: { exam?: string; subject?: string; questionText?: string }) => `${item.exam || ""}|${item.subject || ""}|${item.questionText || ""}`.trim().toLowerCase();
    const existingByKey = new Map(rows.map((item) => [rowKey(item), item]));
    const withIds = await Promise.all(parsed.valid.map(async (entry) => ({ ...entry, documentId: await questionCsvDocumentId(entry.question) })));
    const existingById = new Map<string, Question>();
    for (let offset = 0; offset < withIds.length; offset += 30) {
      const ids = withIds.slice(offset, offset + 30).map((entry) => entry.documentId);
      if (!ids.length) continue;
      const existing = await getDocs(query(collection(db, "question_bank"), where(documentId(), "in", ids)));
      existing.docs.forEach((item) => existingById.set(item.id, { id: item.id, ...item.data() } as Question));
    }
    const rejected = [...parsed.rejected];
    const valid: ReadyCsvRow[] = [];
    for (const entry of withIds) {
      const current = existingById.get(entry.documentId) || existingByKey.get(rowKey(entry.question));
      if (current && allowDraftPromotion && current.status === "draft") valid.push({ ...entry, existingDocumentId: current.id, existingStatus: current.status });
      else if (current) rejected.push({ line: entry.line, reason: current.status === "published" ? "This question is already published." : "This question is already in the question bank." });
      else valid.push(entry);
    }
    return { label, valid, rejected };
  };

  const reviewPastedText = async () => {
    setCheckingCsv(true); setPastePreview(null); setError(""); setNotice("");
    try {
      const parsed = previewPastedQuestions(pasteText);
      setPastePreview(await reviewQuestionRows(parsed, "Pasted questions", true));
    } catch (reason: any) {
      setError(reason?.message || "Could not validate the pasted questions.");
    } finally { setCheckingCsv(false); }
  };

  const importQuestions = async (preview: QuestionImportReview, status: "draft" | "published" = "draft"): Promise<{ imported: number; rejected: number } | null> => {
    setSaving(true); setError(""); setNotice("");
    try {
      const stillNew: ReadyCsvRow[] = [];
      const draftsToPublish: string[] = [];
      const existingDocuments = new Map<string, { status?: string }>();
      for (let offset = 0; offset < preview.valid.length; offset += 30) {
        const chunk = preview.valid.slice(offset, offset + 30);
        const ids = Array.from(new Set(chunk.flatMap((entry) => [entry.documentId, entry.existingDocumentId].filter((id): id is string => !!id))));
        if (!ids.length) continue;
        const existing = await getDocs(query(collection(db, "question_bank"), where(documentId(), "in", ids)));
        existing.docs.forEach((item) => existingDocuments.set(item.id, { status: item.data().status }));
      }
      let skippedDuplicates = 0;
      preview.valid.forEach((entry) => {
        const existingId = entry.existingDocumentId || entry.documentId;
        const current = existingDocuments.get(existingId);
        if (!current) stillNew.push(entry);
        else if (status === "published" && current.status === "draft") draftsToPublish.push(existingId);
        else skippedDuplicates++;
      });
      if (stillNew.length || draftsToPublish.length) {
        const batch = writeBatch(db);
        const uid = auth.currentUser?.uid || "";
        stillNew.forEach(({ documentId: questionId, question }) => batch.set(doc(db, "question_bank", questionId), {
          ...question,
          status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: uid,
          updatedBy: uid,
        }));
        draftsToPublish.forEach((questionId) => batch.update(doc(db, "question_bank", questionId), { status: "published", updatedAt: serverTimestamp(), updatedBy: uid }));
        await batch.commit();
      }
      return { imported: stillNew.length + draftsToPublish.length, rejected: preview.rejected.length + skippedDuplicates };
    } catch (reason: any) { setError(reason?.message || "Could not import these questions to Firestore."); return null; }
    finally { setSaving(false); }
  };

  const importCsv = async () => {
    if (!csvPreview?.valid.length) return;
    const result = await importQuestions(csvPreview);
    if (result) {
      setNotice(`Imported ${result.imported} question${result.imported === 1 ? "" : "s"} as drafts; ${result.rejected} row${result.rejected === 1 ? " was" : "s were"} rejected or skipped.`);
      setCsvPreview(null);
    }
  };

  const publishPasted = async () => {
    if (!pastePreview?.valid.length) return;
    const result = await importQuestions(pastePreview, "published");
    if (result) {
      setNotice(result.imported
        ? `Published ${result.imported} question${result.imported === 1 ? "" : "s"}. They are now available to students in practice. ${result.rejected} row${result.rejected === 1 ? " was" : "s were"} already published, duplicated or rejected.`
        : `Nothing new was published. ${result.rejected} row${result.rejected === 1 ? " was" : "s were"} already published, duplicated or rejected.`);
      setPastePreview(null);
    }
  };

  const renderImportPreview = (preview: QuestionImportReview | null, onCancel: () => void, onImport: () => Promise<void>, publishPasted = false) => preview && <View style={styles.preview}>
    <Text style={styles.cardTitle}>Preview · {preview.label}</Text>
    <Text style={styles.muted}>{publishPasted ? `${preview.valid.length} ready to publish` : `${preview.valid.length} ready to import`} · {preview.rejected.length} rejected</Text>
    {!!preview.valid.length && <>
      <Text style={styles.label}>VALID QUESTIONS (first 12)</Text>
      {preview.valid.slice(0, 12).map((entry) => <View key={`${entry.line}-${entry.documentId}`} style={styles.previewRow}>
        <Text style={styles.previewTitle} numberOfLines={2}>Row {entry.line}: {entry.question.questionText}</Text>
        <Text style={styles.muted}>{entry.question.exam} · {entry.question.subject} · answer {String.fromCharCode(65 + entry.question.answerIndex)}</Text>
        <Text style={styles.muted} numberOfLines={2}>{entry.question.options.map((option, index) => `${String.fromCharCode(65 + index)}. ${option}`).join("   ")}</Text>
        {!!entry.question.explanation && <Text style={styles.muted} numberOfLines={2}>Explanation: {entry.question.explanation}</Text>}
        {!!entry.question.source && <Text style={styles.muted} numberOfLines={1}>Source: {entry.question.source}</Text>}
      </View>)}
      {preview.valid.length > 12 && <Text style={styles.muted}>…and {preview.valid.length - 12} more valid questions.</Text>}
    </>}
    {!!preview.rejected.length && <>
      <Text style={styles.label}>REJECTED ROWS (first 12)</Text>
      {preview.rejected.slice(0, 12).map((item, index) => <Text key={`${item.line}-${index}`} style={styles.rejected}>Row {item.line}: {item.reason}</Text>)}
      {preview.rejected.length > 12 && <Text style={styles.muted}>…and {preview.rejected.length - 12} more rejected rows.</Text>}
      <Text style={styles.muted}>Correct the text above and preview again.</Text>
    </>}
    <View style={[styles.actions, { marginTop: 12, flexWrap: "wrap" }]}>
      <TouchableOpacity disabled={saving} onPress={onCancel} style={[styles.button, styles.secondary]}><Text style={styles.secondaryText}>Cancel</Text></TouchableOpacity>
      <TouchableOpacity disabled={saving || !preview.valid.length} onPress={() => void onImport()} style={[styles.button, publishPasted && styles.publishButton]}>{saving ? <ActivityIndicator color={t.bg} /> : <Text style={styles.buttonText}>{publishPasted ? `Publish ${preview.valid.length} questions for students` : `Import ${preview.valid.length} drafts`}</Text>}</TouchableOpacity>
    </View>
  </View>;

  if (access !== "allowed") return <View style={styles.screen}><ActivityIndicator color={t.accent} style={{ marginTop: 80 }} /><Text style={styles.muted}>{access === "error" ? "Could not verify administrator access." : "Verifying administrator access…"}</Text></View>;
  return <View style={styles.screen}>
    <View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => safeBack(router)} accessibilityLabel="Back to admin dashboard"><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View style={{ flex: 1 }}><Text style={styles.title}>QUESTION BANK</Text><Text style={styles.muted}>Only published questions enter practice sessions</Text></View></View>
    {!!error && <Text style={styles.error}>{error}</Text>}
    {!!notice && <Text style={styles.success}>{notice}</Text>}
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.section}>PRACTICE SESSION SETTINGS</Text>
      <Text style={styles.disclaimer}>Examination and subject choices come from published questions below. Set the question counts and durations students can choose. Enter comma-separated values; 0 minutes means untimed.</Text>
      <TextInput value={questionCountOptions} onChangeText={setQuestionCountOptions} keyboardType="numbers-and-punctuation" placeholder="Question counts, e.g. 5, 10, 20" placeholderTextColor={t.textMuted} style={styles.input} />
      <TextInput value={durationMinuteOptions} onChangeText={setDurationMinuteOptions} keyboardType="numbers-and-punctuation" placeholder="Durations in minutes, e.g. 0, 15, 30" placeholderTextColor={t.textMuted} style={styles.input} />
      <TouchableOpacity disabled={savingSettings} onPress={() => void savePracticeSettings()} style={[styles.button, { alignSelf: "flex-start", paddingHorizontal: 18, marginBottom: 22 }]}>{savingSettings ? <ActivityIndicator color={t.bg} /> : <Text style={styles.buttonText}>Save practice settings</Text>}</TouchableOpacity>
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
      <TextInput value={draft.imageUrl} onChangeText={(imageUrl) => setDraft((old) => ({ ...old, imageUrl }))} placeholder="Optional image or diagram URL" placeholderTextColor={t.textMuted} style={styles.input} />
      <TextInput value={draft.source} onChangeText={(source) => setDraft((old) => ({ ...old, source }))} placeholder="Source / attribution (optional)" placeholderTextColor={t.textMuted} style={styles.input} />
      <View style={styles.actions}><TouchableOpacity disabled={saving} onPress={() => void saveQuestion(false)} style={[styles.button, styles.secondary]}><Text style={styles.secondaryText}>Save draft</Text></TouchableOpacity><TouchableOpacity disabled={saving} onPress={() => void saveQuestion(true)} style={styles.button}>{saving ? <ActivityIndicator color={t.bg} /> : <Text style={styles.buttonText}>Publish question</Text>}</TouchableOpacity></View>
      {!!editing && <TouchableOpacity onPress={resetForm} style={styles.cancel}><Text style={styles.muted}>Cancel editing</Text></TouchableOpacity>}
      <Text style={[styles.section, { marginTop: 24 }]}>BULK QUESTION IMPORT</Text>
      <Text style={styles.disclaimer}>Paste up to 450 questions, review the preview, then publish all valid questions together for students. CSV imports remain drafts.</Text>
      <View style={styles.importActions}>
        <TouchableOpacity disabled={saving || checkingCsv} onPress={openCsvPicker} style={[styles.button, styles.importButton]}>{checkingCsv && !showPaste ? <ActivityIndicator color={t.bg} /> : <Text style={styles.buttonText}>Choose CSV file</Text>}</TouchableOpacity>
        <TouchableOpacity disabled={saving || checkingCsv} onPress={() => { setShowPaste((open) => !open); setPastePreview(null); setError(""); }} style={[styles.button, styles.secondary, styles.importButton]}><Text style={styles.secondaryText}>{showPaste ? "Close paste" : "Paste Questions"}</Text></TouchableOpacity>
      </View>
      <Text style={styles.muted}>CSV columns: exam, subject, question, optionA, optionB, optionC, optionD, answerIndex. Optional: topic, difficulty, explanation, source, imageUrl. Answer may be A–D or 0–3.</Text>
      <Text style={styles.muted}>The browser reads the CSV and writes questions to Firestore. No Firebase Storage is used.</Text>
      {showPaste && <View style={styles.pasteCard}>
        <Text style={styles.label}>Paste up to 450 questions. Start each question with EXAM: and separate blocks with a blank line.</Text>
        <TextInput
          value={pasteText}
          onChangeText={(value) => { setPasteText(value); setPastePreview(null); }}
          placeholder={'EXAM: JAMB\nSUBJECT: Use of English\nTOPIC: Synonyms\nDIFFICULTY: Easy\n\nQUESTION: Choose the option nearest in meaning to METICULOUS.\n\nA. Careless\nB. Thorough\nC. Impatient\nD. Uncertain\n\nANSWER: B\nEXPLANATION: Meticulous means careful and precise.\nSOURCE: JAMB 2020 Past Questions'}
          placeholderTextColor={t.textMuted}
          multiline
          autoCapitalize="sentences"
          textAlignVertical="top"
          style={[styles.input, styles.pasteInput]}
        />
        <TouchableOpacity disabled={saving || checkingCsv || !pasteText.trim()} onPress={() => void reviewPastedText()} style={[styles.button, { alignSelf: "flex-start", paddingHorizontal: 18 }]}>
          {checkingCsv ? <ActivityIndicator color={t.bg} /> : <Text style={styles.buttonText}>Preview pasted questions</Text>}
        </TouchableOpacity>
        {renderImportPreview(pastePreview, () => setPastePreview(null), publishPasted, true)}
      </View>}
      {renderImportPreview(csvPreview, () => setCsvPreview(null), importCsv)}
      <Text style={[styles.section, { marginTop: 28 }]}>QUESTIONS · {rows.length}</Text>
      {rows.length === 0 ? <Text style={styles.muted}>No questions have been added yet.</Text> : rows.map((item) => <View key={item.id} style={styles.card}><View style={{ flex: 1 }}><Text style={styles.cardTitle} numberOfLines={3}>{item.questionText || "Untitled question"}</Text><Text style={styles.muted}>{item.exam || "Exam"} · {item.subject || "Subject"} · {item.status || "draft"}</Text></View><TouchableOpacity onPress={() => editQuestion(item)} style={styles.smallAction} accessibilityLabel="Edit question"><Ionicons name="create-outline" size={19} color={t.blue} /></TouchableOpacity><TouchableOpacity onPress={() => confirmArchive(item)} style={styles.smallAction} accessibilityLabel={item.status === "archived" ? "Restore question" : "Archive question"}><Ionicons name={item.status === "archived" ? "refresh" : "archive-outline"} size={19} color={t.red} /></TouchableOpacity></View>)}
    </ScrollView>
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  importActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 }, importButton: { flex: 0, minWidth: 140, alignSelf: "flex-start", paddingHorizontal: 16 }, publishButton: { flexBasis: "100%" }, pasteCard: { marginTop: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, pasteInput: { minHeight: 220, fontFamily: "monospace", lineHeight: 18 },
  screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 16, paddingTop: 54, paddingBottom: 15, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1.1 }, content: { padding: 16, paddingBottom: 45 }, section: { color: t.accent, fontSize: 11, fontWeight: "900", letterSpacing: 1.2, marginBottom: 8 }, disclaimer: { color: t.textMuted, fontSize: 11, lineHeight: 17, marginBottom: 12 }, input: { minHeight: 43, borderRadius: 11, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui, color: t.text, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 9, fontSize: 13 }, multiline: { minHeight: 76, textAlignVertical: "top" }, label: { color: t.text, fontSize: 12, fontWeight: "700", marginVertical: 7 }, optionRow: { flexDirection: "row", alignItems: "center", gap: 9, marginBottom: 8 }, actions: { flexDirection: "row", gap: 9, marginTop: 4 }, button: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 }, buttonText: { color: t.bg, fontWeight: "900", fontSize: 12 }, secondary: { backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, secondaryText: { color: t.text, fontWeight: "800", fontSize: 12 }, cancel: { alignSelf: "center", padding: 12 }, card: { flexDirection: "row", alignItems: "center", gap: 7, padding: 11, marginBottom: 8, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, preview: { marginTop: 12, padding: 13, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, previewRow: { paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }, previewTitle: { color: t.text, fontSize: 11, lineHeight: 16, fontWeight: "700" }, rejected: { color: t.red, fontSize: 10, lineHeight: 15, marginTop: 5 }, cardTitle: { color: t.text, fontSize: 12, lineHeight: 17, fontWeight: "700", marginBottom: 4 }, smallAction: { padding: 8 }, muted: { color: t.textMuted, fontSize: 10, marginTop: 4 }, error: { color: t.red, fontSize: 12, paddingHorizontal: 16, paddingTop: 10 }, success: { color: t.green, fontSize: 12, paddingHorizontal: 16, paddingTop: 10 },
});
