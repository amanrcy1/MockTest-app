import { vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import TestResultPage from '../pages/TestResultPage';
import { __mockNavigate as mockNavigate, __mockLocation } from 'react-router-dom';
import * as mockTestService from '../services/mockTestService';

vi.mock('../../../context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: { uid: 'user1' },
    userDetails: { isAdmin: false },
    loading: false,
  }),
}));

vi.mock('../services/mockTestService', () => ({
  fetchTestResultById: vi.fn(),
  explainQuestionWithAi: vi.fn(),
}));

const mockQuestions = [
  {
    id: 'q1',
    questionText: 'Q1?',
    options: { A: 'A', B: 'B', C: 'C', D: 'D' },
    correctAnswer: 'A',
    subject: 'English',
    topic: 'Grammar',
  },
  {
    id: 'q2',
    questionText: 'Q2?',
    options: { A: 'A', B: 'B', C: 'C', D: 'D' },
    correctAnswer: 'B',
    subject: 'Math',
    topic: 'Algebra',
  },
];
const mockResponses = [
  { selectedAnswer: 'A', timeTaken: 30, marksPerQuestion: 1, negativeMarking: -0.33 },
  { selectedAnswer: 'C', timeTaken: 45, marksPerQuestion: 1, negativeMarking: -0.33 },
];

describe('TestResult Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __mockLocation.state = {
      testId: 'test-1',
      questions: mockQuestions,
      responses: mockResponses,
      examType: 'CDS',
      testMode: 'mock',
    };
    mockTestService.fetchTestResultById.mockResolvedValue({
      percentileInfo: { percentile: '75.00', cohortSize: 4 },
    });
  });

  it('should render results page', async () => {
    render(<TestResultPage />);
    await waitFor(() => {
      const body = document.body.textContent;
      expect(body).toMatch(/score|result|correct/i);
    });
  });

  it('should redirect to dashboard if no test data', async () => {
    __mockLocation.state = {};
    render(<TestResultPage />);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/dashboard'));
  });

  it('should load percentile from trusted server endpoint when testId is present', async () => {
    render(<TestResultPage />);
    await waitFor(() =>
      expect(mockTestService.fetchTestResultById).toHaveBeenCalledWith('test-1', {
        includePercentile: true,
      })
    );
  });

  it('should show subject performance', async () => {
    render(<TestResultPage />);
    await waitFor(() => {
      const body = document.body.textContent;
      expect(body.toLowerCase()).toMatch(/english/);
    });
  });
});
