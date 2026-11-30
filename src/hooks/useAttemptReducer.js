import { useReducer, useCallback, useMemo, useRef, useEffect } from 'react';

export const ATTEMPT_ACTIONS = {
  INIT_ATTEMPT: 'INIT_ATTEMPT',
  RESTORE_ATTEMPT: 'RESTORE_ATTEMPT',
  SELECT_ANSWER: 'SELECT_ANSWER',
  TOGGLE_MARK: 'TOGGLE_MARK',
  CLEAR_RESPONSE: 'CLEAR_RESPONSE',
  NAVIGATE_QUESTION: 'NAVIGATE_QUESTION',
  SKIP_QUESTION: 'SKIP_QUESTION',
  RECORD_TIME_SPENT: 'RECORD_TIME_SPENT',
  SET_SUBMITTING: 'SET_SUBMITTING',
  SET_INSTANT_FEEDBACK: 'SET_INSTANT_FEEDBACK',
  REVEAL_KEY: 'REVEAL_KEY',
  MARK_VISITED: 'MARK_VISITED',
};

const initialAttemptState = {
  attemptId: null,
  expiresAt: null,
  questions: [],
  sections: [],
  responses: [],
  currentSectionIndex: 0,
  currentQuestionIndex: 0,
  submitting: false,
  submissionPending: false,
  showInstantFeedback: false,
  revealedKeys: {},
};

/**
 * Pure helper to add spent seconds to one response entry without mutating the array.
 */
export const applyTimeDelta = (responses, index, delta) => {
  if (!Array.isArray(responses) || index == null || !responses[index] || delta <= 0) {
    return responses;
  }
  const updated = [...responses];
  updated[index] = {
    ...updated[index],
    timeTaken: (updated[index].timeTaken || 0) + delta,
  };
  return updated;
};

/**
 * Determine whether leaving `response` should lock its selected answer.
 */
export const shouldLockResponse = (response, { includeMarked = false } = {}) => {
  if (!response?.selectedAnswer || response.locked) {
    return false;
  }
  return includeMarked ? true : !response.markedForReview;
};

