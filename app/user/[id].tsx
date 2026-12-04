import React, { useState, useEffect, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Image,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Dimensions,
} from "react-native";
import { Feather, Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { db, auth } from "@/lib/firebase";
import { setFollowStatus } from "@/lib/follow";
import {
  collection,
  collectionGroup,
  doc,
  query,
  where,
  getDocs,
  getDoc,
  limit,
  onSnapshot,
} from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";

const { width } = Dimensions.get("window");


export default function UserList() {
  const router = useRouter();
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const [searchQuery, setSearchQuery] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [currentUserId, setCurrentUserId] = useState(auth.currentUser?.uid);
  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [requestedIds, setRequestedIds] = useState<string[]>([]);

  useEffect(() => onAuthStateChanged(auth, (user) => setCurrentUserId(user?.uid)), []);
  useEffect(() => {
    if (!currentUserId) {
      setFollowingIds([]);
      return;
    }
    return onSnapshot(collection(db, "users", currentUserId, "following"), (snap) => {
      setFollowingIds(snap.docs.map((entry) => entry.id));
    });
  }, [currentUserId]);
  useEffect(() => {
    if (!currentUserId) {
      setRequestedIds([]);
      return;
    }
    const requests = query(collectionGroup(db, "followRequests"), where("fromUserId", "==", currentUserId));
    return onSnapshot(requests, (snap) => setRequestedIds(snap.docs.map((entry) => entry.ref.parent.parent?.id).filter((id): id is string => !!id)));
  }, [currentUserId]);

  const handleSearch = async (text: string) => {
    setSearchQuery(text);
    const normalized = text.trim().replace(/^@/, "").toLowerCase();
    if (normalized.length < 2) {
      setResults([]);
      return;
    }

    setLoading(true);
    try {
      const matches = new Map<string, any>();
      const usernameIndex = await getDoc(doc(db, "usernames", normalized));
      const indexedUserId = usernameIndex.exists() ? usernameIndex.data().uid : undefined;
      if (indexedUserId && indexedUserId !== currentUserId) {
        const exactUser = await getDoc(doc(db, "publicProfiles", indexedUserId));
        if (exactUser.exists()) matches.set(exactUser.id, { id: exactUser.id, ...exactUser.data() });
      }
      const addMatches = (docs: any[]) => {
        docs.forEach((d) => {
          const data = d.data();
          const username = String(data.username || data.handle || "").replace(/^@/, "").toLowerCase();
          const displayName = String(data.displayName || [data.firstName, data.lastName].filter(Boolean).join(" ") || "").toLowerCase();
          if (d.id !== currentUserId && (username.startsWith(normalized) || displayName.startsWith(normalized))) {
            matches.set(d.id, { id: d.id, ...data });
          }
        });
      };
      const indexedSearches = await Promise.allSettled([
        getDocs(query(collection(db, "publicProfiles"), where("usernameLower", ">=", normalized), where("usernameLower", "<", normalized + "\uf8ff"), limit(20))),
        getDocs(query(collection(db, "publicProfiles"), where("username", ">=", normalized), where("username", "<", normalized + "\uf8ff"), limit(20))),
        getDocs(query(collection(db, "publicProfiles"), where("displayNameLower", ">=", normalized), where("displayNameLower", "<", normalized + "\uf8ff"), limit(20))),
      ]);
      indexedSearches.forEach((result) => {
        if (result.status === "fulfilled") addMatches(result.value.docs);
        else console.warn("Username search query failed:", result.reason);
      });
      if (matches.size < 20) {
        const legacy = await getDocs(query(collection(db, "publicProfiles"), limit(500)));
        addMatches(legacy.docs);
      }
      setResults([...matches.values()].slice(0, 20));
    } catch (e) {
      console.error("Search Error: ", e);
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const followScholar = async (targetUser: any) => {
    if (!currentUserId) return;

    try {
      const isFollowing = followingIds.includes(targetUser.id);
      const isRequested = requestedIds.includes(targetUser.id);
      await setFollowStatus(currentUserId, targetUser.id, !isFollowing && !isRequested);
    } catch (e) {
      console.error("Follow error:", e);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.brandTitle}>WRITHA USERS</Text>
      
      <View style={styles.searchBar}>
        <Feather name="search" size={18} color={THEME.textMuted} />
        <TextInput
          placeholder="Search by username or name..."
          placeholderTextColor={THEME.textMuted}
          style={styles.input}
          value={searchQuery}
          onChangeText={handleSearch}
          autoCapitalize="none"
        />
      </View>

      {loading ? (
        <ActivityIndicator color={THEME.accent} style={{ marginTop: 50 }} />
      ) : (
        <FlatList
          data={results}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingBottom: 100 }}
          renderItem={({ item }) => (
            <View style={styles.userCard}>
              <View style={styles.userInfo}>
                {/* CLICKING CIRCULAR PROFILE - NAVIGATES TO [id].tsx */}
                <TouchableOpacity 
                  onPress={() => router.push(`/profile/${item.id}`)}
                  style={styles.avatarContainer}
                >
                  {item.profilePic ? (
                    <Image source={{ uri: item.profilePic }} style={styles.circularAvatar} />
                  ) : (
                    <View style={styles.avatarPlaceholder}>
                       <Text style={styles.initials}>{item.username?.charAt(0).toUpperCase()}</Text>
                    </View>
                  )}
                </TouchableOpacity>

                <View style={styles.textContainer}>
                    <Text style={styles.userName}>@{item.username}</Text>
                    <Text style={styles.userBio} numberOfLines={1}>
                        {item.bio || "User at Writha."}
                    </Text>
                </View>
              </View>
              
              <TouchableOpacity
                style={[styles.followBtn, (followingIds.includes(item.id) || requestedIds.includes(item.id)) && styles.followBtnRequested]}
                onPress={() => followScholar(item)}
                disabled={!currentUserId}
              >
                <Ionicons name={followingIds.includes(item.id) ? "checkmark" : requestedIds.includes(item.id) ? "time-outline" : "person-add"} size={16} color={followingIds.includes(item.id) || requestedIds.includes(item.id) ? THEME.accent : THEME.accentText} />
                <Text style={[styles.followText, (followingIds.includes(item.id) || requestedIds.includes(item.id)) && styles.followTextRequested]}>{followingIds.includes(item.id) ? "FOLLOWING" : requestedIds.includes(item.id) ? "REQUESTED · CANCEL" : "FOLLOW"}</Text>
              </TouchableOpacity>
            </View>
          )}
          ListEmptyComponent={
            searchQuery.length > 1 && !loading ? (
                <Text style={styles.emptyText}>No users found.</Text>
            ) : undefined
          }
        />
      )}
    </View>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg, paddingHorizontal: 20, paddingTop: 60 },
  brandTitle: { color: THEME.text, fontSize: 24, fontWeight: "900", letterSpacing: 3, marginBottom: 25 },
  searchBar: { flexDirection: "row", alignItems: "center", backgroundColor: THEME.ui, borderRadius: 20, paddingHorizontal: 20, height: 60, marginBottom: 25, borderWidth: 1, borderColor: THEME.ui3 },
  input: { flex: 1, marginLeft: 15, color: THEME.text, fontWeight: "700", fontSize: 16 },
  userCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: THEME.ui, padding: 15, borderRadius: 25, marginBottom: 12, borderWidth: 1, borderColor: THEME.ui3 },
  userInfo: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  avatarContainer: { position: 'relative' },
  circularAvatar: { width: 55, height: 55, borderRadius: 27.5, borderWidth: 2, borderColor: THEME.accent },
  avatarPlaceholder: { width: 55, height: 55, borderRadius: 27.5, backgroundColor: THEME.ui2, justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: THEME.accent },
  initials: { color: THEME.accent, fontWeight: '900', fontSize: 18 },
  textContainer: { marginLeft: 15, flex: 1 },
  userName: { color: THEME.text, fontWeight: '900', fontSize: 17 },
  userBio: { color: THEME.textMuted, fontSize: 12, fontWeight: '600', marginTop: 2 },
  followBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: THEME.accent, paddingVertical: 10, paddingHorizontal: 15, borderRadius: 12 },
  followBtnRequested: { backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.accent },
  followText: { color: THEME.bg, fontWeight: '900', fontSize: 11, marginLeft: 5 },
  followTextRequested: { color: THEME.accent },
  emptyText: { color: THEME.textMuted, textAlign: 'center', marginTop: 30, fontWeight: '700' }
});
