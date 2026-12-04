import React, { useEffect, useState, useMemo } from "react";
import {
  View, Text, StyleSheet, ScrollView, Image, TouchableOpacity,
  Dimensions, StatusBar, ActivityIndicator, Alert, FlatList, Share
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { auth, db } from "@/lib/firebase";
import {
  collection, query, onSnapshot, doc,
  deleteDoc, where, updateDoc, getDoc,
  writeBatch,
} from "firebase/firestore";
import { WeaveCard } from "@/components/WeaveCard";
import { useTheme } from "@/contexts/ThemeContext";
import { buildPublicProfile } from "@/lib/publicProfiles";

const { width } = Dimensions.get("window");
const TABS = ["Posts", "Discussions", "Books Read", "Comments"];
const getTheme = (isDark: boolean) => isDark ? {
  bg: "#0F071A", surface: "#1E1135", surface2: "#2D1B4D", accent: "#FFD700",
  purple: "#6D28D9", text: "#EDE8F5", muted: "#A99BBE", border: "#4C1D95",
} : {
  bg: "#F8FAFC", surface: "#FFFFFF", surface2: "#F1F5F9", accent: "#2563EB",
  purple: "#4F46E5", text: "#0F172A", muted: "#64748B", border: "#E2E8F0",
};

// --- BOOK ACTION GRID ---
const BookActionGrid = ({ item, likedIds }: { item: any, likedIds: string[] }) => {
  const { isDark } = useTheme();
  const THEME = getTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const router = useRouter();
  const [stats, setStats] = useState({ likes: 0, comments: 0 });
  const isLiked = likedIds.includes(item.id);

  useEffect(() => {
    const unsubBook = onSnapshot(doc(db, "books", item.id), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setStats({ likes: data.likesCount || 0, comments: data.commentsCount || 0 });
      }
    });
    return () => unsubBook();
  }, [item.id]);

  return (
    <View style={styles.statGrid}>
      <View style={styles.gridBox}>
        <Ionicons name={isLiked ? "heart" : "heart-outline"} size={20} color={THEME.accent} />
        <View style={styles.numberFrame}><Text style={styles.gridNum}>{stats.likes}</Text></View>
      </View>
      <View style={styles.gridBox}>
        <Ionicons name="chatbubble-outline" size={18} color={THEME.accent} />
        <View style={styles.numberFrame}><Text style={styles.gridNum}>{stats.comments}</Text></View>
      </View>
    </View>
  );
};

