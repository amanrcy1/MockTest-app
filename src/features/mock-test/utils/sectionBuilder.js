/**
 * Pure domain helpers for building mock-test sections and initial responses.
 */

export function getRequiredQuestionCount(examPattern, singlePaper = false, sectionId = null) {
  if (!examPattern?.sections?.length) return 0;

  if (singlePaper && sectionId) {
    const targetSection = examPattern.sections.find((s) => s.id === sectionId);
    return targetSection?.totalQuestions || 0;
  }

  return examPattern.sections.reduce((sum, section) => sum + section.totalQuestions, 0);
}

export function buildSectionedQuestions(
  allQuestions,
  examPattern,
  { singlePaper = false, sectionId = null } = {}
) {
  if (!examPattern?.sections?.length || !Array.isArray(allQuestions)) {
    return { selectedQuestions: [], sectionMeta: [] };
  }

  if (singlePaper && sectionId) {
    const targetSection = examPattern.sections.find((s) => s.id === sectionId);
    if (!targetSection) return { selectedQuestions: [], sectionMeta: [] };

    let sectionQuestions = allQuestions.filter((q) => q.subject === targetSection.name);
    if (sectionQuestions.length < targetSection.totalQuestions) {
      return { selectedQuestions: [], sectionMeta: [] };
    }
    sectionQuestions = sectionQuestions.slice(0, targetSection.totalQuestions);

    return {
      selectedQuestions: sectionQuestions,
      sectionMeta: [
        {
          ...targetSection,
          startIndex: 0,
          endIndex: sectionQuestions.length - 1,
        },
      ],
    };
  }

  const totalRequired = getRequiredQuestionCount(examPattern, false, null);
  if (allQuestions.length < totalRequired) {
    return { selectedQuestions: [], sectionMeta: [] };
  }

  let remaining = [...allQuestions];
  const selectedQuestions = [];
  const sectionMeta = [];

  examPattern.sections.forEach((section) => {
    let sectionQuestions = remaining.filter((question) => question.subject === section.name);

    if (sectionQuestions.length > section.totalQuestions) {
      sectionQuestions = sectionQuestions.slice(0, section.totalQuestions);
    }

    const selectedIds = new Set(sectionQuestions.map((q) => q.id));
    remaining = remaining.filter((q) => !selectedIds.has(q.id));

    if (sectionQuestions.length < section.totalQuestions) {
      const needed = section.totalQuestions - sectionQuestions.length;
      const fallback = remaining.slice(0, needed);
      sectionQuestions = sectionQuestions.concat(fallback);
      const fallbackIds = new Set(fallback.map((q) => q.id));
      remaining = remaining.filter((q) => !fallbackIds.has(q.id));
    }

    const startIndex = selectedQuestions.length;
    selectedQuestions.push(...sectionQuestions);
    sectionMeta.push({
      ...section,
      startIndex,
      endIndex: selectedQuestions.length - 1,
    });
  });

  return { selectedQuestions, sectionMeta };
}

export function buildInitialResponses(questions, sectionMeta) {
  return questions.map((question, index) => {
    const section = sectionMeta.find(
      (meta) => index >= meta.startIndex && index <= meta.endIndex
    );
    return {
      questionId: question.id,
      selectedAnswer: null,
      markedForReview: false,
      timeTaken: 0,
      visited: false,
      locked: false,
      marksPerQuestion: section?.marksPerQuestion ?? 1,
      negativeMarking: section?.negativeMarking ?? 0,
    };
  });
}

export function getActiveTotalDurationSeconds(examPattern, { singlePaper = false, sectionId = null } = {}) {
  if (!examPattern?.sections?.length) return 0;

  const activeSections =
    singlePaper && sectionId
      ? examPattern.sections.filter((s) => s.id === sectionId)
      : examPattern.sections;

  return activeSections.reduce((sum, section) => sum + section.duration * 60, 0);
}
