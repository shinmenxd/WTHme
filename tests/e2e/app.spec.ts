import { test, expect } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import fs from 'node:fs';

test.describe.configure({ mode: 'serial' });

const PASSWORD = 'testpass123';
const BASE = 'http://127.0.0.1:8791';

let aliceContext: BrowserContext;
let bobContext: BrowserContext;
let page: Page;
let bobPage: Page;
let roomUrl = '';

async function register(page: Page, name: string, username: string) {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Create account' }).click();
  await page.locator('#displayName').fill(name);
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('.topbar')).toBeVisible();
}

async function login(page: Page, username: string, password: string) {
  await page.goto('/');
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await page.locator('form button[type="submit"]').click();
}

test.beforeAll(async ({ browser }) => {
  aliceContext = await browser.newContext({
    baseURL: BASE,
    viewport: { width: 1366, height: 900 },
  });
  bobContext = await browser.newContext({
    baseURL: BASE,
    viewport: { width: 1366, height: 900 },
  });
  await aliceContext.grantPermissions(['clipboard-read', 'clipboard-write']);
  page = await aliceContext.newPage();
  bobPage = await bobContext.newPage();
});

test.afterAll(async () => {
  await aliceContext?.close();
  await bobContext?.close();
});

test('signup, logout and login work', async () => {
  await register(page, 'Alice', 'alice_e2e');
  await expect(page.getByRole('heading', { name: /Alice/ })).toBeVisible();

  // Sign out and try a wrong password, then the right one.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('tab', { name: 'Sign in' })).toBeVisible();
  await login(page, 'alice_e2e', 'wrong-password');
  await expect(page.getByRole('alert')).toContainText('not correct');
  await page.locator('#password').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('.topbar')).toBeVisible();
});

test('focus timer: presets, edit times, start, pause, resume, skip and early finish', async () => {
  await page.clock.install();
  await page.goto('/');
  const timerCard = page.locator('.timer-card');
  const mainButton = page.locator('.timer-main-btn');

  // Presets apply straight away from the edit panel.
  await page.getByRole('button', { name: 'Edit timer' }).click();
  await page.getByRole('button', { name: 'Quick 15 / 3 / 10' }).click();
  await expect(timerCard.locator('.timer-time')).toHaveText('15:00');
  await expect(page.locator('.timer-edit-panel')).toBeHidden();

  // Custom times: 5 minute focus.
  await page.getByRole('button', { name: 'Edit timer' }).click();
  await page.locator('#timer-focus-min').fill('5');
  await page.getByRole('button', { name: 'Save times' }).click();
  await expect(timerCard.locator('.timer-time')).toHaveText('05:00');

  // Start, pause, resume.
  await mainButton.click();
  await expect(mainButton).toContainText('Pause');
  await page.clock.fastForward(10_000);
  await mainButton.click();
  await expect(mainButton).toContainText('Resume');
  await mainButton.click();
  await expect(mainButton).toContainText('Pause');

  // Run 65s total, then finish early: the exact elapsed time is saved.
  await page.clock.fastForward(60_000);
  await expect(page.getByRole('button', { name: 'Finish & log' })).toBeEnabled();
  await page.getByRole('button', { name: 'Finish & log' }).click();
  await expect(page.locator('.toast')).toContainText('Logged 1m');
  await expect(page.locator('.timer-card')).toHaveClass(/mode-short/);

  // Skip moves to focus without logging anything.
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(timerCard.locator('.timer-time')).toHaveText('05:00');

  // Reset is disabled at the start of a round, enabled once it runs.
  await expect(page.getByRole('button', { name: 'Reset' })).toBeDisabled();
  await mainButton.click();
  await page.clock.fastForward(5_000);
  await expect(page.getByRole('button', { name: 'Reset' })).toBeEnabled();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(mainButton).toContainText('Start focus');

  // Today's stats show the saved round.
  await expect(page.locator('.stats-card')).toContainText('1');
});

