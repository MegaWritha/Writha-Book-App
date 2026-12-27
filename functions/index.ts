import * as admin from "firebase-admin";
let extractTextFromDocx: (buffer: Buffer) => Promise<string>;
try {
  extractTextFromDocx = require("./extractText").extractTextFromDocx;
} catch {
    extractTextFromDocx = async (buffer: Buffer) => buffer.toString("utf8");
}

admin.initializeApp();

const db      = admin.firestore();
const storage = admin.storage();

// Lazy import functions to avoid type errors
const getFunctions = () => require("firebase-functions");

// ── MANUSCRIPT PROCESSOR ─────────────────────────────────────────────────
export const processManuscript = getFunctions().storage
  .object()
  .onFinalize(async (object: any) => {

    const filePath    = object.name || "";
    if (!filePath.startsWith("manuscripts/")) return null;

    const pathParts = filePath.split("/");
    if (pathParts.length < 3) return null;

    const uid      = pathParts[1];
    const bookId   = object.metadata?.bookId || (pathParts.length >= 4 ? pathParts[2] : null);
    const fileName = pathParts[pathParts.length - 1];
    const ext      = fileName.split(".").pop()?.toLowerCase() ?? "";

    console.log(`Processing: ${filePath} for user: ${uid}`);

    try {
      const bucket   = storage.bucket(object.bucket);
      const file     = bucket.file(filePath);
      const [buffer] = await file.download();

      let rawText = "";

      if (ext === "txt") {
        rawText = buffer.toString("utf8");

      } else if (ext === "docx") {
        rawText = await extractTextFromDocx(buffer);

      } else if (ext === "pdf") {
        const pdfParse = require("pdf-parse");
        const pdfData  = await pdfParse(buffer);
        rawText        = pdfData.text;

      } else {
        console.log(`Unsupported file type: ${ext}`);
        return null;
      }

      const cleanedText  = cleanText(rawText);
      const words        = cleanedText.trim().split(/\s+/).filter(Boolean);
      const wordCount    = words.length;
      const chapterCount = countChapters(cleanedText);
      const pageCount    = Math.ceil(wordCount / 250);
      const readingTime  = formatReadingTime(wordCount);

      const targetRef = bookId ? db.collection("books").doc(bookId) : null;
      const targetSnap = targetRef ? await targetRef.get() : null;
      if (targetSnap?.exists && targetSnap.data()?.authorId !== uid) {
        throw new Error("The manuscript storage path does not match the book owner.");
      }
      const legacyBooks = !targetSnap?.exists
        ? await db.collection("books").where("authorId", "==", uid).limit(50).get()
        : null;
      const legacyDraft = legacyBooks?.docs.find((candidate: any) => {
        const data = candidate.data();
        return (data.status === "processing" || data.manuscriptProcessingStatus === "processing")
          && (!data.fileName || data.fileName === fileName);
      });
      const draftRef = targetSnap?.exists ? targetRef : (legacyDraft?.ref || null);

      if (!draftRef) {
        await db.collection("manuscripts_processed").add({
          uid,
          fileName,
          content:     cleanedText,
          wordCount,
          chapterCount,
          pageCount,
          readingTime,
          processedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return null;
      }

      await draftRef.update({
        content:     cleanedText,
        manuscriptMode: "full",
        chapters:    [],
        wordCount,
        chapterCount,
        pageCount,
        readingTime,
        status:      "draft",
        manuscriptProcessingStatus: "ready",
        processedAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      // Notify user
      const userSnap = await db.collection("users").doc(uid).get();
      if (userSnap.exists) {
        const userData = userSnap.data();
        if (userData?.fcmToken) {
          await admin.messaging().send({
            token: userData.fcmToken,
            notification: {
              title: "Manuscript Ready! 📚",
              body:  `Your manuscript has been processed — ${wordCount.toLocaleString()} words, ${chapterCount} chapters.`,
            },
            data: { type: "manuscript_ready", bookId: draftRef.id },
          });
        }
      }

      return null;

    } catch (error) {
      console.error("Error processing manuscript:", error);
      try {
        const bookId = object.metadata?.bookId || (pathParts.length >= 4 ? pathParts[2] : null);
        const target = bookId ? db.collection("books").doc(bookId) : null;
        const snap = target ? await target.get() : null;
        if (snap?.exists && snap.data()?.authorId === uid) {
          await target!.update({
            status: "draft",
            manuscriptProcessingStatus: "error",
            errorMessage: (error as Error).message,
          });
        }
      } catch (e) {
        console.error("Could not update error status:", e);
      }
      return null;
    }
  });

// ── BOOK APPROVED ─────────────────────────────────────────────────────────
export const onBookApproved = getFunctions().firestore
  .document("books/{bookId}")
  .onUpdate(async (change: any, context: any) => {
    const before = change.before.data();
    const after  = change.after.data();

    if (before.status === after.status) return null;
    if (after.status !== "published")   return null;

    const authorId = after.authorId;
    if (!authorId) return null;

    try {
      const userSnap = await db.collection("users").doc(authorId).get();
      if (!userSnap.exists) return null;
      const userData = userSnap.data();

      if (userData?.fcmToken) {
        await admin.messaging().send({
          token: userData.fcmToken,
          notification: {
            title: "Your Book is Live! 🎉",
            body:  `"${after.title}" has been approved and is now on Writha.`,
          },
          data: { type: "book_approved", bookId: context.params.bookId },
        });
      }

      await db
        .collection("users")
        .doc(authorId)
        .collection("notifications")
        .add({
          type:      "book_approved",
          title:     "Your Book is Live! 🎉",
          message:   `"${after.title}" has been approved and is now available on Writha.`,
          bookId:    context.params.bookId,
          read:      false,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });

    } catch (error) {
      console.error("Approval notification error:", error);
    }

    return null;
  });

// ── BOOK REJECTED ─────────────────────────────────────────────────────────
export const onBookRejected = getFunctions().firestore
  .document("books/{bookId}")
  .onUpdate(async (change: any, context: any) => {
    const before = change.before.data();
    const after  = change.after.data();

    if (before.status === after.status) return null;
    if (after.status !== "rejected")    return null;

    const authorId = after.authorId;
    if (!authorId) return null;

    try {
      const userSnap = await db.collection("users").doc(authorId).get();
      if (!userSnap.exists) return null;
      const userData = userSnap.data();

      if (userData?.fcmToken) {
        await admin.messaging().send({
          token: userData.fcmToken,
          notification: {
            title: "Submission Update",
            body:  `"${after.title}" was not approved. You can revise and resubmit.`,
          },
          data: { type: "book_rejected", bookId: context.params.bookId },
        });
      }

      await db
        .collection("users")
        .doc(authorId)
        .collection("notifications")
        .add({
          type:      "book_rejected",
          title:     "Submission Update",
          message:   `"${after.title}" was not approved this time. Revise and resubmit from your library.`,
          bookId:    context.params.bookId,
          read:      false,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });

    } catch (error) {
      console.error("Rejection notification error:", error);
    }

    return null;
  });

// ── EDUCATION: SOLO PRACTICE ─────────────────────────────────────────────
// Question records and answer keys are server-only. The client receives only
// prompts/options; score calculation and result writes happen here.
const functionsV1 = getFunctions();
const https = functionsV1.https;
const practiceQuestionPublic = (question: any) => ({
  id: question.id,
  question: question.questionText,
  options: question.options,
  topic: question.topic || "",
  difficulty: question.difficulty || "",
  imageUrl: question.imageUrl || "",
});
const practiceDefaults = { questionCounts: [5, 10, 20], durationOptionsSeconds: [0, 900, 1800] };
const readPracticeSettings = async () => {
  const snapshot = await db.collection("education_config").doc("practice").get();
  const raw = snapshot.exists ? snapshot.data() || {} : {};
  const integerOptions = (value: any, fallback: number[], min: number, max: number) => {
    const values = Array.isArray(value) ? value.map(Number).filter((n) => Number.isInteger(n) && n >= min && n <= max) : [];
    return Array.from(new Set(values)).sort((a, b) => a - b).length ? Array.from(new Set(values)).sort((a, b) => a - b) : fallback;
  };
  return {
    questionCounts: integerOptions(raw.questionCounts, practiceDefaults.questionCounts, 1, 100),
    durationOptionsSeconds: integerOptions(raw.durationOptionsSeconds, practiceDefaults.durationOptionsSeconds, 0, 7200),
  };
};

export const getSoloPracticeOptions = https.onCall(async (_data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to practise.");
  const [snapshot, settings] = await Promise.all([db.collection("question_bank")
    .where("status", "==", "published")
    .select("exam", "subject", "topic", "difficulty")
    .limit(10000)
    .get(), readPracticeSettings()]);
  const subjectsByExam: Record<string, string[]> = {};
  const topicsByExamSubject: Record<string, string[]> = {};
  const difficultiesByExamSubject: Record<string, string[]> = {};
  snapshot.docs.forEach((doc: any) => {
    const data = doc.data();
    if (typeof data.exam !== "string" || typeof data.subject !== "string") return;
    subjectsByExam[data.exam] = subjectsByExam[data.exam] || [];
    if (!subjectsByExam[data.exam].includes(data.subject)) subjectsByExam[data.exam].push(data.subject);
    const key = `${data.exam}::${data.subject}`;
    if (typeof data.topic === "string" && data.topic.trim()) {
      topicsByExamSubject[key] = topicsByExamSubject[key] || [];
      if (!topicsByExamSubject[key].includes(data.topic)) topicsByExamSubject[key].push(data.topic);
    }
    if (typeof data.difficulty === "string" && data.difficulty.trim()) {
      difficultiesByExamSubject[key] = difficultiesByExamSubject[key] || [];
      if (!difficultiesByExamSubject[key].includes(data.difficulty)) difficultiesByExamSubject[key].push(data.difficulty);
    }
  });
  Object.keys(subjectsByExam).forEach((exam) => subjectsByExam[exam].sort());
  Object.keys(topicsByExamSubject).forEach((key) => topicsByExamSubject[key].sort());
  Object.keys(difficultiesByExamSubject).forEach((key) => difficultiesByExamSubject[key].sort());
  return { subjectsByExam, topicsByExamSubject, difficultiesByExamSubject, exams: Object.keys(subjectsByExam).sort(), ...settings };
});

export const startSoloPractice = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to practise.");
  const exam = typeof data?.exam === "string" ? data.exam.trim() : "";
  const subject = typeof data?.subject === "string" ? data.subject.trim() : "";
  const topic = typeof data?.topic === "string" ? data.topic.trim() : "";
  const difficulty = typeof data?.difficulty === "string" ? data.difficulty.trim() : "";
  const count = Number(data?.questionCount);
  const durationSeconds = Number(data?.durationSeconds || 0);
  const sourceResultId = typeof data?.sourceResultId === "string" ? data.sourceResultId.trim() : "";
  const settings = await readPracticeSettings();
  let mistakeIds: Set<string> | null = null;
  if (sourceResultId) {
    const source = await db.collection("practice_results").doc(sourceResultId).get();
    if (!source.exists || source.data()?.userId !== context.auth.uid) throw new https.HttpsError("permission-denied", "That practice result is not available.");
    const sourceData = source.data() || {};
    if (!exam) data.exam = sourceData.exam;
    if (!subject) data.subject = sourceData.subject;
    const failed = Array.isArray(sourceData.review) ? sourceData.review.filter((item: any) => !item.correct || item.selectedIndex === null).map((item: any) => item.questionId).filter((id: any) => typeof id === "string") : [];
    if (!failed.length) throw new https.HttpsError("failed-precondition", "There are no missed or unanswered questions in that result.");
    mistakeIds = new Set(failed);
  }
  const selectedExam = sourceResultId ? String(data.exam || "").trim() : exam;
  const selectedSubject = sourceResultId ? String(data.subject || "").trim() : subject;
  if (!selectedExam || !selectedSubject || !Number.isInteger(count) || count < 1 || count > 100) {
    throw new https.HttpsError("invalid-argument", "Choose an exam, subject and between 1 and 100 questions.");
  }
  if (!settings.questionCounts.includes(count) && !sourceResultId) throw new https.HttpsError("invalid-argument", "Choose a question count configured for this practice mode.");
  if (!settings.durationOptionsSeconds.includes(durationSeconds) && !sourceResultId) throw new https.HttpsError("invalid-argument", "Choose a duration configured for this practice mode.");
  if (durationSeconds !== 0 && (!Number.isInteger(durationSeconds) || durationSeconds < 60 || durationSeconds > 7200)) {
    throw new https.HttpsError("invalid-argument", "Choose a valid practice duration.");
  }

  let questionQuery: any = db.collection("question_bank")
    .where("status", "==", "published")
    .where("exam", "==", selectedExam)
    .where("subject", "==", selectedSubject);
  if (topic) questionQuery = questionQuery.where("topic", "==", topic);
  if (difficulty) questionQuery = questionQuery.where("difficulty", "==", difficulty);
  const snapshot = await questionQuery.limit(1000).get();
  let candidates = snapshot.docs.map((doc: any) => ({ id: doc.id, ...doc.data() }))
    .filter((item: any) => typeof item.questionText === "string"
      && Array.isArray(item.options) && item.options.length >= 2
      && Number.isInteger(item.answerIndex) && item.answerIndex >= 0 && item.answerIndex < item.options.length);
  if (mistakeIds) candidates = candidates.filter((item: any) => mistakeIds!.has(item.id));
  else {
    const recent = await db.collection("practice_results").where("userId", "==", context.auth.uid).limit(30).get().catch(() => null);
    const recentIds = new Set<string>();
    recent?.docs.map((item: any) => item.data()).filter((item: any) => item.exam === selectedExam && item.subject === selectedSubject)
      .sort((a: any, b: any) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)).slice(0, 3)
      .forEach((item: any) => (item.review || []).forEach((question: any) => { if (question.questionId) recentIds.add(question.questionId); }));
    const fresh = candidates.filter((item: any) => !recentIds.has(item.id));
    if (fresh.length >= Math.min(count, candidates.length)) candidates = fresh;
  }
  if (!candidates.length) throw new https.HttpsError("failed-precondition", "There are no published questions for this selection yet.");
  if (!sourceResultId && candidates.length < count) throw new https.HttpsError("failed-precondition", `Only ${candidates.length} suitable questions are available for this selection. Choose a smaller question count or ask an administrator to add more published questions.`);

  // Fisher-Yates chooses distinct question records for this session.
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const selected = candidates.slice(0, Math.min(count, candidates.length));
  const startedAt = admin.firestore.Timestamp.now();
  const deadlineAt = durationSeconds ? admin.firestore.Timestamp.fromMillis(startedAt.toMillis() + durationSeconds * 1000) : null;
  const sessionRef = db.collection("practice_sessions").doc();
  const sessionQuestions = selected.map((question: any) => ({
    id: question.id,
    question: question.questionText,
    options: question.options,
    answerIndex: question.answerIndex,
    explanation: question.explanation || "",
    topic: question.topic || "",
    imageUrl: question.imageUrl || "",
  }));
  await sessionRef.set({
    userId: context.auth.uid,
    exam: selectedExam,
    subject: selectedSubject,
    questionIds: selected.map((question: any) => question.id),
    questions: sessionQuestions,
    questionCount: selected.length,
    durationSeconds,
    startedAt,
    deadlineAt,
    status: "in_progress",
    practiceType: sourceResultId ? "mistakes" : "solo",
    sourceResultId: sourceResultId || "",
    answers: {},
    markedForReview: [],
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return {
    sessionId: sessionRef.id,
    exam: selectedExam,
    subject: selectedSubject,
    questionCount: selected.length,
    durationSeconds,
    deadlineMillis: deadlineAt ? deadlineAt.toMillis() : null,
    questions: sessionQuestions.map(practiceQuestionPublic),
    answers: {},
    markedForReview: [],
  };
});

export const saveSoloPracticeProgress = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to save your practice.");
  const sessionId = typeof data?.sessionId === "string" ? data.sessionId : "";
  const answers = data?.answers;
  const markedForReview = Array.isArray(data?.markedForReview) ? data.markedForReview : [];
  if (!sessionId || !answers || typeof answers !== "object" || Array.isArray(answers)) throw new https.HttpsError("invalid-argument", "Practice progress is incomplete.");
  const ref = db.collection("practice_sessions").doc(sessionId);
  await db.runTransaction(async (transaction: any) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.data()?.userId !== context.auth.uid) throw new https.HttpsError("permission-denied", "This practice session is not available.");
    const session = snapshot.data();
    if (session.status !== "in_progress") throw new https.HttpsError("failed-precondition", "This practice session has already ended.");
    const deadlineMillis = session.deadlineAt?.toMillis?.() || null;
    if (deadlineMillis && admin.firestore.Timestamp.now().toMillis() >= deadlineMillis) throw new https.HttpsError("deadline-exceeded", "The practice time has ended.");
    const questions = Array.isArray(session.questions) ? session.questions : [];
    const byId = new Map(questions.map((question: any) => [question.id, question]));
    for (const [id, value] of Object.entries(answers)) {
      const question: any = byId.get(id);
      if (!question || !Number.isInteger(value) || Number(value) < 0 || Number(value) >= question.options.length) throw new https.HttpsError("invalid-argument", "An answer does not match this session.");
    }
    if (markedForReview.some((id: any) => typeof id !== "string" || !byId.has(id))) throw new https.HttpsError("invalid-argument", "A review marker does not match this session.");
    transaction.update(ref, { answers, markedForReview: Array.from(new Set(markedForReview)), progressUpdatedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { saved: true };
});

export const resumeSoloPractice = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to resume practice.");
  const sessionId = typeof data?.sessionId === "string" ? data.sessionId : "";
  if (!sessionId) throw new https.HttpsError("invalid-argument", "Choose a practice session to resume.");
  const snapshot = await db.collection("practice_sessions").doc(sessionId).get();
  if (!snapshot.exists || snapshot.data()?.userId !== context.auth.uid) throw new https.HttpsError("permission-denied", "This practice session is not available.");
  const session = snapshot.data() || {};
  if (session.status !== "in_progress") throw new https.HttpsError("failed-precondition", "This practice session has already ended.");
  const deadlineMillis = session.deadlineAt?.toMillis?.() || null;
  return { sessionId, exam: session.exam, subject: session.subject, durationSeconds: session.durationSeconds || 0, deadlineMillis,
    expired: !!deadlineMillis && Date.now() >= deadlineMillis,
    questions: (session.questions || []).map(practiceQuestionPublic), answers: session.answers || {}, markedForReview: session.markedForReview || [] };
});

export const getSoloPracticeResult = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to view your results.");
  const resultId = typeof data?.resultId === "string" ? data.resultId : "";
  const snapshot = resultId ? await db.collection("practice_results").doc(resultId).get() : null;
  if (!snapshot?.exists || snapshot.data()?.userId !== context.auth.uid) throw new https.HttpsError("not-found", "That practice result is not available.");
  return { resultId: snapshot.id, ...snapshot.data() };
});

