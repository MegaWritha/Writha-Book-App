// 🔥 FULL STABLE SUBMISSIONS SERVICE — SYSTEM CONTRACT
import { db, auth } from "@/lib/firebase";
import { 
  collection, doc, getDoc, setDoc, updateDoc, 
  serverTimestamp, writeBatch, increment 
} from "firebase/firestore";
import { getAuthorBadgeForCount } from "@/lib/authorBadge";

export type SubmissionType = "BOOK" | "RESEARCH" | "WEAVE" | "DISCUSSION" | "GROUP_WEAVE";

export interface SubmissionPayload {
  title: string;
  content: any; // Can be text, JSON from editor, or file URL
  type: SubmissionType;
  refDraftId?: string; // If submitting from an existing draft
  isWebIndexable?: boolean;
}

/**
 * USER ACTION: Submit content to the Gatekeeper
 */
export const submitToGatekeeper = async (payload: SubmissionPayload) => {
  const user = auth.currentUser;
  if (!user) throw new Error("Authentication required.");

  // 1. Verify Identity Contract (Real Name)
  const userRef = doc(db, "users", user.uid);
  const userSnap = await getDoc(userRef);
  
  if (!userSnap.exists()) throw new Error("User profile corrupted or missing.");
  const userData = userSnap.data();

  // 2. Create Pending Document
  const submissionRef = doc(collection(db, "submissions"));
  
  await setDoc(submissionRef, {
    id: submissionRef.id,
    authorId: user.uid,
    authorName: userData.fullName, // Enforced Legal Name
    type: payload.type,
    title: payload.title,
    content: payload.content,
    refDraftId: payload.refDraftId || null,
    
    // Safety & State Contract
    isWebIndexable: payload.isWebIndexable || false,
    legalAffirmation: true,
    status: "pending",
    
    // Timestamps & Metrics
    commentCount: 0,
    likeCount: 0,
    viewCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return submissionRef.id;
};

/**
 * ADMIN ACTION: Approve a submission and route it to the correct public collection.
 * This uses a Batch Write to guarantee data integrity.
 */
export const approveSubmission = async (submissionId: string, authorId: string, type: SubmissionType) => {
  const batch = writeBatch(db);
  
  // References
  const submissionRef = doc(db, "submissions", submissionId);
  const userRef = doc(db, "publicProfiles", authorId);
  
  // Determine Destination Collection based on Type
  let destinationCollection = "feed"; // Default fallback
  if (type === "BOOK") destinationCollection = "books";
  if (type === "RESEARCH") destinationCollection = "publications";
  if (type === "WEAVE") destinationCollection = "weaves";
  if (type === "GROUP_WEAVE") destinationCollection = "groupWeaves";

  const publishedRef = doc(db, destinationCollection, submissionId);
  const submissionSnap = await getDoc(submissionRef);
  
  if (!submissionSnap.exists()) throw new Error("Submission not found.");
  const submissionData = submissionSnap.data();
  const publicProfileSnap = await getDoc(userRef);
  const publicProfile = publicProfileSnap.data() || {};

  // 1. Copy data to Public Collection
  batch.set(publishedRef, {
    ...submissionData,
    status: "approved",
    publishedAt: serverTimestamp(),
  });

  // 2. Mark Submission as Approved
  batch.update(submissionRef, { 
    status: "approved",
    updatedAt: serverTimestamp() 
  });

  // 3. Update User Counters Atomically (Author Badge Logic)
  const booksPublished = Number(publicProfile.booksPublished || 0) + (type === "BOOK" ? 1 : 0);
  const articlesPublished = Number(publicProfile.articlesPublished || 0);
  const researchPublished = Number(publicProfile.researchPublished || 0) + (type === "RESEARCH" ? 1 : 0);
  const existingPublishedCount = Number(publicProfile.publishedWorksCount)
    || Number(publicProfile.booksPublished || 0) + Number(publicProfile.articlesPublished || 0) + Number(publicProfile.researchPublished || 0);
  const publishedWorksCount = existingPublishedCount + ((type === "BOOK" || type === "RESEARCH") ? 1 : 0);
  const badge = getAuthorBadgeForCount(publishedWorksCount);
  const userUpdates: any = {
    booksPublished,
    articlesPublished,
    researchPublished,
    publishedWorksCount,
    isAuthor: publishedWorksCount > 0,
    authorTier: badge?.tier || "",
    authorBadgeLabel: badge?.label || "",
    updatedAt: serverTimestamp(),
  };
  if (type === "WEAVE" || type === "GROUP_WEAVE") {
    userUpdates.weaveCount = increment(1);
  }

  batch.update(userRef, userUpdates);

  // 4. Commit all changes simultaneously
  await batch.commit();
};

/**
 * ADMIN ACTION: Reject a submission with a reason.
 */
export const rejectSubmission = async (submissionId: string, reason: string) => {
  const submissionRef = doc(db, "submissions", submissionId);
  await updateDoc(submissionRef, {
    status: "rejected",
    rejectionReason: reason,
    updatedAt: serverTimestamp()
  });
};
