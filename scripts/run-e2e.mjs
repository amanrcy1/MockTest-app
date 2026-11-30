import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const PROJECT_ID = 'demo-mocktest';
const AUTH_HOST = '127.0.0.1:9099';
const FIRESTORE_HOST = '127.0.0.1:8080';
const APP_PORT = 4174;
const APP_URL = `http://127.0.0.1:${APP_PORT}`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function assertNonProdTarget() {
  for (const key of ['FIREBASE_PROJECT_ID', 'VITE_FIREBASE_PROJECT_ID']) {
    const val = process.env[key];
    if (val && !val.startsWith('demo-')) {
      throw new Error(
        `Safety stop: ${key}="${val}" targets a non-demo project. Local E2E only runs against "${PROJECT_ID}".`
      );
    }
  }
}

function findJdk21() {
  const candidates = [
    process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', 'java'),
    '/opt/homebrew/opt/openjdk@21/bin/java',
    '/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/java',
    'java',
  ].filter(Boolean);

  for (const javaBin of candidates) {
    try {
      const output = execFileSync(javaBin, ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      // `java -version` prints to stderr; node throws or returns empty stdout, inspect via try/catch fallback
      if (/"21\./.test(output)) {
        const home = javaBin === 'java' ? null : path.dirname(path.dirname(javaBin));
        return { javaBin, javaHome: home };
      }
    } catch (err) {
      const combined = `${err?.stdout || ''}\n${err?.stderr || ''}`;
      if (/"21\./.test(combined)) {
        const home = javaBin === 'java' ? null : path.dirname(path.dirname(javaBin));
        return { javaBin, javaHome: home };
      }
    }
  }

  // Fallback with explicit stderr capture via spawnSync-like shell check
  for (const javaBin of candidates) {
    try {
      const res = execFileSync('/bin/sh', ['-c', `"${javaBin}" -version 2>&1`], { encoding: 'utf8' });
      if (/"21\./.test(res)) {
        const home = javaBin === 'java' ? null : path.dirname(path.dirname(javaBin));
        return { javaBin, javaHome: home };
      }
    } catch {
      // keep trying candidates
    }
  }

  throw new Error(
    `JDK 21 is required for the Firestore emulator. Checked: ${candidates.join(', ')}`
  );
}

async function waitForEndpoint(url, label, timeoutMs = 30_000, shouldAbort = null) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shouldAbort?.()) {
      throw new Error(`Service "${label}" aborted startup before becoming ready.`);
    }
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // Not ready yet
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Expected emulator/service "${label}" did not become ready at ${url} within ${timeoutMs}ms.`);
}

async function clearEmulators() {
  await fetch(`http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, {
    method: 'DELETE',
  });
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`, {
    method: 'DELETE',
  });
}

async function seedEmulatorData(admin) {
  await clearEmulators();

  const auth = admin.auth();
  const db = admin.firestore();
  const nowIso = new Date().toISOString();

  await auth.createUser({
    uid: 'student-a',
    email: 'student-a@demo.mocktest',
    password: 'Password123!',
    displayName: 'Student Alpha',
  });
  await auth.createUser({
    uid: 'student-b',
    email: 'student-b@demo.mocktest',
    password: 'Password123!',
    displayName: 'Student Beta',
  });

  await db.collection('users').doc('student-a').set({
    userId: 'student-a',
    name: 'Student Alpha',
    email: 'student-a@demo.mocktest',
    targetExam: 'CSAT',
    isAdmin: false,
    onboardingComplete: true,
    createdAt: nowIso,
    lastLoginAt: nowIso,
    loginCount: 1,
  });
  await db.collection('users').doc('student-b').set({
    userId: 'student-b',
    name: 'Student Beta',
    email: 'student-b@demo.mocktest',
    targetExam: 'CSAT',
    isAdmin: false,
    onboardingComplete: true,
    createdAt: nowIso,
    lastLoginAt: nowIso,
    loginCount: 1,
  });

  // Seed 80 CSAT Comprehension questions with separated server keys (no inline correctAnswer in `questions`)
  const batch = db.batch();
  for (let i = 1; i <= 80; i += 1) {
    const id = `csat-q-${String(i).padStart(2, '0')}`;
    batch.set(db.collection('questions').doc(id), {
      id,
      examType: 'CSAT',
      subject: 'Comprehension',
      topic: 'Reading Comprehension',
      difficulty: 'Medium',
      questionText: `Seeded CSAT question ${id}: Identify the verified option.`,
      options: {
        A: `Correct Choice (${id})`,
        B: `Distractor B (${id})`,
        C: `Distractor C (${id})`,
        D: `Distractor D (${id})`,
      },
      createdAt: nowIso,
    });
    batch.set(db.collection('questionKeys').doc(id), {
      correctAnswer: 'A',
      solution: `Verified explanation for ${id}.`,
    });
  }
  await batch.commit();
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
  });
}

function startAppAndApiServer(distDir, apiHandlers) {
  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || '/', APP_URL);
    const pathname = parsedUrl.pathname;

    if (pathname.startsWith('/api/')) {
      const handler = apiHandlers[pathname];
      if (!handler) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: `Unknown API route: ${pathname}` }));
        return;
      }

      req.query = Object.fromEntries(parsedUrl.searchParams.entries());
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
        req.body = await readJsonBody(req);
      }

      res.status = (code) => {
        res.statusCode = code;
        return res;
      };
      res.json = (payload) => {
        if (!res.getHeader('Content-Type')) {
          res.setHeader('Content-Type', 'application/json');
        }
        res.end(JSON.stringify(payload));
        return res;
      };

      try {
        await handler(req, res);
      } catch (err) {
        console.error(`[e2e-api] ${pathname} unhandled error:`, err);
        if (!res.writableEnded) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Internal Server Error' }));
        }
      }
      return;
    }

    const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    let filePath = path.join(distDir, safeRel);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(distDir, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(APP_PORT, '127.0.0.1', () => resolve(server));
  });
}

async function run() {
  assertNonProdTarget();
  const { javaHome } = findJdk21();

  const tempTag = `mocktest-e2e-${process.pid}`;
  const xdgConfigDir = path.join(os.tmpdir(), `${tempTag}-xdg`);
  const distDir = path.join(os.tmpdir(), `${tempTag}-dist`);
  const firebaseCfgPath = path.join(os.tmpdir(), `${tempTag}-firebase.json`);
  fs.mkdirSync(xdgConfigDir, { recursive: true });

  const baseFirebaseConfig = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'firebase.json'), 'utf8')
  );
  const e2eFirebaseConfig = {
    firestore: {
      rules: path.join(ROOT_DIR, baseFirebaseConfig.firestore.rules),
      indexes: path.join(ROOT_DIR, baseFirebaseConfig.firestore.indexes),
    },
    emulators: {
      auth: { host: '127.0.0.1', port: 9099 },
      firestore: { host: '127.0.0.1', port: 8080 },
      ui: { enabled: false },
      singleProjectMode: true,
    },
  };
  fs.writeFileSync(firebaseCfgPath, JSON.stringify(e2eFirebaseConfig, null, 2));

  let emulatorProc = null;
  let server = null;
  let isShuttingDown = false;

  const cleanup = async () => {
    isShuttingDown = true;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
    if (emulatorProc && !emulatorProc.killed) {
      emulatorProc.kill('SIGTERM');
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try {
            emulatorProc.kill('SIGKILL');
          } catch {
            // noop
          }
          resolve();
        }, 5000);
        emulatorProc.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      emulatorProc = null;
    }
    fs.rmSync(distDir, { recursive: true, force: true });
    fs.rmSync(xdgConfigDir, { recursive: true, force: true });
    fs.rmSync(firebaseCfgPath, { force: true });
  };

  try {
    console.log('[e2e] Starting Firebase Auth + Firestore emulators for project:', PROJECT_ID);
    const emulatorEnv = {
      ...process.env,
      XDG_CONFIG_HOME: xdgConfigDir,
      ...(javaHome
        ? { JAVA_HOME: javaHome, PATH: `${path.join(javaHome, 'bin')}:${process.env.PATH}` }
        : {}),
    };

    emulatorProc = spawn(
      'firebase',
      [
        'emulators:start',
        '--only',
        'auth,firestore',
        '--project',
        PROJECT_ID,
        '--config',
        firebaseCfgPath,
      ],
      { cwd: ROOT_DIR, env: emulatorEnv, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let emulatorExitedEarly = false;
    let emulatorLogs = '';
    emulatorProc.stdout.on('data', (d) => {
      emulatorLogs += d.toString();
    });
    emulatorProc.stderr.on('data', (d) => {
      emulatorLogs += d.toString();
    });
    emulatorProc.once('exit', (code) => {
      if (emulatorProc && !isShuttingDown) {
        emulatorExitedEarly = true;
        console.error(`[e2e] Firebase emulator exited unexpectedly (code ${code}):\n${emulatorLogs}`);
      }
    });

    await Promise.all([
      waitForEndpoint(`http://${AUTH_HOST}/`, 'Auth emulator', 45_000, () => emulatorExitedEarly),
      waitForEndpoint(`http://${FIRESTORE_HOST}/`, 'Firestore emulator', 45_000, () => emulatorExitedEarly),
    ]);
    if (emulatorExitedEarly) {
      throw new Error('Firebase emulators exited during startup.');
    }

    // Build frontend specifically with emulator flags into a temp outDir
    console.log('[e2e] Building emulator-scoped Vite bundle...');
    const viteEnv = {
      ...process.env,
      VITE_USE_FIREBASE_EMULATOR: 'true',
      VITE_FIREBASE_PROJECT_ID: PROJECT_ID,
      VITE_FIREBASE_API_KEY: 'demo-mocktest-api-key',
      VITE_FIREBASE_AUTH_DOMAIN: `${PROJECT_ID}.firebaseapp.com`,
      VITE_FIREBASE_STORAGE_BUCKET: `${PROJECT_ID}.appspot.com`,
      VITE_FIREBASE_MESSAGING_SENDER_ID: '1234567890',
      VITE_FIREBASE_APP_ID: '1:1234567890:web:demomocktest',
      VITE_FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
      VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
      VITE_API_URL: '/api',
      VITE_RECAPTCHA_SITE_KEY: '',
      VITE_SENTRY_DSN: '',
    };
    execFileSync('npx', ['vite', 'build', '--outDir', distDir, '--emptyOutDir'], {
      cwd: ROOT_DIR,
      env: viteEnv,
      stdio: 'pipe',
    });

    // Verify client bundle targets demo-mocktest and NOT production project ID
    const assetsDir = path.join(distDir, 'assets');
    const jsBundles = fs
      .readdirSync(assetsDir)
      .filter((f) => f.endsWith('.js'))
      .map((f) => fs.readFileSync(path.join(assetsDir, f), 'utf8'))
      .join('\n');
    if (!jsBundles.includes(PROJECT_ID) || jsBundles.includes('upsc-mock-test-18b34')) {
      throw new Error('Built client bundle does not strictly target demo-mocktest.');
    }

    // Scope server Admin SDK env to emulators before importing api modules
    process.env.FIREBASE_PROJECT_ID = PROJECT_ID;
    process.env.VITE_FIREBASE_PROJECT_ID = PROJECT_ID;
    process.env.FIREBASE_CLIENT_EMAIL = '';
    process.env.FIREBASE_PRIVATE_KEY = '';
    process.env.GOOGLE_APPLICATION_CREDENTIALS = '';
    process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
    process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_HOST;
    process.env.ALLOWED_ORIGINS = `${APP_URL},http://localhost:${APP_PORT}`;

    const firebaseAdminModule = await import('../api/_firebaseAdmin.js');
    const adminApp = firebaseAdminModule.ensureFirebaseAdmin();
    if (adminApp.options?.projectId !== PROJECT_ID || !firebaseAdminModule.hasFirestoreAccess()) {
      throw new Error(
        `Server Admin SDK is not connected to ${PROJECT_ID} emulator (projectId=${adminApp.options?.projectId}).`
      );
    }

    const [
      { default: attemptStart },
      { default: attemptSubmit },
      { default: attemptResult },
      { default: practiceCheck },
      { default: leaderboard },
    ] = await Promise.all([
      import('../api/attempt-start.js'),
      import('../api/attempt-submit.js'),
      import('../api/attempt-result.js'),
      import('../api/practice-check.js'),
      import('../api/leaderboard.js'),
    ]);

    await seedEmulatorData(firebaseAdminModule.admin);
    server = await startAppAndApiServer(distDir, {
      '/api/attempt-start': attemptStart,
      '/api/attempt-submit': attemptSubmit,
      '/api/attempt-result': attemptResult,
      '/api/practice-check': practiceCheck,
      '/api/leaderboard': leaderboard,
    });
    console.log(`[e2e] App + actual /api/* server listening at ${APP_URL}`);

    const { runStudentJourney } = await import('../e2e/student-journey.mjs');
    await runStudentJourney({
      baseUrl: APP_URL,
      admin: firebaseAdminModule.admin,
      projectId: PROJECT_ID,
    });

    console.log('[e2e] All browser journey assertions passed.');
  } finally {
    await cleanup();
  }
}

run().catch((err) => {
  console.error('[e2e] FAILED:', err);
  process.exit(1);
});
