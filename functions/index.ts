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
});

export const getSoloPracticeOptions = https.onCall(async (_data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to practise.");
  const snapshot = await db.collection("question_bank")
    .where("status", "==", "published")
    .select("exam", "subject", "topic", "difficulty")
    .limit(10000)
    .get();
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
  return { subjectsByExam, topicsByExamSubject, difficultiesByExamSubject, exams: Object.keys(subjectsByExam).sort() };
});

export const startSoloPractice = https.onCall(async (data: any, context: any) => {
  if (!context.auth) throw new https.HttpsError("unauthenticated", "Sign in to practise.");
  const exam = typeof data?.exam === "string" ? data.exam.trim() : "";
  const subject = typeof data?.subject === "string" ? data.subject.trim() : "";
  const topic = typeof data?.topic === "string" ? data.topic.trim() : "";
  const difficulty = typeof data?.difficulty === "string" ? data.difficulty.trim() : "";
  const count = Number(data?.questionCount);
  const durationSeconds = Number(data?.durationSeconds || 0);
  if (!exam || !subject || !Number.isInteger(count) || count < 1 || count > 100) {
    throw new https.HttpsError("invalid-argument", "Choose an exam, subject and between 1 and 100 questions.");
  }
  if (durationSeconds !== 0 && (!Number.isInteger(durationSeconds) || durationSeconds < 60 || durationSeconds > 7200)) {
    throw new https.HttpsError("invalid-argument", "Choose a valid practice duration.");
  }

  let questionQuery: any = db.collection("question_bank")
    .where("status", "==", "published")
    .where("exam", "==", exam)
    .where("subject", "==", subject);
  if (topic) questionQuery = questionQuery.where("topic", "==", topic);
  if (difficulty) questionQuery = questionQuery.where("difficulty", "==", difficulty);
  const snapshot = await questionQuery.limit(1000).get();
  const candidates = snapshot.docs.map((doc: any) => ({ id: doc.id, ...doc.data() }))
    .filter((item: any) => typeof item.questionText === "string"
      && Array.isArray(item.options) && item.options.length >= 2
      && Number.isInteger(item.answerIndex) && item.answerIndex >= 0 && item.answerIndex < item.options.length);
  if (!candidates.length) throw new https.HttpsError("failed-precondition", "There are no published questions for this selection yet.");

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
  }));
  await sessionRef.set({
    userId: context.auth.uid,
    exam,
    subject,
    questionIds: selected.map((question: any) => question.id),
    questions: sessionQuestions,
    questionCount: selected.length,
    durationSeconds,
    startedAt,
    deadlineAt,
    status: "in_progress",
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return {
    sessionId: sessionRef.id,
    exam,
    subject,
    questionCount: selected.length,
    durationSeconds,
    deadlineMillis: deadlineAt ? deadlineAt.toMillis() : null,
    questions: sessionQuestions.map(practiceQuestionPublic),
  };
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
    if (deadlineMillis && now.toMillis() > deadlineMillis + 20000) {
      throw new https.HttpsError("deadline-exceeded", "The practice time expired before your answers reached Writha. Start another session to try again.");
    }

    const questions = Array.isArray(session.questions) ? session.questions : [];
    const allowedIds = new Set(questions.map((question: any) => question.id));
    const answers = Object.keys(submittedAnswers);
    if (answers.some((id) => !allowedIds.has(id))) throw new https.HttpsError("invalid-argument", "The submitted answers do not match this session.");
    let correctCount = 0;
    const review = questions.map((question: any) => {
      const value = submittedAnswers[question.id];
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
