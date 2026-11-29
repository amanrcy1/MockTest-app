/* eslint-disable no-console */
/**
 * Two-phase migration script:
 * 1. Dry run (default): node scripts/migrate-question-keys.cjs
 * 2. Backfill questionKeys from legacy questions docs:
 *      node scripts/migrate-question-keys.cjs --apply
 * 3. Strip correctAnswer/solution/explanation from public questions docs
 *    (ONLY run after deploying updated API + client code):
 *      node scripts/migrate-question-keys.cjs --apply --strip-public
 */
const admin = require('firebase-admin');

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const stripPublic = args.has('--strip-public');

function initAdmin() {
  if (admin.apps.length) return;
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY.');
  }

  admin.initializeApp({
    credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
    projectId,
  });
}

async function run() {
  initAdmin();
  const db = admin.firestore();
  const questionsSnap = await db.collection('questions').get();

  let toBackfill = 0;
  let toStrip = 0;
  let batch = db.batch();
  let ops = 0;

  async function flush() {
    if (ops === 0) return;
    if (apply) {
      await batch.commit();
    }
    batch = db.batch();
    ops = 0;
  }

  for (const qDoc of questionsSnap.docs) {
    const data = qDoc.data();
    const hasInlineKey = Boolean(data.correctAnswer || data.solution || data.explanation);
    if (!hasInlineKey) continue;

    const keyRef = db.collection('questionKeys').doc(qDoc.id);
    const existingKey = await keyRef.get();

    if (!existingKey.exists && data.correctAnswer) {
      toBackfill += 1;
      batch.set(keyRef, {
        questionId: qDoc.id,
        correctAnswer: String(data.correctAnswer).toUpperCase(),
        solution: data.solution || data.explanation || '',
        migratedAt: new Date().toISOString(),
      });
      ops += 1;
    }

    if (stripPublic) {
      toStrip += 1;
      batch.update(qDoc.ref, {
        correctAnswer: admin.firestore.FieldValue.delete(),
        solution: admin.firestore.FieldValue.delete(),
        explanation: admin.firestore.FieldValue.delete(),
        updatedAt: new Date().toISOString(),
      });
      ops += 1;
    }

    if (ops >= 400) {
      await flush();
    }
  }

  await flush();

  console.log(
    JSON.stringify(
      {
        mode: apply ? 'APPLY' : 'DRY_RUN',
        stripPublic,
        totalQuestions: questionsSnap.size,
        keysToBackfill: toBackfill,
        publicDocsToStrip: toStrip,
      },
      null,
      2
    )
  );
}

run().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
