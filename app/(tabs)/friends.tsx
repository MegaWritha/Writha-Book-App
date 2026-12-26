import React, { useState, useRef, useCallback, useMemo, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Image,
  TouchableOpacity,
  Animated,
  Dimensions,
  StatusBar,
  TextInput,
  ActivityIndicator,
  Platform,
  Alert,
  Modal,
  ScrollView,
  KeyboardAvoidingView,
  RefreshControl,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { auth, db } from "@/lib/firebase";
import { acceptFollowRequest, declineFollowRequest } from "@/lib/follow";
import { doc, updateDoc } from "firebase/firestore";
import { useSocialData } from "../_social/hooks/useSocialData";
import { useTheme } from "@/contexts/ThemeContext";

const { width, height } = Dimensions.get("window");

// ── CROSS PLATFORM ALERT ─────────────────────────────────────────────────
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
      else buttons.find((b) => b.style === "cancel")?.onPress?.();
    }
  } else {
    Alert.alert(title, message, buttons as any);
  }
};

type GroupType = "reading" | "research" | "discussion" | "study";
type TabType = "Chats" | "Friends" | "Groups";

const getTheme = (isDark: boolean) => isDark ? {
  bg: "#0F071A", ui: "#1E1135", ui2: "#2D1B4D", ui3: "#3B2560",
  accent: "#FFD700", accentDim: "rgba(255,215,0,0.12)",
  purple: "#6D28D9", purpleBright: "#A78BFA", purpleLight: "#A78BFA",
  text: "#EDE8F5", textMuted: "#A99BBE", online: "#22C55E",
  red: "#EF4444", blue: "#38BDF8", border: "#4C1D95",
} : {
  bg: "#F8FAFC", ui: "#FFFFFF", ui2: "#F1F5F9", ui3: "#E2E8F0",
  accent: "#2563EB", accentDim: "rgba(37,99,235,0.10)",
  purple: "#4F46E5", purpleBright: "#4F46E5", purpleLight: "#4F46E5",
  text: "#0F172A", textMuted: "#64748B", online: "#16A34A",
  red: "#DC2626", blue: "#0284C7", border: "#E2E8F0",
};

const GROUP_ICONS: Record<GroupType, any> = {
  research: "flask-outline",
  reading: "book-outline",
  study: "school-outline",
  discussion: "chatbubbles-outline",
};

const getNotifIcons = (THEME: ReturnType<typeof getTheme>): Record<string, { icon: string; color: string }> => ({
  like: { icon: "heart", color: THEME.red },
  comment: { icon: "chatbubble", color: THEME.blue },
  follow: { icon: "person-add", color: THEME.purple },
  follow_request: { icon: "person-add", color: THEME.purple },
  follow_request_accepted: { icon: "checkmark-circle", color: THEME.online },
  message: { icon: "chatbubble-ellipses", color: THEME.blue },
  event_rsvp: { icon: "calendar", color: THEME.accent },
  event_published: { icon: "calendar-outline", color: THEME.accent },
  publication_update: { icon: "book-outline", color: THEME.accent },
  content_moderated: { icon: "shield-checkmark", color: THEME.red },
  purchase: { icon: "cart", color: THEME.online },
  review: { icon: "shield-checkmark", color: THEME.accent },
  mention: { icon: "at-circle", color: THEME.purpleLight },
  weave: { icon: "feather", color: "#F59E0B" },
  book_approved: { icon: "checkmark-circle", color: THEME.online },
  book_rejected: { icon: "close-circle", color: THEME.red },
  default: { icon: "notifications", color: THEME.textMuted },
});

const formatTime = (ts: any): string => {
  if (!ts) return "";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
};

// ── AVATAR HELPER ─────────────────────────────────────────────────────────
const Avatar = ({
  uri,
  name,
  size = 48,
  radius = 15,
}: {
  uri?: string;
  name?: string;
  size?: number;
  radius?: number;
}) => {
  const { isDark } = useTheme();
  const fallbackUri = `https://ui-avatars.com/api/?name=${encodeURIComponent(
    name || "W"
  )}&background=${isDark ? "1E1135" : "F1F5F9"}&color=${isDark ? "FFD700" : "4F46E5"}&bold=true&size=128`;
  return (
    <Image
      source={{ uri: uri || fallbackUri }}
      style={{ width: size, height: size, borderRadius: radius }}
    />
  );
};

