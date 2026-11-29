import { addDoc, collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from '../../../shared/lib/firebase';
import { COLLECTIONS, TEST_MODES } from '../../../shared/config/constants';
import { calculateScore } from '../../../utils/testUtils';
import { testSubmitLimiter } from '../../../utils/securityUtils';
import { generateExplanation } from '../../../services/aiService';
import { computePercentileFromScores } from '../utils/resultAnalytics';

/**
 * Fetch questions for a mock test, optionally scoped to a single paper/subject.
 */
export async function fetchMockTestQuestions({ examType, singlePaper = false, sectionName = null }) {
  if (!examType) {
    throw new Error('Exam type is required');
  }

  const constraints = [where('examType', '==', examType)];
  if (singlePaper && sectionName) {
    constraints.push(where('subject', '==', sectionName));
  }

  const q = query(collection(db, COLLECTIONS.QUESTIONS), ...constraints);
  const snapshot = await getDocs(q);
  return snapshot.docs.map((docSnap) => ({
    id: docSnap.id,
    ...docSnap.data(),
  }));
}

/**
 * Persist a completed mock test attempt and return its document ID + score breakdown.
 */
export async function submitMockTestAttempt({
  userId,
  examType,
  singlePaper = false,
  sectionId = null,
  sectionName = null,
  questions,
  responses,
  totalDurationSeconds,
  timeRemaining,
}) {
  if (!userId) {
    throw new Error('User must be authenticated to submit a test.');
  }
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error('Cannot submit a test without questions.');
  }
  if (!Array.isArray(responses) || responses.length !== questions.length) {
    throw new Error('Responses length does not match questions length.');
  }
  if (!testSubmitLimiter.canMakeRequest(userId)) {
    throw new Error('Too many test submissions. Wait before submitting again.');
  }

  const scoreData = calculateScore(responses, questions);
  const safeTimeTaken = Math.max(0, totalDurationSeconds - timeRemaining);

  const testData = {
    userId,
    examType,
    testMode: TEST_MODES.MOCK,
    ...(singlePaper && sectionId ? { sectionId, sectionName } : {}),
    questions: questions.map((q) => q.id),
    responses,
    startTime: new Date(Date.now() - safeTimeTaken * 1000).toISOString(),
    endTime: new Date().toISOString(),
    timeRemaining,
    timeTaken: safeTimeTaken,
    score: scoreData.totalMarks,
    accuracy: scoreData.accuracy,
    correct: scoreData.correct,
    incorrect: scoreData.incorrect,
    skipped: scoreData.skipped,
    completed: true,
    createdAt: new Date().toISOString(),
  };

  const docRef = await addDoc(collection(db, COLLECTIONS.TESTS), testData);
  return {
    testId: docRef.id,
    scoreData,
  };
}

/**
 * Load a completed test result by ID along with its ordered questions.
 * Enforces owner/admin visibility before returning results.
 */
export async function fetchTestResultById(testId, { currentUserId = null, isAdmin = false } = {}) {
  if (!testId) return null;

  const testDoc = await getDoc(doc(db, COLLECTIONS.TESTS, testId));
  if (!testDoc.exists()) return null;

  const data = testDoc.data();
  if (currentUserId && data.userId && data.userId !== currentUserId && !isAdmin) {
    const err = new Error('You do not have permission to view this test result.');
    err.code = 'permission-denied';
    throw err;
  }

  const questionIds = data.questions || [];
  if (questionIds.length === 0) {
    return {
      questions: [],
      responses: data.responses || [],
      examType: data.examType,
      testMode: data.testMode,
      userId: data.userId,
    };
  }

  const allQuestions = [];
  for (let i = 0; i < questionIds.length; i += 30) {
    const batch = questionIds.slice(i, i + 30);
    const q = query(collection(db, COLLECTIONS.QUESTIONS), where('__name__', 'in', batch));
    const snap = await getDocs(q);
    snap.forEach((d) => allQuestions.push({ id: d.id, ...d.data() }));
  }

  const questionMap = Object.fromEntries(allQuestions.map((q) => [q.id, q]));
  const orderedQuestions = questionIds.map((id) => questionMap[id]).filter(Boolean);

  return {
    questions: orderedQuestions,
    responses: data.responses || [],
    examType: data.examType,
    testMode: data.testMode,
    userId: data.userId,
  };
}

/**
 * Calculate percentile across completed attempts for the given exam type using stored scores.
 */
export async function fetchExamPercentile({ examType, myScore }) {
  const q = query(
    collection(db, COLLECTIONS.TESTS),
    where('examType', '==', examType),
    where('completed', '==', true)
  );
  const snapshot = await getDocs(q);

  const allScores = [];
  snapshot.forEach((docSnap) => {
    const data = docSnap.data();
    const numericScore = Number(data?.score);
    if (data?.score !== null && data?.score !== undefined && Number.isFinite(numericScore)) {
      allScores.push(numericScore);
    }
  });

  return computePercentileFromScores(allScores, myScore);
}

/**
 * Request an AI explanation for a single question from the test result review screen.
 */
export async function explainQuestionWithAi({ question, userAnswer, learningProfile = null }) {
  return generateExplanation({
    questionText: question.questionText,
    options: question.options,
    correctAnswer: question.correctAnswer,
    userAnswer,
    subject: question.subject,
    topic: question.topic,
    existingSolution: question.solution,
    learningProfile,
  });
}