export const submitSoloPractice = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to submit your practice.");
  const sessionId = typeof data?.sessionId === "string" ? data.sessionId : "";
  const submittedAnswers = data?.answers;
  if (!sessionId || !submittedAnswers || typeof submittedAnswers !== "object" || Array.isArray(submittedAnswers)) {
    throw new https.HttpsError("invalid-argument", "Practice answers are missing.");
  }
  const sessionRef = db.collection("practice_sessions").doc(sessionId);
  const now = admin.firestore.Timestamp.now();
  return db.runTransaction(async (transaction: any) => {
    const sessionSnapshot = await transaction.get(sessionRef);
    if (!sessionSnapshot.exists) throw new https.HttpsError("not-found", "This practice session has expired.");
    const session = sessionSnapshot.data();
    if (session.userId !== context.auth.uid) throw new https.HttpsError("permission-denied", "This practice session belongs to another user.");
    if (session.status !== "in_progress") throw new https.HttpsError("failed-precondition", "This practice session was already submitted.");
    const deadlineMillis = session.deadlineAt?.toMillis?.() || null;
    const questions = Array.isArray(session.questions) ? session.questions : [];
    const answersForMarking = deadlineMillis && now.toMillis() > deadlineMillis ? (session.answers || {}) : submittedAnswers;
    const allowedIds = new Set(questions.map((question: any) => question.id));
    const answers = Object.keys(answersForMarking);
    if (answers.some((id) => !allowedIds.has(id))) throw new https.HttpsError("invalid-argument", "The submitted answers do not match this session.");
    let correctCount = 0;
    const review = questions.map((question: any) => {
      const value = answersForMarking[question.id];
      const selectedIndex = Number.isInteger(value) && value >= 0 && value < question.options.length ? value : null;
      const correct = selectedIndex === question.answerIndex;
      if (correct) correctCount++;
      return {
        questionId: question.id,
        question: question.question,
        options: question.options,
        selectedIndex,
        answerIndex: question.answerIndex,
        explanation: question.explanation,
        topic: question.topic,
        imageUrl: question.imageUrl || "",
        correct,
      };
    });
    const total = questions.length;
    const unanswered = review.filter((item: any) => item.selectedIndex === null).length;
    const elapsedSeconds = Math.max(0, Math.floor((now.toMillis() - session.startedAt.toMillis()) / 1000));
    const resultRef = db.collection("practice_results").doc();
    const result = {
      userId: context.auth.uid,
      sessionId,
      questionIds: questions.map((question: any) => question.id),
      practiceType: session.practiceType || "solo",
      sourceResultId: session.sourceResultId || "",
      exam: session.exam,
      subject: session.subject,
      totalQuestions: total,
      correctAnswers: correctCount,
      incorrectAnswers: total - correctCount - unanswered,
      unanswered,
      percentage: total ? Math.round((correctCount / total) * 100) : 0,
      timeTakenSeconds: session.durationSeconds ? Math.min(elapsedSeconds, session.durationSeconds) : elapsedSeconds,
      timedOut: !!deadlineMillis && now.toMillis() > deadlineMillis,
      review,
      createdAt: now,
    };
    transaction.create(resultRef, result);
    transaction.update(sessionRef, { status: "submitted", resultId: resultRef.id, submittedAt: now });
    return { resultId: resultRef.id, ...result };
  });
});

