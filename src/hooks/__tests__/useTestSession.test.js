import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTestSession, clearAllTestSessions } from '../useTestSession';

describe('useTestSession', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('restores a valid session owned by the active user', () => {
    const { result } = renderHook(() =>
      useTestSession('mockTestSession', 'activeTestSession', {
        mode: 'mock',
        examType: 'CDS',
        userId: 'user-a',
      })
    );

    act(() => {
      result.current.saveSession({
        attemptId: 'att-1',
        examType: 'CDS',
        questions: [{ id: 'q1' }],
      });
    });

    const restored = result.current.loadSavedSession();
    expect(restored?.attemptId).toBe('att-1');
    expect(restored?.userId).toBe('user-a');
  });

  it('blocks restoring a session belonging to a different user or missing userId (user switching)', () => {
    localStorage.setItem(
      'mockTestSession',
      JSON.stringify({
        attemptId: 'att-a',
        userId: 'user-a',
        examType: 'CDS',
        questions: [{ id: 'q1' }],
        updatedAt: new Date().toISOString(),
      })
    );

    const { result: userBHook } = renderHook(() =>
      useTestSession('mockTestSession', 'activeTestSession', {
        mode: 'mock',
        examType: 'CDS',
        userId: 'user-b',
      })
    );

    expect(userBHook.current.loadSavedSession()).toBeNull();
    expect(localStorage.getItem('mockTestSession')).toBeNull();

    // Legacy session without userId must also be rejected for an authenticated user
    localStorage.setItem(
      'mockTestSession',
      JSON.stringify({
        attemptId: 'att-legacy',
        examType: 'CDS',
        questions: [{ id: 'q1' }],
        updatedAt: new Date().toISOString(),
      })
    );

    expect(userBHook.current.loadSavedSession()).toBeNull();
  });

  it('flushSession bypasses the 5s throttle for immediate persistence on submit or unload', () => {
    const { result } = renderHook(() =>
      useTestSession('mockTestSession', 'activeTestSession', {
        mode: 'mock',
        examType: 'CDS',
        userId: 'user-a',
      })
    );

    act(() => {
      result.current.saveSession({
        attemptId: 'att-1',
        examType: 'CDS',
        questions: [{ id: 'q1' }],
        responses: [{ questionId: 'q1', selectedAnswer: null }],
      });
    });

    // Immediate throttled saveSession within <5s should be skipped
    act(() => {
      result.current.saveSession({
        attemptId: 'att-1',
        examType: 'CDS',
        questions: [{ id: 'q1' }],
        responses: [{ questionId: 'q1', selectedAnswer: 'A' }],
      });
    });
    expect(JSON.parse(localStorage.getItem('mockTestSession')).responses[0].selectedAnswer).toBeNull();

    // flushSession must persist immediately with pending flag and latest answer
    act(() => {
      result.current.flushSession({
        attemptId: 'att-1',
        examType: 'CDS',
        questions: [{ id: 'q1' }],
        responses: [{ questionId: 'q1', selectedAnswer: 'B' }],
        submissionPending: true,
      });
    });

    const stored = JSON.parse(localStorage.getItem('mockTestSession'));
    expect(stored.responses[0].selectedAnswer).toBe('B');
    expect(stored.submissionPending).toBe(true);
  });

  it('clearAllTestSessions clears test drafts on sign-out without clearing theme', () => {
    localStorage.setItem('theme', 'dark');
    localStorage.setItem('mockTestSession', '{"attemptId":"1"}');
    localStorage.setItem('mockTestSession_sec1', '{"attemptId":"2"}');
    localStorage.setItem('practiceSession', '{"attemptId":"3"}');
    localStorage.setItem('practiceTestSession', '{"attemptId":"4"}');
    localStorage.setItem('customTestSession', '{"attemptId":"5"}');
    localStorage.setItem('activeTestSession', '{"mode":"mock"}');

    clearAllTestSessions();

    expect(localStorage.getItem('theme')).toBe('dark');
    expect(localStorage.getItem('mockTestSession')).toBeNull();
    expect(localStorage.getItem('mockTestSession_sec1')).toBeNull();
    expect(localStorage.getItem('practiceSession')).toBeNull();
    expect(localStorage.getItem('practiceTestSession')).toBeNull();
    expect(localStorage.getItem('customTestSession')).toBeNull();
    expect(localStorage.getItem('activeTestSession')).toBeNull();
  });
});
