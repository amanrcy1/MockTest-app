import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import PracticeModePage from '../pages/PracticeModePage';
import { useAuth } from '../../../context/AuthContext';
import { __mockNavigate as mockNavigate, __mockLocation } from 'react-router-dom';
import * as hooks from '../../../hooks';
import * as attemptApi from '../../../shared/lib/attemptApi';

vi.mock('../../../context/AuthContext');
vi.mock('../../../shared/lib/attemptApi', () => ({
  startServerAttempt: vi.fn(),
  submitServerAttempt: vi.fn(),
}));

vi.mock('../../../hooks', async () => {
  const { useAttemptReducer } = await vi.importActual('../../../hooks/useAttemptReducer');
  return {
    useAttemptReducer,
    useKeyboardShortcuts: vi.fn(),
    useNavigationBlock: vi.fn(),
    useTestSession: vi.fn(() => ({
      saveSession: vi.fn(),
      flushSession: vi.fn(),
      loadSavedSession: vi.fn().mockReturnValue(null),
      clearSession: vi.fn(),
    })),
    useBookmarks: vi.fn(() => ({
      bookmarkMap: {},
      loadBookmarks: vi.fn(),
      toggleBookmark: vi.fn(),
    })),
    useErrorReport: vi.fn(() => ({
      showReportModal: false,
      reportText: '',
      setReportText: vi.fn(),
      openReport: vi.fn(),
      closeReport: vi.fn(),
      submitReport: vi.fn(),
    })),
  };
});

vi.mock('../../../shared/config/examPatterns', () => ({
  EXAM_PATTERNS: {
    CDS: {
      name: 'CDS',
      sections: [
        {
          name: 'General Knowledge',
          totalQuestions: 1,
          marksPerQuestion: 1,
          negativeMarking: -0.33,
          duration: 60,
        },
      ],
    },
  },
}));

describe('PracticeModePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({ currentUser: { uid: 'user123' } });
    __mockLocation.state = { examType: 'CDS' };

    attemptApi.startServerAttempt.mockResolvedValue({
      attemptId: 'prac-1',
      sections: [
        {
          name: 'General Knowledge',
          startIndex: 0,
          endIndex: 0,
          marksPerQuestion: 1,
          negativeMarking: -0.33,
        },
      ],
      questions: [
        {
          id: 'q1',
          questionText: 'Which planet is closest to the Sun?',
          options: { A: 'Mercury', B: 'Venus', C: 'Earth', D: 'Mars' },
        },
      ],
    });
    attemptApi.submitServerAttempt.mockResolvedValue({
      testId: 'prac-1',
      questions: [{ id: 'q1', correctAnswer: 'A' }],
      responses: [{ questionId: 'q1', selectedAnswer: 'A' }],
      cohortKey: 'CDS:practice',
    });

    hooks.useTestSession.mockReturnValue({
      saveSession: vi.fn(),
      flushSession: vi.fn(),
      loadSavedSession: vi.fn().mockReturnValue(null),
      clearSession: vi.fn(),
    });
    hooks.useBookmarks.mockReturnValue({
      bookmarkMap: {},
      loadBookmarks: vi.fn(),
      toggleBookmark: vi.fn(),
    });
    hooks.useErrorReport.mockReturnValue({
      showReportModal: false,
      reportText: '',
      setReportText: vi.fn(),
      openReport: vi.fn(),
      closeReport: vi.fn(),
      submitReport: vi.fn(),
    });
  });

  it('redirects to test-selection when no examType is selected', async () => {
    __mockLocation.state = null;
    render(<PracticeModePage />);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/test-selection'));
  });

  it('starts a practice attempt and submits selected answers through attemptApi', async () => {
    render(<PracticeModePage />);

    const startBtn = await screen.findByRole('button', { name: /Start Practice/i });
    fireEvent.click(startBtn);

    fireEvent.click(await screen.findByText('Mercury'));

    const submitButtons = screen.getAllByRole('button', { name: /Submit/i });
    fireEvent.click(submitButtons[0]);

    const confirmButtons = await screen.findAllByRole('button', { name: /Finish|Submit Practice|Submit/i });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(attemptApi.submitServerAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          attemptId: 'prac-1',
          responses: [expect.objectContaining({ questionId: 'q1', selectedAnswer: 'A' })],
        })
      );
    });
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        '/test/result/prac-1',
        expect.objectContaining({
          state: expect.objectContaining({ testId: 'prac-1', testMode: 'practice' }),
        })
      );
    });
  });
});
