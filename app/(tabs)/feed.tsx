import React, { useEffect, useState, useRef, useCallback, useMemo, memo } from "react";
import {
  View, Text, StyleSheet, FlatList, ActivityIndicator, TouchableOpacity,
  Image, StatusBar, RefreshControl, Alert, Animated,
  Dimensions, TextInput, Modal, ScrollView, Platform, TouchableWithoutFeedback, Linking,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { db, auth } from "../../lib/firebase";
import { LinearGradient } from "expo-linear-gradient";
import {
  collection, query, orderBy, limit, startAfter, onSnapshot,
  getDocs, doc, updateDoc, arrayUnion, arrayRemove, getDoc,
  deleteDoc, addDoc, serverTimestamp, where, increment, Timestamp, setDoc, writeBatch,
} from "firebase/firestore";
import CommentsModal from "@/components/CommentsModal";
import ShareModal from "@/app/hub/ShareModal";
import PostShareModal from "@/components/PostShareModal";
import AuthorBadge from "@/components/AuthorBadge";
import { useTheme } from "@/contexts/ThemeContext";
import { acceptFollowRequest, declineFollowRequest } from "@/lib/follow";

const { width } = Dimensions.get("window");
const PAGE_SIZE = 15;

const getTheme = (isDark: boolean) => isDark ? {
  bg: "#0F071A", ui: "#1E1135", ui2: "#2D1B4D", ui3: "#3B2560",
  accent: "#FFD700", accentDim: "rgba(255,215,0,0.10)",
  purple: "#6D28D9", purpleLight: "#A78BFA", purpleDim: "rgba(167,139,250,0.16)",
  text: "#EDE8F5", textMuted: "#A99BBE", green: "#22C55E",
  red: "#EF4444", blue: "#38BDF8", border: "#4C1D95",
} : {
  bg: "#F8FAFC", ui: "#FFFFFF", ui2: "#F1F5F9", ui3: "#E2E8F0",
  accent: "#2563EB", accentDim: "rgba(37,99,235,0.10)",
  purple: "#4F46E5", purpleLight: "#4F46E5", purpleDim: "rgba(79,70,229,0.12)",
  text: "#0F172A", textMuted: "#64748B", green: "#16A34A",
  red: "#DC2626", blue: "#0284C7", border: "#E2E8F0",
};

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

const getTypeConfig = (THEME: ReturnType<typeof getTheme>): Record<string, { label: string; color: string; icon: string; bg: string }> => ({
  discussion:  { label: "DISCUSSION",   color: THEME.purpleLight, icon: "chatbubbles",  bg: THEME.purpleDim          },
  article:     { label: "ARTICLE",      color: THEME.blue,        icon: "newspaper",    bg: "rgba(56,189,248,0.1)"   },
  book:        { label: "NEW BOOK",     color: THEME.accent,      icon: "book",         bg: THEME.accentDim          },
  book_update: { label: "BOOK UPDATE",  color: THEME.accent,      icon: "book-outline", bg: THEME.accentDim          },
  research:    { label: "RESEARCH",     color: "#00D1FF",         icon: "flask",        bg: "rgba(0,209,255,0.08)"   },
  admin:       { label: "ANNOUNCEMENT", color: THEME.purple,      icon: "megaphone",    bg: THEME.purpleDim          },
  ad:          { label: "SPONSORED",    color: THEME.textMuted,   icon: "star-outline", bg: "rgba(15,23,42,0.03)" },
  weave:       { label: "WEAVE",        color: "#F59E0B",         icon: "feather",      bg: "rgba(245,158,11,0.1)"   },
  group_output: { label: "GROUP POST", color: THEME.purpleLight, icon: "people",       bg: THEME.purpleDim          },
});

const WEAVE_TYPE_COLOR: Record<string, string> = {
  Analysis:   "#38BDF8",
  Critique:   "#4F46E5",
  Research:   "#4F46E5",
  Memory:     "#F97316",
  Legacy:     "#22C55E",
  Discussion: "#4F46E5",
};

const WEAVE_TYPE_ICON: Record<string, string> = {
  Analysis:   "microscope",
  Critique:   "star-half-full",
  Research:   "book-search",
  Memory:     "heart-outline",
  Legacy:     "trophy-outline",
  Discussion: "forum-outline",
};

const FILTER_TABS = [
  { key: "all",        label: "All"         },
  { key: "discussion", label: "Discussions" },
  { key: "article",    label: "Articles"    },
  { key: "book",       label: "Books"       },
  { key: "research",   label: "Research"    },
  { key: "weave",      label: "Weaves"      },
  { key: "group_output", label: "Group posts" },
  { key: "learning_event", label: "Activities" },
];

const REACTIONS = ["❤️", "🔥", "🤯", "👏", "💡", "😂"];

const formatTime = (ts: any): string => {
  if (!ts) return "";
  const date = ts.toDate ? ts.toDate() : new Date(ts);
  const diff = (Date.now() - date.getTime()) / 1000;
  if (diff < 60)     return "just now";
  if (diff < 3600)   return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400)  return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return date.toLocaleDateString("en-NG", { month: "short", day: "numeric" });
};

const formatActivityDate = (value: any) => {
  const date = value?.toDate ? value.toDate() : new Date(value || 0);
  return Number.isNaN(date.getTime())
    ? "Time to be confirmed"
    : date.toLocaleString("en-NG", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};

const ActivityFeedCard = memo(({ item, uid, userData, onOpen }: any) => {
  const { isDark } = useTheme();
  const THEME = getTheme(isDark);
  const styles = useMemo(() => createActivityCardStyles(THEME), [isDark]);
  const [showComments, setShowComments] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [interested, setInterested] = useState(false);
  const [interestedCount, setInterestedCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const going = !!uid && (item.attendees || []).includes(uid);
  const liked = !!uid && (item.likedBy || []).includes(uid);

  useEffect(() => {
    if (!uid) { setInterested(false); return; }
    return onSnapshot(doc(db, "learningEvents", item.id, "interested", uid), (snap) => setInterested(snap.exists()));
  }, [item.id, uid]);

  useEffect(() => onSnapshot(
    collection(db, "learningEvents", item.id, "interested"),
    (snap) => setInterestedCount(snap.size),
    (error) => console.error("Could not load activity interest count:", error)
  ), [item.id]);

  const toggleLike = async () => {
    if (!uid) return;
    const nextLiked = !liked;
    setBusy(true);
    try {
      await updateDoc(doc(db, "learningEvents", item.id), {
        likedBy: nextLiked ? arrayUnion(uid) : arrayRemove(uid),
        likesCount: increment(nextLiked ? 1 : -1),
        updatedAt: serverTimestamp(),
      });
      if (nextLiked && item.hostId && item.hostId !== uid) {
        await addDoc(collection(db, "users", item.hostId, "notifications"), {
          type: "like", eventId: item.id,
          message: `${userData?.displayName || "A reader"} liked your activity: ${item.title}`,
          fromUserId: uid, fromUserName: userData?.displayName || "Reader",
          fromUserPhoto: userData?.photoURL || "", read: false, createdAt: serverTimestamp(),
        });
      }
    } catch (error) { console.error("Could not like activity:", error); }
    finally { setBusy(false); }
  };

  const toggleInterested = async () => {
    if (!uid) return;
    setBusy(true);
    try {
      const ref = doc(db, "learningEvents", item.id, "interested", uid);
      if (interested) await deleteDoc(ref);
      else {
        await setDoc(ref, { userId: uid, createdAt: serverTimestamp() });
        if (item.hostId && item.hostId !== uid) {
          await addDoc(collection(db, "users", item.hostId, "notifications"), {
            type: "event_rsvp", eventId: item.id,
            message: `${userData?.displayName || "A reader"} is interested in your activity: ${item.title}`,
            fromUserId: uid, fromUserName: userData?.displayName || "Reader",
            fromUserPhoto: userData?.photoURL || "", read: false, createdAt: serverTimestamp(),
          });
        }
      }
    } catch (error) { console.error("Could not update activity interest:", error); }
    finally { setBusy(false); }
  };

  const toggleGoing = async () => {
    if (!uid) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, "learningEvents", item.id), {
        attendees: going ? arrayRemove(uid) : arrayUnion(uid),
        updatedAt: serverTimestamp(),
      });
      if (!going && item.hostId && item.hostId !== uid) {
        await addDoc(collection(db, "users", item.hostId, "notifications"), {
          type: "event_rsvp", eventId: item.id,
          message: `${userData?.displayName || "A reader"} is going to your activity: ${item.title}`,
          fromUserId: uid, fromUserName: userData?.displayName || "Reader",
          fromUserPhoto: userData?.photoURL || "", read: false, createdAt: serverTimestamp(),
        });
      }
    } catch (error) { console.error("Could not RSVP to activity:", error); }
    finally { setBusy(false); }
  };

  return (
    <View style={styles.card}>
      <TouchableOpacity onPress={onOpen} activeOpacity={0.88}>
        <View style={styles.topRow}>
          <View style={styles.badge}><Ionicons name="calendar-outline" size={13} color={THEME.accent} /><Text style={styles.badgeText}>WRITHA ACTIVITY</Text></View>
          <Text style={styles.goingCount}>{interestedCount} interested · {(item.attendees || []).length} going</Text>
        </View>
        <Text style={styles.title} numberOfLines={2}>{item.title}</Text>
        <Text style={styles.description} numberOfLines={3}>{item.description}</Text>
        <View style={styles.meta}><Ionicons name="time-outline" size={15} color={THEME.accent} /><Text style={styles.metaText}>{formatActivityDate(item.startsAt)}</Text></View>
        <Text style={styles.host}>Hosted by {item.hostName || "Writha reader"}{item.bookOrTopic ? ` · ${item.bookOrTopic}` : ""}</Text>
      </TouchableOpacity>
      <View style={styles.actions}>
        <TouchableOpacity style={styles.action} onPress={() => void toggleLike()} disabled={busy} accessibilityLabel={liked ? "Unlike activity" : "Like activity"}>
          <Ionicons name={liked ? "heart" : "heart-outline"} size={18} color={liked ? THEME.red : THEME.textMuted} /><Text style={styles.actionText}>{item.likesCount || 0}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.action} onPress={() => setShowComments(true)} accessibilityLabel="Comment on activity">
          <Ionicons name="chatbubble-outline" size={17} color={THEME.textMuted} /><Text style={styles.actionText}>Comment</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.action} onPress={() => setShowShare(true)} accessibilityLabel="Share activity">
          <Ionicons name="share-social-outline" size={17} color={THEME.accent} /><Text style={styles.actionText}>Share</Text>
        </TouchableOpacity>
      </View>
      {item.hostId === uid ? (
        <TouchableOpacity style={styles.manageButton} onPress={onOpen} accessibilityRole="button">
          <Ionicons name="settings-outline" size={16} color={THEME.accent} />
          <Text style={styles.goingText}>Manage your activity</Text>
        </TouchableOpacity>
      ) : (
        <View style={styles.rsvpRow}>
          <TouchableOpacity style={[styles.interestButton, interested && styles.selectedButton]} onPress={() => void toggleInterested()} disabled={busy}>
            <Text style={[styles.interestText, interested && styles.selectedText]}>{interested ? "Interested ✓" : "Interested"}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.goingButton, going && styles.selectedGoing]} onPress={() => void toggleGoing()} disabled={busy}>
            <Text style={styles.goingText}>{going ? "Going ✓" : "I’m going"}</Text>
          </TouchableOpacity>
        </View>
      )}
      <CommentsModal visible={showComments} onClose={() => setShowComments(false)} postId={item.id} uid={uid || ""} userPhoto={userData?.photoURL || ""} postAuthorId={item.hostId} collection="learningEvents" />
      <PostShareModal visible={showShare} onClose={() => setShowShare(false)} post={{ ...item, type: "learning_event", userId: item.hostId }} />
    </View>
  );
});

