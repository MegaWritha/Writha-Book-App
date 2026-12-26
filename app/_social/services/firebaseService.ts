import {
  collection,
  collectionGroup,
  query as firestoreQuery,
  where,
  onSnapshot,
  doc,
  orderBy,
  limit,
  serverTimestamp,
  updateDoc,
  getDocs,
  getDoc,
  arrayUnion,
  arrayRemove,
  runTransaction,
  writeBatch,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { setFollowStatus } from "@/lib/follow";
import { ChatMessage, UserProfile, GroupWeave, Notification } from "../types";

/**
 * ==================== CHAT SERVICE ====================
 */
export const chatService = {
  listenToChats(
    userId: string,
    onUpdate: (chats: ChatMessage[]) => void,
    onError?: (error: Error) => void
  ) {
    const qChats = firestoreQuery(
      collection(db, "chats"),
      where("participants", "array-contains", userId),
      orderBy("lastMessageAt", "desc"),
      limit(50)
    );

    return onSnapshot(
      qChats,
      (snap) => {
        const chats = snap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        } as ChatMessage));
        onUpdate(chats);
      },
      (error: any) => {
        console.error("Chats listener error:", error);
        onError?.(error as Error);
      }
    );
  },

  async fetchChatUserData(
    userId: string,
    cache: Map<string, UserProfile>
  ): Promise<UserProfile | null> {
    if (cache.has(userId)) {
      return cache.get(userId) || null;
    }

    try {
      const snap = await getDoc(doc(db, "publicProfiles", userId));
      if (snap.exists()) {
        const data = snap.data() as UserProfile;
        cache.set(userId, data);
        return data;
      }
    } catch (error) {
      console.error("Error fetching chat user:", error);
    }
    return null;
  },

  async batchFetchChatUsers(
    userIds: string[],
    cache: Map<string, UserProfile>
  ): Promise<Record<string, UserProfile>> {
    const toFetch = userIds.filter((id) => !cache.has(id));

    if (toFetch.length === 0) {
      const result: Record<string, UserProfile> = {};
      userIds.forEach((id) => {
        const cached = cache.get(id);
        if (cached) result[id] = cached;
      });
      return result;
    }

    const result: Record<string, UserProfile> = {};

    try {
      const promises = toFetch.map((id) => getDoc(doc(db, "publicProfiles", id)));
      const snaps = await Promise.all(promises);

      snaps.forEach((snap, idx) => {
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          cache.set(toFetch[idx], data);
          result[toFetch[idx]] = data;
        }
      });
    } catch (error) {
      console.error("Error batch fetching users:", error);
    }

    return result;
  },
};

/**
 * ==================== FRIENDS SERVICE ====================
 */
