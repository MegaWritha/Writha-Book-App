import { auth, db } from "./firebase";
import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";

/** Keep both sides of a follow relationship in sync as one Firestore write. */
export async function setFollowStatus(
  currentUserId: string,
  targetUserId: string,
  shouldFollow: boolean
): Promise<void> {
  if (!currentUserId || !targetUserId || currentUserId === targetUserId) return;
  if (auth.currentUser?.uid !== currentUserId) {
    throw new Error("You must be signed in to change your follow status.");
  }

  const followingRef = doc(db, "users", currentUserId, "following", targetUserId);
  const followerRef = doc(db, "users", targetUserId, "followers", currentUserId);
  const notificationRef = doc(collection(db, "users", targetUserId, "notifications"));
  const profileRef = doc(db, "users", currentUserId);
  const targetProfileRef = doc(db, "publicProfiles", targetUserId);
  const requestRef = doc(db, "users", targetUserId, "followRequests", currentUserId);
  let notificationToSend: { ref: any; data: Record<string, any> } | null = null;
  let notificationToCancel: string | null = null;

  await runTransaction(db, async (transaction) => {
    notificationToSend = null;
    notificationToCancel = null;
    const following = await transaction.get(followingRef);
    const follower = await transaction.get(followerRef);
    const request = await transaction.get(requestRef);
    const targetProfile = shouldFollow ? await transaction.get(targetProfileRef) : null;
    const profileSnapshot = shouldFollow ? await transaction.get(profileRef) : null;
    const relationshipExists = following.exists() || follower.exists();
    if (shouldFollow && following.exists() && follower.exists()) return;
    if (!shouldFollow && !relationshipExists && !request.exists()) return;

    if (shouldFollow) {
      if (!targetProfile?.exists()) {
        throw new Error("This account is no longer available to follow.");
      }
      const isNewFollow = !following.exists();
      const profile = profileSnapshot?.data() || {};
      const fromUsername = profile.username || profile.displayName || profile.fullName || auth.currentUser?.displayName || "A reader";
      if (targetProfile?.data()?.privateAccount === true) {
        if (request.exists()) return;
        const requestNotificationRef = doc(collection(db, "users", targetUserId, "notifications"));
        const requestedAt = serverTimestamp();
        transaction.set(requestRef, {
          fromUserId: currentUserId,
          fromUsername,
          fromImage: profile.profilePic || profile.photoURL || profile.avatar || auth.currentUser?.photoURL || "",
          createdAt: requestedAt,
          notificationId: requestNotificationRef.id,
        });
        notificationToSend = { ref: requestNotificationRef, data: {
          type: "follow_request",
          requestStatus: "pending",
          fromId: currentUserId,
          fromUserId: currentUserId,
          fromUsername,
          fromImage: profile.profilePic || profile.photoURL || profile.avatar || auth.currentUser?.photoURL || "",
          message: `${fromUsername} requested to follow you.`,
          read: false,
          createdAt: requestedAt,
          timestamp: requestedAt,
        } };
        return;
      }
      if (request.exists()) {
        transaction.delete(requestRef);
        const oldNotificationId = request.data()?.notificationId;
        if (oldNotificationId) notificationToCancel = oldNotificationId;
      }
      const followedAt = serverTimestamp();
      transaction.set(followingRef, { uid: targetUserId, followedAt });
      transaction.set(followerRef, { uid: currentUserId, followedAt });
      if (isNewFollow) {
        notificationToSend = { ref: notificationRef, data: {
          type: "follow",
          fromId: currentUserId,
          fromUserId: currentUserId,
          fromUsername,
          fromImage: profile.photoURL || profile.avatar || auth.currentUser?.photoURL || "",
          message: `${fromUsername} started following you on Writha.`,
          read: false,
          createdAt: followedAt,
          timestamp: followedAt,
        } };
      }
    } else {
      if (following.exists()) transaction.delete(followingRef);
      if (follower.exists()) transaction.delete(followerRef);
      if (request.exists()) {
        transaction.delete(requestRef);
        const oldNotificationId = request.data()?.notificationId;
        if (oldNotificationId) notificationToCancel = oldNotificationId;
      }
    }
  });

  // Follow state is the source of truth; optional notification preferences must
  // not roll back or block a relationship change.
  if (notificationToCancel) {
    try {
      await updateDoc(doc(db, "users", targetUserId, "notifications", notificationToCancel), {
        read: true,
        requestStatus: "cancelled",
      });
    } catch (error) {
      console.warn("Follow request changed, but its notification could not be updated:", error);
    }
  }
  const pendingNotification = notificationToSend as { ref: any; data: Record<string, any> } | null;
  if (pendingNotification) {
    try {
      await setDoc(pendingNotification.ref, pendingNotification.data);
    } catch (error) {
      console.warn("Follow changed, but its notification could not be delivered:", error);
    }
  }
}

