import { applyCors } from './_cors.js';
import { admin, hasFirestoreAccess, isUserAdmin, verifyAuth } from './_firebaseAdmin.js';
import {
  buildCohortKey,
  computeCohortPercentile,
  normalizeOptionsMap,
  resolveDisplayedCorrectLetter,
  stripProtectedFields,
} from './_attemptEngine.js';
import { fetchQuestionsAndKeysByIds } from './_questionStore.js';

async function handleBookmarkReview(req, res, decodedToken) {
  const db = admin.firestore();
  const bookmarksSnap = await db
    .collection('bookmarks')
    .where('userId', '==', decodedToken.uid)
    .get();

  const rawBookmarks = bookmarksSnap.docs.map((docSnap) => ({
    id: docSnap.id,
    ...docSnap.data(),
  }));

  if (rawBookmarks.length === 0) {
    return res.status(200).json({ bookmarks: [] });
  }

  const questionIds = Array.from(
    new Set(rawBookmarks.map((b) => b.questionId).filter(Boolean))
  );

  const adminUser = await isUserAdmin(decodedToken.uid);
  const unlockedQuestionIds = new Set();
  const activeUnreleasedExamQuestionIds = new Set();

  const [{ questionsById, keysById }, testsSnap, attemptsSnap] = await Promise.all([
    fetchQuestionsAndKeysByIds(questionIds),
    adminUser
      ? Promise.resolve(null)
      : db
          .collection('tests')
          .where('userId', '==', decodedToken.uid)
          .where('completed', '==', true)
          .get(),
    adminUser
      ? Promise.resolve(null)
      : db.collection('testAttempts').where('userId', '==', decodedToken.uid).get(),
  ]);

  if (!adminUser) {
    testsSnap?.forEach((docSnap) => {
      const data = docSnap.data() || {};
      if (
        data.userId === decodedToken.uid &&
        data.completed === true &&
        data.gradingSource === 'server' &&
        Array.isArray(data.questions)
      ) {
        data.questions.forEach((id) => unlockedQuestionIds.add(id));
      }
    });

    const nowMs = Date.now();
    attemptsSnap?.forEach((docSnap) => {
      const attempt = docSnap.data() || {};
      if (attempt.userId !== decodedToken.uid) return;
      if (attempt.allowInstantReveal && Array.isArray(attempt.revealedQuestionIds)) {
        attempt.revealedQuestionIds.forEach((id) => unlockedQuestionIds.add(id));
      }
      if (
        attempt.status === 'in_progress' &&
        !attempt.allowInstantReveal &&
        (attempt.expiresAtMs == null || attempt.expiresAtMs > nowMs) &&
        Array.isArray(attempt.questionIds)
      ) {
        attempt.questionIds.forEach((id) => activeUnreleasedExamQuestionIds.add(id));
      }
    });
  }

  const bookmarks = rawBookmarks
    .map((item) => {
      const q = questionsById[item.questionId];
      if (!q) return null;

      const key = keysById[item.questionId];
      const solutionUnlocked =
        adminUser ||
        (unlockedQuestionIds.has(item.questionId) &&
          !activeUnreleasedExamQuestionIds.has(item.questionId));

      return {
        ...item,
        solutionUnlocked,
        question: {
          ...stripProtectedFields(q),
          correctAnswer: solutionUnlocked ? (key?.correctAnswer ?? null) : null,
          solution: solutionUnlocked ? key?.solution || key?.explanation || '' : null,
        },
      };
    })
    .filter(Boolean);

  return res.status(200).json({ bookmarks });
}

export default async function handler(req, res) {
  const originAllowed = applyCors(req, res, { methods: 'GET, OPTIONS' });
  if (req.method === 'OPTIONS') return res.status(originAllowed ? 200 : 403).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method Not Allowed' });
  if (!originAllowed) return res.status(403).json({ error: 'Origin not allowed' });

  const decodedToken = await verifyAuth(req);
  if (!decodedToken) return res.status(401).json({ error: 'Unauthorized' });

  if (!hasFirestoreAccess()) {
    return res.status(503).json({ error: 'Result service is not configured.' });
  }

  try {
    const url = new URL(req.url, 'http://localhost');
    const scope = req.query?.scope || url.searchParams.get('scope');
    if (scope === 'bookmarks') {
      return await handleBookmarkReview(req, res, decodedToken);
    }

    const testId = req.query?.testId || url.searchParams.get('testId');
    const includePercentile =
      (req.query?.includePercentile ?? url.searchParams.get('includePercentile')) !== 'false';

    if (!testId) {
      return res.status(400).json({ error: 'testId is required.' });
    }

    const db = admin.firestore();
    const testSnap = await db.collection('tests').doc(testId).get();
    if (!testSnap.exists) {
      return res.status(404).json({ error: 'Test result not found.' });
    }

    const testData = testSnap.data();
    const isOwner = testData.userId === decodedToken.uid;
    const adminUser = isOwner ? false : await isUserAdmin(decodedToken.uid);
    if (!isOwner && !adminUser) {
      return res.status(403).json({ error: 'You do not have permission to view this test result.' });
    }
    if (!testData.completed) {
      return res.status(409).json({ error: 'Test attempt has not been finalized.' });
    }

    const questionIds = testData.questions || [];
    const { questionsById, keysById } = await fetchQuestionsAndKeysByIds(questionIds);

    const questions = questionIds
      .map((id) => {
        const q = questionsById[id];
        if (!q) return null;
        const key = keysById[id];
        const optionMap = testData.optionMaps?.[id] || null;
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

    let percentileInfo = null;
    const cohortKey =
      testData.cohortKey ||
      buildCohortKey({
        examType: testData.examType,
        testMode: testData.testMode || 'mock',
        singlePaper: Boolean(testData.sectionId),
        sectionId: testData.sectionId || null,
      });

    if (includePercentile) {
      if (testData.gradingSource === 'server') {
        const snap = await db
          .collection('tests')
          .where('cohortKey', '==', cohortKey)
          .where('gradingSource', '==', 'server')
          .where('completed', '==', true)
          .get();

        const trustedAttempts = snap.docs.map((d) => d.data());
        percentileInfo = {
          ...computeCohortPercentile(
            trustedAttempts,
            Number(testData.score ?? 0),
            typeof testData.timeTaken === 'number' ? testData.timeTaken : null
          ),
          cohortKey,
          trustedOnly: true,
        };
      } else {
        percentileInfo = {
          percentile: null,
          cohortSize: 0,
          cohortKey,
          trustedOnly: true,
          legacyUntrusted: true,
        };
      }
    }

    return res.status(200).json({
      testId: testSnap.id,
      userId: testData.userId,
      examType: testData.examType,
      testMode: testData.testMode || 'mock',
      cohortKey,
      gradingSource: testData.gradingSource || 'legacy-client',
      gradingVersion: testData.gradingVersion || 1,
      questions,
      responses: testData.responses || [],
      percentileInfo,
    });
  } catch (error) {
    console.error('attempt-result error:', error);
    return res.status(500).json({ error: 'Failed to load test result.' });
  }
}