export const friendsService = {
  listenToFollowing(
    userId: string,
    onUpdate: (ids: string[]) => void,
    onError?: (error: Error) => void
  ) {
    return onSnapshot(
      collection(db, "users", userId, "following"),
      (snap) => onUpdate(snap.docs.map((d) => d.id)),
      (error: any) => {
        console.error("Following listener error:", error);
        onError?.(error as Error);
      }
    );
  },

  listenToFollowers(
    userId: string,
    onUpdate: (ids: string[]) => void,
    onError?: (error: Error) => void
  ) {
    return onSnapshot(
      collection(db, "users", userId, "followers"),
      (snap) => onUpdate(snap.docs.map((d) => d.id)),
      (error: any) => {
        console.error("Followers listener error:", error);
        onError?.(error as Error);
      }
    );
  },

  listenToFollowRequestsSent(
    userId: string,
    onUpdate: (ids: string[]) => void,
    onError?: (error: Error) => void
  ) {
    const requestsQuery = firestoreQuery(
      collectionGroup(db, "followRequests"),
      where("fromUserId", "==", userId)
    );
    return onSnapshot(
      requestsQuery,
      (snap) => onUpdate(snap.docs.map((entry) => entry.ref.parent.parent?.id).filter((id): id is string => !!id)),
      (error: any) => {
        console.error("Follow request listener error:", error);
        onError?.(error as Error);
      }
    );
  },

  listenToFollowRequestsReceived(
    userId: string,
    onUpdate: (requests: (Record<string, any> & { id: string })[]) => void,
    onError?: (error: Error) => void
  ) {
    return onSnapshot(
      collection(db, "users", userId, "followRequests"),
      (snap) => onUpdate(snap.docs.map((entry) => ({ id: entry.id, ...entry.data() }))),
      (error: any) => {
        console.error("Received follow requests listener error:", error);
        onError?.(error as Error);
      }
    );
  },

  async fetchMutualFriends(
    followingIds: string[],
    followerIds: string[],
    cache: Map<string, UserProfile>
  ): Promise<UserProfile[]> {
    const mutualIds = followingIds.filter((id) => followerIds.includes(id));

    if (mutualIds.length === 0) return [];

    const toFetch = mutualIds.filter((id) => !cache.has(id));

    if (toFetch.length > 0) {
      try {
        const snaps = await Promise.all(
          toFetch.map((id) => getDoc(doc(db, "publicProfiles", id)))
        );
        snaps.forEach((snap, idx) => {
          if (snap.exists()) {
            const data = { id: snap.id, ...snap.data() } as UserProfile;
            cache.set(toFetch[idx], data);
          }
        });
      } catch (error) {
        console.error("Error fetching mutual friends:", error);
      }
    }

    return mutualIds
      .map((id) => {
        const user = cache.get(id);
        // Older cache entries may not carry their Firestore document ID.
        return user ? ({ ...user, id } as UserProfile) : null;
      })
      .filter((user): user is UserProfile => user !== null);
  },

  async searchUsers(
    searchQuery: string,
    userId: string,
    limit_: number = 20
  ): Promise<UserProfile[]> {
    const q = searchQuery.trim().replace(/^@/, "").toLowerCase();
    if (q.length < 2) return [];

    const results = new Map<string, UserProfile>();
    try {
      const usernameIndex = await getDoc(doc(db, "usernames", q));
      const indexedUserId = usernameIndex.exists() ? usernameIndex.data().uid : undefined;
      if (indexedUserId && indexedUserId !== userId) {
        const userDoc = await getDoc(doc(db, "publicProfiles", indexedUserId));
        if (userDoc.exists()) {
          const data = userDoc.data();
          const indexedUsername = String(data.username || data.handle || "").replace(/^@/, "").toLowerCase();
          // Ignore stale username-registry entries left by older profile edits.
          if (indexedUsername === q) results.set(userDoc.id, { id: userDoc.id, ...data } as UserProfile);
        }
      }
    } catch (error) {
      console.warn("Exact username lookup failed:", error);
    }
    const terms = q.split(/[^a-z0-9_]+/).filter(Boolean);
    const addMatches = (docs: any[]) => {
      for (const userDoc of docs) {
        if (userDoc.id === userId) continue;
        const data = userDoc.data();
        const username = String(data.username || data.handle || "").replace(/^@/, "").toLowerCase();
        const displayName = String(data.displayName || [data.firstName, data.lastName].filter(Boolean).join(" ") || "").toLowerCase();
        const searchKeywords = Array.isArray(data.searchKeywords)
          ? data.searchKeywords.map((keyword: unknown) => String(keyword).toLowerCase())
          : [];
        const words = `${username} ${displayName}`.split(/[^a-z0-9_]+/).filter(Boolean);
        const matchesEveryTerm = terms.every((term) =>
          words.some((word) => word.startsWith(term)) || searchKeywords.includes(term)
        );
        if (matchesEveryTerm) {
          results.set(userDoc.id, { id: userDoc.id, ...data } as UserProfile);
        }
      }
    };

    // Try both current normalized fields and the legacy username field independently.
    const searches = await Promise.allSettled([
      getDocs(firestoreQuery(collection(db, "publicProfiles"), where("usernameLower", ">=", q), where("usernameLower", "<", q + "\uf8ff"), limit(limit_))),
      getDocs(firestoreQuery(collection(db, "publicProfiles"), where("username", ">=", q), where("username", "<", q + "\uf8ff"), limit(limit_))),
      getDocs(firestoreQuery(collection(db, "publicProfiles"), where("displayNameLower", ">=", q), where("displayNameLower", "<", q + "\uf8ff"), limit(limit_))),
      ...terms.map((term) => getDocs(firestoreQuery(
        collection(db, "publicProfiles"), where("searchKeywords", "array-contains", term), limit(limit_)
      ))),
    ]);
    for (const search of searches) {
      if (search.status === "fulfilled") addMatches(search.value.docs);
      else console.warn("A social search index could not be queried:", search.reason);
    }

    return [...results.values()].slice(0, limit_);
  },

  async fetchSuggestions(
    userId: string,
    limit_: number = 30
  ): Promise<UserProfile[]> {
    try {
      const q = firestoreQuery(collection(db, "publicProfiles"), limit(limit_));
      const snap = await getDocs(q);
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as UserProfile))
        .filter((u) => u.id !== userId);
    } catch (error) {
      console.error("Error fetching suggestions:", error);
      return [];
    }
  },

  async followUser(userId: string, targetId: string): Promise<void> {
    try {
      await setFollowStatus(userId, targetId, true);
    } catch (error) {
      console.error("Follow error:", error);
      throw error;
    }
  },

  async unfollowUser(userId: string, targetId: string): Promise<void> {
    try {
      await setFollowStatus(userId, targetId, false);
    } catch (error) {
      console.error("Unfollow error:", error);
      throw error;
    }
  },
};

