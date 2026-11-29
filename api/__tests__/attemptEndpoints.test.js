import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockState = {
  uid: 'owner-1',
  isAdmin: false,
  attempts: new Map(),
  tests: new Map(),
  leaderboards: new Map(),
  questions: new Map(),
  keys: new Map(),
};

vi.mock('../_firebaseAdmin.js', () => {
  const createDocRef = (collectionName, docId) => ({
    _collectionName: collectionName,
    _docId: docId,
    async get() {
      const store =
        collectionName === 'testAttempts'
          ? mockState.attempts
          : collectionName === 'tests'
            ? mockState.tests
            : mockState.leaderboards;
      const data = store.get(docId);
      return {
        exists: Boolean(data),
        id: docId,
        data: () => (data ? { ...data } : undefined),
      };
    },
    async set(data) {
      const store =
        collectionName === 'testAttempts'
          ? mockState.attempts
          : collectionName === 'tests'
            ? mockState.tests
            : mockState.leaderboards;
      store.set(docId, { ...data });
    },
    async update(patch) {
      const store =
        collectionName === 'testAttempts'
          ? mockState.attempts
          : collectionName === 'tests'
            ? mockState.tests
            : mockState.leaderboards;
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

  let txLock = Promise.resolve();
  const firestoreInstance = {
    collection: (name) => ({
      doc: (id) => createDocRef(name, id),
      where: () => ({
        where: () => ({
          where: () => ({
            async get() {
              const docs = [];
              for (const [id, data] of mockState.tests.entries()) {
                docs.push({ id, data: () => ({ ...data }) });
              }
              return { docs, forEach: (cb) => docs.forEach(cb) };
            },
          }),
        }),
      }),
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
});
