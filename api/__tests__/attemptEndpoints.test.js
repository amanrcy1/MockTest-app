import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockState = {
  uid: 'owner-1',
  isAdmin: false,
  attempts: new Map(),
  tests: new Map(),
  bookmarks: new Map(),
  leaderboards: new Map(),
  questions: new Map(),
  keys: new Map(),
};

vi.mock('../_firebaseAdmin.js', () => {
  const getStore = (collectionName) => {
    if (collectionName === 'testAttempts') return mockState.attempts;
    if (collectionName === 'tests') return mockState.tests;
    if (collectionName === 'bookmarks') return mockState.bookmarks;
    return mockState.leaderboards;
  };

  const createDocRef = (collectionName, docId) => ({
    _collectionName: collectionName,
    _docId: docId,
    async get() {
      const store = getStore(collectionName);
      const data = store.get(docId);
      return {
        exists: Boolean(data),
        id: docId,
        data: () => (data ? { ...data } : undefined),
      };
    },
    async set(data) {
      getStore(collectionName).set(docId, { ...data });
    },
    async update(patch) {
      const store = getStore(collectionName);
      const existing = store.get(docId) || {};
      const next = { ...existing };
      for (const [k, v] of Object.entries(patch)) {
        if (v && v.__union) {
          next[k] = Array.from(new Set([...(next[k] || []), ...v.__union]));
        } else {
          next[k] = v;
        }
      }
      store.set(docId, next);
    },
  });

  const makeQuery = (collectionName, filters = []) => ({
    where: (field, op, value) => makeQuery(collectionName, [...filters, { field, op, value }]),
    async get() {
      const store = getStore(collectionName);
      const docs = [];
      for (const [id, data] of store.entries()) {
        const matches = filters.every((f) => f.op === '==' && data[f.field] === f.value);
        if (matches) {
          docs.push({ id, data: () => ({ ...data }) });
        }
      }
      return { docs, forEach: (cb) => docs.forEach(cb) };
    },
  });

  let txLock = Promise.resolve();
  const firestoreInstance = {
    collection: (name) => ({
      doc: (id) => createDocRef(name, id),
      where: (field, op, value) => makeQuery(name, [{ field, op, value }]),
    }),
    async runTransaction(fn) {
      const run = txLock.then(() => {
        const tx = {
          async get(ref) {
            return ref.get();
          },
          set(ref, data) {
            return ref.set(data);
          },
          update(ref, patch) {
            return ref.update(patch);
          },
        };
        return fn(tx);
      });
      txLock = run.catch(() => {});
      return run;
    },
  };

  return {
    verifyAuth: vi.fn(async (req) =>
      req.headers.authorization ? { uid: mockState.uid } : null
    ),
    hasFirestoreAccess: vi.fn(() => true),
    checkRateLimit: vi.fn(async () => false),
    isUserAdmin: vi.fn(async () => mockState.isAdmin),
    getUserPublicDisplay: vi.fn(async () => ({ displayName: 'Owner', photoURL: null })),
    admin: {
      firestore: Object.assign(() => firestoreInstance, {
        FieldValue: {
          arrayUnion: (val) => ({ __union: [val] }),
        },
      }),
    },
  };
});

vi.mock('../_questionStore.js', () => ({
  fetchQuestionsAndKeysByIds: vi.fn(async (ids) => {
    const questionsById = {};
    const keysById = {};
    for (const id of ids) {
      if (mockState.questions.has(id)) questionsById[id] = mockState.questions.get(id);
      if (mockState.keys.has(id)) keysById[id] = mockState.keys.get(id);
    }
    return { questionsById, keysById };
  }),
  fetchQuestionsByExamAdmin: vi.fn(async () => Array.from(mockState.questions.values())),
}));

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
  return res;
}

