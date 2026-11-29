import { collection, doc, getDocs, writeBatch } from 'firebase/firestore';
import { db } from '../config/firebase';
import { COLLECTIONS } from '../constants';
import { clearQuestionCache } from './questionService';

const KEY_COLLECTION = 'questionKeys';

function splitQuestionAndKey(questionData) {
  const { correctAnswer, solution, explanation, ...publicFields } = questionData;
  return {
    publicFields,
    keyFields: {
      correctAnswer,
      solution: solution || explanation || '',
    },
  };
}

/**
 * Admin-only: fetch all questions merged with their protected answer keys.
 * Falls back to legacy inline keys when questionKeys/{id} has not been migrated yet.
 */
export async function fetchAdminQuestionsWithKeys() {
  const [questionsSnap, keysSnap] = await Promise.all([
    getDocs(collection(db, COLLECTIONS.QUESTIONS)),
    getDocs(collection(db, KEY_COLLECTION)),
  ]);

  const keysById = new Map();
  keysSnap.forEach((docSnap) => {
    keysById.set(docSnap.id, docSnap.data());
  });

  return questionsSnap.docs.map((docSnap) => {
    const data = docSnap.data();
    const keyData = keysById.get(docSnap.id);
    return {
      id: docSnap.id,
      ...data,
      correctAnswer: keyData?.correctAnswer ?? data.correctAnswer ?? '',
      solution: keyData?.solution ?? data.solution ?? data.explanation ?? '',
    };
  });
}

/**
 * Admin-only: atomically create public question content and protected answer key.
 */
export async function createQuestionWithKey(questionData) {
  const now = new Date().toISOString();
  const { publicFields, keyFields } = splitQuestionAndKey(questionData);
  const questionRef = doc(collection(db, COLLECTIONS.QUESTIONS));
  const keyRef = doc(db, KEY_COLLECTION, questionRef.id);

  const batch = writeBatch(db);
  batch.set(questionRef, {
    ...publicFields,
    createdAt: questionData.createdAt || now,
  });
  batch.set(keyRef, {
    questionId: questionRef.id,
    ...keyFields,
    createdAt: now,
    updatedAt: now,
  });

  await batch.commit();
  clearQuestionCache();
  return questionRef.id;
}

/**
 * Admin-only: atomically update public question fields and protected answer key.
 */
export async function updateQuestionWithKey(questionId, updates) {
  const now = new Date().toISOString();
  const { publicFields, keyFields } = splitQuestionAndKey(updates);
  const questionRef = doc(db, COLLECTIONS.QUESTIONS, questionId);
  const keyRef = doc(db, KEY_COLLECTION, questionId);

  const batch = writeBatch(db);
  batch.update(questionRef, {
    ...publicFields,
    updatedAt: now,
  });
  batch.set(
    keyRef,
    {
      questionId,
      ...keyFields,
      updatedAt: now,
    },
    { merge: true }
  );

  await batch.commit();
  clearQuestionCache();
}

/**
 * Admin-only: atomically delete both public question content and protected key.
 */
export async function deleteQuestionWithKey(questionId) {
  const batch = writeBatch(db);
  batch.delete(doc(db, COLLECTIONS.QUESTIONS, questionId));
  batch.delete(doc(db, KEY_COLLECTION, questionId));
  await batch.commit();
  clearQuestionCache();
}
