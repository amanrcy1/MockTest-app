import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Bookmarks from '../Bookmarks';
import { useAuth } from '../../../context/AuthContext';
import * as attemptApi from '../../../shared/lib/attemptApi';

vi.mock('../../../context/AuthContext');
vi.mock('../../../shared/lib/attemptApi');
vi.mock('../../../components', () => ({
  TopNav: () => <nav data-testid="top-nav" />,
  BottomNav: () => <nav data-testid="bottom-nav" />,
}));

describe('Bookmarks Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuth.mockReturnValue({ currentUser: { uid: 'user-1' } });
  });

  it('renders unlocked solutions and hides locked solutions for unreleased exam bookmarks', async () => {
    attemptApi.fetchBookmarkedReviewQuestions.mockResolvedValue({
      bookmarks: [
        {
          id: 'b1',
          questionId: 'q1',
          examType: 'CDS',
          solutionUnlocked: true,
          question: {
            id: 'q1',
            subject: 'English',
            topic: 'Grammar',
            questionText: 'Unlocked Question',
            options: { A: 'One', B: 'Two', C: 'Three', D: 'Four' },
            correctAnswer: 'B',
            solution: 'Two is correct.',
          },
        },
        {
          id: 'b2',
          questionId: 'q2',
          examType: 'CDS',
          solutionUnlocked: false,
          question: {
            id: 'q2',
            subject: 'Math',
            topic: 'Algebra',
            questionText: 'Locked Exam Question',
            options: { A: '1', B: '2', C: '3', D: '4' },
            correctAnswer: null,
            solution: null,
          },
        },
      ],
    });

    render(<Bookmarks />);

    await waitFor(() => {
      expect(screen.getByText('Unlocked Question')).toBeInTheDocument();
      expect(screen.getByText('Locked Exam Question')).toBeInTheDocument();
    });

    expect(screen.getByText('Solution locked')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Unlocked Question'));
    expect(screen.getByText('Two is correct.')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Locked Exam Question'));
    expect(
      screen.getByText(/Answer and explanation are locked until you complete a test/i)
    ).toBeInTheDocument();
  });
});
