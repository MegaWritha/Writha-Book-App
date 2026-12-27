import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { addDoc, collection, deleteDoc, doc, documentId, getDoc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";
import { useAdminAccess } from "@/lib/useAdminAccess";
import { CsvImportPreview, CsvQuestionRow, questionCsvDocumentId } from "@/lib/questionCsvImport";
import { previewPastedQuestions } from "@/lib/questionPasteImport";

type Question = { id: string; exam?: string; subject?: string; topic?: string; difficulty?: string; questionText?: string; options?: string[]; answerIndex?: number; explanation?: string; source?: string; imageUrl?: string; status?: string };
type QuestionTab = "all" | "published" | "draft" | "archived";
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
  const [questionTab, setQuestionTab] = useState<QuestionTab>("all");
  const [questionSearch, setQuestionSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [draft, setDraft] = useState(blank);
  const [editing, setEditing] = useState("");
  const [saving, setSaving] = useState(false);
  const [pastePreview, setPastePreview] = useState<QuestionImportReview | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [checkingPaste, setCheckingPaste] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [questionCountOptions, setQuestionCountOptions] = useState("5, 10, 20");
  const [durationMinuteOptions, setDurationMinuteOptions] = useState("0, 15, 30");
  const [savingSettings, setSavingSettings] = useState(false);

  const visibleRows = useMemo(() => {
    const needle = questionSearch.trim().toLocaleLowerCase();
    return rows.filter((item) => {
      if (questionTab !== "all" && (item.status || "draft") !== questionTab) return false;
      return !needle || [item.questionText, item.exam, item.subject, item.topic].some((value) => value?.toLocaleLowerCase().includes(needle));
    });
  }, [questionSearch, questionTab, rows]);
  const questionCounts = useMemo(() => ({
    all: rows.length,
    published: rows.filter((item) => item.status === "published").length,
    draft: rows.filter((item) => !item.status || item.status === "draft").length,
    archived: rows.filter((item) => item.status === "archived").length,
  }), [rows]);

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
  const toggleSelected = (id: string) => setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const deleteSelected = async () => {
    const selected = rows.filter((item) => selectedIds.includes(item.id));
    if (!selected.length) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const batch = writeBatch(db);
      selected.forEach((item) => batch.delete(doc(db, "question_bank", item.id)));
      await batch.commit();
      if (editing && selectedIds.includes(editing)) resetForm();
      setSelectedIds([]);
      setNotice(`Deleted ${selected.length} selected question${selected.length === 1 ? "" : "s"}.`);
    } catch (reason: any) { setError(reason?.message || "Could not delete the selected questions."); }
    finally { setSaving(false); }
  };
  const confirmDeleteSelected = () => {
    const count = rows.filter((item) => selectedIds.includes(item.id)).length;
    if (!count) return;
    const run = () => void deleteSelected();
    const message = `Permanently delete ${count} selected question${count === 1 ? "" : "s"}? This cannot be undone.`;
    if (Platform.OS === "web") { if (window.confirm(message)) run(); }
    else Alert.alert("Delete selected questions?", message, [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: run }]);
  };
  const reviewQuestionRows = async (parsed: CsvImportPreview, label: string, allowDraftPromotion = false): Promise<QuestionImportReview> => {
    const rowKey = (item: { exam?: string; subject?: string; questionText?: string }) => `${item.exam || ""}|${item.subject || ""}|${item.questionText || ""}`.trim().toLowerCase();
    const existingByKey = new Map(rows.map((item) => [rowKey(item), item]));
    const withIds = await Promise.all(parsed.valid.map(async (entry) => ({ ...entry, documentId: await questionCsvDocumentId(entry.question) })));
    const existingById = new Map<string, Question>();
    const idChunks: string[][] = [];
    for (let offset = 0; offset < withIds.length; offset += 30) idChunks.push(withIds.slice(offset, offset + 30).map((entry) => entry.documentId));
    const matches = await Promise.all(idChunks.map((ids) => getDocs(query(collection(db, "question_bank"), where(documentId(), "in", ids)))));
    matches.forEach((existing) => existing.docs.forEach((item) => existingById.set(item.id, { id: item.id, ...item.data() } as Question)));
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
    setCheckingPaste(true); setPastePreview(null); setError(""); setNotice("");
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const parsed = previewPastedQuestions(pasteText);
      const timeoutGuard = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Checking the question bank is taking too long. Check your connection and try again.")), 20000);
      });
      setPastePreview(await Promise.race([reviewQuestionRows(parsed, "Pasted questions", true), timeoutGuard]));
    } catch (reason: any) {
      setError(reason?.message || "Could not validate these questions. Check your connection and try again.");
    } finally { if (timeout) clearTimeout(timeout); setCheckingPaste(false); }
  };

  const deleteQuestion = async (item: Question) => {
    setSaving(true); setError(""); setNotice("");
    try {
      await deleteDoc(doc(db, "question_bank", item.id));
      setSelectedIds((current) => current.filter((id) => id !== item.id));
      if (editing === item.id) resetForm();
      setNotice("Question deleted.");
    } catch (reason: any) { setError(reason?.message || "Could not delete this question."); }
    finally { setSaving(false); }
  };
  const confirmDeleteQuestion = (item: Question) => {
    const run = () => void deleteQuestion(item);
    const message = `Permanently delete “${item.questionText || "this question"}”? This cannot be undone.`;
    if (Platform.OS === "web") { if (window.confirm(message)) run(); }
    else Alert.alert("Delete question?", message, [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: run }]);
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

  const publishPasted = async () => {
    if (!pastePreview?.valid.length) return;
    const result = await importQuestions(pastePreview, "published");
    if (result) {
      setNotice(result.imported
        ? `Published ${result.imported} question${result.imported === 1 ? "" : "s"}. They are now available to students in practice. ${result.rejected} row${result.rejected === 1 ? " was" : "s were"} already published, duplicated or rejected.`
        : `Nothing new was published. ${result.rejected} row${result.rejected === 1 ? " was" : "s were"} already published, duplicated or rejected.`);
      setPasteText("");
      setShowPaste(false);
      setPastePreview(null);
    }
  };

  const renderImportPreview = (preview: QuestionImportReview | null, onCancel: () => void, onImport: () => Promise<void>) => preview && <View style={styles.preview}>
    <Text style={styles.cardTitle}>Preview · {preview.label}</Text>
    <Text style={styles.muted}>{preview.valid.length} ready to publish · {preview.rejected.length} rejected</Text>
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
      <TouchableOpacity disabled={saving || !preview.valid.length} onPress={() => void onImport()} style={[styles.button, styles.publishButton]}>{saving ? <ActivityIndicator color={t.bg} /> : <Text style={styles.buttonText}>{`Publish ${preview.valid.length} questions for students`}</Text>}</TouchableOpacity>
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
      <Text style={[styles.section, { marginTop: 24 }]}>PASTE QUESTIONS</Text>
      <Text style={styles.disclaimer}>Paste up to 450 question blocks, review them, then publish the valid questions for students in one step.</Text>
      <TouchableOpacity disabled={saving || checkingPaste} onPress={() => { setShowPaste((open) => !open); setPastePreview(null); setError(""); }} style={[styles.button, styles.secondary, styles.importButton]}><Text style={styles.secondaryText}>{showPaste ? "Close question paste" : "Paste Questions"}</Text></TouchableOpacity>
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
        <TouchableOpacity disabled={saving || checkingPaste || !pasteText.trim()} onPress={() => void reviewPastedText()} style={[styles.button, { alignSelf: "flex-start", paddingHorizontal: 18 }]}>
          {checkingPaste ? <ActivityIndicator color={t.bg} /> : <Text style={styles.buttonText}>Review questions</Text>}
        </TouchableOpacity>
        {renderImportPreview(pastePreview, () => setPastePreview(null), publishPasted)}
      </View>}
      <View style={[styles.actions, { alignItems: "center", marginTop: 28 }]}><Text style={[styles.section, { flex: 1, marginBottom: 0 }]}>QUESTION LIBRARY · {rows.length}</Text><TouchableOpacity disabled={saving || !selectedIds.length} onPress={confirmDeleteSelected} style={[styles.button, styles.secondary, { flex: 0, minWidth: 118, opacity: selectedIds.length ? 1 : 0.45 }]}><Text style={styles.secondaryText}>Delete selected ({selectedIds.length})</Text></TouchableOpacity></View>
      <Text style={styles.disclaimer}>Published questions appear in practice. Drafts stay here until published. Select questions to delete them together.</Text>
      <View style={styles.tabs}>{(["all", "published", "draft", "archived"] as QuestionTab[]).map((tab) => <TouchableOpacity key={tab} onPress={() => { setQuestionTab(tab); setSelectedIds([]); }} style={[styles.tab, questionTab === tab && styles.tabActive]}><Text style={[styles.tabText, questionTab === tab && styles.tabTextActive]}>{tab === "all" ? "All" : tab === "published" ? "Posted" : tab === "draft" ? "Drafts" : "Archived"} · {questionCounts[tab]}</Text></TouchableOpacity>)}</View>
      <TextInput value={questionSearch} onChangeText={setQuestionSearch} placeholder="Search questions, exam or subject" placeholderTextColor={t.textMuted} style={styles.input} />
      {visibleRows.length === 0 ? <Text style={styles.muted}>{questionCounts[questionTab] === 0 ? `No ${questionTab === "all" ? "" : questionTab + " "}questions yet.` : "No questions match this search."}</Text> : visibleRows.map((item) => <View key={item.id} style={styles.card}><TouchableOpacity onPress={() => toggleSelected(item.id)} accessibilityRole="checkbox" accessibilityState={{ checked: selectedIds.includes(item.id) }} accessibilityLabel="Select question for deletion" style={styles.smallAction}><Ionicons name={selectedIds.includes(item.id) ? "checkbox" : "square-outline"} size={20} color={selectedIds.includes(item.id) ? t.red : t.textMuted} /></TouchableOpacity><View style={{ flex: 1 }}><Text style={styles.cardTitle} numberOfLines={3}>{item.questionText || "Untitled question"}</Text><Text style={styles.muted}>{item.exam || "Exam"} · {item.subject || "Subject"} · {item.status || "draft"}</Text></View><TouchableOpacity onPress={() => editQuestion(item)} style={styles.smallAction} accessibilityLabel="Edit question"><Ionicons name="create-outline" size={19} color={t.blue} /></TouchableOpacity><TouchableOpacity onPress={() => confirmArchive(item)} style={styles.smallAction} accessibilityLabel={item.status === "archived" ? "Restore question" : "Archive question"}><Ionicons name={item.status === "archived" ? "refresh" : "archive-outline"} size={19} color={t.textMuted} /></TouchableOpacity><TouchableOpacity onPress={() => confirmDeleteQuestion(item)} style={styles.smallAction} accessibilityLabel="Delete question"><Ionicons name="trash-outline" size={19} color={t.red} /></TouchableOpacity></View>)}
    </ScrollView>
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  importButton: { flex: 0, minWidth: 140, alignSelf: "flex-start", paddingHorizontal: 16 }, publishButton: { flexBasis: "100%" }, pasteCard: { marginTop: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, pasteInput: { minHeight: 220, fontFamily: "monospace", lineHeight: 18 }, tabs: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 10 }, tab: { paddingHorizontal: 10, paddingVertical: 9, borderRadius: 10, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, tabActive: { backgroundColor: t.accent, borderColor: t.accent }, tabText: { color: t.text, fontSize: 10, fontWeight: "800" }, tabTextActive: { color: t.bg },
  screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 16, paddingTop: 54, paddingBottom: 15, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1.1 }, content: { padding: 16, paddingBottom: 45 }, section: { color: t.accent, fontSize: 11, fontWeight: "900", letterSpacing: 1.2, marginBottom: 8 }, disclaimer: { color: t.textMuted, fontSize: 11, lineHeight: 17, marginBottom: 12 }, input: { minHeight: 43, borderRadius: 11, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui, color: t.text, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 9, fontSize: 13 }, multiline: { minHeight: 76, textAlignVertical: "top" }, label: { color: t.text, fontSize: 12, fontWeight: "700", marginVertical: 7 }, optionRow: { flexDirection: "row", alignItems: "center", gap: 9, marginBottom: 8 }, actions: { flexDirection: "row", gap: 9, marginTop: 4 }, button: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 }, buttonText: { color: t.bg, fontWeight: "900", fontSize: 12 }, secondary: { backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, secondaryText: { color: t.text, fontWeight: "800", fontSize: 12 }, cancel: { alignSelf: "center", padding: 12 }, card: { flexDirection: "row", alignItems: "center", gap: 7, padding: 11, marginBottom: 8, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, preview: { marginTop: 12, padding: 13, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, previewRow: { paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }, previewTitle: { color: t.text, fontSize: 11, lineHeight: 16, fontWeight: "700" }, rejected: { color: t.red, fontSize: 10, lineHeight: 15, marginTop: 5 }, cardTitle: { color: t.text, fontSize: 12, lineHeight: 17, fontWeight: "700", marginBottom: 4 }, smallAction: { padding: 8 }, muted: { color: t.textMuted, fontSize: 10, marginTop: 4 }, error: { color: t.red, fontSize: 12, paddingHorizontal: 16, paddingTop: 10 }, success: { color: t.green, fontSize: 12, paddingHorizontal: 16, paddingTop: 10 },
});
