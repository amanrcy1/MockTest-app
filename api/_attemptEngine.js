import crypto from 'node:crypto';
import { getISOWeek, getISOWeekYear, startOfWeek } from 'date-fns';
import { EXAM_PATTERNS } from './_examConfig.js';

export const GRADING_VERSION = 2;
export const SUBMISSION_GRACE_MS = 30_000;
export const MAX_UNTIMED_DURATION_SECONDS = 12 * 3600;
const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

export class AttemptError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function normalizeOptionsMap(question) {
  if (Array.isArray(question?.options)) {
    return {
      A: String(question.options[0] ?? ''),
      B: String(question.options[1] ?? ''),
      C: String(question.options[2] ?? ''),
      D: String(question.options[3] ?? ''),
    };
  }
  if (question?.options && typeof question.options === 'object') {
    return {
      A: String(question.options.A ?? ''),
      B: String(question.options.B ?? ''),
      C: String(question.options.C ?? ''),
      D: String(question.options.D ?? ''),
    };
  }
  return {
    A: String(question?.optionA ?? ''),
    B: String(question?.optionB ?? ''),
    C: String(question?.optionC ?? ''),
    D: String(question?.optionD ?? ''),
  };
}

export function stripProtectedFields(question, overriddenOptions = null) {
  return {
    id: question.id,
    examType: question.examType || '',
    subject: question.subject || '',
    topic: question.topic || '',
    subtopic: question.subtopic ?? null,
    difficulty: question.difficulty || 'Medium',
    questionText: question.questionText || '',
    options: overriddenOptions || normalizeOptionsMap(question),
  };
}

