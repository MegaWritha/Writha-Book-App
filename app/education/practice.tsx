import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Platform, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { auth } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";

type PublicQuestion = { id: string; question: string; options: string[]; topic?: string; difficulty?: string; imageUrl?: string };
type PracticeSession = { sessionId: string; exam: string; subject: string; durationSeconds: number; deadlineMillis: number | null; questions: PublicQuestion[]; answers?: Record<string, number>; markedForReview?: string[]; expired?: boolean };
type Result = { resultId: string; exam: string; subject: string; createdAt?: any; totalQuestions: number; correctAnswers: number; incorrectAnswers: number; unanswered: number; percentage: number; timeTakenSeconds: number; review: { questionId?: string; question: string; options: string[]; selectedIndex: number | null; answerIndex: number; explanation?: string; topic?: string; imageUrl?: string; correct: boolean }[] };
type OptionsResponse = { exams: string[]; subjectsByExam: Record<string, string[]>; topicsByExamSubject: Record<string, string[]>; difficultiesByExamSubject: Record<string, string[]>; questionCounts?: number[]; durationOptionsSeconds?: number[] };
const activePracticeStorageKey = () => `writha.activePracticeSession.${auth.currentUser?.uid || "signed-out"}`;

async function practiceCall<T = any>(action: string, data?: Record<string, any>): Promise<{ data: T }> {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in to use practice.");
  const token = await user.getIdToken();
  const endpoint = process.env.EXPO_PUBLIC_PRACTICE_API_URL || (Platform.OS === "web" ? "/api/practice" : "https://writha-book-app.vercel.app/api/practice");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action, data: data || {} }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || `Practice request failed (${response.status}).`);
  return { data: payload.data as T };
}

const errorMessage = (error: any) => {
  const code = String(error?.code || "");
  if (code === "functions/permission-denied" || error?.status === 403) return "Writha could not access this practice data. Check that you are signed in.";
  return error?.message?.replace(/^FirebaseError:\s*/, "") || "Something went wrong. Check your connection and try again.";
};

