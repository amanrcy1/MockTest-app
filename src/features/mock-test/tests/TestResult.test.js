import { vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import TestResultPage from '../pages/TestResultPage';
import { getDocs } from 'firebase/firestore';
import { __mockNavigate as mockNavigate, __mockLocation } from 'react-router-dom';

vi.mock('../../../context/AuthContext', () => ({
  useAuth: () => ({ currentUser: { uid: 'user1' }, userDetails: { isAdmin: false } }),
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
      questions: mockQuestions,
      responses: mockResponses,
      examType: 'CDS',
      testMode: 'mock',
    };
    getDocs.mockResolvedValue({ docs: [], forEach: vi.fn() });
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

  it('should calculate percentile from firestore', async () => {
    render(<TestResultPage />);
    await waitFor(() => expect(getDocs).toHaveBeenCalled());
  });

  it('should show subject performance', async () => {
    render(<TestResultPage />);
    await waitFor(() => {
      const body = document.body.textContent;
      expect(body.toLowerCase()).toMatch(/english/);
    });
  });
});
