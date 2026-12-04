import React from "react";
import { Modal, View, Text, TouchableOpacity, StyleSheet, Dimensions } from "react-native";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { db, auth } from "../../lib/firebase";
import { MaterialCommunityIcons, Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";

const { width } = Dimensions.get("window");

export default function ShareModal({ visible, onClose, postData }: any) {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = createStyles(THEME);

  const handleReWeave = async () => {
    if (!auth.currentUser) return;
    try {
      const authorId = postData.originalAuthorId || postData.userId || postData.authorId;
      await addDoc(collection(db, "feed"), {
        ...postData,
        userId: auth.currentUser.uid,
        userName: auth.currentUser.displayName || "Reader",
        userPhoto: auth.currentUser.photoURL || null,
        sharedBy: auth.currentUser.uid,
        sharedByName: auth.currentUser.displayName || "Reader",
        authorPhoto: auth.currentUser.photoURL || null,
        sharedAt: serverTimestamp(),
        type: "re-weave",
        originalId: postData.originalId || postData.id,
        originalAuthorId: authorId || null,
        sourceType: postData.type === "re-weave" ? postData.sourceType : postData.type,
      });
      if (authorId && authorId !== auth.currentUser.uid) {
        await addDoc(collection(db, "users", authorId, "notifications"), {
          type: "repost",
          message: `${auth.currentUser.displayName || "Someone"} reposted your post`,
          postId: postData.originalId || postData.id,
          fromUserId: auth.currentUser.uid,
          fromUserName: auth.currentUser.displayName || "Reader",
          fromUserPhoto: auth.currentUser.photoURL || "",
          read: false,
          createdAt: serverTimestamp(),
        }).catch((error) => console.warn("Repost saved; author notification failed", error));
      }
      onClose();
    } catch (error) {
      console.error("Re-weave failed:", error);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide">
      <View style={styles.overlay}>
        {/* THE GOLD FRAME WRAPPER */}
        <View style={styles.goldFrame}>
          <View style={styles.innerBox}>

            <View style={styles.iconHeader}>
              <MaterialCommunityIcons name="molecule" size={40} color={THEME.purple} />
            </View>

            <Text style={styles.title}>INITIATE RE-WEAVE?</Text>
            <Text style={styles.description}>
              This will broadcast this insight to the Global Archive for all scholars to observe.
            </Text>

            <View style={styles.previewCard}>
               <Text style={styles.previewTitle} numberOfLines={1}>
                 {postData?.title || "Untitled Insight"}
               </Text>
               <Text style={styles.previewType}>SOURCE: {postData?.type?.toUpperCase() || "NOTE"}</Text>
            </View>

            <TouchableOpacity style={styles.confirmBtn} onPress={handleReWeave}>
              <Text style={styles.confirmBtnTxt}>CONFIRM BROADCAST</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnTxt}>ABANDON</Text>
            </TouchableOpacity>

          </View>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.95)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 25
  },
  goldFrame: {
    width: '100%',
    backgroundColor: THEME.accent,
    padding: 1, // The 1px Gold Border
    borderRadius: 30,
  },
    innerBox: {
    backgroundColor: THEME.ui,
    padding: 30,
    borderRadius: 29,
    alignItems: 'center'
  },
  iconHeader: {
    marginBottom: 20,
    padding: 15,
    backgroundColor: THEME.ui2,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.border
  },
  title: {
    color: THEME.text,
    fontSize: 20,
    fontWeight: "900",
    letterSpacing: 3,
    marginBottom: 10
  },
  description: {
    color: THEME.textMuted,
    textAlign: 'center',
    fontSize: 13,
    lineHeight: 20,
    marginBottom: 25
  },
  previewCard: {
    width: '100%',
    backgroundColor: THEME.bg,
    padding: 15,
    borderRadius: 15,
    borderLeftWidth: 3,
    borderLeftColor: THEME.accent,
    marginBottom: 30
  },
  previewTitle: { color: THEME.text, fontWeight: '700', fontSize: 14 },
  previewType: { color: THEME.accent, fontSize: 9, fontWeight: '900', marginTop: 4, letterSpacing: 1 },

  confirmBtn: {
    backgroundColor: THEME.accent,
    width: '100%',
    padding: 18,
    borderRadius: 15,
    alignItems: 'center'
  },
  confirmBtnTxt: { color: THEME.accentText, fontWeight: "900", letterSpacing: 1 },
  cancelBtn: { marginTop: 20 },
  cancelBtnTxt: { color: THEME.textMuted, fontWeight: "800", fontSize: 12, letterSpacing: 1 }
});
