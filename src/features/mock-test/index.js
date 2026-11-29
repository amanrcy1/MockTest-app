export { default as MockTestPage } from './pages/MockTestPage';
export { default as TestResultPage } from './pages/TestResultPage';
export {
  buildInitialResponses,
  buildSectionedQuestions,
  getActiveTotalDurationSeconds,
  getRequiredQuestionCount,
} from './utils/sectionBuilder';
export {
  computePercentileFromScores,
  computeSubjectPerformance,
  computeTimeSummary,
  computeTopicPerformance,
  getWeakestTopic,
} from './utils/resultAnalytics';
export {
  explainQuestionWithAi,
  fetchExamPercentile,
  fetchMockTestQuestions,
  fetchTestResultById,
  submitMockTestAttempt,
} from './services/mockTestService';
