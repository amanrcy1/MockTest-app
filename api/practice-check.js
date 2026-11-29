import { applyCors } from './_cors.js';
import { admin, hasFirestoreAccess, verifyAuth } from './_firebaseAdmin.js';
import { resolveDisplayedCorrectLetter } from './_attemptEngine.js';
import { fetchQuestionsAndKeysByIds } from './_questionStore.js';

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
    const { attemptId, questionId, selectedAnswer = null } = req.body || {};
    if (!attemptId || !questionId) {
      return res.status(400).json({ error: 'attemptId and questionId are required.' });
    }

    const db = admin.firestore();
    const attemptRef = db.collection('testAttempts').doc(attemptId);
    const attemptSnap = await attemptRef.get();
    if (!attemptSnap.exists) {
      return res.status(404).json({ error: 'Attempt not found.' });
    }

    const attempt = attemptSnap.data();
    if (attempt.userId !== decodedToken.uid) {
      return res.status(403).json({ error: 'You do not own this attempt.' });
    }
    if (!attempt.allowInstantReveal) {
      return res.status(403).json({ error: 'Solutions cannot be revealed during an exam.' });
    }
    if (!Array.isArray(attempt.questionIds) || !attempt.questionIds.includes(questionId)) {
      return res.status(400).json({ error: 'Question is not part of this attempt.' });
    }

    const { keysById } = await fetchQuestionsAndKeysByIds([questionId]);
    const keyDoc = keysById[questionId];
    if (!keyDoc?.correctAnswer) {
      return res.status(404).json({ error: 'Answer key not found.' });
    }

    const optionMap = attempt.optionMaps?.[questionId] || null;
    const displayedCorrect = resolveDisplayedCorrectLetter(keyDoc.correctAnswer, optionMap);
    const isCorrect = Boolean(selectedAnswer && selectedAnswer === displayedCorrect);

    await attemptRef.update({
      revealedQuestionIds: admin.firestore.FieldValue.arrayUnion(questionId),
    });

    return res.status(200).json({
      questionId,
      isCorrect,
      correctAnswer: displayedCorrect,
      solution: keyDoc.solution || keyDoc.explanation || '',
    });
  } catch (error) {
    console.error('practice-check error:', error);
    return res.status(500).json({ error: 'Failed to check answer.' });
  }
}