export async function acceptFollowRequest(recipientId: string, requesterId: string): Promise<void> {
  if (!recipientId || !requesterId || auth.currentUser?.uid !== recipientId) {
    throw new Error("Sign in to manage this follow request.");
  }
  const requestRef = doc(db, "users", recipientId, "followRequests", requesterId);
  const requesterFollowingRef = doc(db, "users", requesterId, "following", recipientId);
  const followerRef = doc(db, "users", recipientId, "followers", requesterId);
  const profileRef = doc(db, "users", recipientId);
  const acceptedNotificationRef = doc(collection(db, "users", requesterId, "notifications"));
  let requestNotificationId: string | undefined;
  let acceptedNotification: Record<string, any> | null = null;

  await runTransaction(db, async (transaction) => {
    requestNotificationId = undefined;
    acceptedNotification = null;
    const request = await transaction.get(requestRef);
    if (!request.exists()) return;
    const profileSnapshot = await transaction.get(profileRef);
    const profile = profileSnapshot.data() || {};
    const name = profile.fullName || profile.displayName || profile.username || auth.currentUser?.displayName || "A reader";
    requestNotificationId = request.data().notificationId;
    const followedAt = serverTimestamp();
    transaction.set(requesterFollowingRef, { uid: recipientId, followedAt });
    transaction.set(followerRef, { uid: requesterId, followedAt });
    transaction.delete(requestRef);
    acceptedNotification = {
      type: "follow_request_accepted",
      fromId: recipientId,
      fromUserId: recipientId,
      fromUsername: name,
      message: `${name} accepted your follow request.`,
      read: false,
      createdAt: serverTimestamp(),
    };
  });

  if (requestNotificationId) {
    try {
      await updateDoc(doc(db, "users", recipientId, "notifications", requestNotificationId), {
        read: true,
        requestStatus: "accepted",
      });
    } catch (error) {
      console.warn("Follow was accepted, but its request notification could not be updated:", error);
    }
  }
  if (acceptedNotification) {
    try {
      await setDoc(acceptedNotificationRef, acceptedNotification);
    } catch (error) {
      console.warn("Follow request was accepted, but its notification could not be delivered:", error);
    }
  }
}

export async function declineFollowRequest(recipientId: string, requesterId: string): Promise<void> {
  if (!recipientId || !requesterId || auth.currentUser?.uid !== recipientId) {
    throw new Error("Sign in to manage this follow request.");
  }
  const requestRef = doc(db, "users", recipientId, "followRequests", requesterId);
  let requestNotificationId: string | undefined;
  await runTransaction(db, async (transaction) => {
    const request = await transaction.get(requestRef);
    if (!request.exists()) return;
    requestNotificationId = request.data().notificationId;
    transaction.delete(requestRef);
  });
  if (requestNotificationId) {
    try {
      await updateDoc(doc(db, "users", recipientId, "notifications", requestNotificationId), {
        read: true,
        requestStatus: "declined",
      });
    } catch (error) {
      console.warn("Follow request was declined, but its notification could not be updated:", error);
    }
  }
}

export async function toggleFollow(
  targetUserId: string,
  isCurrentlyFollowing: boolean
): Promise<void> {
  const currentUserId = auth.currentUser?.uid;
  if (!currentUserId) return;
  return setFollowStatus(currentUserId, targetUserId, !isCurrentlyFollowing);
}
