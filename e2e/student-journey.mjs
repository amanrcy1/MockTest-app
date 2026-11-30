import assert from 'node:assert/strict';
import { chromium } from 'playwright';

async function signInWithEmulator(page, baseUrl, email, password) {
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded' });
  const form = page.getByTestId('emulator-login-form');
  await form.waitFor({ state: 'visible', timeout: 15_000 });
  await form.getByLabel('Emulator email').fill(email);
  await form.getByLabel('Emulator password').fill(password);
  await form.getByRole('button', { name: 'Sign in (Emulator)' }).click();
  await page.waitForURL('**/dashboard', { timeout: 15_000 });
}

export async function runStudentJourney({ baseUrl, admin }) {
  const browser = await chromium.launch({ headless: true });
  // Fresh context ensures clean profile independent of desktop Chrome
  const context = await browser.newContext();
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
  page.on('response', async (res) => {
    if (res.url().includes('/api/') && res.status() >= 400) {
      let txt = '';
      try {
        txt = await res.text();
      } catch {
        // ignore
      }
      consoleErrors.push(`api ${res.status()} ${res.url()}: ${txt}`);
    }
  });

  try {
    // 1. Sign in as Student A and start seeded CSAT mock exam
    await signInWithEmulator(page, baseUrl, 'student-a@demo.mocktest', 'Password123!');

    await page.goto(`${baseUrl}/test-selection`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /CSAT - Civil Services Aptitude Test/i }).click();
    await page.getByRole('button', { name: 'Start Mock Test' }).click();
    await page.waitForURL('**/test/mock', { timeout: 15_000 });

    await page.getByRole('button', { name: 'Start Test' }).click();
    await page.getByText(/Seeded CSAT question csat-q-/).first().waitFor({ state: 'visible' });

    // Answer Q1 with the known correct option and advance to Q2
    await page.getByRole('button', { name: /Correct Choice/ }).click();
    await page.locator('button:visible', { hasText: /^Next$/ }).first().click();
    await page.getByText(/Q\s*2\s*\/\s*80/).first().waitFor({ state: 'visible' });

    // Capture Q2 text & bookmark Q2 while exam is still active
    const q2Text = (await page.locator('p').filter({ hasText: 'Seeded CSAT question csat-q-' }).first().textContent()).trim();
    await page.locator('button[aria-label="Bookmark"]:visible').first().click();
    await page.locator('button[aria-label="Remove bookmark"]:visible').first().waitFor({ state: 'visible', timeout: 10_000 });

    // Answer Q2 with the known correct option, flush session before refresh
    await page.getByRole('button', { name: /Correct Choice/ }).click();
    await page.waitForFunction(() => Boolean(localStorage.getItem('mockTestSession')));

    // Refresh browser & verify attempt ID, deadline, Q2 position, and both answers survive
    const preReloadSession = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('mockTestSession') || '{}')
    );
    assert.ok(preReloadSession.attemptId, 'attemptId should be saved before reload');
    assert.ok(preReloadSession.expiresAt, 'server expiresAt should be saved before reload');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Resume' }).click();
    await page.getByText(/Q\s*2\s*\/\s*80/).first().waitFor({ state: 'visible' });
    assert.equal(
      (await page.locator('p').filter({ hasText: 'Seeded CSAT question csat-q-' }).first().textContent()).trim(),
      q2Text,
      'Resumed question should stay at Q2'
    );

    const postReloadSession = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('mockTestSession') || '{}')
    );
    assert.equal(postReloadSession.attemptId, preReloadSession.attemptId);
    assert.equal(postReloadSession.expiresAt, preReloadSession.expiresAt);

    // Check Q2 remains selected (border-blue-500) and navigate back to confirm Q1 answer survived too
    const q2Selected = await page
      .locator('button.border-blue-500')
      .filter({ hasText: 'Correct Choice' })
      .first()
      .textContent();
    assert.match(q2Selected || '', /Correct Choice/);
    await page.locator('button:visible', { hasText: /^Previous$/ }).first().click();
    await page.getByText(/Q\s*1\s*\/\s*80/).first().waitFor({ state: 'visible' });
    const q1Selected = await page
      .locator('button.border-blue-500')
      .filter({ hasText: 'Correct Choice' })
      .first()
      .textContent();
    assert.match(q1Selected || '', /Correct Choice/);
    await page.locator('button:visible', { hasText: /^Next$/ }).first().click();
    await page.getByText(/Q\s*2\s*\/\s*80/).first().waitFor({ state: 'visible' });

    // Open Bookmarks in second tab during active exam -> solution must stay locked
    const bookmarkCheckTab = await context.newPage();
    await bookmarkCheckTab.goto(`${baseUrl}/bookmarks`, { waitUntil: 'domcontentloaded' });
    await bookmarkCheckTab.getByText(q2Text).waitFor({ state: 'visible', timeout: 15_000 });
    await bookmarkCheckTab.getByText('Solution locked').waitFor({ state: 'visible' });
    await bookmarkCheckTab.getByText(q2Text).click();
    await bookmarkCheckTab
      .getByText(/Answer and explanation are locked until you complete a test/i)
      .waitFor({ state: 'visible' });
    await bookmarkCheckTab.close();
    console.log('[journey] Step 1 passed: resume state + locked active-exam bookmark verified.');

    // 2. Deterministic slow submission: server finalizes attempt, hold HTTP response, reload mid-flight
    let finalizeNotified = false;
    let resolveFinalized;
    const finalizedPromise = new Promise((resolve) => {
      resolveFinalized = resolve;
    });
    let interceptCount = 0;

    await page.route('**/api/attempt-submit', async (route) => {
      interceptCount += 1;
      if (interceptCount === 1) {
        const realRes = await route.fetch();
        assert.equal(realRes.status(), 200, 'First server finalize must succeed with 200');
        const payload = await realRes.json();
        assert.equal(payload.testId, preReloadSession.attemptId);
        assert.equal(payload.scoreData?.totalMarks, 5);
        finalizeNotified = true;
        resolveFinalized(payload);
        // Hold delivery of response until browser reloads; abort when page leaves
        await new Promise((resolve) => {
          page.once('framenavigated', () => resolve());
          setTimeout(resolve, 10_000);
        });
        await route.abort('aborted').catch(() => {});
        return;
      }
      await route.continue();
    });

    await page.getByRole('button', { name: 'Submit Test' }).click();
    await page.getByRole('button', { name: /^Submit$/ }).last().click();

    await finalizedPromise;
    assert.equal(finalizeNotified, true);
    const pendingSnapshot = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('mockTestSession') || '{}')
    );
    assert.equal(pendingSnapshot.submissionPending, true, 'submissionPending flag flushed before response');
    assert.equal(pendingSnapshot.attemptId, preReloadSession.attemptId);

    // Reload while HTTP response was held -> client must recover idempotently with same attemptId
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForURL(`**/test/result/${preReloadSession.attemptId}`, {
      timeout: 20_000,
      waitUntil: 'commit',
    });
    await page.getByText('5.00').first().waitFor({ state: 'visible', timeout: 15_000 });
    console.log('[journey] Step 2 passed: slow-submit reload recovered same attemptId & score 5.00.');

    // Verify result stability on refresh + single history entry in UI & Firestore
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('5.00').first().waitFor({ state: 'visible', timeout: 15_000 });

    await page.goto(`${baseUrl}/test/history`, { waitUntil: 'domcontentloaded' });
    await page.getByText('5.0').first().waitFor({ state: 'visible', timeout: 15_000 });
    const historyCards = await page.getByRole('button', { name: /View/ }).count();
    assert.equal(historyCards, 1, 'Expected exactly 1 history entry in UI');

    const dbTestsSnap = await admin
      .firestore()
      .collection('tests')
      .where('userId', '==', 'student-a')
      .get();
    assert.equal(dbTestsSnap.size, 1, 'Expected exactly 1 tests document in Firestore emulator');
    assert.equal(dbTestsSnap.docs[0].id, preReloadSession.attemptId);
    console.log('[journey] Step 3 passed: result reload stable & exactly 1 history entry confirmed.');

    // 3. Reopen bookmark after completion -> solution unlocked; switch to Student B -> isolated
    await page.goto(`${baseUrl}/bookmarks`, { waitUntil: 'domcontentloaded' });
    await page.getByText(q2Text).waitFor({ state: 'visible', timeout: 15_000 });
    assert.equal(await page.getByText('Solution locked').count(), 0);
    await page.getByText(q2Text).click();
    await page.getByText(/Verified explanation for csat-q-/).waitFor({ state: 'visible' });

    // Sign out Student A
    await page.goto(`${baseUrl}/profile`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await page.waitForURL(`${baseUrl}/`, { timeout: 15_000 });
    const clearedDraft = await page.evaluate(() => ({
      mock: localStorage.getItem('mockTestSession'),
      active: localStorage.getItem('activeTestSession'),
    }));
    assert.equal(clearedDraft.mock, null);
    assert.equal(clearedDraft.active, null);

    // Sign in as Student B in the exact same browser context/profile
    await signInWithEmulator(page, baseUrl, 'student-b@demo.mocktest', 'Password123!');

    // Student B cannot view Student A's result URL -> denied and redirected to /dashboard
    await page.goto(`${baseUrl}/test/result/${preReloadSession.attemptId}`, {
      waitUntil: 'domcontentloaded',
    });
    await page.waitForURL('**/dashboard', { timeout: 15_000 });
    assert.equal(await page.getByText('5.00').count(), 0);

    // Student B has no history entries and no mockTestSession draft
    await page.goto(`${baseUrl}/test/history`, { waitUntil: 'domcontentloaded' });
    await page.getByText(/No tests completed yet/i).waitFor({ state: 'visible', timeout: 15_000 });
    const studentBDraft = await page.evaluate(() => localStorage.getItem('mockTestSession'));
    assert.equal(studentBDraft, null);
    console.log('[journey] Step 4 passed: unlocked bookmark & Student B cross-account isolation confirmed.');
  } catch (err) {
    const diag = await page
      .evaluate(() => ({
        url: window.location.href,
        session: localStorage.getItem('mockTestSession'),
        text: document.body?.innerText?.slice(0, 600),
      }))
      .catch(() => null);
    console.error('[journey] Diagnostics on failure:', { diag, consoleErrors });
    throw err;
  } finally {
    await context.close();
    await browser.close();
  }
}
