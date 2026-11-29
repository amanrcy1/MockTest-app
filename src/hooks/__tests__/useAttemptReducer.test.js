import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAttemptReducer } from '../useAttemptReducer';

describe('useAttemptReducer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const sampleQuestions = [{ id: 'q1' }, { id: 'q2' }, { id: 'q3' }];
  const sampleSections = [
    { name: 'Sec 1', startIndex: 0, endIndex: 1, duration: 10 },
    { name: 'Sec 2', startIndex: 2, endIndex: 2, duration: 10 },
  ];
  const sampleResponses = [
    { questionId: 'q1', selectedAnswer: null, markedForReview: false, visited: false, locked: false, timeTaken: 0 },
    { questionId: 'q2', selectedAnswer: null, markedForReview: false, visited: false, locked: false, timeTaken: 0 },
    { questionId: 'q3', selectedAnswer: null, markedForReview: false, visited: false, locked: false, timeTaken: 0 },
  ];

  it('selects answers, locks on navigation unless marked, and blocks edits after lock', () => {
    const { result } = renderHook(() => useAttemptReducer());

    act(() => {
      result.current.initAttempt({
        attemptId: 'att-1',
        questions: sampleQuestions,
        sections: sampleSections,
        responses: sampleResponses,
      });
    });

    act(() => {
      result.current.selectAnswer('A');
    });
    expect(result.current.state.responses[0].selectedAnswer).toBe('A');

    // Navigating away with lockCurrent locks Q1 and marks Q2 visited
    act(() => {
      result.current.navigateQuestion({ fromIndex: 0, toIndex: 1, lockCurrent: true });
    });
    expect(result.current.state.responses[0].locked).toBe(true);
    expect(result.current.state.responses[1].visited).toBe(true);
    expect(result.current.state.currentQuestionIndex).toBe(1);

    // Selecting Q1 directly again cannot overwrite locked answer
    act(() => {
      result.current.selectAnswer('B', 0);
    });
    expect(result.current.state.responses[0].selectedAnswer).toBe('A');
  });

  it('preserves restored currentQuestionIndex and section without resetting to section start', () => {
    const { result } = renderHook(() => useAttemptReducer());

    act(() => {
      result.current.restoreAttempt({
        attemptId: 'att-resume',
        questions: sampleQuestions,
        sections: sampleSections,
        responses: sampleResponses.map((r, i) =>
          i === 1 ? { ...r, selectedAnswer: 'C', visited: true } : r
        ),
        currentSectionIndex: 0,
        currentQuestionIndex: 1,
        submissionPending: false,
      });
    });

    expect(result.current.state.currentSectionIndex).toBe(0);
    expect(result.current.state.currentQuestionIndex).toBe(1);
    expect(result.current.state.responses[1].selectedAnswer).toBe('C');
  });

  it('records spent time synchronously and returns updated responses for flush/submit', () => {
    const { result } = renderHook(() => useAttemptReducer());

    act(() => {
      result.current.initAttempt({
        attemptId: 'att-time',
        questions: sampleQuestions,
        sections: sampleSections,
        responses: sampleResponses,
      });
    });

    act(() => {
      result.current.resetQuestionClock(0);
    });

    vi.advanceTimersByTime(4200);

    let flushed;
    act(() => {
      result.current.selectAnswer('D', 0);
    });
    act(() => {
      flushed = result.current.recordTimeSpent();
    });

    expect(flushed[0].selectedAnswer).toBe('D');
    expect(flushed[0].timeTaken).toBe(4);
  });
});
