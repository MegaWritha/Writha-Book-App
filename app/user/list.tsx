import { safeBack } from "@/lib/navigation";
import React, { useEffect, useState } from "react";
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  Image, ActivityIndicator, StatusBar
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter, useLocalSearchParams } from "expo-router";
import { db, auth } from "@/lib/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import { setFollowStatus } from "@/lib/follow";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import {
  collection, collectionGroup, onSnapshot, doc, getDoc, query, where
} from "firebase/firestore";

type UserItem = {
  id: string;
  displayName?: string;
  username: string;
  profilePic?: string;
  bio?: string;
  isFollowing?: boolean;
};

export default function UserListScreen() {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = createStyles(THEME);
  const router = useRouter();
  const { type, uid: rawUid } = useLocalSearchParams<{ type: string; uid: string }>();
  const uid = Array.isArray(rawUid) ? rawUid[0] : rawUid;
  const [currentUser, setCurrentUser] = useState<User | null>(auth.currentUser);

  const [users, setUsers] = useState<UserItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [privateRestricted, setPrivateRestricted] = useState(false);
  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [requestedIds, setRequestedIds] = useState<string[]>([]);
  const [followingLoading, setFollowingLoading] = useState<string[]>([]);

  const isFollowers = type === "followers";
  const title = isFollowers ? "Followers" : "Following";

  useEffect(() => onAuthStateChanged(auth, setCurrentUser), []);

  // Get current user's following list
  useEffect(() => {
    if (!currentUser) return;
    const unsub = onSnapshot(
      collection(db, "users", currentUser.uid, "following"),
      (snap) => setFollowingIds(snap.docs.map(d => d.id))
    );
    return () => unsub();
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) return;
    const requests = query(collectionGroup(db, "followRequests"), where("fromUserId", "==", currentUser.uid));
    return onSnapshot(requests, (snap) => setRequestedIds(snap.docs.map((entry) => entry.ref.parent.parent?.id).filter((id): id is string => !!id)));
  }, [currentUser]);

  // Get followers or following list
  useEffect(() => {
    if (!uid || !currentUser) {
      setUsers([]);
      return;
    }
    let active = true;
    let unsubscribe: (() => void) | undefined;
    setLoading(true);
    setPrivateRestricted(false);
    const subCol = isFollowers ? "followers" : "following";
    const load = async () => {
      try {
        if (uid !== currentUser.uid) {
          const profileSnap = await getDoc(doc(db, "publicProfiles", uid));
          if (profileSnap.data()?.privateAccount === true) {
            const follows = await getDoc(doc(db, "users", uid, "followers", currentUser.uid));
            if (!follows.exists()) {
              if (active) { setPrivateRestricted(true); setUsers([]); setLoading(false); }
              return;
            }
          }
        }
        if (!active) return;
        unsubscribe = onSnapshot(collection(db, "users", uid, subCol), async (snap) => {
          const ids = snap.docs.map(d => d.id);
          const userDetails = await Promise.all(ids.map(async (userId) => {
            const userSnap = await getDoc(doc(db, "publicProfiles", userId));
            return userSnap.exists() ? { id: userId, ...userSnap.data() } as UserItem : null;
          }));
          if (!active) return;
          setUsers(userDetails.filter((item) => item !== null) as UserItem[]);
          setLoading(false);
        }, (error) => {
          console.error("Could not load people list:", error);
          if (active) { setUsers([]); setLoading(false); }
        });
      } catch (error) {
        console.error("Could not check profile privacy:", error);
        if (active) setLoading(false);
      }
    };
    load();
    return () => { active = false; unsubscribe?.(); };
  }, [uid, type, currentUser?.uid]);

  const handleFollow = async (targetId: string) => {
    if (!currentUser || targetId === currentUser.uid) return;
    const isFollowing = followingIds.includes(targetId);
    const isRequested = requestedIds.includes(targetId);
    if (followingLoading.includes(targetId)) return;
    setFollowingLoading((ids) => [...ids, targetId]);
    try {
      await setFollowStatus(currentUser.uid, targetId, !isFollowing && !isRequested);
    } catch (error) {
      console.error("Could not update follow status:", error);
    } finally {
      setFollowingLoading((ids) => ids.filter((id) => id !== targetId));
    }
  };

  const renderUser = ({ item }: { item: UserItem }) => {
    const isMe = item.id === currentUser?.uid;
    const isFollowing = followingIds.includes(item.id);
    const isRequested = requestedIds.includes(item.id);
    const isFollowBack = isFollowers && uid === currentUser?.uid;

    return (
      <View
        style={styles.userRow}
      >
        <TouchableOpacity
          style={styles.profileTap}
          onPress={() => router.push({ pathname: "/profile/[id]", params: { id: item.id } })}
          activeOpacity={0.8}
        >
          {/* AVATAR */}
          {item.profilePic ? (
            <Image source={{ uri: item.profilePic }} style={styles.avatar} />
          ) : (
            <View style={styles.avatarPlaceholder}>
              <Text style={styles.avatarLetter}>
                {(item.displayName || item.username || "U")[0].toUpperCase()}
              </Text>
            </View>
          )}

          {/* INFO */}
          <View style={styles.userInfo}>
            <Text style={styles.userName}>{item.displayName || "@" + item.username}</Text>
            <Text style={styles.userHandle}>@{item.username || "thinker"}</Text>
            {item.bio ? (
              <Text style={styles.userBio} numberOfLines={1}>{item.bio}</Text>
            ) : null}
          </View>
        </TouchableOpacity>

        {/* FOLLOW BUTTON */}
        {!isMe && (
          <TouchableOpacity
            style={[styles.followBtn, (isFollowing || isRequested) && styles.followingBtn]}
            onPress={() => handleFollow(item.id)}
            disabled={followingLoading.includes(item.id)}
          >
            <Text style={[styles.followBtnText, (isFollowing || isRequested) && styles.followingBtnText]}>
              {isFollowing ? "Following" : isRequested ? "Requested · Cancel" : isFollowBack ? "Follow Back" : "Follow"}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      {/* HEADER */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={THEME.accent} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{title}</Text>
        <View style={{ width: 40 }} />
      </View>

      {loading ? (
        <View style={styles.loader}>
        <ActivityIndicator size="large" color={THEME.accent} />
        </View>
      ) : privateRestricted ? (
        <View style={styles.empty}>
          <Ionicons name="lock-closed-outline" size={58} color={THEME.textMuted} />
          <Text style={styles.emptyTitle}>This account is private</Text>
          <Text style={styles.emptySubtext}>Follow this person to view their connections.</Text>
        </View>
      ) : users.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons
            name={isFollowers ? "people-outline" : "person-add-outline"}
            size={64}
            color={THEME.textMuted}
          />
          <Text style={styles.emptyTitle}>
            {isFollowers ? "No followers yet" : "Not following anyone yet"}
          </Text>
          <Text style={styles.emptySubtext}>
            {isFollowers
              ? "When people follow this account, they'll appear here."
              : "When this account follows people, they'll appear here."}
          </Text>
        </View>
      ) : (
        <FlatList
          data={users}
          keyExtractor={(item) => item.id}
          renderItem={renderUser}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
        />
      )}
    </View>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  loader: { flex: 1, justifyContent: "center", alignItems: "center" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 60, paddingBottom: 20 },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: THEME.ui, justifyContent: "center", alignItems: "center" },
  headerTitle: { fontSize: 20, fontWeight: "800", color: THEME.text },
  list: { paddingHorizontal: 20, paddingBottom: 100 },
  userRow: { flexDirection: "row", alignItems: "center", paddingVertical: 14, gap: 12 },
  profileTap: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12 },
  separator: { height: 1, backgroundColor: THEME.border },
  avatar: { width: 52, height: 52, borderRadius: 26, borderWidth: 2, borderColor: THEME.accent },
  avatarPlaceholder: { width: 52, height: 52, borderRadius: 26, backgroundColor: THEME.purple, justifyContent: "center", alignItems: "center", borderWidth: 2, borderColor: THEME.accent },
  avatarLetter: { fontSize: 20, fontWeight: "900", color: THEME.accentText },
  userInfo: { flex: 1 },
  userName: { fontSize: 15, fontWeight: "800", color: THEME.text },
  userHandle: { color: THEME.purpleLight, fontSize: 13, marginTop: 2 },
  userBio: { color: THEME.textMuted, fontSize: 12, marginTop: 4 },
  followBtn: { backgroundColor: THEME.accent, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20 },
  followingBtn: { backgroundColor: "transparent", borderWidth: 1, borderColor: THEME.accent },
  followBtnText: { color: THEME.accentText, fontWeight: "800", fontSize: 13 },
  followingBtnText: { color: THEME.accent },
  empty: { flex: 1, justifyContent: "center", alignItems: "center", padding: 40 },
  emptyTitle: { color: THEME.text, fontSize: 18, fontWeight: "800", marginTop: 20, textAlign: "center" },
  emptySubtext: { color: THEME.textMuted, fontSize: 14, marginTop: 10, textAlign: "center", lineHeight: 22 },
});