export function attemptReducer(state, action) {
  switch (action.type) {
    case ATTEMPT_ACTIONS.INIT_ATTEMPT: {
      const {
        attemptId = null,
        expiresAt = null,
        questions = [],
        sections = [],
        responses = [],
        currentSectionIndex = 0,
        currentQuestionIndex = 0,
      } = action.payload;
      return {
        ...initialAttemptState,
        attemptId,
        expiresAt,
        questions,
        sections,
        responses,
        currentSectionIndex,
        currentQuestionIndex,
      };
    }

    case ATTEMPT_ACTIONS.RESTORE_ATTEMPT: {
      const {
        attemptId = null,
        expiresAt = null,
        questions = [],
        sections = [],
        responses = [],
        currentSectionIndex = 0,
        currentQuestionIndex = 0,
        submissionPending = false,
        showInstantFeedback = false,
        revealedKeys = {},
      } = action.payload;
      return {
        ...state,
        attemptId,
        expiresAt,
        questions,
        sections,
        responses,
        currentSectionIndex,
        currentQuestionIndex,
        submitting: false,
        submissionPending: Boolean(submissionPending),
        showInstantFeedback: Boolean(showInstantFeedback),
        revealedKeys: revealedKeys || {},
      };
    }

    case ATTEMPT_ACTIONS.SELECT_ANSWER: {
      const { index = state.currentQuestionIndex, answer } = action.payload;
      const current = state.responses[index];
      if (!current || current.locked) {
        return state;
      }
      const nextResponses = [...state.responses];
      nextResponses[index] = {
        ...current,
        selectedAnswer: answer,
        visited: true,
      };
      return { ...state, responses: nextResponses };
    }

    case ATTEMPT_ACTIONS.TOGGLE_MARK: {
      const index = action.payload?.index ?? state.currentQuestionIndex;
      const current = state.responses[index];
      if (!current) {
        return state;
      }
      const nextResponses = [...state.responses];
      nextResponses[index] = {
        ...current,
        markedForReview: !current.markedForReview,
        visited: true,
      };
      return { ...state, responses: nextResponses };
    }

    case ATTEMPT_ACTIONS.CLEAR_RESPONSE: {
      const index = action.payload?.index ?? state.currentQuestionIndex;
      const current = state.responses[index];
      if (!current || current.locked) {
        return state;
      }
      const nextResponses = [...state.responses];
      nextResponses[index] = {
        ...current,
        selectedAnswer: null,
      };
      return { ...state, responses: nextResponses };
    }

    case ATTEMPT_ACTIONS.MARK_VISITED: {
      const index = action.payload?.index ?? state.currentQuestionIndex;
      const current = state.responses[index];
      if (!current || current.visited) {
        return state;
      }
      const nextResponses = [...state.responses];
      nextResponses[index] = { ...current, visited: true };
      return { ...state, responses: nextResponses };
    }

    case ATTEMPT_ACTIONS.NAVIGATE_QUESTION: {
      const {
        fromIndex = state.currentQuestionIndex,
        toIndex,
        nextSectionIndex,
        lockCurrent = false,
        unmarkOnLock = false,
        resetInstantFeedback = false,
      } = action.payload;

      let nextResponses = state.responses;
      const cloneIfNeeded = () => {
        if (nextResponses === state.responses) {
          nextResponses = [...state.responses];
        }
      };

      const fromResp = state.responses[fromIndex];
      if (fromResp) {
        if (lockCurrent && shouldLockResponse(fromResp, { includeMarked: unmarkOnLock })) {
          cloneIfNeeded();
          nextResponses[fromIndex] = {
            ...fromResp,
            visited: true,
            locked: true,
            ...(unmarkOnLock ? { markedForReview: false } : {}),
          };
        } else if (unmarkOnLock && !fromResp.visited) {
          cloneIfNeeded();
          nextResponses[fromIndex] = { ...fromResp, visited: true };
        }
      }

      if (toIndex != null && state.responses[toIndex]) {
        cloneIfNeeded();
        nextResponses[toIndex] = { ...nextResponses[toIndex], visited: true };
      }

      return {
        ...state,
        responses: nextResponses,
        currentQuestionIndex: toIndex ?? state.currentQuestionIndex,
        currentSectionIndex:
          nextSectionIndex !== undefined ? nextSectionIndex : state.currentSectionIndex,
        ...(resetInstantFeedback ? { showInstantFeedback: false } : {}),
      };
    }

    case ATTEMPT_ACTIONS.SKIP_QUESTION: {
      const {
        fromIndex = state.currentQuestionIndex,
        toIndex,
        nextSectionIndex,
        resetInstantFeedback = false,
      } = action.payload;

      const nextResponses = [...state.responses];
      if (nextResponses[fromIndex]) {
        nextResponses[fromIndex] = {
          ...nextResponses[fromIndex],
          selectedAnswer: null,
          visited: true,
        };
      }
      if (toIndex != null && nextResponses[toIndex]) {
        nextResponses[toIndex] = {
          ...nextResponses[toIndex],
          visited: true,
        };
      }

      return {
        ...state,
        responses: nextResponses,
        currentQuestionIndex: toIndex ?? state.currentQuestionIndex,
        currentSectionIndex:
          nextSectionIndex !== undefined ? nextSectionIndex : state.currentSectionIndex,
        ...(resetInstantFeedback ? { showInstantFeedback: false } : {}),
      };
    }

    case ATTEMPT_ACTIONS.RECORD_TIME_SPENT: {
      const { index, delta } = action.payload;
      const nextResponses = applyTimeDelta(state.responses, index, delta);
      return nextResponses === state.responses ? state : { ...state, responses: nextResponses };
    }

    case ATTEMPT_ACTIONS.SET_SUBMITTING:
      return {
        ...state,
        submitting: Boolean(action.payload.submitting),
        submissionPending:
          action.payload.submissionPending !== undefined
            ? Boolean(action.payload.submissionPending)
            : state.submissionPending,
      };

    case ATTEMPT_ACTIONS.SET_INSTANT_FEEDBACK:
      return { ...state, showInstantFeedback: Boolean(action.payload) };

    case ATTEMPT_ACTIONS.REVEAL_KEY:
      return {
        ...state,
        revealedKeys: {
          ...state.revealedKeys,
          [action.payload.questionId]: action.payload.data,
        },
      };

    default:
      return state;
  }
}

/**
 * Shared attempt state & transition hook across MockTestPage, PracticeMode, and CustomTest.
 * Preserves mode-specific section constraints and instant feedback while keeping
 * answer/lock/mark/navigation transitions and time-per-question accounting consistent.
 */
