import admin from 'firebase-admin';

const MEMORY_RATE_LIMITS = new Map();
const MAX_MEMORY_RATE_KEYS = 1000;
let firestoreEnabled = false;

function normalizeClientEmail(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'your_service_account_email' || !trimmed.includes('@')) {
    return null;
  }
  return trimmed;
}

function normalizePrivateKey(raw) {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }
  cleaned = cleaned.replace(/\\n/g, '\n').trim();
  if (
    !cleaned ||
    cleaned === 'your_service_account_private_key' ||
    !cleaned.includes('-----BEGIN') ||
    !cleaned.includes('PRIVATE KEY-----')
  ) {
    return null;
  }
  return cleaned;
}

export function ensureFirebaseAdmin() {
  if (admin.apps.length) return admin.app();

  const usingEmulator = Boolean(
    process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST
  );
  const rawProjectId = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  const projectId = rawProjectId && rawProjectId !== 'your_project_id' ? rawProjectId : undefined;

  if (usingEmulator && (!projectId || !projectId.startsWith('demo-'))) {
    throw new Error(
      `Refusing to run Firebase Admin against non-demo project (${projectId || 'unset'}) while emulator env is active.`
    );
  }

  const clientEmail = normalizeClientEmail(process.env.FIREBASE_CLIENT_EMAIL);
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (!usingEmulator && projectId && clientEmail && privateKey) {
    try {
      const app = admin.initializeApp({
        credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
        projectId,
      });
      firestoreEnabled = true;
      return app;
    } catch (err) {
      console.warn('[firebase-admin] Invalid service account credentials; continuing without Firestore Admin:', err.message);
    }
  }

  firestoreEnabled = Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIRESTORE_EMULATOR_HOST
  );
  return admin.initializeApp(projectId ? { projectId } : undefined);
}

export function hasFirestoreAccess() {
  ensureFirebaseAdmin();
  return firestoreEnabled;
}

export async function verifyAuth(req) {
  ensureFirebaseAdmin();
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return null;
  try {
    return await admin.auth().verifyIdToken(authHeader.split('Bearer ')[1]);
  } catch {
    return null;
  }
}

function checkMemoryRateLimit(key, max, windowMs, bucket) {
  const now = Date.now();
  if (MEMORY_RATE_LIMITS.size > MAX_MEMORY_RATE_KEYS) {
    for (const [k, entry] of MEMORY_RATE_LIMITS.entries()) {
      if (entry.expiresAt <= now) MEMORY_RATE_LIMITS.delete(k);
    }
  }

  const existing = MEMORY_RATE_LIMITS.get(key);
  const count = existing && existing.expiresAt > now ? existing.count + 1 : 1;
  MEMORY_RATE_LIMITS.set(key, {
    count,
    expiresAt: (bucket + 2) * windowMs,
  });
  return count > max;
}

export async function checkRateLimit(uid, { collection, max, windowMs }) {
  const now = Date.now();
  const bucket = Math.floor(now / windowMs);
  const docId = `${uid}_${bucket}`;

  if (hasFirestoreAccess()) {
    try {
      const ref = admin.firestore().collection(collection).doc(docId);
      const count = await admin.firestore().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const existing = snap.exists ? snap.data().count || 0 : 0;
        const next = existing + 1;
        tx.set(
          ref,
          {
            uid,
            count: next,
            bucket,
            expiresAt: new Date((bucket + 2) * windowMs),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        return next;
      });
      return count > max;
    } catch (err) {
      console.warn(`[rate-limit] Firestore unavailable (${err.message}); using in-memory fallback`);
    }
  }

  return checkMemoryRateLimit(`${collection}:${docId}`, max, windowMs, bucket);
}

export async function isUserAdmin(uid) {
  if (!uid || !hasFirestoreAccess()) return false;
  try {
    const snap = await admin.firestore().collection('users').doc(uid).get();
    return snap.exists && snap.data()?.isAdmin === true;
  } catch {
    return false;
  }
}

export async function getUserPublicDisplay(uid) {
  if (!uid || !hasFirestoreAccess()) {
    return { displayName: 'User', photoURL: null };
  }
  try {
    const snap = await admin.firestore().collection('users').doc(uid).get();
    if (!snap.exists) return { displayName: '[Deleted User]', photoURL: null, isDeleted: true };
    const data = snap.data() || {};
    return {
      displayName: data.name || 'User',
      photoURL: data.photoURL || null,
      isDeleted: false,
    };
  } catch {
    return { displayName: 'User', photoURL: null, isDeleted: false };
  }
}

export { admin };
