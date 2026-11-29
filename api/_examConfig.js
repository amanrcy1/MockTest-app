export const EXAM_PATTERNS = {
  CDS: {
    name: 'CDS - Combined Defence Services',
    code: 'CDS',
    multiPaper: true,
    sections: [
      {
        id: 'cds_english',
        name: 'English',
        shortName: 'Paper I',
        totalQuestions: 120,
        totalMarks: 100,
        duration: 120,
        negativeMarking: -1 / 3,
        marksPerQuestion: 100 / 120,
      },
      {
        id: 'cds_gk',
        name: 'General Knowledge',
        shortName: 'Paper II',
        totalQuestions: 120,
        totalMarks: 100,
        duration: 120,
        negativeMarking: -1 / 3,
        marksPerQuestion: 100 / 120,
      },
      {
        id: 'cds_math',
        name: 'Elementary Mathematics',
        shortName: 'Paper III',
        totalQuestions: 100,
        totalMarks: 100,
        duration: 120,
        negativeMarking: -1 / 3,
        marksPerQuestion: 1,
      },
    ],
  },
  CSAT: {
    name: 'CSAT - Civil Services Aptitude Test',
    code: 'CSAT',
    sections: [
      {
        id: 'csat_comprehension',
        name: 'Comprehension',
        totalQuestions: 80,
        totalMarks: 200,
        duration: 120,
        negativeMarking: -1 / 3,
        marksPerQuestion: 2.5,
      },
    ],
  },
  'IAS-GS': {
    name: 'IAS Prelims - General Studies',
    code: 'IAS-GS',
    sections: [
      {
        id: 'ias_gs',
        name: 'General Studies',
        totalQuestions: 100,
        totalMarks: 200,
        duration: 120,
        negativeMarking: -1 / 3,
        marksPerQuestion: 2,
      },
    ],
  },
  'IAS-CSAT': {
    name: 'IAS Prelims - CSAT',
    code: 'IAS-CSAT',
    sections: [
      {
        id: 'ias_csat',
        name: 'CSAT',
        totalQuestions: 80,
        totalMarks: 200,
        duration: 120,
        negativeMarking: -1 / 3,
        marksPerQuestion: 2.5,
      },
    ],
  },
};