export default function ProfileScreen() {
  const { isDark } = useTheme();
  const THEME = getTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const router = useRouter();
  const user = auth.currentUser;

  // Keep the owner profile on the same screen and layout used for other people.
  useEffect(() => auth.onAuthStateChanged((currentUser) => {
    if (currentUser?.uid) router.replace(`/profile/${currentUser.uid}` as any);
  }), [router]);

  const [allWeaves, setAllWeaves] = useState<any[]>([]);
  const [libraryBooks, setLibraryBooks] = useState<any[]>([]);
  const [userComments, setUserComments] = useState<any[]>([]);
  const [likedIds, setLikedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<any>(null);
  const [followCounts, setFollowCounts] = useState({ followers: 0, following: 0 });
  const [activeTab, setActiveTab] = useState("Posts");
  // ✅ NEW: Admin state
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    if (!user) return;

    // 1. Profile Data
    const unsubProfile = onSnapshot(doc(db, "users", user.uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setProfile(data);
        // ✅ Check admin from profile snapshot
        setIsAdmin(data.isAdmin === true);
      }
    });

    const unsubFollowers = onSnapshot(
      collection(db, "users", user.uid, "followers"),
      (snap) => setFollowCounts((counts) => ({ ...counts, followers: snap.size }))
    );
    const unsubFollowing = onSnapshot(
      collection(db, "users", user.uid, "following"),
      (snap) => setFollowCounts((counts) => ({ ...counts, following: snap.size }))
    );

    // 2. Weaves
    const qW = query(collection(db, "weaves"), where("userId", "==", user.uid));
    const unsubWeaves = onSnapshot(qW, (snap) => {
      setAllWeaves(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      setLoading(false);
    }, () => setLoading(false));

    // 3. Books Read
    const unsubLikes = onSnapshot(collection(db, "users", user.uid, "likedBooks"), async (snap) => {
      const ids = snap.docs.map(d => d.id);
      setLikedIds(ids);
      const bookDetails = await Promise.all(ids.map(async (id) => {
        try {
          const res = await fetch(`https://gutendex.com/books/${id}`);
          const b = await res.json();
          return { id, title: b.title, cover: `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg` };
        } catch { return null; }
      }));
      setLibraryBooks(bookDetails.filter(b => b !== null));
    });

    // 4. Comments
    const qC = query(collection(db, "comments"), where("userId", "==", user.uid));
    const unsubComments = onSnapshot(qC, (snap) => {
      setUserComments(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });

    return () => {
      unsubProfile(); unsubFollowers(); unsubFollowing(); unsubWeaves(); unsubLikes(); unsubComments();
    };
  }, [user]);

  const handleMoreOptions = (item: any) => {
    Alert.alert("WEAVE OPTIONS", "Manage your thread", [
      { text: "Share", onPress: () => Share.share({ message: item.content || item.findings }) },
      { text: "Edit", onPress: () => router.push({ pathname: "/weave/edit", params: { id: item.id } }) },
      { text: "Delete", style: "destructive", onPress: async () => await deleteDoc(doc(db, "weaves", item.id)) },
      { text: "Cancel", style: "cancel" }
    ]);
  };

  const pickImage = async (field: "profilePic" | "coverPic") => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: field === "coverPic" ? [3, 1] : [1, 1],
      quality: 0.7,
    });
    if (!result.canceled) {
      const changes = { [field]: result.assets[0].uri };
      const batch = writeBatch(db);
      batch.update(doc(db, "users", user!.uid), changes);
      batch.set(doc(db, "publicProfiles", user!.uid), buildPublicProfile(user!.uid, changes), { merge: true });
      await batch.commit();
    }
  };

  if (loading) return (
    <View style={styles.loader}>
      <ActivityIndicator size="large" color={THEME.accent} />
    </View>
  );

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      {/* HEADER */}
      <View style={styles.headerWrapper}>
        <View style={styles.goldBannerFrame}>
          {profile?.coverPic ? (
            <Image source={{ uri: profile.coverPic }} style={styles.coverImgFull} />
          ) : (
            <LinearGradient colors={isDark ? ["#6D28D9", "#2D1B4D", THEME.bg] : ["#DBEAFE", "#E0E7FF", THEME.bg]} style={styles.coverImgFull} />
          )}
        </View>
        <TouchableOpacity style={styles.coverCamera} onPress={() => pickImage("coverPic")}>
          <Ionicons name="camera" size={20} color={THEME.text} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.settingsBtn} onPress={() => router.push("/settings")}>
          <Ionicons name="settings-outline" size={22} color={THEME.text} />
        </TouchableOpacity>
        <View style={styles.avatarWrap}>
          <View style={styles.premiumAvatarBorder}>
            <Image
              source={{ uri: profile?.profilePic || `https://ui-avatars.com/api/?name=${profile?.firstName}` }}
              style={styles.avatar}
            />
            <TouchableOpacity style={styles.avatarCamera} onPress={() => pickImage("profilePic")}>
              <Ionicons name="camera" size={14} color={isDark ? "#0F071A" : "#FFFFFF"} />
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* IDENTITY */}
      <View style={styles.identity}>
        <Text style={styles.name}>{profile?.firstName} {profile?.lastName}</Text>
        <Text style={styles.username}>@{profile?.username || "thinker"}</Text>
        <Text style={styles.bio}>{profile?.bio || "A silent observer of great works."}</Text>
        <TouchableOpacity style={styles.editBtn} onPress={() => router.push("/edit-profile")}>
          <Text style={styles.editText}>Edit Profile</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.walletShortcut}
          onPress={() => router.push("/profile/wallet" as any)}
          accessibilityRole="button"
          accessibilityLabel="Open wallet and payouts"
        >
          <View style={styles.walletShortcutIcon}>
            <Ionicons name="wallet-outline" size={19} color={THEME.accent} />
          </View>
          <View style={styles.walletShortcutCopy}>
            <Text style={styles.walletShortcutTitle}>Wallet & payments</Text>
            <Text style={styles.walletShortcutSub}>Balance, purchases and payouts</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={THEME.muted} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.walletShortcut}
          onPress={() => router.push("/advertise" as any)}
          accessibilityRole="button"
          accessibilityLabel="Submit a sponsored campaign"
        >
          <View style={styles.walletShortcutIcon}>
            <Ionicons name="megaphone-outline" size={19} color={THEME.accent} />
          </View>
          <View style={styles.walletShortcutCopy}>
            <Text style={styles.walletShortcutTitle}>Promote your work</Text>
            <Text style={styles.walletShortcutSub}>Request a sponsored feed campaign</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={THEME.muted} />
        </TouchableOpacity>
        {/* ✅ ADMIN BUTTON — only visible if isAdmin is true */}
        {isAdmin && (
          <TouchableOpacity
            style={styles.adminBtn}
            onPress={() => router.push("/admin" as any)}
          >
            <MaterialCommunityIcons name="shield-crown" size={18} color="#000" />
            <Text style={styles.adminBtnTxt}>ADMIN PANEL</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* STATS */}
      <View style={styles.stats}>
        <TouchableOpacity style={styles.statBox} onPress={() => router.push({ pathname: "/user/list", params: { type: "followers", uid: user?.uid } })}>
          <Text style={styles.statValue}>{followCounts.followers}</Text>
          <Text style={styles.statLabel}>Followers</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.statBox} onPress={() => router.push({ pathname: "/user/list", params: { type: "following", uid: user?.uid } })}>
          <Text style={styles.statValue}>{followCounts.following}</Text>
          <Text style={styles.statLabel}>Following</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.statBox} onPress={() => setActiveTab("Posts")}>
          <Text style={styles.statValue}>{allWeaves.length}</Text>
          <Text style={styles.statLabel}>Weaves</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.statBox} onPress={() => setActiveTab("Books Read")}>
          <Text style={styles.statValue}>{profile?.booksRead || 0}</Text>
          <Text style={styles.statLabel}>Book Read</Text>
        </TouchableOpacity>
      </View>

      {/* TABS */}
      <View style={styles.tabs}>
        {TABS.map((tab) => (
          <TouchableOpacity
            key={tab}
            onPress={() => setActiveTab(tab)}
            style={[styles.tab, activeTab === tab && styles.activeTab]}
          >
            <Text style={[styles.tabText, activeTab === tab && styles.activeTabText]}>{tab}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* FEED */}
      <View style={styles.feed}>
        {activeTab === "Posts" && (
          allWeaves.filter(w => w.type !== "discussion").length > 0
            ? allWeaves.filter(w => w.type !== "discussion").map(item => (
              <WeaveCard key={item.id} item={item} onMenuPress={() => handleMoreOptions(item)} />
            ))
            : <Text style={styles.emptyText}>No weaves found in your posts.</Text>
        )}

        {activeTab === "Discussions" && (
          allWeaves.filter(w => w.type === "discussion").length > 0
            ? allWeaves.filter(w => w.type === "discussion").map(item => (
              <WeaveCard key={item.id} item={item} onMenuPress={() => handleMoreOptions(item)} />
            ))
            : <Text style={styles.emptyText}>No random discussions yet.</Text>
        )}

        {activeTab === "Books Read" && (
          libraryBooks.length > 0
            ? <FlatList
                horizontal
                data={libraryBooks}
                renderItem={({ item }) => (
                  <View style={styles.bookWrap}>
                    <TouchableOpacity
                      onPress={() => router.push({ pathname: "/book/[id]", params: { id: item.id } })}
                      style={styles.goldFrame}
                    >
                      <Image source={{ uri: item.cover }} style={styles.coverImg} />
                    </TouchableOpacity>
                    <Text style={styles.bTitle} numberOfLines={1}>{item.title}</Text>
                    <BookActionGrid item={item} likedIds={likedIds} />
                  </View>
                )}
                showsHorizontalScrollIndicator={false}
              />
            : <Text style={styles.emptyText}>No books read yet.</Text>
        )}

        {activeTab === "Comments" && (
          userComments.length > 0
            ? userComments.map(c => (
              <View key={c.id} style={styles.commentItem}>
                <Text style={styles.commentText}>{c.text || c.content}</Text>
              </View>
            ))
            : <Text style={styles.emptyText}>No comments found on your profile.</Text>
        )}
      </View>

      <View style={{ height: 100 }} />
    </ScrollView>
  );
}

