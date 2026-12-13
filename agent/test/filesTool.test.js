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