export const useAttemptReducer = () => {
  const [state, dispatch] = useReducer(attemptReducer, initialAttemptState);
  const stateRef = useRef(state);
  stateRef.current = state;

  const questionStartRef = useRef(null);
  const lastQuestionIndexRef = useRef(null);

  const resetQuestionClock = useCallback((questionIndex) => {
    lastQuestionIndexRef.current = questionIndex;
    questionStartRef.current = Date.now();
  }, []);

  /**
   * Commit elapsed seconds for the active question and return the resulting responses synchronously.
   */
  const recordTimeSpent = useCallback(() => {
    const latestResponses = stateRef.current.responses;
    if (questionStartRef.current === null || lastQuestionIndexRef.current === null) {
      return latestResponses;
    }
    const delta = Math.floor((Date.now() - questionStartRef.current) / 1000);
    questionStartRef.current = Date.now();
    if (delta <= 0) {
      return latestResponses;
    }

    const indexToUpdate = lastQuestionIndexRef.current;
    const nextResponses = applyTimeDelta(latestResponses, indexToUpdate, delta);
    dispatch({
      type: ATTEMPT_ACTIONS.RECORD_TIME_SPENT,
      payload: { index: indexToUpdate, delta },
    });
    return nextResponses;
  }, []);

  const initAttempt = useCallback((payload) => {
    dispatch({ type: ATTEMPT_ACTIONS.INIT_ATTEMPT, payload });
  }, []);

  const restoreAttempt = useCallback((payload) => {
    dispatch({ type: ATTEMPT_ACTIONS.RESTORE_ATTEMPT, payload });
  }, []);

  const selectAnswer = useCallback((answer, index) => {
    dispatch({ type: ATTEMPT_ACTIONS.SELECT_ANSWER, payload: { index, answer } });
  }, []);

  const toggleMark = useCallback((index) => {
    dispatch({ type: ATTEMPT_ACTIONS.TOGGLE_MARK, payload: { index } });
  }, []);

  const clearResponse = useCallback((index) => {
    dispatch({ type: ATTEMPT_ACTIONS.CLEAR_RESPONSE, payload: { index } });
  }, []);

  const navigateQuestion = useCallback((payload) => {
    dispatch({ type: ATTEMPT_ACTIONS.NAVIGATE_QUESTION, payload });
  }, []);

  const skipQuestion = useCallback((payload) => {
    dispatch({ type: ATTEMPT_ACTIONS.SKIP_QUESTION, payload });
  }, []);

  const setSubmittingState = useCallback((submitting, submissionPending) => {
    stateRef.current = {
      ...stateRef.current,
      submitting: Boolean(submitting),
      ...(submissionPending !== undefined
        ? { submissionPending: Boolean(submissionPending) }
        : {}),
    };
    dispatch({
      type: ATTEMPT_ACTIONS.SET_SUBMITTING,
      payload: { submitting, submissionPending },
    });
  }, []);

  const setShowInstantFeedback = useCallback((flag) => {
    dispatch({ type: ATTEMPT_ACTIONS.SET_INSTANT_FEEDBACK, payload: flag });
  }, []);

  const revealKey = useCallback((questionId, data) => {
    dispatch({ type: ATTEMPT_ACTIONS.REVEAL_KEY, payload: { questionId, data } });
  }, []);

  // Automatically track time spent across question index changes once questions load
  useEffect(() => {
    if (!state.questions.length) {
      return;
    }
    if (lastQuestionIndexRef.current !== null && lastQuestionIndexRef.current !== state.currentQuestionIndex) {
      recordTimeSpent();
    }
    lastQuestionIndexRef.current = state.currentQuestionIndex;
    questionStartRef.current = Date.now();
  }, [state.currentQuestionIndex, state.questions.length, recordTimeSpent]);

  const statusCounts = useMemo(
    () => ({
      answered: state.responses.filter((r) => r.selectedAnswer && !r.markedForReview).length,
      notAnswered: state.responses.filter((r) => r.visited && !r.selectedAnswer && !r.markedForReview)
        .length,
      marked: state.responses.filter((r) => r.markedForReview && !r.selectedAnswer).length,
      answeredMarked: state.responses.filter((r) => r.selectedAnswer && r.markedForReview).length,
      notVisited: state.responses.filter((r) => !r.visited).length,
    }),
    [state.responses]
  );

  const progressPercent = useMemo(() => {
    if (!state.responses.length) return 0;
    const answeredCount = state.responses.filter((r) => r.selectedAnswer).length;
    return Math.round((answeredCount / state.responses.length) * 100);
  }, [state.responses]);

  return {
    state,
    stateRef,
    statusCounts,
    progressPercent,
    recordTimeSpent,
    resetQuestionClock,
    initAttempt,
    restoreAttempt,
    selectAnswer,
    toggleMark,
    clearResponse,
    navigateQuestion,
    skipQuestion,
    setSubmittingState,
    setShowInstantFeedback,
    revealKey,
  };
};

export default useAttemptReducer;
