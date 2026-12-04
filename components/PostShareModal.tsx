import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Image, Modal, Platform, Share, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { addDoc, collection, doc, getDoc, getDocs, limit, query, serverTimestamp, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";

type Props = { visible: boolean; onClose: () => void; post: any };

const getPostUrl = (post: any) => {
  const base = "https://writha-book-app.vercel.app";
  const type = post.type === "re-weave" ? post.sourceType : post.type;
  const id = post.type === "re-weave" ? post.originalId || post.id : post.id;
  if (type === "learning_event") return `${base}/explore?section=activities&eventId=${encodeURIComponent(id)}`;
  if (type === "article") return `${base}/article/${id}`;
  if (type === "research") return `${base}/research/${id}`;
  if (type === "book" || type === "book_update") return `${base}/book/${post.bookId || id}`;
  if (type === "weave") return `${base}/weave/${id}`;
  if (type === "group_output" && post.groupId) return `${base}/group/${post.groupId}`;
  return `${base}/discussion/${id}`;
};

export default function PostShareModal({ visible, onClose, post }: Props) {
  const { isDark } = useTheme();
  const theme = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(theme), [isDark]);
  const router = useRouter();
  const uid = auth.currentUser?.uid;
  const [conversations, setConversations] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const title = post?.title || post?.content?.slice(0, 70) || "A post on Writha";
  const url = getPostUrl(post || {});

  useEffect(() => {
    if (!visible || !uid) return;
    let active = true;
    setLoading(true);
    getDocs(query(collection(db, "chats"), where("participants", "array-contains", uid), limit(30)))
      .then(async (snap) => {
        const people = await Promise.all(snap.docs.map(async (chatSnap) => {
          const chat = chatSnap.data();
          const otherId = chat.participants?.find((participant: string) => participant !== uid);
          if (!otherId || (chat.participants || []).length !== 2) return null;
          const personSnap = await getDoc(doc(db, "publicProfiles", otherId));
          return personSnap.exists() ? { id: otherId, ...personSnap.data() } : null;
        }));
        if (active) setConversations(people.filter(Boolean));
      })
      .catch((error) => console.error("Could not load conversations for sharing", error))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [visible, uid]);

  const shareOutsideWritha = async () => {
    try {
      let didShare = false;
      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({ title: `${title} — Writha`, text: title, url });
        didShare = true;
      } else {
        const result = await Share.share({ title: `${title} — Writha`, message: `${title}\n${url}`, url });
        didShare = result.action === Share.sharedAction;
      }
      const authorId = post?.originalAuthorId || post?.userId || post?.authorId;
      if (didShare && uid && authorId && authorId !== uid) {
        await addDoc(collection(db, "users", authorId, "notifications"), {
          type: "share",
          message: `${auth.currentUser?.displayName || "Someone"} shared your post`,
          postId: post?.originalId || post?.id,
          ...(post?.type === "learning_event" ? { eventId: post.id } : {}),
          fromUserId: uid,
          fromUserName: auth.currentUser?.displayName || "Reader",
          fromUserPhoto: auth.currentUser?.photoURL || "",
          read: false,
          createdAt: serverTimestamp(),
        });
      }
    } catch (error) {
      console.error("Could not share post", error);
    }
  };

  const sendToChat = (person: any) => {
    onClose();
    const authorId = post?.originalAuthorId || post?.userId || post?.authorId || "";
    router.push({ pathname: `/chat/${person.id}` as any, params: { shareTitle: title, shareUrl: url, shareAuthorId: authorId } });
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <TouchableOpacity style={styles.backdrop} onPress={onClose} activeOpacity={1} />
        <SafeAreaView style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Share this post</Text>
              <Text style={styles.subtitle} numberOfLines={1}>{title}</Text>
            </View>
            <TouchableOpacity style={styles.close} onPress={onClose} accessibilityLabel="Close share options">
              <Ionicons name="close" size={20} color={theme.text} />
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={styles.externalButton} onPress={shareOutsideWritha}>
            <Ionicons name="share-social-outline" size={18} color={theme.accentText} />
            <Text style={styles.externalText}>Share to another app</Text>
          </TouchableOpacity>
          <Text style={styles.sectionTitle}>SEND IN WRITHA CHAT</Text>
          {loading ? <ActivityIndicator color={theme.accent} style={{ padding: 20 }} /> : (
            <FlatList
              data={conversations}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ paddingBottom: 16 }}
              ListEmptyComponent={<Text style={styles.empty}>Your conversations will appear here.</Text>}
              renderItem={({ item }) => (
                <TouchableOpacity style={styles.personRow} onPress={() => sendToChat(item)}>
                  {item.photoURL || item.profilePic ? (
                    <Image source={{ uri: item.photoURL || item.profilePic }} style={styles.avatar} />
                  ) : (
                    <View style={[styles.avatar, styles.avatarFallback]}><Text style={styles.initial}>{(item.displayName || item.username || "R")[0].toUpperCase()}</Text></View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.personName} numberOfLines={1}>{item.displayName || item.username || "Reader"}</Text>
                    {!!item.username && <Text style={styles.username}>@{item.username}</Text>}
                  </View>
                  <Ionicons name="paper-plane-outline" size={18} color={theme.accent} />
                </TouchableOpacity>
              )}
            />
          )}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const createStyles = (theme: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(8,4,14,0.45)" },
  backdrop: { ...StyleSheet.absoluteFill },
  sheet: { height: "76%", borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: "hidden", backgroundColor: theme.bg, borderWidth: 1, borderColor: theme.border, paddingHorizontal: 18 },
  handle: { width: 42, height: 4, borderRadius: 2, backgroundColor: theme.textMuted, opacity: 0.55, alignSelf: "center", marginTop: 9 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 16 },
  title: { color: theme.text, fontSize: 19, fontWeight: "900" },
  subtitle: { color: theme.textMuted, fontSize: 12, maxWidth: 280, marginTop: 3 },
  close: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: theme.ui },
  externalButton: { flexDirection: "row", gap: 9, alignItems: "center", justifyContent: "center", minHeight: 46, borderRadius: 14, backgroundColor: theme.accent, marginBottom: 20 },
  externalText: { color: theme.accentText, fontWeight: "900" },
  sectionTitle: { color: theme.textMuted, fontSize: 10, fontWeight: "900", letterSpacing: 1.4, marginBottom: 8 },
  personRow: { minHeight: 62, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: 1, borderBottomColor: theme.border },
  avatar: { width: 42, height: 42, borderRadius: 14 },
  avatarFallback: { backgroundColor: theme.purple, alignItems: "center", justifyContent: "center" },
  initial: { color: theme.accentText, fontWeight: "900" },
  personName: { color: theme.text, fontSize: 14, fontWeight: "800" },
  username: { color: theme.textMuted, fontSize: 11, marginTop: 2 },
  empty: { color: theme.textMuted, textAlign: "center", padding: 24 },
});