const createActivityCardStyles = (THEME: ReturnType<typeof getTheme>) => StyleSheet.create({
  card: { backgroundColor: THEME.ui, borderRadius: 20, borderWidth: 1, borderColor: THEME.border, padding: 16, marginBottom: 14 },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  badge: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: THEME.accentDim, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 9 },
  badgeText: { color: THEME.accent, fontSize: 9, fontWeight: "900", letterSpacing: 0.5 },
  goingCount: { color: THEME.textMuted, fontSize: 11, fontWeight: "700" },
  title: { color: THEME.text, fontSize: 18, fontWeight: "900", marginTop: 12 },
  description: { color: THEME.textMuted, fontSize: 12, lineHeight: 18, marginTop: 6 },
  meta: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 12 },
  metaText: { color: THEME.text, fontSize: 11, fontWeight: "700" },
  host: { color: THEME.textMuted, fontSize: 10, marginTop: 8 },
  actions: { flexDirection: "row", alignItems: "center", gap: 18, borderTopWidth: 1, borderTopColor: THEME.border, marginTop: 14, paddingTop: 11 },
  action: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 34 },
  actionText: { color: THEME.textMuted, fontSize: 11, fontWeight: "700" },
  rsvpRow: { flexDirection: "row", gap: 9, marginTop: 8 },
  manageButton: { flexDirection: "row", gap: 7, minHeight: 40, borderRadius: 12, backgroundColor: THEME.purple, alignItems: "center", justifyContent: "center", marginTop: 8 },
  interestButton: { flex: 1, minHeight: 40, borderRadius: 12, borderWidth: 1, borderColor: THEME.border, alignItems: "center", justifyContent: "center" },
  selectedButton: { borderColor: THEME.purple, backgroundColor: THEME.purpleDim },
  interestText: { color: THEME.text, fontSize: 12, fontWeight: "800" },
  selectedText: { color: THEME.purpleLight },
  goingButton: { flex: 1, minHeight: 40, borderRadius: 12, backgroundColor: THEME.accent, alignItems: "center", justifyContent: "center" },
  selectedGoing: { backgroundColor: THEME.green },
  goingText: { color: "#000", fontSize: 12, fontWeight: "900" },
});

// ── STORY RING ────────────────────────────────────────────────────────────
const StoryRing = memo(({ user, onPress }: { user: any; onPress: () => void }) => {
  const { isDark } = useTheme();
  const THEME = getTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  return <TouchableOpacity style={styles.storyItem} onPress={onPress} activeOpacity={0.8}>
    <LinearGradient
      colors={isDark ? ["#FFD700", "#A78BFA", "#6D28D9"] : ["#2563EB", "#4F46E5", "#93C5FD"]}
      style={styles.storyRing}
      start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }}
    >
      <View style={styles.storyInner}>
        <Image
          source={{
            uri: user.photoURL ||
              `https://ui-avatars.com/api/?name=${encodeURIComponent(user.displayName || "W")}&background=F1F5F9&color=4F46E5&bold=true`,
          }}
          style={styles.storyAvatar}
        />
      </View>
    </LinearGradient>
    <Text style={styles.storyName} numberOfLines={1}>
      {user.displayName?.split(" ")[0] || "Scholar"}
    </Text>
  </TouchableOpacity>;
});

// ── AD CARD ───────────────────────────────────────────────────────────────
// FIX 7: Added onPress to CTA button
const AdCard = memo(({ item }: { item: any }) => {
  const { isDark } = useTheme();
  const THEME = getTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);

  const openDestination = async () => {
    const url = item.linkUrl;
    if (!/^https?:\/\/\S+$/i.test(url || "")) return;
    try {
      await Linking.openURL(url);
    } catch (error) {
      console.error("Could not open sponsored destination:", error);
    }
  };

  return (
    <View style={styles.adCard}>
      <View style={styles.adLabel}>
        <Ionicons name="megaphone-outline" size={10} color={THEME.textMuted} />
        <Text style={styles.adLabelTxt}>Sponsored</Text>
      </View>
      {(item.imageUrl || item.coverUrl || item.image) ? (
        <Image source={{ uri: item.imageUrl || item.coverUrl || item.image }} style={styles.adImage} resizeMode="cover" />
      ) : null}
      <View style={styles.adBody}>
        <Text style={styles.adTitle}>{item.title}</Text>
        {item.content ? <Text style={styles.adContent} numberOfLines={3}>{item.content}</Text> : null}
        <TouchableOpacity
          style={styles.adCTA}
          onPress={openDestination}
          accessibilityRole="button"
          accessibilityLabel={"Open sponsored link: " + (item.title || "Learn more")}
        >
          <Text style={styles.adCTATxt}>{item.ctaLabel || "Learn more"}</Text>
          <Ionicons name="arrow-forward" size={12} color="#000" />
        </TouchableOpacity>
      </View>
    </View>
  );
});

// ── REACTION STRIP ────────────────────────────────────────────────────────
// FIX 4: Added overlay to dismiss emoji picker when tapping outside
const ReactionStrip = memo(({ postId, uid, reactions }: {
  postId: string; uid: string; reactions: Record<string, string[]>;
}) => {
  const { isDark } = useTheme();
  const styles = useMemo(() => createStyles(getTheme(isDark)), [isDark]);
  const [visible,  setVisible]  = useState(false);
  const scaleAnim = useRef(new Animated.Value(0)).current;

  const showPicker = () => {
    setVisible(true);
    Animated.spring(scaleAnim, { toValue: 1, useNativeDriver: true, friction: 6 }).start();
  };

  const hidePicker = () => {
    Animated.timing(scaleAnim, { 
      toValue: 0, 
      duration: 150, 
      useNativeDriver: true 
    }).start(() => setVisible(false));
  };

  const react = async (emoji: string) => {
    hidePicker();
    try {
      const already = reactions[emoji]?.includes(uid);
      const update: Record<string, any> = {};
      update[`reactions.${emoji}`] = already ? arrayRemove(uid) : arrayUnion(uid);
      await updateDoc(doc(db, "feed", postId), update);
    } catch (e) { console.error(e); }
  };

  const topReactions = Object.entries(reactions || {})
    .filter(([, users]) => users.length > 0)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 3);

  return (
    <View style={styles.reactionWrap}>
      {topReactions.map(([emoji, users]) => (
        <TouchableOpacity
          key={emoji}
          style={[styles.reactionPill, users.includes(uid) && styles.reactionPillActive]}
          onPress={() => react(emoji)}
        >
          <Text style={styles.reactionEmoji}>{emoji}</Text>
          <Text style={styles.reactionCount}>{users.length}</Text>
        </TouchableOpacity>
      ))}
      <TouchableOpacity style={styles.reactionAddBtn} onPress={showPicker}>
        <Text style={styles.reactionAddTxt}>+</Text>
      </TouchableOpacity>
      
      {/* FIX 4: Dismissible overlay and picker */}
      {visible && (
        <>
          <TouchableWithoutFeedback onPress={hidePicker}>
            <View style={styles.reactionOverlay} />
          </TouchableWithoutFeedback>
          <Animated.View style={[styles.reactionPicker, { transform: [{ scale: scaleAnim }] }]}>
            {REACTIONS.map((emoji) => (
              <TouchableOpacity key={emoji} style={styles.reactionPickerBtn} onPress={() => react(emoji)}>
                <Text style={styles.reactionPickerEmoji}>{emoji}</Text>
              </TouchableOpacity>
            ))}
          </Animated.View>
        </>
      )}
    </View>
  );
});