function shuffleWithRandom(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function shuffleQuestionOptions(question) {
  const canonicalOptions = normalizeOptionsMap(question);
  const pairs = OPTION_LETTERS.map((letter) => ({
    canonical: letter,
    text: canonicalOptions[letter],
  }));

  const shuffled = shuffleWithRandom(pairs);
  const displayedOptions = {};
  const optionMap = {};

  shuffled.forEach((entry, idx) => {
    const displayedLetter = OPTION_LETTERS[idx];
    displayedOptions[displayedLetter] = entry.text;
    optionMap[displayedLetter] = entry.canonical;
  });

  return {
    publicQuestion: stripProtectedFields(question, displayedOptions),
    optionMap,
  };
}

export function buildCohortKey({ examType, testMode, singlePaper = false, sectionId = null }) {
  if (testMode === 'mock') {
    return singlePaper && sectionId ? `${examType}::mock::${sectionId}` : `${examType}::mock::full`;
  }
  return `${examType}::${testMode}`;
}

export function getWeeklyCohortDocId(cohortKey, date = new Date()) {
  const weekStart = startOfWeek(date, { weekStartsOn: 1 });
  const weekNumber = getISOWeek(weekStart);
  const yearNumber = getISOWeekYear(weekStart);
  const safeCohort = String(cohortKey || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${safeCohort}_${yearNumber}_W${weekNumber}`;
}

export function resolveDisplayedCorrectLetter(canonicalCorrect, optionMap) {
  if (!canonicalCorrect) return null;
  const upper = String(canonicalCorrect).toUpperCase();
  if (!optionMap) return upper;
  for (const [displayed, canonical] of Object.entries(optionMap)) {
    if (canonical === upper) return displayed;
  }
  return upper;
}

export function buildSectionsAndSelectQuestions({
  mode,
  examType,
  singlePaper = false,
  sectionId = null,
  customSettings = {},
  allQuestions = [],
}) {
  const pattern = EXAM_PATTERNS[examType];
  if (!pattern) {
    throw new AttemptError(400, 'invalid-exam', 'Unsupported examType.');
  }

  if (mode === 'mock') {
    const shuffled = shuffleWithRandom(allQuestions);

    if (singlePaper && sectionId) {
      const target = pattern.sections.find((s) => s.id === sectionId);
      if (!target) {
        throw new AttemptError(400, 'invalid-section', 'Invalid paper section.');
      }
      const sectionQuestions = shuffled.filter((q) => q.subject === target.name);
      if (sectionQuestions.length < target.totalQuestions) {
        throw new AttemptError(
          400,
          'insufficient-questions',
          `Insufficient questions. Need ${target.totalQuestions}, have ${sectionQuestions.length}`
        );
      }
      const selected = sectionQuestions.slice(0, target.totalQuestions);
      const sectionMeta = [{ ...target, startIndex: 0, endIndex: selected.length - 1 }];
      const specs = selected.map((q) => ({
        questionId: q.id,
        marksPerQuestion: target.marksPerQuestion ?? 1,
        negativeMarking: target.negativeMarking ?? 0,
      }));
      return {
        selectedQuestions: selected,
        sectionMeta,
        questionSpecs: specs,
        durationSeconds: target.duration * 60,
        allowInstantReveal: false,
      };
    }

    const totalRequired = pattern.sections.reduce((sum, s) => sum + s.totalQuestions, 0);
    if (shuffled.length < totalRequired) {
      throw new AttemptError(
        400,
        'insufficient-questions',
        `Insufficient questions. Need ${totalRequired}, have ${shuffled.length}`
      );
    }

    let remaining = [...shuffled];
    const selectedQuestions = [];
    const sectionMeta = [];
    const specs = [];

    for (const section of pattern.sections) {
      let sectionQs = remaining.filter((q) => q.subject === section.name).slice(0, section.totalQuestions);
      const usedIds = new Set(sectionQs.map((q) => q.id));
      remaining = remaining.filter((q) => !usedIds.has(q.id));

      if (sectionQs.length < section.totalQuestions) {
        const needed = section.totalQuestions - sectionQs.length;
        const fallback = remaining.slice(0, needed);
        sectionQs = sectionQs.concat(fallback);
        const fallbackIds = new Set(fallback.map((q) => q.id));
        remaining = remaining.filter((q) => !fallbackIds.has(q.id));
      }

      const startIndex = selectedQuestions.length;
      selectedQuestions.push(...sectionQs);
      sectionMeta.push({ ...section, startIndex, endIndex: selectedQuestions.length - 1 });
      for (const q of sectionQs) {
        specs.push({
          questionId: q.id,
          marksPerQuestion: section.marksPerQuestion ?? 1,
          negativeMarking: section.negativeMarking ?? 0,
        });
      }
    }

    const durationSeconds = sectionMeta.reduce((sum, s) => sum + s.duration * 60, 0);
    return {
      selectedQuestions,
      sectionMeta,
      questionSpecs: specs,
      durationSeconds,
      allowInstantReveal: false,
    };
  }

  if (mode === 'practice') {
    if (allQuestions.length === 0) {
      throw new AttemptError(400, 'insufficient-questions', 'No practice questions available.');
    }
    const selected = shuffleWithRandom(allQuestions);
    const firstSection = pattern.sections[0] || {};
    const marksPerQuestion = firstSection.marksPerQuestion ?? 2;
    const negativeMarking = firstSection.negativeMarking ?? -0.66;
    const sectionMeta = [
      {
        name: firstSection.name || 'Practice',
        totalQuestions: selected.length,
        marksPerQuestion,
        negativeMarking,
        startIndex: 0,
        endIndex: selected.length - 1,
      },
    ];
    return {
      selectedQuestions: selected,
      sectionMeta,
      questionSpecs: selected.map((q) => ({
        questionId: q.id,
        marksPerQuestion,
        negativeMarking,
      })),
      durationSeconds: null,
      allowInstantReveal: true,
    };
  }

  if (mode === 'custom') {
    let filtered = [...allQuestions];
    if (Array.isArray(customSettings.subjects) && customSettings.subjects.length > 0) {
      const allowedSubjects = new Set(customSettings.subjects);
      filtered = filtered.filter((q) => allowedSubjects.has(q.subject));
    }
    if (Array.isArray(customSettings.topics) && customSettings.topics.length > 0) {
      const allowedTopics = new Set(customSettings.topics);
      filtered = filtered.filter((q) => allowedTopics.has(q.topic));
    }
    if (customSettings.difficulty && customSettings.difficulty !== 'all') {
      filtered = filtered.filter((q) => q.difficulty === customSettings.difficulty);
    }

    if (filtered.length === 0) {
      throw new AttemptError(400, 'insufficient-questions', 'No questions match selected filters.');
    }

    if (customSettings.shuffleQuestions !== false) {
      filtered = shuffleWithRandom(filtered);
    }

    const requestedCount = Math.max(1, Math.min(200, Number(customSettings.numberOfQuestions || 20)));
    const selected = filtered.slice(0, requestedCount);
    const hasTimer = Boolean(customSettings.hasTimer);
    const timeLimitMins = Math.max(1, Math.min(300, Number(customSettings.timeLimit || 30)));
    const negativeMarking = customSettings.negativeMarking ? -1 / 3 : 0;

    return {
      selectedQuestions: selected,
      sectionMeta: [],
      questionSpecs: selected.map((q) => ({
        questionId: q.id,
        marksPerQuestion: 1,
        negativeMarking,
      })),
      durationSeconds: hasTimer ? timeLimitMins * 60 : null,
      allowInstantReveal: Boolean(customSettings.showInstantFeedback),
    };
  }

  throw new AttemptError(400, 'invalid-mode', 'Unsupported test mode.');
}

export function gradeAttempt({
  attempt,
  questionsById,
  keysById,
  submittedResponses,
  submittedAtMs,
}) {
  if (!attempt || attempt.status !== 'in_progress') {
    throw new AttemptError(409, 'attempt-not-active', 'Attempt is not active.');
  }

  if (
    attempt.expiresAtMs != null &&
    Number.isFinite(attempt.expiresAtMs) &&
    submittedAtMs > attempt.expiresAtMs + SUBMISSION_GRACE_MS
  ) {
    throw new AttemptError(409, 'attempt-expired', 'Attempt time limit has expired.');
  }

  const questionIds = Array.isArray(attempt.questionIds) ? attempt.questionIds : [];
  if (!Array.isArray(submittedResponses) || submittedResponses.length !== questionIds.length) {
    throw new AttemptError(400, 'invalid-responses', 'Responses do not match attempt questions.');
  }

  let correct = 0;
  let incorrect = 0;
  let skipped = 0;
  let totalMarks = 0;

  const gradedResponses = [];
  const questionsWithSolutions = [];

  for (let i = 0; i < questionIds.length; i += 1) {
    const expectedId = questionIds[i];
    const submitted = submittedResponses[i] || {};
    if (submitted.questionId && submitted.questionId !== expectedId) {
      throw new AttemptError(400, 'invalid-question-id', `Question ID mismatch at index ${i}.`);
    }

    const questionDoc = questionsById[expectedId];
    const keyDoc = keysById[expectedId];
    if (!questionDoc || !keyDoc?.correctAnswer) {
      throw new AttemptError(400, 'missing-question-key', `Question key unavailable for ${expectedId}.`);
    }

    const rawAnswer = submitted.selectedAnswer ?? null;
    if (rawAnswer !== null && !OPTION_LETTERS.includes(rawAnswer)) {
      throw new AttemptError(400, 'invalid-answer', `Invalid answer option at index ${i}.`);
    }

    const optionMap = attempt.optionMaps?.[expectedId] || null;
    const canonicalSelected = rawAnswer && optionMap ? optionMap[rawAnswer] || rawAnswer : rawAnswer;
    const canonicalCorrect = String(keyDoc.correctAnswer).toUpperCase();
    const displayedCorrect = resolveDisplayedCorrectLetter(canonicalCorrect, optionMap);

    const spec = attempt.questionSpecs?.[i] || { marksPerQuestion: 1, negativeMarking: 0 };
    const marksPerQuestion = Number(spec.marksPerQuestion ?? 1);
    const negativeMarking = Number(spec.negativeMarking ?? 0);

    let isCorrect = false;
    if (!canonicalSelected) {
      skipped += 1;
    } else if (canonicalSelected === canonicalCorrect) {
      correct += 1;
      totalMarks += marksPerQuestion;
      isCorrect = true;
    } else {
      incorrect += 1;
      totalMarks += negativeMarking;
    }

    const displayedOptions = {};
    if (optionMap) {
      const canonicalOpts = normalizeOptionsMap(questionDoc);
      for (const letter of OPTION_LETTERS) {
        displayedOptions[letter] = canonicalOpts[optionMap[letter]] ?? canonicalOpts[letter];
      }
    }

    gradedResponses.push({
      questionId: expectedId,
      selectedAnswer: rawAnswer,
      correctAnswer: displayedCorrect,
      isCorrect,
      markedForReview: Boolean(submitted.markedForReview),
      visited: Boolean(submitted.visited),
      locked: Boolean(submitted.locked),
      timeTaken: Math.max(0, Math.min(3600, Number(submitted.timeTaken || 0))),
      marksPerQuestion,
      negativeMarking,
      subject: questionDoc.subject || 'General',
    });

    questionsWithSolutions.push({
      ...stripProtectedFields(questionDoc, optionMap ? displayedOptions : null),
      correctAnswer: displayedCorrect,
      solution: keyDoc.solution || keyDoc.explanation || '',
    });
  }

  const totalQuestions = questionIds.length;
  const attempted = correct + incorrect;
  const accuracy = totalQuestions > 0 ? ((correct / totalQuestions) * 100).toFixed(2) : '0';
  const attemptedAccuracy = attempted > 0 ? ((correct / attempted) * 100).toFixed(2) : '0';

  const rawElapsedSeconds = Math.max(0, Math.round((submittedAtMs - attempt.startedAtMs) / 1000));
  const timeTaken =
    attempt.durationSeconds != null
      ? Math.min(attempt.durationSeconds, rawElapsedSeconds)
      : Math.min(MAX_UNTIMED_DURATION_SECONDS, rawElapsedSeconds);

  return {
    scoreData: {
      correct,
      incorrect,
      skipped,
      totalMarks,
      totalQuestions,
      attempted,
      accuracy,
      attemptedAccuracy,
    },
    gradedResponses,
    questionsWithSolutions,
    timeTaken,
    timeRemaining:
      attempt.durationSeconds != null ? Math.max(0, attempt.durationSeconds - timeTaken) : null,
  };
}

export function compareLeaderboardEntries(a, b) {
  const scoreDiff = Number(b.score ?? 0) - Number(a.score ?? 0);
  if (scoreDiff !== 0) return scoreDiff;

  const timeA = typeof a.timeTaken === 'number' ? a.timeTaken : Number.POSITIVE_INFINITY;
  const timeB = typeof b.timeTaken === 'number' ? b.timeTaken : Number.POSITIVE_INFINITY;
  if (timeA !== timeB) return timeA - timeB;

  const subA = typeof a.submittedAtMs === 'number' ? a.submittedAtMs : Number.POSITIVE_INFINITY;
  const subB = typeof b.submittedAtMs === 'number' ? b.submittedAtMs : Number.POSITIVE_INFINITY;
  if (subA !== subB) return subA - subB;

  return String(a.userId || '').localeCompare(String(b.userId || ''));
}

export function computeCohortPercentile(trustedAttempts, myScore, myTimeTaken = null) {
  const valid = (trustedAttempts || []).filter(
    (entry) =>
      entry?.gradingSource === 'server' &&
      typeof entry.score === 'number' &&
      Number.isFinite(entry.score)
  );
  if (valid.length === 0) {
    return { percentile: '100.00', cohortSize: 0 };
  }

  const behindMe = valid.filter((entry) => {
    if (entry.score < myScore) return true;
    if (
      entry.score === myScore &&
      typeof myTimeTaken === 'number' &&
      typeof entry.timeTaken === 'number' &&
      entry.timeTaken > myTimeTaken
    ) {
      return true;
    }
    return false;
  }).length;

  return {
    percentile: ((behindMe / valid.length) * 100).toFixed(2),
    cohortSize: valid.length,
  };
}
