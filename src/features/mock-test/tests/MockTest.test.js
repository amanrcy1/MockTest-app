import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import MockTestPage from '../pages/MockTestPage';
import { useAuth } from '../../../context/AuthContext';
import { __mockNavigate as mockNavigate, __mockLocation } from 'react-router-dom';
import * as hooks from '../../../hooks';
import * as mockTestService from '../services/mockTestService';

vi.mock('../../../context/AuthContext');
vi.mock('../services/mockTestService');

vi.mock('../../../hooks', () => ({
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
}));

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
});
