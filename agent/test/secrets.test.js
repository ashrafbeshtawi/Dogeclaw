// Secrets from files (src/lib/secrets.js) and config.js reading them, so
// POSTGRES_PASSWORD, DOGECLAW_WEB_PASSWORD and DOGECLAW_WEB_SECRET need not be
// in the agent's environment (/proc/1/environ).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSecret, withSecrets, SECRET_VARS } from '../src/lib/secrets.js';

const dir = await mkdtemp(join(tmpdir(), 'dogeclaw-secrets-test-'));
test.after(() => rm(dir, { recursive: true, force: true }));

async function secretFile(name, content) {
  const path = join(dir, name);
  await writeFile(path, content);
  await chmod(path, 0o600);
  return path;
}

test('reads <NAME>_FILE and drops one trailing newline', async () => {
  const file = await secretFile('pw', 'from-file\n');
  assert.equal(readSecret('POSTGRES_PASSWORD', { POSTGRES_PASSWORD_FILE: file }), 'from-file');
});

test('keeps inner whitespace and a value without newline as is', async () => {
  const file = await secretFile('spaced', ' a b \n\n');
  assert.equal(readSecret('DOGECLAW_WEB_SECRET', { DOGECLAW_WEB_SECRET_FILE: file }), ' a b \n');
});

test('the file wins over the plain variable', async () => {
  const file = await secretFile('web', 'file-value');
  assert.equal(readSecret('DOGECLAW_WEB_PASSWORD', { DOGECLAW_WEB_PASSWORD: 'env-value', DOGECLAW_WEB_PASSWORD_FILE: file }), 'file-value');
});

test('falls back to the plain variable without _FILE', () => {
  assert.equal(readSecret('DOGECLAW_WEB_PASSWORD', { DOGECLAW_WEB_PASSWORD: 'env-value' }), 'env-value');
  assert.equal(readSecret('DOGECLAW_WEB_PASSWORD', {}), undefined);
});

test('a missing or empty file stops startup with a clear error', async () => {
  assert.throws(() => readSecret('POSTGRES_PASSWORD', { POSTGRES_PASSWORD_FILE: join(dir, 'nope') }), /POSTGRES_PASSWORD_FILE: cannot read .*ENOENT/);
  const empty = await secretFile('empty', '\n');
  assert.throws(() => readSecret('POSTGRES_PASSWORD', { POSTGRES_PASSWORD_FILE: empty }), /is empty/);
});

test('warns when the file is readable by every user', async (t) => {
  const file = await secretFile('open', 'x');
  await chmod(file, 0o644);
  const warn = t.mock.method(console, 'warn', () => {});
  assert.equal(readSecret('DOGECLAW_WEB_SECRET', { DOGECLAW_WEB_SECRET_FILE: file }), 'x');
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /chmod 600/);
});

test('withSecrets resolves all three and leaves other variables alone', async () => {
  assert.deepEqual(SECRET_VARS, ['POSTGRES_PASSWORD', 'DOGECLAW_WEB_PASSWORD', 'DOGECLAW_WEB_SECRET']);
  const env = withSecrets({
    POSTGRES_USER: 'admin',
    POSTGRES_PASSWORD_FILE: await secretFile('a', 'pg'),
    DOGECLAW_WEB_PASSWORD_FILE: await secretFile('b', 'web'),
    DOGECLAW_WEB_SECRET: 'plain',
  });
  assert.equal(env.POSTGRES_USER, 'admin');
  assert.equal(env.POSTGRES_PASSWORD, 'pg');
  assert.equal(env.DOGECLAW_WEB_PASSWORD, 'web');
  assert.equal(env.DOGECLAW_WEB_SECRET, 'plain');
});

test('config.js takes the secrets from files', async () => {
  const touched = ['POSTGRES_USER', ...SECRET_VARS, ...SECRET_VARS.map(name => `${name}_FILE`)];
  const saved = Object.fromEntries(touched.map(name => [name, process.env[name]]));
  for (const name of SECRET_VARS) delete process.env[name];
  process.env.POSTGRES_USER = 'admin';
  process.env.POSTGRES_PASSWORD_FILE = await secretFile('cfg-pg', 'pg/secret:1\n');
  process.env.DOGECLAW_WEB_PASSWORD_FILE = await secretFile('cfg-web', 'web-pw\n');
  process.env.DOGECLAW_WEB_SECRET_FILE = await secretFile('cfg-cookie', 'cookie-secret\n');
  try {
    const config = (await import(`../src/config.js?secrets-test=${Date.now()}`)).default;
    assert.equal(config.web.password, 'web-pw');
    assert.equal(config.web.secret, 'cookie-secret');
    assert.match(config.database.adminUrl, /^postgres:\/\/admin:pg%2Fsecret%3A1@/);
    // Nothing is put back into the process environment
    for (const name of SECRET_VARS) assert.equal(process.env[name], undefined);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