test('tasks: add, edit title, track time through an early-finished round and mark done', async () => {
  await page.goto('/');
  await page.locator('#new-task').fill('Read chapter 1');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.task-list')).toContainText('Read chapter 1');

  // Edit the title.
  await page.getByRole('button', { name: 'Edit title of "Read chapter 1"' }).click();
  await page.locator('.task-edit-input').fill('Read chapter 2');
  await page.getByRole('button', { name: 'Save task title' }).click();
  await expect(page.locator('.task-list')).toContainText('Read chapter 2');

  // Pick it as the focus task, run a 5 minute round for 65 seconds, log it.
  await page.getByRole('button', { name: 'Set "Read chapter 2" as focus task' }).click();
  await page.getByRole('button', { name: 'Edit timer' }).click();
  await page.locator('#timer-focus-min').fill('5');
  await page.getByRole('button', { name: 'Save times' }).click();
  await page.locator('.timer-main-btn').click();
  await page.clock.fastForward(65_000);
  await page.getByRole('button', { name: 'Finish & log' }).click();

  const row = page.locator('.task-row', { hasText: 'Read chapter 2' });
  await expect(row).toContainText('1m tracked');

  // Mark done: time stays on the task.
  await page.getByRole('button', { name: 'Mark "Read chapter 2" as done' }).click();
  await expect(row).toContainText('Done in 1m');
  await expect(row).toHaveClass(/is-done/);

  // Delete a second task.
  await page.locator('#new-task').fill('Temporary task');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Delete "Temporary task"' }).click();
  await expect(page.locator('.task-list')).not.toContainText('Temporary task');
});

test('rooms: create a room and join it with a second user', async () => {
  await register(bobPage, 'Bob', 'bob_e2e');

  await page.goto('/rooms');
  await page.locator('#room-name').fill('Calculus Club');
  await page.getByRole('button', { name: 'Create room' }).click();
  await expect(page).toHaveURL(/\/rooms\/\d+$/);
  roomUrl = page.url();
  await expect(page.locator('.room-head h1')).toHaveText('Calculus Club');
  await expect(page.locator('.member-grid')).toContainText('Alice');

  // Bob opens the same room and sees Alice; Alice sees Bob arrive.
  await bobPage.goto(`${BASE}/rooms/${roomUrl.split('/').pop()}`);
  await expect(bobPage.locator('.member-grid')).toContainText('Alice');
  await expect(bobPage.locator('.member-grid')).toContainText('Bob');
  await expect(page.locator('.member-grid')).toContainText('Bob');
});

test('group chat and private chat work between two users', async () => {
  // Group chat.
  await page.goto('/chat');
  await page.locator('#chat-input').fill('Hello everyone from Alice');
  await page.getByRole('button', { name: 'Send' }).click();
  await bobPage.goto('/chat');
  await expect(bobPage.locator('.chat-messages')).toContainText('Hello everyone from Alice');

  // Bob replies in the group.
  await bobPage.locator('#chat-input').fill('Hi Alice, good to see you');
  await bobPage.getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.chat-messages')).toContainText('Hi Alice, good to see you');

  // Private chat: Bob opens Alice's thread and sends a message.
  await bobPage.locator('.chat-person', { hasText: 'Alice' }).click();
  await bobPage.locator('#chat-input').fill('Private note for Alice');
  await bobPage.getByRole('button', { name: 'Send' }).click();
  await expect(bobPage.locator('.chat-messages')).toContainText('Private note for Alice');

  await page.locator('.chat-person', { hasText: 'Bob' }).click();
  await expect(page.locator('.chat-messages')).toContainText('Private note for Alice');
  await expect(page.locator('.chat-messages')).not.toContainText('Hello everyone from Alice');
});

