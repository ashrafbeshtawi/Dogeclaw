const { test, expect } = require('@playwright/test');

const BASE = process.env.DOGECLAW_TEST_URL || 'http://localhost:3000';

// Auth tests need an unauthenticated browser context. Override the default
// storageState so cookies from global-setup don't leak in.
test.use({ storageState: { cookies: [], origins: [] } });

test('admin page redirects to /login when unauthenticated', async ({ page }) => {
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/login$/);
});

test('login page doubles as the landing page', async ({ page }) => {
  await page.goto('/login');
  await expect(page.locator('h1')).toContainText('AI agents');
  await expect(page.locator('.lp-feat')).toHaveCount(6);
  await expect(page.locator('.lp-actions a.lp-gh')).toHaveAttribute('href', 'https://github.com/ashrafbeshtawi/Dogeclaw');
  // the sign-in form is part of the landing page, not a separate step
  await expect(page.locator('#form input[name="user"]')).toBeVisible();
  await expect(page.locator('#form button[type="submit"]')).toBeVisible();
});

test('landing page keeps the form usable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/login');
  // on narrow screens the card is stacked above the pitch, so it is in view
  await expect(page.locator('#form input[name="user"]')).toBeInViewport();
});

test('invalid credentials show error', async ({ page }) => {
  await page.goto('/login');
  await page.fill('input[name="user"]', 'admin');
  await page.fill('input[name="password"]', 'wrong-password');
  await page.click('button[type="submit"]');
  await expect(page.locator('#error')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('valid credentials redirect to chat', async ({ page }) => {
  await page.goto('/login');
  await page.fill('input[name="user"]', 'admin');
  await page.fill('input[name="password"]', 'changeme');
  await Promise.all([
    page.waitForURL(new RegExp('^' + BASE + '/?$')),
    page.click('button[type="submit"]'),
  ]);
});

test('logout clears auth and bounces back to login', async ({ page, request }) => {
  // Log in first
  await page.goto('/login');
  await page.fill('input[name="user"]', 'admin');
  await page.fill('input[name="password"]', 'changeme');
  await Promise.all([
    page.waitForURL(new RegExp('^' + BASE + '/?$')),
    page.click('button[type="submit"]'),
  ]);

  // POST /api/logout from the page's context (uses its cookies)
  const res = await page.request.post('/api/logout');
  expect(res.ok()).toBeTruthy();

  // Admin should redirect to login now
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/login$/);
});
