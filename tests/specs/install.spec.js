const { test, expect } = require('@playwright/test');

// The installer is public: run without the cookies from global-setup.
test.use({ storageState: { cookies: [], origins: [] } });

async function composeFile(page) {
  return page.locator('#result .in-code pre').first().textContent();
}

test('landing page button opens the installer', async ({ page }) => {
  await page.goto('/login');
  await page.click('.lp-actions a[href="/install"]');
  await expect(page).toHaveURL(/\/install$/);
  await expect(page.locator('h1')).toContainText('Install your own DogeClaw');
  await expect(page.locator('#progress')).toHaveText('Step 1 of 3');
});

test('ready-made with local models builds a compose file for Ollama', async ({ page }) => {
  await page.goto('/install');
  await page.click('[data-method="image"]');
  await expect(page.locator('#progress')).toHaveText('Step 2 of 3');
  await page.click('[data-models="ollama"]');
  await expect(page.locator('#progress')).toHaveText('Step 3 of 3');

  const compose = await composeFile(page);
  expect(compose).toContain('image: ghcr.io/ashrafbeshtawi/dogeclaw:latest');
  expect(compose).toContain('DOGECLAW_OLLAMA_URL: "http://host.docker.internal:11434"');
  expect(compose).toContain('host.docker.internal:host-gateway');

  // the sign-in box names the password that is in the compose file
  const password = compose.match(/DOGECLAW_WEB_PASSWORD: "([0-9a-f]+)"/)[1];
  await expect(page.locator('#result .in-login')).toContainText(password);
  // postgres and the agent get the same generated DB password
  const dbPasswords = compose.match(/POSTGRES_PASSWORD: "[0-9a-f]+"/g);
  expect(dbPasswords).toHaveLength(2);
  expect(dbPasswords[0]).toBe(dbPasswords[1]);
  // the file can be downloaded as well as copied
  await expect(page.locator('#result a[download="docker-compose.yml"]')).toBeVisible();
});

test('ready-made with cloud models leaves Ollama out', async ({ page }) => {
  await page.goto('/install');
  await page.click('[data-method="image"]');
  await page.click('[data-models="cloud"]');
  const compose = await composeFile(page);
  expect(compose).not.toContain('OLLAMA');
  expect(compose).not.toContain('extra_hosts');
  await expect(page.locator('#result')).toContainText('OpenRouter');
});

test('from source shows the clone steps and back returns to the choice', async ({ page }) => {
  await page.goto('/install');
  await page.click('[data-method="source"]');
  await expect(page.locator('#progress')).toHaveText('Step 2 of 2');
  await expect(page.locator('#result')).toContainText('git clone https://github.com/ashrafbeshtawi/Dogeclaw.git');
  await page.click('#step-result [data-back]');
  await expect(page.locator('#step-method')).toBeVisible();
});