const createStyles = (THEME: ReturnType<typeof getTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  loader: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: THEME.bg },
  headerWrapper: { height: 230 },
  goldBannerFrame: { marginHorizontal: 15, marginTop: 15, borderRadius: 15, borderWidth: 3, borderColor: THEME.accent, overflow: "hidden", height: 180 },
  coverImgFull: { height: "100%", width: "100%" },
  coverCamera: { position: "absolute", top: 35, left: 35, backgroundColor: THEME.surface2, padding: 8, borderRadius: 20, borderWidth: 1, borderColor: THEME.accent },
  settingsBtn: { position: "absolute", top: 35, right: 35, backgroundColor: THEME.surface2, padding: 8, borderRadius: 20 },
  avatarWrap: { position: "absolute", bottom: -45, width: "100%", alignItems: "center" },
  premiumAvatarBorder: { borderWidth: 5, borderColor: THEME.bg, borderRadius: 60 },
  avatar: { width: 110, height: 110, borderRadius: 55, borderWidth: 3, borderColor: THEME.surface, backgroundColor: THEME.surface },
  avatarCamera: { position: "absolute", bottom: 5, right: 5, backgroundColor: THEME.accent, padding: 8, borderRadius: 20, borderWidth: 3, borderColor: THEME.bg },
  identity: { marginTop: 55, alignItems: "center", paddingHorizontal: 25 },
  name: { fontSize: 26, fontWeight: "800", color: THEME.text },
  username: { color: THEME.accent, marginTop: 4, fontWeight: "600" },
  bio: { marginTop: 12, textAlign: "center", color: THEME.muted, lineHeight: 22 },
  editBtn: { marginTop: 20, paddingHorizontal: 40, paddingVertical: 12, borderRadius: 25, borderWidth: 1, borderColor: THEME.accent },
  editText: { color: THEME.accent, fontWeight: "700" },
  walletShortcut: { width: "100%", flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: THEME.surface, borderRadius: 16, borderWidth: 1, borderColor: THEME.border, padding: 12, marginTop: 14 },
  walletShortcutIcon: { width: 40, height: 40, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: THEME.surface2 },
  walletShortcutCopy: { flex: 1, alignItems: "flex-start" },
  walletShortcutTitle: { color: THEME.text, fontSize: 13, fontWeight: "800" },
  walletShortcutSub: { color: THEME.muted, fontSize: 10, marginTop: 3 },
  // ✅ NEW: Admin button style
  adminBtn: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: THEME.accent, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 25, marginTop: 14 },
  adminBtnTxt: { color: THEME.bg, fontWeight: "900", fontSize: 13, letterSpacing: 1 },
  stats: { flexDirection: "row", margin: 20, backgroundColor: THEME.surface, borderRadius: 20, paddingVertical: 20 },
  statBox: { flex: 1, alignItems: "center" },
  statValue: { fontWeight: "800", color: THEME.text, fontSize: 18 },
  statLabel: { fontSize: 9, color: THEME.accent, marginTop: 4, textTransform: "uppercase" },
  tabs: { flexDirection: "row", justifyContent: "space-around", borderBottomWidth: 1, borderBottomColor: THEME.border },
  tab: { paddingVertical: 18 },
  activeTab: { borderBottomWidth: 3, borderBottomColor: THEME.accent },
  tabText: { color: THEME.muted, fontWeight: "bold" },
  activeTabText: { color: THEME.accent },
  feed: { padding: 20 },
  emptyText: { color: THEME.muted, textAlign: "center", marginTop: 40, fontStyle: "italic", fontSize: 16 },
  bookWrap: { width: 140, marginRight: 20 },
  goldFrame: { width: "100%", height: 200, borderRadius: 12, borderWidth: 2, borderColor: THEME.accent, overflow: "hidden" },
  coverImg: { width: "100%", height: "100%" },
  bTitle: { color: THEME.text, fontWeight: "bold", marginTop: 8, fontSize: 11 },
  statGrid: { flexDirection: "row", justifyContent: "space-between", marginTop: 10, backgroundColor: THEME.surface, borderRadius: 8, padding: 5 },
  gridBox: { alignItems: "center", flex: 1, flexDirection: "row", justifyContent: "center" },
  numberFrame: { backgroundColor: THEME.surface2, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, marginLeft: 4 },
  gridNum: { color: THEME.accent, fontSize: 10, fontWeight: "900" },
  commentItem: { backgroundColor: THEME.surface, padding: 15, borderRadius: 10, marginBottom: 10, borderLeftWidth: 3, borderLeftColor: THEME.accent },
  commentText: { color: THEME.text },
});
