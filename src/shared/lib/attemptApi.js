import { auth } from './firebase';

async function getAuthHeaders() {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required.');
  }
  const idToken = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
}

function getApiBaseUrl() {
  return import.meta.env.VITE_API_URL || '/api';
}

async function parseApiResponse(response, defaultMessage) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(payload.error || defaultMessage);
    err.status = response.status;
    err.code = payload.code || (response.status === 403 ? 'permission-denied' : undefined);
    throw err;
  }
  return payload;
}

export async function startServerAttempt({
  mode = 'mock',
  examType,
  singlePaper = false,
  sectionId = null,
  sectionName = null,
  customSettings = {},
}) {
  const headers = await getAuthHeaders();
  const response = await fetch(`${getApiBaseUrl()}/attempt-start`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      mode,
      examType,
      singlePaper,
      sectionId,
      sectionName,
      customSettings,
    }),
  });
  return parseApiResponse(response, 'Failed to start test attempt.');
}

export async function submitServerAttempt({ attemptId, responses }) {
  const headers = await getAuthHeaders();
  const response = await fetch(`${getApiBaseUrl()}/attempt-submit`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      attemptId,
      responses,
    }),
  });
  return parseApiResponse(response, 'Failed to submit test attempt.');
}

export async function checkPracticeAnswer({ attemptId, questionId, selectedAnswer = null }) {
  const headers = await getAuthHeaders();
  const response = await fetch(`${getApiBaseUrl()}/practice-check`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      attemptId,
      questionId,
      selectedAnswer,
    }),
  });
  return parseApiResponse(response, 'Failed to verify answer.');
}

export async function fetchServerAttemptResult(testId, { includePercentile = true } = {}) {
  const headers = await getAuthHeaders();
  const params = new URLSearchParams({
    testId,
    includePercentile: String(includePercentile),
  });
  const response = await fetch(`${getApiBaseUrl()}/attempt-result?${params.toString()}`, {
    method: 'GET',
    headers,
  });
  return parseApiResponse(response, 'Failed to load test result.');
}

export async function fetchBookmarkedReviewQuestions() {
  const headers = await getAuthHeaders();
  const response = await fetch(`${getApiBaseUrl()}/attempt-result?scope=bookmarks`, {
    method: 'GET',
    headers,
  });
  return parseApiResponse(response, 'Failed to load bookmarked questions.');
}

export async function fetchServerLeaderboard({ examType, sectionId = null, weekOffset = 0 }) {
  const headers = await getAuthHeaders();
  const params = new URLSearchParams({
    examType,
    weekOffset: String(weekOffset),
  });
  if (sectionId) {
    params.set('sectionId', sectionId);
  }
  const response = await fetch(`${getApiBaseUrl()}/leaderboard?${params.toString()}`, {
    method: 'GET',
    headers,
  });
  return parseApiResponse(response, 'Failed to load leaderboard.');
}
