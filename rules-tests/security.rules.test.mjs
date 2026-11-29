/**
 * Firebase Emulator Security Rules Test Suite (Firestore + Storage).
 *
 * Run against local Firebase Emulators once firebase-tools and @firebase/rules-unit-testing are installed:
 *   npm i -D @firebase/rules-unit-testing
 *   firebase emulators:exec --only firestore,storage "npx vitest run rules-tests/security.rules.test.mjs"
 */
import fs from 'node:fs';
import { describe, it, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { ref, uploadString, deleteObject } from 'firebase/storage';

let testEnv;

describe('Firestore & Storage Security Rules', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-mocktest',
      firestore: {
        rules: fs.readFileSync('firestore.rules', 'utf8'),
      },
      storage: {
        rules: fs.readFileSync('storage.rules', 'utf8'),
      },
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users', 'user-1'), {
        userId: 'user-1',
        name: 'Student One',
        email: 'student1@example.com',
        isAdmin: false,
        onboardingComplete: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        lastLoginAt: '2026-01-01T00:00:00.000Z',
        loginCount: 1,
      });
      await setDoc(doc(db, 'users', 'user-2'), {
        userId: 'user-2',
        name: 'Student Two',
        email: 'student2@example.com',
        isAdmin: false,
        onboardingComplete: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        lastLoginAt: '2026-01-01T00:00:00.000Z',
        loginCount: 1,
      });
      await setDoc(doc(db, 'users', 'student-no-roles'), {
        userId: 'student-no-roles',
        name: 'Legacy Student',
        email: 'legacy@example.com',
        onboardingComplete: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        lastLoginAt: '2026-01-01T00:00:00.000Z',
        loginCount: 1,
      });
      await setDoc(doc(db, 'users', 'admin-1'), {
        userId: 'admin-1',
        name: 'Admin User',
        email: 'admin@example.com',
        isAdmin: true,
        isSuperAdmin: false,
        onboardingComplete: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        lastLoginAt: '2026-01-01T00:00:00.000Z',
        loginCount: 1,
      });
      await setDoc(doc(db, 'users', 'super-1'), {
        userId: 'super-1',
        name: 'Super Admin',
        email: 'super@example.com',
        isAdmin: true,
        isSuperAdmin: true,
        onboardingComplete: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        lastLoginAt: '2026-01-01T00:00:00.000Z',
        loginCount: 1,
      });
      await setDoc(doc(db, 'questions', 'q1'), {
        examType: 'CDS',
        subject: 'English',
        questionText: 'Public prompt',
      });
      await setDoc(doc(db, 'questionKeys', 'q1'), {
        questionId: 'q1',
        correctAnswer: 'A',
        solution: 'Protected key',
      });
      await setDoc(doc(db, 'tests', 'test-user-1'), {
        userId: 'user-1',
        examType: 'CDS',
        completed: true,
        score: 42,
      });
      await setDoc(doc(db, 'testAttempts', 'att-user-1'), {
        userId: 'user-1',
        status: 'in_progress',
      });
    });
  });

  it('prevents self-promotion and unauthorized role escalation', async () => {
    const user1Db = testEnv.authenticatedContext('user-1').firestore();
    await assertFails(updateDoc(doc(user1Db, 'users', 'user-1'), { isAdmin: true }));
    await assertFails(updateDoc(doc(user1Db, 'users', 'user-1'), { isSuperAdmin: true }));
    await assertFails(getDoc(doc(user1Db, 'users', 'user-2')));

    const adminDb = testEnv.authenticatedContext('admin-1').firestore();
    await assertFails(updateDoc(doc(adminDb, 'users', 'user-1'), { isAdmin: true }));
    await assertFails(deleteDoc(doc(adminDb, 'users', 'super-1')));

    const superDb = testEnv.authenticatedContext('super-1').firestore();
    await assertSucceeds(updateDoc(doc(superDb, 'users', 'user-1'), { isAdmin: true }));
  });

  it('allows a student without optional role fields to edit display name while denying role changes', async () => {
    const studentDb = testEnv.authenticatedContext('student-no-roles').firestore();

    await assertSucceeds(
      updateDoc(doc(studentDb, 'users', 'student-no-roles'), { name: 'Updated Name' })
    );
    await assertFails(
      updateDoc(doc(studentDb, 'users', 'student-no-roles'), { isAdmin: true })
    );
    await assertFails(
      updateDoc(doc(studentDb, 'users', 'student-no-roles'), { isSuperAdmin: true })
    );
  });

  it('protects questionKeys, testAttempts, and private tests from unauthorized reads/writes', async () => {
    const user1Db = testEnv.authenticatedContext('user-1').firestore();
    const user2Db = testEnv.authenticatedContext('user-2').firestore();
    const adminDb = testEnv.authenticatedContext('admin-1').firestore();

    await assertSucceeds(getDoc(doc(user1Db, 'questions', 'q1')));
    await assertFails(getDoc(doc(user1Db, 'questionKeys', 'q1')));
    await assertSucceeds(getDoc(doc(adminDb, 'questionKeys', 'q1')));

    await assertFails(getDoc(doc(user1Db, 'testAttempts', 'att-user-1')));

    await assertSucceeds(getDoc(doc(user1Db, 'tests', 'test-user-1')));
    await assertFails(getDoc(doc(user2Db, 'tests', 'test-user-1')));
    await assertSucceeds(getDoc(doc(adminDb, 'tests', 'test-user-1')));

    await assertFails(
      setDoc(doc(user1Db, 'tests', 'forged-test'), {
        userId: 'user-1',
        score: 100,
        completed: true,
      })
    );
    await assertFails(updateDoc(doc(user1Db, 'tests', 'test-user-1'), { score: 999 }));
  });

  it('restricts Storage questions/** uploads and deletes to admins while preserving owner profile uploads', async () => {
    const user1Storage = testEnv.authenticatedContext('user-1').storage();
    const adminStorage = testEnv.authenticatedContext('admin-1').storage();

    await assertFails(
      uploadString(ref(user1Storage, 'questions/q1.png'), 'abc', 'raw', {
        contentType: 'image/png',
      })
    );
    await assertSucceeds(
      uploadString(ref(adminStorage, 'questions/q1.png'), 'abc', 'raw', {
        contentType: 'image/png',
      })
    );
    await assertFails(deleteObject(ref(user1Storage, 'questions/q1.png')));
    await assertSucceeds(deleteObject(ref(adminStorage, 'questions/q1.png')));

    await assertSucceeds(
      uploadString(ref(user1Storage, 'profiles/user-1/avatar.png'), 'abc', 'raw', {
        contentType: 'image/png',
      })
    );
    await assertFails(
      uploadString(ref(user1Storage, 'profiles/user-2/avatar.png'), 'abc', 'raw', {
        contentType: 'image/png',
      })
    );
  });
});
