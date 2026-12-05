import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "./firebase";
import { acceptFollowRequest, setFollowStatus } from "./follow";

/** Legacy type retained for imports while Writha uses following/followers as its source of truth. */
export interface FriendRequest {
  fromId: string;
  fromName: string;
  status: "pending" | "accepted";
  sentAt: any;
}

/** A legacy friend request now maps to Writha's single follow-request system. */
export async function sendFriendRequest(targetUserId: string) {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in before following someone.");
  if (!targetUserId || user.uid === targetUserId) throw new Error("You cannot follow yourself.");
  return setFollowStatus(user.uid, targetUserId, true);
}

/** Accept an incoming private-account request using the canonical relationship records. */
export async function acceptFriendRequest(requestingUserId: string) {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in before accepting a follow request.");
  return acceptFollowRequest(user.uid, requestingUserId);
}

/** Messaging is available to any registered account; private-account requests remain in the inbox. */
export async function checkChatPermission(targetUserId: string): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !targetUserId || user.uid === targetUserId) return false;
  const profile = await getDoc(doc(db, "publicProfiles", targetUserId));
  return profile.exists();
}
