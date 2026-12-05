import { safeBack } from "@/lib/navigation";
import React, { useEffect, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, TextInput,
  TouchableOpacity, Image, ActivityIndicator,
  KeyboardAvoidingView, Platform, Alert, Modal, Share, Clipboard
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";

// Using @ alias for absolute path safety
import { db, auth } from "@/lib/firebase";
import { setFollowStatus } from "@/lib/follow";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import {
  collection, addDoc, query, orderBy,
  onSnapshot, serverTimestamp, getDocs, doc, updateDoc,
  increment,
  deleteDoc,
  getDoc
} from "firebase/firestore";

export default function DiscussionComments() {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = createStyles(THEME);
  const { id } = useLocalSearchParams();
  const router = useRouter();

  const [comments, setComments] = useState<any[]>([]);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [replyTo, setReplyTo] = useState<any>(null);

  // New States for Username and Menu
  const [currentUsername, setCurrentUsername] = useState("Writha User");
  const [menuVisible, setMenuVisible] = useState(false);
  const [selectedComment, setSelectedComment] = useState<any>(null);
  const [isReplyMenu, setIsReplyMenu] = useState(false);
  const [parentOfSelected, setParentOfSelected] = useState<string | null>(null);

  // --- FETCH CURRENT USER REAL USERNAME ---
  useEffect(() => {
    const user = auth.currentUser;
    if (!user) return;

    const fetchUsername = async () => {
      try {
        const userRef = doc(db, "users", user.uid);
        const userSnap = await getDoc(userRef);
        if (userSnap.exists()) {
          // Check multiple possible name fields
          const data = userSnap.data();
          const name = data.username || data.fullName || data.displayName || "Writha User";
          setCurrentUsername(name);
        }
      } catch (e) {
        console.error("Username fetch error:", e);
      }
    };
    fetchUsername();
  }, []);

  // --- FETCH COMMENTS & SUB-COMMENTS ---
  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }

    const q = query(collection(db, "feed", id as string, "comments"), orderBy("createdAt", "desc"));

    const unsub = onSnapshot(q, async (snap) => {
      if (snap.empty) {
        setComments([]);
        setLoading(false);
        return;
      }

      try {
        const parentComments = await Promise.all(snap.docs.map(async (d) => {
          const data = d.data();
          const subSnap = await getDocs(query(collection(db, "feed", id as string, "comments", d.id, "replies"), orderBy("createdAt", "asc")));
          const replies = subSnap.docs.map(sd => ({ id: sd.id, ...sd.data() }));

          return { id: d.id, ...data, replies };
        }));

        setComments(parentComments);
      } catch (err) {
        console.error("Fetch Error:", err);
      } finally {
        setLoading(false);
      }
    }, (error) => {
      console.error("Snapshot Error:", error);
      setLoading(false);
    });

    return () => unsub();
  }, [id]);

  const handlePost = async () => {
    if (!text.trim() || !id) return;
    const user = auth.currentUser;
    if (!user) return Alert.alert("Join the conversation", "Please log in to comment.");

    // Final safety check for username
    let finalName = currentUsername;
    if (finalName === "Writha User") {
        const freshSnap = await getDoc(doc(db, "users", user.uid));
        if(freshSnap.exists()) {
            finalName = freshSnap.data().username || freshSnap.data().fullName || "Writha User";
        }
    }

    const payload = {
      text: text.trim(),
      userId: user.uid,
      userName: finalName,
      userImg: user.photoURL || "https://picsum.photos/200",
      createdAt: serverTimestamp()
    };

    try {
      if (replyTo) {
        await addDoc(collection(db, "feed", id as string, "comments", replyTo.id, "replies"), payload);
      } else {
        await addDoc(collection(db, "feed", id as string, "comments"), payload);
        await updateDoc(doc(db, "feed", id as string), { commentsCount: increment(1) });
      }
      setText("");
      setReplyTo(null);
    } catch (e) {
      console.error("Post Error:", e);
    }
  };

  const handleFollow = async (targetUserId: string) => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      await setFollowStatus(user.uid, targetUserId, true);
      Alert.alert("Success", "Following author");
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteComment = async () => {
    if (!selectedComment) return;

    Alert.alert("Delete", "This cannot be undone. Delete anyway?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            if (isReplyMenu && parentOfSelected) {
              await deleteDoc(doc(db, "feed", id as string, "comments", parentOfSelected, "replies", selectedComment.id));
            } else {
              await deleteDoc(doc(db, "feed", id as string, "comments", selectedComment.id));
              await updateDoc(doc(db, "feed", id as string), {
                commentsCount: increment(-1)
              });
            }
          } catch (e) {
            console.error("Delete Error:", e);
          }
        }
      }
    ]);
  };

  const handleCopy = (txt: string) => {
    Clipboard.setString(txt);
    Alert.alert("Copied", "Text copied to clipboard");
    setMenuVisible(false);
  };

  const handleShare = async (txt: string) => {
    try {
      await Share.share({ message: txt });
      setMenuVisible(false);
    } catch (e) {
      console.error(e);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.main}
      keyboardVerticalOffset={100}
    >
      <View style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={28} color={THEME.accent} />
        </TouchableOpacity>
        <View>
          <Text style={styles.title}>Comments</Text>
          <Text style={styles.subTitle}>Reader Discussions</Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={THEME.accent} size="large" /></View>
      ) : (
        <FlatList
          data={comments}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{padding: 20, paddingBottom: 150}}
          renderItem={({item}) => (
            <View style={styles.commentContainer}>
              {/* Main Comment */}
              <View style={styles.row}>
                <TouchableOpacity onPress={() => router.push(`/profile/${item.userId}`)}>
                  <Image source={{uri: item.userImg}} style={styles.pfp} />
                </TouchableOpacity>
                <View style={styles.bubble}>
                  <View style={styles.bubbleTop}>
                    <View style={styles.nameRow}>
                        <Text style={styles.uName}>{item.userName}</Text>
                        {item.userId !== auth.currentUser?.uid && (
                        <TouchableOpacity onPress={() => handleFollow(item.userId)} style={styles.followBadge}>
                            <Text style={styles.followTxt}>Follow</Text>
                        </TouchableOpacity>
                        )}
                    </View>

                    {/* Ellipsis positioned top-right */}
                    <TouchableOpacity
                      onPress={() => {
                        setSelectedComment(item);
                        setIsReplyMenu(false);
                        setParentOfSelected(null);
                        setMenuVisible(true);
                      }}
                    >
                      <Ionicons name="ellipsis-horizontal" size={20} color={THEME.accent} />
                    </TouchableOpacity>
                  </View>

                  <Text style={styles.uText}>{item.text}</Text>

                  <View style={styles.actionRow}>
                    <TouchableOpacity onPress={() => setReplyTo(item)} style={styles.action}>
                      <Text style={styles.actionText}>Reply</Text>
                    </TouchableOpacity>

                    {/* Send Request only for others */}
                    {item.userId !== auth.currentUser?.uid && (
                        <TouchableOpacity style={styles.action}>
                            <Text style={styles.actionText}>Send Request</Text>
                        </TouchableOpacity>
                    )}
                  </View>
                </View>
              </View>

              {/* Sub-Comments (Replies) */}
              {item.replies?.map((reply: any) => (
                <View key={reply.id} style={styles.replyRow}>
                  <View style={styles.replyLine} />
                  <TouchableOpacity onPress={() => router.push(`/profile/${reply.userId}`)}>
                    <Image source={{uri: reply.userImg}} style={styles.replyPfp} />
                  </TouchableOpacity>
                  <View style={styles.bubble}>
                    <View style={styles.bubbleTop}>
                       <Text style={styles.uName}>{reply.userName}</Text>
                       <TouchableOpacity
                        onPress={() => {
                          setSelectedComment(reply);
                          setIsReplyMenu(true);
                          setParentOfSelected(item.id);
                          setMenuVisible(true);
                        }}
                       >
                         <Ionicons name="ellipsis-horizontal" size={14} color={THEME.accent} />
                       </TouchableOpacity>
                    </View>
                    <Text style={styles.uText}>{reply.text}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}
          ListEmptyComponent={
            <View style={styles.empty}>
              <MaterialCommunityIcons name="comment-text-outline" size={50} color={THEME.textMuted} />
              <Text style={styles.emptyTxt}>Comments empty. Be the first to speak.</Text>
            </View>
          }
        />
      )}

      {/* --- INPUT --- */}
      <View style={styles.inputWrapper}>
        {replyTo && (
          <View style={styles.replyingBar}>
            <Text style={styles.replyingText}>Replying to {replyTo.userName}</Text>
            <TouchableOpacity onPress={() => setReplyTo(null)}>
            <Ionicons name="close-circle" size={18} color={THEME.accent} />
            </TouchableOpacity>
          </View>
        )}
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            placeholder="Write a thought..."
            placeholderTextColor={THEME.textMuted}
            value={text}
            onChangeText={setText}
            multiline
          />
          <TouchableOpacity onPress={handlePost} style={styles.sendBtn}>
            <Ionicons name="paper-plane" size={20} color={THEME.accentText} />
          </TouchableOpacity>
        </View>
      </View>

      <Modal visible={menuVisible} transparent animationType="slide">
        <TouchableOpacity style={styles.modalOverlay} onPress={() => setMenuVisible(false)}>
          <View style={styles.menuContainer}>
            <View style={styles.menuIndicator} />

            <TouchableOpacity style={styles.menuItem} onPress={() => handleShare(selectedComment?.text)}>
              <Ionicons name="share-outline" size={20} color={THEME.text} />
              <Text style={styles.menuText}>Share Thought</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.menuItem} onPress={() => handleCopy(selectedComment?.text)}>
              <Ionicons name="copy-outline" size={20} color={THEME.text} />
              <Text style={styles.menuText}>Copy Text</Text>
            </TouchableOpacity>

            {selectedComment?.userId === auth.currentUser?.uid && (
              <>
                <TouchableOpacity style={styles.menuItem} onPress={() => setMenuVisible(false)}>
                  <Ionicons name="create-outline" size={20} color={THEME.text} />
                  <Text style={styles.menuText}>Edit Comment</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={() => {
                    handleDeleteComment();
                    setMenuVisible(false);
                  }}
                >
                  <Ionicons name="trash-outline" size={20} color={THEME.red} />
                  <Text style={[styles.menuText, {color: THEME.red}]}>Delete</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </TouchableOpacity>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  main: { flex: 1, backgroundColor: THEME.bg },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: { marginTop: 50, padding: 20, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: THEME.border },
  backBtn: { marginRight: 15 },
  title: { color: THEME.text, fontSize: 22, fontWeight: "900" },
  subTitle: { color: THEME.accent, fontSize: 10, textTransform: 'uppercase', letterSpacing: 1 },
  commentContainer: { marginBottom: 25 },
  row: { flexDirection: 'row' },
  pfp: { width: 45, height: 45, borderRadius: 22.5, borderWidth: 1.5, borderColor: THEME.accent },
  bubble: { flex: 1, marginLeft: 12, backgroundColor: THEME.ui, padding: 15, borderRadius: 20, borderWidth: 1, borderColor: THEME.border },
  bubbleTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 5 },
  nameRow: { flexDirection: 'row', alignItems: 'center' },
  uName: { color: THEME.accent, fontWeight: 'bold', fontSize: 13, marginRight: 8 },
  followBadge: { backgroundColor: THEME.accent, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
  followTxt: { color: THEME.accentText, fontSize: 10, fontWeight: 'bold' },
  uText: { color: THEME.text, fontSize: 14, lineHeight: 20 },
  actionRow: { flexDirection: 'row', marginTop: 12, alignItems: 'center' },
  action: { marginRight: 20 },
  actionText: { color: THEME.accent, fontSize: 11, fontWeight: 'bold' },
  replyRow: { flexDirection: 'row', marginLeft: 45, marginTop: 10 },
  replyLine: { width: 2, backgroundColor: THEME.border, marginRight: 10, marginBottom: 15 },
  replyPfp: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: THEME.accent },
  empty: { alignItems: 'center', marginTop: 100 },
  emptyTxt: { color: THEME.textMuted, marginTop: 10, fontStyle: 'italic' },
  inputWrapper: { backgroundColor: THEME.ui, borderTopWidth: 1, borderTopColor: THEME.border },
  replyingBar: { backgroundColor: THEME.ui2, padding: 8, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20 },
  replyingText: { color: THEME.accent, fontSize: 11 },
  inputRow: { flexDirection: 'row', padding: 15, alignItems: 'center', paddingBottom: Platform.OS === 'ios' ? 40 : 15 },
  input: { flex: 1, color: THEME.text, fontSize: 15, maxHeight: 100 },
  sendBtn: { backgroundColor: THEME.accent, width: 45, height: 45, borderRadius: 22.5, justifyContent: 'center', alignItems: 'center', marginLeft: 10 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  menuContainer: { backgroundColor: THEME.ui, borderTopLeftRadius: 25, borderTopRightRadius: 25, padding: 20, paddingBottom: 40, borderTopWidth: 1, borderTopColor: THEME.border },
  menuIndicator: { width: 40, height: 5, backgroundColor: THEME.border, borderRadius: 3, alignSelf: 'center', marginBottom: 20 },
  menuItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 15, borderBottomWidth: 0.5, borderBottomColor: THEME.border },
  menuText: { color: THEME.text, marginLeft: 15, fontSize: 16, fontWeight: '500' },
});
