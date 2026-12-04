import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { doc, getDoc, serverTimestamp, updateDoc } from "firebase/firestore";
import { Ionicons } from "@expo/vector-icons";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { safeBack } from "@/lib/navigation";

const COLLECTIONS: Record<string, string> = { discussion: "discussions", article: "articles", research: "research" };

export default function EditContentScreen() {
  const params = useLocalSearchParams<{ id: string; type: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const type = Array.isArray(params.type) ? params.type[0] : params.type;
  const collectionName = COLLECTIONS[type || ""];
  const router = useRouter();
  const { colors } = useTheme();
  const [record, setRecord] = useState<any>(null);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id || !collectionName) { setLoading(false); return; }
    getDoc(doc(db, collectionName, id)).then((snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      const owner = data.userId || data.authorId;
      if (owner !== auth.currentUser?.uid) return;
      setRecord(data);
      setTitle(data.title || "");
      setSubtitle(data.subtitle || "");
      setContent(data.content || data.body || data.description || "");
    }).catch((error) => console.warn("Could not load content for editing:", error)).finally(() => setLoading(false));
  }, [id, collectionName]);

  const save = async () => {
    if (!record || !id || !collectionName) return;
    if (!title.trim() || !content.trim()) {
      const message = "Add a title and some content before saving.";
      if (Platform.OS === "web") window.alert(message); else Alert.alert("Missing details", message);
      return;
    }
    setSaving(true);
    try {
      const updates: Record<string, any> = { title: title.trim(), content: content.trim(), updatedAt: serverTimestamp() };
      if ("subtitle" in record) updates.subtitle = subtitle.trim();
      if (type === "research" && "body" in record) updates.body = content.trim();
      await updateDoc(doc(db, collectionName, id), updates);
      safeBack(router);
    } catch (error: any) {
      const message = error?.message || "Please try again.";
      if (Platform.OS === "web") window.alert(`Could not save changes.\n\n${message}`); else Alert.alert("Could not save changes", message);
    } finally { setSaving(false); }
  };

  const styles = StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.background }, header: { flexDirection: "row", alignItems: "center", gap: 14, padding: 20, paddingTop: 60 },
    back: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
    heading: { color: colors.text, fontSize: 20, fontWeight: "900" }, body: { padding: 20, gap: 15 },
    label: { color: colors.textMuted, fontSize: 12, fontWeight: "800", marginBottom: 7 },
    input: { color: colors.text, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 14, fontSize: 16 },
    content: { minHeight: 260, textAlignVertical: "top", lineHeight: 24 }, save: { backgroundColor: colors.primary, borderRadius: 14, padding: 16, alignItems: "center", marginTop: 8 },
    saveText: { color: colors.background, fontSize: 15, fontWeight: "900" }, note: { color: colors.textMuted, fontSize: 12, lineHeight: 18 },
  });

  if (loading) return <View style={[styles.page, { alignItems: "center", justifyContent: "center" }]}><ActivityIndicator color={colors.primary} /></View>;
  if (!record) return <View style={[styles.page, { alignItems: "center", justifyContent: "center", padding: 24 }]}><Text style={styles.heading}>You can’t edit this item</Text><Text style={styles.note}>It may have been removed, or it belongs to another account.</Text><TouchableOpacity onPress={() => safeBack(router)}><Text style={{ color: colors.primary, marginTop: 20 }}>Go back</Text></TouchableOpacity></View>;

  return <View style={styles.page}>
    <View style={styles.header}><TouchableOpacity style={styles.back} onPress={() => safeBack(router)}><Ionicons name="chevron-back" size={22} color={colors.primary} /></TouchableOpacity><Text style={styles.heading}>Edit {type}</Text></View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
      <View><Text style={styles.label}>TITLE</Text><TextInput value={title} onChangeText={setTitle} style={styles.input} maxLength={180} /></View>
      {"subtitle" in record && <View><Text style={styles.label}>SUBTITLE</Text><TextInput value={subtitle} onChangeText={setSubtitle} style={styles.input} maxLength={240} /></View>}
      <View><Text style={styles.label}>CONTENT</Text><TextInput value={content} onChangeText={setContent} style={[styles.input, styles.content]} multiline /></View>
      <Text style={styles.note}>Your updates will appear on your profile and in the feed.</Text>
      <TouchableOpacity style={styles.save} onPress={save} disabled={saving}>{saving ? <ActivityIndicator color={colors.background} /> : <Text style={styles.saveText}>Save changes</Text>}</TouchableOpacity>
    </ScrollView>
  </View>;
}
