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
  "bio", "website", "profilePic", "photoURL", "photo", "coverPic",
  "privateAccount", "showActivity", "isOnline", "isAuthor", "isVerified",
  "weaveCount", "booksPublished", "researchPublished", "createdAt",
];

function toPublicProfile(uid, source) {
  const publicProfile = { uid };
  for (const field of allowedFields) {
    if (source[field] !== undefined) publicProfile[field] = source[field];
  }
  if (!publicProfile.displayName) publicProfile.displayName = publicProfile.username || "Writha reader";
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
      for (const userDoc of snapshot.docs) {
        batch.set(db.collection("publicProfiles").doc(userDoc.id), toPublicProfile(userDoc.id, userDoc.data()));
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
