import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, screen, fireEvent } from '@testing-library/react';
import MockTestPage from '../pages/MockTestPage';
import { useAuth } from '../../../context/AuthContext';
import { __mockNavigate as mockNavigate, __mockLocation } from 'react-router-dom';
import * as hooks from '../../../hooks';
import * as mockTestService from '../services/mockTestService';

vi.mock('../../../context/AuthContext');
vi.mock('../services/mockTestService');

vi.mock('../../../components', async () => {
  const actualTimer = await vi.importActual('../../../components/test/Timer');
  return {
    Timer: actualTimer.default,
    CountdownText: actualTimer.CountdownText,
    computeRemainingSeconds: actualTimer.computeRemainingSeconds,
    ViolationModal: () => null,
    PageSpinner: ({ message }) => <div>{message || 'Loading...'}</div>,
    ResumePrompt: ({ title, onResume, onStartFresh }) => (
      <div>
        <p>{title}</p>
        <button onClick={onResume}>Resume</button>
        <button onClick={onStartFresh}>Start Fresh</button>
      </div>
    ),
    ReportModal: () => null,
  };
});

vi.mock('../../../hooks', async () => {
  const { useAttemptReducer } = await vi.importActual('../../../hooks/useAttemptReducer');
  return {
    useAttemptReducer,
    useKeyboardShortcuts: vi.fn(),
    useNavigationBlock: vi.fn(),
    useAntiCheat: vi.fn(() => ({
      enterFullscreen: vi.fn(),
      exitFullscreen: vi.fn(),
      showViolationModal: false,
      resumeTest: vi.fn(),
      violationCount: 0,
      remainingWarnings: 3,
    })),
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
      totalTime: 7200,
      sections: [
        {
          name: 'General Knowledge',
          totalQuestions: 10,
          marksPerQuestion: 1,
          negativeMarking: -0.33,
          duration: 60,
        },
      ],
    },
  },
}));

