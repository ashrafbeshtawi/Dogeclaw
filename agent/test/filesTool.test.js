// Unit tests for the file_operation tool (src/tools/files.js): the
// path-traversal guard (security boundary) and the read/write/list/delete
// round trip against a throwaway workspace.
//
// The workspace env var must be set BEFORE the module graph loads config.js,
// so everything is imported dynamically after the override.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workspace = await mkdtemp(join(tmpdir(), 'dogeclaw-files-test-'));
process.env.DOGECLAW_WORKSPACE = workspace;

const { register } = await import('../src/tools/files.js');
const { ToolRegistry } = await import('../src/tools/index.js');

const reg = new ToolRegistry();
register(reg);
const run = args => reg.execute('file_operation', args);

test.after(() => rm(workspace, { recursive: true, force: true }));

test('write → read round trip', async () => {
  assert.deepEqual(await run({ operation: 'write', path: 'notes.md', content: 'hello' }),
    { written: true, path: 'notes.md' });
  assert.deepEqual(await run({ operation: 'read', path: 'notes.md' }), { content: 'hello' });
});

test('write creates nested directories', async () => {
  await run({ operation: 'write', path: 'a/b/c.txt', content: 'deep' });
  assert.deepEqual(await run({ operation: 'read', path: 'a/b/c.txt' }), { content: 'deep' });
});

test('append creates the file, then extends it', async () => {
  assert.deepEqual(await run({ operation: 'append', path: 'log.md', content: 'one\n' }),
    { appended: true, path: 'log.md' });
  await run({ operation: 'append', path: 'log.md', content: 'two\n' });
  assert.deepEqual(await run({ operation: 'read', path: 'log.md' }), { content: 'one\ntwo\n' });
});

test('read over 50k chars is sliced and flagged', async () => {
  await run({ operation: 'write', path: 'big.txt', content: 'x'.repeat(60000) });
  const res = await run({ operation: 'read', path: 'big.txt' });
  assert.equal(res.content.length, 50000);
  assert.equal(res.truncated, true);
  assert.equal(res.totalChars, 60000);
});

test('list returns entries with type', async () => {
  const res = await run({ operation: 'list', path: '.' });
  assert.ok(res.entries.some(e => e.name === 'notes.md' && e.type === 'file'));
  assert.ok(res.entries.some(e => e.name === 'a' && e.type === 'dir'));
});

test('list on a file returns an error', async () => {
  assert.deepEqual(await run({ operation: 'list', path: 'notes.md' }), { error: 'Not a directory' });
});

test('delete removes the file', async () => {
  await run({ operation: 'write', path: 'gone.txt', content: 'x' });
  assert.deepEqual(await run({ operation: 'delete', path: 'gone.txt' }), { deleted: true, path: 'gone.txt' });
  const res = await run({ operation: 'read', path: 'gone.txt' });
  assert.ok(res.error);
});

test('path traversal outside the workspace is blocked', async () => {
  for (const path of ['../outside.txt', '../../etc/passwd', 'a/../../outside.txt']) {
    assert.deepEqual(await run({ operation: 'read', path }),
      { error: 'Path traversal not allowed' }, `expected traversal block for ${path}`);
  }
});

test('".." segments that stay inside the workspace are allowed', async () => {
  assert.deepEqual(await run({ operation: 'read', path: 'a/../notes.md' }), { content: 'hello' });
});

