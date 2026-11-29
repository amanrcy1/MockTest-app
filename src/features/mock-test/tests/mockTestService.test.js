import { describe, it, expect, vi, beforeEach } from 'vitest';
import { addDoc, getDoc, getDocs } from 'firebase/firestore';
import {
  fetchExamPercentile,
  fetchTestResultById,
  submitMockTestAttempt,
} from '../services/mockTestService';
import { testSubmitLimiter } from '../../../utils/securityUtils';

describe('mockTestService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    testSubmitLimiter.reset('user-1');
  });

  it('submits a valid mock test attempt and computes score', async () => {
    addDoc.mockResolvedValue({ id: 'test-abc' });

    const result = await submitMockTestAttempt({
      userId: 'user-1',
      examType: 'CDS',
      questions: [
        { id: 'q1', correctAnswer: 'A' },
        { id: 'q2', correctAnswer: 'B' },
      ],
      responses: [
        { selectedAnswer: 'A', marksPerQuestion: 1, negativeMarking: -0.33 },
        { selectedAnswer: 'C', marksPerQuestion: 1, negativeMarking: -0.33 },
      ],
      totalDurationSeconds: 3600,
      timeRemaining: 3000,
    });

    expect(result.testId).toBe('test-abc');
    expect(result.scoreData.correct).toBe(1);
    expect(result.scoreData.incorrect).toBe(1);
    expect(addDoc).toHaveBeenCalledTimes(1);
  });

  it('rejects unauthenticated or mismatched test submissions', async () => {
    await expect(
      submitMockTestAttempt({
        userId: null,
        examType: 'CDS',
        questions: [{ id: 'q1' }],
        responses: [{ selectedAnswer: 'A' }],
        totalDurationSeconds: 60,
        timeRemaining: 30,
      })
    ).rejects.toThrow('authenticated');

    await expect(
      submitMockTestAttempt({
        userId: 'user-1',
        examType: 'CDS',
        questions: [{ id: 'q1' }, { id: 'q2' }],
        responses: [{ selectedAnswer: 'A' }],
        totalDurationSeconds: 60,
        timeRemaining: 30,
      })
    ).rejects.toThrow('does not match');
  });

  it('blocks non-owner non-admin users from loading another user test result by ID', async () => {
    getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({
        userId: 'owner-user',
        examType: 'CDS',
        questions: ['q1'],
        responses: [{ selectedAnswer: 'A' }],
      }),
    });

    await expect(
      fetchTestResultById('test-1', { currentUserId: 'other-user', isAdmin: false })
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('allows admins to load another user test result by ID', async () => {
    getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({
        userId: 'owner-user',
        examType: 'CDS',
        testMode: 'mock',
        questions: ['q1'],
        responses: [{ selectedAnswer: 'A' }],
      }),
    });
    getDocs.mockResolvedValue({
      docs: [],
      forEach: (cb) =>
        cb({
          id: 'q1',
          data: () => ({ questionText: 'Test Q', correctAnswer: 'A' }),
        }),
    });

    const result = await fetchTestResultById('test-1', {
      currentUserId: 'admin-user',
      isAdmin: true,
    });
    expect(result.questions).toHaveLength(1);
    expect(result.userId).toBe('owner-user');
  });

  it('calculates exam percentile from stored numeric scores rather than re-scoring other users responses', async () => {
    getDocs.mockResolvedValue({
      forEach: (cb) => {
        cb({ data: () => ({ score: 10, responses: [] }) });
        cb({ data: () => ({ score: 20, responses: [] }) });
        cb({ data: () => ({ score: 40, responses: [] }) });
        cb({ data: () => ({ score: null }) });
      },
    });

    const percentile = await fetchExamPercentile({ examType: 'CDS', myScore: 30 });
    expect(percentile).toBe('66.67');
  });
});
