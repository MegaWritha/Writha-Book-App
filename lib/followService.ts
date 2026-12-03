import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { setFollowStatus } from "@/lib/follow";

export async function followUser(currentId: string, targetId: string) {
  return setFollowStatus(currentId, targetId, true);
}

export async function unfollowUser(currentId: string, targetId: string) {
  return setFollowStatus(currentId, targetId, false);
}

export async function getFollowers(uid: string) {
  const snap = await getDocs(collection(db, "users", uid, "followers"));
  return snap.docs.map((entry) => entry.id);
}

export async function getFollowing(uid: string) {
  const snap = await getDocs(collection(db, "users", uid, "following"));
  return snap.docs.map((entry) => entry.id);
}
