import { describe, it, expect } from 'vitest';
import {
  computePercentileFromScores,
  computeSubjectPerformance,
  computeTimeSummary,
  computeTopicPerformance,
  getWeakestTopic,
} from '../utils/resultAnalytics';

describe('resultAnalytics', () => {
  const questions = [
    { id: 'q1', subject: 'English', topic: 'Grammar', correctAnswer: 'A' },
    { id: 'q2', subject: 'English', topic: 'Vocabulary', correctAnswer: 'B' },
    { id: 'q3', subject: 'Math', topic: 'Algebra', correctAnswer: 'C' },
  ];
  const responses = [
    { selectedAnswer: 'A', timeTaken: 10 },
    { selectedAnswer: 'D', timeTaken: 40 },
    { selectedAnswer: null, timeTaken: 0 },
  ];

  it('computes subject and topic performance and weakest topic', () => {
    expect(computeSubjectPerformance(questions, responses)).toEqual({
      English: { correct: 1, total: 2 },
      Math: { correct: 0, total: 1 },
    });

    const topics = computeTopicPerformance(questions, responses);
    expect(topics.Grammar).toEqual({ correct: 1, total: 1 });
    expect(getWeakestTopic(topics)).toEqual({ topic: 'Vocabulary', accuracy: 0 });
  });

  it('computes time summary ignoring zero-second entries', () => {
    const summary = computeTimeSummary(responses);
    expect(summary.average).toBe(25);
    expect(summary.fastest).toEqual({ index: 0, timeTaken: 10 });
    expect(summary.slowest).toEqual({ index: 1, timeTaken: 40 });
  });

  it('computes percentile accurately using numeric scores and ignores invalid values', () => {
    expect(computePercentileFromScores([10, 20, 30, 40, null, undefined, 'bad'], 30)).toBe('50.00');
    expect(computePercentileFromScores([], 10)).toBe('100');
  });
});
