const admin = require("firebase-admin");

const DEFAULTS = { questionCounts: [5, 10, 20], durationOptionsSeconds: [0, 900, 1800] };

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function getAdminApp() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw httpError(503, "Practice service setup is incomplete. Add FIREBASE_SERVICE_ACCOUNT_JSON to Vercel project settings.");
  let serviceAccount;
  try { serviceAccount = JSON.parse(raw); }
  catch { throw httpError(503, "FIREBASE_SERVICE_ACCOUNT_JSON in Vercel is not valid JSON."); }
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  return admin.app();
}

const publicQuestion = (question) => ({
  id: question.id,
  question: question.questionText,
  options: question.options,
  topic: question.topic || "",
  difficulty: question.difficulty || "",
  imageUrl: question.imageUrl || "",
});

async function readPracticeSettings(db) {
  const snapshot = await db.collection("education_config").doc("practice").get();
  const raw = snapshot.exists ? snapshot.data() || {} : {};
  const integerOptions = (value, fallback, min, max) => {
    const values = Array.isArray(value) ? value.map(Number).filter((n) => Number.isInteger(n) && n >= min && n <= max) : [];
    return Array.from(new Set(values)).sort((a, b) => a - b).length ? Array.from(new Set(values)).sort((a, b) => a - b) : fallback;
  };
  return {
    questionCounts: integerOptions(raw.questionCounts, DEFAULTS.questionCounts, 1, 100),
    durationOptionsSeconds: integerOptions(raw.durationOptionsSeconds, DEFAULTS.durationOptionsSeconds, 0, 7200),
  };
}

function millis(value) {
  return typeof value?.toMillis === "function" ? value.toMillis() : 0;
}

async function getOptions(db) {
  const [snapshot, settings] = await Promise.all([
    db.collection("question_bank").where("status", "==", "published").select("exam", "subject", "topic", "difficulty").limit(10000).get(),
    readPracticeSettings(db),
  ]);
  const subjectsByExam = {};
  const topicsByExamSubject = {};
  const difficultiesByExamSubject = {};
  snapshot.docs.forEach((doc) => {
    const data = doc.data();
    if (typeof data.exam !== "string" || typeof data.subject !== "string") return;
    (subjectsByExam[data.exam] ||= []).push(data.subject);
    const key = `${data.exam}::${data.subject}`;
    if (typeof data.topic === "string" && data.topic.trim()) (topicsByExamSubject[key] ||= []).push(data.topic);
    if (typeof data.difficulty === "string" && data.difficulty.trim()) (difficultiesByExamSubject[key] ||= []).push(data.difficulty);
  });
  Object.keys(subjectsByExam).forEach((key) => { subjectsByExam[key] = Array.from(new Set(subjectsByExam[key])).sort(); });
  Object.keys(topicsByExamSubject).forEach((key) => { topicsByExamSubject[key] = Array.from(new Set(topicsByExamSubject[key])).sort(); });
  Object.keys(difficultiesByExamSubject).forEach((key) => { difficultiesByExamSubject[key] = Array.from(new Set(difficultiesByExamSubject[key])).sort(); });
  return { subjectsByExam, topicsByExamSubject, difficultiesByExamSubject, exams: Object.keys(subjectsByExam).sort(), ...settings };
}

