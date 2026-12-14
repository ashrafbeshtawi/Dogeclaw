// The file system side of the file_operation tool (src/tools/files.js).
// Imports nothing but node builtins: it also runs inside lib/fileWorker.js,
// a child process started as the command user.

import { open, readdir, unlink, mkdir, stat, lstat, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

const { O_RDONLY, O_WRONLY, O_CREAT, O_TRUNC, O_APPEND, O_NOFOLLOW } = constants;

export function isInside(root, path) {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// The workspace files directory belongs to the command user, so a command can
// plant symlinks in it (`ln -s /run/secrets/x files/x`). This resolves the
// real path of the target (or of its nearest existing ancestor, for a file
// that does not exist yet) and refuses anything that leaves the real
// workspace root. It is a check, not a lock: a command can still swap a
// directory for a link between the check and the open, which is why the
// operation itself runs as the command user when there is one.
export async function realInside(target, root) {
  let existing = target;
  for (;;) {
    try {
      const real = await realpath(existing);
      if (!isInside(root, real)) throw new Error('Path leaves the workspace through a symlink');
      return existing === target ? real : join(real, relative(existing, target));
    } catch (err) {
      if (err.code !== 'ENOENT' || existing === root) throw err;
      // ENOENT for an entry that is there: a dangling link, maybe to a place
      // outside the workspace that mkdir/open would create.
      if (await lstat(existing).then(() => true, () => false)) {
        throw new Error('Path leaves the workspace through a symlink');
      }
      existing = dirname(existing);
    }
  }
}

// Resolves the parent for a new or overwritten file: creates the missing
// directories, then checks the real parent again. The last component is
// opened with O_NOFOLLOW, so a link put there after this check is refused.
async function writableTarget(target, root) {
  const real = await realInside(target, root);
  await mkdir(dirname(real), { recursive: true });
  const realParent = await realInside(dirname(real), root);
  return join(realParent, basename(real));
}

async function readNoFollow(path) {
  const fh = await open(path, O_RDONLY | O_NOFOLLOW);
  try {
    return await fh.readFile('utf-8');
  } finally {
    await fh.close();
  }
}

async function writeNoFollow(path, content, flags) {
  const fh = await open(path, O_WRONLY | O_CREAT | O_NOFOLLOW | flags, 0o666);
  try {
    await fh.writeFile(content, 'utf-8');
  } finally {
    await fh.close();
  }
}

// Runs one operation on `target` (an absolute path already checked against
// the workspace by text) inside the real workspace `root`. Returns the tool
// result; `written` is the real path of a file that was written, if any.
export async function runFileOperation({ operation, target, root, content }) {
  switch (operation) {
    case 'read': {
      const data = await readNoFollow(await realInside(target, root));
      return { data };
    }
    case 'write': {
      const real = await writableTarget(target, root);
      await writeNoFollow(real, content || '', O_TRUNC);
      return { written: real };
    }
    case 'append': {
      const real = await writableTarget(target, root);
      await writeNoFollow(real, content || '', O_APPEND);
      return { written: real };
    }
    case 'list': {
      const real = await realInside(target, root);
      const info = await stat(real);
      if (!info.isDirectory()) return { notDirectory: true };
      const entries = await readdir(real, { withFileTypes: true });
      return {
        entries: entries.map(e => ({
          name: e.name,
          type: e.isDirectory() ? 'dir' : 'file',
        })),
      };
    }
    case 'delete': {
      // unlink removes a link itself, never its target; the parent must
      // still be real and inside the workspace.
      await unlink(join(await realInside(dirname(target), root), basename(target)));
      return {};
    }
    default:
      throw new Error(`Unknown operation: ${operation}`);
  }
}
