import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Platform, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { httpsCallable } from "firebase/functions";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { auth, db, functions } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";

type Peer = { id: string; username?: string; displayName?: string; avatarUrl?: string };
type Group = { id: string; name: string; members?: string[] };
type Challenge = { id: string; type: "friend" | "group"; createdBy: string; invitedUserId: string; groupId: string; groupName: string; exam: string; subject: string; questionCount: number; durationSeconds: number; status: string; startsAtMillis: number; participantIds: string[]; createdAtMillis: number };
type Question = { id: string; question: string; options: string[]; topic?: string; imageUrl?: string };
type ChallengeData = { challenge: Challenge; questions: Question[]; expired?: boolean; ownResult?: { score: number; percentage: number; timeTakenSeconds: number; review: any[] } | null; leaderboard: { userId: string; score: number; percentage: number; timeTakenSeconds: number }[] };
type PracticeOptions = { exams: string[]; subjectsByExam: Record<string, string[]>; questionCounts?: number[]; durationOptionsSeconds?: number[] };
const messageFor = (e: any) => {
  const code = String(e?.code || "");
  if (code === "functions/not-found" || code === "functions/unavailable") return "Writha’s challenge service is not available in Firebase yet. Deploy the latest Education functions to project writhabookapp.";
  if (code === "functions/permission-denied") return "You need a mutual follow to challenge that person, or membership in the selected study group.";
  return e?.message?.replace(/^FirebaseError:\s*/, "") || "Could not complete that action. Check your connection and try again.";
};