// Education challenges reuse Writha's follows and groups. Challenge questions
// and answer keys are never directly readable by clients; these callables own
// invitations, the shared question set, timing and score calculation.
const challengeSummary = (id: string, data: any) => ({
  id, type: data.type, createdBy: data.createdBy, invitedUserId: data.invitedUserId || "",
  groupId: data.groupId || "", groupName: data.groupName || "", exam: data.exam, subject: data.subject,
  questionCount: data.questionCount, durationSeconds: data.durationSeconds, status: data.status,
  startsAtMillis: data.startsAt?.toMillis?.() || 0, participantIds: data.participantIds || [],
  createdAtMillis: data.createdAt?.toMillis?.() || 0,
});
const challengeNotice = (uid: string, challengeId: string, message: string) => db.collection("users").doc(uid).collection("notifications").add({
  type: "education_challenge", title: "Writha Education challenge", message, relatedId: challengeId, read: false,
  createdAt: admin.firestore.FieldValue.serverTimestamp(),
});

export const listEducationChallenges = https.onCall(async (_data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to view challenges.");
  const uid = context.auth.uid;
  const [direct, groups] = await Promise.all([
    db.collection("education_challenges").where("participantIds", "array-contains", uid).limit(50).get(),
    db.collection("groups").where("members", "array-contains", uid).limit(100).get(),
  ]);
  const found = new Map<string, any>();
  direct.docs.forEach((item: any) => found.set(item.id, item));
  const groupIds = groups.docs.map((item: any) => item.id);
  for (let offset = 0; offset < groupIds.length; offset += 10) {
    const snapshot = await db.collection("education_challenges").where("groupId", "in", groupIds.slice(offset, offset + 10)).limit(50).get();
    snapshot.docs.forEach((item: any) => found.set(item.id, item));
  }
  return { challenges: Array.from(found.values()).map((item: any) => challengeSummary(item.id, item.data())).sort((a: any, b: any) => b.createdAtMillis - a.createdAtMillis).slice(0, 80) };
});

