import React, { useMemo, useState, useEffect } from "react";
import { ActivityIndicator, ScrollView, Text, TextInput, TouchableOpacity, View, StyleSheet, StatusBar } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { groupsService } from "@/app/_social/services/firebaseService";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";

type Group = { id: string; name: string; topic?: string; description?: string; members?: string[]; privacy?: string; educationEnabled?: boolean; educationOfficial?: boolean };

export default function EducationCommunitiesScreen() {
  const router = useRouter();
  const uid = auth.currentUser?.uid || "";
  const { isDark } = useTheme();
  const t = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(t), [t]);
  const [publicGroups, setPublicGroups] = useState<Group[]>([]);
  const [memberGroups, setMemberGroups] = useState<Group[]>([]);
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [description, setDescription] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const publicUnsub = onSnapshot(query(collection(db, "groups"), where("educationEnabled", "==", true), where("privacy", "==", "public"), limit(100)),
      (snapshot) => setPublicGroups(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Group)).filter((item) => item.educationEnabled)),
      (reason) => setError(reason.message || "Study groups could not load."));
    const memberUnsub = uid ? onSnapshot(query(collection(db, "groups"), where("members", "array-contains", uid), limit(100)),
      (snapshot) => setMemberGroups(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Group)).filter((item) => item.educationEnabled)),
      (reason) => setError(reason.message || "Your study groups could not load.")) : undefined;
    return () => { publicUnsub(); memberUnsub?.(); };
  }, [uid]);

  const groups = useMemo(() => {
    const merged = new Map<string, Group>();
    [...publicGroups, ...memberGroups].forEach((item) => merged.set(item.id, item));
    return Array.from(merged.values());
  }, [publicGroups, memberGroups]);

  const create = async () => {
    if (!uid) { setError("Sign in to create a study group."); return; }
    if (!name.trim() || !topic.trim()) { setError("Add a group name and subject."); return; }
    setCreating(true); setError("");
    try {
      const id = await groupsService.createGroup(uid, name, topic, isPrivate, true, description);
      setName(""); setTopic(""); setDescription("");
      router.push(`/group/${id}` as any);
    } catch (reason: any) { setError(reason?.message || "Could not create this study group."); }
    finally { setCreating(false); }
  };
  const join = async (group: Group) => {
    if (!uid) { setError("Sign in to join a study group."); return; }
    setBusyId(group.id); setError("");
    try { await groupsService.joinGroup(group.id, uid); router.push(`/group/${group.id}` as any); }
    catch (reason: any) { setError(reason?.message || "Could not join this study group."); }
    finally { setBusyId(""); }
  };
  const visible = groups.filter((item) => `${item.name} ${item.topic || ""} ${item.description || ""}`.toLowerCase().includes(search.trim().toLowerCase()));

  return <View style={styles.screen}><StatusBar barStyle={t.statusBar} /><View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => safeBack(router)} accessibilityLabel="Back to Education"><Ionicons name="chevron-back" size={22} color={t.accent} /></TouchableOpacity><View><Text style={styles.title}>STUDY COMMUNITIES</Text><Text style={styles.subtitle}>Learn together in Writha groups</Text></View></View>
    {!!error && <Text style={styles.error}>{error}</Text>}
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.createCard}><Text style={styles.section}>CREATE A STUDY GROUP</Text><Text style={styles.help}>Your group uses Writha’s existing membership and chat tools.</Text><TextInput value={name} onChangeText={setName} placeholder="Group name" placeholderTextColor={t.textMuted} style={styles.input} /><TextInput value={topic} onChangeText={setTopic} placeholder="Subject or purpose" placeholderTextColor={t.textMuted} style={styles.input} /><TextInput value={description} onChangeText={setDescription} placeholder="Short description (optional)" placeholderTextColor={t.textMuted} style={styles.input} /><TouchableOpacity style={styles.privacy} onPress={() => setIsPrivate((old) => !old)}><Ionicons name={isPrivate ? "lock-closed-outline" : "globe-outline"} size={17} color={t.accent} /><Text style={styles.privacyText}>{isPrivate ? "Private · members need an invite code" : "Public · members can join from Education"}</Text><Ionicons name={isPrivate ? "toggle" : "toggle-outline"} size={25} color={t.accent} /></TouchableOpacity><TouchableOpacity disabled={creating} style={styles.primary} onPress={() => void create()}>{creating ? <ActivityIndicator color={t.bg} /> : <Text style={styles.primaryText}>Create study group</Text>}</TouchableOpacity><TouchableOpacity style={styles.inviteLink} onPress={() => router.push("/group/join" as any)}><Text style={styles.linkText}>Join a private group with a code</Text><Ionicons name="chevron-forward" size={15} color={t.blue} /></TouchableOpacity></View>
      <Text style={[styles.section, { marginTop: 23 }]}>FIND A GROUP</Text><View style={styles.searchBox}><Ionicons name="search" size={16} color={t.textMuted} /><TextInput value={search} onChangeText={setSearch} placeholder="Search subjects or group names" placeholderTextColor={t.textMuted} style={styles.searchInput} /></View>
      {visible.length === 0 ? <View style={styles.empty}><Ionicons name="people-outline" size={23} color={t.textMuted} /><Text style={styles.help}>{groups.length ? "No study groups match your search." : "No study groups are available yet. Create one or check back soon."}</Text></View> : visible.map((group) => { const member = (group.members || []).includes(uid); return <View key={group.id} style={styles.groupCard}><View style={styles.groupIcon}><Ionicons name={group.educationOfficial ? "school" : "people"} size={21} color={group.educationOfficial ? t.blue : t.purple} /></View><View style={{ flex: 1 }}><View style={styles.nameLine}><Text style={styles.groupName} numberOfLines={1}>{group.name}</Text>{group.educationOfficial && <Text style={styles.official}>OFFICIAL</Text>}</View><Text style={styles.meta}>{group.topic || "General learning"} · {group.members?.length || 0} members</Text>{!!group.description && <Text style={styles.help} numberOfLines={2}>{group.description}</Text>}</View>{member ? <TouchableOpacity onPress={() => router.push(`/group/${group.id}` as any)} style={styles.open}><Text style={styles.openText}>Open</Text></TouchableOpacity> : <TouchableOpacity disabled={busyId === group.id} onPress={() => void join(group)} style={styles.join}>{busyId === group.id ? <ActivityIndicator size="small" color={t.bg} /> : <Text style={styles.primaryText}>Join</Text>}</TouchableOpacity>}</View>; })}
    </ScrollView></View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({ screen: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 15, paddingTop: 52, paddingBottom: 13, borderBottomWidth: 1, borderColor: t.border }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 12, fontWeight: "900", letterSpacing: 0.8 }, subtitle: { color: t.textMuted, fontSize: 10, marginTop: 4 }, content: { padding: 14, paddingBottom: 40 }, createCard: { padding: 13, borderRadius: 14, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui }, section: { color: t.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1.1 }, help: { color: t.textMuted, fontSize: 10, lineHeight: 15, marginTop: 4 }, input: { minHeight: 40, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: t.border, backgroundColor: t.bg, color: t.text, fontSize: 11, marginTop: 8 }, privacy: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 10 }, privacyText: { color: t.text, fontSize: 10, flex: 1 }, primary: { minHeight: 40, borderRadius: 10, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", marginTop: 10 }, primaryText: { color: t.bg, fontSize: 10, fontWeight: "900" }, inviteLink: { flexDirection: "row", alignItems: "center", gap: 3, alignSelf: "center", paddingTop: 10 }, linkText: { color: t.blue, fontSize: 10, fontWeight: "700" }, searchBox: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, borderRadius: 10, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, marginTop: 9, marginBottom: 9 }, searchInput: { flex: 1, color: t.text, fontSize: 11, paddingVertical: 9 }, groupCard: { flexDirection: "row", alignItems: "center", gap: 9, padding: 10, borderRadius: 12, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, marginBottom: 7 }, groupIcon: { width: 36, height: 36, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: t.ui2 }, nameLine: { flexDirection: "row", alignItems: "center", gap: 6 }, groupName: { color: t.text, fontSize: 11, fontWeight: "800", flexShrink: 1 }, official: { color: t.blue, fontSize: 7, letterSpacing: 0.5, fontWeight: "900" }, meta: { color: t.accent, fontSize: 9, marginTop: 4 }, open: { paddingVertical: 8, paddingHorizontal: 9, borderRadius: 9, borderWidth: 1, borderColor: t.border }, openText: { color: t.text, fontSize: 10, fontWeight: "800" }, join: { minWidth: 45, minHeight: 34, paddingHorizontal: 9, borderRadius: 9, backgroundColor: t.accent, alignItems: "center", justifyContent: "center" }, empty: { flexDirection: "row", alignItems: "center", gap: 9, padding: 15, borderRadius: 12, backgroundColor: t.ui }, error: { color: t.red, fontSize: 10, paddingHorizontal: 14, paddingTop: 8 } });