export default function SocialScreen() {
  const { isDark } = useTheme();
  const THEME = getTheme(isDark);
  const s = useMemo(() => createStyles(THEME), [isDark]);
  const NOTIF_ICONS = getNotifIcons(THEME);
  const router = useRouter();
  const { section } = useLocalSearchParams<{ section?: string }>();
  const insets = useSafeAreaInsets();
  const userId = auth.currentUser?.uid;

  // Use the refactored hook
  const {
    chats,
    chatUserData,
    friends,
    followingIds,
    followerIds,
    followRequestIds,
    receivedFollowRequests,
    suggestions,
    searchResults,
    groups,
    publicGroups,
    notifications,
    unreadCount,
    loading,
    searchUsers,
    followUser,
    unfollowUser,
    createGroup,
    joinGroup,
    markNotificationsAsRead,
  } = useSocialData(userId);

  const [activeTab, setActiveTab] = useState<TabType>(section === "groups" ? "Groups" : "Chats");
  const [searchQuery, setSearchQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [searching, setSearching] = useState(false);


  // Modals
  const [showNotifs, setShowNotifs] = useState(false);
  const [showConnections, setShowConnections] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [chatFolder, setChatFolder] = useState<"inbox" | "requests">("inbox");
  const [requestActionLoading, setRequestActionLoading] = useState<string | null>(null);

  // Group creation
  const [groupName, setGroupName] = useState("");
  const [groupTopic, setGroupTopic] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [creating, setCreating] = useState(false);

  const [followingLoading, setFollowingLoading] = useState<Record<string, boolean>>({});
  const [requestLoading, setRequestLoading] = useState<Record<string, boolean>>({});
  const [joiningLoading, setJoiningLoading] = useState<Record<string, boolean>>({});

  const [tabAnim] = useState(() => new Animated.Value(0));
  const tabWidth = (width - 48) / 3;
  const searchDebounceRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const searchSequenceRef = useRef(0);

  useEffect(() => () => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
  }, []);

  // ── SEARCH ──────────────────────────────────────────────────────
  const handleSearch = useCallback(
    (query: string) => {
      setSearchQuery(query);
      const requestId = ++searchSequenceRef.current;
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      if (query.trim().length < 2) {
        setSearching(false);
        void searchUsers("");
        return;
      }
      setSearching(true);
      searchDebounceRef.current = setTimeout(async () => {
        try {
          await searchUsers(query);
        } finally {
          if (requestId === searchSequenceRef.current) setSearching(false);
        }
      }, 400);
    },
    [searchUsers]
  );

  // ── TAB SWITCH ───────────────────────────────────────────────────
  const switchTab = (tab: TabType, index: number) => {
    setActiveTab(tab);
    Animated.spring(tabAnim, {
      toValue: index * tabWidth,
      useNativeDriver: true,
      friction: 8,
    }).start();
  };

  // ── FOLLOW / UNFOLLOW ────────────────────────────────────────────
  const handleFollowUser = useCallback(
    async (targetId: string) => {
      setFollowingLoading((prev) => ({ ...prev, [targetId]: true }));
      try {
        await followUser(targetId);
      } catch (error) {
        showAlert("Error", "Could not follow user. Please try again.", [
          { text: "OK" },
        ]);
      } finally {
        setFollowingLoading((prev) => ({ ...prev, [targetId]: false }));
      }
    },
    [followUser]
  );

  const handleUnfollowUser = useCallback(
    async (targetId: string) => {
      setFollowingLoading((prev) => ({ ...prev, [targetId]: true }));
      try {
        await unfollowUser(targetId);
      } catch (error) {
        showAlert("Error", "Could not unfollow user. Please try again.", [
          { text: "OK" },
        ]);
      } finally {
        setFollowingLoading((prev) => ({ ...prev, [targetId]: false }));
      }
    },
    [unfollowUser]
  );

  const handleFollowRequest = useCallback(async (requesterId: string, accept: boolean) => {
    if (!userId) return;
    setRequestLoading((prev) => ({ ...prev, [requesterId]: true }));
    try {
      if (accept) await acceptFollowRequest(userId, requesterId);
      else await declineFollowRequest(userId, requesterId);
    } catch (error) {
      console.error("Could not update follow request:", error);
      showAlert("Request update failed", "Please check your connection and try again.", [{ text: "OK" }]);
    } finally {
      setRequestLoading((prev) => ({ ...prev, [requesterId]: false }));
    }
  }, [userId]);

  // ── JOIN GROUP ───────────────────────────────────────────────────
  const handleJoinGroup = useCallback(
    async (groupId: string, groupName: string) => {
      setJoiningLoading((prev) => ({ ...prev, [groupId]: true }));
      try {
      await joinGroup(groupId);
      router.push(`/group/${groupId}` as any);
        showAlert("Success", `Joined "${groupName}"!`, [{ text: "OK" }]);
      } catch (error) {
        showAlert("Error", "Could not join group. Please try again.", [
          { text: "OK" },
        ]);
      } finally {
        setJoiningLoading((prev) => ({ ...prev, [groupId]: false }));
      }
    },
    [joinGroup]
  );

  // ── CREATE GROUP ─────────────────────────────────────────────────
  const handleCreateGroup = async () => {
    if (!groupName.trim()) {
      showAlert("Name Required", "Give your Group Weave a name.", [
        { text: "OK" },
      ]);
      return;
    }
    setCreating(true);
    try {
      const groupId = await createGroup(groupName, groupTopic, isPrivate);
      setModalVisible(false);
      setGroupName("");
      setGroupTopic("");
      router.push(`/group/${groupId}` as any);
      showAlert("Success", "Group created! 🎉", [{ text: "OK" }]);
    } catch (e: any) {
      showAlert("Error", e.message || "Could not create group", [
        { text: "OK" },
      ]);
    } finally {
      setCreating(false);
    }
  };

  // ── REFRESH ──────────────────────────────────────────────────────
  const onRefresh = () => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 1500);
  };

  // ── FILTERED DATA ────────────────────────────────────────────────
  const filteredChats = chats.filter((c) => {
    if (!searchQuery) return true;
    const otherId = c.participants?.find((p: string) => p !== userId);
    if (!otherId) return false;
    const user = chatUserData[otherId];
    const query = searchQuery.trim().replace(/^@/, "").toLowerCase();
    return user?.displayName?.toLowerCase().includes(query)
      || user?.username?.toLowerCase().includes(query)
      || false;
  });
  const isMessageRequest = (chat: any) => {
    const otherId = chat.participants?.find((id: string) => id !== userId);
    if (!userId || !otherId) return false;
    const status = chat.messageRequestStatusByUser?.[userId];
    if (status === "ignored" || status === "accepted") return false;
    if (status === "pending") return chat.firstMessageSenderId === otherId;
    // Older chats can still be recognized as requests when their latest message is incoming.
    return chat.lastMessageSenderId === otherId &&
      followerIds.includes(otherId) &&
      !followingIds.includes(otherId);
  };
  const chatRequests = filteredChats.filter(isMessageRequest);
  const visibleChats = filteredChats.filter((chat) => {
    const status = chat.messageRequestStatusByUser?.[userId || ""];
    return status !== "ignored" && !isMessageRequest(chat);
  });
  const activeChats = chatFolder === "requests" ? chatRequests : visibleChats;

  const updateMessageRequest = async (chatId: string, status: "accepted" | "ignored") => {
    if (!userId || requestActionLoading) return;
    setRequestActionLoading(chatId);
    try {
      await updateDoc(doc(db, "chats", chatId), {
        [`messageRequestStatusByUser.${userId}`]: status,
        ...(status === "ignored" ? { [`unreadCount.${userId}`]: 0 } : {}),
      });
      if (status === "accepted") {
        const targetId = chats.find((chat) => chat.id === chatId)?.participants?.find((id: string) => id !== userId);
        if (targetId) router.push(`/chat/${targetId}` as any);
      }
    } catch (error) {
      console.error("Could not update message request:", error);
      showAlert("Could not update request", "Please try again.", [{ text: "OK" }]);
    } finally {
      setRequestActionLoading(null);
    }
  };

  const publicGroupIds = new Set(publicGroups.map((g) => g.id));
  const searchableGroups = [...new Map([...groups, ...publicGroups].map((g) => [g.id, g])).values()];
  const filteredGroups = (searchQuery ? searchableGroups : groups).filter(
    (g) => !searchQuery || `${g.name || ""} ${g.topic || ""} ${g.type || ""}`.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // ── FOLLOW CATEGORIES ────────────────────────────────────────────
  const notMutual = followingIds.filter((id) => !followerIds.includes(id));
  const followsYouBack = followerIds.filter((id) => !followingIds.includes(id));

  // ── RENDER: CHAT CARD ────────────────────────────────────────────
  const renderChatCard = ({ item }: { item: any }) => {
    const otherId = item.participants?.find((p: string) => p !== userId);
    const user: { photoURL?: string; displayName?: string; isOnline?: boolean; username?: string } =
      otherId ? chatUserData[otherId] || {} : {};
    const unread = item.unreadCount?.[userId!] || 0;

    return (
      <TouchableOpacity
        style={s.chatCard}
        activeOpacity={0.75}
        onPress={() => router.push(`/chat/${otherId}` as any)}
      >
        <TouchableOpacity
          onPress={() => router.push(`/profile/${otherId}` as any)}
          activeOpacity={0.8}
        >
          <View style={s.avatarWrap}>
            <Avatar
              uri={user.photoURL}
              name={user.displayName}
              size={52}
              radius={16}
            />
            {user.isOnline && <View style={s.onlineDot} />}
          </View>
        </TouchableOpacity>

        <View style={s.chatInfo}>
          <View style={s.chatRow1}>
            <Text style={s.chatName} numberOfLines={1}>
              {user.username ? `@${user.username}` : user.displayName || "User"}
            </Text>
            <Text style={s.chatTime}>{formatTime(item.lastMessageAt)}</Text>
          </View>
          <View style={s.chatRow2}>
            <Text style={s.chatPreview} numberOfLines={1}>
              {item.lastMessage || "Start a conversation..."}
            </Text>
            {unread > 0 && (
              <View style={s.unreadBadge}>
                <Text style={s.unreadText}>{unread > 9 ? "9+" : unread}</Text>
              </View>
            )}
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  const renderChatRequest = (item: any) => {
    const otherId = item.participants?.find((id: string) => id !== userId);
    const followsYou = !!otherId && followerIds.includes(otherId);
    return (
      <View key={item.id} style={s.chatRequestCard}>
        <View style={s.requestLabelRow}>
          <Ionicons name={followsYou ? "people-outline" : "chatbubble-ellipses-outline"} size={14} color={THEME.purpleBright} />
          <Text style={s.requestLabel}>{followsYou ? "FOLLOWS YOU · MESSAGE REQUEST" : "MESSAGE REQUEST"}</Text>
        </View>
        {renderChatCard({ item })}
        <View style={s.requestActions}>
          <TouchableOpacity
            style={s.acceptMessageRequest}
            onPress={() => void updateMessageRequest(item.id, "accepted")}
            disabled={requestActionLoading === item.id}
            accessibilityRole="button"
            accessibilityLabel="Accept message request"
          >
            {requestActionLoading === item.id
              ? <ActivityIndicator size="small" color="#000" />
              : <Text style={s.acceptMessageRequestTxt}>Accept</Text>}
          </TouchableOpacity>
          <TouchableOpacity
            style={s.ignoreMessageRequest}
            onPress={() => void updateMessageRequest(item.id, "ignored")}
            disabled={requestActionLoading === item.id}
            accessibilityRole="button"
            accessibilityLabel="Ignore message request"
          >
            <Text style={s.ignoreMessageRequestTxt}>Ignore</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  // ── RENDER: PERSON CARD ──────────────────────────────────────────
  const renderPersonCard = (item: any, compact = false) => {
    const isFollowing = followingIds.includes(item.id);
    const isRequested = followRequestIds.includes(item.id);
    const followsMe = followerIds.includes(item.id);
    const isMutual = isFollowing && followsMe;
    const isLoading = followingLoading[item.id];

    return (
      <TouchableOpacity
        key={item.id}
        style={compact ? s.suggestionCard : s.friendCard}
        activeOpacity={0.8}
        onPress={() => router.push(`/profile/${item.id}` as any)}
      >
        <View style={{ position: "relative", marginBottom: 10 }}>
          <Avatar
            uri={item.photoURL}
            name={item.displayName}
            size={compact ? 54 : 62}
            radius={compact ? 16 : 18}
          />
          {item.isOnline && (
            <View style={[s.onlineDotFriend, { borderColor: THEME.ui }]} />
          )}
        </View>

        <Text style={s.friendName} numberOfLines={1}>
          {item.displayName || (item.username ? `@${item.username}` : "User")}
        </Text>
        <Text style={s.friendHandle} numberOfLines={1}>
          @{item.username || "username"}
        </Text>

        {!compact && item.bio && (
          <Text style={s.friendBio} numberOfLines={2}>
            {item.bio}
          </Text>
        )}

        {!compact && (
          <View style={s.friendStats}>
            {item.weaveCount > 0 && (
              <View style={s.friendStat}>
                <MaterialCommunityIcons
                  name="feather"
                  size={10}
                  color={THEME.accent}
                />
                <Text style={s.friendStatTxt}>{item.weaveCount} weaves</Text>
              </View>
            )}
            {isMutual && (
              <View style={[s.mutualBadge]}>
                <Ionicons name="people" size={10} color={THEME.online} />
                <Text style={[s.mutualBadgeTxt, { color: THEME.online }]}>
                  Mutual
                </Text>
              </View>
            )}
          </View>
        )}

        {!isMutual && followsMe && !isFollowing && (
          <View style={s.followsYouBadge}>
            <Text style={s.followsYouTxt}>Follows you</Text>
          </View>
        )}

        <View style={s.friendActions}>
          <TouchableOpacity
            style={[
              s.followBtn,
              isFollowing || isRequested ? s.unfollowBtn : s.followBtnActive,
            ]}
            onPress={() =>
              isFollowing || isRequested ? handleUnfollowUser(item.id) : handleFollowUser(item.id)
            }
            disabled={isLoading}
          >
            {isLoading ? (
              <ActivityIndicator
                size="small"
                color={isFollowing ? THEME.textMuted : "#000"}
              />
            ) : (
              <Text
                style={[
                  s.followBtnTxt,
                  isFollowing && { color: THEME.textMuted },
                ]}
              >
                {isFollowing ? "Unfollow" : isRequested ? "Requested · Cancel" : followsMe ? "Follow Back" : "Follow"}
              </Text>
            )}
          </TouchableOpacity>

          {!compact && (
            <TouchableOpacity
              style={s.chatIconBtn}
              onPress={() => router.push(`/chat/${item.id}` as any)}
            >
              <Ionicons name="chatbubble-ellipses" size={15} color="#000" />
            </TouchableOpacity>
          )}
        </View>
      </TouchableOpacity>
    );
  };

  // ── RENDER: GROUP CARD ───────────────────────────────────────────
  const renderGroupCard = (item: any, isPublic = false) => {
    const isJoining = joiningLoading[item.id];

    return (
      <View
        key={item.id}
        style={s.groupCard}
      >
        <View style={s.groupCardTop}>
          <View
            style={[
              s.groupTypeBadge,
              {
                borderColor:
                  item.type === "research"
                    ? THEME.purpleBright
                    : THEME.accent + "60",
              },
            ]}
          >
            <Ionicons
              name={GROUP_ICONS[item.type as GroupType] || "people-outline"}
              size={10}
              color={
                item.type === "research" ? THEME.purpleBright : THEME.accent
              }
            />
            <Text
              style={[
                s.groupTypeTxt,
                {
                  color:
                    item.type === "research"
                      ? THEME.purpleBright
                      : THEME.accent,
                },
              ]}
            >
              {(item.type || "GROUP").toUpperCase()}
            </Text>
          </View>
          <View style={s.groupCardRight}>
            {isPublic && (
              <View style={s.publicBadge}>
                <Ionicons name="globe-outline" size={10} color={THEME.blue} />
                <Text style={[s.publicBadgeTxt, { color: THEME.blue }]}>
                  Public
                </Text>
              </View>
            )}
            <Ionicons
              name={
                item.privacy === "private" ? "lock-closed" : "globe-outline"
              }
              size={13}
              color={THEME.textMuted}
            />
          </View>
        </View>

        <View style={s.groupCardMain}>
          <TouchableOpacity
            style={{ flex: 1, flexDirection: "row", alignItems: "center" }}
            activeOpacity={0.8}
            disabled={isPublic}
            onPress={() => router.push(`/group/${item.id}` as any)}
          >
            <View
              style={[
                s.groupIconCircle,
                {
                  backgroundColor:
                    item.type === "research"
                      ? THEME.purpleBright + "20"
                      : THEME.accentDim,
                },
              ]}
            >
              <Ionicons
                name={GROUP_ICONS[item.type as GroupType] || "people-outline"}
                size={22}
                color={item.type === "research" ? THEME.purpleBright : THEME.accent}
              />
            </View>
            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={s.groupName} numberOfLines={1}>{item.name}</Text>
              <View style={s.groupMeta}>
              <Ionicons
                name="people-outline"
                size={11}
                color={THEME.textMuted}
              />
              <Text style={s.groupMetaTxt}>
                {item.members?.length || 1} scholars
              </Text>
              {(item.topic || item.bookTitle) && (
                <>
                  <Text style={{ color: THEME.textMuted, fontSize: 10 }}>
                    ·
                  </Text>
                  <Ionicons
                    name="book-outline"
                    size={10}
                    color={THEME.textMuted}
                  />
                  <Text style={s.groupMetaTxt} numberOfLines={1}>
                    {item.topic || item.bookTitle}
                  </Text>
                </>
              )}
              </View>
            </View>
          </TouchableOpacity>
          {isPublic ? (
            <TouchableOpacity
              style={[s.joinBtn, { backgroundColor: THEME.accent }]}
              disabled={isJoining}
              onPress={() => handleJoinGroup(item.id, item.name)}
            >
              {isJoining ? (
                <ActivityIndicator size="small" color="#000" />
              ) : (
                <Text style={s.joinBtnTxt}>JOIN</Text>
              )}
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <View style={s.container}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={s.glow1} />
        <View style={s.glow2} />
      </View>

      <View style={[s.header, { paddingTop: insets.top + 8 }]}>
        <View style={s.headerTop}>
          <View>
            <Text style={s.brandSmall}>WRITHA</Text>
            <Text style={s.brandTitle}>SOCIAL</Text>
          </View>
          <View style={s.headerActions}>
            <TouchableOpacity
              style={s.headerIconBtn}
              onPress={() => {
                setShowNotifs(true);
                markNotificationsAsRead();
              }}
            >
              <Ionicons
                name="notifications-outline"
                size={22}
                color={THEME.accent}
              />
              {unreadCount > 0 && (
                <View style={s.notifBadge}>
                  <Text style={s.notifBadgeTxt}>
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </Text>
                </View>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={s.connectionsHeaderBtn}
              onPress={() => setShowConnections(true)}
              accessibilityRole="button"
              accessibilityLabel="Open followers and following"
            >
              <Ionicons name="people-outline" size={17} color={THEME.accent} />
              <Text style={s.connectionsHeaderTxt}>People</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={s.createGroupBtn}
              onPress={() => setModalVisible(true)}
              activeOpacity={0.85}
            >
              <Ionicons name="people" size={16} color="#000" />
              <Text style={s.createGroupBtnTxt}>New Group</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={s.searchBar}>
          <Ionicons name="search" size={16} color={THEME.textMuted} />
          <TextInput
            placeholder={
              activeTab === "Chats"
                ? "Search chats or people..."
                : activeTab === "Friends"
                ? "Search any user by name or handle..."
                : "Search groups..."
            }
            placeholderTextColor={THEME.textMuted}
            style={s.searchInput}
            value={searchQuery}
            onChangeText={handleSearch}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => handleSearch("")}>
              <Ionicons name="close-circle" size={16} color={THEME.textMuted} />
            </TouchableOpacity>
          )}
          {searching && <ActivityIndicator size="small" color={THEME.accent} />}
        </View>
      </View>

      <View style={s.tabsContainer}>
        <View style={s.tabs}>
          <Animated.View
            style={[
              s.tabIndicator,
              {
                width: tabWidth,
                transform: [{ translateX: tabAnim }],
              },
            ]}
          />
          {(["Chats", "Friends", "Groups"] as const).map((tab, i) => (
            <TouchableOpacity
              key={tab}
              style={[s.tab, { width: tabWidth }]}
              onPress={() => switchTab(tab, i)}
            >
              <Ionicons
                name={
                  tab === "Chats"
                    ? "chatbubbles"
                    : tab === "Friends"
                    ? "people"
                    : "library"
                }
                size={15}
                color={activeTab === tab ? "#000" : THEME.textMuted}
              />
              <Text style={[s.tabTxt, activeTab === tab && s.tabTxtActive]}>
                {tab.toUpperCase()}
              </Text>
              {tab === "Chats" && chats.length > 0 && (
                <View style={s.tabCount}>
                  <Text style={s.tabCountTxt}>{chats.length}</Text>
                </View>
              )}
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {loading ? (
        <View style={s.centered}>
          <ActivityIndicator color={THEME.accent} size="large" />
          <Text style={{ color: THEME.textMuted, marginTop: 12 }}>
            Loading...
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingBottom: 100 }}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={THEME.accent}
            />
          }
        >
          {activeTab === "Chats" && (
            <View style={s.section}>
              <View style={s.chatFolders}>
                <TouchableOpacity
                  style={[s.chatFolderBtn, chatFolder === "inbox" && s.chatFolderBtnActive]}
                  onPress={() => setChatFolder("inbox")}
                  accessibilityRole="button"
                  accessibilityState={{ selected: chatFolder === "inbox" }}
                >
                  <Ionicons name="chatbubbles-outline" size={16} color={chatFolder === "inbox" ? "#000" : THEME.textMuted} />
                  <Text style={[s.chatFolderTxt, chatFolder === "inbox" && s.chatFolderTxtActive]}>Inbox</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.chatFolderBtn, chatFolder === "requests" && s.chatFolderBtnActive]}
                  onPress={() => setChatFolder("requests")}
                  accessibilityRole="button"
                  accessibilityState={{ selected: chatFolder === "requests" }}
                >
                  <Ionicons name="mail-unread-outline" size={16} color={chatFolder === "requests" ? "#000" : THEME.textMuted} />
                  <Text style={[s.chatFolderTxt, chatFolder === "requests" && s.chatFolderTxtActive]}>Requests</Text>
                  {chatRequests.length > 0 && (
                    <View style={s.requestCountBadge}>
                      <Text style={s.requestCountTxt}>{chatRequests.length > 9 ? "9+" : chatRequests.length}</Text>
                    </View>
                  )}
                </TouchableOpacity>
              </View>

              {chatFolder === "inbox" && chatRequests.length > 0 && (
                <TouchableOpacity
                  style={s.incomingRequestsHint}
                  onPress={() => setChatFolder("requests")}
                  accessibilityRole="button"
                  accessibilityLabel={`View ${chatRequests.length} message requests`}
                >
                  <View style={s.incomingRequestsIcon}>
                    <Ionicons name="mail-unread-outline" size={20} color={THEME.accent} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.incomingRequestsTitle}>
                      {chatRequests.length} new message {chatRequests.length === 1 ? "request" : "requests"}
                    </Text>
                    <Text style={s.incomingRequestsSubtitle}>Review messages from people you don’t follow.</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
                </TouchableOpacity>
              )}

              {activeChats.length === 0 && searchQuery.length === 0 && chatFolder === "inbox" ? (
                <View style={s.emptyState}>
                  <Text style={{ fontSize: 48 }}>💬</Text>
                  <Text style={s.emptyTitle}>No Chats Yet</Text>
                  <Text style={s.emptySubtitle}>
                    Message requests from new people will appear in Requests. You can also visit a profile and tap Message.
                  </Text>
                </View>
              ) : activeChats.length === 0 && chatFolder === "requests" ? (
                <View style={s.emptyState}>
                  <Ionicons name="mail-open-outline" size={44} color={THEME.textMuted} />
                  <Text style={s.emptyTitle}>No message requests</Text>
                  <Text style={s.emptySubtitle}>Messages from readers you don’t follow will appear here so you can decide whether to accept them.</Text>
                </View>
              ) : activeChats.length === 0 && searchQuery.length > 0 ? (
                <View style={s.emptyState}>
                  <Text style={{ fontSize: 36 }}>🔍</Text>
                  <Text style={s.emptySubtitle}>
                    No chats match “{searchQuery}”
                  </Text>
                </View>
              ) : (
                <FlatList
                  data={activeChats}
                  keyExtractor={(item) => item.id}
                  renderItem={({ item }) => chatFolder === "requests" ? renderChatRequest(item) : renderChatCard({ item })}
                  scrollEnabled={false}
                />
              )}

              {searchQuery.trim().length >= 2 && (
                <View style={s.sectionBlock}>
                  <View style={s.sectionHeaderRow}>
                    <Text style={s.sectionTitle}>PEOPLE</Text>
                    <Text style={s.sectionSub}>Search by name or @username</Text>
                  </View>
                  {searching ? (
                    <ActivityIndicator color={THEME.accent} style={{ marginTop: 16 }} />
                  ) : searchResults.length > 0 ? (
                    <View style={[s.friendsGrid, { marginTop: 12 }]}>
                      {searchResults.map((person) => renderPersonCard(person))}
                    </View>
                  ) : (
                    <Text style={[s.emptySubtitle, { marginTop: 12 }]}>
                      No people found for “{searchQuery}”. Try a username or a different name.
                    </Text>
                  )}
                </View>
              )}

              {chatFolder === "inbox" && suggestions.filter((s) => !followingIds.includes(s.id)).length >
                0 && (
                <View style={s.sectionBlock}>
                  <View style={s.sectionHeaderRow}>
                    <Text style={s.sectionTitle}>PEOPLE YOU MAY KNOW</Text>
                    <Text style={s.sectionSub}>Writha community</Text>
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={{ marginTop: 12 }}
                  >
                    <View style={{ flexDirection: "row", gap: 12, paddingBottom: 4 }}>
                      {suggestions
                        .filter((s) => !followingIds.includes(s.id))
                        .slice(0, 8)
                        .map((item) => renderPersonCard(item, true))}
                    </View>
                  </ScrollView>
                </View>
              )}
            </View>
          )}

          {activeTab === "Friends" && (
            <View style={s.section}>
              <View style={s.friendsStats}>
                <TouchableOpacity
                  style={s.statPill}
                  onPress={() => userId && router.push({ pathname: "/user/list", params: { type: "following", uid: userId } })}
                  accessibilityRole="button"
                  accessibilityLabel={`See ${followingIds.length} people you follow`}
                >
                  <Text style={s.statNum}>{followingIds.length}</Text>
                  <Text style={s.statLbl}>Following</Text>
                </TouchableOpacity>
                <View style={s.statDivider} />
                <TouchableOpacity
                  style={s.statPill}
                  onPress={() => userId && router.push({ pathname: "/user/list", params: { type: "followers", uid: userId } })}
                  accessibilityRole="button"
                  accessibilityLabel={`See ${followerIds.length} followers`}
                >
                  <Text style={s.statNum}>{followerIds.length}</Text>
                  <Text style={s.statLbl}>Followers</Text>
                </TouchableOpacity>
                <View style={s.statDivider} />
                <View style={s.statPill}>
                  <Text style={s.statNum}>{friends.length}</Text>
                  <Text style={s.statLbl}>Mutual</Text>
                </View>
              </View>

              {receivedFollowRequests.length > 0 && (
                <View style={s.followRequestsPanel}>
                  <Text style={s.sectionTitle}>FOLLOW REQUESTS · {receivedFollowRequests.length}</Text>
                  {receivedFollowRequests.map((request) => (
                    <View key={request.id} style={s.followRequestRow}>
                      <TouchableOpacity
                        style={s.followRequestPerson}
                        onPress={() => router.push(`/profile/${request.id}` as any)}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${request.fromUsername || "user"}'s profile`}
                      >
                        <Avatar uri={request.fromImage} name={request.fromUsername} size={42} radius={14} />
                        <View style={{ flex: 1 }}>
                          <Text style={s.followRequestName} numberOfLines={1}>{request.fromUsername || "Writha reader"}</Text>
                          <Text style={s.followRequestSub}>Wants to follow you</Text>
                        </View>
                      </TouchableOpacity>
                      <View style={s.receivedFollowRequestActions}>
                        <TouchableOpacity
                          style={s.acceptFollowRequestBtn}
                          onPress={() => void handleFollowRequest(request.id, true)}
                          disabled={!!requestLoading[request.id]}
                          accessibilityRole="button"
                          accessibilityLabel="Approve follow request"
                        >
                          {requestLoading[request.id]
                            ? <ActivityIndicator size="small" color="#fff" />
                            : <Text style={s.acceptFollowRequestTxt}>Approve</Text>}
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={s.declineFollowRequestBtn}
                          onPress={() => void handleFollowRequest(request.id, false)}
                          disabled={!!requestLoading[request.id]}
                          accessibilityRole="button"
                          accessibilityLabel="Decline follow request"
                        >
                          <Text style={s.declineFollowRequestTxt}>Decline</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {searchQuery.length >= 2 && (
                <>
                  <Text style={s.sectionTitle}>
                    SEARCH RESULTS{" "}
                    {searchResults.length > 0 ? `(${searchResults.length})` : ""}
                  </Text>
                  {searching ? (
                    <ActivityIndicator
                      color={THEME.accent}
                      style={{ marginTop: 20 }}
                    />
                  ) : searchResults.length === 0 ? (
                    <View style={s.emptyState}>
                      <Text style={{ fontSize: 36 }}>🔍</Text>
                      <Text style={s.emptySubtitle}>
                        No users found for “{searchQuery}”
                      </Text>
                    </View>
                  ) : (
                    <View style={s.friendsGrid}>
                      {searchResults.map((item) => renderPersonCard(item))}
                    </View>
                  )}
                </>
              )}

              {searchQuery.length < 2 && (
                <>
                  {friends.length > 0 ? (
                    <>
                      <Text style={s.sectionTitle}>MUTUAL FRIENDS</Text>
                      <View style={s.friendsGrid}>
                        {friends.map((item) => renderPersonCard(item))}
                      </View>
                    </>
                  ) : (
                    <View style={s.emptyState}>
                      <Text style={{ fontSize: 48 }}>🤝</Text>
                      <Text style={s.emptyTitle}>No Mutual Friends Yet</Text>
                      <Text style={s.emptySubtitle}>
                        Search for scholars above or explore suggestions below
                      </Text>
                    </View>
                  )}

                  {notMutual.length > 0 && (
                    <View style={[s.sectionBlock, { marginTop: 24 }]}>
                      <Text style={s.sectionTitle}>
                        YOU FOLLOW · NOT FOLLOWING BACK ({notMutual.length})
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ marginTop: 12 }}
                      >
                        <View style={{ flexDirection: "row", gap: 12 }}>
                          {suggestions
                            .filter((s) => notMutual.includes(s.id))
                            .map((item) => renderPersonCard(item, true))}
                        </View>
                      </ScrollView>
                    </View>
                  )}

                  {followsYouBack.length > 0 && (
                    <View style={[s.sectionBlock, { marginTop: 24 }]}>
                      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                        <Text style={s.sectionTitle}>
                          FOLLOWS YOU · FOLLOW BACK ({followsYouBack.length})
                        </Text>
                        <TouchableOpacity
                          onPress={() => userId && router.push({ pathname: "/user/list", params: { type: "followers", uid: userId } })}
                          accessibilityRole="button"
                        >
                          <Text style={s.notifFollowingLinkTxt}>See all</Text>
                        </TouchableOpacity>
                      </View>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ marginTop: 12 }}
                      >
                        <View style={{ flexDirection: "row", gap: 12 }}>
                          {suggestions
                            .filter((s) => followsYouBack.includes(s.id))
                            .map((item) => renderPersonCard(item, true))}
                        </View>
                      </ScrollView>
                    </View>
                  )}

                  <View style={[s.sectionBlock, { marginTop: 24 }]}>
                    <Text style={s.sectionTitle}>DISCOVER SCHOLARS</Text>
                    <View style={s.friendsGrid}>
                      {suggestions
                        .filter(
                          (s) =>
                            !followingIds.includes(s.id) &&
                            !followerIds.includes(s.id)
                        )
                        .slice(0, 6)
                        .map((item) => renderPersonCard(item))}
                    </View>
                  </View>
                </>
              )}
            </View>
          )}

          {activeTab === "Groups" && (
            <View style={s.section}>
              <TouchableOpacity
                style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border, marginBottom: 14 }}
                onPress={() => router.push("/group/join" as any)}
              >
                <Ionicons name="key-outline" size={16} color={THEME.accent} />
                <Text style={{ color: THEME.text, fontSize: 13, fontWeight: "700" }}>Join with invite code</Text>
              </TouchableOpacity>
              <View style={s.groupsStatsBanner}>
                <View style={s.groupStatBox}>
                  <Text style={s.groupStatNum}>{groups.length}</Text>
                  <Text style={s.groupStatLbl}>MY GROUPS</Text>
                </View>
                <View style={s.statDivider} />
                <View style={s.groupStatBox}>
                  <Text style={s.groupStatNum}>
                    {groups.filter((g) => g.privacy === "private").length}
                  </Text>
                  <Text style={s.groupStatLbl}>PRIVATE</Text>
                </View>
                <View style={s.statDivider} />
                <View style={s.groupStatBox}>
                  <Text style={s.groupStatNum}>
                    {groups.reduce((a, g) => a + (g.members?.length || 0), 0)}
                  </Text>
                  <Text style={s.groupStatLbl}>SCHOLARS</Text>
                </View>
              </View>

              {filteredGroups.length === 0 && searchQuery.length === 0 ? (
                <View style={s.emptyState}>
                  <Text style={{ fontSize: 48 }}>📚</Text>
                  <Text style={s.emptyTitle}>No Group Weaves</Text>
                  <Text style={s.emptySubtitle}>
                    Create your first reading or discussion group
                  </Text>
                  <TouchableOpacity
                    style={s.emptyCreateBtn}
                    onPress={() => setModalVisible(true)}
                  >
                    <Ionicons name="add-circle" size={18} color="#000" />
                    <Text style={s.emptyCreateBtnTxt}>Create Group Weave</Text>
                  </TouchableOpacity>
                </View>
              ) : filteredGroups.length === 0 ? (
                <View style={s.emptyState}>
                  <Text style={{ fontSize: 36 }}>🔍</Text>
                  <Text style={s.emptySubtitle}>No groups found for “{searchQuery}”. Try a different group name or topic.</Text>
                </View>
              ) : searchQuery.length > 0 ? (
                <>
                  <Text style={s.sectionTitle}>GROUP SEARCH RESULTS ({filteredGroups.length})</Text>
                  {filteredGroups.map((item) => renderGroupCard(item, publicGroupIds.has(item.id)))}
                </>
              ) : (
                <>
                  <Text style={s.sectionTitle}>MY GROUPS</Text>
                  {filteredGroups.map((item) => renderGroupCard(item))}
                </>
              )}

              {publicGroups.length > 0 && searchQuery.length === 0 && (
                <View style={[s.sectionBlock, { marginTop: 24 }]}>
                  <View style={s.sectionHeaderRow}>
                    <Text style={s.sectionTitle}>DISCOVER PUBLIC GROUPS</Text>
                  </View>
                  <View style={{ marginTop: 12 }}>
                    {publicGroups.map((item) => renderGroupCard(item, true))}
                  </View>
                </View>
              )}

              <TouchableOpacity
                style={s.createGroupCTA}
                onPress={() => setModalVisible(true)}
              >
                <LinearGradient
                  colors={[THEME.ui, THEME.ui2]}
                  style={s.createGroupCTAGradient}
                >
                  <Ionicons
                    name="add-circle-outline"
                    size={24}
                    color={THEME.accent}
                  />
                  <View>
                    <Text style={s.createGroupCTATitle}>Start a Group Weave</Text>
                    <Text style={s.createGroupCTASub}>
                      Bring scholars together around a book or topic
                    </Text>
                  </View>
                </LinearGradient>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      )}

      <Modal visible={showNotifs} animationType="slide" presentationStyle="pageSheet">
        <View style={s.notifModal}>
          <View style={s.notifHeader}>
            <Text style={s.notifTitle}>Notifications</Text>
            <TouchableOpacity
              onPress={() => setShowNotifs(false)}
              style={s.notifCloseBtn}
            >
              <Ionicons name="close" size={22} color={THEME.text} />
            </TouchableOpacity>
          </View>

          {notifications.length === 0 ? (
            <View style={s.notifEmpty}>
              <Ionicons
                name="notifications-off-outline"
                size={48}
                color={THEME.textMuted}
              />
              <Text style={s.notifEmptyTxt}>No notifications yet</Text>
            </View>
          ) : (
            <ScrollView showsVerticalScrollIndicator={false}>
              {notifications.map((notif) => {
                const cfg = NOTIF_ICONS[notif.type] || NOTIF_ICONS.default;
                const actorId = notif.fromUserId || notif.fromId;
                return (
                  <View
                    key={notif.id}
                    style={[s.notifItem, !notif.read && s.notifItemUnread]}
                  >
                    <View
                      style={[
                        s.notifIconCircle,
                        { backgroundColor: cfg.color + "20" },
                      ]}
                    >
                      <Ionicons
                        name={cfg.icon as any}
                        size={16}
                        color={cfg.color}
                      />
                    </View>
                    <View style={s.notifContent}>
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
                        <Text style={s.notifItemTxt}>{notif.message || notif.body || notif.type}</Text>
                      </TouchableOpacity>
                      {!!notif.preview && <Text style={s.notifPreview} numberOfLines={1}>{notif.preview}</Text>}
                      <Text style={s.notifItemTime}>
                        {formatTime(notif.createdAt)}
                      </Text>
                    </View>
                    {notif.type === "follow_request" && !!actorId && notif.requestStatus === "pending" && (
                      <View style={s.followRequestActions}>
                        <TouchableOpacity
                          style={s.acceptFollowRequestBtn}
                          onPress={() => void handleFollowRequest(actorId, true)}
                          disabled={!!requestLoading[actorId]}
                          accessibilityRole="button"
                          accessibilityLabel="Approve follow request"
                        >
                          {requestLoading[actorId] ? <ActivityIndicator size="small" color="#fff" /> : <Text style={s.acceptFollowRequestTxt}>Approve</Text>}
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={s.declineFollowRequestBtn}
                          onPress={() => void handleFollowRequest(actorId, false)}
                          disabled={!!requestLoading[actorId]}
                          accessibilityRole="button"
                          accessibilityLabel="Delete follow request"
                        >
                          <Text style={s.declineFollowRequestTxt}>Delete</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                    {notif.type === "follow_request" && notif.requestStatus && notif.requestStatus !== "pending" && (
                      <Text style={s.requestStatusTxt}>{notif.requestStatus === "accepted" ? "Approved" : notif.requestStatus === "declined" ? "Deleted" : "Cancelled"}</Text>
                    )}
                    {!notif.read && <View style={s.unreadDot} />}
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </Modal>

      <Modal visible={showConnections} animationType="slide" presentationStyle="pageSheet">
        <View style={s.connectionsModal}>
          <View style={s.notifHeader}>
            <Text style={s.notifTitle}>Your people</Text>
            <TouchableOpacity onPress={() => setShowConnections(false)} style={s.notifCloseBtn}>
              <Ionicons name="close" size={22} color={THEME.text} />
            </TouchableOpacity>
          </View>
          <Text style={s.connectionsIntro}>Manage the readers connected to you.</Text>
          <TouchableOpacity
            style={s.connectionOption}
            onPress={() => {
              setShowConnections(false);
              if (userId) router.push({ pathname: "/user/list", params: { type: "followers", uid: userId } });
            }}
            accessibilityRole="button"
          >
            <View style={s.connectionOptionIcon}><Ionicons name="people" size={20} color={THEME.accent} /></View>
            <View style={s.connectionOptionCopy}>
              <Text style={s.connectionOptionTitle}>Followers</Text>
              <Text style={s.connectionOptionSubtitle}>Readers who follow your work</Text>
            </View>
            <Text style={s.connectionOptionCount}>{followerIds.length}</Text>
            <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
          </TouchableOpacity>
          <TouchableOpacity
            style={s.connectionOption}
            onPress={() => {
              setShowConnections(false);
              if (userId) router.push({ pathname: "/user/list", params: { type: "following", uid: userId } });
            }}
            accessibilityRole="button"
          >
            <View style={s.connectionOptionIcon}><Ionicons name="person-add" size={20} color={THEME.accent} /></View>
            <View style={s.connectionOptionCopy}>
              <Text style={s.connectionOptionTitle}>Following</Text>
              <Text style={s.connectionOptionSubtitle}>Readers and authors you follow</Text>
            </View>
            <Text style={s.connectionOptionCount}>{followingIds.length}</Text>
            <Ionicons name="chevron-forward" size={18} color={THEME.textMuted} />
          </TouchableOpacity>
        </View>
      </Modal>

      <Modal visible={modalVisible} transparent animationType="slide">
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={s.modalOverlay}
        >
          <View style={[s.bottomSheet, { maxHeight: height * 0.88 }]}>
            <View style={s.sheetHandle} />
            <View style={s.sheetHeader}>
              <View>
                <Text style={s.sheetTitle}>Create a group</Text>
                <Text style={{ color: THEME.textMuted, fontSize: 12, marginTop: 2 }}>
                  A place to discuss and publish ideas together
                </Text>
              </View>
              <TouchableOpacity onPress={() => setModalVisible(false)}>
                <Ionicons
                  name="close-circle"
                  size={28}
                  color={THEME.textMuted}
                />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              <Text style={s.inputLabel}>GROUP NAME</Text>
              <TextInput
                placeholder="e.g. The Midnight Book Club"
                placeholderTextColor={THEME.textMuted}
                value={groupName}
                onChangeText={setGroupName}
                style={s.textInput}
              />

              <Text style={s.inputLabel}>BOOK, TOPIC, OR RESEARCH QUESTION</Text>
              <TextInput
                placeholder="What will the group discuss?"
                placeholderTextColor={THEME.textMuted}
                value={groupTopic}
                onChangeText={setGroupTopic}
                style={s.textInput}
              />

              <Text style={s.inputLabel}>PRIVACY</Text>
              <View style={s.privacyRow}>
                {[
                  { label: "Public", icon: "globe-outline", val: false },
                  { label: "Private", icon: "lock-closed-outline", val: true },
                ].map((opt) => (
                  <TouchableOpacity
                    key={opt.label}
                    style={[
                      s.privacyOpt,
                      isPrivate === opt.val && s.privacyOptActive,
                    ]}
                    onPress={() => setIsPrivate(opt.val)}
                  >
                    <Ionicons
                      name={opt.icon as any}
                      size={20}
                      color={
                        isPrivate === opt.val ? "#000" : THEME.textMuted
                      }
                    />
                    <Text
                      style={[
                        s.privacyOptTxt,
                        isPrivate === opt.val && { color: "#000" },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TouchableOpacity
                style={[s.createBtn, creating && { opacity: 0.7 }]}
                onPress={handleCreateGroup}
                disabled={creating}
              >
                {creating ? (
                  <ActivityIndicator color="#000" />
                ) : (
                  <>
                    <Ionicons name="add-circle" size={20} color="#000" />
                    <Text style={s.createBtnTxt}>CREATE GROUP</Text>
                  </>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const createStyles = (THEME: ReturnType<typeof getTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  centered: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingTop: 80,
  },
  glow1: {
    position: "absolute",
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: THEME.purpleBright,
    opacity: 0.06,
    top: -80,
    left: -80,
  },
  glow2: {
    position: "absolute",
    width: 200,
    height: 200,
    borderRadius: 100,
    backgroundColor: THEME.accent,
    opacity: 0.04,
    bottom: 200,
    right: -60,
  },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    backgroundColor: THEME.ui,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border,
  },
  headerTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  brandSmall: {
    color: THEME.accent,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 4,
  },
  brandTitle: {
    color: THEME.text,
    fontSize: 28,
    fontWeight: "900",
    letterSpacing: 2,
  },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 12 },
  headerIconBtn: {
    padding: 8,
    backgroundColor: THEME.ui2,
    borderRadius: 12,
    position: "relative",
  },
  notifBadge: {
    position: "absolute",
    top: 2,
    right: 2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: THEME.red,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 3,
  },
  notifBadgeTxt: { color: "#fff", fontSize: 8, fontWeight: "900" },
  createGroupBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: THEME.accent,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 14,
  },
  createGroupBtnTxt: { color: "#000", fontWeight: "900", fontSize: 12 },
  connectionsHeaderBtn: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: THEME.ui2, paddingHorizontal: 11, paddingVertical: 9, borderRadius: 13, borderWidth: 1, borderColor: THEME.border },
  connectionsHeaderTxt: { color: THEME.text, fontSize: 11, fontWeight: "800" },
  connectionsModal: { flex: 1, backgroundColor: THEME.bg },
  connectionsIntro: { color: THEME.textMuted, fontSize: 14, marginHorizontal: 20, marginTop: 22, marginBottom: 12 },
  connectionOption: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border, borderRadius: 18, marginHorizontal: 20, marginTop: 10, padding: 16 },
  connectionOptionIcon: { width: 42, height: 42, borderRadius: 13, backgroundColor: THEME.ui2, alignItems: "center", justifyContent: "center" },
  connectionOptionCopy: { flex: 1 },
  connectionOptionTitle: { color: THEME.text, fontSize: 15, fontWeight: "800" },
  connectionOptionSubtitle: { color: THEME.textMuted, fontSize: 11, marginTop: 3 },
  connectionOptionCount: { color: THEME.accent, fontSize: 18, fontWeight: "900" },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.ui2,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 44,
    gap: 10,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  searchInput: { flex: 1, color: THEME.text, fontSize: 14 },
  chatFolders: { flexDirection: "row", gap: 10, marginBottom: 14 },
  chatFolderBtn: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 14, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border },
  chatFolderBtnActive: { backgroundColor: THEME.accent, borderColor: THEME.accent },
  chatFolderTxt: { color: THEME.textMuted, fontSize: 13, fontWeight: "700" },
  chatFolderTxtActive: { color: "#000", fontWeight: "900" },
  requestCountBadge: { minWidth: 18, height: 18, borderRadius: 9, backgroundColor: THEME.red, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  requestCountTxt: { color: "#fff", fontSize: 10, fontWeight: "900" },
  incomingRequestsHint: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 14, padding: 14, borderRadius: 16, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border },
  incomingRequestsIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: THEME.ui2, alignItems: "center", justifyContent: "center" },
  incomingRequestsTitle: { color: THEME.text, fontSize: 13, fontWeight: "900" },
  incomingRequestsSubtitle: { color: THEME.textMuted, fontSize: 11, lineHeight: 16, marginTop: 3 },
  tabsContainer: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  tabs: {
    flexDirection: "row",
    backgroundColor: THEME.ui,
    borderRadius: 16,
    height: 48,
    position: "relative",
    overflow: "hidden",
  },
  tabIndicator: {
    position: "absolute",
    height: "100%",
    backgroundColor: THEME.accent,
    borderRadius: 16,
  },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    zIndex: 1,
  },
  tabTxt: { color: THEME.textMuted, fontWeight: "900", fontSize: 11 },
  tabTxtActive: { color: "#000" },
  tabCount: {
    backgroundColor: "rgba(0,0,0,0.2)",
    borderRadius: 8,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  tabCountTxt: { color: "#000", fontSize: 9, fontWeight: "900" },
  section: { paddingHorizontal: 16, paddingTop: 12 },
  sectionBlock: {},
  followRequestsPanel: { marginTop: 18, marginBottom: 14, padding: 14, borderRadius: 16, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.border, gap: 10 },
  followRequestRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 5 },
  followRequestPerson: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  followRequestName: { color: THEME.text, fontSize: 12, fontWeight: "800" },
  followRequestSub: { color: THEME.textMuted, fontSize: 10, marginTop: 3 },
  receivedFollowRequestActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  sectionHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionTitle: {
    color: THEME.accent,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 2,
    marginBottom: 12,
  },
  sectionSub: { color: THEME.textMuted, fontSize: 10 },
  chatCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.ui,
    borderRadius: 20,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  chatRequestCard: { backgroundColor: THEME.ui, borderRadius: 20, marginBottom: 12, padding: 10, borderWidth: 1, borderColor: THEME.border },
  requestLabelRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingTop: 6 },
  requestLabel: { color: THEME.purpleBright, fontSize: 10, fontWeight: "900", letterSpacing: 0.5 },
  requestActions: { flexDirection: "row", justifyContent: "flex-end", gap: 9, paddingHorizontal: 4, paddingBottom: 4 },
  acceptMessageRequest: { minWidth: 92, alignItems: "center", backgroundColor: THEME.accent, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 11 },
  acceptMessageRequestTxt: { color: "#000", fontSize: 12, fontWeight: "900" },
  ignoreMessageRequest: { minWidth: 76, alignItems: "center", backgroundColor: THEME.ui2, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 11 },
  ignoreMessageRequestTxt: { color: THEME.textMuted, fontSize: 12, fontWeight: "800" },
  avatarWrap: { position: "relative" },
  onlineDot: {
    position: "absolute",
    bottom: -1,
    right: -1,
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: THEME.online,
    borderWidth: 2,
    borderColor: THEME.ui,
  },
  chatInfo: { flex: 1, marginLeft: 12 },
  chatRow1: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  chatRow2: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 3,
  },
  chatName: { color: THEME.text, fontWeight: "800", fontSize: 15, flex: 1 },
  chatTime: { color: THEME.textMuted, fontSize: 11 },
  chatPreview: { color: THEME.textMuted, fontSize: 13, flex: 1 },
  unreadBadge: {
    backgroundColor: THEME.accent,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 4,
  },
  unreadText: { color: "#000", fontSize: 10, fontWeight: "900" },
  friendsStats: {
    flexDirection: "row",
    backgroundColor: THEME.ui,
    borderRadius: 20,
    padding: 16,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  statPill: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 9, borderRadius: 13, backgroundColor: THEME.ui2 },
  statNum: { color: THEME.accent, fontSize: 20, fontWeight: "900" },
  statLbl: {
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: "700",
    marginTop: 2,
  },
  statDivider: {
    width: 1,
    backgroundColor: THEME.border,
    marginVertical: 4,
  },
  friendsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    marginBottom: 8,
  },
  friendCard: {
    width: (width - 56) / 2,
    backgroundColor: THEME.ui,
    borderRadius: 20,
    padding: 16,
    alignItems: "center",
    borderWidth: 1,
    borderColor: THEME.border,
  },
  onlineDotFriend: {
    position: "absolute",
    bottom: -1,
    right: -1,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: THEME.online,
    borderWidth: 2,
  },
  friendName: {
    color: THEME.text,
    fontWeight: "800",
    fontSize: 14,
    textAlign: "center",
  },
  friendHandle: {
    color: THEME.textMuted,
    fontSize: 11,
    marginTop: 2,
    textAlign: "center",
  },
  friendBio: {
    color: THEME.textMuted,
    fontSize: 11,
    marginTop: 6,
    textAlign: "center",
    lineHeight: 16,
  },
  friendStats: {
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
    flexWrap: "wrap",
    justifyContent: "center",
  },
  friendStat: { flexDirection: "row", alignItems: "center", gap: 3 },
  friendStatTxt: { color: THEME.textMuted, fontSize: 10 },
  mutualBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: THEME.online + "15",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
  },
  mutualBadgeTxt: { fontSize: 9, fontWeight: "900" },
  followsYouBadge: {
    backgroundColor: THEME.purpleLight + "20",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginTop: 4,
  },
  followsYouTxt: { color: THEME.purpleLight, fontSize: 9, fontWeight: "800" },
  friendActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 12,
    alignItems: "center",
  },
  followBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 12 },
  followBtnActive: { backgroundColor: THEME.accent },
  unfollowBtn: {
    backgroundColor: THEME.ui2,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  followBtnTxt: { color: "#000", fontWeight: "900", fontSize: 11 },
  chatIconBtn: {
    backgroundColor: THEME.accent,
    width: 34,
    height: 34,
    borderRadius: 11,
    justifyContent: "center",
    alignItems: "center",
  },
  suggestionCard: {
    width: 130,
    backgroundColor: THEME.ui,
    borderRadius: 20,
    padding: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: THEME.border,
  },
  groupCard: {
    backgroundColor: THEME.ui,
    borderRadius: 22,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  groupCardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  groupCardRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  groupTypeBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  groupTypeTxt: { fontSize: 9, fontWeight: "900" },
  publicBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: THEME.blue + "15",
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
  },
  publicBadgeTxt: { fontSize: 9, fontWeight: "900" },
  groupCardMain: { flexDirection: "row", alignItems: "center" },
  groupIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
  },
  groupName: { color: THEME.text, fontSize: 17, fontWeight: "800" },
  groupMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 4,
    flexWrap: "wrap",
  },
  groupMetaTxt: { color: THEME.textMuted, fontSize: 11 },
  joinBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12 },
  joinBtnTxt: { color: "#000", fontWeight: "900", fontSize: 11, letterSpacing: 1 },
  lvlBadge: {
    backgroundColor: THEME.purple + "25",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  lvlTxt: { color: THEME.purpleBright, fontSize: 10, fontWeight: "900" },
  groupsStatsBanner: {
    flexDirection: "row",
    backgroundColor: THEME.ui,
    borderRadius: 20,
    padding: 16,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  groupStatBox: { flex: 1, alignItems: "center" },
  groupStatNum: { color: THEME.accent, fontSize: 22, fontWeight: "900" },
  groupStatLbl: {
    color: THEME.textMuted,
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 1,
    marginTop: 2,
  },
  createGroupCTA: {
    marginTop: 20,
    borderRadius: 18,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: THEME.accent + "30",
  },
  createGroupCTAGradient: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 20,
  },
  createGroupCTATitle: {
    color: THEME.purple,
    fontWeight: "900",
    fontSize: 14,
  },
  createGroupCTASub: { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
  emptyState: { alignItems: "center", paddingVertical: 50 },
  emptyTitle: {
    color: THEME.text,
    fontSize: 18,
    fontWeight: "800",
    marginTop: 12,
  },
  emptySubtitle: {
    color: THEME.textMuted,
    fontSize: 13,
    marginTop: 6,
    textAlign: "center",
    paddingHorizontal: 20,
  },
  emptyCreateBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: THEME.accent,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 14,
    marginTop: 20,
  },
  emptyCreateBtnTxt: { color: "#000", fontWeight: "900", fontSize: 13 },
  notifModal: { flex: 1, backgroundColor: THEME.bg },
  notifHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 20,
    paddingTop: 60,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border,
  },
  notifTitle: { color: THEME.text, fontSize: 22, fontWeight: "900" },
  notifCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: THEME.ui,
    justifyContent: "center",
    alignItems: "center",
  },
  notifEmpty: { flex: 1, justifyContent: "center", alignItems: "center", gap: 12 },
  notifEmptyTxt: { color: THEME.textMuted, fontSize: 16, fontWeight: "600" },
  notifItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border,
  },
  notifItemUnread: { backgroundColor: THEME.accentDim },
  notifIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 13,
    justifyContent: "center",
    alignItems: "center",
  },
  notifContent: { flex: 1 },
  notifItemTxt: { color: THEME.text, fontSize: 13, lineHeight: 18 },
  notifPreview: { color: THEME.textMuted, fontSize: 12, marginTop: 3 },
  notifItemTime: { color: THEME.textMuted, fontSize: 11, marginTop: 3 },
  notifFollowingLink: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 12, backgroundColor: THEME.ui2 },
  notifFollowingLinkTxt: { color: THEME.purple, fontSize: 12, fontWeight: "800" },
  followRequestActions: { flexDirection: "row", gap: 7, marginTop: 8 },
  acceptFollowRequestBtn: { backgroundColor: THEME.purple, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10 },
  acceptFollowRequestTxt: { color: "#fff", fontWeight: "900", fontSize: 11 },
  declineFollowRequestBtn: { backgroundColor: THEME.ui2, borderWidth: 1, borderColor: THEME.border, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10 },
  declineFollowRequestTxt: { color: THEME.textMuted, fontWeight: "800", fontSize: 11 },
  requestStatusTxt: { color: THEME.textMuted, fontSize: 11, fontWeight: "800" },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: THEME.accent,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.85)",
    justifyContent: "flex-end",
  },
  bottomSheet: {
    backgroundColor: THEME.ui,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 24,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    backgroundColor: THEME.ui2,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 20,
  },
  sheetHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 20,
  },
  sheetTitle: { color: THEME.accent, fontSize: 20, fontWeight: "900" },
  inputLabel: {
    color: THEME.accent,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 2,
    marginBottom: 10,
    marginTop: 20,
  },
  textInput: {
    backgroundColor: THEME.ui2,
    borderRadius: 14,
    padding: 16,
    color: THEME.text,
    fontSize: 15,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  privacyRow: { flexDirection: "row", gap: 12 },
  privacyOpt: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 16,
    borderRadius: 14,
    backgroundColor: THEME.ui2,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  privacyOptActive: { backgroundColor: THEME.accent, borderColor: THEME.accent },
  privacyOptTxt: { color: THEME.textMuted, fontWeight: "800", fontSize: 13 },
  typeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 4 },
  typeCell: {
    width: "47%",
    backgroundColor: THEME.ui2,
    padding: 18,
    borderRadius: 16,
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  typeCellActive: { backgroundColor: THEME.accent, borderColor: THEME.accent },
  typeCellTxt: { color: THEME.textMuted, fontWeight: "900", fontSize: 10 },
  createBtn: {
    backgroundColor: THEME.accent,
    padding: 20,
    borderRadius: 18,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 10,
    marginTop: 30,
    marginBottom: 10,
  },
  createBtnTxt: {
    color: "#000",
    fontWeight: "900",
    letterSpacing: 2,
    fontSize: 14,
  },
});