export const createEducationChallenge = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to create a challenge.");
  const uid = context.auth.uid;
  const type = data?.type === "friend" || data?.type === "group" ? data.type : "";
  const exam = typeof data?.exam === "string" ? data.exam.trim() : "";
  const subject = typeof data?.subject === "string" ? data.subject.trim() : "";
  const count = Number(data?.questionCount);
  const durationSeconds = Number(data?.durationSeconds || 0);
  const targetUserId = typeof data?.targetUserId === "string" ? data.targetUserId : "";
  const groupId = typeof data?.groupId === "string" ? data.groupId : "";
  const topic = typeof data?.topic === "string" ? data.topic.trim() : "";
  const difficulty = typeof data?.difficulty === "string" ? data.difficulty.trim() : "";
  const practiceSettings = await readPracticeSettings();
  if (!type || !exam || !subject || !practiceSettings.questionCounts.includes(count)) throw new https.HttpsError("invalid-argument", "Choose an exam, subject and a configured question count.");
  if (!practiceSettings.durationOptionsSeconds.includes(durationSeconds)) throw new https.HttpsError("invalid-argument", "Choose a configured duration.");
  let groupName = "";
  if (type === "friend") {
    if (!targetUserId || targetUserId === uid) throw new https.HttpsError("invalid-argument", "Choose a friend.");
    const followLinks = await Promise.all([db.doc(`users/${uid}/following/${targetUserId}`).get(), db.doc(`users/${targetUserId}/following/${uid}`).get()]);
    if (!followLinks[0].exists || !followLinks[1].exists) throw new https.HttpsError("permission-denied", "Friend challenges require a mutual follow.");
  } else {
    if (!groupId) throw new https.HttpsError("invalid-argument", "Choose a study group.");
    const group = await db.collection("groups").doc(groupId).get();
    if (!group.exists || !(group.data()?.members || []).includes(uid)) throw new https.HttpsError("permission-denied", "Join the group before creating a challenge.");
    groupName = group.data()?.name || "Study group";
  }
  let q = db.collection("question_bank").where("status", "==", "published").where("exam", "==", exam).where("subject", "==", subject);
  if (topic) q = q.where("topic", "==", topic);
  if (difficulty) q = q.where("difficulty", "==", difficulty);
  const candidates = (await q.limit(1000).get()).docs.map((item: any) => ({ id: item.id, ...item.data() })).filter((item: any) => typeof item.questionText === "string" && Array.isArray(item.options) && item.options.length >= 2 && Number.isInteger(item.answerIndex) && item.answerIndex >= 0 && item.answerIndex < item.options.length);
  if (candidates.length < count) throw new https.HttpsError("failed-precondition", `Only ${candidates.length} questions are available for this selection.`);
  for (let i = candidates.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [candidates[i], candidates[j]] = [candidates[j], candidates[i]]; }
  const questions = candidates.slice(0, count).map((item: any) => ({ id: item.id, question: item.questionText, options: item.options, answerIndex: item.answerIndex, explanation: item.explanation || "", topic: item.topic || "", imageUrl: item.imageUrl || "" }));
  const now = admin.firestore.Timestamp.now();
  const startsAt = admin.firestore.Timestamp.fromMillis(now.toMillis() + (type === "group" ? 120000 : 30000));
  const ref = db.collection("education_challenges").doc();
  const record = { type, createdBy: uid, invitedUserId: type === "friend" ? targetUserId : "", groupId: type === "group" ? groupId : "", groupName, exam, subject, topic, difficulty, questionCount: count, durationSeconds, startsAt, status: type === "friend" ? "pending" : "open", participantIds: type === "friend" ? [uid, targetUserId] : [uid], questions, createdAt: now, updatedAt: now };
  await ref.set(record);
  if (type === "friend") await challengeNotice(targetUserId, ref.id, "You have a new practice challenge.");
  else {
    const members = (await db.collection("groups").doc(groupId).get()).data()?.members || [];
    await Promise.all(members.filter((member: string) => member !== uid).slice(0, 100).map((member: string) => challengeNotice(member, ref.id, `${groupName} started a group practice challenge.`)));
  }
  return { challenge: challengeSummary(ref.id, record) };
});

