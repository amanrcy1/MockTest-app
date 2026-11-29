import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTestSession } from '../useTestSession';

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
});
