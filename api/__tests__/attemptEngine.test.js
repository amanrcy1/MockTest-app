import { describe, it, expect } from 'vitest';
import {
  AttemptError,
  buildCohortKey,
  buildSectionsAndSelectQuestions,
  compareLeaderboardEntries,
  computeCohortPercentile,
  gradeAttempt,
  shuffleQuestionOptions,
} from '../_attemptEngine.js';

describe('_attemptEngine', () => {
  it('strips protected answer keys and solutions when shuffling options', () => {
    const question = {
      id: 'q1',
      examType: 'CDS',
      subject: 'English',
      topic: 'Grammar',
      questionText: 'Pick A',
      options: { A: 'Alpha', B: 'Beta', C: 'Gamma', D: 'Delta' },
      correctAnswer: 'A',
      solution: 'Secret explanation',
      explanation: 'Secret',
    };

    const { publicQuestion, optionMap } = shuffleQuestionOptions(question);

    expect(publicQuestion.correctAnswer).toBeUndefined();
    expect(publicQuestion.solution).toBeUndefined();
    expect(publicQuestion.explanation).toBeUndefined();
    expect(Object.values(publicQuestion.options).sort()).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma']);
    expect(Object.values(optionMap).sort()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('grades using server answer keys, option maps, and server-controlled timing (ignoring forged values)', () => {
    const attempt = {
      status: 'in_progress',
      userId: 'user-1',
      questionIds: ['q1', 'q2'],
      questionSpecs: [
        { questionId: 'q1', marksPerQuestion: 2, negativeMarking: -0.5 },
        { questionId: 'q2', marksPerQuestion: 2, negativeMarking: -0.5 },
      ],
      optionMaps: {
        q1: { A: 'B', B: 'A', C: 'C', D: 'D' },
        q2: { A: 'A', B: 'B', C: 'C', D: 'D' },
      },
      startedAtMs: 100_000,
      durationSeconds: 120,
      expiresAtMs: 220_000,
    };

    const questionsById = {
      q1: { id: 'q1', subject: 'GK', options: { A: 'OptA', B: 'OptB', C: 'OptC', D: 'OptD' } },
      q2: { id: 'q2', subject: 'GK', options: { A: 'OptA', B: 'OptB', C: 'OptC', D: 'OptD' } },
    };
    const keysById = {
      q1: { correctAnswer: 'B', solution: 'B is right' },
      q2: { correctAnswer: 'C', solution: 'C is right' },
    };

    const graded = gradeAttempt({
      attempt,
      questionsById,
      keysById,
      submittedResponses: [
        { questionId: 'q1', selectedAnswer: 'A', marksPerQuestion: 999, timeTaken: 1 },
        { questionId: 'q2', selectedAnswer: 'D', marksPerQuestion: 999, timeTaken: 1 },
      ],
      submittedAtMs: 150_000,
    });

    // q1: user chose displayed 'A' -> maps to canonical 'B' == correct 'B' (+2)
    // q2: user chose displayed 'D' -> maps to canonical 'D' != correct 'C' (-0.5)
    expect(graded.scoreData.totalMarks).toBe(1.5);
    expect(graded.scoreData.correct).toBe(1);
    expect(graded.scoreData.incorrect).toBe(1);
    expect(graded.timeTaken).toBe(50);
    expect(graded.questionsWithSolutions[0].correctAnswer).toBe('A');
  });

  it('rejects expired attempts past the grace window', () => {
    const attempt = {
      status: 'in_progress',
      questionIds: ['q1'],
      questionSpecs: [{ questionId: 'q1', marksPerQuestion: 1, negativeMarking: 0 }],
      startedAtMs: 1_000,
      durationSeconds: 60,
      expiresAtMs: 61_000,
    };

    expect(() =>
      gradeAttempt({
        attempt,
        questionsById: { q1: { id: 'q1', options: { A: '1', B: '2', C: '3', D: '4' } } },
        keysById: { q1: { correctAnswer: 'A' } },
        submittedResponses: [{ questionId: 'q1', selectedAnswer: 'A' }],
        submittedAtMs: 120_000,
      })
    ).toThrow(AttemptError);
  });

  it('rejects invalid or mismatched question IDs and invalid answer choices', () => {
    const attempt = {
      status: 'in_progress',
      questionIds: ['q1'],
      questionSpecs: [{ questionId: 'q1', marksPerQuestion: 1, negativeMarking: 0 }],
      startedAtMs: 1_000,
      durationSeconds: 60,
      expiresAtMs: 61_000,
    };
    const deps = {
      questionsById: { q1: { id: 'q1', options: { A: '1', B: '2', C: '3', D: '4' } } },
      keysById: { q1: { correctAnswer: 'A' } },
      submittedAtMs: 10_000,
    };

    expect(() =>
      gradeAttempt({
        attempt,
        ...deps,
        submittedResponses: [{ questionId: 'injected-id', selectedAnswer: 'A' }],
      })
    ).toThrow('Question ID mismatch');

    expect(() =>
      gradeAttempt({
        attempt,
        ...deps,
        submittedResponses: [{ questionId: 'q1', selectedAnswer: 'Z' }],
      })
    ).toThrow('Invalid answer option');
  });

  it('keeps cohorts separated and applies explicit tie-breakers and trusted-only percentiles', () => {
    expect(buildCohortKey({ examType: 'CDS', testMode: 'mock', singlePaper: false })).toBe(
      'CDS::mock::full'
    );
    expect(
      buildCohortKey({
        examType: 'CDS',
        testMode: 'mock',
        singlePaper: true,
        sectionId: 'cds_english',
      })
    ).toBe('CDS::mock::cds_english');

    const sorted = [
      { userId: 'u2', score: 80, timeTaken: 500, submittedAtMs: 200 },
      { userId: 'u1', score: 80, timeTaken: 300, submittedAtMs: 300 },
      { userId: 'u3', score: 90, timeTaken: 600, submittedAtMs: 100 },
    ].sort(compareLeaderboardEntries);

    expect(sorted.map((x) => x.userId)).toEqual(['u3', 'u1', 'u2']);

    const pct = computeCohortPercentile(
      [
        { gradingSource: 'server', score: 90, timeTaken: 600 },
        { gradingSource: 'server', score: 80, timeTaken: 300 },
        { gradingSource: 'server', score: 80, timeTaken: 500 },
        { gradingSource: 'legacy-client', score: 10, timeTaken: 10 },
      ],
      80,
      300
    );

    expect(pct.cohortSize).toBe(3);
    expect(pct.percentile).toBe('33.33');
  });

  it('rejects insufficient mock question pools server-side', () => {
    expect(() =>
      buildSectionsAndSelectQuestions({
        mode: 'mock',
        examType: 'CDS',
        allQuestions: [{ id: 'q1', subject: 'English' }],
      })
    ).toThrow('Insufficient questions');
  });
});
