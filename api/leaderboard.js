import { addWeeks, endOfWeek, startOfWeek } from 'date-fns';
import { applyCors } from './_cors.js';
import {
  admin,
  getUserPublicDisplay,
  hasFirestoreAccess,
  verifyAuth,
} from './_firebaseAdmin.js';
import {
  buildCohortKey,
  compareLeaderboardEntries,
  getWeeklyCohortDocId,
  GRADING_VERSION,
} from './_attemptEngine.js';

export default async function handler(req, res) {
  const originAllowed = applyCors(req, res, { methods: 'GET, OPTIONS' });
  if (req.method === 'OPTIONS') return res.status(originAllowed ? 200 : 403).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method Not Allowed' });
  if (!originAllowed) return res.status(403).json({ error: 'Origin not allowed' });

  const decodedToken = await verifyAuth(req);
  if (!decodedToken) return res.status(401).json({ error: 'Unauthorized' });

  if (!hasFirestoreAccess()) {
    return res.status(503).json({ error: 'Leaderboard service is not configured.' });
  }

  try {
    const url = new URL(req.url, 'http://localhost');
    const examType = req.query?.examType || url.searchParams.get('examType') || 'CDS';
    const sectionId = req.query?.sectionId || url.searchParams.get('sectionId') || null;
    const weekOffset = Math.max(
      0,
      Math.min(12, Number(req.query?.weekOffset ?? url.searchParams.get('weekOffset') ?? 0))
    );

    const cohortKey = buildCohortKey({
      examType,
      testMode: 'mock',
      singlePaper: Boolean(sectionId),
      sectionId,
    });

    const baseDate = addWeeks(new Date(), -weekOffset);
    const weekStart = startOfWeek(baseDate, { weekStartsOn: 1 });
    const weekEnd = endOfWeek(baseDate, { weekStartsOn: 1 });
    const weeklyDocId = getWeeklyCohortDocId(cohortKey, weekStart);

    const db = admin.firestore();
    const lbRef = db.collection('leaderboards').doc(weeklyDocId);
    const lbSnap = await lbRef.get();

    let entries = [];
    if (lbSnap.exists) {
      entries = lbSnap.data()?.entries || [];
    } else {
      // Materialize minimal weekly aggregate from trusted server-graded attempts only
      const testsSnap = await db
        .collection('tests')
        .where('cohortKey', '==', cohortKey)
        .where('gradingSource', '==', 'server')
        .where('completed', '==', true)
        .get();

      const startMs = weekStart.getTime();
      const endMs = weekEnd.getTime();
      const bestByUser = new Map();

      testsSnap.forEach((docSnap) => {
        const data = docSnap.data();
        const submittedAtMs =
          typeof data.submittedAtMs === 'number'
            ? data.submittedAtMs
            : data.endTime
              ? new Date(data.endTime).getTime()
              : 0;
        if (!submittedAtMs || submittedAtMs < startMs || submittedAtMs > endMs) return;
        if (typeof data.score !== 'number' || !Number.isFinite(data.score)) return;

        const candidate = {
          userId: data.userId,
          score: data.score,
          accuracy: data.accuracy ?? '0',
          timeTaken: typeof data.timeTaken === 'number' ? data.timeTaken : null,
          submittedAtMs,
          gradingVersion: data.gradingVersion || GRADING_VERSION,
          gradingSource: 'server',
        };
        const existing = bestByUser.get(data.userId);
        if (!existing || compareLeaderboardEntries(candidate, existing) < 0) {
          bestByUser.set(data.userId, candidate);
        }
      });

      const sorted = Array.from(bestByUser.values()).sort(compareLeaderboardEntries);
      const top200 = sorted.slice(0, 200);
      const displays = await Promise.all(top200.map((item) => getUserPublicDisplay(item.userId)));

      entries = top200.map((entry, idx) => ({
        ...entry,
        name: displays[idx].displayName,
        photoURL: displays[idx].photoURL,
        isDeleted: displays[idx].isDeleted || false,
        rank: idx + 1,
      }));

      await lbRef.set({
        cohortKey,
        weeklyDocId,
        trustedOnly: true,
        gradingVersion: GRADING_VERSION,
        entries,
        updatedAt: new Date().toISOString(),
      });
    }

    const top100 = entries.slice(0, 100);
    const myIdx = entries.findIndex((e) => e.userId === decodedToken.uid);
    const myRank = myIdx >= 0 ? myIdx + 1 : null;
    const myOutsideEntry = myIdx >= 100 ? { ...entries[myIdx], rank: myIdx + 1 } : null;

    return res.status(200).json({
      cohortKey,
      weeklyDocId,
      trustedOnly: true,
      tieBreaker: 'score_desc_time_asc',
      entries: top100,
      myRank,
      myOutsideEntry,
    });
  } catch (error) {
    console.error('leaderboard error:', error);
    return res.status(500).json({ error: 'Failed to load leaderboard.' });
  }
}