async function startPractice(db, uid, data) {
  const exam = typeof data.exam === "string" ? data.exam.trim() : "";
  const subject = typeof data.subject === "string" ? data.subject.trim() : "";
  const topic = typeof data.topic === "string" ? data.topic.trim() : "";
  const difficulty = typeof data.difficulty === "string" ? data.difficulty.trim() : "";
  const count = Number(data.questionCount);
  const durationSeconds = Number(data.durationSeconds || 0);
  const sourceResultId = typeof data.sourceResultId === "string" ? data.sourceResultId.trim() : "";
  const settings = await readPracticeSettings(db);
  let selectedExam = exam;
  let selectedSubject = subject;
  let mistakeIds = null;
  if (sourceResultId) {
    const source = await db.collection("practice_results").doc(sourceResultId).get();
    if (!source.exists || source.data().userId !== uid) throw httpError(403, "That practice result is not available.");
    const sourceData = source.data();
    selectedExam ||= sourceData.exam;
    selectedSubject ||= sourceData.subject;
    const failed = Array.isArray(sourceData.review) ? sourceData.review.filter((item) => !item.correct || item.selectedIndex === null).map((item) => item.questionId).filter((id) => typeof id === "string") : [];
    if (!failed.length) throw httpError(400, "There are no missed or unanswered questions in that result.");
    mistakeIds = new Set(failed);
  }
  if (!selectedExam || !selectedSubject || !Number.isInteger(count) || count < 1 || count > 100) throw httpError(400, "Choose an exam, subject and between 1 and 100 questions.");
  if (!sourceResultId && !settings.questionCounts.includes(count)) throw httpError(400, "Choose a question count configured for this practice mode.");
  if (!sourceResultId && !settings.durationOptionsSeconds.includes(durationSeconds)) throw httpError(400, "Choose a duration configured for this practice mode.");
  if (durationSeconds !== 0 && (!Number.isInteger(durationSeconds) || durationSeconds < 60 || durationSeconds > 7200)) throw httpError(400, "Choose a valid practice duration.");

  let questionQuery = db.collection("question_bank").where("status", "==", "published").where("exam", "==", selectedExam).where("subject", "==", selectedSubject);
  if (topic) questionQuery = questionQuery.where("topic", "==", topic);
  if (difficulty) questionQuery = questionQuery.where("difficulty", "==", difficulty);
  const snapshot = await questionQuery.limit(1000).get();
  let candidates = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })).filter((item) => typeof item.questionText === "string" && Array.isArray(item.options) && item.options.length >= 2 && Number.isInteger(item.answerIndex) && item.answerIndex >= 0 && item.answerIndex < item.options.length);
  if (mistakeIds) candidates = candidates.filter((item) => mistakeIds.has(item.id));
  else {
    const recent = await db.collection("practice_results").where("userId", "==", uid).limit(30).get().catch(() => null);
    const recentIds = new Set();
    recent?.docs.map((doc) => doc.data()).filter((item) => item.exam === selectedExam && item.subject === selectedSubject).sort((a, b) => millis(b.createdAt) - millis(a.createdAt)).slice(0, 3).forEach((item) => (item.review || []).forEach((question) => { if (question.questionId) recentIds.add(question.questionId); }));
    const fresh = candidates.filter((item) => !recentIds.has(item.id));
    if (fresh.length >= Math.min(count, candidates.length)) candidates = fresh;
  }
  if (!candidates.length) throw httpError(400, "There are no published questions for this selection yet.");
  if (!sourceResultId && candidates.length < count) throw httpError(400, `Only ${candidates.length} suitable questions are available. Choose a smaller question count or ask an administrator to publish more questions.`);
  for (let i = candidates.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [candidates[i], candidates[j]] = [candidates[j], candidates[i]]; }
  const selected = candidates.slice(0, Math.min(count, candidates.length));
  const startedAt = admin.firestore.Timestamp.now();
  const deadlineAt = durationSeconds ? admin.firestore.Timestamp.fromMillis(startedAt.toMillis() + durationSeconds * 1000) : null;
  const sessionQuestions = selected.map((question) => ({ id: question.id, question: question.questionText, options: question.options, answerIndex: question.answerIndex, explanation: question.explanation || "", topic: question.topic || "", imageUrl: question.imageUrl || "" }));
  const sessionRef = db.collection("practice_sessions").doc();
  await sessionRef.set({ userId: uid, exam: selectedExam, subject: selectedSubject, questionIds: selected.map((question) => question.id), questions: sessionQuestions, questionCount: selected.length, durationSeconds, startedAt, deadlineAt, status: "in_progress", practiceType: sourceResultId ? "mistakes" : "solo", sourceResultId, answers: {}, markedForReview: [], createdAt: admin.firestore.FieldValue.serverTimestamp() });
  return { sessionId: sessionRef.id, exam: selectedExam, subject: selectedSubject, questionCount: selected.length, durationSeconds, deadlineMillis: deadlineAt ? deadlineAt.toMillis() : null, questions: sessionQuestions.map(publicQuestion), answers: {}, markedForReview: [] };
}

