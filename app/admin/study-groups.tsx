import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { addDoc, collection, limit, onSnapshot, orderBy, query, serverTimestamp, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";
import { useAdminAccess } from "@/lib/useAdminAccess";

type EducationGroup = { id: string; name: string; topic?: string; description?: string; members?: string[]; privacy?: string; educationOfficial?: boolean };

export default function OfficialStudyGroupsAdminScreen() {
  const router = useRouter();
  const access = useAdminAccess();
  const { isDark } = useTheme();
  const t = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(t), [t]);
  const [groups, setGroups] = useState<EducationGroup[]>([]);
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (access !== "allowed") return;
    return onSnapshot(query(collection(db, "groups"), where("educationOfficial", "==", true), orderBy("createdAt", "desc"), limit(100)),
      (snapshot) => setGroups(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as EducationGroup))),
      (reason) => setError(reason.message || "Could not load official study groups."));
  }, [access]);

  const createGroup = async () => {
    if (!name.trim() || !topic.trim()) { setError("Add a group name and learning subject."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const groupRef = await addDoc(collection(db, "groups"), { name: name.trim(), topic: topic.trim(), description: description.trim(), type: "study", privacy: "public", educationEnabled: true, educationOfficial: true, createdBy: auth.currentUser?.uid || "", members: auth.currentUser?.uid ? [auth.currentUser.uid] : [], createdAt: serverTimestamp(), lastActivity: serverTimestamp() });
      setName(""); setTopic(""); setDescription(""); setNotice(`Official study group created (${groupRef.id}).`);
    } catch (reason: any) { setError(reason?.message || "Could not create this study group."); }
    finally { setBusy(false); }
  };

  if (access !== "allowed") return <View style={styles.screen}><ActivityIndicator color={t.accent} style={{ marginTop: 70 }} /><Text style={styles.muted}>Verifying administrator access…</Text></View>;
  return <View style={styles.screen}><View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => safeBack(router)} accessibilityLabel="Back to admin dashboard"><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View><Text style={styles.title}>OFFICIAL STUDY GROUPS</Text><Text style={styles.muted}>Use Writha’s existing group system</Text></View></View>{!!error && <Text style={styles.error}>{error}</Text>}{!!notice && <Text style={styles.success}>{notice}</Text>}<ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"><Text style={styles.section}>CREATE AN OFFICIAL GROUP</Text><Text style={styles.muted}>Official groups are public, identified in Education, and use the same memberships and group chats as other Writha groups.</Text><TextInput value={name} onChangeText={setName} placeholder="Group name" placeholderTextColor={t.textMuted} style={styles.input} /><TextInput value={topic} onChangeText={setTopic} placeholder="Subject or learning purpose" placeholderTextColor={t.textMuted} style={styles.input} /><TextInput value={description} onChangeText={setDescription} placeholder="Description (optional)" placeholderTextColor={t.textMuted} multiline style={[styles.input, styles.multiline]} /><TouchableOpacity disabled={busy} onPress={() => void createGroup()} style={styles.primary}>{busy ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>Create official group</Text>}</TouchableOpacity><Text style={[styles.section, { marginTop: 24 }]}>OFFICIAL GROUPS · {groups.length}</Text>{groups.length === 0 ? <Text style={styles.muted}>No official study groups yet.</Text> : groups.map((item) => <View key={item.id} style={styles.card}><View style={styles.icon}><Ionicons name="school-outline" size={19} color={t.accent} /></View><View style={{ flex: 1 }}><Text style={styles.groupName}>{item.name}</Text><Text style={styles.muted}>{item.topic || "General learning"} · {item.members?.length || 0} members</Text><Text style={styles.muted}>{item.description || ""}</Text></View><Text style={styles.badge}>OFFICIAL</Text></View>)}</ScrollView></View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({ screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 15, paddingTop: 52, paddingBottom: 13, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 12, fontWeight: "900", letterSpacing: 0.8 }, content: { padding: 15, paddingBottom: 42 }, section: { color: t.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1.1, marginBottom: 7 }, muted: { color: t.textMuted, fontSize: 10, lineHeight: 16, marginTop: 4 }, input: { minHeight: 42, borderRadius: 10, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui, color: t.text, paddingHorizontal: 11, paddingVertical: 9, marginTop: 9, fontSize: 12 }, multiline: { minHeight: 65, textAlignVertical: "top" }, primary: { minHeight: 43, borderRadius: 11, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", marginTop: 10 }, primaryText: { color: t.bg, fontSize: 11, fontWeight: "900" }, card: { flexDirection: "row", alignItems: "center", gap: 10, padding: 11, borderRadius: 12, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, marginBottom: 7 }, icon: { width: 36, height: 36, borderRadius: 11, backgroundColor: t.ui2, alignItems: "center", justifyContent: "center" }, groupName: { color: t.text, fontSize: 12, fontWeight: "800" }, badge: { color: t.blue, fontSize: 8, fontWeight: "900", letterSpacing: 0.5 }, error: { color: t.red, fontSize: 11, paddingHorizontal: 15, paddingTop: 8 }, success: { color: t.green, fontSize: 11, paddingHorizontal: 15, paddingTop: 8 } });
