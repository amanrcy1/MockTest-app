import { generateExplanation } from '../../../services/aiService';
import {
  fetchServerAttemptResult,
  startServerAttempt,
  submitServerAttempt,
} from '../../../shared/lib/attemptApi';

/**
 * Start a server-authoritative mock test attempt.
 * Questions returned contain no answer keys or solutions.
 */
export async function startMockTestAttempt({
  examType,
  singlePaper = false,
  sectionId = null,
  sectionName = null,
}) {
  if (!examType) {
    throw new Error('Exam type is required');
  }

  return startServerAttempt({
    mode: 'mock',
    examType,
    singlePaper,
    sectionId,
    sectionName,
  });
}

/**
 * Submit a mock test attempt for idempotent server-side grading.
 */
export async function submitMockTestAttempt({ attemptId, responses }) {
  if (!attemptId) {
    throw new Error('Attempt ID is required to submit a test.');
  }
  if (!Array.isArray(responses) || responses.length === 0) {
    throw new Error('Cannot submit a test without responses.');
  }

  return submitServerAttempt({
    attemptId,
    responses: responses.map((r) => ({
      questionId: r.questionId,
      selectedAnswer: r.selectedAnswer ?? null,
      markedForReview: Boolean(r.markedForReview),
      visited: Boolean(r.visited),
      locked: Boolean(r.locked),
      timeTaken: Number(r.timeTaken || 0),
    })),
  });
}

/**
 * Load a finalized test result by ID from the trusted server endpoint.
 */
export async function fetchTestResultById(testId, { includePercentile = true } = {}) {
  if (!testId) return null;
  return fetchServerAttemptResult(testId, { includePercentile });
}

/**
 * Request an AI explanation for a single question from the test result review screen.
 */
export async function explainQuestionWithAi({ question, userAnswer, learningProfile = null }) {
  return generateExplanation({
    questionText: question.questionText,
    options: question.options,
    correctAnswer: question.correctAnswer,
    userAnswer,
    subject: question.subject,
    topic: question.topic,
    existingSolution: question.solution,
    learningProfile,
  });
}
