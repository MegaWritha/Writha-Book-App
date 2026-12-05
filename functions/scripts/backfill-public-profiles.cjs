const { applicationDefault, initializeApp } = require("firebase-admin/app");
const { FieldPath, getFirestore } = require("firebase-admin/firestore");

const projectId = process.argv.find((arg) => !arg.startsWith("-") && arg !== process.argv[0] && arg !== process.argv[1])
  || process.env.GCLOUD_PROJECT
  || process.env.GOOGLE_CLOUD_PROJECT;
const apply = process.argv.includes("--apply");

if (!projectId) {
  console.error("Usage: node scripts/backfill-public-profiles.cjs <firebase-project-id> [--apply]");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

const allowedFields = [
  "username", "usernameLower", "handle", "displayName", "displayNameLower",
  "searchKeywords", "bio", "website", "profilePic", "photoURL", "photo", "coverPic",
  "privateAccount", "showActivity", "isOnline", "isAuthor", "isVerified",
  "weaveCount", "booksPublished", "articlesPublished", "researchPublished",
  "publishedWorksCount", "authorTier", "authorBadgeLabel", "createdAt",
];
const preserveCurrentFields = new Set([
  "isOnline", "isAuthor", "isVerified", "weaveCount", "booksPublished",
  "articlesPublished", "researchPublished", "publishedWorksCount",
  "authorTier", "authorBadgeLabel", "createdAt",
]);

function buildSearchKeywords(source) {
  const identity = [
    source.usernameLower, source.username, source.handle,
    source.displayNameLower, source.displayName, source.fullName,
    source.firstName, source.lastName,
  ].filter((value) => typeof value === "string").join(" ");
  const words = identity.toLowerCase().replace(/^@/gm, "").split(/[^a-z0-9_]+/).filter(Boolean);
  return [...new Set(words.flatMap((word) =>
    Array.from({ length: Math.min(word.length, 32) - 1 }, (_, index) => word.slice(0, index + 2))
  ))];
}

function toPublicProfile(uid, source, existing = {}) {
  const publicProfile = { uid };
  for (const field of allowedFields) {
    if (preserveCurrentFields.has(field) && existing[field] !== undefined) {
      publicProfile[field] = existing[field];
    } else if (source[field] !== undefined) {
      publicProfile[field] = source[field];
    }
  }
  if (!publicProfile.displayName) {
    publicProfile.displayName = [source.firstName, source.lastName].filter((value) => typeof value === "string" && value.trim()).join(" ")
      || source.fullName
      || publicProfile.username
      || "Writha reader";
  }
  if (!publicProfile.displayNameLower) publicProfile.displayNameLower = publicProfile.displayName.toLowerCase();
  publicProfile.searchKeywords = buildSearchKeywords(source);
  return publicProfile;
}

async function main() {
  if (!apply) console.log("Dry run only. Add --apply to write publicProfiles documents.");
  let lastId = null;
  let total = 0;

  while (true) {
    let query = db.collection("users").orderBy(FieldPath.documentId()).limit(300);
    if (lastId) query = query.startAfter(lastId);
    const snapshot = await query.get();
    if (snapshot.empty) break;

    if (apply) {
      const batch = db.batch();
      const profileRefs = snapshot.docs.map((userDoc) => db.collection("publicProfiles").doc(userDoc.id));
      const existingProfiles = await db.getAll(...profileRefs);
      for (let index = 0; index < snapshot.docs.length; index++) {
        const userDoc = snapshot.docs[index];
        batch.set(profileRefs[index], toPublicProfile(userDoc.id, userDoc.data(), existingProfiles[index].data() || {}), { merge: true });
      }
      await batch.commit();
    }

    total += snapshot.size;
    lastId = snapshot.docs[snapshot.docs.length - 1].id;
    console.log(`${apply ? "Prepared" : "Would prepare"} ${total} profiles`);
    if (snapshot.size < 300) break;
  }

  console.log(`${apply ? "Backfilled" : "Dry run found"} ${total} user profiles for ${projectId}.`);
}

main().catch((error) => {
  console.error("Public profile backfill failed:", error.message);
  process.exitCode = 1;
});
