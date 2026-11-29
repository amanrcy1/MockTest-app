import crypto from 'node:crypto';
import { applyCors } from './_cors.js';
import { checkRateLimit, hasFirestoreAccess, verifyAuth } from './_firebaseAdmin.js';
import { admin } from './_firebaseAdmin.js';
import {
  AttemptError,
  buildCohortKey,
  buildSectionsAndSelectQuestions,
  GRADING_VERSION,
  shuffleQuestionOptions,
} from './_attemptEngine.js';
import { fetchQuestionsByExamAdmin } from './_questionStore.js';

const RATE_LIMIT_WINDOW = 60_000;
const RATE_LIMIT_MAX = 20;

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

  if (
    await checkRateLimit(decodedToken.uid, {
      collection: 'rateLimitsAttempts',
      max: RATE_LIMIT_MAX,
      windowMs: RATE_LIMIT_WINDOW,
    })
  ) {
    return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
  }

  try {
    const {
      mode = 'mock',
      examType,
      singlePaper = false,
      sectionId = null,
      sectionName = null,
      customSettings = {},
    } = req.body || {};

    if (!examType || typeof examType !== 'string') {
      return res.status(400).json({ error: 'examType is required.' });
    }

    const allQuestions = await fetchQuestionsByExamAdmin(examType, {
      subject: mode === 'mock' && singlePaper && sectionName ? sectionName : null,
    });

    const { selectedQuestions, sectionMeta, questionSpecs, durationSeconds, allowInstantReveal } =
      buildSectionsAndSelectQuestions({
        mode,
        examType,
        singlePaper: Boolean(singlePaper),
        sectionId,
        customSettings,
        allQuestions,
      });

    const publicQuestions = [];
    const optionMaps = {};
    for (const q of selectedQuestions) {
      const { publicQuestion, optionMap } = shuffleQuestionOptions(q);
      publicQuestions.push(publicQuestion);
      optionMaps[q.id] = optionMap;
    }

    const startedAtMs = Date.now();
    const expiresAtMs = durationSeconds != null ? startedAtMs + durationSeconds * 1000 : null;
    const attemptId = crypto.randomUUID();
    const cohortKey = buildCohortKey({
      examType,
      testMode: mode,
      singlePaper: Boolean(singlePaper),
      sectionId,
    });

    await admin
      .firestore()
      .collection('testAttempts')
      .doc(attemptId)
      .set({
        attemptId,
        userId: decodedToken.uid,
        examType,
        testMode: mode,
        singlePaper: Boolean(singlePaper),
        sectionId: singlePaper ? sectionId : null,
        sectionName: singlePaper ? sectionName : null,
        customSettings: mode === 'custom' ? customSettings : null,
        cohortKey,
        gradingVersion: GRADING_VERSION,
        status: 'in_progress',
        allowInstantReveal,
        questionIds: selectedQuestions.map((q) => q.id),
        questionSpecs,
        optionMaps,
        revealedQuestionIds: [],
        startedAtMs,
        durationSeconds,
        expiresAtMs,
        createdAt: new Date(startedAtMs).toISOString(),
      });

    return res.status(200).json({
      attemptId,
      mode,
      examType,
      cohortKey,
      gradingVersion: GRADING_VERSION,
      sections: sectionMeta,
      questionSpecs,
      questions: publicQuestions,
      durationSeconds,
      startedAt: new Date(startedAtMs).toISOString(),
      expiresAt: expiresAtMs ? new Date(expiresAtMs).toISOString() : null,
    });
  } catch (error) {
    if (error instanceof AttemptError) {
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    console.error('attempt-start error:', error);
    return res.status(500).json({ error: 'Failed to start test attempt.' });
  }
}