export default function SoloPracticeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ resultId?: string }>();
  const { isDark } = useTheme();
  const t = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(t), [t]);
  const [options, setOptions] = useState<OptionsResponse>({ exams: [], subjectsByExam: {}, topicsByExamSubject: {}, difficultiesByExamSubject: {} });
  const [exam, setExam] = useState("");
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [count, setCount] = useState(10);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [session, setSession] = useState<PracticeSession | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const answersRef = useRef(answers);
  const [markedForReview, setMarkedForReview] = useState<string[]>([]);
  const markedRef = useRef<string[]>([]);
  const [index, setIndex] = useState(0);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [error, setError] = useState("");
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "offline">("saved");
  const saveChain = useRef<Promise<any>>(Promise.resolve());
  const submitLock = useRef(false);
  const selectedSubjects = options.subjectsByExam[exam] || [];
  const selectedKey = `${exam}::${subject}`;
  const selectedTopics = options.topicsByExamSubject[selectedKey] || [];
  const selectedDifficulties = options.difficultiesByExamSubject[selectedKey] || [];

  useEffect(() => {
    let active = true;
    practiceCall<OptionsResponse>("getSoloPracticeOptions")
      .then(({ data }) => { if (active) { setOptions(data); setExam(data.exams[0] || ""); setSubject(data.subjectsByExam[data.exams[0]]?.[0] || ""); setCount(data.questionCounts?.[0] || 10); setDurationSeconds(data.durationOptionsSeconds?.[0] ?? 0); setError(""); } })
      .catch((reason) => { if (active) setError(errorMessage(reason)); })
      .finally(() => { if (active) setLoading(false); });
    const restore = async () => {
      if (params.resultId) {
        try { const { data } = await practiceCall<Result>("getSoloPracticeResult", { resultId: params.resultId }); if (active) setResult({ ...data, review: Array.isArray(data?.review) ? data.review : [] }); }
        catch (reason: any) { if (active) setError(errorMessage(reason)); }
        return;
      }
      try {
        const raw = await AsyncStorage.getItem(activePracticeStorageKey());
        if (!raw || !active) return;
        const cached = JSON.parse(raw);
        const response = await practiceCall<PracticeSession>("resumeSoloPractice", { sessionId: cached.sessionId });
        const restored = response.data as PracticeSession;
        if (!active) return;
        setSession(restored);
        const restoredAnswers = restored.answers || cached.answers || {};
        const restoredMarks = restored.markedForReview || cached.markedForReview || [];
        answersRef.current = restoredAnswers; setAnswers(restoredAnswers);
        markedRef.current = restoredMarks; setMarkedForReview(restoredMarks);
        setIndex(Math.min(cached.index || 0, Math.max(0, restored.questions.length - 1)));
      } catch {
        try {
          const cached = JSON.parse((await AsyncStorage.getItem(activePracticeStorageKey())) || "null");
          if (active && cached?.session?.questions?.length) {
            setSession(cached.session); answersRef.current = cached.answers || {}; setAnswers(cached.answers || {});
            markedRef.current = cached.markedForReview || []; setMarkedForReview(cached.markedForReview || []); setIndex(cached.index || 0);
            setSaveStatus("offline"); setError("Connection is unavailable. Your saved answers are on this device and will sync when service returns.");
          }
        } catch { /* ignore malformed local recovery data */ }
      }
    };
    void restore();
    return () => { active = false; };
  }, [params.resultId]);

  const submit = useCallback(async (activeSession: PracticeSession, currentAnswers: Record<string, number>) => {
    if (submitLock.current) return;
    submitLock.current = true;
    setBusy(true); setError("");
    try {
      const response = await practiceCall<Result>("submitSoloPractice", { sessionId: activeSession.sessionId, answers: currentAnswers });
      setResult({ ...(response.data as Result), review: Array.isArray((response.data as any)?.review) ? (response.data as any).review : [] });
      setSession(null);
      await AsyncStorage.removeItem(activePracticeStorageKey());
    } catch (reason: any) {
      setError(errorMessage(reason));
      submitLock.current = false;
    } finally { setBusy(false); }
  }, []);
  useEffect(() => {
    if (!session?.deadlineMillis) return;
    const tick = () => {
      const value = Math.max(0, Math.ceil((session.deadlineMillis! - Date.now()) / 1000));
      setRemaining(value);
      if (value === 0) void submit(session, answersRef.current);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [session, submit]);

  const start = async () => {
    if (!exam || !subject) { setError("Choose an examination and subject first."); return; }
    setBusy(true); setError(""); setResult(null); submitLock.current = false;
    try {
      const response = await practiceCall<PracticeSession>("startSoloPractice", { exam, subject, topic, difficulty, questionCount: count, durationSeconds });
      const started = response.data as PracticeSession;
      setSession(started); setAnswers({}); answersRef.current = {}; setMarkedForReview([]); markedRef.current = []; setIndex(0);
      await AsyncStorage.setItem(activePracticeStorageKey(), JSON.stringify({ sessionId: started.sessionId, session: started, answers: {}, markedForReview: [], index: 0 }));
      if (started.deadlineMillis) setRemaining(Math.max(0, Math.ceil((started.deadlineMillis - Date.now()) / 1000)));
    } catch (reason: any) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  const chooseAnswer = (questionId: string, answerIndex: number) => {
    const next = { ...answersRef.current, [questionId]: answerIndex };
    answersRef.current = next;
    setSaveStatus("saving");
    setAnswers(next);
    if (session) void AsyncStorage.setItem(activePracticeStorageKey(), JSON.stringify({ sessionId: session.sessionId, session, answers: next, markedForReview: markedRef.current, index }));
  };
  const toggleReview = (questionId: string) => {
    const next = markedRef.current.includes(questionId) ? markedRef.current.filter((id) => id !== questionId) : [...markedRef.current, questionId];
    markedRef.current = next; setSaveStatus("saving"); setMarkedForReview(next);
    if (session) void AsyncStorage.setItem(activePracticeStorageKey(), JSON.stringify({ sessionId: session.sessionId, session, answers: answersRef.current, markedForReview: next, index }));
  };

  useEffect(() => {
    if (!session) return;
    const snapshot = { sessionId: session.sessionId, session, answers, markedForReview, index };
    const timer = setTimeout(() => {
      void AsyncStorage.setItem(activePracticeStorageKey(), JSON.stringify(snapshot));
      saveChain.current = saveChain.current.catch(() => undefined).then(() => practiceCall("saveSoloPracticeProgress", { sessionId: session.sessionId, answers, markedForReview }))
        .then(() => setSaveStatus("saved")).catch(() => setSaveStatus("offline"));
    }, 650);
    return () => clearTimeout(timer);
  }, [session, answers, markedForReview, index]);

  useEffect(() => {
    if (!session || saveStatus !== "offline") return;
    const retry = setInterval(() => {
      saveChain.current = saveChain.current.catch(() => undefined).then(() => practiceCall("saveSoloPracticeProgress", { sessionId: session.sessionId, answers: answersRef.current, markedForReview: markedRef.current }))
        .then(() => setSaveStatus("saved")).catch(() => setSaveStatus("offline"));
    }, 8000);
    return () => clearInterval(retry);
  }, [session, saveStatus]);

  const practiseMistakes = async () => {
    if (!result) return;
    const missed = result.review.filter((item) => !item.correct || item.selectedIndex === null).length;
    if (!missed) return;
    const nextCount = options.questionCounts?.filter((value) => value <= missed).at(-1) || Math.min(missed, options.questionCounts?.[0] || missed);
    setBusy(true); setError(""); setResult(null); submitLock.current = false;
    try {
      const { data } = await practiceCall<PracticeSession>("startSoloPractice", { exam: result.exam, subject: result.subject, questionCount: nextCount, durationSeconds: 0, sourceResultId: result.resultId });
      const started = data as PracticeSession;
      setSession(started); setIndex(0); answersRef.current = {}; setAnswers({}); markedRef.current = []; setMarkedForReview([]);
      await AsyncStorage.setItem(activePracticeStorageKey(), JSON.stringify({ sessionId: started.sessionId, session: started, answers: {}, markedForReview: [], index: 0 }));
    } catch (reason: any) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };
  const confirmSubmit = () => {
    if (!session) return;
    const run = () => void submit(session, answersRef.current);
    if (Platform.OS === "web") { if (window.confirm("Submit your answers now? Unanswered questions will be marked as unanswered.")) run(); }
    else Alert.alert("Submit practice?", "Unanswered questions will be marked as unanswered.", [{ text: "Keep practising", style: "cancel" }, { text: "Submit", onPress: run }]);
  };
  const formatTime = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
  const formatCompletedAt = (value: any) => {
    const milliseconds = value?.toDate?.()?.getTime?.() || (typeof value?._seconds === "number" ? value._seconds * 1000 : 0);
    return milliseconds ? new Date(milliseconds).toLocaleString() : "Just completed";
  };

  return <View style={styles.screen}>
    <StatusBar barStyle={t.statusBar} />
    <View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => session ? setSession(null) : safeBack(router)} accessibilityLabel={session ? "Exit practice" : "Back to Education"}><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View style={{ flex: 1 }}><Text style={styles.title}>SOLO PRACTICE</Text><Text style={styles.headerSub}>{session ? `${session.exam} · ${session.subject}` : "Choose your practice session"}</Text></View>{session?.deadlineMillis ? <View style={styles.timer}><Ionicons name="time-outline" size={16} color={remaining < 60 ? t.red : t.accent} /><Text style={[styles.timerText, remaining < 60 && { color: t.red }]}>{formatTime(remaining)}</Text></View> : null}</View>
    {!!error && <Text style={styles.error}>{error}</Text>}
    {loading ? <ActivityIndicator color={t.accent} style={{ marginTop: 48 }} /> : result ? <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.resultHero}><Ionicons name="school" size={28} color={t.accent} /><Text style={styles.resultPercent}>{result.percentage}%</Text><Text style={styles.resultLabel}>Practice complete</Text><Text style={styles.resultMeta}>{result.exam} · {result.subject}</Text><Text style={styles.resultMeta}>{result.correctAnswers} correct · {result.incorrectAnswers} incorrect · {result.unanswered} unanswered</Text><Text style={styles.resultMeta}>Time used: {formatTime(result.timeTakenSeconds)} · {result.review.length} questions</Text><Text style={styles.resultMeta}>{formatCompletedAt(result.createdAt)}</Text></View>
      {(() => {
        const topics = new Map<string, { total: number; correct: number }>();
        result.review.forEach((item) => { if (!item.topic?.trim()) return; const stats = topics.get(item.topic) || { total: 0, correct: 0 }; stats.total++; if (item.correct) stats.correct++; topics.set(item.topic, stats); });
        const rows = Array.from(topics.entries()).map(([name, stats]) => ({ name, ...stats, percent: Math.round(stats.correct / stats.total * 100) }));
        return rows.length ? <><Text style={styles.section}>TOPIC PERFORMANCE</Text>{rows.map((row) => <View key={row.name} style={styles.topicRow}><View style={{ flex: 1 }}><Text style={styles.answerLine}>{row.name} · {row.correct}/{row.total} correct</Text><View style={styles.topicBar}><View style={[styles.topicFill, { width: `${row.percent}%`, backgroundColor: row.percent >= 70 ? t.green : t.red }]} /></View></View><Text style={[styles.percentSmall, { color: row.percent >= 70 ? t.green : t.red }]}>{row.percent}%</Text></View>)}<Text style={styles.recommendation}>{rows.some((row) => row.percent < 60) ? `Review ${rows.filter((row) => row.percent < 60).map((row) => row.name).join(", ")} and try those topics again.` : rows.every((row) => row.percent >= 80) ? "Strong work across the topics in this session." : "Keep practising the topics shown above to build a clearer trend."}</Text></> : null;
      })()}
      <View style={styles.reviewHeading}><Text style={styles.section}>QUESTION CORRECTIONS</Text><Text style={styles.questionCount}>{result.review.length ? `${reviewIndex + 1} OF ${result.review.length}` : ""}</Text></View>
      {result.review.length ? (() => { const item = result.review[reviewIndex]; return <><View style={[styles.reviewCard, { borderLeftColor: item.correct ? t.green : t.red }]}><Text style={styles.questionCount}>QUESTION {reviewIndex + 1} · {item.correct ? "CORRECT" : item.selectedIndex === null ? "UNANSWERED" : "INCORRECT"}</Text>{!!item.topic && <Text style={styles.resultMeta}>Topic: {item.topic}</Text>}<Text style={[styles.questionText, { marginTop: 10 }]}>{item.question}</Text>{item.imageUrl ? <Image source={{ uri: item.imageUrl }} style={{ width: "100%", height: 190, borderRadius: 10, marginBottom: 8, backgroundColor: t.bg }} resizeMode="contain" /> : null}{item.options.map((option, optionIndex) => <View key={`${reviewIndex}-${optionIndex}`} style={[styles.reviewOption, optionIndex === item.answerIndex && styles.correctReviewOption, optionIndex === item.selectedIndex && !item.correct && styles.wrongReviewOption]}><Text style={styles.answerLine}>{String.fromCharCode(65 + optionIndex)}. {option}{optionIndex === item.answerIndex ? "  · Correct answer" : optionIndex === item.selectedIndex ? "  · Your answer" : ""}</Text></View>)}<Text style={[styles.answerLine, { marginTop: 12 }]}>Your answer: {item.selectedIndex === null ? "Not answered" : `${String.fromCharCode(65 + item.selectedIndex)}. ${item.options[item.selectedIndex]}`}</Text>{!!item.explanation && <Text style={styles.explanation}>{item.explanation}</Text>}</View><View style={styles.navRow}><TouchableOpacity disabled={reviewIndex === 0} onPress={() => setReviewIndex((old) => Math.max(0, old - 1))} style={[styles.navButton, reviewIndex === 0 && styles.disabled]}><Ionicons name="chevron-back" size={18} color={t.text} /><Text style={styles.navText}>Previous</Text></TouchableOpacity><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.questionNav}>{result.review.map((question, i) => <TouchableOpacity key={`${question.questionId || i}`} onPress={() => setReviewIndex(i)} style={[styles.questionNumber, i === reviewIndex && styles.questionNumberCurrent, question.correct ? styles.questionNumberCorrect : styles.questionNumberWrong]}><Text style={[styles.questionNumberText, i === reviewIndex && { color: t.bg }]}>{i + 1}</Text></TouchableOpacity>)}</ScrollView><TouchableOpacity disabled={reviewIndex >= result.review.length - 1} onPress={() => setReviewIndex((old) => Math.min(result.review.length - 1, old + 1))} style={[styles.navButton, reviewIndex >= result.review.length - 1 && styles.disabled]}><Text style={styles.navText}>Next</Text><Ionicons name="chevron-forward" size={18} color={t.text} /></TouchableOpacity></View></>; })() : <Text style={styles.answerLine}>No correction details were saved for this result.</Text>}
      {result.review.some((item) => !item.correct || item.selectedIndex === null) ? <TouchableOpacity disabled={busy} style={[styles.primary, { marginTop: 18 }]} onPress={() => void practiseMistakes()}>{busy ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>Practise My Mistakes</Text>}</TouchableOpacity> : <Text style={styles.recommendation}>You answered every question correctly. There are no missed questions to practise.</Text>}
      <TouchableOpacity style={[styles.secondaryButton, { marginTop: 9 }]} onPress={() => { setResult(null); setReviewIndex(0); }}><Text style={styles.navText}>Start a new practice</Text></TouchableOpacity>
    </ScrollView> : session ? <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.progressLine}><Text style={styles.questionCount}>QUESTION {index + 1} OF {session.questions.length}</Text><Text style={styles.saveStatus}>{saveStatus === "saved" ? "Saved" : saveStatus === "saving" ? "Saving…" : "Saved on device · sync pending"}</Text></View>
      <View style={styles.questionCard}><Text style={styles.questionText}>{session.questions[index]?.question}</Text>{session.questions[index]?.imageUrl ? <Image source={{ uri: session.questions[index].imageUrl }} style={{ width: "100%", height: 190, borderRadius: 10, marginBottom: 8, backgroundColor: t.bg }} resizeMode="contain" /> : null}{session.questions[index]?.options.map((option, optionIndex) => { const selected = answers[session.questions[index].id] === optionIndex; return <TouchableOpacity key={`${session.questions[index].id}-${optionIndex}`} style={[styles.answerOption, selected && styles.answerSelected]} onPress={() => chooseAnswer(session.questions[index].id, optionIndex)} accessibilityRole="radio" accessibilityState={{ selected }}><View style={[styles.optionLetter, selected && styles.optionLetterSelected]}><Text style={[styles.optionLetterText, selected && { color: t.bg }]}>{String.fromCharCode(65 + optionIndex)}</Text></View><Text style={styles.answerText}>{option}</Text></TouchableOpacity>; })}</View>
      <View style={styles.sessionControlRow}><Text style={styles.questionCount}>{Object.keys(answers).length} answered · {session.questions.length - Object.keys(answers).length} unanswered</Text><TouchableOpacity onPress={() => toggleReview(session.questions[index].id)} style={styles.markButton}><Ionicons name={markedForReview.includes(session.questions[index].id) ? "bookmark" : "bookmark-outline"} size={16} color={t.accent} /><Text style={styles.markText}>{markedForReview.includes(session.questions[index].id) ? "Marked for review" : "Mark for review"}</Text></TouchableOpacity></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.questionNav}>{session.questions.map((item, i) => <TouchableOpacity key={item.id} onPress={() => setIndex(i)} accessibilityLabel={`Question ${i + 1}${answers[item.id] !== undefined ? ", answered" : ", unanswered"}${markedForReview.includes(item.id) ? ", marked for review" : ""}`} style={[styles.questionNumber, i === index && styles.questionNumberCurrent, answers[item.id] !== undefined && styles.questionNumberAnswered, markedForReview.includes(item.id) && styles.questionNumberMarked]}><Text style={[styles.questionNumberText, i === index && { color: t.bg }]}>{i + 1}</Text></TouchableOpacity>)}</ScrollView>
      <View style={styles.navRow}><TouchableOpacity disabled={index === 0} onPress={() => setIndex((old) => old - 1)} style={[styles.navButton, index === 0 && styles.disabled]}><Ionicons name="chevron-back" size={18} color={t.text} /><Text style={styles.navText}>Previous</Text></TouchableOpacity>{index < session.questions.length - 1 ? <TouchableOpacity onPress={() => setIndex((old) => old + 1)} style={styles.navButton}><Text style={styles.navText}>Next</Text><Ionicons name="chevron-forward" size={18} color={t.text} /></TouchableOpacity> : <TouchableOpacity disabled={busy} onPress={confirmSubmit} style={styles.primary}>{busy ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>Submit</Text>}</TouchableOpacity>}</View>
    </ScrollView> : <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.intro}>Set up a practice session. Your score is checked by Writha when you submit.</Text>
      {options.exams.length === 0 ? <View style={styles.empty}><Ionicons name="help-circle-outline" size={25} color={t.textMuted} /><Text style={styles.emptyText}>{error ? "Practice could not load the question bank. Check the message above and try again." : "No published questions are available yet. Ask an administrator to publish questions for practice."}</Text></View> : <>
        <Text style={styles.label}>EXAMINATION</Text><View style={styles.chips}>{options.exams.map((item) => <TouchableOpacity key={item} onPress={() => { setExam(item); setSubject(options.subjectsByExam[item]?.[0] || ""); setTopic(""); setDifficulty(""); }} style={[styles.chip, exam === item && styles.chipSelected]}><Text style={[styles.chipText, exam === item && styles.chipTextSelected]}>{item}</Text></TouchableOpacity>)}</View>
        <Text style={styles.label}>SUBJECT</Text><View style={styles.chips}>{selectedSubjects.map((item) => <TouchableOpacity key={item} onPress={() => { setSubject(item); setTopic(""); setDifficulty(""); }} style={[styles.chip, subject === item && styles.chipSelected]}><Text style={[styles.chipText, subject === item && styles.chipTextSelected]}>{item}</Text></TouchableOpacity>)}</View>
        {!!selectedTopics.length && <><Text style={styles.label}>TOPIC</Text><View style={styles.chips}><TouchableOpacity onPress={() => setTopic("")} style={[styles.chip, !topic && styles.chipSelected]}><Text style={[styles.chipText, !topic && styles.chipTextSelected]}>All topics</Text></TouchableOpacity>{selectedTopics.map((item) => <TouchableOpacity key={item} onPress={() => setTopic(item)} style={[styles.chip, topic === item && styles.chipSelected]}><Text style={[styles.chipText, topic === item && styles.chipTextSelected]}>{item}</Text></TouchableOpacity>)}</View></>}
        {!!selectedDifficulties.length && <><Text style={styles.label}>DIFFICULTY</Text><View style={styles.chips}><TouchableOpacity onPress={() => setDifficulty("")} style={[styles.chip, !difficulty && styles.chipSelected]}><Text style={[styles.chipText, !difficulty && styles.chipTextSelected]}>Any level</Text></TouchableOpacity>{selectedDifficulties.map((item) => <TouchableOpacity key={item} onPress={() => setDifficulty(item)} style={[styles.chip, difficulty === item && styles.chipSelected]}><Text style={[styles.chipText, difficulty === item && styles.chipTextSelected]}>{item}</Text></TouchableOpacity>)}</View></>}
        <Text style={styles.label}>NUMBER OF QUESTIONS</Text><View style={styles.chips}>{(options.questionCounts?.length ? options.questionCounts : [5, 10, 20]).map((value) => <TouchableOpacity key={value} onPress={() => setCount(value)} style={[styles.chip, count === value && styles.chipSelected]}><Text style={[styles.chipText, count === value && styles.chipTextSelected]}>{value}</Text></TouchableOpacity>)}</View>
        <Text style={styles.label}>TIME LIMIT</Text><View style={styles.chips}>{(options.durationOptionsSeconds?.length ? options.durationOptionsSeconds : [0, 900, 1800]).map((seconds) => <TouchableOpacity key={seconds} onPress={() => setDurationSeconds(seconds)} style={[styles.chip, durationSeconds === seconds && styles.chipSelected]}><Text style={[styles.chipText, durationSeconds === seconds && styles.chipTextSelected]}>{seconds === 0 ? "Untimed" : `${seconds / 60} min`}</Text></TouchableOpacity>)}</View>
        <TouchableOpacity disabled={busy || !exam || !subject} style={[styles.primary, { marginTop: 22 }]} onPress={() => void start()}>{busy ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>Start practice</Text>}</TouchableOpacity>
      </>}
    </ScrollView>}
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 15, paddingTop: 52, paddingBottom: 13, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1.2 }, headerSub: { color: t.textMuted, fontSize: 10, marginTop: 4 }, timer: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: t.ui }, timerText: { color: t.accent, fontSize: 13, fontWeight: "900", fontVariant: ["tabular-nums"] }, content: { padding: 16, paddingBottom: 42 }, intro: { color: t.textMuted, fontSize: 13, lineHeight: 19, marginBottom: 22 }, label: { color: t.text, fontSize: 10, fontWeight: "900", letterSpacing: 1, marginTop: 20, marginBottom: 9 }, chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, chip: { paddingHorizontal: 13, paddingVertical: 10, borderRadius: 12, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, chipSelected: { backgroundColor: t.accent, borderColor: t.accent }, chipText: { color: t.text, fontSize: 12, fontWeight: "700" }, chipTextSelected: { color: t.bg }, primary: { minHeight: 45, minWidth: 100, paddingHorizontal: 16, borderRadius: 12, backgroundColor: t.accent, alignItems: "center", justifyContent: "center" }, primaryText: { color: t.bg, fontSize: 12, fontWeight: "900" }, secondaryButton: { minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 }, empty: { flexDirection: "row", gap: 10, alignItems: "center", padding: 16, borderRadius: 14, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, emptyText: { flex: 1, color: t.textMuted, fontSize: 12, lineHeight: 18 }, error: { color: t.red, fontSize: 12, lineHeight: 18, marginHorizontal: 16, marginTop: 12 }, progressLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }, questionCount: { color: t.accent, fontSize: 10, letterSpacing: 0.8, fontWeight: "900" }, saveStatus: { color: t.textMuted, fontSize: 10 }, questionCard: { padding: 17, borderRadius: 16, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, questionText: { color: t.text, fontSize: 17, lineHeight: 25, fontWeight: "700", marginBottom: 18 }, answerOption: { flexDirection: "row", alignItems: "center", gap: 11, minHeight: 49, paddingHorizontal: 10, marginTop: 8, borderRadius: 11, borderWidth: 1, borderColor: t.border, backgroundColor: t.bg }, answerSelected: { borderColor: t.accent, backgroundColor: t.ui2 }, optionLetter: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: t.ui2 }, optionLetterSelected: { backgroundColor: t.accent }, optionLetterText: { color: t.text, fontSize: 11, fontWeight: "900" }, answerText: { flex: 1, color: t.text, fontSize: 13, lineHeight: 18 }, sessionControlRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6, marginTop: 11 }, markButton: { flexDirection: "row", alignItems: "center", gap: 4, padding: 5 }, markText: { color: t.accent, fontSize: 10, fontWeight: "700" }, questionNav: { gap: 7, paddingVertical: 15 }, questionNumber: { width: 35, height: 35, borderRadius: 10, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, alignItems: "center", justifyContent: "center" }, questionNumberCurrent: { backgroundColor: t.accent, borderColor: t.accent }, questionNumberAnswered: { borderColor: t.green, borderWidth: 2 }, questionNumberMarked: { borderBottomColor: t.purple, borderBottomWidth: 3 }, questionNumberCorrect: { borderColor: t.green }, questionNumberWrong: { borderColor: t.red }, questionNumberText: { color: t.text, fontSize: 11, fontWeight: "800" }, navRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }, navButton: { minHeight: 43, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12, borderRadius: 11, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, navText: { color: t.text, fontSize: 12, fontWeight: "800" }, disabled: { opacity: 0.35 }, resultHero: { alignItems: "center", padding: 21, marginBottom: 22, borderRadius: 18, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, resultPercent: { color: t.accent, fontSize: 36, fontWeight: "900", marginTop: 6 }, resultLabel: { color: t.text, fontWeight: "800", fontSize: 15 }, resultMeta: { color: t.textMuted, fontSize: 11, marginTop: 6 }, section: { color: t.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1.3, marginBottom: 10 }, reviewHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 }, reviewCard: { padding: 13, marginBottom: 9, borderRadius: 12, borderWidth: 1, borderColor: t.border, borderLeftWidth: 4, backgroundColor: t.ui }, reviewOption: { paddingHorizontal: 9, paddingVertical: 3, marginTop: 4, borderRadius: 7 }, correctReviewOption: { backgroundColor: t.green + "22" }, wrongReviewOption: { backgroundColor: t.red + "22" }, answerLine: { color: t.textMuted, fontSize: 12, lineHeight: 18, marginTop: 5 }, explanation: { color: t.text, fontSize: 12, lineHeight: 18, marginTop: 8 }, topicRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 9, marginBottom: 5, backgroundColor: t.ui, borderRadius: 9 }, topicBar: { height: 5, borderRadius: 4, overflow: "hidden", backgroundColor: t.ui2, marginTop: 6 }, topicFill: { height: 5, borderRadius: 4 }, percentSmall: { fontSize: 12, fontWeight: "900" }, recommendation: { color: t.textMuted, fontSize: 11, lineHeight: 17, marginVertical: 9 },
});