export const respondEducationChallenge = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to respond.");
  const uid = context.auth.uid;
  const ref = db.collection("education_challenges").doc(String(data?.challengeId || ""));
  const accept = data?.accept === true;
  const result = await db.runTransaction(async (transaction: any) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new https.HttpsError("not-found", "Challenge not found.");
    const challenge = snapshot.data();
    if (challenge.type !== "friend" || challenge.invitedUserId !== uid || challenge.status !== "pending") throw new https.HttpsError("permission-denied", "This invitation is no longer available.");
    transaction.update(ref, { status: accept ? "open" : "declined", startsAt: accept ? admin.firestore.Timestamp.fromMillis(Date.now() + 30000) : challenge.startsAt, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    return challenge.createdBy;
  });
  await challengeNotice(result, ref.id, accept ? "Your friend accepted the practice challenge." : "Your friend declined the practice challenge.");
  return { accepted: accept };
});

export const joinEducationGroupChallenge = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to join.");
  const uid = context.auth.uid;
  const ref = db.collection("education_challenges").doc(String(data?.challengeId || ""));
  return db.runTransaction(async (transaction: any) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new https.HttpsError("not-found", "Challenge not found.");
    const challenge = snapshot.data();
    if (challenge.type !== "group" || challenge.status !== "open" || Date.now() >= challenge.startsAt.toMillis()) throw new https.HttpsError("failed-precondition", "This group challenge is closed or has started.");
    const group = await transaction.get(db.collection("groups").doc(challenge.groupId));
    if (!group.exists || !(group.data()?.members || []).includes(uid)) throw new https.HttpsError("permission-denied", "Only group members can join.");
    transaction.update(ref, { participantIds: admin.firestore.FieldValue.arrayUnion(uid), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    return { startsAtMillis: challenge.startsAt.toMillis() };
  });
});

