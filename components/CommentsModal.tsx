import React, { useEffect, useMemo, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, TextInput,
  TouchableOpacity, Image, ActivityIndicator, Modal,
  Platform, Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { db, auth } from "@/lib/firebase";
import {
  collection, query, orderBy, onSnapshot,
  addDoc, updateDoc, deleteDoc, doc, getDoc, serverTimestamp, increment,
} from "firebase/firestore";

const showAlert = (
  title: string,
  message: string,
  buttons: { text: string; style?: string; onPress?: () => void }[]
) => {
  if (Platform.OS === "web") {
    if (buttons.length === 1) {
      window.alert(`${title}\n\n${message}`);
      buttons[0].onPress?.();
    } else {
      const ok = window.confirm(`${title}\n\n${message}`);
      if (ok) buttons.find((b) => b.style !== "cancel")?.onPress?.();
      else    buttons.find((b) => b.style === "cancel")?.onPress?.();
    }
  } else {
    Alert.alert(title, message, buttons as any);
  }
};

interface Props {
  visible:      boolean;
  onClose:      () => void;
  postId:       string;
  uid:          string;
  userPhoto:    string;
  postAuthorId: string;
  collection?:  string;
}

export default function CommentsModal({
  visible,
  onClose,
  postId,
  uid,
  userPhoto,
  postAuthorId,
  collection: collectionName = "feed",
}: Props) {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const router = useRouter();
  const [comments,    setComments]    = useState<any[]>([]);
  const [text,        setText]        = useState("");
  const [posting,     setPosting]     = useState(false);
  const [editingId,   setEditingId]   = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [previewProfile, setPreviewProfile] = useState<any>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  const openProfilePreview = async (userId?: string) => {
    if (!userId) return;
    setProfileLoading(true);
    setPreviewProfile({ id: userId, displayName: "Loading profile…" });
    try {
      const snap = await getDoc(doc(db, "publicProfiles", userId));
      setPreviewProfile({ id: userId, ...(snap.exists() ? snap.data() : {}) });
    } catch (error) {
      console.error("Could not load commenter profile", error);
    } finally {
      setProfileLoading(false);
    }
  };

  useEffect(() => {
    if (!visible || !postId) return;
    const q = query(
      collection(db, collectionName, postId, "comments"),
      orderBy("createdAt", "desc")
    );
    const unsub = onSnapshot(q, (snap) => {
      setComments(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => unsub();
  }, [visible, postId, collectionName]);

  // ── POST NEW COMMENT ───────────────────────────────────────────────
  const submit = async () => {
    if (!text.trim() || !uid) return;
    setPosting(true);
    try {
      const user = auth.currentUser;
      await addDoc(
        collection(db, collectionName, postId, "comments"),
        {
          content:   text.trim(),
          userId:    uid,
          userName:  user?.displayName || "Reader",
          userPhoto: user?.photoURL    || "",
          createdAt: serverTimestamp(),
          edited:    false,
        }
      );
      // Learning-event comments are counted from their comments subcollection;
      // the event document is intentionally not client-writable for counters.
      if (collectionName !== "learningEvents") {
        await updateDoc(doc(db, collectionName, postId), { commentsCount: increment(1) });
      }
      if (postAuthorId && postAuthorId !== uid) {
        await addDoc(
          collection(db, "users", postAuthorId, "notifications"),
          {
            type:          "comment",
            message:       collectionName === "learningEvents"
              ? `${user?.displayName || "Someone"} commented on your activity`
              : `${user?.displayName || "Someone"} commented on your post`,
            ...(collectionName === "learningEvents" ? { eventId: postId } : {}),
            postId,
            fromUserId:    uid,
            fromUserName:  user?.displayName || "Scholar",
            fromUserPhoto: user?.photoURL    || "",
            read:          false,
            createdAt:     serverTimestamp(),
          }
        );
      }
      setText("");
    } catch (e) {
      console.error(e);
    } finally {
      setPosting(false);
    }
  };

  // ── EDIT COMMENT ───────────────────────────────────────────────────
  const startEdit = (comment: any) => {
    setEditingId(comment.id);
    setEditingText(comment.content);
  };

  const saveEdit = async () => {
    if (!editingText.trim() || !editingId) return;
    try {
      await updateDoc(
        doc(db, collectionName, postId, "comments", editingId),
        {
          content: editingText.trim(),
          edited:  true,
        }
      );
      setEditingId(null);
      setEditingText("");
    } catch (e) {
      console.error(e);
    }
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditingText("");
  };

  // ── DELETE COMMENT ─────────────────────────────────────────────────
  const deleteComment = (commentId: string) => {
    showAlert(
      "Delete Comment",
      "This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteDoc(
                doc(db, collectionName, postId, "comments", commentId)
              );
              if (collectionName !== "learningEvents") {
                await updateDoc(doc(db, collectionName, postId), { commentsCount: increment(-1) });
              }
            } catch (e) {
              console.error(e);
            }
          },
        },
      ]
    );
  };

  const formatTime = (ts: any): string => {
    if (!ts) return "";
    const date = ts.toDate ? ts.toDate() : new Date(ts);
    const diff = (Date.now() - date.getTime()) / 1000;
    if (diff < 60)    return "just now";
    if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return date.toLocaleDateString("en-NG", { month: "short", day: "numeric" });
  };

  return (
    <Modal visible={visible} animationType="slide" transparent statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.overlay}>
      <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose} />
      <SafeAreaView style={styles.sheet}>
        <View style={styles.handle} />

        {/* HEADER */}
        <View style={styles.header}>
          <Text style={styles.title}>Comments ({comments.length})</Text>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Ionicons name="close" size={22} color={THEME.text} />
          </TouchableOpacity>
        </View>

        {/* COMMENT LIST */}
        <FlatList
          data={comments}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: 16 }}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name="chatbubbles-outline" size={48} color={THEME.textMuted} />
              <Text style={styles.emptyTxt}>No comments yet. Be the first.</Text>
            </View>
          }
          renderItem={({ item }) => {
            const isOwner = item.userId === uid || item.authorId === uid;
            const isEditing = editingId === item.id;

            return (
              <View style={styles.commentItem}>
                {/* AVATAR */}
                {item.userPhoto ? (
                  <Image source={{ uri: item.userPhoto }} style={styles.avatar} />
                ) : (
                  <View style={[styles.avatar, styles.avatarFallback]}>
                    <Text style={{ color: THEME.accent, fontWeight: "900", fontSize: 12 }}>
                      {(item.userName || "W")[0].toUpperCase()}
                    </Text>
                  </View>
                )}

                {/* BUBBLE */}
                <View style={styles.commentContent}>
                  <View style={styles.bubble}>
                    <View style={styles.bubbleHeader}>
                      <TouchableOpacity onPress={() => openProfilePreview(item.userId)} accessibilityRole="button">
                        <Text style={styles.commentName}>{item.userName || "Reader"}</Text>
                      </TouchableOpacity>
                      {isOwner && !isEditing && (
                        <View style={styles.ownerActions}>
                          <TouchableOpacity
                            style={styles.ownerBtn}
                            onPress={() => startEdit(item)}
                          >
                            <Ionicons name="pencil-outline" size={13} color={THEME.blue} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.ownerBtn}
                            onPress={() => deleteComment(item.id)}
                          >
                            <Ionicons name="trash-outline" size={13} color={THEME.red} />
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>

                    {/* EDITING MODE */}
                    {isEditing ? (
                      <View style={styles.editWrap}>
                        <TextInput
                          style={styles.editInput}
                          value={editingText}
                          onChangeText={setEditingText}
                          multiline
                          autoFocus
                          placeholderTextColor={THEME.textMuted}
                        />
                        <View style={styles.editActions}>
                          <TouchableOpacity
                            style={[styles.editBtn, { backgroundColor: THEME.ui3 }]}
                            onPress={cancelEdit}
                          >
                            <Text style={[styles.editBtnTxt, { color: THEME.textMuted }]}>
                              Cancel
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.editBtn, { backgroundColor: THEME.accent }]}
                            onPress={saveEdit}
                          >
                            <Text style={[styles.editBtnTxt, { color: "#000" }]}>
                              Save
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ) : (
                      <Text style={styles.commentText}>{item.content}</Text>
                    )}
                  </View>

                  {/* TIME + EDITED BADGE */}
                  <View style={styles.commentMeta}>
                    <Text style={styles.commentTime}>{formatTime(item.createdAt)}</Text>
                    {item.edited && (
                      <Text style={styles.editedBadge}>· edited</Text>
                    )}
                  </View>
                </View>
              </View>
            );
          }}
        />

        {/* INPUT BAR */}
        <View style={styles.inputBar}>
          {userPhoto ? (
            <Image source={{ uri: userPhoto }} style={styles.inputAvatar} />
          ) : (
            <View style={[styles.inputAvatar, styles.avatarFallback]}>
              <Text style={{ color: THEME.accent, fontWeight: "900" }}>W</Text>
            </View>
          )}
          <View style={styles.inputWrap}>
            <TextInput
              style={styles.input}
              placeholder="Write a comment..."
              placeholderTextColor={THEME.textMuted}
              value={text}
              onChangeText={setText}
              multiline
            />
            <TouchableOpacity onPress={submit} disabled={!text.trim() || posting}>
              {posting ? (
                <ActivityIndicator size="small" color={THEME.accent} />
              ) : (
                <Ionicons
                  name="send"
                  size={20}
                  color={text.trim() ? THEME.accent : THEME.textMuted}
                />
              )}
            </TouchableOpacity>
          </View>
        </View>

      </SafeAreaView>
      {!!previewProfile && (
        <View style={styles.profileOverlay}>
          <TouchableOpacity style={styles.profileBackdrop} onPress={() => setPreviewProfile(null)} />
          <View style={styles.profileCard}>
            <TouchableOpacity style={styles.profileClose} onPress={() => setPreviewProfile(null)}>
              <Ionicons name="close" size={20} color={THEME.text} />
            </TouchableOpacity>
            {previewProfile.photoURL || previewProfile.profilePic ? (
              <Image source={{ uri: previewProfile.photoURL || previewProfile.profilePic }} style={styles.profileAvatar} />
            ) : (
              <View style={[styles.profileAvatar, styles.avatarFallback]}><Text style={{ color: THEME.accent, fontWeight: "900" }}>{(previewProfile.displayName || previewProfile.username || "R")[0].toUpperCase()}</Text></View>
            )}
            <Text style={styles.profileName}>{previewProfile.displayName || previewProfile.username || "Reader"}</Text>
            {!!previewProfile.username && <Text style={styles.profileHandle}>@{previewProfile.username}</Text>}
            {!!previewProfile.bio && <Text style={styles.profileBio} numberOfLines={3}>{previewProfile.bio}</Text>}
            {!!previewProfile.genres?.length && <Text style={styles.profileGenres}>{previewProfile.genres.slice(0, 3).join(" · ")}</Text>}
            {profileLoading && <ActivityIndicator color={THEME.accent} style={{ marginVertical: 10 }} />}
            <View style={styles.profileActions}>
              <TouchableOpacity style={styles.profileActionSecondary} onPress={() => { const profileId = previewProfile.id; setPreviewProfile(null); router.push(`/chat/${profileId}` as any); }}>
                <Ionicons name="chatbubble-outline" size={16} color={THEME.accent} /><Text style={styles.profileActionSecondaryText}>Message</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.profileActionPrimary} onPress={() => { const profileId = previewProfile.id; setPreviewProfile(null); router.push(`/profile/${profileId}` as any); }}>
                <Text style={styles.profileActionPrimaryText}>View profile</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}
      </View>
    </Modal>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  overlay:        { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(8,4,14,0.45)" },
  backdrop:       { ...StyleSheet.absoluteFill },
  sheet:          { height: "86%", overflow: "hidden", backgroundColor: THEME.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderColor: THEME.border },
  handle:         { width: 42, height: 4, borderRadius: 2, backgroundColor: THEME.textMuted, opacity: 0.55, alignSelf: "center", marginTop: 9 },
  profileOverlay: { ...StyleSheet.absoluteFill, justifyContent: "center", alignItems: "center", padding: 24, zIndex: 10 },
  profileBackdrop:{ ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.45)" },
  profileCard:    { width: "100%", maxWidth: 360, alignItems: "center", padding: 22, paddingTop: 30, borderRadius: 22, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border },
  profileClose:   { position: "absolute", right: 12, top: 12, padding: 5 },
  profileAvatar:  { width: 68, height: 68, borderRadius: 22, marginBottom: 10 },
  profileName:    { color: THEME.text, fontSize: 18, fontWeight: "900" },
  profileHandle:  { color: THEME.purpleLight, marginTop: 3, fontSize: 13, fontWeight: "700" },
  profileBio:     { color: THEME.textMuted, textAlign: "center", lineHeight: 19, marginTop: 10 },
  profileGenres:  { color: THEME.accent, fontSize: 12, fontWeight: "700", marginTop: 8, textAlign: "center" },
  profileActions: { flexDirection: "row", gap: 9, width: "100%", marginTop: 18 },
  profileActionSecondary: { flex: 1, minHeight: 44, borderRadius: 13, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, borderWidth: 1, borderColor: THEME.border },
  profileActionSecondaryText: { color: THEME.text, fontWeight: "800" },
  profileActionPrimary: { flex: 1, minHeight: 44, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: THEME.accent },
  profileActionPrimaryText: { color: THEME.accentText, fontWeight: "900" },
  header:         { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: THEME.border },
  title:          { color: THEME.text, fontSize: 22, fontWeight: "900" },
  closeBtn:       { width: 36, height: 36, borderRadius: 12, backgroundColor: THEME.ui, justifyContent: "center", alignItems: "center" },
  empty:          { alignItems: "center", paddingTop: 60, gap: 12 },
  emptyTxt:       { color: THEME.textMuted, fontSize: 14 },
  commentItem:    { flexDirection: "row", gap: 10, marginBottom: 16 },
  avatar:         { width: 36, height: 36, borderRadius: 12 },
  avatarFallback: { backgroundColor: THEME.purple, justifyContent: "center", alignItems: "center" },
  commentContent: { flex: 1, gap: 4 },
  bubble:         { backgroundColor: THEME.ui2, borderRadius: 14, padding: 12 },
  bubbleHeader:   { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  commentName:    { color: THEME.text, fontWeight: "800", fontSize: 13 },
  ownerActions:   { flexDirection: "row", gap: 8 },
  ownerBtn:       { padding: 2 },
  commentText:    { color: THEME.text, fontSize: 13, lineHeight: 18 },
  commentMeta:    { flexDirection: "row", alignItems: "center", gap: 6, marginLeft: 8 },
  commentTime:    { color: THEME.textMuted, fontSize: 11 },
  editedBadge:    { color: THEME.textMuted, fontSize: 11, fontStyle: "italic" },
  editWrap:       { gap: 8 },
  editInput:      { color: THEME.text, fontSize: 13, lineHeight: 18, borderBottomWidth: 1, borderBottomColor: THEME.accent, paddingBottom: 4 },
  editActions:    { flexDirection: "row", gap: 8, justifyContent: "flex-end" },
  editBtn:        { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 10 },
  editBtnTxt:     { fontSize: 12, fontWeight: "800" },
  inputBar:       { flexDirection: "row", gap: 10, alignItems: "flex-end", padding: 16, borderTopWidth: 1, borderTopColor: THEME.border },
  inputAvatar:    { width: 32, height: 32, borderRadius: 11 },
  inputWrap:      { flex: 1, flexDirection: "row", alignItems: "center", backgroundColor: THEME.ui2, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, gap: 8, borderWidth: 1, borderColor: THEME.border },
  input:          { flex: 1, color: THEME.text, fontSize: 13, maxHeight: 80 },
});
