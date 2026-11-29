import { describe, it, expect } from 'vitest';
import {
  buildInitialResponses,
  buildSectionedQuestions,
  getActiveTotalDurationSeconds,
  getRequiredQuestionCount,
} from '../utils/sectionBuilder';

const samplePattern = {
  sections: [
    { id: 'sec_eng', name: 'English', totalQuestions: 2, duration: 60, marksPerQuestion: 1, negativeMarking: -0.33 },
    { id: 'sec_gk', name: 'GK', totalQuestions: 2, duration: 30, marksPerQuestion: 2, negativeMarking: -0.66 },
  ],
};

describe('sectionBuilder', () => {
  it('builds multi-section questions with correct section metadata and fallback fill', () => {
    const questions = [
      { id: 'q1', subject: 'English' },
      { id: 'q2', subject: 'English' },
      { id: 'q3', subject: 'GK' },
      { id: 'q4', subject: 'Science' },
    ];

    const { selectedQuestions, sectionMeta } = buildSectionedQuestions(questions, samplePattern);
    expect(selectedQuestions).toHaveLength(4);
    expect(sectionMeta).toEqual([
      expect.objectContaining({ id: 'sec_eng', startIndex: 0, endIndex: 1 }),
      expect.objectContaining({ id: 'sec_gk', startIndex: 2, endIndex: 3 }),
    ]);
  });

  it('returns empty when total questions are fewer than required', () => {
    const result = buildSectionedQuestions([{ id: 'q1', subject: 'English' }], samplePattern);
    expect(result).toEqual({ selectedQuestions: [], sectionMeta: [] });
  });

  it('builds single-paper mode strictly for the requested section', () => {
    const questions = [
      { id: 'q1', subject: 'English' },
      { id: 'q2', subject: 'English' },
      { id: 'q3', subject: 'GK' },
    ];

    const result = buildSectionedQuestions(questions, samplePattern, {
      singlePaper: true,
      sectionId: 'sec_eng',
    });
    expect(result.selectedQuestions.map((q) => q.id)).toEqual(['q1', 'q2']);
    expect(result.sectionMeta[0]).toMatchObject({ startIndex: 0, endIndex: 1 });
  });

  it('builds initial responses with section-specific marking schemes', () => {
    const { selectedQuestions, sectionMeta } = buildSectionedQuestions(
      [
        { id: 'q1', subject: 'English' },
        { id: 'q2', subject: 'English' },
        { id: 'q3', subject: 'GK' },
        { id: 'q4', subject: 'GK' },
      ],
      samplePattern
    );

    const responses = buildInitialResponses(selectedQuestions, sectionMeta);
    expect(responses[0]).toMatchObject({ questionId: 'q1', marksPerQuestion: 1, negativeMarking: -0.33 });
    expect(responses[2]).toMatchObject({ questionId: 'q3', marksPerQuestion: 2, negativeMarking: -0.66 });
  });

  it('computes required counts and total durations for full and single-paper modes', () => {
    expect(getRequiredQuestionCount(samplePattern)).toBe(4);
    expect(getRequiredQuestionCount(samplePattern, true, 'sec_gk')).toBe(2);
    expect(getActiveTotalDurationSeconds(samplePattern)).toBe(5400);
    expect(getActiveTotalDurationSeconds(samplePattern, { singlePaper: true, sectionId: 'sec_gk' })).toBe(1800);
  });
});