/**
 * ==================== GROUPS SERVICE ====================
 */
export const groupsService = {
  listenToUserGroups(
    userId: string,
    onUpdate: (groups: GroupWeave[]) => void,
    onError?: (error: Error) => void
  ) {
    const q = firestoreQuery(
      collection(db, "groups"),
      where("members", "array-contains", userId),
      limit(100)
    );

    return onSnapshot(
      q,
      (snap) => {
        const groups = snap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        } as GroupWeave));
        onUpdate(groups);
      },
      (error: any) => {
        console.error("Groups listener error:", error);
        onError?.(error as Error);
      }
    );
  },

  listenToPublicGroups(
    userId: string,
    onUpdate: (groups: GroupWeave[]) => void,
    onError?: (error: Error) => void
  ) {
    const q = firestoreQuery(
      collection(db, "groups"),
      where("privacy", "==", "public"),
      limit(20)
    );

    return onSnapshot(
      q,
      (snap) => {
        const groups = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as GroupWeave))
          .filter((g) => !g.members?.includes(userId));
        onUpdate(groups);
      },
      (error: any) => {
        console.error("Public groups listener error:", error);
        onError?.(error as Error);
      }
    );
  },

  async createGroup(
    userId: string,
    name: string,
    topic: string,
    isPrivate: boolean,
    educationEnabled = false,
    description = ""
  ): Promise<string> {
    try {
      const groupRef = doc(collection(db, "groups"));
      const inviteCode = isPrivate ? groupRef.id.toUpperCase() : null;
      const batch = writeBatch(db);
      batch.set(groupRef, {
        name: name.trim(),
        type: educationEnabled ? "study" : "discussion",
        topic: topic.trim(),
        ...(educationEnabled ? { educationEnabled: true, educationOfficial: false, description: description.trim() } : {}),
        privacy: isPrivate ? "private" : "public",
        inviteCode,
        createdBy: userId,
        members: [userId],
        createdAt: serverTimestamp(),
        lastActivity: serverTimestamp(),
      });
      if (inviteCode) {
        batch.set(doc(db, "groupInvites", inviteCode), {
          groupId: groupRef.id,
          createdBy: userId,
          active: true,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return groupRef.id;
    } catch (error) {
      console.error("Create group error:", error);
      throw error;
    }
  },

  async joinGroup(groupId: string, userId: string): Promise<void> {
    try {
      if (!userId || auth.currentUser?.uid !== userId) {
        throw new Error("Sign in to join this group.");
      }
      await runTransaction(db, async (transaction) => {
        const groupRef = doc(db, "groups", groupId);
        const groupSnapshot = await transaction.get(groupRef);
        if (!groupSnapshot.exists()) throw new Error("This group no longer exists.");
        const group = groupSnapshot.data();
        const privacy = group.privacy || group.visibility || "public";
        if (privacy !== "public") throw new Error("This is a private group.");
        if ((group.members || []).includes(userId)) return;
        transaction.update(groupRef, {
          members: arrayUnion(userId),
          lastActivity: serverTimestamp(),
        });
      });
    } catch (error) {
      console.error("Join group error:", error);
      throw error;
    }
  },

  async joinPrivateGroupByCode(code: string, userId: string): Promise<string> {
    if (!userId || auth.currentUser?.uid !== userId) {
      throw new Error("Sign in to join a group.");
    }
    const normalizedCode = code.trim().toUpperCase();
    if (!normalizedCode) throw new Error("Enter a group invite code.");
    const inviteSnapshot = await getDoc(doc(db, "groupInvites", normalizedCode));
    if (!inviteSnapshot.exists() || inviteSnapshot.data().active !== true) {
      throw new Error("That invite code is invalid or expired.");
    }
    const groupId = inviteSnapshot.data().groupId as string | undefined;
    if (!groupId) throw new Error("That invite code is invalid.");
    await updateDoc(doc(db, "groups", groupId), {
      members: arrayUnion(userId),
      lastActivity: serverTimestamp(),
      inviteCodeUsed: normalizedCode,
    });
    return groupId;
  },

  async ensurePrivateInviteCode(groupId: string, userId: string): Promise<string> {
    if (!userId || auth.currentUser?.uid !== userId) {
      throw new Error("Sign in to manage this invite code.");
    }
    const groupRef = doc(db, "groups", groupId);
    const groupSnapshot = await getDoc(groupRef);
    if (!groupSnapshot.exists()) throw new Error("This group no longer exists.");
    const group = groupSnapshot.data();
    if (group.createdBy !== userId || group.privacy !== "private") {
      throw new Error("Only the owner can manage this private group invite.");
    }
    if (typeof group.inviteCode === "string" && group.inviteCode) return group.inviteCode;

    const inviteCode = doc(collection(db, "groupInvites")).id.toUpperCase();
    const batch = writeBatch(db);
    batch.update(groupRef, { inviteCode });
    batch.set(doc(db, "groupInvites", inviteCode), {
      groupId,
      createdBy: userId,
      active: true,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return inviteCode;
  },

  async leaveGroup(groupId: string, userId: string): Promise<void> {
    try {
      if (!userId || auth.currentUser?.uid !== userId) {
        throw new Error("Sign in to leave this group.");
      }
      await updateDoc(doc(db, "groups", groupId), {
        members: arrayRemove(userId),
        lastActivity: serverTimestamp(),
      });
    } catch (error) {
      console.error("Leave group error:", error);
      throw error;
    }
  },
};

/**
 * ==================== NOTIFICATIONS SERVICE ====================
 */
export const notificationsService = {
  listenToNotifications(
    userId: string,
    onUpdate: (notifications: Notification[]) => void,
    onError?: (error: Error) => void
  ) {
    const q = firestoreQuery(
      collection(db, "users", userId, "notifications"),
      orderBy("createdAt", "desc"),
      limit(50)
    );

    return onSnapshot(
      q,
      (snap) => {
        const notifs = snap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        } as Notification));
        onUpdate(notifs);
      },
      (error: any) => {
        console.error("Notifications listener error:", error);
        onError?.(error as Error);
      }
    );
  },

  async markAllAsRead(userId: string): Promise<void> {
    try {
      const q = firestoreQuery(
        collection(db, "users", userId, "notifications"),
        where("read", "==", false)
      );
      const snap = await getDocs(q);

      await Promise.all(snap.docs.map((d) => updateDoc(d.ref, { read: true })));

      await updateDoc(doc(db, "users", userId), { hasUnread: false });
    } catch (error) {
      console.error("Mark notifications read error:", error);
      throw error;
    }
  },

  async markAsRead(userId: string, notificationId: string): Promise<void> {
    try {
      await updateDoc(
        doc(db, "users", userId, "notifications", notificationId),
        { read: true }
      );
    } catch (error) {
      console.error("Mark notification read error:", error);
      throw error;
    }
  },
};