export const getEducationChallenge = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to open this challenge.");
  const uid = context.auth.uid;
  const snapshot = await db.collection("education_challenges").doc(String(data?.challengeId || "")).get();
  if (!snapshot.exists) throw new https.HttpsError("not-found", "Challenge not found.");
  const challenge = snapshot.data()!;
  if (!(challenge.participantIds || []).includes(uid)) throw new https.HttpsError("permission-denied", "Join or accept this challenge first.");
  const participants = await snapshot.ref.collection("participants").get();
  const leaderboard = participants.docs.map((item: any) => ({ userId: item.id, score: item.data().score, percentage: item.data().percentage, timeTakenSeconds: item.data().timeTakenSeconds })).sort((a: any, b: any) => b.score - a.score || a.timeTakenSeconds - b.timeTakenSeconds);
  const own = participants.docs.find((item: any) => item.id === uid)?.data();
  const expired = challenge.status === "open" && !!challenge.durationSeconds && Date.now() > challenge.startsAt.toMillis() + challenge.durationSeconds * 1000 + 20000;
  return { challenge: challengeSummary(snapshot.id, challenge), questions: !expired && challenge.status === "open" && Date.now() >= challenge.startsAt.toMillis() ? (challenge.questions || []).map(practiceQuestionPublic) : [], expired, ownResult: own ? { score: own.score, percentage: own.percentage, timeTakenSeconds: own.timeTakenSeconds, review: own.review } : null, leaderboard };
});