describe('MockTest Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({ currentUser: { uid: 'user123' } });
    mockTestService.startMockTestAttempt.mockResolvedValue({
      attemptId: 'att-1',
      sections: [],
      questions: [],
      durationSeconds: 3600,
    });
    __mockLocation.state = { examType: 'CDS' };

    hooks.useAntiCheat.mockReturnValue({
      enterFullscreen: vi.fn(),
      exitFullscreen: vi.fn(),
      showViolationModal: false,
      resumeTest: vi.fn(),
      violationCount: 0,
      remainingWarnings: 3,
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

  it('should redirect if no examType', async () => {
    __mockLocation.state = null;
    render(<MockTestPage />);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/test-selection'));
  });

  it('should redirect if server returns no questions', async () => {
    mockTestService.startMockTestAttempt.mockResolvedValue({
      attemptId: 'att-empty',
      sections: [],
      questions: [],
      durationSeconds: 0,
    });
    render(<MockTestPage />);
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/test-selection', expect.anything())
    );
  });

  it('should start attempt via server API service without direct Firestore reads', async () => {
    render(<MockTestPage />);
    await waitFor(() =>
      expect(mockTestService.startMockTestAttempt).toHaveBeenCalledWith(
        expect.objectContaining({ examType: 'CDS' })
      )
    );
  });

  it('should use anti-cheat measures', () => {
    render(<MockTestPage />);
    expect(hooks.useAntiCheat).toHaveBeenCalled();
  });

  it('should use navigation block', () => {
    render(<MockTestPage />);
    expect(hooks.useNavigationBlock).toHaveBeenCalled();
  });

  it('preserves answers and deduplicates concurrent submit vs expiry, retrying with the same attemptId after refresh', async () => {
    const flushSessionMock = vi.fn();
    const clearSessionMock = vi.fn();
    hooks.useTestSession.mockReturnValue({
      saveSession: vi.fn(),
      flushSession: flushSessionMock,
      loadSavedSession: vi.fn().mockReturnValue(null),
      clearSession: clearSessionMock,
    });

    mockTestService.startMockTestAttempt.mockResolvedValue({
      attemptId: 'att-race-1',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      sections: [
        {
          id: 'gk',
          name: 'General Knowledge',
          duration: 60,
          startIndex: 0,
          endIndex: 0,
          questionCount: 1,
        },
      ],
      questions: [
        {
          id: 'q1',
          questionText: 'Capital of India?',
          options: { A: 'Mumbai', B: 'New Delhi', C: 'Kolkata', D: 'Chennai' },
        },
      ],
      durationSeconds: 3600,
    });

    // Keep initial submit slow / unresolved while checking flush & concurrency guard
    let resolveSubmit;
    mockTestService.submitMockTestAttempt.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSubmit = resolve;
        })
    );

    let capturedAutoSubmit;
    hooks.useAntiCheat.mockImplementation((_active, opts) => {
      capturedAutoSubmit = opts?.onAutoSubmit;
      return {
        enterFullscreen: vi.fn(),
        exitFullscreen: vi.fn(),
        showViolationModal: false,
        resumeTest: vi.fn(),
        violationCount: 0,
        remainingWarnings: 3,
      };
    });

    const { unmount } = render(<MockTestPage />);

    // Dismiss instructions -> select option B -> open submit modal -> confirm Submit
    const startBtn = await screen.findByRole('button', { name: /Start Test/i });
    fireEvent.click(startBtn);

    const optionB = await screen.findByText('New Delhi');
    fireEvent.click(optionB);

    const submitButtons = screen.getAllByRole('button', { name: /Submit/i });
    fireEvent.click(submitButtons[0]);

    const confirmButtons = await screen.findAllByRole('button', { name: /^Submit$/i });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    // Simulate concurrent expiry / auto-submit firing right alongside manual Submit
    capturedAutoSubmit?.();

    await waitFor(() => {
      expect(mockTestService.submitMockTestAttempt).toHaveBeenCalledTimes(1);
    });
    expect(mockTestService.submitMockTestAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        attemptId: 'att-race-1',
        responses: [expect.objectContaining({ questionId: 'q1', selectedAnswer: 'B' })],
      })
    );
    expect(flushSessionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        attemptId: 'att-race-1',
        submissionPending: true,
        responses: [expect.objectContaining({ questionId: 'q1', selectedAnswer: 'B' })],
      })
    );

    // Simulate browser refresh mid-flight before slow response finishes
    const flushedPayload = flushSessionMock.mock.calls.at(-1)[0];
    unmount();
    resolveSubmit?.({ testId: 'att-race-1', scoreData: {}, questions: [], responses: [] });

    vi.clearAllMocks();
    hooks.useAntiCheat.mockReturnValue({
      enterFullscreen: vi.fn(),
      exitFullscreen: vi.fn(),
      showViolationModal: false,
      resumeTest: vi.fn(),
      violationCount: 0,
      remainingWarnings: 3,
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
    hooks.useTestSession.mockReturnValue({
      saveSession: vi.fn(),
      flushSession: vi.fn(),
      loadSavedSession: vi.fn().mockReturnValue({
        ...flushedPayload,
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        submissionPending: true,
      }),
      clearSession: clearSessionMock,
    });
    mockTestService.submitMockTestAttempt.mockResolvedValue({
      testId: 'att-race-1',
      scoreData: { totalMarks: 1, correct: 1, incorrect: 0, skipped: 0, accuracy: 100 },
      questions: [{ id: 'q1', correctAnswer: 'B' }],
      responses: [{ questionId: 'q1', selectedAnswer: 'B' }],
      cohortKey: 'CDS:full',
    });

    render(<MockTestPage />);

    // Refresh recovery must not show Start Fresh prompt and must retry idempotently with same attemptId & answer B
    expect(screen.queryByText(/Resume your last mock test/i)).not.toBeInTheDocument();

    await waitFor(() => {
      expect(mockTestService.submitMockTestAttempt).toHaveBeenCalledWith({
        attemptId: 'att-race-1',
        responses: [expect.objectContaining({ questionId: 'q1', selectedAnswer: 'B' })],
      });
    });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        '/test/result/att-race-1',
        expect.objectContaining({
          state: expect.objectContaining({ testId: 'att-race-1' }),
        })
      );
    });
    expect(clearSessionMock).toHaveBeenCalled();
  });

  it('preserves saved question index when resuming an active attempt instead of resetting to section start', async () => {
    hooks.useTestSession.mockReturnValue({
      saveSession: vi.fn(),
      flushSession: vi.fn(),
      loadSavedSession: vi.fn().mockReturnValue({
        attemptId: 'att-resume-idx',
        examType: 'CDS',
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        sectionExpiresAt: Date.now() + 200_000,
        sections: [
          {
            id: 'gk',
            name: 'General Knowledge',
            duration: 60,
            startIndex: 0,
            endIndex: 1,
            questionCount: 2,
          },
        ],
        questions: [
          { id: 'q1', questionText: 'Q1 text', options: { A: '1', B: '2', C: '3', D: '4' } },
          { id: 'q2', questionText: 'Q2 text', options: { A: 'a', B: 'b', C: 'c', D: 'd' } },
        ],
        responses: [
          { questionId: 'q1', selectedAnswer: 'A', visited: true, locked: true },
          { questionId: 'q2', selectedAnswer: 'C', visited: true, locked: false },
        ],
        currentSectionIndex: 0,
        currentQuestionIndex: 1,
        submissionPending: false,
      }),
      clearSession: vi.fn(),
    });

    render(<MockTestPage />);

    const resumeBtn = await screen.findByRole('button', { name: /Resume/i });
    fireEvent.click(resumeBtn);

    expect(await screen.findByText('Q2 text')).toBeInTheDocument();
  });
});
