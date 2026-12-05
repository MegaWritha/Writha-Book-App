import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import {
  chatService,
  friendsService,
  groupsService,
  notificationsService,
} from "../services/firebaseService";
import {
  ChatMessage,
  UserProfile,
  GroupWeave,
  Notification,
} from "../types";

/**
 * Main hook for all social screen data
 */
export const useSocialData = (userId: string | undefined) => {
  // ==================== CHATS ====================
  const [chats, setChats] = useState<ChatMessage[]>([]);
  const [chatUserData, setChatUserData] = useState<Record<string, UserProfile>>({});
  const chatUserCacheRef = useRef(new Map<string, UserProfile>());

  // ==================== FRIENDS ====================
  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [followerIds, setFollowerIds] = useState<string[]>([]);
  const [followRequestIds, setFollowRequestIds] = useState<string[]>([]);
  const [receivedFollowRequests, setReceivedFollowRequests] = useState<(Record<string, unknown> & {
    id: string;
    fromUsername?: string;
    fromImage?: string;
    fromUserId?: string;
  })[]>([]);
  const [friends, setFriends] = useState<UserProfile[]>([]);
  const [suggestions, setSuggestions] = useState<UserProfile[]>([]);
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [searchResultsUserId, setSearchResultsUserId] = useState(userId);
  const searchRequestRef = useRef(0);
  const userDataCacheRef = useRef(new Map<string, UserProfile>());

  // ==================== GROUPS ====================
  const [groups, setGroups] = useState<GroupWeave[]>([]);
  const [publicGroups, setPublicGroups] = useState<GroupWeave[]>([]);

  // ==================== NOTIFICATIONS ====================
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  // ==================== LOADING & ERRORS ====================
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [errorsUserId, setErrorsUserId] = useState(userId);
  const [dataUserId, setDataUserId] = useState(userId);
  const [friendsDataUserId, setFriendsDataUserId] = useState(userId);

  const isMountedRef = useRef(true);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // ==================== SETUP ALL LISTENERS ====================
  useEffect(() => {
    searchRequestRef.current++;
    chatUserCacheRef.current.clear();
    userDataCacheRef.current.clear();

    if (!userId) {
      return;
    }

    const unsubscribers: (() => void)[] = [];
    let active = true;
    let allLoaded = false;
    const totalToLoad = 8; // 8 listeners
    const loadedListeners = new Set<string>();

    const checkAllLoaded = (listener: string) => {
      loadedListeners.add(listener);
      if (loadedListeners.size === totalToLoad && !allLoaded && active && isMountedRef.current) {
        allLoaded = true;
        setLoading(false);
        setDataUserId(userId);
      }
    };
    const clearListenerError = (key: string) => {
      setErrors((previous) => {
        if (!previous[key]) return previous;
        const next = { ...previous };
        delete next[key];
        return next;
      });
    };

    try {
      // 1. Chats
      unsubscribers.push(
        chatService.listenToChats(
          userId,
          (chats) => {
            if (!isMountedRef.current) return;
            setChats(chats);
            clearListenerError("chats");
            checkAllLoaded("chats");

            // Fetch missing user data in background
            const userIds = chats
              .map((c) => c.participants?.find((p) => p !== userId))
              .filter((id): id is string => !!id);

            if (userIds.length > 0) {
              chatService
                .batchFetchChatUsers(userIds, chatUserCacheRef.current)
                .then((data) => {
                  if (active && isMountedRef.current) {
                    setChatUserData((prev) => ({ ...prev, ...data }));
                  }
                });
            }
          },
          (error) => {
            if (isMountedRef.current) {
              setErrors((prev) => ({ ...prev, chats: error.message }));
              setErrorsUserId(userId);
              checkAllLoaded("chats");
            }
          }
        )
      );

      // 2. Following
      unsubscribers.push(
        friendsService.listenToFollowing(
          userId,
          (ids) => {
            if (isMountedRef.current) {
              setFollowingIds(ids);
              clearListenerError("following");
              checkAllLoaded("following");
            }
          },
          (error) => {
            if (isMountedRef.current) {
              setErrors((prev) => ({ ...prev, following: error.message }));
              setErrorsUserId(userId);
              checkAllLoaded("following");
            }
          }
        )
      );

      // 3. Followers
      unsubscribers.push(
        friendsService.listenToFollowers(
          userId,
          (ids) => {
            if (isMountedRef.current) {
              setFollowerIds(ids);
              clearListenerError("followers");
              checkAllLoaded("followers");
            }
          },
          (error) => {
            if (isMountedRef.current) {
              setErrors((prev) => ({ ...prev, followers: error.message }));
              setErrorsUserId(userId);
              checkAllLoaded("followers");
            }
          }
        )
      );

      // 4. Pending follow requests sent by this account
      unsubscribers.push(
        friendsService.listenToFollowRequestsSent(
          userId,
          (ids) => {
            if (isMountedRef.current) {
              setFollowRequestIds(ids);
              clearListenerError("followRequests");
              checkAllLoaded("sentFollowRequests");
            }
          },
          (error) => {
            if (isMountedRef.current) {
              setErrors((prev) => ({ ...prev, followRequests: error.message }));
              setErrorsUserId(userId);
              checkAllLoaded("sentFollowRequests");
            }
          }
        )
      );

      // 5. Incoming requests must remain visible even if optional notifications are disabled.
      unsubscribers.push(
        friendsService.listenToFollowRequestsReceived(
          userId,
          (requests) => {
            if (isMountedRef.current) {
              setReceivedFollowRequests(requests);
              clearListenerError("receivedFollowRequests");
              checkAllLoaded("receivedFollowRequests");
            }
          },
          (error) => {
            if (isMountedRef.current) {
              setErrors((prev) => ({ ...prev, receivedFollowRequests: error.message }));
              setErrorsUserId(userId);
              checkAllLoaded("receivedFollowRequests");
            }
          }
        )
      );

      // 6. Groups
      unsubscribers.push(
        groupsService.listenToUserGroups(
          userId,
          (groups) => {
            if (isMountedRef.current) {
              setGroups(groups);
              clearListenerError("groups");
              checkAllLoaded("groups");
            }
          },
          (error) => {
            if (isMountedRef.current) {
              setErrors((prev) => ({ ...prev, groups: error.message }));
              setErrorsUserId(userId);
              checkAllLoaded("groups");
            }
          }
        )
      );

      // 7. Public Groups
      unsubscribers.push(
        groupsService.listenToPublicGroups(
          userId,
          (groups) => {
            if (isMountedRef.current) {
              setPublicGroups(groups);
              clearListenerError("publicGroups");
              checkAllLoaded("publicGroups");
            }
          },
          (error) => {
            if (isMountedRef.current) {
              setErrors((prev) => ({ ...prev, publicGroups: error.message }));
              setErrorsUserId(userId);
              checkAllLoaded("publicGroups");
            }
          }
        )
      );

      // 8. Notifications
      unsubscribers.push(
        notificationsService.listenToNotifications(
          userId,
          (notifs) => {
            if (isMountedRef.current) {
              setNotifications(notifs);
              clearListenerError("notifications");
              checkAllLoaded("notifications");
            }
          },
          (error) => {
            if (isMountedRef.current) {
              setErrors((prev) => ({ ...prev, notifications: error.message }));
              setErrorsUserId(userId);
              checkAllLoaded("notifications");
            }
          }
        )
      );

      // Load suggestions in background
      friendsService.fetchSuggestions(userId, 30).then((suggestions) => {
        if (active && isMountedRef.current) {
          setSuggestions(suggestions);
        }
      });
    } catch (error) {
      console.error("Setup error:", error);
      if (isMountedRef.current) {
        setLoading(false);
      }
    }

    return () => {
      active = false;
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [userId]);

  // ==================== COMPUTE MUTUAL FRIENDS ====================
  useEffect(() => {
    if (!userId) return;

    const mutualIds = followingIds.filter((id) => followerIds.includes(id));
    let active = true;

    if (mutualIds.length === 0) {
      return () => { active = false; };
    }

    friendsService
      .fetchMutualFriends(followingIds, followerIds, userDataCacheRef.current)
      .then((friends) => {
        if (active && isMountedRef.current) {
          setFriends(friends);
          setFriendsDataUserId(userId);
        }
      });
    return () => { active = false; };
  }, [followingIds, followerIds, userId]);

  // ==================== SEARCH ====================
  const searchUsers = useCallback(
    async (query: string) => {
      const requestId = ++searchRequestRef.current;
      if (!userId) return;

      if (query.trim().length < 2) {
        setSearchResults([]);
        setSearchResultsUserId(userId);
        return;
      }

      try {
        const results = await friendsService.searchUsers(query, userId);
        if (isMountedRef.current && requestId === searchRequestRef.current) {
          setSearchResults(results);
          setSearchResultsUserId(userId);
        }
      } catch (error) {
        console.error("Search error:", error);
        if (isMountedRef.current && requestId === searchRequestRef.current) {
          setSearchResults([]);
          setSearchResultsUserId(userId);
        }
      }
    },
    [userId]
  );

  // ==================== FOLLOW/UNFOLLOW ====================
  const followUser = useCallback(
    async (targetId: string) => {
      if (!userId) return;
      try {
        await friendsService.followUser(userId, targetId);
      } catch (error) {
        console.error("Follow error:", error);
        throw error;
      }
    },
    [userId]
  );

  const unfollowUser = useCallback(
    async (targetId: string) => {
      if (!userId) return;
      try {
        await friendsService.unfollowUser(userId, targetId);
      } catch (error) {
        console.error("Unfollow error:", error);
        throw error;
      }
    },
    [userId]
  );

  // ==================== GROUPS ====================
  const createGroup = useCallback(
    async (
      name: string,
      topic: string,
      isPrivate: boolean
    ): Promise<string> => {
      if (!userId) throw new Error("No user");
      return groupsService.createGroup(userId, name, topic, isPrivate);
    },
    [userId]
  );

  const joinGroup = useCallback(
    async (groupId: string) => {
      if (!userId) return;
      try {
        await groupsService.joinGroup(groupId, userId);
      } catch (error) {
        console.error("Join group error:", error);
        throw error;
      }
    },
    [userId]
  );

  // ==================== NOTIFICATIONS ====================
  const markNotificationsAsRead = useCallback(async () => {
    if (!userId) return;
    try {
      await notificationsService.markAllAsRead(userId);
    } catch (error) {
      console.error("Mark read error:", error);
      throw error;
    }
  }, [userId]);

  const dataBelongsToCurrentUser = dataUserId === userId;

  return {
    // Chats
    chats: dataBelongsToCurrentUser ? chats : [],
    chatUserData: dataBelongsToCurrentUser ? chatUserData : {},

    // Friends
    friends: dataBelongsToCurrentUser && friendsDataUserId === userId
      && followingIds.some((id) => followerIds.includes(id)) ? friends : [],
    followingIds: dataBelongsToCurrentUser ? followingIds : [],
    followerIds: dataBelongsToCurrentUser ? followerIds : [],
    followRequestIds: dataBelongsToCurrentUser ? followRequestIds : [],
    receivedFollowRequests: dataBelongsToCurrentUser ? receivedFollowRequests : [],
    suggestions: dataBelongsToCurrentUser ? suggestions : [],
    searchResults: dataBelongsToCurrentUser && searchResultsUserId === userId ? searchResults : [],

    // Groups
    groups: dataBelongsToCurrentUser ? groups : [],
    publicGroups: dataBelongsToCurrentUser ? publicGroups : [],

    // Notifications
    notifications: dataBelongsToCurrentUser ? notifications : [],
    unreadCount: dataBelongsToCurrentUser ? unreadCount : 0,

    // Loading & Errors
    loading: userId ? (loading || !dataBelongsToCurrentUser) : false,
    errors: dataBelongsToCurrentUser && errorsUserId === userId ? errors : {},

    // Actions
    searchUsers,
    followUser,
    unfollowUser,
    createGroup,
    joinGroup,
    markNotificationsAsRead,
  };
};
