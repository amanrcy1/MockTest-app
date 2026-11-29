import { applyCors } from './_cors.js';
import {
  admin,
  getUserPublicDisplay,
  hasFirestoreAccess,
  verifyAuth,
} from './_firebaseAdmin.js';
import {
  AttemptError,
  compareLeaderboardEntries,
  getWeeklyCohortDocId,
  GRADING_VERSION,
  gradeAttempt,
  normalizeOptionsMap,
  resolveDisplayedCorrectLetter,
  stripProtectedFields,
} from './_attemptEngine.js';
import { fetchQuestionsAndKeysByIds } from './_questionStore.js';

function reconstructGradedResult(testDoc, questionsById, keysById) {
  const questions = (testDoc.questions || [])
    .map((id) => {
      const q = questionsById[id];
      const key = keysById[id];
      if (!q) return null;
      const optionMap = testDoc.optionMaps?.[id] || null;
      const displayedOptions = {};
      if (optionMap) {
        const canonicalOpts = normalizeOptionsMap(q);
        for (const letter of ['A', 'B', 'C', 'D']) {
          displayedOptions[letter] = canonicalOpts[optionMap[letter]] ?? canonicalOpts[letter];
        }
      }
      return {
        ...stripProtectedFields(q, optionMap ? displayedOptions : null),
        correctAnswer: resolveDisplayedCorrectLetter(key?.correctAnswer, optionMap),
        solution: key?.solution || key?.explanation || '',
      };
    })
    .filter(Boolean);

  return {
    testId: testDoc.id,
    cohortKey: testDoc.cohortKey || null,
    gradingVersion: testDoc.gradingVersion || GRADING_VERSION,
    timeTaken: testDoc.timeTaken ?? 0,
    scoreData: {
      correct: testDoc.correct ?? 0,
      incorrect: testDoc.incorrect ?? 0,
      skipped: testDoc.skipped ?? 0,
      totalMarks: testDoc.score ?? 0,
      totalQuestions: (testDoc.questions || []).length,
      attempted: (testDoc.correct ?? 0) + (testDoc.incorrect ?? 0),
      accuracy: testDoc.accuracy ?? '0',
    },
    questions,
    responses: testDoc.responses || [],
    alreadyFinalized: true,
  };
}

async function updateWeeklyLeaderboardAggregate({ cohortKey, userId, score, accuracy, timeTaken, submittedAtMs }) {
  const db = admin.firestore();
  const weeklyDocId = getWeeklyCohortDocId(cohortKey, new Date(submittedAtMs));
  const lbRef = db.collection('leaderboards').doc(weeklyDocId);
  const display = await getUserPublicDisplay(userId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(lbRef);
    const existingEntries = snap.exists ? [...(snap.data()?.entries || [])] : [];
    const currentIdx = existingEntries.findIndex((e) => e.userId === userId);
    const candidate = {
      userId,
      name: display.displayName,
      photoURL: display.photoURL,
      score,
      accuracy,
      timeTaken,
      submittedAtMs,
      gradingVersion: GRADING_VERSION,
      gradingSource: 'server',
    };

    if (currentIdx >= 0) {
      if (compareLeaderboardEntries(candidate, existingEntries[currentIdx]) < 0) {
        existingEntries[currentIdx] = candidate;
      } else {
        return;
      }
    } else {
      existingEntries.push(candidate);
    }

    existingEntries.sort(compareLeaderboardEntries);
    const trimmed = existingEntries.slice(0, 200).map((entry, idx) => ({
      ...entry,
      rank: idx + 1,
    }));

    tx.set(
      lbRef,
      {
        cohortKey,
        weeklyDocId,
        trustedOnly: true,
        gradingVersion: GRADING_VERSION,
        entries: trimmed,
        updatedAt: new Date(submittedAtMs).toISOString(),
      },
      { merge: true }
    );
  });
}

