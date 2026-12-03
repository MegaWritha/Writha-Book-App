import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import {
  collection,
  deleteField,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/contexts/ThemeContext";
import { auth, db, storage } from "@/lib/firebase";

type GroupMessage = {
  id: string;
  text?: string;
  imageUrl?: string;
  senderId: string;
  senderName: string;
  createdAt?: { toDate?: () => Date; toMillis?: () => number };
  replyTo?: { senderName: string; text: string; imageUrl?: string };
  reactions?: Record<string, string>;
};

type ReadReceipt = { id: string; lastReadAt?: { toMillis?: () => number } };

export default function GroupChat({ groupId, memberIds = [] }: { groupId: string; memberIds?: string[] }) {
  const { isDark } = useTheme();
  const colors = isDark
    ? { bg: "#0F071A", surface: "#1E1135", accent: "#FFD700", text: "#EDE8F5", myText: "#24143A", muted: "#A99BBE", border: "#3B2560", myMeta: "#54456A" }
    : { bg: "#F8FAFC", surface: "#FFFFFF", accent: "#6D28D9", text: "#0F172A", myText: "#FFFFFF", muted: "#64748B", border: "#E2E8F0", myMeta: "#E9DDF9" };
  const styles = useMemo(() => createStyles(colors), [isDark]);
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [receipts, setReceipts] = useState<ReadReceipt[]>([]);
  const [text, setText] = useState("");
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<GroupMessage | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const lastReceiptMessageId = useRef<string | null>(null);

  useEffect(() => {
    const messagesQuery = query(collection(db, "groups", groupId, "messages"), orderBy("createdAt", "desc"), limit(100));
    return onSnapshot(messagesQuery, (snapshot) => {
      setMessages(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as GroupMessage));
      setLoading(false);
    }, (error) => {
      console.error("Could not load group discussion:", error);
      setLoading(false);
    });
  }, [groupId]);

  useEffect(() => onSnapshot(collection(db, "groups", groupId, "readReceipts"), (snapshot) => {
    setReceipts(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as ReadReceipt));
  }, (error) => console.error("Could not load group read status:", error)), [groupId]);

  useEffect(() => {
    const user = auth.currentUser;
    const latest = messages[0];
    if (!user || !latest || lastReceiptMessageId.current === latest.id) return;
    lastReceiptMessageId.current = latest.id;
    const receiptRef = doc(db, "groups", groupId, "readReceipts", user.uid);
    void setDoc(receiptRef, { lastReadMessageId: latest.id, lastReadAt: serverTimestamp() }, { merge: true })
      .catch((error) => console.error("Could not update group read status:", error));
  }, [groupId, messages]);

  const chooseImage = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Photo access needed", "Allow photo library access to share an image with your group.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.82 });
    if (!result.canceled && result.assets[0]) setImageUri(result.assets[0].uri);
  };

  const sendMessage = async () => {
    const user = auth.currentUser;
    const messageText = text.trim();
    if (!user || (!messageText && !imageUri) || sending) return;
    setSending(true);
    try {
      const messageRef = doc(collection(db, "groups", groupId, "messages"));
      let imageUrl: string | undefined;
      if (imageUri) {
        const response = await fetch(imageUri);
        const blob = await response.blob();
        const imageRef = ref(storage, `groupMessages/${groupId}/${user.uid}/${messageRef.id}.jpg`);
        const contentType = blob.type?.startsWith("image/") ? blob.type : "image/jpeg";
        await uploadBytes(imageRef, blob, { contentType });
        imageUrl = await getDownloadURL(imageRef);
      }
      const batch = writeBatch(db);
      batch.set(messageRef, {
        text: messageText,
        ...(imageUrl ? { imageUrl } : {}),
        ...(replyTo ? { replyTo: { senderName: replyTo.senderName || "Member", text: replyTo.text || "Photo", ...(replyTo.imageUrl ? { imageUrl: replyTo.imageUrl } : {}) } } : {}),
        senderId: user.uid,
        senderName: user.displayName || "Writha member",
        senderPhoto: user.photoURL || null,
        createdAt: serverTimestamp(),
        reactions: {},
      });
      batch.update(doc(db, "groups", groupId), { lastActivity: serverTimestamp() });
      await batch.commit();
      setText("");
      setImageUri(null);
      setReplyTo(null);
    } catch (error) {
      console.error("Could not send group message:", error);
      Alert.alert("Message not sent", "Check your connection and try again.");
    } finally {
      setSending(false);
    }
  };

  const toggleReaction = async (message: GroupMessage) => {
    const user = auth.currentUser;
    if (!user) return;
    const field = `reactions.${user.uid}`;
    try {
      await updateDoc(doc(db, "groups", groupId, "messages", message.id), {
        [field]: message.reactions?.[user.uid] === "❤️" ? deleteField() : "❤️",
      });
    } catch (error) {
      console.error("Could not react to group message:", error);
    }
  };

  const seenCount = (message: GroupMessage) => {
    const sentAt = message.createdAt?.toMillis?.();
    if (!sentAt) return 0;
    return receipts.filter((receipt) => receipt.id !== message.senderId && memberIds.includes(receipt.id) && (receipt.lastReadAt?.toMillis?.() || 0) >= sentAt).length;
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={100}>
      {loading ? <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View> : (
        <FlatList
          inverted
          data={messages}
          keyExtractor={(message) => message.id}
          contentContainerStyle={[styles.messageList, messages.length === 0 && styles.emptyList]}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<View style={styles.empty}><Ionicons name="chatbubbles-outline" size={38} color={colors.accent} /><Text style={styles.emptyTitle}>Start the discussion</Text><Text style={styles.emptyText}>Share a thought, question, or idea with your group.</Text></View>}
          renderItem={({ item }) => {
            const mine = item.senderId === auth.currentUser?.uid;
            const time = item.createdAt?.toDate?.().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
            const reactions = Object.values(item.reactions || {}).filter((emoji) => emoji === "❤️").length;
            return (
              <View style={[styles.messageRow, mine && styles.myMessageRow]}>
                <TouchableOpacity activeOpacity={0.9} onLongPress={() => setReplyTo(item)} style={[styles.messageBubble, mine ? styles.myBubble : styles.theirBubble]}>
                  {!mine && <Text style={styles.sender}>{item.senderName || "Member"}</Text>}
                  {!!item.replyTo && <View style={styles.replyQuote}><Text style={styles.replySender}>{item.replyTo.senderName}</Text><Text style={styles.replyText} numberOfLines={1}>{item.replyTo.text || "Photo"}</Text></View>}
                  {!!item.imageUrl && <Image source={{ uri: item.imageUrl }} style={styles.messageImage} resizeMode="cover" />}
                  {!!item.text && <Text style={[styles.messageText, mine && styles.myMessageText]}>{item.text}</Text>}
                  <View style={styles.messageMeta}><Text style={[styles.time, mine && styles.myTime]}>{time}</Text>{mine && seenCount(item) > 0 && <Text style={styles.seen}>Seen by {seenCount(item)}</Text>}</View>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={reactions ? `Remove heart reaction, ${reactions} reactions` : "React with a heart"} onPress={() => void toggleReaction(item)} style={[styles.reaction, item.reactions?.[auth.currentUser?.uid || ""] === "❤️" && styles.reactionActive]}>
                  <Text style={styles.reactionEmoji}>❤️</Text>{reactions > 0 && <Text style={styles.reactionCount}>{reactions}</Text>}
                </TouchableOpacity>
              </View>
            );
          }}
        />
      )}

      {!!replyTo && <View style={styles.replyComposer}><View style={{ flex: 1 }}><Text style={styles.replySender}>Replying to {replyTo.senderName}</Text><Text style={styles.replyText} numberOfLines={1}>{replyTo.text || "Photo"}</Text></View><TouchableOpacity onPress={() => setReplyTo(null)} accessibilityLabel="Cancel reply"><Ionicons name="close" size={20} color={colors.muted} /></TouchableOpacity></View>}
      {!!imageUri && <View style={styles.imagePreviewRow}><Image source={{ uri: imageUri }} style={styles.imagePreview} /><Text style={styles.imagePreviewText}>Photo ready to send</Text><TouchableOpacity onPress={() => setImageUri(null)} accessibilityLabel="Remove selected photo"><Ionicons name="close-circle" size={22} color={colors.muted} /></TouchableOpacity></View>}
      <View style={styles.composer}>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Choose photo" style={styles.photoButton} onPress={() => void chooseImage}><Ionicons name="image-outline" size={22} color={colors.accent} /></TouchableOpacity>
        <TextInput style={styles.input} value={text} onChangeText={setText} placeholder="Write a message…" placeholderTextColor={colors.muted} multiline maxLength={4000} />
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Send message" style={[styles.sendButton, (!text.trim() && !imageUri || sending) && styles.sendDisabled]} onPress={() => void sendMessage()} disabled={(!text.trim() && !imageUri) || sending}>
          {sending ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="arrow-up" size={20} color="#fff" />}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const createStyles = (c: { bg: string; surface: string; accent: string; text: string; myText: string; muted: string; border: string; myMeta: string }) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.bg },
  loading: { flex: 1, minHeight: 260, alignItems: "center", justifyContent: "center" },
  emptyList: { flexGrow: 1, justifyContent: "flex-end" },
  empty: { flex: 1, minHeight: 250, alignItems: "center", justifyContent: "center", padding: 32 },
  emptyTitle: { color: c.text, fontSize: 18, fontWeight: "800", marginTop: 12 },
  emptyText: { color: c.muted, fontSize: 14, textAlign: "center", lineHeight: 21, marginTop: 6 },
  messageList: { padding: 14, gap: 9 },
  messageRow: { flexDirection: "row", alignItems: "flex-end", justifyContent: "flex-start", gap: 5 },
  myMessageRow: { justifyContent: "flex-end" },
  messageBubble: { maxWidth: "86%", borderRadius: 18, paddingHorizontal: 13, paddingVertical: 9 },
  myBubble: { backgroundColor: c.accent, borderBottomRightRadius: 5 },
  theirBubble: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderBottomLeftRadius: 5 },
  sender: { color: c.accent, fontSize: 12, fontWeight: "800", marginBottom: 4 },
  messageText: { color: c.text, fontSize: 15, lineHeight: 21 },
  myMessageText: { color: c.myText },
  messageImage: { width: 220, height: 180, borderRadius: 12, marginBottom: 5 },
  messageMeta: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 6, marginTop: 4 },
  time: { color: c.muted, fontSize: 10 },
  myTime: { color: c.myMeta },
  seen: { color: c.myMeta, fontSize: 9, fontWeight: "700" },
  reaction: { minWidth: 28, minHeight: 26, paddingHorizontal: 5, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
  reactionActive: { borderColor: c.accent },
  reactionEmoji: { fontSize: 12 },
  reactionCount: { color: c.text, fontSize: 10, fontWeight: "700", marginLeft: 3 },
  replyQuote: { borderLeftWidth: 3, borderLeftColor: c.accent, paddingLeft: 8, marginBottom: 7 },
  replySender: { color: c.accent, fontSize: 11, fontWeight: "800" },
  replyText: { color: c.muted, fontSize: 12, marginTop: 2 },
  replyComposer: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 9, backgroundColor: c.surface, borderTopWidth: 1, borderColor: c.border },
  imagePreviewRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingTop: 8, backgroundColor: c.surface },
  imagePreview: { width: 44, height: 44, borderRadius: 8 },
  imagePreviewText: { flex: 1, color: c.muted, fontSize: 12 },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, padding: 10, paddingBottom: Platform.OS === "ios" ? 20 : 10, backgroundColor: c.surface, borderTopWidth: 1, borderColor: c.border },
  photoButton: { width: 40, height: 44, justifyContent: "center", alignItems: "center" },
  input: { flex: 1, maxHeight: 110, minHeight: 44, borderRadius: 22, borderWidth: 1, borderColor: c.border, backgroundColor: c.bg, color: c.text, paddingHorizontal: 16, paddingVertical: 11, fontSize: 15 },
  sendButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.accent, justifyContent: "center", alignItems: "center" },
  sendDisabled: { opacity: 0.48 },
});
