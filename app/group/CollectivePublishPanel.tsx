import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { addDoc, collection, doc, getDoc, serverTimestamp } from "firebase/firestore";
import { Ionicons } from "@expo/vector-icons";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";

type Contributor = { id: string; name: string; username?: string };

export default function CollectivePublishPanel({
  groupId,
  groupData,
}: {
  groupId: string;
  groupData: any;
}) {
  const { isDark } = useTheme();
  const c = isDark
    ? { bg: "#0F071A", surface: "#1E1135", accent: "#FFD700", text: "#EDE8F5", muted: "#A99BBE", border: "#3B2560", buttonText: "#24143A" }
    : { bg: "#F8FAFC", surface: "#FFFFFF", accent: "#6D28D9", text: "#0F172A", muted: "#64748B", border: "#E2E8F0", buttonText: "#FFFFFF" };
  const styles = useMemo(() => createStyles(c), [isDark]);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [contributors, setContributors] = useState<Contributor[]>([]);
  const [loadingNames, setLoadingNames] = useState(true);
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    let active = true;
    const loadContributors = async () => {
      const memberIds: string[] = groupData?.members || [];
      const profiles = await Promise.all(memberIds.map(async (id) => {
        try {
          const snapshot = await getDoc(doc(db, "publicProfiles", id));
          const profile = snapshot.data() || {};
          return {
            id,
            name: profile.displayName || [profile.firstName, profile.lastName].filter(Boolean).join(" ") || profile.username || groupData.memberNames?.[id] || "Member",
            username: profile.username || undefined,
          };
        } catch {
          return { id, name: groupData.memberNames?.[id] || "Member" };
        }
      }));
      if (active) {
        setContributors(profiles);
        setLoadingNames(false);
      }
    };
    loadContributors();
    return () => { active = false; };
  }, [groupData?.members?.join(","), groupData?.memberNames]);

  const publish = async () => {
    const user = auth.currentUser;
    if (!user || !title.trim() || !content.trim() || publishing) return;
    setPublishing(true);
    try {
      await addDoc(collection(db, "feed"), {
        type: "group_output",
        title: title.trim(),
        content: content.trim(),
        groupId,
        groupName: groupData.name,
        groupTopic: groupData.topic || "",
        contributors,
        authorId: user.uid,
        userId: user.uid,
        authorName: user.displayName || "Group member",
        createdAt: serverTimestamp(),
      });
      setTitle("");
      setContent("");
      Alert.alert("Published", "Your group’s collective post is now on the feed.");
    } catch (error) {
      console.error("Could not publish group post:", error);
      Alert.alert("Could not publish", "Please try again when your connection is available.");
    } finally {
      setPublishing(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.headingRow}>
        <View style={styles.icon}><Ionicons name="people" size={20} color={c.accent} /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.heading}>Publish together</Text>
          <Text style={styles.subheading}>Share this group’s ideas on the public feed.</Text>
        </View>
      </View>

      <Text style={styles.label}>POST TITLE</Text>
      <TextInput
        style={styles.input}
        placeholder="What did the group discover?"
        placeholderTextColor={c.muted}
        value={title}
        onChangeText={setTitle}
        maxLength={120}
      />
      <Text style={styles.label}>COLLECTIVE POST</Text>
      <TextInput
        style={[styles.input, styles.bodyInput]}
        placeholder="Write the group’s shared discussion, research, or book-club thoughts…"
        placeholderTextColor={c.muted}
        value={content}
        onChangeText={setContent}
        multiline
        textAlignVertical="top"
        maxLength={12000}
      />

      <View style={styles.creditCard}>
        <Text style={styles.creditHeading}>CREDITED TO</Text>
        <Text style={styles.groupName}>{groupData.name}</Text>
        {!!groupData.topic && <Text style={styles.topic}>{groupData.topic}</Text>}
        {loadingNames ? <ActivityIndicator color={c.accent} style={{ alignSelf: "flex-start", marginTop: 10 }} /> : (
          <Text style={styles.people}>{contributors.map((person) => person.name).join(" · ") || "Group members"}</Text>
        )}
      </View>

      <TouchableOpacity
        style={[styles.publishButton, (!title.trim() || !content.trim() || publishing) && styles.disabled]}
        onPress={publish}
        disabled={!title.trim() || !content.trim() || publishing}
      >
        {publishing ? <ActivityIndicator color={c.buttonText} /> : <>
          <Ionicons name="paper-plane-outline" size={17} color={c.buttonText} />
          <Text style={styles.publishText}>Publish to the feed</Text>
        </>}
      </TouchableOpacity>
    </ScrollView>
  );
}

const createStyles = (c: { bg: string; surface: string; accent: string; text: string; muted: string; border: string; buttonText: string }) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.bg },
  content: { padding: 20, gap: 10 },
  headingRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 14 },
  icon: { width: 42, height: 42, borderRadius: 14, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" },
  heading: { fontSize: 20, fontWeight: "800", color: c.text },
  subheading: { color: c.muted, fontSize: 13, lineHeight: 18, marginTop: 3 },
  label: { color: c.muted, fontSize: 11, fontWeight: "800", letterSpacing: 1, marginTop: 8 },
  input: { borderWidth: 1, borderColor: c.border, borderRadius: 14, backgroundColor: c.surface, color: c.text, padding: 14, fontSize: 15 },
  bodyInput: { minHeight: 190, lineHeight: 22 },
  creditCard: { borderWidth: 1, borderColor: c.border, borderRadius: 16, backgroundColor: c.surface, padding: 16, marginTop: 8 },
  creditHeading: { color: c.muted, fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  groupName: { color: c.text, fontSize: 16, fontWeight: "800", marginTop: 6 },
  topic: { color: c.accent, fontSize: 13, marginTop: 3 },
  people: { color: c.muted, fontSize: 13, lineHeight: 19, marginTop: 10 },
  publishButton: { minHeight: 50, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, backgroundColor: c.accent, borderRadius: 14, marginTop: 8 },
  publishText: { color: c.buttonText, fontSize: 15, fontWeight: "800" },
  disabled: { opacity: 0.5 },
});