describe('attempt and result API endpoints', () => {
  beforeEach(() => {
    mockState.uid = 'owner-1';
    mockState.isAdmin = false;
    mockState.attempts.clear();
    mockState.tests.clear();
    mockState.bookmarks.clear();
    mockState.leaderboards.clear();
    mockState.questions.clear();
    mockState.keys.clear();

    mockState.questions.set('q1', {
      id: 'q1',
      examType: 'CDS',
      subject: 'English',
      topic: 'Grammar',
      questionText: 'Choose correct option',
      options: { A: 'One', B: 'Two', C: 'Three', D: 'Four' },
    });
    mockState.keys.set('q1', {
      correctAnswer: 'B',
      solution: 'Two is correct.',
    });
  });

  it('finalizes idempotently on concurrent and retried submissions without creating duplicates', async () => {
    const { default: submitHandler } = await import('../attempt-submit.js');

    mockState.attempts.set('att-1', {
      attemptId: 'att-1',
      userId: 'owner-1',
      examType: 'CDS',
      testMode: 'mock',
      cohortKey: 'CDS::mock::full',
      status: 'in_progress',
      allowInstantReveal: false,
      questionIds: ['q1'],
      questionSpecs: [{ questionId: 'q1', marksPerQuestion: 1, negativeMarking: -0.33 }],
      optionMaps: { q1: { A: 'A', B: 'B', C: 'C', D: 'D' } },
      startedAtMs: Date.now() - 10_000,
      durationSeconds: 120,
      expiresAtMs: Date.now() + 110_000,
    });

    const makeReq = () => ({
      method: 'POST',
      headers: { authorization: 'Bearer tok', host: 'mockzam.vercel.app' },
      body: {
        attemptId: 'att-1',
        userId: 'attacker-uid', // forged
        score: 999, // forged
        responses: [{ questionId: 'q1', selectedAnswer: 'B' }],
      },
    });

    const res1 = makeRes();
    const res2 = makeRes();
    await Promise.all([submitHandler(makeReq(), res1), submitHandler(makeReq(), res2)]);

    expect(res1.statusCode).toBe(200);
    expect(res2.statusCode).toBe(200);
    expect(mockState.tests.size).toBe(1);
    expect(mockState.tests.get('att-1').userId).toBe('owner-1');
    expect(mockState.tests.get('att-1').score).toBe(1);
    expect(res1.body.alreadyFinalized !== res2.body.alreadyFinalized).toBe(true);

    // Subsequent retry
    const res3 = makeRes();
    await submitHandler(makeReq(), res3);
    expect(res3.statusCode).toBe(200);
    expect(res3.body.alreadyFinalized).toBe(true);
    expect(res3.body.scoreData.totalMarks).toBe(1);
  });

  it('blocks non-owner users from submitting or reading another user private attempt/result', async () => {
    const { default: submitHandler } = await import('../attempt-submit.js');
    const { default: resultHandler } = await import('../attempt-result.js');

    mockState.attempts.set('att-2', {
      attemptId: 'att-2',
      userId: 'owner-1',
      status: 'in_progress',
      questionIds: ['q1'],
    });
    mockState.tests.set('test-2', {
      userId: 'owner-1',
      examType: 'CDS',
      testMode: 'mock',
      cohortKey: 'CDS::mock::full',
      gradingSource: 'server',
      completed: true,
      score: 1,
      questions: ['q1'],
      responses: [{ questionId: 'q1', selectedAnswer: 'B' }],
    });

    mockState.uid = 'other-user';
    const subRes = makeRes();
    await submitHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok', host: 'mockzam.vercel.app' },
        body: { attemptId: 'att-2', responses: [] },
      },
      subRes
    );
    expect(subRes.statusCode).toBe(403);

    const readRes = makeRes();
    await resultHandler(
      {
        method: 'GET',
        url: '/api/attempt-result?testId=test-2',
        query: { testId: 'test-2' },
        headers: { authorization: 'Bearer tok', host: 'mockzam.vercel.app' },
      },
      readRes
    );
    expect(readRes.statusCode).toBe(403);

    // Admin can legitimately read result
    mockState.isAdmin = true;
    const adminRes = makeRes();
    await resultHandler(
      {
        method: 'GET',
        url: '/api/attempt-result?testId=test-2',
        query: { testId: 'test-2' },
        headers: { authorization: 'Bearer tok', host: 'mockzam.vercel.app' },
      },
      adminRes
    );
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.body.questions[0].correctAnswer).toBe('B');
  });

  it('forbids revealing answers via practice-check during an exam attempt', async () => {
    const { default: checkHandler } = await import('../practice-check.js');

    mockState.attempts.set('att-exam', {
      attemptId: 'att-exam',
      userId: 'owner-1',
      allowInstantReveal: false,
      questionIds: ['q1'],
    });

    const res = makeRes();
    await checkHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer tok', host: 'mockzam.vercel.app' },
        body: { attemptId: 'att-exam', questionId: 'q1', selectedAnswer: 'A' },
      },
      res
    );
    expect(res.statusCode).toBe(403);
  });

  it('withholds unreleased exam solutions for bookmarks alone and unlocks only after completion or practice reveal', async () => {
    const { default: resultHandler } = await import('../attempt-result.js');

    mockState.questions.set('q2', {
      id: 'q2',
      examType: 'CDS',
      subject: 'Math',
      topic: 'Algebra',
      questionText: 'Practice Q',
      options: { A: '1', B: '2', C: '3', D: '4' },
    });
    mockState.keys.set('q2', {
      correctAnswer: 'C',
      solution: 'Practice solution.',
    });

    mockState.questions.set('q3', {
      id: 'q3',
      examType: 'CDS',
      subject: 'GK',
      topic: 'Polity',
      questionText: 'Active Exam Q',
      options: { A: 'X', B: 'Y', C: 'Z', D: 'W' },
    });
    mockState.keys.set('q3', {
      correctAnswer: 'D',
      solution: 'Unreleased exam solution.',
    });

    // User bookmarked q1, q2, q3 (plus q3 is in an active unreleased exam, q1 only bookmarked)
    mockState.bookmarks.set('b1', { userId: 'owner-1', questionId: 'q1', examType: 'CDS' });
    mockState.bookmarks.set('b2', { userId: 'owner-1', questionId: 'q2', examType: 'CDS' });
    mockState.bookmarks.set('b3', { userId: 'owner-1', questionId: 'q3', examType: 'CDS' });

    mockState.attempts.set('att-active-exam', {
      userId: 'owner-1',
      status: 'in_progress',
      allowInstantReveal: false,
      questionIds: ['q3'],
      expiresAtMs: Date.now() + 60_000,
    });
    // Even if q3 was previously in a completed test, active unreleased exam keeps it locked
    mockState.tests.set('old-test', {
      userId: 'owner-1',
      completed: true,
      questions: ['q3'],
    });
    // q2 was revealed in practice
    mockState.attempts.set('att-practice', {
      userId: 'owner-1',
      status: 'in_progress',
      allowInstantReveal: true,
      revealedQuestionIds: ['q2'],
    });

    const res1 = makeRes();
    await resultHandler(
      {
        method: 'GET',
        url: '/api/attempt-result?scope=bookmarks',
        query: { scope: 'bookmarks' },
        headers: { authorization: 'Bearer tok', host: 'mockzam.vercel.app' },
      },
      res1
    );

    expect(res1.statusCode).toBe(200);
    const byId = Object.fromEntries(res1.body.bookmarks.map((b) => [b.questionId, b]));
    // q1: bookmark alone -> locked
    expect(byId.q1.solutionUnlocked).toBe(false);
    expect(byId.q1.question.correctAnswer).toBeNull();
    expect(byId.q1.question.solution).toBeNull();
    // q2: practice revealed -> unlocked
    expect(byId.q2.solutionUnlocked).toBe(true);
    expect(byId.q2.question.correctAnswer).toBe('C');
    expect(byId.q2.question.solution).toBe('Practice solution.');
    // q3: active unreleased exam -> locked
    expect(byId.q3.solutionUnlocked).toBe(false);
    expect(byId.q3.question.correctAnswer).toBeNull();
    expect(byId.q3.question.solution).toBeNull();

    // Finalizing the active exam and completing a server-graded test with q1 unlocks both
    mockState.attempts.set('att-active-exam', {
      userId: 'owner-1',
      status: 'finalized',
      allowInstantReveal: false,
      questionIds: ['q3'],
    });
    mockState.tests.set('new-test', {
      userId: 'owner-1',
      completed: true,
      gradingSource: 'server',
      questions: ['q1', 'q3'],
    });

    const res2 = makeRes();
    await resultHandler(
      {
        method: 'GET',
        url: '/api/attempt-result?scope=bookmarks',
        query: { scope: 'bookmarks' },
        headers: { authorization: 'Bearer tok', host: 'mockzam.vercel.app' },
      },
      res2
    );

    const byIdAfter = Object.fromEntries(res2.body.bookmarks.map((b) => [b.questionId, b]));
    expect(byIdAfter.q1.solutionUnlocked).toBe(true);
    expect(byIdAfter.q1.question.correctAnswer).toBe('B');
    expect(byIdAfter.q3.solutionUnlocked).toBe(true);
    expect(byIdAfter.q3.question.correctAnswer).toBe('D');
  });

  it('keeps bookmarked solutions locked when only a legacy browser-scored record exists, and unlocks after a server-finalized attempt', async () => {
    const { default: resultHandler } = await import('../attempt-result.js');

    mockState.bookmarks.set('b-legacy', {
      userId: 'owner-1',
      questionId: 'q1',
      examType: 'CDS',
    });

    // Legacy browser-scored record (no gradingSource: 'server')
    mockState.tests.set('legacy-browser-test', {
      userId: 'owner-1',
      completed: true,
      gradingSource: 'legacy-client',
      gradingVersion: 1,
      score: 1,
      questions: ['q1'],
    });
    // Another student's server-graded test must not unlock owner-1's bookmark either
    mockState.tests.set('other-student-server-test', {
      userId: 'other-student',
      completed: true,
      gradingSource: 'server',
      gradingVersion: 2,
      score: 1,
      questions: ['q1'],
    });

    const lockedRes = makeRes();
    await resultHandler(
      {
        method: 'GET',
        url: '/api/attempt-result?scope=bookmarks',
        query: { scope: 'bookmarks' },
        headers: { authorization: 'Bearer tok', host: 'mockzam.vercel.app' },
      },
      lockedRes
    );

    expect(lockedRes.statusCode).toBe(200);
    expect(lockedRes.body.bookmarks).toHaveLength(1);
    expect(lockedRes.body.bookmarks[0].solutionUnlocked).toBe(false);
    expect(lockedRes.body.bookmarks[0].question.correctAnswer).toBeNull();
    expect(lockedRes.body.bookmarks[0].question.solution).toBeNull();

    // Now add a server-finalized attempt owned by owner-1
    mockState.tests.set('server-graded-test', {
      userId: 'owner-1',
      completed: true,
      gradingSource: 'server',
      gradingVersion: 2,
      score: 1,
      questions: ['q1'],
    });

    const unlockedRes = makeRes();
    await resultHandler(
      {
        method: 'GET',
        url: '/api/attempt-result?scope=bookmarks',
        query: { scope: 'bookmarks' },
        headers: { authorization: 'Bearer tok', host: 'mockzam.vercel.app' },
      },
      unlockedRes
    );

    expect(unlockedRes.statusCode).toBe(200);
    expect(unlockedRes.body.bookmarks).toHaveLength(1);
    expect(unlockedRes.body.bookmarks[0].solutionUnlocked).toBe(true);
    expect(unlockedRes.body.bookmarks[0].question.correctAnswer).toBe('B');
    expect(unlockedRes.body.bookmarks[0].question.solution).toBe('Two is correct.');
  });
});
