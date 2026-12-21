import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Platform, ScrollView, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, writeBatch } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";
import { useAdminAccess } from "@/lib/useAdminAccess";

const CATEGORIES = ["Community guideline violation", "Inappropriate content", "Harassment or abusive behaviour", "Spam", "Copyright concerns", "Misleading or fraudulent activity", "Other"];
type Mode = "warning" | "message" | "history";

export default function AdminCommunicationsScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const theme = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const adminAccess = useAdminAccess();
  const [users, setUsers] = useState<any[]>([]);
  const [mode, setMode] = useState<Mode>("warning");
  const [historyKind, setHistoryKind] = useState<"adminWarnings" | "adminMessages">("adminWarnings");
  const [search, setSearch] = useState("");
  const [recipient, setRecipient] = useState<any>(null);
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [history, setHistory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (adminAccess !== "allowed") return;
    const unsub = onSnapshot(query(collection(db, "users"), orderBy("createdAt", "desc"), limit(300)), (snap) => { setUsers(snap.docs.map((item) => ({ id: item.id, ...item.data() }))); setLoading(false); }, (e) => { setError(e.message); setLoading(false); });
    return () => unsub();
  }, [adminAccess]);
  useEffect(() => {
    if (adminAccess !== "allowed" || mode !== "history") return;
    const unsub = onSnapshot(query(collection(db, historyKind), orderBy("createdAt", "desc"), limit(100)), (snap) => setHistory(snap.docs.map((item) => ({ id: item.id, ...item.data() }))), (e) => setError(e.message));
    return () => unsub();
  }, [adminAccess, mode, historyKind]);

  const matches = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    if (!q) return [];
    return users.filter((user) => `${user.username || ""} ${user.displayName || ""} ${user.email || ""}`.toLocaleLowerCase().includes(q)).slice(0, 8);
  }, [users, search]);

  const send = async () => {
    if (!recipient || !message.trim() || sending) return;
    setSending(true); setError("");
    try {
      const batch = writeBatch(db);
      const actor = auth.currentUser;
      const recordRef = doc(collection(db, mode === "warning" ? "adminWarnings" : "adminMessages"));
      const notificationRef = doc(collection(db, "users", recipient.id, "notifications"));
      const warning = mode === "warning";
      const cleanTitle = title.trim() || (warning ? "Official Writha warning" : "Writha Support");
      const record = {
        userId: recipient.id, username: recipient.username || "", recipientName: recipient.displayName || recipient.username || "Reader",
        title: cleanTitle, message: message.trim(), category: warning ? category : "support",
        adminId: actor?.uid || "", adminName: "Writha Administration", createdAt: serverTimestamp(),
        status: "sent",
      };
      batch.set(recordRef, record);
      batch.set(notificationRef, {
        type: warning ? "admin_warning" : "admin_message",
        title: warning ? "Official Writha warning" : "Writha Support",
        message: warning ? `${category}: ${message.trim()}` : message.trim(),
        warningId: warning ? recordRef.id : null,
        adminMessageId: warning ? null : recordRef.id,
        fromUserId: actor?.uid || "", fromName: "Writha Administration", read: false, createdAt: serverTimestamp(),
      });
      await batch.commit();
      setTitle(""); setMessage("");
      if (Platform.OS === "web") window.alert(warning ? "Official warning sent and recorded." : "Administrative message sent and recorded.");
      else Alert.alert("Sent", warning ? "Official warning sent and recorded." : "Administrative message sent and recorded.");
    } catch (e: any) { setError(e.message || "Could not send this message."); }
    finally { setSending(false); }
  };

  const formatDate = (value: any) => value?.toDate ? value.toDate().toLocaleString("en-NG") : "Just now";
  if (adminAccess !== "allowed") return <View style={styles.container}><ActivityIndicator color={theme.accent} style={{ marginTop: 70 }} /><Text style={styles.empty}>{adminAccess === "error" ? "Could not verify administrator access. Check your connection and retry." : "Verifying administrator access…"}</Text></View>;
  return <View style={styles.container}>
    <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />
    <View style={styles.header}>
      <TouchableOpacity style={styles.back} onPress={() => safeBack(router)}><Ionicons name="chevron-back" size={22} color={theme.accent} /></TouchableOpacity>
      <View style={{ flex: 1 }}><Text style={styles.title}>USER COMMUNICATIONS</Text><Text style={styles.sub}>Warnings and one-to-one admin messages</Text></View>
    </View>
    <View style={styles.tabs}>{(["warning", "message", "history"] as Mode[]).map((item) => <TouchableOpacity key={item} style={[styles.tab, mode === item && styles.tabActive]} onPress={() => setMode(item)}><Text style={[styles.tabText, mode === item && styles.tabTextActive]}>{item === "warning" ? "Send warning" : item === "message" ? "Admin message" : "History"}</Text></TouchableOpacity>)}</View>
    {!!error && <Text style={styles.error}>{error}</Text>}
    {mode === "history" ? <>
      <View style={styles.historyTabs}>{(["adminWarnings", "adminMessages"] as const).map((kind) => <TouchableOpacity key={kind} onPress={() => setHistoryKind(kind)} style={[styles.historyTab, historyKind === kind && styles.historyTabActive]}><Text style={[styles.tabText, historyKind === kind && styles.tabTextActive]}>{kind === "adminWarnings" ? "Warnings" : "Messages"}</Text></TouchableOpacity>)}</View>
      <FlatList data={history} keyExtractor={(item) => item.id} contentContainerStyle={styles.content} ListEmptyComponent={<Text style={styles.empty}>{loading ? "Loading history…" : "No admin communications recorded yet."}</Text>} renderItem={({ item }) => <View style={styles.historyCard}><View style={styles.historyHead}><Text style={styles.recordType}>{item.category === "support" ? "ADMIN MESSAGE" : "OFFICIAL WARNING"}</Text><Text style={styles.date}>{formatDate(item.createdAt)}</Text></View><Text style={styles.cardTitle}>{item.title}</Text><Text style={styles.cardMeta}>To {item.recipientName || item.userId} · {item.username ? `@${item.username}` : item.userId}</Text><Text style={styles.cardMessage}>{item.category !== "support" ? `${item.category}: ` : ""}{item.message}</Text></View>} />
    </> : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Text style={styles.label}>RECIPIENT</Text>
      <View style={styles.search}><Ionicons name="search" size={16} color={theme.textMuted} /><TextInput style={styles.searchInput} value={recipient ? `@${recipient.username || recipient.displayName || recipient.id}` : search} onChangeText={(value) => { setRecipient(null); setSearch(value); }} placeholder="Search username or email" placeholderTextColor={theme.textMuted} /></View>
      {!recipient && search.trim().length > 0 && (loading ? <ActivityIndicator color={theme.accent} /> : matches.map((user) => <TouchableOpacity key={user.id} style={styles.userResult} onPress={() => { setRecipient(user); setSearch(""); }}><View style={{ flex: 1 }}><Text style={styles.userName}>{user.displayName || user.username || "User"}</Text><Text style={styles.cardMeta}>@{user.username || "—"} · {user.email || "No email"}</Text></View><Ionicons name="add-circle-outline" size={20} color={theme.accent} /></TouchableOpacity>))}
      {!!recipient && <TouchableOpacity onPress={() => setRecipient(null)}><Text style={styles.changeRecipient}>Change recipient · {recipient.displayName || recipient.username || recipient.id}</Text></TouchableOpacity>}
      {mode === "warning" && <><Text style={styles.label}>WARNING CATEGORY</Text><View style={styles.categories}>{CATEGORIES.map((item) => <TouchableOpacity key={item} onPress={() => setCategory(item)} style={[styles.category, category === item && styles.categoryActive]}><Text style={[styles.categoryText, category === item && styles.categoryTextActive]}>{item}</Text></TouchableOpacity>)}</View></>}
      <Text style={styles.label}>{mode === "warning" ? "OPTIONAL TITLE" : "MESSAGE TITLE"}</Text><TextInput style={styles.input} placeholder={mode === "warning" ? "Official Writha warning" : "Writha Support"} placeholderTextColor={theme.textMuted} value={title} onChangeText={setTitle} />
      <Text style={styles.label}>{mode === "warning" ? "REASON AND GUIDANCE" : "MESSAGE"}</Text><TextInput style={[styles.input, styles.multiline]} placeholder={mode === "warning" ? "Explain what happened and what the user should do next…" : "Write your message…"} placeholderTextColor={theme.textMuted} value={message} onChangeText={setMessage} multiline textAlignVertical="top" />
      <View style={styles.notice}><Ionicons name="shield-checkmark-outline" size={17} color={theme.accent} /><Text style={styles.noticeText}>{mode === "warning" ? "Warnings are stored as official moderation records and sent to the user’s notifications. A warning does not suspend the account." : "This goes only to the selected user and is labelled Writha Support."}</Text></View>
      <TouchableOpacity style={[styles.sendBtn, (!recipient || !message.trim() || sending) && { opacity: 0.5 }]} onPress={() => void send()} disabled={!recipient || !message.trim() || sending}>{sending ? <ActivityIndicator color={theme.accentText} /> : <Text style={styles.sendText}>{mode === "warning" ? "SEND OFFICIAL WARNING" : "SEND ADMIN MESSAGE"}</Text>}</TouchableOpacity>
      <TouchableOpacity style={styles.broadcastLink} onPress={() => router.push("/admin/announcements" as any)}><Ionicons name="megaphone-outline" size={15} color={theme.accent} /><Text style={styles.broadcastText}>Open announcements for confirmed broadcasts</Text></TouchableOpacity>
    </ScrollView>}
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16, paddingTop: 55, borderBottomWidth: 1, borderColor: t.ui2 }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1.2 }, sub: { color: t.textMuted, fontSize: 10, marginTop: 4 }, tabs: { flexDirection: "row", padding: 12, gap: 7 }, tab: { flex: 1, alignItems: "center", padding: 10, borderRadius: 10, backgroundColor: t.ui }, tabActive: { backgroundColor: t.accent }, historyTabs: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingTop: 12 }, historyTab: { padding: 10, borderRadius: 10, backgroundColor: t.ui }, historyTabActive: { backgroundColor: t.accent }, tabText: { color: t.textMuted, fontSize: 10, fontWeight: "800" }, tabTextActive: { color: t.accentText }, content: { padding: 16, paddingBottom: 40 }, label: { color: t.accent, letterSpacing: 1.1, fontSize: 10, fontWeight: "900", marginTop: 14, marginBottom: 8 }, search: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, height: 44, borderRadius: 12, backgroundColor: t.ui, borderWidth: 1, borderColor: t.ui2 }, searchInput: { flex: 1, color: t.text }, userResult: { flexDirection: "row", alignItems: "center", padding: 12, backgroundColor: t.ui, borderRadius: 10, marginTop: 6 }, userName: { color: t.text, fontSize: 13, fontWeight: "800" }, cardMeta: { color: t.textMuted, fontSize: 10, marginTop: 4 }, changeRecipient: { padding: 12, backgroundColor: t.ui, borderRadius: 10, color: t.accent, fontSize: 12, marginTop: 7 }, categories: { gap: 7 }, category: { alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 8, borderRadius: 14, backgroundColor: t.ui, borderWidth: 1, borderColor: t.ui2 }, categoryActive: { backgroundColor: t.accent, borderColor: t.accent }, categoryText: { color: t.textMuted, fontSize: 11 }, categoryTextActive: { color: t.accentText, fontWeight: "800" }, input: { borderRadius: 11, backgroundColor: t.ui, borderColor: t.ui2, borderWidth: 1, padding: 13, color: t.text, fontSize: 13 }, multiline: { minHeight: 125 }, notice: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 12, marginTop: 14, backgroundColor: t.ui, borderRadius: 11 }, noticeText: { flex: 1, color: t.textMuted, fontSize: 11, lineHeight: 16 }, sendBtn: { padding: 15, marginTop: 16, backgroundColor: t.accent, borderRadius: 12, alignItems: "center" }, sendText: { color: t.accentText, fontSize: 11, fontWeight: "900", letterSpacing: 0.7 }, broadcastLink: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, padding: 15 }, broadcastText: { color: t.accent, fontSize: 11, fontWeight: "800" }, historyCard: { backgroundColor: t.ui, padding: 14, borderRadius: 13, borderWidth: 1, borderColor: t.ui2, marginBottom: 9 }, historyHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, recordType: { color: t.accent, fontWeight: "900", fontSize: 9, letterSpacing: 1 }, date: { color: t.textMuted, fontSize: 9 }, cardTitle: { color: t.text, fontSize: 14, fontWeight: "800", marginTop: 8 }, cardMessage: { color: t.text, fontSize: 12, lineHeight: 18, marginTop: 8 }, empty: { color: t.textMuted, padding: 26, textAlign: "center" }, error: { color: t.red, paddingHorizontal: 14, paddingTop: 6, fontSize: 11 },
});