async function saveProgress(db, uid, data) {
  const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
  const answers = data.answers;
  const markedForReview = Array.isArray(data.markedForReview) ? data.markedForReview : [];
  if (!sessionId || !answers || typeof answers !== "object" || Array.isArray(answers)) throw httpError(400, "Practice progress is incomplete.");
  const ref = db.collection("practice_sessions").doc(sessionId);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const session = snapshot.data();
    if (!snapshot.exists || session.userId !== uid) throw httpError(403, "This practice session is not available.");
    if (session.status !== "in_progress") throw httpError(400, "This practice session has already ended.");
    if (session.deadlineAt && Date.now() >= session.deadlineAt.toMillis()) throw httpError(400, "The practice time has ended.");
    const byId = new Map((session.questions || []).map((question) => [question.id, question]));
    for (const [id, value] of Object.entries(answers)) {
      const question = byId.get(id);
      if (!question || !Number.isInteger(value) || value < 0 || value >= question.options.length) throw httpError(400, "An answer does not match this session.");
    }
    if (markedForReview.some((id) => typeof id !== "string" || !byId.has(id))) throw httpError(400, "A review marker does not match this session.");
    transaction.update(ref, { answers, markedForReview: Array.from(new Set(markedForReview)), progressUpdatedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  return { saved: true };
}

async function resumePractice(db, uid, data) {
  const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
  if (!sessionId) throw httpError(400, "Choose a practice session to resume.");
  const snapshot = await db.collection("practice_sessions").doc(sessionId).get();
  const session = snapshot.data();
  if (!snapshot.exists || session.userId !== uid) throw httpError(403, "This practice session is not available.");
  if (session.status !== "in_progress") throw httpError(400, "This practice session has already ended.");
  const deadlineMillis = millis(session.deadlineAt) || null;
  return { sessionId, exam: session.exam, subject: session.subject, durationSeconds: session.durationSeconds || 0, deadlineMillis, expired: !!deadlineMillis && Date.now() >= deadlineMillis, questions: (session.questions || []).map(publicQuestion), answers: session.answers || {}, markedForReview: session.markedForReview || [] };
}

async function submitPractice(db, uid, data) {
  const sessionId = typeof data.sessionId === "string" ? data.sessionId : "";
  const submittedAnswers = data.answers;
  if (!sessionId || !submittedAnswers || typeof submittedAnswers !== "object" || Array.isArray(submittedAnswers)) throw httpError(400, "Practice answers are missing.");
  const sessionRef = db.collection("practice_sessions").doc(sessionId);
  const now = admin.firestore.Timestamp.now();
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(sessionRef);
    if (!snapshot.exists) throw httpError(404, "This practice session has expired.");
    const session = snapshot.data();
    if (session.userId !== uid) throw httpError(403, "This practice session belongs to another user.");
    if (session.status !== "in_progress") throw httpError(400, "This practice session was already submitted.");
    const deadlineMillis = millis(session.deadlineAt) || null;
    const questions = Array.isArray(session.questions) ? session.questions : [];
    const answersForMarking = deadlineMillis && now.toMillis() > deadlineMillis ? (session.answers || {}) : submittedAnswers;
    const allowedIds = new Set(questions.map((question) => question.id));
    if (Object.keys(answersForMarking).some((id) => !allowedIds.has(id))) throw httpError(400, "The submitted answers do not match this session.");
    let correctCount = 0;
    const review = questions.map((question) => {
      const value = answersForMarking[question.id];
      const selectedIndex = Number.isInteger(value) && value >= 0 && value < question.options.length ? value : null;
      const correct = selectedIndex === question.answerIndex;
      if (correct) correctCount++;
      return { questionId: question.id, question: question.question, options: question.options, selectedIndex, answerIndex: question.answerIndex, explanation: question.explanation, topic: question.topic, imageUrl: question.imageUrl || "", correct };
    });
    const total = questions.length;
    const unanswered = review.filter((item) => item.selectedIndex === null).length;
    const elapsedSeconds = Math.max(0, Math.floor((now.toMillis() - session.startedAt.toMillis()) / 1000));
    const resultRef = db.collection("practice_results").doc();
    const result = { userId: uid, sessionId, questionIds: questions.map((question) => question.id), practiceType: session.practiceType || "solo", sourceResultId: session.sourceResultId || "", exam: session.exam, subject: session.subject, totalQuestions: total, correctAnswers: correctCount, incorrectAnswers: total - correctCount - unanswered, unanswered, percentage: total ? Math.round(correctCount / total * 100) : 0, timeTakenSeconds: session.durationSeconds ? Math.min(elapsedSeconds, session.durationSeconds) : elapsedSeconds, timedOut: !!deadlineMillis && now.toMillis() > deadlineMillis, review, createdAt: now };
    transaction.create(resultRef, result);
    transaction.update(sessionRef, { status: "submitted", resultId: resultRef.id, submittedAt: now });
    return { resultId: resultRef.id, ...result };
  });
}

async function handleAction(db, uid, action, data) {
  if (action === "getSoloPracticeOptions") return getOptions(db);
  if (action === "startSoloPractice") return startPractice(db, uid, data);
  if (action === "saveSoloPracticeProgress") return saveProgress(db, uid, data);
  if (action === "resumeSoloPractice") return resumePractice(db, uid, data);
  if (action === "submitSoloPractice") return submitPractice(db, uid, data);
  if (action === "getSoloPracticeResult") {
    const resultId = typeof data.resultId === "string" ? data.resultId : "";
    const snapshot = resultId ? await db.collection("practice_results").doc(resultId).get() : null;
    if (!snapshot?.exists || snapshot.data().userId !== uid) throw httpError(404, "That practice result is not available.");
    return { resultId: snapshot.id, ...snapshot.data() };
  }
  throw httpError(404, "Unknown practice action.");
}

module.exports = async function practiceApi(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST for practice requests." });
  try {
    const authorization = req.headers.authorization || "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!token) throw httpError(401, "Sign in to practise.");
    const app = getAdminApp();
    const decoded = await admin.auth(app).verifyIdToken(token);
    const db = admin.firestore(app);
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const data = body.data && typeof body.data === "object" ? body.data : {};
    const result = await handleAction(db, decoded.uid, body.action, data);
    return res.status(200).json({ data: result });
  } catch (error) {
    const status = Number(error.status) || (error.code === "auth/id-token-expired" || error.code === "auth/argument-error" ? 401 : 500);
    if (status >= 500) console.error("Practice API failed:", error);
    return res.status(status).json({ error: status === 500 ? "Practice could not reach Writha’s question bank. Please try again." : error.message });
  }
};