// ── NOTIFICATIONS MODAL ───────────────────────────────────────────────────
const NotificationsModal = memo(({ visible, onClose, uid }: {
  visible: boolean; onClose: () => void; uid: string;
}) => {
  const { isDark } = useTheme();
  const THEME = getTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const [requestLoading, setRequestLoading] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !uid) return;
    const q = query(
      collection(db, "users", uid, "notifications"),
      orderBy("createdAt", "desc"),
      limit(30)
    );
    const unsub = onSnapshot(q, (snap) => {
      setNotifications(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setLoading(false);
    });
    return () => unsub();
  }, [visible, uid]);

  const handleFollowRequest = async (requesterId: string, accept: boolean) => {
    if (!uid || requestLoading) return;
    setRequestLoading(requesterId);
    try {
      if (accept) await acceptFollowRequest(uid, requesterId);
      else await declineFollowRequest(uid, requesterId);
    } catch (error) {
      console.error("Could not update follow request:", error);
      if (Platform.OS === "web") window.alert("Could not update the follow request. Please try again.");
      else Alert.alert("Request update failed", "Please try again.");
    } finally {
      setRequestLoading(null);
    }
  };

  useEffect(() => {
    if (!visible || !uid) return;
    const markRead = async () => {
      try {
        const snap = await getDocs(
          query(
            collection(db, "users", uid, "notifications"),
            where("read", "==", false)
          )
        );
        snap.docs.forEach((d) => {
          updateDoc(doc(db, "users", uid, "notifications", d.id), { read: true });
        });
        await updateDoc(doc(db, "users", uid), { hasUnread: false });
      } catch (e) { console.error(e); }
    };
    markRead();
  }, [visible, uid]);

  const NOTIF_ICONS: Record<string, { icon: string; color: string }> = {
    like:          { icon: "heart",            color: THEME.red         },
    comment:       { icon: "chatbubble",       color: THEME.blue        },
    follow:        { icon: "person-add",       color: THEME.purple      },
    follow_request: { icon: "person-add",      color: THEME.purple      },
    follow_request_accepted: { icon: "checkmark-circle", color: THEME.green },
    message:       { icon: "chatbubble-ellipses", color: THEME.blue },
    event_rsvp:    { icon: "calendar",            color: THEME.purple },
    event_published: { icon: "calendar-outline", color: THEME.accent },
    publication_update: { icon: "book-outline", color: THEME.accent },
    purchase:      { icon: "cart",             color: THEME.green       },
    review:        { icon: "shield-checkmark", color: THEME.accent      },
    mention:       { icon: "at-circle",        color: THEME.purpleLight },
    weave:         { icon: "feather",          color: "#F59E0B"         },
    repost:        { icon: "repeat",           color: THEME.accent      },
    share:         { icon: "share-social",     color: THEME.blue        },
    book_approved: { icon: "checkmark-circle", color: THEME.green       },
    book_rejected: { icon: "close-circle",     color: THEME.red         },
    content_moderated: { icon: "shield-checkmark", color: THEME.red },
    admin_warning: { icon: "warning", color: THEME.red },
    admin_message: { icon: "mail", color: THEME.blue },
    default:       { icon: "notifications",    color: THEME.textMuted   },
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet">
      <View style={styles.notifModal}>
        <View style={styles.notifHeader}>
          <Text style={styles.notifTitle}>Notifications</Text>
          <TouchableOpacity onPress={onClose} style={styles.notifCloseBtn}>
            <Ionicons name="close" size={22} color={THEME.text} />
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.notifLoader}>
            <ActivityIndicator color={THEME.accent} />
          </View>
        ) : notifications.length === 0 ? (
          <View style={styles.notifEmpty}>
            <Ionicons name="notifications-off-outline" size={48} color={THEME.textMuted} />
            <Text style={styles.notifEmptyTxt}>No notifications yet</Text>
            <Text style={styles.notifEmptySub}>
              Activity like likes, comments and follows will appear here
            </Text>
          </View>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false}>
            {notifications.map((notif) => {
              const cfg = NOTIF_ICONS[notif.type] || NOTIF_ICONS.default;
              const actorId = notif.fromUserId || notif.fromId;
              return (
                <View
                  key={notif.id}
                  style={[styles.notifItem, !notif.read && styles.notifItemUnread]}
                >
                  <View style={[styles.notifIconCircle, { backgroundColor: cfg.color + "20" }]}>
                    <Ionicons name={cfg.icon as any} size={16} color={cfg.color} />
                  </View>
                  <View style={styles.notifContent}>
                    <TouchableOpacity
                      disabled={!actorId}
                      onPress={() => {
                        if (!actorId) return;
                        if (notif.eventId) router.push({ pathname: "/(tabs)/explore", params: { section: "activities", eventId: notif.eventId } });
                        else if (notif.type === "message") router.push(`/chat/${actorId}` as any);
                        else router.push({ pathname: "/profile/[id]", params: { id: actorId } });
                      }}
                      accessibilityRole={actorId ? "button" : undefined}
                    >
                      <Text style={styles.notifItemTxt}>{notif.message || notif.body}</Text>
                    </TouchableOpacity>
                    {!!notif.preview && <Text style={styles.notifPreview} numberOfLines={1}>{notif.preview}</Text>}
                    <Text style={styles.notifItemTime}>{formatTime(notif.createdAt)}</Text>
                  </View>
                  {notif.type === "follow_request" && !!actorId && notif.requestStatus === "pending" && (
                    <View style={styles.followRequestActions}>
                      <TouchableOpacity
                        style={styles.acceptFollowRequestBtn}
                        onPress={() => void handleFollowRequest(actorId, true)}
                        disabled={requestLoading === actorId}
                        accessibilityRole="button"
                        accessibilityLabel="Approve follow request"
                      >
                        {requestLoading === actorId ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.acceptFollowRequestTxt}>Approve</Text>}
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.declineFollowRequestBtn}
                        onPress={() => void handleFollowRequest(actorId, false)}
                        disabled={requestLoading === actorId}
                        accessibilityRole="button"
                        accessibilityLabel="Delete follow request"
                      >
                        <Text style={styles.declineFollowRequestTxt}>Delete</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  {notif.type === "follow_request" && notif.requestStatus && notif.requestStatus !== "pending" && (
                    <Text style={styles.requestStatusTxt}>{notif.requestStatus === "accepted" ? "Approved" : notif.requestStatus === "declined" ? "Deleted" : "Cancelled"}</Text>
                  )}
                  {!notif.read && <View style={styles.unreadDot} />}
                </View>
              );
            })}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
});

