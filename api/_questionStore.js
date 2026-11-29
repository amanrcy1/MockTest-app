import { admin } from './_firebaseAdmin.js';

export async function fetchQuestionsByExamAdmin(examType, { subject = null } = {}) {
  const db = admin.firestore();
  let ref = db.collection('questions').where('examType', '==', examType);
  if (subject) {
    ref = ref.where('subject', '==', subject);
  }
  const snapshot = await ref.get();
  return snapshot.docs.map((docSnap) => ({
    id: docSnap.id,
    ...docSnap.data(),
  }));
}

export async function fetchQuestionsAndKeysByIds(questionIds = []) {
  if (!questionIds.length) {
    return { questionsById: {}, keysById: {} };
  }

  const db = admin.firestore();
  const questionRefs = questionIds.map((id) => db.collection('questions').doc(id));
  const keyRefs = questionIds.map((id) => db.collection('questionKeys').doc(id));

  const [questionSnaps, keySnaps] = await Promise.all([
    db.getAll(...questionRefs),
    db.getAll(...keyRefs),
  ]);

  const questionsById = {};
  const keysById = {};

  questionSnaps.forEach((snap, idx) => {
    const id = questionIds[idx];
    if (!snap.exists) return;
    const data = snap.data();
    questionsById[id] = { id: snap.id, ...data };

    const keySnap = keySnaps[idx];
    if (keySnap?.exists) {
      keysById[id] = keySnap.data();
    } else if (data.correctAnswer) {
      // Transitional fallback for unmigrated question documents
      keysById[id] = {
        correctAnswer: data.correctAnswer,
        solution: data.solution || data.explanation || '',
      };
    }
  });

  return { questionsById, keysById };
}
