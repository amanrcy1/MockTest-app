/**
 * Pure analytics helpers for test result breakdown and percentile calculation.
 */

export function computeSubjectPerformance(questions = [], responses = []) {
  const subjectPerformance = {};

  questions.forEach((question, index) => {
    const subject = question.subject;
    if (!subjectPerformance[subject]) {
      subjectPerformance[subject] = { correct: 0, total: 0 };
    }
    subjectPerformance[subject].total += 1;
    if (responses[index]?.selectedAnswer === question.correctAnswer) {
      subjectPerformance[subject].correct += 1;
    }
  });

  return subjectPerformance;
}

export function computeTopicPerformance(questions = [], responses = []) {
  const topicPerformance = {};

  questions.forEach((question, index) => {
    const topic = question.topic || 'General';
    if (!topicPerformance[topic]) {
      topicPerformance[topic] = { correct: 0, total: 0 };
    }
    topicPerformance[topic].total += 1;
    if (responses[index]?.selectedAnswer === question.correctAnswer) {
      topicPerformance[topic].correct += 1;
    }
  });

  return topicPerformance;
}

export function computeTimeSummary(responses = []) {
  const timeEntries = responses
    .map((response, index) => ({
      index,
      timeTaken: response?.timeTaken || 0,
    }))
    .filter((item) => item.timeTaken > 0);

  if (!timeEntries.length) return null;

  return {
    average: Math.round(
      timeEntries.reduce((sum, item) => sum + item.timeTaken, 0) / timeEntries.length
    ),
    fastest: timeEntries.reduce((min, item) => (item.timeTaken < min.timeTaken ? item : min)),
    slowest: timeEntries.reduce((max, item) => (item.timeTaken > max.timeTaken ? item : max)),
    slowestList: [...timeEntries].sort((a, b) => b.timeTaken - a.timeTaken).slice(0, 5),
  };
}

export function getWeakestTopic(topicPerformance = {}) {
  return (
    Object.entries(topicPerformance)
      .map(([topic, data]) => ({
        topic,
        accuracy: data.total > 0 ? (data.correct / data.total) * 100 : 0,
      }))
      .sort((a, b) => a.accuracy - b.accuracy)[0] || null
  );
}

export function computePercentileFromScores(allScores = [], myScore = 0) {
  const validScores = allScores.filter((score) => typeof score === 'number' && Number.isFinite(score));
  if (validScores.length === 0) return '100';
  const belowMe = validScores.filter((score) => score < myScore).length;
  return ((belowMe / validScores.length) * 100).toFixed(2);
}
