// The unprivileged user shell commands run as (src/lib/commandUser.js) and
// the execFile options built from it (src/tools/exec.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPasswdUser, resolveCommandUser, handOver } from '../src/lib/commandUser.js';

const passwd = [
  'root:x:0:0:root:/root:/bin/bash',
  'node:x:1000:1000::/home/node:/bin/bash',
  'sandbox:x:10001:10001::/home/sandbox:/bin/bash',
  '',
].join('\n');

test('findPasswdUser parses uid, gid and home', () => {
  assert.deepEqual(findPasswdUser(passwd, 'sandbox'), { uid: 10001, gid: 10001, home: '/home/sandbox' });
  assert.equal(findPasswdUser(passwd, 'nobody'), null);
});

test('as root, commands run as sandbox by default', () => {
  assert.deepEqual(resolveCommandUser({ env: {}, isRoot: true, readPasswd: () => passwd }),
    { name: 'sandbox', uid: 10001, gid: 10001, home: '/home/sandbox' });
});

test('DOGECLAW_COMMAND_USER picks another user, empty or root opts out', () => {
  assert.equal(resolveCommandUser({ env: { DOGECLAW_COMMAND_USER: 'node' }, isRoot: true, readPasswd: () => passwd }).uid, 1000);
  assert.equal(resolveCommandUser({ env: { DOGECLAW_COMMAND_USER: '' }, isRoot: true, readPasswd: () => passwd }), null);
  assert.equal(resolveCommandUser({ env: { DOGECLAW_COMMAND_USER: 'root' }, isRoot: true, readPasswd: () => passwd }), null);
});

test('a missing user is an error, never a silent fallback to root', () => {
  assert.throws(() => resolveCommandUser({ env: { DOGECLAW_COMMAND_USER: 'ghost' }, isRoot: true, readPasswd: () => passwd }),
    /command user "ghost" does not exist/);
});

test('not running as root: commands run as the agent', () => {
  assert.equal(resolveCommandUser({ env: {}, isRoot: false, readPasswd: () => { throw new Error('not read'); } }), null);
});

test('handOver does nothing without a command user', async () => {
  await handOver('/does/not/exist', '/does', null);
});

// A dangling link: chown would follow it and fail with ENOENT, lchown changes
// the link itself. Uses our own uid/gid, so it runs without root.
test('handOver re-owns a link itself, never follows it', async () => {
  const { mkdtemp, rm, symlink } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'dogeclaw-handover-test-'));
  try {
    await symlink(join(root, 'nowhere'), join(root, 'link'));
    await handOver(join(root, 'link'), root, { uid: process.getuid(), gid: process.getgid() });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('commandOptions switches uid/gid and HOME, keeps the env allowlist', async () => {
  process.env.DOGECLAW_WORKSPACE ??= '/tmp/dogeclaw-command-user-test';
  const { commandOptions } = await import('../src/tools/exec.js');
  const source = { PATH: '/bin', HOME: '/root', ['POSTGRES_' + 'PASSWORD']: String(Math.random()) };
  assert.deepEqual(commandOptions(null, source), { env: { PATH: '/bin', HOME: '/root' } });
  assert.deepEqual(commandOptions({ name: 'sandbox', uid: 10001, gid: 10001, home: '/home/sandbox' }, source), {
    env: { PATH: '/bin', HOME: '/home/sandbox', USER: 'sandbox' },
    uid: 10001,
    gid: 10001,
  });
});