// The files directory belongs to the command user, so a command can plant
// symlinks in it; file_operation runs as root and must not follow them out.
test('symlinks out of the workspace are refused, nothing outside is touched', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'dogeclaw-files-outside-'));
  try {
    const files = join(workspace, 'files');
    await mkdir(files, { recursive: true });
    await writeFile(join(outside, 'secret'), 'top secret');
    await symlink(join(outside, 'secret'), join(files, 'leak'));
    await symlink(outside, join(files, 'outdir'));
    await symlink(join(outside, 'planted'), join(files, 'dangling'));

    const refused = { error: 'Path leaves the workspace through a symlink' };
    assert.deepEqual(await run({ operation: 'read', path: 'leak' }), refused);
    assert.deepEqual(await run({ operation: 'write', path: 'leak', content: 'x' }), refused);
    assert.deepEqual(await run({ operation: 'append', path: 'leak', content: 'x' }), refused);
    assert.deepEqual(await run({ operation: 'read', path: 'outdir/secret' }), refused);
    assert.deepEqual(await run({ operation: 'write', path: 'outdir/new.txt', content: 'x' }), refused);
    assert.deepEqual(await run({ operation: 'write', path: 'outdir/sub/new.txt', content: 'x' }), refused);
    assert.deepEqual(await run({ operation: 'list', path: 'outdir' }), refused);
    assert.deepEqual(await run({ operation: 'delete', path: 'outdir/secret' }), refused);
    assert.deepEqual(await run({ operation: 'write', path: 'dangling', content: 'x' }), refused);
    assert.deepEqual(await run({ operation: 'write', path: 'dangling/new.txt', content: 'x' }), refused);

    assert.equal(await readFile(join(outside, 'secret'), 'utf8'), 'top secret');
    assert.deepEqual((await readdir(outside)).sort(), ['secret']);

    // Deleting the link itself is fine: it removes the link, not the target.
    assert.deepEqual(await run({ operation: 'delete', path: 'leak' }), { deleted: true, path: 'leak' });
    assert.equal(await readFile(join(outside, 'secret'), 'utf8'), 'top secret');
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test('symlinks that stay inside the workspace still work', async () => {
  const files = join(workspace, 'files');
  await run({ operation: 'write', path: 'real.txt', content: 'inside' });
  await symlink(join(files, 'real.txt'), join(files, 'alias.txt'));
  await symlink(join(files, 'a'), join(files, 'adir'));
  assert.deepEqual(await run({ operation: 'read', path: 'alias.txt' }), { content: 'inside' });
  await run({ operation: 'append', path: 'alias.txt', content: '!' });
  assert.deepEqual(await run({ operation: 'read', path: 'real.txt' }), { content: 'inside!' });
  assert.deepEqual(await run({ operation: 'read', path: 'adir/b/c.txt' }), { content: 'deep' });
});

test('unknown operation returns an error', async () => {
  assert.deepEqual(await run({ operation: 'chmod', path: 'notes.md' }),
    { error: 'Unknown operation: chmod' });
});

// With a command user the work runs in lib/fileWorker.js as that user, so a
// background command swapping a directory for a link between check and open
// only reaches what the command user may open. Tests run as our own uid/gid
// (switching users needs root); the worker path is the same.
const { workerOptions } = await import('../src/tools/files.js');
const me = { name: 'me', uid: process.getuid(), gid: process.getgid(), home: tmpdir() };
const regAsUser = new ToolRegistry();
register(regAsUser, { commandUser: () => me });
const runAsUser = args => regAsUser.execute('file_operation', args);

test('as command user: write, append, read, list, delete round trip', async () => {
  assert.deepEqual(await runAsUser({ operation: 'write', path: 'w/x/one.txt', content: 'α' }),
    { written: true, path: 'w/x/one.txt' });
  assert.deepEqual(await runAsUser({ operation: 'append', path: 'w/x/one.txt', content: 'β' }),
    { appended: true, path: 'w/x/one.txt' });
  assert.deepEqual(await runAsUser({ operation: 'read', path: 'w/x/one.txt' }), { content: 'αβ' });
  assert.deepEqual(await runAsUser({ operation: 'list', path: 'w' }),
    { entries: [{ name: 'x', type: 'dir' }] });
  assert.deepEqual(await runAsUser({ operation: 'list', path: 'w/x/one.txt' }), { error: 'Not a directory' });
  assert.deepEqual(await runAsUser({ operation: 'delete', path: 'w/x/one.txt' }),
    { deleted: true, path: 'w/x/one.txt' });
  assert.match((await runAsUser({ operation: 'read', path: 'w/x/one.txt' })).error, /ENOENT/);
});

test('as command user: big reads are still sliced and flagged', async () => {
  await runAsUser({ operation: 'write', path: 'w/big.txt', content: 'y'.repeat(60001) });
  const res = await runAsUser({ operation: 'read', path: 'w/big.txt' });
  assert.equal(res.content.length, 50000);
  assert.equal(res.totalChars, 60001);
});

test('as command user: traversal and symlinks out are still refused', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'dogeclaw-files-outside-'));
  try {
    const files = join(workspace, 'files');
    await writeFile(join(outside, 'secret'), 'top secret');
    await symlink(outside, join(files, 'outdir2'));
    assert.deepEqual(await runAsUser({ operation: 'read', path: '../../etc/passwd' }),
      { error: 'Path traversal not allowed' });
    const refused = { error: 'Path leaves the workspace through a symlink' };
    assert.deepEqual(await runAsUser({ operation: 'read', path: 'outdir2/secret' }), refused);
    assert.deepEqual(await runAsUser({ operation: 'write', path: 'outdir2/secret', content: 'x' }), refused);
    assert.equal(await readFile(join(outside, 'secret'), 'utf8'), 'top secret');
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test('worker gets the command user uid/gid and no inherited env', () => {
  const opts = workerOptions({ name: 'sandbox', uid: 10001, gid: 10001, home: '/home/sandbox' });
  assert.equal(opts.uid, 10001);
  assert.equal(opts.gid, 10001);
  assert.deepEqual(opts.env, {});
});

// Proves the operation really goes through a process started as the command
// user: without root the kernel refuses to start it as another uid, and the
// tool reports that instead of quietly doing the work as the agent.
test('as another user without root: refused, nothing written', { skip: process.getuid() === 0 }, async () => {
  const other = new ToolRegistry();
  register(other, { commandUser: () => ({ name: 'sandbox', uid: 10001, gid: 10001, home: '/' }) });
  const res = await other.execute('file_operation', { operation: 'write', path: 'never.txt', content: 'x' });
  assert.match(res.error, /EPERM/);
  assert.ok(!(await readdir(join(workspace, 'files'))).includes('never.txt'));
});
