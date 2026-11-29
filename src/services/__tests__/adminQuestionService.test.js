import { describe, it, expect, vi, beforeEach } from 'vitest';
import { doc, getDocs, writeBatch } from 'firebase/firestore';
import {
  createQuestionWithKey,
  deleteQuestionWithKey,
  fetchAdminQuestionsWithKeys,
} from '../adminQuestionService';

const mockBatchSet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchDelete = vi.fn();
const mockBatchCommit = vi.fn();

vi.mock('../../config/firebase', () => ({ db: {} }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, name) => ({ _collection: name })),
  doc: vi.fn((colOrDb, nameOrId, maybeId) =>
    maybeId
      ? { _collection: nameOrId, id: maybeId }
      : { _collection: colOrDb._collection, id: 'generated-q-id' }
  ),
  getDocs: vi.fn(),
  getDoc: vi.fn(),
  query: vi.fn((...args) => args[0]),
  where: vi.fn(),
  limit: vi.fn(),
  writeBatch: vi.fn(() => ({
    set: mockBatchSet,
    update: mockBatchUpdate,
    delete: mockBatchDelete,
    commit: mockBatchCommit,
  })),
}));

describe('adminQuestionService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBatchCommit.mockResolvedValue(undefined);
  });

  it('splits public question content from protected questionKeys on create', async () => {
    const id = await createQuestionWithKey({
      examType: 'CDS',
      subject: 'English',
      questionText: 'Public prompt',
      options: { A: '1', B: '2', C: '3', D: '4' },
      correctAnswer: 'B',
      solution: 'Secret explanation',
    });

    expect(id).toBe('generated-q-id');
    expect(mockBatchSet).toHaveBeenCalledTimes(2);

    const [publicRef, publicData] = mockBatchSet.mock.calls[0];
    const [keyRef, keyData] = mockBatchSet.mock.calls[1];

    expect(publicRef._collection).toBe('questions');
    expect(publicData.correctAnswer).toBeUndefined();
    expect(publicData.solution).toBeUndefined();

    expect(keyRef._collection).toBe('questionKeys');
    expect(keyData.correctAnswer).toBe('B');
    expect(keyData.solution).toBe('Secret explanation');
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
  });

  it('merges questionKeys with legacy inline fallback for admin view', async () => {
    getDocs
      .mockResolvedValueOnce({
        docs: [
          { id: 'q1', data: () => ({ examType: 'CDS', questionText: 'Separated' }) },
          {
            id: 'q2',
            data: () => ({
              examType: 'CDS',
              questionText: 'Legacy',
              correctAnswer: 'C',
              solution: 'Legacy sol',
            }),
          },
        ],
      })
      .mockResolvedValueOnce({
        forEach: (cb) =>
          cb({
            id: 'q1',
            data: () => ({ correctAnswer: 'A', solution: 'Key sol' }),
          }),
      });

    const list = await fetchAdminQuestionsWithKeys();
    expect(list[0]).toMatchObject({ id: 'q1', correctAnswer: 'A', solution: 'Key sol' });
    expect(list[1]).toMatchObject({ id: 'q2', correctAnswer: 'C', solution: 'Legacy sol' });
  });

  it('deletes both questions and questionKeys atomically', async () => {
    await deleteQuestionWithKey('q1');
    expect(doc).toHaveBeenCalledWith(expect.anything(), 'questions', 'q1');
    expect(doc).toHaveBeenCalledWith(expect.anything(), 'questionKeys', 'q1');
    expect(writeBatch).toHaveBeenCalledTimes(1);
    expect(mockBatchDelete).toHaveBeenCalledTimes(2);
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
  });
});