export default function EducationChallengesScreen() {
  const router = useRouter();
  const userId = auth.currentUser?.uid || "";
  const { isDark } = useTheme();
  const t = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(t), [t]);
  const [friends, setFriends] = useState<Peer[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [options, setOptions] = useState<PracticeOptions>({ exams: [], subjectsByExam: {}, questionCounts: [5, 10, 20], durationOptionsSeconds: [0, 900, 1800] });
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [mode, setMode] = useState<"friend" | "group">("friend");
  const [target, setTarget] = useState("");
  const [exam, setExam] = useState("");
  const [subject, setSubject] = useState("");
  const [count, setCount] = useState(10);
  const [durationSeconds, setDurationSeconds] = useState(900);
  const [active, setActive] = useState<ChallengeData | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [questionIndex, setQuestionIndex] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [nowMillis, setNowMillis] = useState(0);
  const [beforeStart, setBeforeStart] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitLock = useRef(false);
  const startRefreshLock = useRef("");
  const subjects = options.subjectsByExam[exam] || [];
  const currentQuestion = active?.questions[questionIndex];

  const refresh = useCallback(async () => {
    try {
      const result = await httpsCallable<undefined, { challenges: Challenge[] }>(functions, "listEducationChallenges")();
      setChallenges(result.data.challenges || []);
      setError("");
    } catch (reason: any) { setError(messageFor(reason)); }
  }, []);

  useEffect(() => {
    let mounted = true;
    const initialChallengeLoad = httpsCallable<undefined, { challenges: Challenge[] }>(functions, "listEducationChallenges")()
      .then(({ data }) => { if (mounted) setChallenges(data.challenges || []); })
      .catch((reason: any) => { if (mounted) setError(messageFor(reason)); });
    Promise.all([
      httpsCallable<undefined, PracticeOptions>(functions, "getSoloPracticeOptions")().then(({ data }) => { if (mounted) { setOptions(data); setExam(data.exams[0] || ""); setSubject(data.subjectsByExam[data.exams[0]]?.[0] || ""); setCount(data.questionCounts?.[0] || 10); setDurationSeconds(data.durationOptionsSeconds?.[0] ?? 0); } }),
      (async () => {
        if (!userId) return;
        const [following, followers, groupSnapshot] = await Promise.all([
          getDocs(collection(db, "users", userId, "following")),
          getDocs(collection(db, "users", userId, "followers")),
          getDocs(query(collection(db, "groups"), where("members", "array-contains", userId))),
        ]);
        const followerIds = new Set(followers.docs.map((item) => item.id));
        const mutualIds = following.docs.map((item) => item.id).filter((id) => followerIds.has(id)).slice(0, 60);
        const profiles = await Promise.all(mutualIds.map((id) => getDoc(doc(db, "publicProfiles", id))));
        if (mounted) {
          setFriends(profiles.filter((item) => item.exists()).map((item) => ({ id: item.id, ...item.data() } as Peer)));
          setGroups(groupSnapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Group)));
        }
      })(),
      initialChallengeLoad,
    ]).catch((reason: any) => { if (mounted) setError(messageFor(reason)); }).finally(() => { if (mounted) setLoading(false); });
    const interval = setInterval(() => { void refresh(); }, 15000);
    return () => { mounted = false; clearInterval(interval); };
  }, [refresh, userId]);

  useEffect(() => {
    const updateNow = () => setNowMillis(Date.now());
    updateNow();
    const timer = setInterval(updateNow, 1000);
    return () => clearInterval(timer);
  }, []);

  const createChallenge = async () => {
    if (!target || !exam || !subject) { setError(`Choose a ${mode === "friend" ? "friend" : "group"}, exam and subject.`); return; }
    setBusy(true); setError("");
    try {
      const call = httpsCallable(functions, "createEducationChallenge");
      await call({ type: mode, targetUserId: mode === "friend" ? target : "", groupId: mode === "group" ? target : "", exam, subject, questionCount: count, durationSeconds });
      setTarget(""); await refresh();
    } catch (reason: any) { setError(messageFor(reason)); }
    finally { setBusy(false); }
  };

  const respond = async (challenge: Challenge, accept: boolean) => {
    setBusy(true); setError("");
    try { await httpsCallable(functions, "respondEducationChallenge")({ challengeId: challenge.id, accept }); await refresh(); }
    catch (reason: any) { setError(messageFor(reason)); }
    finally { setBusy(false); }
  };

  const join = async (challenge: Challenge) => {
    setBusy(true); setError("");
    try { await httpsCallable(functions, "joinEducationGroupChallenge")({ challengeId: challenge.id }); await refresh(); }
    catch (reason: any) { setError(messageFor(reason)); }
    finally { setBusy(false); }
  };

  const openChallenge = useCallback(async (challenge: Challenge) => {
    setBusy(true); setError("");
    try {
      const response = await httpsCallable(functions, "getEducationChallenge")({ challengeId: challenge.id });
      submitLock.current = false;
      setActive(response.data as ChallengeData); setAnswers({}); setQuestionIndex(0);
    } catch (reason: any) { setError(messageFor(reason)); }
    finally { setBusy(false); }
  }, []);

  const submit = useCallback(async () => {
    if (!active || submitLock.current) return;
    submitLock.current = true;
    setBusy(true); setError("");
    try {
      await httpsCallable(functions, "submitEducationChallenge")({ challengeId: active.challenge.id, answers });
      const response = await httpsCallable(functions, "getEducationChallenge")({ challengeId: active.challenge.id });
      setActive(response.data as ChallengeData); await refresh();
    } catch (reason: any) { setError(messageFor(reason)); submitLock.current = false; }
    finally { setBusy(false); }
  }, [active, answers, refresh]);

  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const now = Date.now();
      const waiting = now < active.challenge.startsAtMillis;
      setBeforeStart(waiting);
      const deadline = waiting ? active.challenge.startsAtMillis : active.challenge.startsAtMillis + (active.challenge.durationSeconds || 0) * 1000;
      const value = waiting || active.challenge.durationSeconds ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;
      setRemaining(value);
      if (!waiting && !active.questions.length && active.challenge.status === "open" && !active.expired && startRefreshLock.current !== active.challenge.id) {
        startRefreshLock.current = active.challenge.id;
        void openChallenge(active.challenge);
      }
      if (!waiting && active.challenge.durationSeconds && value === 0 && active.questions.length && !active.ownResult) void submit();
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active, openChallenge, submit]);

  const confirmSubmit = () => {
    const run = () => void submit();
    if (Platform.OS === "web") { if (window.confirm("Submit your challenge answers?")) run(); }
    else Alert.alert("Submit challenge?", "Your result will be added to the leaderboard.", [{ text: "Keep going", style: "cancel" }, { text: "Submit", onPress: run }]);
  };

  const formatTime = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
  const nameFor = (id: string) => {
    const peer = friends.find((item) => item.id === id);
    return id === userId ? "You" : peer?.displayName || peer?.username || "Participant";
  };

  return <View style={styles.screen}>
    <StatusBar barStyle={t.statusBar} />
    <View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => active ? setActive(null) : safeBack(router)} accessibilityLabel="Back"><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View style={{ flex: 1 }}><Text style={styles.title}>STUDY CHALLENGES</Text><Text style={styles.sub}>{active ? `${active.challenge.exam} · ${active.challenge.subject}` : "Practice with friends and study groups"}</Text></View>{active && (beforeStart || active.challenge.durationSeconds) ? <Text style={styles.timer}>{beforeStart ? "Starts " : ""}{formatTime(remaining)}</Text> : null}</View>
    {!!error && <Text style={styles.error}>{error}</Text>}
    {loading ? <ActivityIndicator color={t.accent} style={{ marginTop: 45 }} /> : active ? <ScrollView contentContainerStyle={styles.content}>
      {active.ownResult ? <><View style={styles.result}><Text style={styles.resultScore}>{active.ownResult.percentage}%</Text><Text style={styles.itemTitle}>Your result · {active.ownResult.score}/{active.challenge.questionCount}</Text><Text style={styles.muted}>Time: {formatTime(active.ownResult.timeTakenSeconds)}</Text></View><Text style={styles.section}>LEADERBOARD</Text>{active.leaderboard.map((entry, i) => <View key={entry.userId} style={styles.row}><Text style={styles.rank}>{i + 1}</Text><Text style={styles.itemTitle}>{nameFor(entry.userId)}</Text><Text style={styles.score}>{entry.score}/{active.challenge.questionCount}</Text></View>)}</>
        : active.questions.length === 0 ? <View style={styles.result}><Ionicons name={active.expired ? "hourglass-outline" : "time-outline"} size={25} color={t.accent} /><Text style={styles.itemTitle}>{active.expired ? "This timed challenge has expired." : active.challenge.status === "pending" ? "Waiting for the invited user to accept." : "This challenge has not started yet."}</Text>{!active.expired && <><Text style={styles.muted}>Start time: {new Date(active.challenge.startsAtMillis).toLocaleString()}</Text><TouchableOpacity style={styles.secondaryButton} onPress={() => void openChallenge(active.challenge)}><Text style={styles.secondaryText}>Refresh challenge</Text></TouchableOpacity></>}</View>
        : <><View style={styles.progress}><Text style={styles.section}>QUESTION {questionIndex + 1} OF {active.questions.length}</Text><Text style={styles.muted}>{Object.keys(answers).length} answered</Text></View><View style={styles.questionCard}><Text style={styles.questionText}>{currentQuestion?.question}</Text>{currentQuestion?.imageUrl ? <Image source={{ uri: currentQuestion.imageUrl }} style={{ width: "100%", height: 180, borderRadius: 9, marginBottom: 8, backgroundColor: t.bg }} resizeMode="contain" /> : null}{currentQuestion?.options.map((option, i) => <TouchableOpacity key={`${currentQuestion.id}-${i}`} style={[styles.answer, answers[currentQuestion.id] === i && styles.answerSelected]} onPress={() => setAnswers((old) => ({ ...old, [currentQuestion.id]: i }))}><Text style={styles.optionLetter}>{String.fromCharCode(65 + i)}</Text><Text style={styles.answerText}>{option}</Text></TouchableOpacity>)}</View><ScrollView horizontal contentContainerStyle={styles.questionNav}>{active.questions.map((item, i) => <TouchableOpacity key={item.id} style={[styles.questionNumber, i === questionIndex && styles.questionNumberActive, answers[item.id] !== undefined && styles.questionNumberDone]} onPress={() => setQuestionIndex(i)}><Text style={[styles.questionNumberText, i === questionIndex && { color: t.bg }]}>{i + 1}</Text></TouchableOpacity>)}</ScrollView><View style={styles.navRow}><TouchableOpacity disabled={questionIndex === 0} onPress={() => setQuestionIndex((i) => i - 1)} style={styles.secondaryButton}><Text style={styles.secondaryText}>Previous</Text></TouchableOpacity>{questionIndex < active.questions.length - 1 ? <TouchableOpacity onPress={() => setQuestionIndex((i) => i + 1)} style={styles.secondaryButton}><Text style={styles.secondaryText}>Next</Text></TouchableOpacity> : <TouchableOpacity disabled={busy} onPress={confirmSubmit} style={styles.primary}>{busy ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>Submit</Text>}</TouchableOpacity>}</View></>}
    </ScrollView> : <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.createCard}><Text style={styles.section}>CREATE A CHALLENGE</Text><View style={styles.modeRow}>{(["friend", "group"] as const).map((item) => <TouchableOpacity key={item} onPress={() => { setMode(item); setTarget(""); }} style={[styles.mode, mode === item && styles.modeActive]}><Text style={[styles.modeText, mode === item && { color: t.bg }]}>{item === "friend" ? "Challenge a friend" : "Group challenge"}</Text></TouchableOpacity>)}</View>
        <Text style={styles.label}>{mode === "friend" ? "MUTUAL FRIEND" : "YOUR GROUP"}</Text><View style={styles.chips}>{(mode === "friend" ? friends : groups).map((item: any) => <TouchableOpacity key={item.id} onPress={() => setTarget(item.id)} style={[styles.chip, target === item.id && styles.chipActive]}><Text style={[styles.chipText, target === item.id && { color: t.bg }]}>{item.displayName || item.username || item.name || "Group"}</Text></TouchableOpacity>)}</View>{(mode === "friend" ? friends : groups).length === 0 && <Text style={styles.muted}>{mode === "friend" ? "No mutual follows available. Follow each other to challenge." : "Join a Writha group before creating a group challenge."}</Text>}
        <Text style={styles.label}>EXAMINATION</Text><View style={styles.chips}>{options.exams.map((item) => <TouchableOpacity key={item} onPress={() => { setExam(item); setSubject(options.subjectsByExam[item]?.[0] || ""); }} style={[styles.chip, exam === item && styles.chipActive]}><Text style={[styles.chipText, exam === item && { color: t.bg }]}>{item}</Text></TouchableOpacity>)}</View>
        <Text style={styles.label}>SUBJECT</Text><View style={styles.chips}>{subjects.map((item) => <TouchableOpacity key={item} onPress={() => setSubject(item)} style={[styles.chip, subject === item && styles.chipActive]}><Text style={[styles.chipText, subject === item && { color: t.bg }]}>{item}</Text></TouchableOpacity>)}</View>
        <Text style={styles.label}>QUESTIONS · DURATION</Text><View style={styles.chips}>{(options.questionCounts?.length ? options.questionCounts : [5, 10, 20]).map((value) => <TouchableOpacity key={value} onPress={() => setCount(value)} style={[styles.chip, count === value && styles.chipActive]}><Text style={[styles.chipText, count === value && { color: t.bg }]}>{value} questions</Text></TouchableOpacity>)}{(options.durationOptionsSeconds?.length ? options.durationOptionsSeconds : [0, 900, 1800]).map((seconds) => <TouchableOpacity key={seconds} onPress={() => setDurationSeconds(seconds)} style={[styles.chip, durationSeconds === seconds && styles.chipActive]}><Text style={[styles.chipText, durationSeconds === seconds && { color: t.bg }]}>{seconds === 0 ? "Untimed" : `${seconds / 60} min`}</Text></TouchableOpacity>)}</View>
        <TouchableOpacity disabled={busy} style={[styles.primary, { marginTop: 16 }]} onPress={() => void createChallenge()}>{busy ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>{mode === "friend" ? "Send challenge" : "Schedule group challenge"}</Text>}</TouchableOpacity>
      </View>
      <View style={styles.listHeader}><Text style={styles.section}>YOUR CHALLENGES</Text><TouchableOpacity onPress={() => void refresh()}><Ionicons name="refresh" size={18} color={t.accent} /></TouchableOpacity></View>
      {challenges.length === 0 ? <Text style={styles.muted}>No challenges yet. Create one above to get started.</Text> : challenges.map((item) => { const isRecipient = item.type === "friend" && item.invitedUserId === userId; const joined = item.participantIds.includes(userId); const groupCanJoin = item.type === "group" && item.status === "open" && !joined && nowMillis < item.startsAtMillis; return <View key={item.id} style={styles.challengeCard}><View style={{ flex: 1 }}><Text style={styles.itemTitle}>{item.type === "friend" ? "Friend challenge" : item.groupName || "Group challenge"}</Text><Text style={styles.muted}>{item.exam} · {item.subject} · {item.questionCount} questions</Text><Text style={styles.status}>{item.status === "pending" ? "Waiting for response" : item.status === "declined" ? "Declined" : joined ? "You joined" : "Open to group members"}</Text></View>{isRecipient && item.status === "pending" ? <><TouchableOpacity disabled={busy} onPress={() => void respond(item, false)} style={styles.smallButton}><Text style={styles.secondaryText}>Decline</Text></TouchableOpacity><TouchableOpacity disabled={busy} onPress={() => void respond(item, true)} style={styles.primarySmall}><Text style={styles.primaryText}>Accept</Text></TouchableOpacity></> : groupCanJoin ? <TouchableOpacity disabled={busy} onPress={() => void join(item)} style={styles.primarySmall}><Text style={styles.primaryText}>Join</Text></TouchableOpacity> : joined && item.status === "open" ? <TouchableOpacity disabled={busy} onPress={() => void openChallenge(item)} style={styles.smallButton}><Text style={styles.secondaryText}>Open</Text></TouchableOpacity> : null}</View>; })}
    </ScrollView>}
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 15, paddingTop: 52, paddingBottom: 13, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1.1 }, sub: { color: t.textMuted, fontSize: 10, marginTop: 4 }, content: { padding: 15, paddingBottom: 42 }, createCard: { padding: 14, borderWidth: 1, borderColor: t.border, borderRadius: 16, backgroundColor: t.ui }, section: { color: t.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1.2 }, modeRow: { flexDirection: "row", gap: 8, marginTop: 12 }, mode: { flex: 1, minHeight: 39, borderRadius: 10, borderWidth: 1, borderColor: t.border, alignItems: "center", justifyContent: "center", padding: 5 }, modeActive: { backgroundColor: t.accent, borderColor: t.accent }, modeText: { color: t.text, fontSize: 11, fontWeight: "800" }, label: { color: t.text, fontSize: 9, fontWeight: "900", letterSpacing: 0.8, marginTop: 15, marginBottom: 8 }, chips: { flexDirection: "row", flexWrap: "wrap", gap: 7 }, chip: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: t.border, backgroundColor: t.bg }, chipActive: { backgroundColor: t.accent, borderColor: t.accent }, chipText: { color: t.text, fontSize: 10, fontWeight: "700" }, primary: { minHeight: 43, paddingHorizontal: 14, borderRadius: 11, backgroundColor: t.accent, alignItems: "center", justifyContent: "center" }, primarySmall: { minHeight: 35, paddingHorizontal: 12, borderRadius: 10, backgroundColor: t.accent, alignItems: "center", justifyContent: "center" }, primaryText: { color: t.bg, fontSize: 11, fontWeight: "900" }, smallButton: { minHeight: 35, paddingHorizontal: 10, borderRadius: 10, backgroundColor: t.bg, borderWidth: 1, borderColor: t.border, justifyContent: "center" }, secondaryButton: { minHeight: 40, paddingHorizontal: 13, borderRadius: 10, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, alignItems: "center", justifyContent: "center" }, secondaryText: { color: t.text, fontSize: 10, fontWeight: "800" }, listHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 23, marginBottom: 9 }, challengeCard: { flexDirection: "row", alignItems: "center", gap: 6, padding: 11, marginBottom: 8, borderRadius: 13, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, itemTitle: { color: t.text, fontSize: 12, fontWeight: "800" }, muted: { color: t.textMuted, fontSize: 10, marginTop: 4 }, status: { color: t.purple, fontSize: 9, fontWeight: "700", marginTop: 4 }, error: { color: t.red, fontSize: 11, paddingHorizontal: 15, paddingTop: 9 }, timer: { color: t.accent, fontSize: 13, fontWeight: "900" }, progress: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }, questionCard: { padding: 14, borderRadius: 15, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border }, questionText: { color: t.text, fontSize: 16, fontWeight: "700", lineHeight: 23, marginBottom: 12 }, answer: { minHeight: 45, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 9, borderRadius: 10, borderWidth: 1, borderColor: t.border, backgroundColor: t.bg, marginTop: 7 }, answerSelected: { borderColor: t.accent, backgroundColor: t.ui2 }, optionLetter: { color: t.accent, fontSize: 11, fontWeight: "900" }, answerText: { color: t.text, fontSize: 12, flex: 1 }, questionNav: { gap: 6, paddingVertical: 12 }, questionNumber: { width: 32, height: 32, borderRadius: 9, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, questionNumberActive: { backgroundColor: t.accent, borderColor: t.accent }, questionNumberDone: { borderColor: t.green }, questionNumberText: { color: t.text, fontWeight: "800", fontSize: 10 }, navRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, result: { alignItems: "center", padding: 20, gap: 8, borderRadius: 15, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui, marginBottom: 18 }, resultScore: { color: t.accent, fontSize: 36, fontWeight: "900" }, row: { flexDirection: "row", alignItems: "center", padding: 11, borderRadius: 11, backgroundColor: t.ui, marginBottom: 6 }, rank: { width: 27, color: t.accent, fontWeight: "900" }, score: { color: t.text, fontWeight: "800", fontSize: 11, marginLeft: "auto" },
});