test('learning log: add, edit metadata, immutable time, stats, public link, CV and auto entries', async () => {
  await page.goto('/learning');
  await page.locator('#learn-name').fill('VS Code');
  await page.locator('#learn-topic').fill('React hooks');
  await page.locator('#learn-minutes').fill('30');
  await page.getByRole('button', { name: 'Add to log' }).click();

  const entry = page.locator('.learn-entry', { hasText: 'React hooks' });
  await expect(entry).toContainText('VS Code');
  await expect(entry).toContainText('30m');

  // Statistics graphs show the new time.
  await expect(page.locator('.learn-daily-bars')).toBeVisible();
  await expect(page.locator('.learn-bars')).toContainText('VS Code');

  // Edit: only metadata. Time and day are read-only and stated as fixed.
  await page.getByRole('button', { name: 'Edit VS Code entry' }).click();
  const editForm = page.locator('.learn-entry.is-editing');
  await expect(editForm).toContainText('Time and day cannot be changed');
  await expect(editForm.locator('input[type="number"]')).toHaveCount(0);
  await expect(editForm.locator('input[type="date"]')).toHaveCount(0);
  await editForm.locator('input[id^="edit-topic-"]').fill('React hooks and state');
  await editForm.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.learn-entry', { hasText: 'React hooks and state' })).toContainText('30m');

  // Add a second manual entry so stats are richer.
  await page.locator('#learn-name').fill('MDN');
  await page.locator('#learn-topic').fill('CSS grid');
  await page.locator('#learn-minutes').fill('45');
  await page.getByRole('button', { name: 'Add to log' }).click();
  await expect(page.locator('.learn-entries')).toContainText('CSS grid');

  // Public link: create it and read the tracker token shown once.
  await page.getByRole('button', { name: 'Create public link' }).click();
  const shareUrl = (await page.locator('.learn-share-card .learn-link-box span').textContent())?.trim() ?? '';
  expect(shareUrl).toContain('/share/');
  const tokenBox = page.locator('.learn-token-box code');
  await expect(tokenBox).not.toHaveText(/^•+$/);
  await expect(page.locator('.learn-token-once')).toContainText('shown only once');
  const trackerToken = (await tokenBox.textContent())?.trim() ?? '';
  expect(trackerToken.length).toBeGreaterThanOrEqual(16);

  // Public page: anonymous visitor sees approved numbers and never private data.
  const anonContext = await page.context().browser()!.newContext();
  const anonPage = await anonContext.newPage();
  await anonPage.goto(shareUrl);
  await expect(anonPage.getByRole('heading', { name: 'Alice' })).toBeVisible();
  await expect(anonPage.locator('.share-main')).toContainText('VS Code');
  const publicText = await anonPage.locator('body').innerText();
  expect(publicText).not.toContain('Read chapter 2');
  expect(publicText).not.toContain('Private note for Alice');
  expect(publicText).not.toContain('Hello everyone from Alice');
  expect(publicText).not.toContain(trackerToken);
  expect(publicText).not.toContain(PASSWORD);
  await expect(anonPage.locator('.share-source-note')).toContainText('Self-logged');
  await anonContext.close();

  // CV summary can be copied and downloaded, and separates auto vs self-logged time.
  const cvBox = page.locator('.learn-cv-box');
  await expect(cvBox).toContainText('auto-tracked');
  await expect(cvBox).toContainText('self-logged');
  await page.getByRole('button', { name: 'Copy CV text' }).click();
  await expect(page.getByRole('button', { name: 'Copied' }).first()).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^wthme-cv-alice_e2e\.txt$/);
  const downloaded = fs.readFileSync((await download.path()) as string, 'utf8');
  expect(downloaded).toContain('Alice');

  // Auto-tracked entry arrives through the tracker API (PC tracker "GTA 5").
  const now = new Date();
  const startedAt = new Date(now.getTime() - 600_000).toISOString();
  const ingest = await page.request.post('/api/tracker/activity', {
    headers: { Authorization: `Bearer ${trackerToken}` },
    data: {
      entries: [
        { id: 'e2e-gta-000001', kind: 'game', name: 'GTA 5', topic: 'Gaming', seconds: 600, startedAt },
      ],
    },
  });
  expect(ingest.ok()).toBeTruthy();
  expect((await ingest.json()).saved).toBe(1);

  await page.reload();
  const autoEntry = page.locator('.learn-entry', { hasText: 'GTA 5' });
  await expect(autoEntry).toContainText('Auto');
  await expect(autoEntry).toContainText('Gaming');
  await expect(page.locator('.learn-token-box code')).toHaveText(/^•+$/);

  // Delete all auto entries (confirm dialog).
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: /Remove all 1 auto entries/ }).click();
  await expect(page.locator('.learn-entries')).not.toContainText('GTA 5');
  await expect(page.locator('.learn-entries')).toContainText('VS Code');

  // Delete one manual entry.
  await page.getByRole('button', { name: 'Remove MDN entry' }).click();
  await expect(page.locator('.learn-entries')).not.toContainText('MDN');
});

test('compare board, hide-from-compare privacy and light/dark theme toggle', async () => {
  await page.goto('/compare');
  await expect(page.locator('.leader-list')).toContainText('Alice');
  await expect(page.locator('.leader-list')).toContainText('Bob');

  // Hide from Compare through the profile dialog.
  await page.getByRole('button', { name: 'Edit your profile' }).click();
  await page.getByLabel(/Hide me from Compare/).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.compare-privacy-note')).toContainText('hidden from the Compare board');

  // One-click theme toggle works both ways and survives a reload.
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
