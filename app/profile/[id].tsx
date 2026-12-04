import { safeBack } from "@/lib/navigation";
import React, { useEffect, useState, useRef, useCallback, useMemo } from "react";
import {
  View, Text, StyleSheet, ScrollView, Image, TouchableOpacity,
  Dimensions, StatusBar, ActivityIndicator, Alert, Share, Platform, Modal
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import { auth, db } from "@/lib/firebase";
import { addDoc, collection, query, onSnapshot, doc, where, getDoc, serverTimestamp, deleteDoc } from "firebase/firestore";
import FollowButton from "../user/FollowButton";
import { WeaveCard } from "@/components/WeaveCard";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import AuthorBadge from "@/components/AuthorBadge";

const { width } = Dimensions.get("window");
const TABS = ["Posts", "Discussions", "Activities", "Books"];


interface BookItem {
  id: string;
  title: string;
  cover: string;
}

interface BookStats {
  [bookId: string]: { likeCount: number; commentCount: number };
}

// FIX #4: Stats passed as props — no self-subscribing Firestore listener per card
const BookActionGrid = ({
  item,
  likedIds,
  stats, styles, THEME,
}: {
  item: BookItem;
  likedIds: string[];
  stats: { likeCount: number; commentCount: number };
  styles: any;
  THEME: ReturnType<typeof getScreenTheme>;
}) => {
  const isLiked = likedIds.includes(item.id);
  return (
    <View style={styles.statGrid}>
      <View style={styles.gridBox}>
        <Ionicons name={isLiked ? "heart" : "heart-outline"} size={18} color={isLiked ? THEME.accent : THEME.purpleLight} />
        <Text style={styles.gridNum}>{stats.likeCount}</Text>
      </View>
      <View style={styles.gridBox}>
        <Ionicons name="chatbubble-outline" size={16} color={THEME.purpleLight} />
        <Text style={styles.gridNum}>{stats.commentCount}</Text>
      </View>
    </View>
  );
};

// FIX #7: onError fallback works on both iOS and Android (defaultSource is iOS-only)
const BookCoverImage = ({ uri, title, styles, THEME }: { uri: string; title: string; styles: any; THEME: ReturnType<typeof getScreenTheme> }) => {
  const [src, setSrc] = useState(uri);
  const fallback = `https://ui-avatars.com/api/?name=${encodeURIComponent(title)}&size=200&background=${THEME.ui2.replace("#", "")}&color=${THEME.accent.replace("#", "")}`;
  return <Image source={{ uri: src }} style={styles.bookCover} onError={() => setSrc(fallback)} />;
};

export default function ScholarProfileScreen() {
  const params = useLocalSearchParams();
  const rawId = params.id || params.uid;
  const id = (Array.isArray(rawId) ? rawId[0] : rawId) || "";
  const router = useRouter();
  const { colors, isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);

  // ✅ FIX: Wait for Firebase auth to confirm who is logged in before computing isMe
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState(auth.currentUser);

  useEffect(() => {
    const unsub = auth.onAuthStateChanged((user) => {
      setCurrentUser(user);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // ✅ FIX: All three conditions must be true — never show Edit button by accident
  const isMe = authReady && !!currentUser && !!id && id === currentUser.uid;

  // The signed-in user's own page belongs in the Profile tab so the bottom
  // navigation, original settings button, and admin shortcut remain available.
  useEffect(() => {
    if (isMe) router.replace("/(tabs)/profile" as any);
  }, [isMe, router]);

  const [profile, setProfile] = useState<any>(null);
  const [allWeaves, setAllWeaves] = useState<any[]>([]);
  const [allDiscussions, setAllDiscussions] = useState<any[]>([]);
  const [allActivities, setAllActivities] = useState<any[]>([]);
  const [authoredBooks, setAuthoredBooks] = useState<any[]>([]);
  const [libraryBooks, setLibraryBooks] = useState<BookItem[]>([]);
  const [bookStats, setBookStats] = useState<BookStats>({});
  const [likedIds, setLikedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("Posts");
  const [profileError, setProfileError] = useState(false);
  const [followCounts, setFollowCounts] = useState({ followers: 0, following: 0 });
  const [profileAccess, setProfileAccess] = useState<"loading" | "allowed" | "restricted">("loading");
  const [selectedActionPost, setSelectedActionPost] = useState<any>(null);

  useEffect(() => {
    if (!profile || !authReady) return;
    if (!profile.privateAccount || isMe) {
      setProfileAccess("allowed");
      return;
    }
    if (!currentUser?.uid) {
      setProfileAccess("restricted");
      return;
    }
    let active = true;
    getDoc(doc(db, "users", id, "followers", currentUser.uid))
      .then((snap) => { if (active) setProfileAccess(snap.exists() ? "allowed" : "restricted"); })
      .catch(() => { if (active) setProfileAccess("restricted"); });
    return () => { active = false; };
  }, [profile?.privateAccount, authReady, isMe, currentUser?.uid, id]);

  useEffect(() => {
    if (!id || profileAccess !== "allowed") {
      setFollowCounts({ followers: 0, following: 0 });
      return;
    }
    const unsubFollowers = onSnapshot(
      collection(db, "users", id, "followers"),
      (snap) => setFollowCounts((counts) => ({ ...counts, followers: snap.size }))
    );
    const unsubFollowing = onSnapshot(
      collection(db, "users", id, "following"),
      (snap) => setFollowCounts((counts) => ({ ...counts, following: snap.size }))
    );
    return () => { unsubFollowers(); unsubFollowing(); };
  }, [id, profileAccess]);

  // FIX #5: prevent setState on unmounted component
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  // FIX #4: one centralized subscription for all book stats
  const subscribeToBookStats = useCallback((bookIds: string[]) => {
    if (!bookIds.length) return () => {};
    const unsubs = bookIds.map((bookId) =>
      onSnapshot(doc(db, "books", bookId), (snap) => {
        if (!isMounted.current) return;
        if (snap.exists()) {
          const d = snap.data();
          setBookStats((prev) => ({
            ...prev,
            [bookId]: {
              likeCount: d.likeCount || 0,       // FIX #3: matches weaves.ts field name
              commentCount: d.commentCount || 0, // FIX #3: matches weaves.ts field name
            },
          }));
        }
      })
    );
    return () => unsubs.forEach((u) => u());
  }, []);

  useEffect(() => {
    if (!id) {
      setProfileError(true);
      setLoading(false);
      return;
    }
    if (!authReady) {
      return;
    }

    let unsubProfile: any, unsubWeaves: any, unsubDiscussions: any, unsubBooks: any, unsubLikes: any, unsubActivities: any;
    let unsubBookStats: (() => void) | undefined;

    const init = async () => {
      try {
        const profileSnap = await getDoc(doc(db, "publicProfiles", id));
        if (!profileSnap.exists()) {
          if (isMounted.current) { setProfileError(true); setLoading(false); }
          return;
        }

        const profileData = profileSnap.data();
        if (isMounted.current) setProfile(profileData);

        const isPrivate = profileData.privateAccount === true;
        const viewerFollows = isMe || (!!currentUser?.uid && (await getDoc(doc(db, "users", id, "followers", currentUser.uid))).exists());
        const restricted = isPrivate && !viewerFollows;
        if (isMounted.current) setProfileAccess(restricted ? "restricted" : "allowed");

        unsubProfile = onSnapshot(doc(db, "publicProfiles", id), (snap) => {
          if (snap.exists() && isMounted.current) setProfile(snap.data());
        });

        if (restricted) {
          if (isMounted.current) setLoading(false);
          return;
        }

        const qW = query(collection(db, "weaves"), where("userId", "==", id));
        unsubWeaves = onSnapshot(
          qW,
          (snap) => {
            if (!isMounted.current) return;
            setAllWeaves(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
            setLoading(false);
          },
          () => { if (isMounted.current) setLoading(false); }
        );

        unsubDiscussions = onSnapshot(
          query(collection(db, "discussions"), where("userId", "==", id)),
          (snap) => { if (isMounted.current) setAllDiscussions(snap.docs.map((d) => ({ id: d.id, ...d.data(), type: "discussion" }))); },
          (error) => console.warn("Could not load profile discussions:", error)
        );

        unsubActivities = onSnapshot(
          query(collection(db, "learningEvents"), where("hostId", "==", id)),
          (snap) => {
            if (!isMounted.current) return;
            setAllActivities(snap.docs
              .map((entry) => ({ id: entry.id, ...entry.data() }))
              .filter((event: any) => !["cancelled", "removed"].includes(event.status))
              .sort((a: any, b: any) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)));
          },
          (error) => console.warn("Could not load profile activities:", error)
        );

        const booksQuery = isMe
          ? query(collection(db, "books"), where("authorId", "==", id))
          : query(collection(db, "books"), where("authorId", "==", id), where("status", "==", "published"));
        unsubBooks = onSnapshot(booksQuery, (snap) => {
          if (isMounted.current) setAuthoredBooks(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        }, (error) => console.warn("Could not load profile books:", error));

        if (isMe) unsubLikes = onSnapshot(
          collection(db, "users", id, "likedBooks"),
          async (snap) => {
            const ids = snap.docs.map((d) => d.id);
            if (!isMounted.current) return;
            setLikedIds(ids);

            unsubBookStats?.();

            // FIX #6: use formats["image/jpeg"] from API for reliable cover URL
            const results = await Promise.allSettled(
              ids.map(async (bookId) => {
                try {
                  const res = await fetch(`https://gutendex.com/books/${bookId}`);
                  if (!res.ok) return null;
                  const b = await res.json();
                  const cover =
                    b.formats?.["image/jpeg"] ||
                    `https://www.gutenberg.org/cache/epub/${bookId}/pg${bookId}.cover.medium.jpg`;
                  return { id: bookId, title: b.title, cover };
                } catch {
                  return null;
                }
              })
            );

            if (!isMounted.current) return; // FIX #5: guard after async gap

            const validBooks = results
              .filter((r) => r.status === "fulfilled" && r.value !== null)
              .map((r) => (r as any).value);

            setLibraryBooks(validBooks);
            unsubBookStats = subscribeToBookStats(validBooks.map((b: BookItem) => b.id));
          }
        );
      } catch (e) {
        console.error("Profile load error:", e);
        if (isMounted.current) { setProfileError(true); setLoading(false); }
      }
    };

    init();
    return () => {
      unsubProfile?.();
      unsubWeaves?.();
      unsubDiscussions?.();
      unsubActivities?.();
      unsubBooks?.();
      unsubLikes?.();
      unsubBookStats?.();
    };
  }, [id, subscribeToBookStats, authReady, isMe, currentUser?.uid]);

  const handleSharePost = async (item: any) => {
    try {
      const result = await Share.share({ message: item.content || item.findings || item.title || "A post on Writha" });
      const authorId = item.originalAuthorId || item.userId || item.authorId;
      if (result.action === Share.sharedAction && authorId && authorId !== currentUser?.uid) {
        await addDoc(collection(db, "users", authorId, "notifications"), {
          type: "share",
          message: `${currentUser?.displayName || "Someone"} shared your post`,
          postId: item.originalId || item.id,
          fromUserId: currentUser?.uid,
          fromUserName: currentUser?.displayName || "Reader",
          fromUserPhoto: currentUser?.photoURL || "",
          read: false,
          createdAt: serverTimestamp(),
        });
      }
    } catch (error) {
      console.error("Could not share profile post", error);
    }
  };

  const handleMoreOptions = (item: any) => setSelectedActionPost(item);

  const handleEditSelectedPost = () => {
    const item = selectedActionPost;
    if (!item) return;
    setSelectedActionPost(null);
    router.push(item.type === "discussion"
      ? { pathname: "/edit-content/[id]", params: { id: item.id, type: "discussion" } } as any
      : `/weave/edit?id=${item.id}` as any);
  };

  const handleDeleteSelectedPost = async () => {
    const item = selectedActionPost;
    if (!item) return;
    const remove = async () => {
      setSelectedActionPost(null);
      try {
        await deleteDoc(doc(db, item.type === "discussion" ? "discussions" : "weaves", item.id));
      } catch (error: any) {
        if (Platform.OS === "web") window.alert(error?.message || "Could not delete this post.");
        else Alert.alert("Could not delete", error?.message || "Please try again.");
      }
    };
    if (Platform.OS === "web") {
      if (window.confirm("Delete this post? This cannot be undone.")) await remove();
      return;
    }
    Alert.alert("Delete post?", "This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void remove() },
    ]);
  };

  const canManageSelectedPost = !!selectedActionPost && (
    selectedActionPost.userId === currentUser?.uid || selectedActionPost.authorId === currentUser?.uid
  );

  const getDisplayName = () => {
    if (!profile) return "Scholar";
    if (profile.displayName) return profile.displayName;
    if (profile.firstName || profile.lastName)
      return `${profile.firstName || ""} ${profile.lastName || ""}`.trim();
    if (profile.name) return profile.name;
    return "Writha Scholar";
  };

  const getUsername = () => profile?.username || profile?.handle || "scholar";

  const getAvatar = () =>
    profile?.profilePic || profile?.photoURL || profile?.photo ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(getDisplayName())}&background=${THEME.ui2.replace("#", "")}&color=${THEME.accent.replace("#", "")}`;

  if (profileError) {
    return (
      <View style={[styles.errorScreen, { backgroundColor: colors.background }]}>
        <Ionicons name="person-circle-outline" size={64} color={THEME.purpleLight} />
        <Text style={[styles.errorTitle, { color: colors.text }]}>Profile Not Found</Text>
        <Text style={[styles.errorSub, { color: colors.textSecondary }]}>This person may have deleted their account.</Text>
        <TouchableOpacity style={[styles.errorBackBtn, { backgroundColor: colors.surface }]} onPress={() => safeBack(router)}>
          <Text style={[styles.errorBackTxt, { color: colors.primary }]}>← Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (loading || !authReady) {
    // ✅ FIX: also wait for auth before rendering — avoids Edit button flash
    return (
      <View style={[styles.loader, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={{ color: colors.textMuted, marginTop: 12 }}>Loading profile...</Text>
      </View>
    );
  }

  const posts = allWeaves.filter((w) => w.type !== "discussion");
  const discussions = [...allDiscussions, ...allWeaves.filter((w) => w.type === "discussion")];
  // FIX #9: prefer stored count on profile doc to avoid flicker
  const weavesCount = profile?.weavesCount ?? allWeaves.length;

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]} showsVerticalScrollIndicator={false}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      <View style={styles.headerWrapper}>
        <View style={styles.coverFrame}>
          {profile?.coverPic ? (
            <Image source={{ uri: profile.coverPic }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : (
            <LinearGradient colors={isDark ? [colors.surfaceSecondary, colors.surface, colors.background] : [colors.surfaceSecondary, colors.background, colors.background]} style={StyleSheet.absoluteFill} />
          )}
          <View style={styles.coverOverlay} />
        </View>

        <TouchableOpacity style={styles.backBtn} onPress={() => safeBack(router)}>
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.shareBtn}
          onPress={() => Share.share({ message: `Check out ${getDisplayName()} on Writha!` })}
        >
          <Ionicons name="share-outline" size={22} color={colors.text} />
        </TouchableOpacity>

        <View style={styles.avatarWrap}>
          <View style={styles.avatarBorder}>
            <Image source={{ uri: getAvatar() }} style={styles.avatar} />
          </View>
          {/* FIX #8: strict boolean check */}
          {profile?.isOnline === true && <View style={styles.onlineDot} />}
        </View>
      </View>

      <View style={[styles.identity, { backgroundColor: colors.background }]}>
        <Text style={[styles.name, { color: colors.text }]}>{getDisplayName()}</Text>
        <Text style={[styles.username, { color: colors.primary }]}>@{getUsername()}</Text>
        <AuthorBadge profile={profile} authorId={id} />
        <View style={styles.actionRow}>
          {isMe ? (
            <View style={styles.ownerActions}>
              <TouchableOpacity style={styles.editBtn} onPress={() => router.push("/edit-profile" as any)}>
                <Ionicons name="pencil" size={16} color={THEME.accent} />
                <Text style={styles.editBtnTxt}>Edit Profile</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.ownerShortcut, { backgroundColor: colors.surface }]} onPress={() => router.push("/advertise" as any)}>
                <Ionicons name="trending-up" size={17} color={colors.primary} />
                <Text style={[styles.ownerShortcutText, { color: colors.text }]}>Grow readership</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.ownerShortcut, { backgroundColor: colors.surface }]} onPress={() => router.push("/profile/wallet" as any)}>
                <Ionicons name="wallet-outline" size={17} color={colors.primary} />
                <Text style={[styles.ownerShortcutText, { color: colors.text }]}>Wallet & payments</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.otherActions}>
              <FollowButton targetUserId={id} />
              <TouchableOpacity style={[styles.msgBtn, { backgroundColor: colors.primary }]} onPress={() => router.push(`/chat/${id}` as any)} accessibilityRole="button" accessibilityLabel="Message this person">
                <Ionicons name="chatbubble-ellipses" size={17} color={isDark ? "#0B1220" : "#FFFFFF"} />
                <Text style={[styles.msgBtnText, { color: isDark ? "#0B1220" : "#FFFFFF" }]}>Message</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
        {profile?.bio ? (
          <Text style={[styles.bio, { color: colors.textSecondary }]}>{profile.bio}</Text>
        ) : (
          <Text style={[styles.bio, { color: colors.textSecondary, fontStyle: "italic", opacity: 0.7 }]}>A quiet reader and writer.</Text>
        )}
        {profile?.genres && profile.genres.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tagsRow}>
            {profile.genres.map((g: string) => (
              <View key={g} style={[styles.genreTag, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
                <Text style={[styles.genreTagTxt, { color: colors.textSecondary }]}>{g}</Text>
              </View>
            ))}
          </ScrollView>
        )}

      </View>

      {profileAccess === "restricted" ? (
        <View style={[styles.privateNotice, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Ionicons name="lock-closed" size={23} color={colors.primary} />
          <Text style={[styles.privateTitle, { color: colors.text }]}>This account is private</Text>
          <Text style={[styles.privateSub, { color: colors.textMuted }]}>Follow this person to see their posts, discussions, and books.</Text>
        </View>
      ) : <>
      <View style={[styles.statsRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        {[
          { label: "Followers", value: followCounts.followers },
          { label: "Following", value: followCounts.following },
          { label: "Weaves", value: weavesCount },
          { label: "Books", value: authoredBooks.length },
        ].map((s, i) => (
          <TouchableOpacity key={s.label} style={[styles.statBox, i < 3 && styles.statBorder]} onPress={() => {
            if (s.label === "Followers" || s.label === "Following") router.push({ pathname: "/user/list", params: { type: s.label.toLowerCase(), uid: id } } as any);
            else if (s.label === "Books") setActiveTab("Books");
            else setActiveTab("Posts");
          }} accessibilityRole="button" accessibilityLabel={`Open ${s.label}`}>
            <Text style={[styles.statValue, { color: colors.text }]}>{s.value}</Text>
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>{s.label.toUpperCase()}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={[styles.tabs, { borderBottomColor: colors.border }]}>
        {TABS.map((tab) => (
          <TouchableOpacity key={tab} onPress={() => setActiveTab(tab)} style={[styles.tab, activeTab === tab && styles.activeTab, activeTab === tab && { borderBottomColor: colors.primary }]}>
            <Text style={[styles.tabText, { color: colors.textMuted }, activeTab === tab && { color: colors.primary }]}>{tab}</Text>
            {tab === "Posts" && posts.length > 0 && <View style={styles.tabBadge}><Text style={styles.tabBadgeTxt}>{posts.length}</Text></View>}
            {tab === "Discussions" && discussions.length > 0 && <View style={styles.tabBadge}><Text style={styles.tabBadgeTxt}>{discussions.length}</Text></View>}
            {tab === "Activities" && allActivities.length > 0 && <View style={styles.tabBadge}><Text style={styles.tabBadgeTxt}>{allActivities.length}</Text></View>}
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.feed}>

        {activeTab === "Posts" && (
          posts.length > 0
            ? posts.map((item) => <WeaveCard key={item.id} item={item} onMenuPress={() => handleMoreOptions(item)} />)
            : <View style={styles.emptyState}>
                <Text style={{ fontSize: 40 }}>✍️</Text>
                <Text style={[styles.emptyTitle, { color: colors.text }]}>No Posts Yet</Text>
                <Text style={[styles.emptySub, { color: colors.textMuted }]}>{isMe ? "Share your first weave!" : "This person hasn't posted yet."}</Text>
              </View>
        )}

        {activeTab === "Discussions" && (
          discussions.length > 0
            ? discussions.map((item) => <WeaveCard key={item.id} item={item} onMenuPress={() => handleMoreOptions(item)} />)
            : <View style={styles.emptyState}>
                <Text style={{ fontSize: 40 }}>💬</Text>
                <Text style={[styles.emptyTitle, { color: colors.text }]}>No Discussions Yet</Text>
                <Text style={[styles.emptySub, { color: colors.textMuted }]}>{isMe ? "Start an intellectual discussion!" : "No discussions from this person."}</Text>
              </View>
        )}

        {activeTab === "Activities" && (
          allActivities.length > 0
            ? allActivities.map((event) => (
              <TouchableOpacity
                key={event.id}
                style={[styles.activityProfileCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
                onPress={() => router.push({ pathname: "/(tabs)/explore", params: { section: "activities", eventId: event.id } } as any)}
                activeOpacity={0.86}
              >
                <View style={styles.activityProfileTop}>
                  <Ionicons name="calendar-outline" size={17} color={colors.primary} />
                  <Text style={[styles.activityProfileDate, { color: colors.textMuted }]}>{event.startsAt?.toDate?.().toLocaleString("en-NG", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) || "Upcoming activity"}</Text>
                </View>
                <Text style={[styles.activityProfileTitle, { color: colors.text }]} numberOfLines={2}>{event.title}</Text>
                <Text style={[styles.activityProfileDescription, { color: colors.textMuted }]} numberOfLines={2}>{event.description}</Text>
                <View style={styles.activityProfileFooter}>
                  <Text style={[styles.activityProfileCount, { color: colors.textMuted }]}>{event.attendees?.length || 0} going</Text>
                  <Text style={[styles.activityProfileManage, { color: colors.primary }]}>{isMe ? "Manage activity" : "View activity"}  ›</Text>
                </View>
              </TouchableOpacity>
            ))
            : <View style={styles.emptyState}>
                <Text style={{ fontSize: 40 }}>📅</Text>
                <Text style={[styles.emptyTitle, { color: colors.text }]}>No Activities Yet</Text>
                <Text style={[styles.emptySub, { color: colors.textMuted }]}>{isMe ? "Host a reading or learning activity and it will appear here." : "This person hasn’t hosted an activity yet."}</Text>
              </View>
        )}

        {/* FIX #1: horizontal ScrollView instead of FlatList nested inside ScrollView */}
        {activeTab === "Books" && (
          authoredBooks.length > 0 || (isMe && libraryBooks.length > 0)
            ? <>
              {authoredBooks.length > 0 && <Text style={[styles.booksSectionTitle, { color: colors.textMuted }]}>PUBLISHED BOOKS</Text>}
              {authoredBooks.length > 0 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 20 }}>
                {authoredBooks.map((item) => (
                  <TouchableOpacity key={item.id} style={styles.bookWrap} onPress={() => router.push(`/book/${item.id}` as any)} activeOpacity={0.85}>
                    <View style={styles.bookCoverFrame}>
                      <Image source={{ uri: item.coverUrl || item.cover || `https://ui-avatars.com/api/?name=${encodeURIComponent(item.title || "Book")}` }} style={styles.bookCover} />
                    </View>
                    <Text style={[styles.bookTitle, { color: colors.text }]} numberOfLines={2}>{item.title}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>}
              {isMe && libraryBooks.length > 0 && <Text style={[styles.booksSectionTitle, { color: colors.textMuted, marginTop: 20 }]}>BOOKS YOU’VE READ</Text>}
              {isMe && libraryBooks.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 20 }}>
                {libraryBooks.map((item) => (
                  <View key={item.id} style={styles.bookWrap}>
                    <TouchableOpacity style={styles.bookCoverFrame} onPress={() => router.push(`/book/${item.id}` as any)} activeOpacity={0.85}>
                      <BookCoverImage uri={item.cover} title={item.title} styles={styles} THEME={THEME} />
                    </TouchableOpacity>
                    <Text style={[styles.bookTitle, { color: colors.text }]} numberOfLines={2}>{item.title}</Text>
                    <BookActionGrid
                      item={item}
                      likedIds={likedIds}
                      stats={bookStats[item.id] ?? { likeCount: 0, commentCount: 0 }}
                      styles={styles}
                      THEME={THEME}
                    />
                  </View>
                ))}
              </ScrollView>
              )}
              </>
            : <View style={styles.emptyState}>
                <Text style={{ fontSize: 40 }}>📚</Text>
                <Text style={[styles.emptyTitle, { color: colors.text }]}>No Books Yet</Text>
                <Text style={[styles.emptySub, { color: colors.textMuted }]}>{isMe ? "Like books to add them to your library!" : "No books in this person's library."}</Text>
              </View>
        )}
      </View>
      </>}

      <Modal
        visible={!!selectedActionPost}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedActionPost(null)}
      >
        <View style={styles.postActionOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setSelectedActionPost(null)}
            accessibilityLabel="Close post options"
          />
          <View style={[styles.postActionSheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.postActionHeading, { color: colors.text }]}>Post options</Text>
            {canManageSelectedPost && (
              <TouchableOpacity style={styles.postActionButton} onPress={handleEditSelectedPost} accessibilityRole="button">
                <Ionicons name="create-outline" size={20} color={colors.text} />
                <Text style={[styles.postActionLabel, { color: colors.text }]}>Edit</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.postActionButton} onPress={() => {
              const item = selectedActionPost;
              setSelectedActionPost(null);
              if (item) void handleSharePost(item);
            }} accessibilityRole="button">
              <Ionicons name="share-outline" size={20} color={colors.text} />
              <Text style={[styles.postActionLabel, { color: colors.text }]}>Share</Text>
            </TouchableOpacity>
            {canManageSelectedPost && (
              <TouchableOpacity style={styles.postActionButton} onPress={() => void handleDeleteSelectedPost()} accessibilityRole="button">
                <Ionicons name="trash-outline" size={20} color="#EF4444" />
                <Text style={[styles.postActionLabel, { color: "#EF4444" }]}>Delete</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={[styles.postActionButton, styles.postActionCancel]} onPress={() => setSelectedActionPost(null)} accessibilityRole="button">
              <Text style={[styles.postActionLabel, { color: colors.textMuted }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <View style={{ height: 100 }} />
    </ScrollView>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  loader: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: THEME.bg },
  errorScreen: { flex: 1, backgroundColor: THEME.bg, justifyContent: "center", alignItems: "center", padding: 30 },
  errorTitle: { color: THEME.text, fontSize: 22, fontWeight: "800", marginTop: 16 },
  errorSub: { color: THEME.textMuted, fontSize: 14, marginTop: 8, textAlign: "center" },
  errorBackBtn: { marginTop: 24, paddingHorizontal: 28, paddingVertical: 12, backgroundColor: THEME.ui, borderRadius: 14 },
  errorBackTxt: { color: THEME.accent, fontWeight: "800" },
  headerWrapper: { height: 240, position: "relative" },
  coverFrame: { position: "absolute", top: 0, left: 0, right: 0, height: 190, overflow: "hidden" },
  coverOverlay: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(15,7,26,0.35)" },
  backBtn: { position: "absolute", top: 52, left: 20, backgroundColor: "rgba(0,0,0,0.5)", padding: 8, borderRadius: 12, zIndex: 10 },
  shareBtn: { position: "absolute", top: 52, right: 20, backgroundColor: "rgba(0,0,0,0.5)", padding: 8, borderRadius: 12, zIndex: 10 },
  avatarWrap: { position: "absolute", bottom: -10, alignSelf: "center", zIndex: 5 },
  avatarBorder: { borderWidth: 4, borderColor: THEME.bg, borderRadius: 60, backgroundColor: THEME.ui },
  avatar: { width: 108, height: 108, borderRadius: 54, borderWidth: 2, borderColor: THEME.accent },
  onlineDot: { position: "absolute", bottom: 4, right: 4, width: 16, height: 16, borderRadius: 8, backgroundColor: "#22C55E", borderWidth: 3, borderColor: THEME.bg },
  identity: { marginTop: 22, alignItems: "center", paddingHorizontal: 24 },
  name: { fontSize: 24, fontWeight: "900", color: THEME.text, textAlign: "center" },
  username: { color: THEME.accent, marginTop: 4, fontWeight: "700", fontSize: 14 },
  bio: { marginTop: 10, textAlign: "center", color: THEME.purpleLight, lineHeight: 22, fontSize: 14 },
  tagsRow: { marginTop: 12 },
  genreTag: { backgroundColor: THEME.ui2, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 10, marginRight: 8, borderWidth: 1, borderColor: THEME.purple },
  genreTagTxt: { color: THEME.purpleLight, fontSize: 11, fontWeight: "700" },
  actionRow: { width: "100%", marginTop: 14, marginBottom: 4 },
  editBtn: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 16, borderWidth: 1.5, borderColor: THEME.accent },
  editBtnTxt: { color: THEME.accent, fontWeight: "800", fontSize: 14 },
  ownerActions: { width: "100%", gap: 8, alignItems: "center" },
  ownerShortcut: { width: "100%", minHeight: 44, borderRadius: 14, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderWidth: 1, borderColor: THEME.border },
  ownerShortcutText: { fontSize: 13, fontWeight: "800" },
  privateNotice: { marginHorizontal: 20, marginTop: 24, padding: 22, alignItems: "center", borderRadius: 18, borderWidth: 1, gap: 8 },
  privateTitle: { fontSize: 16, fontWeight: "900" },
  privateSub: { fontSize: 13, textAlign: "center", lineHeight: 19 },
  booksSectionTitle: { fontSize: 10, fontWeight: "900", letterSpacing: 1, marginBottom: 10 },
  otherActions: { width: "100%", flexDirection: "row", alignItems: "center", gap: 10 },
  msgBtn: { flex: 1, minHeight: 48, borderRadius: 16, justifyContent: "center", alignItems: "center", flexDirection: "row", gap: 8 },
  msgBtnText: { fontSize: 14, fontWeight: "900" },
  statsRow: { flexDirection: "row", marginHorizontal: 20, marginTop: 24, backgroundColor: THEME.ui, borderRadius: 20, paddingVertical: 18, borderWidth: 1, borderColor: THEME.ui2 },
  statBox: { flex: 1, alignItems: "center" },
  statBorder: { borderRightWidth: 1, borderRightColor: THEME.ui2 },
  statValue: { color: THEME.text, fontWeight: "900", fontSize: 20 },
  statLabel: { color: THEME.textMuted, fontSize: 8, fontWeight: "900", letterSpacing: 1, marginTop: 4 },
  tabs: { flexDirection: "row", marginTop: 20, borderBottomWidth: 1, borderBottomColor: THEME.ui },
  tab: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 16, gap: 6 },
  activeTab: { borderBottomWidth: 2.5, borderBottomColor: THEME.accent },
  tabText: { color: THEME.textMuted, fontWeight: "700", fontSize: 12 },
  activeTabText: { color: THEME.accent },
  tabBadge: { backgroundColor: THEME.ui2, borderRadius: 8, paddingHorizontal: 5, paddingVertical: 1 },
  tabBadgeTxt: { color: THEME.accent, fontSize: 9, fontWeight: "900" },
  feed: { paddingHorizontal: 20, paddingTop: 16 },
  emptyState: { alignItems: "center", paddingVertical: 50 },
  emptyTitle: { color: THEME.text, fontSize: 18, fontWeight: "800", marginTop: 12 },
  emptySub: { color: THEME.textMuted, fontSize: 13, marginTop: 6, textAlign: "center" },
  bookWrap: { width: 140, marginRight: 16 },
  activityProfileCard: { borderWidth: 1, borderRadius: 18, padding: 15, marginBottom: 12 },
  activityProfileTop: { flexDirection: "row", alignItems: "center", gap: 7 },
  activityProfileDate: { fontSize: 11, fontWeight: "700" },
  activityProfileTitle: { fontSize: 16, fontWeight: "900", marginTop: 10 },
  activityProfileDescription: { fontSize: 12, lineHeight: 18, marginTop: 5 },
  activityProfileFooter: { flexDirection: "row", justifyContent: "space-between", marginTop: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: THEME.border },
  activityProfileCount: { fontSize: 11, fontWeight: "700" },
  activityProfileManage: { fontSize: 11, fontWeight: "900" },
  postActionOverlay: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: "rgba(0,0,0,0.55)", padding: 20 },
  postActionSheet: { width: "100%", maxWidth: 420, borderRadius: 20, borderWidth: 1, padding: 16 },
  postActionHeading: { fontSize: 17, fontWeight: "900", marginBottom: 8, paddingHorizontal: 8 },
  postActionButton: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 10, borderRadius: 12 },
  postActionLabel: { fontSize: 15, fontWeight: "700" },
  postActionCancel: { justifyContent: "center", marginTop: 5, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: THEME.border },
  bookCoverFrame: { width: 140, height: 200, borderRadius: 14, borderWidth: 2, borderColor: THEME.accent, overflow: "hidden" },
  bookCover: { width: "100%", height: "100%" },
  bookTitle: { color: THEME.text, fontWeight: "700", marginTop: 8, fontSize: 11, lineHeight: 16 },
  statGrid: { flexDirection: "row", justifyContent: "space-around", marginTop: 8, backgroundColor: THEME.ui, borderRadius: 8, padding: 6 },
  gridBox: { flexDirection: "row", alignItems: "center", gap: 4 },
  gridNum: { color: THEME.accent, fontSize: 11, fontWeight: "900" },
});
