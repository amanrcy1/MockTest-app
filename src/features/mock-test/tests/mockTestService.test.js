import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchTestResultById,
  startMockTestAttempt,
  submitMockTestAttempt,
} from '../services/mockTestService';
import * as attemptApi from '../../../shared/lib/attemptApi';

vi.mock('../../../shared/lib/attemptApi');

describe('mockTestService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('starts a mock attempt via the authenticated attempt API', async () => {
    attemptApi.startServerAttempt.mockResolvedValue({
      attemptId: 'att-1',
      questions: [{ id: 'q1' }],
    });

    const res = await startMockTestAttempt({ examType: 'CDS' });
    expect(res.attemptId).toBe('att-1');
    expect(attemptApi.startServerAttempt).toHaveBeenCalledWith({
      mode: 'mock',
      examType: 'CDS',
      singlePaper: false,
      sectionId: null,
      sectionName: null,
    });
  });

  it('submits only attemptId and sanitized response fields (never browser score or userId)', async () => {
    attemptApi.submitServerAttempt.mockResolvedValue({ testId: 'att-1' });

    await submitMockTestAttempt({
      attemptId: 'att-1',
      responses: [
        {
          questionId: 'q1',
          selectedAnswer: 'A',
          markedForReview: false,
          visited: true,
          locked: false,
          timeTaken: 12,
          marksPerQuestion: 999,
        },
      ],
    });

    expect(attemptApi.submitServerAttempt).toHaveBeenCalledWith({
      attemptId: 'att-1',
      responses: [
        {
          questionId: 'q1',
          selectedAnswer: 'A',
          markedForReview: false,
          visited: true,
          locked: false,
          timeTaken: 12,
        },
      ],
    });
  });

  it('rejects submissions without attemptId or responses', async () => {
    await expect(submitMockTestAttempt({ attemptId: null, responses: [{}] })).rejects.toThrow(
      'Attempt ID'
    );
    await expect(submitMockTestAttempt({ attemptId: 'att-1', responses: [] })).rejects.toThrow(
      'without responses'
    );
  });

  it('loads result by ID through server endpoint', async () => {
    attemptApi.fetchServerAttemptResult.mockResolvedValue({ testId: 't1', questions: [] });
    const res = await fetchTestResultById('t1');
    expect(res.testId).toBe('t1');
    expect(attemptApi.fetchServerAttemptResult).toHaveBeenCalledWith('t1', {
      includePercentile: true,
    });
  });
});
