import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { db, auth } from '@/lib/firebase';
import { useTheme } from '@/contexts/ThemeContext';
import { getScreenTheme } from '@/constants/colors';
import CommentsModal from '@/components/CommentsModal';
import {
  doc, onSnapshot, updateDoc, increment,
  setDoc, deleteDoc, collection, addDoc, serverTimestamp
} from 'firebase/firestore';

interface WeaveCardProps {
  item: any;
  onMenuPress: () => void;
}

export const WeaveCard = ({ item, onMenuPress }: WeaveCardProps) => {
  const { isDark } = useTheme();
  const theme = getScreenTheme(isDark);
  const styles = createStyles(theme);
  const user = auth.currentUser;
  const [likes, setLikes] = useState(0);
  const [comments, setComments] = useState(0);
  const [isLiked, setIsLiked] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const body = item.content || item.findings || "No content provided.";

  useEffect(() => {
    if (!item?.id) return;

    // Listen to weave stats
    const unsubWeave = onSnapshot(doc(db, "weaves", item.id), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setLikes(data.likesCount || 0);
        setComments(data.commentsCount || 0);
      }
    });

    // Check if current user liked this weave
    if (user) {
      const unsubLike = onSnapshot(
        doc(db, "weaves", item.id, "likes", user.uid),
        (snap) => setIsLiked(snap.exists())
      );
      return () => { unsubWeave(); unsubLike(); };
    }

    return () => unsubWeave();
  }, [item?.id, user]);

  const handleLike = async () => {
    if (!user || !item?.id) return;
    const likeRef = doc(db, "weaves", item.id, "likes", user.uid);
    const weaveRef = doc(db, "weaves", item.id);

    if (isLiked) {
      await deleteDoc(likeRef);
      await updateDoc(weaveRef, { likesCount: increment(-1) });
    } else {
      await setDoc(likeRef, { createdAt: new Date() });
      await updateDoc(weaveRef, { likesCount: increment(1) });
      const authorId = item.userId || item.authorId;
      if (authorId && authorId !== user.uid) {
        await addDoc(collection(db, "users", authorId, "notifications"), {
          type: "like",
          message: `${user.displayName || "Someone"} liked your post`,
          postId: item.id,
          fromUserId: user.uid,
          fromUserName: user.displayName || "Reader",
          fromUserPhoto: user.photoURL || "",
          read: false,
          createdAt: serverTimestamp(),
        });
      }
    }
  };

  return (
    <View style={styles.weaveCard}>
      <View style={styles.weaveHeader}>
        <Text style={styles.weaveType}>{item.type?.toUpperCase() || 'POST'}</Text>
        <View style={styles.headerRight}>
          {item.isEdited && (
            <Text style={styles.editedTag}>edited</Text>
          )}
          <TouchableOpacity
            onPress={onMenuPress}
            style={styles.moreBtn}
            activeOpacity={0.7}
          >
          <Ionicons name="ellipsis-horizontal" size={24} color={theme.accent} />
          </TouchableOpacity>
        </View>
      </View>

      {item.title ? (
        <Text style={styles.weaveTitle}>{item.title}</Text>
      ) : null}

      <Text style={styles.weaveBody} numberOfLines={expanded ? undefined : 4}>{body}</Text>
      {body.length > 220 && (
        <TouchableOpacity onPress={() => setExpanded((value) => !value)} accessibilityRole="button">
          <Text style={styles.moreText}>{expanded ? "See less" : "See more"}</Text>
        </TouchableOpacity>
      )}

      {/* TAGS */}
      {item.tags && item.tags.length > 0 && (
        <View style={styles.tagsRow}>
          {item.tags.slice(0, 3).map((tag: string) => (
            <View key={tag} style={styles.tag}>
              <Text style={styles.tagText}>#{tag}</Text>
            </View>
          ))}
        </View>
      )}

      {/* ACTIONS */}
      <View style={styles.actions}>
        <TouchableOpacity style={styles.actionBtn} onPress={handleLike}>
          <Ionicons
            name={isLiked ? "heart" : "heart-outline"}
            size={20}
            color={isLiked ? theme.red : theme.purpleLight}
          />
          <Text style={[styles.actionCount, isLiked && { color: theme.red }]}>
            {likes}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.actionBtn} onPress={() => setShowComments(true)}>
          <Ionicons name="chatbubble-outline" size={18} color={theme.purpleLight} />
          <Text style={styles.actionCount}>{comments}</Text>
        </TouchableOpacity>
      </View>
      <CommentsModal
        visible={showComments}
        onClose={() => setShowComments(false)}
        postId={item.id}
        uid={user?.uid || ""}
        userPhoto={user?.photoURL || ""}
        postAuthorId={item.userId || item.authorId || ""}
        collection="weaves"
      />
    </View>
  );
};

const createStyles = (theme: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  weaveCard: { backgroundColor: theme.ui, padding: 22, borderRadius: 20, marginBottom: 18, borderLeftWidth: 5, borderLeftColor: theme.accent, borderWidth: 1, borderColor: theme.border },
  weaveHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12, alignItems: 'center' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  editedTag: { color: theme.purpleLight, fontSize: 10, fontStyle: 'italic' },
  moreBtn: { padding: 10 },
  weaveType: { color: theme.accent, fontSize: 10, fontWeight: '900', letterSpacing: 1 },
  weaveTitle: { color: theme.text, fontSize: 19, fontWeight: 'bold', marginBottom: 8 },
  weaveBody: { color: theme.textMuted, fontSize: 15, lineHeight: 22 },
  moreText: { color: theme.purple, fontWeight: '800', marginTop: 6 },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  tag: { backgroundColor: theme.ui2, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  tagText: { color: theme.purpleLight, fontSize: 11, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 20, marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: theme.border },
  actionBtn: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actionCount: { color: theme.textMuted, fontSize: 13, fontWeight: '700' },
});
