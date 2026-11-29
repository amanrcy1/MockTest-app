import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import Leaderboard, { clearLeaderboardCache } from '../Leaderboard';
import { useAuth } from '../../../context/AuthContext';
import { fetchServerLeaderboard } from '../../../shared/lib/attemptApi';

vi.mock('../../../context/AuthContext');
vi.mock('../../../shared/lib/attemptApi', () => ({
  fetchServerLeaderboard: vi.fn(),
}));
vi.mock('../../../components', () => ({
  TopNav: () => <div data-testid="top-nav" />,
  BottomNav: () => <div data-testid="bottom-nav" />,
}));

describe('Leaderboard cache scoping across account switches', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearLeaderboardCache();
  });

  it('does not leak user A rank/cache to user B after switching accounts within cache TTL', async () => {
    useAuth.mockReturnValue({ currentUser: { uid: 'user-a' } });
    fetchServerLeaderboard.mockResolvedValueOnce({
      entries: [{ userId: 'user-a', userName: 'Alice', bestScore: 95, accuracy: 90, testsCount: 2 }],
      myRank: 1,
      myOutsideEntry: null,
    });

    const { rerender } = render(<Leaderboard />);
    await waitFor(() => expect(screen.getByText(/Your current rank: #1\b/)).toBeInTheDocument());
    expect(fetchServerLeaderboard).toHaveBeenCalledTimes(1);

    useAuth.mockReturnValue({ currentUser: { uid: 'user-b' } });
    fetchServerLeaderboard.mockResolvedValueOnce({
      entries: [{ userId: 'user-a', userName: 'Alice', bestScore: 95, accuracy: 90, testsCount: 2 }],
      myRank: 12,
      myOutsideEntry: { rank: 12, name: 'Bob', score: 40, accuracy: 50 },
    });

    rerender(<Leaderboard />);
    await waitFor(() => expect(screen.getByText(/Your current rank: #12\b/)).toBeInTheDocument());
    expect(fetchServerLeaderboard).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Your current rank: #1\b/)).not.toBeInTheDocument();
  });
});