export default async function handler(req, res) {
  const originAllowed = applyCors(req, res, { methods: 'POST, OPTIONS' });
  if (req.method === 'OPTIONS') return res.status(originAllowed ? 200 : 403).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
  if (!originAllowed) return res.status(403).json({ error: 'Origin not allowed' });

  const decodedToken = await verifyAuth(req);
  if (!decodedToken) return res.status(401).json({ error: 'Unauthorized' });

  if (!hasFirestoreAccess()) {
    return res.status(503).json({ error: 'Server grading service is not configured.' });
  }

  try {
    const { attemptId, responses } = req.body || {};
    if (!attemptId || typeof attemptId !== 'string') {
      return res.status(400).json({ error: 'attemptId is required.' });
    }

    const db = admin.firestore();
    const attemptRef = db.collection('testAttempts').doc(attemptId);
    const initialSnap = await attemptRef.get();

    if (!initialSnap.exists) {
      return res.status(404).json({ error: 'Attempt not found.' });
    }

    const initialAttempt = initialSnap.data();
    if (initialAttempt.userId !== decodedToken.uid) {
      return res.status(403).json({ error: 'You do not own this attempt.' });
    }

    const { questionsById, keysById } = await fetchQuestionsAndKeysByIds(
      initialAttempt.questionIds || []
    );

    const submittedAtMs = Date.now();
    const txResult = await db.runTransaction(async (tx) => {
      const attemptSnap = await tx.get(attemptRef);
      if (!attemptSnap.exists) {
        throw new AttemptError(404, 'attempt-not-found', 'Attempt not found.');
      }

      const attempt = attemptSnap.data();
      if (attempt.userId !== decodedToken.uid) {
        throw new AttemptError(403, 'forbidden', 'You do not own this attempt.');
      }

      const testRef = db.collection('tests').doc(attemptId);
      if (attempt.status === 'finalized') {
        const finalizedTestSnap = await tx.get(testRef);
        return {
          alreadyFinalized: true,
          finalizedTest: finalizedTestSnap.exists
            ? { id: finalizedTestSnap.id, ...finalizedTestSnap.data() }
            : null,
        };
      }

      const graded = gradeAttempt({
        attempt,
        questionsById,
        keysById,
        submittedResponses: responses,
        submittedAtMs,
      });

      const testRecord = {
        userId: attempt.userId,
        attemptId,
        examType: attempt.examType,
        testMode: attempt.testMode,
        cohortKey: attempt.cohortKey,
        gradingVersion: GRADING_VERSION,
        gradingSource: 'server',
        ...(attempt.singlePaper && attempt.sectionId
          ? { sectionId: attempt.sectionId, sectionName: attempt.sectionName }
          : {}),
        ...(attempt.customSettings ? { settings: attempt.customSettings } : {}),
        questions: attempt.questionIds,
        optionMaps: attempt.optionMaps || {},
        responses: graded.gradedResponses,
        startTime: new Date(attempt.startedAtMs).toISOString(),
        endTime: new Date(submittedAtMs).toISOString(),
        submittedAtMs,
        timeRemaining: graded.timeRemaining,
        timeTaken: graded.timeTaken,
        score: graded.scoreData.totalMarks,
        accuracy: graded.scoreData.accuracy,
        correct: graded.scoreData.correct,
        incorrect: graded.scoreData.incorrect,
        skipped: graded.scoreData.skipped,
        completed: true,
        createdAt: new Date(submittedAtMs).toISOString(),
      };

      tx.set(testRef, testRecord);
      tx.update(attemptRef, {
        status: 'finalized',
        resultTestId: attemptId,
        finalizedAtMs: submittedAtMs,
      });

      return {
        alreadyFinalized: false,
        attempt,
        graded,
      };
    });

    if (txResult.alreadyFinalized) {
      if (!txResult.finalizedTest) {
        return res.status(409).json({ error: 'Attempt already finalized without result record.' });
      }
      return res
        .status(200)
        .json(reconstructGradedResult(txResult.finalizedTest, questionsById, keysById));
    }

    if (txResult.attempt.testMode === 'mock') {
      try {
        await updateWeeklyLeaderboardAggregate({
          cohortKey: txResult.attempt.cohortKey,
          userId: decodedToken.uid,
          score: txResult.graded.scoreData.totalMarks,
          accuracy: txResult.graded.scoreData.accuracy,
          timeTaken: txResult.graded.timeTaken,
          submittedAtMs,
        });
      } catch (lbError) {
        console.warn('Leaderboard aggregate update failed:', lbError.message);
      }
    }

    return res.status(200).json({
      testId: attemptId,
      cohortKey: txResult.attempt.cohortKey,
      gradingVersion: GRADING_VERSION,
      timeTaken: txResult.graded.timeTaken,
      scoreData: txResult.graded.scoreData,
      questions: txResult.graded.questionsWithSolutions,
      responses: txResult.graded.gradedResponses,
      alreadyFinalized: false,
    });
  } catch (error) {
    if (error instanceof AttemptError) {
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    console.error('attempt-submit error:', error);
    return res.status(500).json({ error: 'Failed to submit test attempt.' });
  }
}
