import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";

/** Fields approved for profile discovery and public profile cards. */
const PUBLIC_PROFILE_FIELDS = [
  "username",
  "usernameLower",
  "handle",
  "displayName",
  "displayNameLower",
  "searchKeywords",
  "bio",
  "website",
  "profilePic",
  "photoURL",
  "photo",
  "coverPic",
  "privateAccount",
  "showActivity",
  "isOnline",
  "isAuthor",
  "isVerified",
  "weaveCount",
  "booksPublished",
  "articlesPublished",
  "researchPublished",
  "publishedWorksCount",
  "authorTier",
  "authorBadgeLabel",
  "createdAt",
] as const;

export function buildPublicProfile(uid: string, source: Record<string, any>) {
  const profile: Record<string, any> = { uid };
  for (const field of PUBLIC_PROFILE_FIELDS) {
    if (source[field] !== undefined) profile[field] = source[field];
  }
  if (!profile.displayName) {
    profile.displayName = getDisplayName(source);
  }
  if (!profile.displayNameLower && profile.displayName) {
    profile.displayNameLower = String(profile.displayName).toLowerCase();
  }
  if (hasPublicSearchIdentity(source)) {
    profile.searchKeywords = buildSearchKeywords({ ...source, ...profile });
  }
  return profile;
}

function hasPublicSearchIdentity(source: Record<string, any>) {
  return ["username", "usernameLower", "handle", "displayName", "displayNameLower", "firstName", "lastName", "fullName"]
    .some((field) => source[field] !== undefined);
}

function getDisplayName(source: Record<string, any>) {
  return source.displayName
    || [source.firstName, source.lastName].filter((value) => typeof value === "string" && value.trim()).join(" ")
    || source.fullName
    || source.username
    || (hasPublicSearchIdentity(source) ? "Writha reader" : undefined);
}

function buildSearchKeywords(source: Record<string, any>): string[] {
  const identity = [
    source.usernameLower, source.username, source.handle,
    source.displayNameLower, source.displayName, source.fullName,
    source.firstName, source.lastName,
  ].filter((value) => typeof value === "string").join(" ");
  const words = identity.toLowerCase().replace(/^@/gm, "").split(/[^a-z0-9_]+/).filter(Boolean);
  const prefixes = new Set<string>();
  for (const word of words) {
    for (let length = 2; length <= Math.min(word.length, 32); length++) {
      prefixes.add(word.slice(0, length));
    }
  }
  return [...prefixes];
}

function buildEditablePublicProfile(uid: string, source: Record<string, any>) {
  const profile: Record<string, any> = { uid };
  const editableFields = [
    "username", "usernameLower", "handle", "displayName", "displayNameLower",
    "searchKeywords",
    "bio", "website", "profilePic", "photoURL", "photo", "coverPic",
    "privateAccount", "showActivity", "isOnline", "createdAt",
  ] as const;
  for (const field of editableFields) {
    if (source[field] !== undefined) profile[field] = source[field];
  }
  if (!profile.displayName) {
    profile.displayName = getDisplayName(source);
  }
  if (!profile.displayNameLower && profile.displayName) {
    profile.displayNameLower = String(profile.displayName).toLowerCase();
  }
  if (hasPublicSearchIdentity(source)) {
    profile.searchKeywords = buildSearchKeywords({ ...source, ...profile });
  }
  return profile;
}

/** Backfill a signed-in user's safe profile projection without exposing private fields. */
export async function ensureOwnPublicProfile(uid: string): Promise<void> {
  if (auth.currentUser?.uid !== uid) return;
  const privateSnapshot = await getDoc(doc(db, "users", uid));
  if (!privateSnapshot.exists()) return;

  const publicRef = doc(db, "publicProfiles", uid);
  await setDoc(publicRef, {
    ...buildEditablePublicProfile(uid, privateSnapshot.data()),
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

/** Refresh the safe projection after the account owner edits their profile. */
export async function syncOwnPublicProfile(uid: string): Promise<void> {
  if (auth.currentUser?.uid !== uid) return;
  const privateSnapshot = await getDoc(doc(db, "users", uid));
  if (!privateSnapshot.exists()) return;
  await setDoc(doc(db, "publicProfiles", uid), {
    ...buildEditablePublicProfile(uid, privateSnapshot.data()),
    updatedAt: serverTimestamp(),
  }, { merge: true });
}