// ── POST CARD ─────────────────────────────────────────────────────────────
const PostCard = memo(({ item, uid, userPhoto, userData, toggleLike, onProfilePress }: any) => {
  const { isDark } = useTheme();
  const THEME = getTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const router = useRouter();
  const liked = item.likedBy?.includes(uid);
  const isOwner = uid === item.userId || uid === item.authorId || uid === item.hostId;
  const TYPE_CONFIG = getTypeConfig(THEME);
  const typeConfig = item.type === "re-weave"
    ? { ...TYPE_CONFIG.discussion, label: "REPOST" }
    : TYPE_CONFIG[item.type] || TYPE_CONFIG.discussion;
  
  // FIX 1: State for showing comments section
  const [showCommentsModal, setShowCommentsModal] = useState(false);
  const [showRepostModal, setShowRepostModal] = useState(false);
  const [showPostShareModal, setShowPostShareModal] = useState(false);
  const showComments = showCommentsModal;
  const [bookmarked, setBookmarked] = useState(false);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(20)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }),
      Animated.timing(translateY, { toValue: 0, duration: 400, useNativeDriver: true }),
    ]).start();
  }, []);

  const handleBookmark = async () => {
    setBookmarked(!bookmarked);
    try {
      await updateDoc(doc(db, "users", uid, "bookmarks", item.id), {
        postId: item.id,
        savedAt: serverTimestamp(),
      });
    } catch (e) { console.error(e); }
  };

  // FIX 2 & 6: Proper navigation for all post types including discussion
  const navigateToPost = () => {
    const postType = item.type === "re-weave" ? item.sourceType : item.type;
    const postId = item.type === "re-weave" ? item.originalId || item.id : item.id;
    if (postType === "book" || postType === "book_update") {
      router.push(`/book/${item.bookId || item.originalId || item.id}` as any);
    } else if (postType === "article") {
      router.push(`/article/${postId}` as any);
    } else if (postType === "research") {
      router.push(`/research/${postId}` as any);
    } else if (postType === "weave") {
      router.push(`/weave/${postId}` as any);
    } else if (postType === "discussion") {
      router.push(`/discussion/${postId}` as any);
    } else if (postType === "group_output" && item.groupId) {
      router.push(`/group/${item.groupId}` as any);
    } else {
      router.push(`/post/${item.id}` as any);
    }
  };

  const handleSettings = () => {
    const contentType = item.type === "book_update" ? "book" : item.type === "group_output" ? "post" : item.type === "re-weave" ? item.sourceType || "weave" : item.type === "learning_event" ? "activity" : item.type;
    const baseOptions: any[] = [
      { text: "📤 Share", onPress: () => setShowPostShareModal(true) },
      { text: bookmarked ? "🔖 Saved" : "🔖 Bookmark", onPress: handleBookmark },
      { text: "🚫 Hide Post", onPress: () => showAlert("Hidden", "You won't see this post again.", [{ text: "OK" }]) },
      { text: "⚠️ Report", onPress: () => showAlert("Report this content", "Send this post to the Writha moderation team for review?", [
        { text: "Cancel", style: "cancel" },
        { text: "Report", onPress: async () => {
          try {
            await addDoc(collection(db, "reports"), {
              contentType,
              contentId: contentType === "post" ? item.id : item.originalId || item.bookId || item.id,
              feedId: item.id,
              authorId: item.userId || item.authorId || "",
              reporterId: uid,
              reporterName: auth.currentUser?.displayName || "Writha user",
              reason: "Reported from the feed for moderator review",
              contentPreview: String(item.content || item.title || "").slice(0, 240),
              status: "pending",
              createdAt: serverTimestamp(),
            });
            showAlert("Report sent", "A moderator will review this content.", [{ text: "OK" }]);
          } catch (error: any) {
            showAlert("Could not send report", error?.message || "Please try again.", [{ text: "OK" }]);
          }
        } },
      ]) },
    ];
    
    if (isOwner) {
      if (item.type === "weave") {
        baseOptions.unshift({
          text: "✏️ Edit Weave",
          onPress: () => router.push(`/weave/edit?id=${item.originalId || item.id}` as any),
        });
      }
      if (["article", "research", "discussion"].includes(item.type)) {
        baseOptions.unshift({
          text: `✏️ Edit ${item.type[0].toUpperCase()}${item.type.slice(1)}`,
          onPress: () => router.push({ pathname: "/edit-content/[id]", params: { id: item.originalId || item.id, type: item.type } } as any),
        });
      } else if (item.type === "book" || item.type === "book_update") {
        baseOptions.unshift({ text: "✏️ Edit Book", onPress: () => router.push(`/write/${item.bookId || item.originalId || item.id}` as any) });
      } else if (item.type === "learning_event") {
        baseOptions.unshift({ text: "📅 Manage Activity", onPress: () => router.push({ pathname: "/(tabs)/explore", params: { section: "activities", eventId: item.id } } as any) });
      }
      baseOptions.unshift({
        text: "🗑️ Delete Post",
        style: "destructive",
        onPress: () =>
          showAlert("Delete Post", "This cannot be undone.", [
            { text: "Cancel", style: "cancel" },
            {
              text: "Delete",
              style: "destructive",
              onPress: async () => {
                try {
                  const sourceId = item.originalId || item.bookId || item.id;
                  const type = item.type === "re-weave" ? item.sourceType : item.type;
                  if (type === "learning_event") {
                    const eventSnap = await getDoc(doc(db, "learningEvents", sourceId));
                    const eventData = eventSnap.data();
                    await updateDoc(doc(db, "learningEvents", sourceId), { status: "cancelled", updatedAt: serverTimestamp() });
                    if (eventData?.attendees?.length) {
                      const recipients = eventData.attendees.filter((attendeeId: string) => attendeeId !== uid);
                      const recipientProfiles = await Promise.all(recipients.map((attendeeId: string) => getDoc(doc(db, "users", attendeeId))));
                      const batch = writeBatch(db);
                      recipients.forEach((attendeeId: string, index: number) => {
                        const preferences = recipientProfiles[index]?.data();
                        if (preferences?.notifications === false || preferences?.eventNotifications === false) return;
                        const notification = doc(collection(db, "users", attendeeId, "notifications"));
                        batch.set(notification, { type: "event_rsvp", eventId: sourceId, fromUserId: uid, message: `The activity “${item.title || "an activity"}” was cancelled by its host.`, read: false, createdAt: serverTimestamp() });
                      });
                      await batch.commit();
                    }
                  } else {
                    const collections: Record<string, string> = { weave: "weaves", discussion: "discussions", article: "articles", research: "research", book: "books", book_update: "books" };
                    const sourceCollection = collections[type];
                    if (sourceCollection) await deleteDoc(doc(db, sourceCollection, sourceId));
                  }
                  await deleteDoc(doc(db, "feed", item.id));
                } catch (e) { console.error(e); }
              },
            },
          ]),
      });
    }
    baseOptions.push({ text: "Cancel", style: "cancel" });
    showAlert("Post Options", "", baseOptions);
  };

  if (item.type === "ad") return <AdCard item={item} />;

  const authorName = item.userName || item.authorName || item.displayName || item.fullName || "Reader";
  const authorHandle = item.userHandle || item.authorUsername || item.username || authorName.toLowerCase().replace(/\s/g, "");
  const authorPhoto = item.userPhoto || item.authorPhoto || item.photoURL ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(authorName)}&background=F1F5F9&color=4F46E5&bold=true`;

  if (item.type === "admin") {
    return (
      <Animated.View style={{ opacity: fadeAnim, transform: [{ translateY }] }}>
        <LinearGradient
          colors={["#2D1B69", "#170D2E"]}
          style={styles.adminCard}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        >
          <View style={styles.adminCardHeader}>
            <View style={styles.adminBadge}>
              <MaterialCommunityIcons name="shield-star" size={14} color={THEME.accent} />
              <Text style={styles.adminBadgeTxt}>WRITHA OFFICIAL</Text>
            </View>
            <Text style={styles.postTime}>{formatTime(item.createdAt)}</Text>
          </View>
          <Text style={styles.adminTitle}>{item.title}</Text>
          {item.content && <Text style={styles.adminContent}>{item.content}</Text>}
          {(item.coverUrl || item.image) && (
            <Image source={{ uri: item.coverUrl || item.image }} style={styles.postImage} />
          )}
        </LinearGradient>
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[styles.card, { opacity: fadeAnim, transform: [{ translateY }] }]}>

      {item.isPinned && (
        <View style={styles.pinnedStrip}>
          <Ionicons name="pin" size={11} color={THEME.accent} />
          <Text style={styles.pinnedTxt}>PINNED</Text>
        </View>
      )}

      <View style={[styles.typeBadge, { backgroundColor: typeConfig.bg }]}>
        <Ionicons name={typeConfig.icon as any} size={11} color={typeConfig.color} />
        <Text style={[styles.typeBadgeTxt, { color: typeConfig.color }]}>{typeConfig.label}</Text>
      </View>

      {/* FIX 3: Only avatar is tappable for profile, name is not */}
      <View style={styles.authorRow}>
        <View style={styles.authorLeft}>
          <TouchableOpacity
            onPress={() => onProfilePress(item.userId || item.authorId)}
            activeOpacity={0.8}
          >
            <LinearGradient
              colors={[THEME.accent, THEME.purpleLight, THEME.purple]}
              style={styles.avatarRing}
              start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }}
            >
              <View style={styles.avatarInner}>
                <Image source={{ uri: authorPhoto }} style={styles.avatar} />
              </View>
            </LinearGradient>
          </TouchableOpacity>

          <View style={styles.authorInfo}>
            <View style={styles.authorNameRow}>
              <Text style={styles.authorName}>{authorName}</Text>
              {item.isAuthor && (
                <MaterialCommunityIcons name="check-decagram" size={14} color={THEME.accent} style={{ marginLeft: 4 }} />
              )}
              {item.isAdmin && (
                <MaterialCommunityIcons name="shield-star" size={14} color={THEME.purple} style={{ marginLeft: 4 }} />
              )}
            </View>
            <View style={styles.authorMeta}>
              <Text style={styles.authorHandle}>@{authorHandle}</Text>
              {(item.isAuthor || item.publishedWorksCount || item.authorTier) && <AuthorBadge profile={item} authorId={item.userId || item.authorId} compact />}
              <Text style={styles.authorDot}>·</Text>
              <Text style={styles.postTime}>{formatTime(item.createdAt)}</Text>
            </View>
          </View>
        </View>

        <TouchableOpacity
          style={styles.moreBtn}
          onPress={handleSettings}
          hitSlop={{ top: 20, bottom: 20, left: 20, right: 20 }}
        >
          <Ionicons name="ellipsis-horizontal" size={20} color={THEME.textMuted} />
        </TouchableOpacity>
      </View>

      {/* Post content - tappable to open detail */}
      <TouchableOpacity onPress={navigateToPost} activeOpacity={0.9}>

        {(item.type === "book" || item.type === "book_update") && (
          <View style={styles.bookPreviewRow}>
            <Image
              source={{ uri: item.coverUrl || item.cover || "https://picsum.photos/80/120" }}
              style={styles.bookPreviewCover}
            />
            <View style={styles.bookPreviewInfo}>
              <Text style={styles.postTitle} numberOfLines={2}>{item.title}</Text>
              {item.genre && (
                <View style={styles.genrePill}>
                  <Text style={styles.genrePillTxt}>{item.genre}</Text>
                </View>
              )}
              {item.content && (
                <Text style={styles.postText} numberOfLines={3}>{item.content}</Text>
              )}
              {item.price > 0 ? (
                <View style={styles.pricePill}>
                  <Text style={styles.pricePillTxt}>₦{item.price?.toLocaleString()}</Text>
                </View>
              ) : (
                <View style={[styles.pricePill, { backgroundColor: THEME.green + "20" }]}>
                  <Text style={[styles.pricePillTxt, { color: THEME.green }]}>FREE</Text>
                </View>
              )}
            </View>
          </View>
        )}

        {item.type === "research" && (
          <View style={styles.researchCard}>
            <View style={styles.researchHeader}>
              <Ionicons name="flask" size={14} color="#00D1FF" />
              <Text style={styles.researchField}>{item.fieldOfStudy || item.category || "Research"}</Text>
            </View>
            <Text style={styles.postTitle} numberOfLines={2}>{item.title}</Text>
            {item.content && (
              <Text style={styles.postText} numberOfLines={3}>{item.content}</Text>
            )}
            <View style={styles.researchFooter}>
              {item.institution && (
                <View style={styles.researchTag}>
                  <Ionicons name="business-outline" size={10} color={THEME.textMuted} />
                  <Text style={styles.researchTagTxt}>{item.institution}</Text>
                </View>
              )}
              {item.isPaid && (
                <View style={[styles.researchTag, { backgroundColor: THEME.accentDim }]}>
                  <Text style={[styles.researchTagTxt, { color: THEME.accent }]}>₦{item.price?.toLocaleString()}</Text>
                </View>
              )}
            </View>
          </View>
        )}

        {item.type === "group_output" && (
          <View style={{ backgroundColor: THEME.purpleDim, borderRadius: 12, padding: 12, marginBottom: 12 }}>
            <Text style={{ color: THEME.purpleLight, fontWeight: "800", fontSize: 13 }}>
              {item.groupName || "Group"} · collective post
            </Text>
            {!!item.groupTopic && <Text style={{ color: THEME.textMuted, fontSize: 12, marginTop: 3 }}>{item.groupTopic}</Text>}
            {!!item.contributors?.length && (
              <Text style={{ color: THEME.textMuted, fontSize: 12, lineHeight: 18, marginTop: 6 }}>
                With {item.contributors.map((person: any) => person.name || person.username || "Member").join(" · ")}
              </Text>
            )}
          </View>
        )}

        {(item.type === "discussion" || item.type === "re-weave" || item.type === "article" || item.type === "group_output" || !item.type) && (
          <View>
            {item.title && <Text style={styles.postTitle}>{item.title}</Text>}
            {item.content && (
              <Text style={styles.postText} numberOfLines={item.type === "article" ? 3 : 6}>
                {item.content}
              </Text>
            )}
            {(item.coverUrl || item.imageUrl || item.image) && (
              <Image
                source={{ uri: item.coverUrl || item.imageUrl || item.image }}
                style={styles.postImage}
                resizeMode="cover"
              />
            )}
            {item.type === "article" && item.readTime && (
              <View style={styles.readTimePill}>
                <Ionicons name="time-outline" size={11} color={THEME.blue} />
                <Text style={styles.readTimeTxt}>{item.readTime} min read</Text>
              </View>
            )}
          </View>
        )}

        {item.type === "weave" && (
          <View style={[styles.weaveCard, {
            borderColor: (WEAVE_TYPE_COLOR[item.weaveType] || "#F59E0B") + "30",
          }]}>
            <View style={styles.weaveHeader}>
              <MaterialCommunityIcons
                name={(WEAVE_TYPE_ICON[item.weaveType] || "feather") as any}
                size={14}
                color={WEAVE_TYPE_COLOR[item.weaveType] || "#F59E0B"}
              />
              <Text style={[styles.weaveTypeTxt, {
                color: WEAVE_TYPE_COLOR[item.weaveType] || "#F59E0B",
              }]}>
                {(item.weaveType || "WEAVE").toUpperCase()}
              </Text>
            </View>
            {item.bookTitle && (
              <View style={styles.weaveBookRefRow}>
                <Ionicons name="book-outline" size={11} color={THEME.textMuted} />
                <Text style={styles.weaveBookRef} numberOfLines={1}>
                  {item.bookTitle}
                  {item.bookAuthor ? ` · ${item.bookAuthor}` : ""}
                </Text>
              </View>
            )}
            {item.title
              ? <Text style={styles.postTitle} numberOfLines={2}>{item.title}</Text>
              : <Text style={styles.postText} numberOfLines={3}>{item.content}</Text>
            }
            {item.weaveType === "Critique" && item.rating && (
              <View style={styles.weaveRatingRow}>
                <Text style={[styles.weaveRating, { color: WEAVE_TYPE_COLOR["Critique"] }]}>
                  {item.rating}/10
                </Text>
                <Text style={styles.weaveRatingLabel}>
                  {Number(item.rating) >= 9 ? "Masterpiece" :
                   Number(item.rating) >= 7 ? "Highly Recommended" :
                   Number(item.rating) >= 5 ? "Worth Reading" :
                                              "Has Merit"}
                </Text>
              </View>
            )}
            {item.isExternalBook && (
              <View style={styles.externalBadge}>
                <Ionicons name="globe-outline" size={10} color={THEME.textMuted} />
                <Text style={styles.externalBadgeTxt}>External Reference</Text>
              </View>
            )}
          </View>
        )}
      </TouchableOpacity>

      {item.mood && (
        <View style={styles.moodTag}>
          <Text style={styles.moodTagTxt}>{item.mood}</Text>
        </View>
      )}

      <ReactionStrip postId={item.id} uid={uid} reactions={item.reactions || {}} />

      {/* FIX 1 & 2: Action bar with working View button and Comment toggle */}
      <View style={styles.actionBar}>
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={() => toggleLike(item)}
          activeOpacity={0.7}
        >
          <Ionicons
            name={liked ? "heart" : "heart-outline"}
            size={20}
            color={liked ? THEME.red : THEME.textMuted}
          />
          <Text style={[styles.actionTxt, liked && { color: THEME.red }]}>
            {item.likesCount || 0}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.actionBtn}
          onPress={() => setShowCommentsModal(true)}
          activeOpacity={0.7}
        >
          <Ionicons
            name={showComments ? "chatbubble" : "chatbubble-outline"}
            size={18}
            color={showComments ? THEME.blue : THEME.textMuted}
          />
          <Text style={[styles.actionTxt, showComments && { color: THEME.blue }]}>
            {item.commentsCount || 0}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.actionBtn} onPress={() => setShowRepostModal(true)} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="Repost">
          <Ionicons name="repeat-outline" size={19} color={THEME.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity style={styles.actionBtn} onPress={() => setShowPostShareModal(true)}>
          <Ionicons name="share-social-outline" size={18} color={THEME.accent} />
        </TouchableOpacity>

        <TouchableOpacity style={styles.actionBtn} onPress={handleBookmark}>
          <Ionicons
            name={bookmarked ? "bookmark" : "bookmark-outline"}
            size={18}
            color={bookmarked ? THEME.accent : THEME.textMuted}
          />
        </TouchableOpacity>
      </View>

      {/* FIX 1: Show comments section when toggled */}
      <CommentsModal
        visible={showCommentsModal}
        onClose={() => setShowCommentsModal(false)}
        postId={item.type === "weave" ? item.originalId || item.id : item.id}
        uid={uid}
        userPhoto={userPhoto}
        postAuthorId={item.userId || item.authorId}
        collection={item.type === "weave" ? "weaves" : "feed"}
      />
      <ShareModal visible={showRepostModal} onClose={() => setShowRepostModal(false)} postData={item} />
      <PostShareModal visible={showPostShareModal} onClose={() => setShowPostShareModal(false)} post={item} />
    </Animated.View>
  );
});

// ── MAIN SCREEN ───────────────────────────────────────────────────────────
export default function GlobalFeedTab({ embedded = false }: { embedded?: boolean } = {}) {
  const { isDark } = useTheme();
  const THEME = getTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const router = useRouter();
  const uid = auth.currentUser?.uid;

  const [posts, setPosts] = useState<any[]>([]);
  const [activities, setActivities] = useState<any[]>([]);
  const [userData, setUserData] = useState<any>(null);
  const [activeUsers, setActiveUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastDoc, setLastDoc] = useState<any>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [filterTab, setFilterTab] = useState("all");
  const [showNotifs, setShowNotifs] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const scrollY = useRef(new Animated.Value(0)).current;
  const feedUnsubRef = useRef<(() => void) | null>(null);

  // User data listener
  useEffect(() => {
    if (!uid) return;
    const unsub = onSnapshot(doc(db, "users", uid), (snap) => {
      if (snap.exists()) setUserData(snap.data());
    });
    return () => unsub();
  }, [uid]);

  // FIX 5: Real-time unread notifications count
  useEffect(() => {
    if (!uid) return;
    const q = query(
      collection(db, "users", uid, "notifications"),
      where("read", "==", false)
    );
    const unsub = onSnapshot(q, (snap) => setUnreadCount(snap.size));
    return () => unsub();
  }, [uid]);

  // Active users listener
  useEffect(() => {
    const q = query(
      collection(db, "publicProfiles"),
      where("isOnline", "==", true),
      limit(10)
    );
    const unsub = onSnapshot(q, (snap) => {
      setActiveUsers(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => unsub();
  }, []);

  // Upcoming learning activities are part of Pulse as well as Discover.
  useEffect(() => {
    const q = query(
      collection(db, "learningEvents"),
      where("startsAt", ">=", Timestamp.fromMillis(Date.now() - 2 * 60 * 60 * 1000)),
      orderBy("startsAt", "asc"),
      limit(100)
    );
    return onSnapshot(q, (snap) => {
      setActivities(snap.docs
        .map((entry) => ({ id: entry.id, ...entry.data(), type: "learning_event" }))
        .filter((event: any) => event.status !== "cancelled"));
    }, (error) => console.error("Could not load activities in Pulse:", error));
  }, []);

  // Fetch feed
  const fetchFeed = useCallback(() => {
    if (feedUnsubRef.current) feedUnsubRef.current();
    setLoading(true);
    const q = query(
      collection(db, "feed"),
      orderBy("createdAt", "desc"),
      limit(PAGE_SIZE)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        getDocs(query(
          collection(db, "ads"),
          where("isActive", "==", true),
          where("adType", "==", "feed"),
          limit(1)
        ))
          .then((adSnap) => {
            const activeAds = adSnap.docs.map((adDoc) => ({ id: adDoc.id, ...adDoc.data() }));
            setPosts(injectAds(items, activeAds, "page_1"));
          })
          .catch((error) => {
            console.error("Could not load sponsored ads:", error);
            setPosts(items);
          })
          .finally(() => {
            setLastDoc(snap.docs.at(-1) || null);
            setHasMore(snap.docs.length === PAGE_SIZE);
            setLoading(false);
            setRefreshing(false);
          });
      },
      (err) => {
        console.log("Feed error:", err.message);
        setLoading(false);
        setRefreshing(false);
      }
    );
    feedUnsubRef.current = unsub;
    return unsub;
  }, []);

  useEffect(() => {
    const unsub = fetchFeed();
    return () => unsub();
  }, [fetchFeed]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setLastDoc(null);
    setHasMore(true);
    fetchFeed();
  }, [fetchFeed]);

  const injectAds = (items: any[], ads: any[], pageKey: string): any[] => {
    if (!ads.length || items.length < 3) return items;

    const ad = ads[0];
    const sponsoredCard = {
      id: "sponsored_" + ad.id + "_" + pageKey,
      type: "ad",
      title: ad.title,
      content: ad.body || "",
      imageUrl: ad.imageUrl || "",
      linkUrl: ad.linkUrl,
      ctaLabel: "Learn more",
    };

    return [...items.slice(0, 3), sponsoredCard, ...items.slice(3)];
  };

  const loadMore = async () => {
    if (!lastDoc || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const q = query(
        collection(db, "feed"),
        orderBy("createdAt", "desc"),
        startAfter(lastDoc),
        limit(PAGE_SIZE)
      );
      const snap = await getDocs(q);
      const newItems = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      let activeAds: any[] = [];
      try {
        const adSnap = await getDocs(query(
          collection(db, "ads"),
          where("isActive", "==", true),
          where("adType", "==", "feed"),
          limit(1)
        ));
        activeAds = adSnap.docs.map((adDoc) => ({ id: adDoc.id, ...adDoc.data() }));
      } catch (adError) {
        console.error("Could not load sponsored ads:", adError);
      }

      setPosts((prev) => {
        const organicCount = prev.filter((item) => item.type !== "ad").length;
        const pageKey = "page_" + (Math.floor(organicCount / PAGE_SIZE) + 1);
        return [...prev, ...injectAds(newItems, activeAds, pageKey)];
      });
      setLastDoc(snap.docs.at(-1) || null);
      setHasMore(snap.docs.length === PAGE_SIZE);
    } catch (e) { console.error(e); } 
    finally { setLoadingMore(false); }
  };

  // FIX 5: Enhanced toggleLike with proper notification creation
  const toggleLike = useCallback(async (post: any) => {
    if (!uid) return;
    const liked = post.likedBy?.includes(uid);
    try {
      await updateDoc(doc(db, "feed", post.id), {
        likedBy: liked ? arrayRemove(uid) : arrayUnion(uid),
        likesCount: increment(liked ? -1 : 1),
      });
      
      // Create notification on like (not unlike), and don't notify yourself
      if (!liked && post.userId && post.userId !== uid) {
        await addDoc(collection(db, "users", post.userId, "notifications"), {
          type: "like",
          message: `${userData?.displayName || "Someone"} liked your post`,
          postId: post.id,
          fromUserId: uid,
          fromUserName: userData?.displayName || "Scholar",
          fromUserPhoto: userData?.photoURL || "",
          read: false,
          createdAt: serverTimestamp(),
        });
      }
    } catch (e) { console.error(e); }
  }, [uid, userData]);

  const feedItems = useMemo(() => {
    const activityItems = activities.map((event) => ({ ...event, userId: event.hostId, createdAt: event.createdAt || event.startsAt }));
    return [...posts, ...activityItems].sort((a, b) => {
      if (a.type === "ad") return 1;
      if (b.type === "ad") return -1;
      const toMillis = (value: any) => value?.toMillis ? value.toMillis() : value?.toDate ? value.toDate().getTime() : new Date(value || 0).getTime();
      return toMillis(b.createdAt) - toMillis(a.createdAt);
    });
  }, [posts, activities]);

  const filteredPosts = filterTab === "all"
    ? feedItems
    : feedItems.filter((p) =>
        p.type === filterTab ||
        (filterTab === "book" && p.type === "book_update")
      );

  const headerOpacity = scrollY.interpolate({
    inputRange: [0, 60], outputRange: [1, 0.95], extrapolate: "clamp",
  });

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={THEME.accent} size="large" />
        <Text style={{ color: THEME.textMuted, marginTop: 12 }}>Loading Pulse...</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={embedded ? [] : ["top"]}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      {/* Header */}
      <Animated.View style={[styles.header, { opacity: headerOpacity }]}>
        <View>
          <Text style={styles.brandSub}>WRITHA</Text>
          <Text style={styles.brandMain}>Pulse</Text>
        </View>
        <View style={styles.headerRight}>
          <TouchableOpacity
            style={styles.headerIconBtn}
            onPress={() => router.push("/createDiscussion" as any)}
            accessibilityRole="button"
            accessibilityLabel="Create a post"
          >
            <Ionicons name="add" size={24} color={THEME.accent} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.headerIconBtn}
            onPress={() => setShowNotifs(true)}
          >
            <Ionicons name="notifications-outline" size={22} color={THEME.text} />
            {unreadCount > 0 && (
              <View style={styles.notifBadge}>
                <Text style={styles.notifBadgeTxt}>
                  {unreadCount > 9 ? "9+" : unreadCount}
                </Text>
              </View>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.headerAvatarBtn}
            onPress={() => router.push(`/profile/${uid}` as any)}
          >
            <LinearGradient
              colors={[THEME.accent, THEME.purple]}
              style={styles.headerAvatarRing}
            >
              <Image
                source={{
                  uri: userData?.photoURL || userData?.profilePic ||
                    `https://ui-avatars.com/api/?name=${encodeURIComponent(userData?.displayName || "W")}&background=F1F5F9&color=4F46E5&bold=true`,
                }}
                style={styles.headerAvatarImg}
              />
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </Animated.View>

      <Animated.FlatList
        data={filteredPosts}
        keyExtractor={(item) => item.id}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true }
        )}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <View>
            {/* Story rings */}
            {activeUsers.length > 0 && (
              <View style={styles.storySection}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.storyRow}>
                    <TouchableOpacity style={styles.storyItem} activeOpacity={0.8}>
                      <View style={styles.myStoryRing}>
                        <Image
                          source={{
                            uri: userData?.photoURL ||
                              `https://ui-avatars.com/api/?name=${encodeURIComponent(userData?.displayName || "W")}&background=F1F5F9&color=4F46E5`,
                          }}
                          style={styles.storyAvatar}
                        />
                        <View style={styles.myStoryAdd}>
                          <Ionicons name="add" size={10} color="#000" />
                        </View>
                      </View>
                      <Text style={styles.storyName}>You</Text>
                    </TouchableOpacity>
                    {activeUsers.slice(0, 8).map((u) => (
                      <StoryRing
                        key={u.id}
                        user={u}
                        onPress={() => router.push(`/profile/${u.id}` as any)}
                      />
                    ))}
                  </View>
                </ScrollView>
              </View>
            )}

            {/* Filter tabs */}
            <TouchableOpacity style={styles.growCard} onPress={() => router.push("/advertise" as any)} activeOpacity={0.88}>
              <View style={styles.growIcon}><Ionicons name="trending-up" size={20} color={THEME.accent} /></View>
              <View style={{ flex: 1 }}>
                <Text style={styles.growTitle}>Grow your readership</Text>
                <Text style={styles.growSub}>Promote your book or post to more readers.</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={THEME.accent} />
            </TouchableOpacity>

            {/* Filter tabs */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.filterScroll}
              contentContainerStyle={styles.filterContent}
            >
              {FILTER_TABS.map((tab) => (
                <TouchableOpacity
                  key={tab.key}
                  style={[styles.filterTab, filterTab === tab.key && styles.filterTabActive]}
                  onPress={() => setFilterTab(tab.key)}
                >
                  <Text style={[
                    styles.filterTabTxt,
                    filterTab === tab.key && styles.filterTabTxtActive,
                  ]}>
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        }
        renderItem={({ item }) => item.type === "learning_event" ? (
          <ActivityFeedCard
            item={item}
            uid={uid}
            userData={userData}
            onOpen={() => router.push({ pathname: "/(tabs)/explore", params: { section: "activities", eventId: item.id } } as any)}
          />
        ) : (
          <PostCard
            item={item}
            uid={uid}
            userPhoto={userData?.photoURL || userData?.profilePic}
            userData={userData}
            toggleLike={toggleLike}
            onProfilePress={(userId: string) => router.push(`/profile/${userId}` as any)}
          />
        )}
        ListFooterComponent={
          loadingMore ? (
            <View style={styles.loadMoreIndicator}>
              <ActivityIndicator color={THEME.accent} size="small" />
            </View>
          ) : !hasMore && posts.length > 0 ? (
            <View style={styles.endOfFeed}>
              <Text style={styles.endOfFeedText}>Nothing else to see here.</Text>
              <TouchableOpacity onPress={onRefresh} style={styles.endRefreshBtn} accessibilityRole="button">
                <Ionicons name="refresh" size={14} color="#000" />
                <Text style={styles.endRefreshText}>Refresh feed</Text>
              </TouchableOpacity>
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <MaterialCommunityIcons name="broadcast-off" size={52} color={THEME.ui3} />
            <Text style={styles.emptyTitle}>The Pulse is quiet</Text>
            <Text style={styles.emptySub}>
              Be the first to post a discussion, article or book
            </Text>
          </View>
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={THEME.accent}
          />
        }
      />

      <NotificationsModal
        visible={showNotifs}
        onClose={() => setShowNotifs(false)}
        uid={uid || ""}
      />
    </SafeAreaView>
  );
}

const createStyles = (THEME: ReturnType<typeof getTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: THEME.bg },
  
  // Header
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  brandSub: { color: THEME.purple, fontSize: 10, fontWeight: "900", letterSpacing: 4 },
  brandMain: { color: THEME.text, fontSize: 40, fontWeight: "900", letterSpacing: -2, marginTop: -4 },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 10 },
  headerIconBtn: { width: 42, height: 42, borderRadius: 14, backgroundColor: THEME.ui, justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: THEME.border, position: "relative" },
  notifBadge: { position: "absolute", top: 6, right: 6, minWidth: 16, height: 16, borderRadius: 8, backgroundColor: THEME.red, justifyContent: "center", alignItems: "center", paddingHorizontal: 2 },
  notifBadgeTxt: { color: "#fff", fontSize: 8, fontWeight: "900" },
  headerAvatarBtn: {},
  headerAvatarRing: { padding: 2, borderRadius: 16 },
  headerAvatarImg: { width: 36, height: 36, borderRadius: 13, borderWidth: 2, borderColor: THEME.bg },
  
  // Stories
  storySection: { marginBottom: 8 },
  storyRow: { flexDirection: "row", paddingHorizontal: 16, gap: 14, paddingVertical: 4 },
  storyItem: { alignItems: "center", width: 60 },
  storyRing: { width: 58, height: 58, borderRadius: 18, justifyContent: "center", alignItems: "center" },
  storyInner: { width: 52, height: 52, borderRadius: 16, backgroundColor: THEME.bg, justifyContent: "center", alignItems: "center" },
  storyAvatar: { width: 48, height: 48, borderRadius: 15 },
  storyName: { color: THEME.textMuted, fontSize: 10, marginTop: 5, fontWeight: "700", textAlign: "center" },
  myStoryRing: { width: 58, height: 58, borderRadius: 18, backgroundColor: THEME.ui2, justifyContent: "center", alignItems: "center", borderWidth: 2, borderColor: THEME.border, position: "relative" },
  myStoryAdd: { position: "absolute", bottom: -2, right: -2, width: 18, height: 18, borderRadius: 6, backgroundColor: THEME.accent, justifyContent: "center", alignItems: "center", borderWidth: 2, borderColor: THEME.bg },
  
  // Filter tabs
  filterScroll: { marginBottom: 8 },
  growCard: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 18, marginBottom: 14, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border },
  growIcon: { width: 40, height: 40, borderRadius: 13, justifyContent: "center", alignItems: "center", backgroundColor: THEME.accentDim },
  growTitle: { color: THEME.text, fontSize: 14, fontWeight: "900" },
  growSub: { color: THEME.textMuted, fontSize: 11, marginTop: 3 },
  filterContent: { paddingHorizontal: 16, gap: 8 },
  filterTab: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 12, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border },
  filterTabActive: { backgroundColor: THEME.accent, borderColor: THEME.accent },
  filterTabTxt: { color: THEME.textMuted, fontWeight: "700", fontSize: 12 },
  filterTabTxtActive: { color: "#000" },
  
  // Feed
  listContent: { paddingHorizontal: 14, paddingBottom: 120 },
  
  // Post card
  card: { backgroundColor: THEME.ui, borderRadius: 24, padding: 18, marginBottom: 16, borderWidth: 1, borderColor: THEME.border },
  pinnedStrip: { flexDirection: "row", alignItems: "center", gap: 5, marginBottom: 8 },
  pinnedTxt: { color: THEME.accent, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  typeBadge: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8, alignSelf: "flex-start", marginBottom: 12 },
  typeBadgeTxt: { fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  
  // FIX 3: Author row - avatar only is tappable
  authorRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 },
  authorLeft: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  avatarRing: { width: 46, height: 46, borderRadius: 15, justifyContent: "center", alignItems: "center" },
  avatarInner: { width: 40, height: 40, borderRadius: 13, backgroundColor: THEME.bg, justifyContent: "center", alignItems: "center" },
  avatar: { width: 36, height: 36, borderRadius: 11 },
  authorInfo: { flex: 1 },
  authorNameRow: { flexDirection: "row", alignItems: "center" },
  authorName: { color: THEME.text, fontWeight: "800", fontSize: 14 },
  authorMeta: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 2 },
  authorHandle: { color: THEME.accent, fontSize: 11, fontWeight: "700" },
  authorDot: { color: THEME.textMuted, fontSize: 11 },
  postTime: { color: THEME.textMuted, fontSize: 11 },
  moreBtn: { padding: 4 },
  
  // Content
  postTitle: { color: THEME.text, fontSize: 18, fontWeight: "900", marginBottom: 8, lineHeight: 24 },
  postText: { color: "#4B5563", fontSize: 14, lineHeight: 22, marginBottom: 12 },
  postImage: { width: "100%", height: 210, borderRadius: 18, marginBottom: 12 },
  
  // Book preview
  bookPreviewRow: { flexDirection: "row", gap: 14, marginBottom: 8 },
  bookPreviewCover: { width: 80, height: 115, borderRadius: 12, borderWidth: 2, borderColor: THEME.accent + "40" },
  bookPreviewInfo: { flex: 1 },
  genrePill: { backgroundColor: THEME.ui3, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, alignSelf: "flex-start", marginBottom: 6 },
  genrePillTxt: { color: THEME.purpleLight, fontSize: 9, fontWeight: "900" },
  pricePill: { backgroundColor: THEME.accentDim, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, alignSelf: "flex-start", marginTop: 6 },
  pricePillTxt: { color: THEME.accent, fontSize: 11, fontWeight: "900" },
  
  // Research
  researchCard: { backgroundColor: "rgba(0,209,255,0.05)", borderRadius: 16, padding: 14, borderWidth: 1, borderColor: "rgba(0,209,255,0.15)" },
  researchHeader: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  researchField: { color: "#00D1FF", fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  researchFooter: { flexDirection: "row", gap: 8, marginTop: 8 },
  researchTag: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: THEME.ui2, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  researchTagTxt: { color: THEME.textMuted, fontSize: 10 },
  
  // Weave
  weaveCard: { backgroundColor: "rgba(245,158,11,0.06)", borderRadius: 16, padding: 14, borderWidth: 1 },
  weaveHeader: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 },
  weaveTypeTxt: { fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  weaveBookRefRow: { flexDirection: "row", alignItems: "center", gap: 5, marginBottom: 8 },
  weaveBookRef: { color: THEME.textMuted, fontSize: 12, flex: 1 },
  weaveRatingRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  weaveRating: { fontSize: 18, fontWeight: "900" },
  weaveRatingLabel: { color: THEME.textMuted, fontSize: 11, fontWeight: "700" },
  externalBadge: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8 },
  externalBadgeTxt: { color: THEME.textMuted, fontSize: 10 },
  
  // Read time
  readTimePill: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "rgba(56,189,248,0.1)", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, alignSelf: "flex-start" },
  readTimeTxt: { color: THEME.blue, fontSize: 10, fontWeight: "700" },
  
  // Mood
  moodTag: { backgroundColor: THEME.ui2, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, alignSelf: "flex-start", marginBottom: 10 },
  moodTagTxt: { color: THEME.purpleLight, fontSize: 11, fontWeight: "700" },
  
  // FIX 4: Reactions with dismiss overlay
  reactionWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 10, position: "relative" },
  reactionPill: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: THEME.ui2, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10, borderWidth: 1, borderColor: THEME.border },
  reactionPillActive: { borderColor: THEME.accent, backgroundColor: THEME.accentDim },
  reactionEmoji: { fontSize: 13 },
  reactionCount: { color: THEME.textMuted, fontSize: 11, fontWeight: "700" },
  reactionAddBtn: { width: 30, height: 26, borderRadius: 10, backgroundColor: THEME.ui2, justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: THEME.border },
  reactionAddTxt: { color: THEME.textMuted, fontSize: 16, fontWeight: "900", marginTop: -2 },
  reactionOverlay: { position: "absolute", top: -500, left: -500, right: -500, bottom: -500, zIndex: 5 },
  reactionPicker: { position: "absolute", bottom: 36, left: 0, flexDirection: "row", gap: 4, backgroundColor: THEME.ui3, borderRadius: 16, padding: 8, borderWidth: 1, borderColor: THEME.border, zIndex: 10, shadowColor: "#000", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.4, shadowRadius: 8, elevation: 8 },
  reactionPickerBtn: { padding: 4 },
  reactionPickerEmoji: { fontSize: 22 },
  
  // Action bar
  actionBar: { flexDirection: "row", alignItems: "center", gap: 4, paddingTop: 12, borderTopWidth: 1, borderTopColor: THEME.border },
  actionBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 10 },
  actionTxt: { color: THEME.textMuted, fontSize: 13, fontWeight: "700" },
  
  // FIX 1: Comments section styles
  commentSection: { marginTop: 12, borderTopWidth: 1, borderTopColor: THEME.border, paddingTop: 12 },
  quickComment: { flexDirection: "row", gap: 10, alignItems: "flex-end", marginBottom: 12 },
  quickCommentAvatar: { width: 30, height: 30, borderRadius: 10 },
  quickCommentAvatarFallback: { backgroundColor: THEME.purple, justifyContent: "center", alignItems: "center" },
  quickCommentInput: { flex: 1, flexDirection: "row", alignItems: "flex-end", backgroundColor: THEME.ui2, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, gap: 8, borderWidth: 1, borderColor: THEME.border },
  quickCommentTxt: { flex: 1, color: THEME.text, fontSize: 13, maxHeight: 80 },
  noCommentsTxt: { color: THEME.textMuted, fontSize: 12, textAlign: "center", paddingVertical: 12 },
  commentCard: { flexDirection: "row", gap: 8, marginBottom: 10 },
  commentCardAvatar: { width: 28, height: 28, borderRadius: 9 },
  commentAvatarFallback: { backgroundColor: THEME.purple, justifyContent: "center", alignItems: "center" },
  commentCardBody: { flex: 1, backgroundColor: THEME.ui2, borderRadius: 12, padding: 10 },
  commentCardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  commentCardName: { color: THEME.text, fontWeight: "800", fontSize: 12 },
  commentCardTime: { color: THEME.textMuted, fontSize: 10 },
  commentCardTxt: { color: THEME.text, fontSize: 13, lineHeight: 18 },
  
  // Admin card
  adminCard: { borderRadius: 24, padding: 20, marginBottom: 16, borderWidth: 1, borderColor: THEME.purple + "50" },
  adminCardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  adminBadge: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: THEME.accentDim, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10 },
  adminBadgeTxt: { color: THEME.accent, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  adminTitle: { color: THEME.text, fontSize: 18, fontWeight: "900", marginBottom: 8 },
  adminContent: { color: "#B0A8C0", fontSize: 14, lineHeight: 22 },
  
  // FIX 7: Ad card
  adCard: { backgroundColor: THEME.ui, borderRadius: 20, overflow: "hidden", marginBottom: 16, borderWidth: 1, borderColor: THEME.border },
  adLabel: { flexDirection: "row", alignItems: "center", gap: 4, padding: 10, paddingBottom: 0 },
  adLabelTxt: { color: THEME.textMuted, fontSize: 10, fontWeight: "600" },
  adImage: { width: "100%", height: 160 },
  adBody: { padding: 14 },
  adTitle: { color: THEME.text, fontWeight: "800", fontSize: 15, marginBottom: 4 },
  adContent: { color: THEME.textMuted, fontSize: 12, lineHeight: 17, marginBottom: 12 },
  adCTA: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: THEME.accent, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, alignSelf: "flex-start" },
  adCTATxt: { color: "#000", fontWeight: "900", fontSize: 12 },
  
  // Loading & empty states
  loadMoreIndicator: { paddingVertical: 20, alignItems: "center" },
  endOfFeed: { alignItems: "center", paddingVertical: 22, gap: 10 },
  endOfFeedText: { color: THEME.textMuted, fontSize: 13, fontWeight: "700" },
  endRefreshBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12, backgroundColor: THEME.accent },
  endRefreshText: { color: "#000", fontSize: 12, fontWeight: "900" },
  emptyState: { paddingVertical: 80, alignItems: "center" },
  emptyTitle: { color: THEME.text, fontSize: 18, fontWeight: "800", marginTop: 16 },
  emptySub: { color: THEME.textMuted, fontSize: 13, marginTop: 8, textAlign: "center", lineHeight: 20 },
  
  // Comments modal
  commentModal: { flex: 1, backgroundColor: THEME.bg },
  commentHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 20, paddingTop: 60, borderBottomWidth: 1, borderBottomColor: THEME.border },
  commentTitle: { color: THEME.text, fontSize: 22, fontWeight: "900" },
  commentCloseBtn: { width: 36, height: 36, borderRadius: 12, backgroundColor: THEME.ui, justifyContent: "center", alignItems: "center" },
  emptyComments: { flex: 1, justifyContent: "center", alignItems: "center", gap: 12 },
  emptyCommentsTxt: { color: THEME.textMuted, fontSize: 16, fontWeight: "600" },
  commentItem: { flexDirection: "row", gap: 10, marginBottom: 12 },
  commentAvatar: { width: 36, height: 36, borderRadius: 12 },
  commentContent: { flex: 1, gap: 4 },
  commentBubble: { backgroundColor: THEME.ui2, borderRadius: 14, padding: 12 },
  commentName: { color: THEME.text, fontWeight: "800", fontSize: 13 },
  commentText: { color: THEME.text, fontSize: 13, lineHeight: 18 },
  commentTime: { color: THEME.textMuted, fontSize: 11, marginLeft: 8 },
  commentInputBar: { flexDirection: "row", gap: 10, alignItems: "flex-end", padding: 16, borderTopWidth: 1, borderTopColor: THEME.border },
  commentInputAvatar: { width: 32, height: 32, borderRadius: 11 },
  commentInputWrap: { flex: 1, flexDirection: "row", alignItems: "center", backgroundColor: THEME.ui2, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, gap: 8, borderWidth: 1, borderColor: THEME.border },
  commentInput: { flex: 1, color: THEME.text, fontSize: 13, maxHeight: 80 },
  
  // Notifications modal
  notifModal: { flex: 1, backgroundColor: THEME.bg },
  notifHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 20, paddingTop: 60, borderBottomWidth: 1, borderBottomColor: THEME.border },
  notifTitle: { color: THEME.text, fontSize: 22, fontWeight: "900" },
  notifCloseBtn: { width: 36, height: 36, borderRadius: 12, backgroundColor: THEME.ui, justifyContent: "center", alignItems: "center" },
  notifLoader: { flex: 1, justifyContent: "center", alignItems: "center" },
  notifEmpty: { flex: 1, justifyContent: "center", alignItems: "center", gap: 12 },
  notifEmptyTxt: { color: THEME.textMuted, fontSize: 16, fontWeight: "600" },
  notifEmptySub: { color: THEME.textMuted, fontSize: 13, textAlign: "center", paddingHorizontal: 40 },
  notifItem: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16, borderBottomWidth: 1, borderBottomColor: THEME.border },
  notifItemUnread: { backgroundColor: THEME.accentDim },
  notifIconCircle: { width: 40, height: 40, borderRadius: 13, justifyContent: "center", alignItems: "center" },
  notifContent: { flex: 1 },
  notifItemTxt: { color: THEME.text, fontSize: 13, lineHeight: 18 },
  notifPreview: { color: THEME.textMuted, fontSize: 12, marginTop: 3 },
  notifItemTime: { color: THEME.textMuted, fontSize: 11, marginTop: 3 },
  followRequestActions: { flexDirection: "row", gap: 7, marginTop: 8 },
  acceptFollowRequestBtn: { backgroundColor: THEME.purple, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10 },
  acceptFollowRequestTxt: { color: "#fff", fontWeight: "900", fontSize: 11 },
  declineFollowRequestBtn: { backgroundColor: THEME.ui2, borderWidth: 1, borderColor: THEME.border, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10 },
  declineFollowRequestTxt: { color: THEME.textMuted, fontWeight: "800", fontSize: 11 },
  requestStatusTxt: { color: THEME.textMuted, fontSize: 11, fontWeight: "800" },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: THEME.accent },
});