export const submitEducationChallenge = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to submit.");
  const uid = context.auth.uid;
  const answers = data?.answers;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) throw new https.HttpsError("invalid-argument", "Answers are missing.");
  const ref = db.collection("education_challenges").doc(String(data?.challengeId || ""));
  const snapshot = await ref.get();
  if (!snapshot.exists) throw new https.HttpsError("not-found", "Challenge not found.");
  const challenge = snapshot.data()!;
  if (challenge.status !== "open" || !(challenge.participantIds || []).includes(uid)) throw new https.HttpsError("permission-denied", "You are not a participant in this challenge.");
  const now = admin.firestore.Timestamp.now();
  const startMillis = challenge.startsAt.toMillis();
  if (now.toMillis() < startMillis) throw new https.HttpsError("failed-precondition", "This challenge has not started yet.");
  if (challenge.durationSeconds && now.toMillis() > startMillis + challenge.durationSeconds * 1000 + 20000) throw new https.HttpsError("deadline-exceeded", "The challenge time has expired.");
  const questions = challenge.questions || [];
  const ids = new Set(questions.map((item: any) => item.id));
  if (Object.keys(answers).some((id) => !ids.has(id))) throw new https.HttpsError("invalid-argument", "Answers do not match this challenge.");
  let score = 0;
  const review = questions.map((question: any) => {
    const value = answers[question.id];
    const selectedIndex = Number.isInteger(value) && value >= 0 && value < question.options.length ? value : null;
    const correct = selectedIndex === question.answerIndex;
    if (correct) score++;
    return { questionId: question.id, question: question.question, options: question.options, selectedIndex, answerIndex: question.answerIndex, explanation: question.explanation, topic: question.topic, imageUrl: question.imageUrl || "", correct };
  });
  const unanswered = review.filter((item: any) => item.selectedIndex === null).length;
  const result = { userId: uid, score, percentage: questions.length ? Math.round(score / questions.length * 100) : 0, totalQuestions: questions.length, correctAnswers: score, incorrectAnswers: questions.length - score - unanswered, unanswered, timeTakenSeconds: Math.max(0, Math.floor((now.toMillis() - startMillis) / 1000)), review, submittedAt: now };
  const participantRef = ref.collection("participants").doc(uid);
  const historyRef = db.collection("practice_results").doc();
  return db.runTransaction(async (transaction: any) => {
    const alreadySubmitted = await transaction.get(participantRef);
    if (alreadySubmitted.exists) throw new https.HttpsError("failed-precondition", "Your answers have already been submitted.");
    transaction.create(participantRef, result);
    transaction.create(historyRef, { ...result, type: "challenge", challengeId: ref.id, exam: challenge.exam, subject: challenge.subject, createdAt: now });
    return result;
  });
});

// ── HELPERS ───────────────────────────────────────────────────────────────
const cleanText = (raw: string): string =>
  raw
    .replace(/\r\n/g, "\n").replace(/\r/g, "\n")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014/g, " — ").replace(/\u2013/g, " – ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\d+\s*$/gm, "")
    .replace(/^(Page \d+|Chapter \d+ of \d+)\s*$/gim, "")
    .split("\n").map((l) => l.trim()).join("\n")
    .trim();

const countChapters = (text: string): number => {
  let count = 0;
  text.split("\n").forEach((line) => {
    const t = line.trim();
    if (
      /^chapter\s+\d+/i.test(t) ||
      /^chapter\s+[ivxlcdm]+/i.test(t) ||
      (t.length < 50 && t.length > 2 && t === t.toUpperCase() && /[A-Z]/.test(t))
    ) count++;
  });
  return Math.max(count, 1);
};

const formatReadingTime = (words: number): string => {
  const minutes = Math.ceil(words / 250);
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const mins  = minutes % 60;
  if (mins === 0) return `${hours} hour${hours > 1 ? "s" : ""}`;
  return `${hours}h ${mins}m`;
};
