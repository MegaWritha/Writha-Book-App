import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Platform, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";

type PublicQuestion = { id: string; question: string; options: string[]; topic?: string; difficulty?: string; imageUrl?: string };
type PracticeSession = { sessionId: string; exam: string; subject: string; durationSeconds: number; deadlineMillis: number | null; questions: PublicQuestion[] };
type Result = { totalQuestions: number; correctAnswers: number; incorrectAnswers: number; unanswered: number; percentage: number; timeTakenSeconds: number; review: { question: string; options: string[]; selectedIndex: number | null; answerIndex: number; explanation?: string; topic?: string; imageUrl?: string; correct: boolean }[] };
type OptionsResponse = { exams: string[]; subjectsByExam: Record<string, string[]>; topicsByExamSubject: Record<string, string[]>; difficultiesByExamSubject: Record<string, string[]> };

const errorMessage = (error: any) => error?.message?.replace(/^FirebaseError:\s*/, "") || "Something went wrong. Check your connection and try again.";

export default function SoloPracticeScreen() {
  const router = useRouter();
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
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [error, setError] = useState("");
  const submitLock = useRef(false);
  const selectedSubjects = options.subjectsByExam[exam] || [];
  const selectedKey = `${exam}::${subject}`;
  const selectedTopics = options.topicsByExamSubject[selectedKey] || [];
  const selectedDifficulties = options.difficultiesByExamSubject[selectedKey] || [];

  useEffect(() => {
    let active = true;
    httpsCallable<undefined, OptionsResponse>(functions, "getSoloPracticeOptions")()
      .then(({ data }) => { if (active) { setOptions(data); setExam(data.exams[0] || ""); setSubject(data.subjectsByExam[data.exams[0]]?.[0] || ""); setError(""); } })
      .catch((reason) => { if (active) setError(errorMessage(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const submit = useCallback(async (activeSession: PracticeSession, currentAnswers: Record<string, number>) => {
    if (submitLock.current) return;
    submitLock.current = true;
    setBusy(true); setError("");
    try {
      const call = httpsCallable(functions, "submitSoloPractice");
      const response = await call({ sessionId: activeSession.sessionId, answers: currentAnswers });
      setResult(response.data as Result);
      setSession(null);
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
      const call = httpsCallable(functions, "startSoloPractice");
      const response = await call({ exam, subject, topic, difficulty, questionCount: count, durationSeconds });
      const started = response.data as PracticeSession;
      setSession(started); setAnswers({}); answersRef.current = {}; setIndex(0);
      if (started.deadlineMillis) setRemaining(Math.max(0, Math.ceil((started.deadlineMillis - Date.now()) / 1000)));
    } catch (reason: any) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  const chooseAnswer = (questionId: string, answerIndex: number) => {
    const next = { ...answersRef.current, [questionId]: answerIndex };
    answersRef.current = next;
    setAnswers(next);
  };
  const confirmSubmit = () => {
    if (!session) return;
    const run = () => void submit(session, answersRef.current);
    if (Platform.OS === "web") { if (window.confirm("Submit your answers now? Unanswered questions will be marked as unanswered.")) run(); }
    else Alert.alert("Submit practice?", "Unanswered questions will be marked as unanswered.", [{ text: "Keep practising", style: "cancel" }, { text: "Submit", onPress: run }]);
  };
  const formatTime = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;

  return <View style={styles.screen}>
    <StatusBar barStyle={t.statusBar} />
    <View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => session ? setSession(null) : safeBack(router)} accessibilityLabel={session ? "Exit practice" : "Back to Education"}><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View style={{ flex: 1 }}><Text style={styles.title}>SOLO PRACTICE</Text><Text style={styles.headerSub}>{session ? `${session.exam} · ${session.subject}` : "Choose your practice session"}</Text></View>{session?.deadlineMillis ? <View style={styles.timer}><Ionicons name="time-outline" size={16} color={remaining < 60 ? t.red : t.accent} /><Text style={[styles.timerText, remaining < 60 && { color: t.red }]}>{formatTime(remaining)}</Text></View> : null}</View>
    {!!error && <Text style={styles.error}>{error}</Text>}
    {loading ? <ActivityIndicator color={t.accent} style={{ marginTop: 48 }} /> : result ? <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.resultHero}><Ionicons name="school" size={28} color={t.accent} /><Text style={styles.resultPercent}>{result.percentage}%</Text><Text style={styles.resultLabel}>Practice complete</Text><Text style={styles.resultMeta}>{result.correctAnswers} correct · {result.incorrectAnswers} incorrect · {result.unanswered} unanswered</Text><Text style={styles.resultMeta}>Time: {formatTime(result.timeTakenSeconds)}</Text></View>
      <Text style={styles.section}>ANSWER REVIEW</Text>
      {result.review.map((item, i) => <View key={`${i}-${item.question}`} style={[styles.reviewCard, { borderLeftColor: item.correct ? t.green : t.red }]}><Text style={styles.questionCount}>QUESTION {i + 1} · {item.correct ? "CORRECT" : "REVIEW"}</Text><Text style={styles.questionText}>{item.question}</Text>{item.imageUrl ? <Image source={{ uri: item.imageUrl }} style={{ width: "100%", height: 190, borderRadius: 10, marginBottom: 8, backgroundColor: t.bg }} resizeMode="contain" /> : null}<Text style={styles.answerLine}>Your answer: {item.selectedIndex === null ? "Not answered" : item.options[item.selectedIndex]}</Text>{!item.correct && <Text style={styles.answerLine}>Correct answer: {item.options[item.answerIndex]}</Text>}{!!item.explanation && <Text style={styles.explanation}>{item.explanation}</Text>}</View>)}
      <TouchableOpacity style={styles.primary} onPress={() => setResult(null)}><Text style={styles.primaryText}>Practise again</Text></TouchableOpacity>
    </ScrollView> : session ? <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.progressLine}><Text style={styles.questionCount}>QUESTION {index + 1} OF {session.questions.length}</Text><Text style={styles.questionCount}>{Object.keys(answers).length} answered</Text></View>
      <View style={styles.questionCard}><Text style={styles.questionText}>{session.questions[index]?.question}</Text>{session.questions[index]?.imageUrl ? <Image source={{ uri: session.questions[index].imageUrl }} style={{ width: "100%", height: 190, borderRadius: 10, marginBottom: 8, backgroundColor: t.bg }} resizeMode="contain" /> : null}{session.questions[index]?.options.map((option, optionIndex) => { const selected = answers[session.questions[index].id] === optionIndex; return <TouchableOpacity key={`${session.questions[index].id}-${optionIndex}`} style={[styles.answerOption, selected && styles.answerSelected]} onPress={() => chooseAnswer(session.questions[index].id, optionIndex)} accessibilityRole="radio" accessibilityState={{ selected }}><View style={[styles.optionLetter, selected && styles.optionLetterSelected]}><Text style={[styles.optionLetterText, selected && { color: t.bg }]}>{String.fromCharCode(65 + optionIndex)}</Text></View><Text style={styles.answerText}>{option}</Text></TouchableOpacity>; })}</View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.questionNav}>{session.questions.map((item, i) => <TouchableOpacity key={item.id} onPress={() => setIndex(i)} style={[styles.questionNumber, i === index && styles.questionNumberCurrent, answers[item.id] !== undefined && styles.questionNumberAnswered]}><Text style={[styles.questionNumberText, i === index && { color: t.bg }]}>{i + 1}</Text></TouchableOpacity>)}</ScrollView>
      <View style={styles.navRow}><TouchableOpacity disabled={index === 0} onPress={() => setIndex((old) => old - 1)} style={[styles.navButton, index === 0 && styles.disabled]}><Ionicons name="chevron-back" size={18} color={t.text} /><Text style={styles.navText}>Previous</Text></TouchableOpacity>{index < session.questions.length - 1 ? <TouchableOpacity onPress={() => setIndex((old) => old + 1)} style={styles.navButton}><Text style={styles.navText}>Next</Text><Ionicons name="chevron-forward" size={18} color={t.text} /></TouchableOpacity> : <TouchableOpacity disabled={busy} onPress={confirmSubmit} style={styles.primary}>{busy ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>Submit</Text>}</TouchableOpacity>}</View>
    </ScrollView> : <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.intro}>Set up a practice session. Your score is checked by Writha when you submit.</Text>
      {options.exams.length === 0 ? <View style={styles.empty}><Ionicons name="help-circle-outline" size={25} color={t.textMuted} /><Text style={styles.emptyText}>No published questions are available yet. Check back after the question bank is set up.</Text></View> : <>
        <Text style={styles.label}>EXAMINATION</Text><View style={styles.chips}>{options.exams.map((item) => <TouchableOpacity key={item} onPress={() => { setExam(item); setSubject(options.subjectsByExam[item]?.[0] || ""); setTopic(""); setDifficulty(""); }} style={[styles.chip, exam === item && styles.chipSelected]}><Text style={[styles.chipText, exam === item && styles.chipTextSelected]}>{item}</Text></TouchableOpacity>)}</View>
        <Text style={styles.label}>SUBJECT</Text><View style={styles.chips}>{selectedSubjects.map((item) => <TouchableOpacity key={item} onPress={() => { setSubject(item); setTopic(""); setDifficulty(""); }} style={[styles.chip, subject === item && styles.chipSelected]}><Text style={[styles.chipText, subject === item && styles.chipTextSelected]}>{item}</Text></TouchableOpacity>)}</View>
        {!!selectedTopics.length && <><Text style={styles.label}>TOPIC</Text><View style={styles.chips}><TouchableOpacity onPress={() => setTopic("")} style={[styles.chip, !topic && styles.chipSelected]}><Text style={[styles.chipText, !topic && styles.chipTextSelected]}>All topics</Text></TouchableOpacity>{selectedTopics.map((item) => <TouchableOpacity key={item} onPress={() => setTopic(item)} style={[styles.chip, topic === item && styles.chipSelected]}><Text style={[styles.chipText, topic === item && styles.chipTextSelected]}>{item}</Text></TouchableOpacity>)}</View></>}
        {!!selectedDifficulties.length && <><Text style={styles.label}>DIFFICULTY</Text><View style={styles.chips}><TouchableOpacity onPress={() => setDifficulty("")} style={[styles.chip, !difficulty && styles.chipSelected]}><Text style={[styles.chipText, !difficulty && styles.chipTextSelected]}>Any level</Text></TouchableOpacity>{selectedDifficulties.map((item) => <TouchableOpacity key={item} onPress={() => setDifficulty(item)} style={[styles.chip, difficulty === item && styles.chipSelected]}><Text style={[styles.chipText, difficulty === item && styles.chipTextSelected]}>{item}</Text></TouchableOpacity>)}</View></>}
        <Text style={styles.label}>NUMBER OF QUESTIONS</Text><View style={styles.chips}>{[5, 10, 20].map((value) => <TouchableOpacity key={value} onPress={() => setCount(value)} style={[styles.chip, count === value && styles.chipSelected]}><Text style={[styles.chipText, count === value && styles.chipTextSelected]}>{value}</Text></TouchableOpacity>)}</View>
        <Text style={styles.label}>TIME LIMIT</Text><View style={styles.chips}>{[{ label: "Untimed", seconds: 0 }, { label: "15 min", seconds: 900 }, { label: "30 min", seconds: 1800 }].map((item) => <TouchableOpacity key={item.label} onPress={() => setDurationSeconds(item.seconds)} style={[styles.chip, durationSeconds === item.seconds && styles.chipSelected]}><Text style={[styles.chipText, durationSeconds === item.seconds && styles.chipTextSelected]}>{item.label}</Text></TouchableOpacity>)}</View>
        <TouchableOpacity disabled={busy || !exam || !subject} style={[styles.primary, { marginTop: 22 }]} onPress={() => void start()}>{busy ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>Start practice</Text>}</TouchableOpacity>
      </>}
    </ScrollView>}
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 15, paddingTop: 52, paddingBottom: 13, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1.2 }, headerSub: { color: t.textMuted, fontSize: 10, marginTop: 4 }, timer: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: t.ui }, timerText: { color: t.accent, fontSize: 13, fontWeight: "900", fontVariant: ["tabular-nums"] }, content: { padding: 16, paddingBottom: 42 }, intro: { color: t.textMuted, fontSize: 13, lineHeight: 19, marginBottom: 22 }, label: { color: t.text, fontSize: 10, fontWeight: "900", letterSpacing: 1, marginTop: 20, marginBottom: 9 }, chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, chip: { paddingHorizontal: 13, paddingVertical: 10, borderRadius: 12, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, chipSelected: { backgroundColor: t.accent, borderColor: t.accent }, chipText: { color: t.text, fontSize: 12, fontWeight: "700" }, chipTextSelected: { color: t.bg }, primary: { minHeight: 45, minWidth: 100, paddingHorizontal: 16, borderRadius: 12, backgroundColor: t.accent, alignItems: "center", justifyContent: "center" }, primaryText: { color: t.bg, fontSize: 12, fontWeight: "900" }, empty: { flexDirection: "row", gap: 10, alignItems: "center", padding: 16, borderRadius: 14, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, emptyText: { flex: 1, color: t.textMuted, fontSize: 12, lineHeight: 18 }, error: { color: t.red, fontSize: 12, lineHeight: 18, marginHorizontal: 16, marginTop: 12 }, progressLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }, questionCount: { color: t.accent, fontSize: 10, letterSpacing: 0.8, fontWeight: "900" }, questionCard: { padding: 17, borderRadius: 16, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, questionText: { color: t.text, fontSize: 17, lineHeight: 25, fontWeight: "700", marginBottom: 18 }, answerOption: { flexDirection: "row", alignItems: "center", gap: 11, minHeight: 49, paddingHorizontal: 10, marginTop: 8, borderRadius: 11, borderWidth: 1, borderColor: t.border, backgroundColor: t.bg }, answerSelected: { borderColor: t.accent, backgroundColor: t.ui2 }, optionLetter: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: t.ui2 }, optionLetterSelected: { backgroundColor: t.accent }, optionLetterText: { color: t.text, fontSize: 11, fontWeight: "900" }, answerText: { flex: 1, color: t.text, fontSize: 13, lineHeight: 18 }, questionNav: { gap: 7, paddingVertical: 15 }, questionNumber: { width: 35, height: 35, borderRadius: 10, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, alignItems: "center", justifyContent: "center" }, questionNumberCurrent: { backgroundColor: t.accent, borderColor: t.accent }, questionNumberAnswered: { borderColor: t.green }, questionNumberText: { color: t.text, fontSize: 11, fontWeight: "800" }, navRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }, navButton: { minHeight: 43, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12, borderRadius: 11, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, navText: { color: t.text, fontSize: 12, fontWeight: "800" }, disabled: { opacity: 0.35 }, resultHero: { alignItems: "center", padding: 21, marginBottom: 22, borderRadius: 18, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, resultPercent: { color: t.accent, fontSize: 36, fontWeight: "900", marginTop: 6 }, resultLabel: { color: t.text, fontWeight: "800", fontSize: 15 }, resultMeta: { color: t.textMuted, fontSize: 11, marginTop: 6 }, section: { color: t.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1.3, marginBottom: 10 }, reviewCard: { padding: 13, marginBottom: 9, borderRadius: 12, borderWidth: 1, borderColor: t.border, borderLeftWidth: 4, backgroundColor: t.ui }, answerLine: { color: t.textMuted, fontSize: 12, lineHeight: 18, marginTop: 5 }, explanation: { color: t.text, fontSize: 12, lineHeight: 18, marginTop: 8 },
});
