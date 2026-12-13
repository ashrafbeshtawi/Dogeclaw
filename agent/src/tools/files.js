import { open, readdir, unlink, mkdir, stat, lstat, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, relative, sep } from 'node:path';
import config from '../config.js';
import { handOver, resolveCommandUser } from '../lib/commandUser.js';

const { O_RDONLY, O_WRONLY, O_CREAT, O_TRUNC, O_APPEND, O_NOFOLLOW } = constants;

// Files the agent writes go to the user shell commands run as, so a command
// can edit or delete them too. No command user (or none that exists): leave
// them as they are.
async function handOverToCommandUser(target, root) {
  let user;
  try {
    user = resolveCommandUser();
  } catch {
    return;
  }
  await handOver(target, root, user);
}

function isInside(root, path) {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function safePath(userPath) {
  const resolved = resolve(config.paths.files, userPath);
  if (!isInside(config.paths.files, resolved)) throw new Error('Path traversal not allowed');
  return resolved;
}

// The workspace files directory belongs to the command user, so a command can
// plant symlinks in it (`ln -s /run/secrets/x files/x`). The text check in
// safePath does not see those; this resolves the real path of the target (or
// of its nearest existing ancestor, for a file that does not exist yet) and
// refuses anything that leaves the real workspace root.
async function realInside(target, root) {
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

async function workspaceRoot() {
  await mkdir(config.paths.files, { recursive: true });
  return realpath(config.paths.files);
}

// Resolves the parent for a new or overwritten file: creates the missing
// directories, then checks the real parent again (a command may have swapped
// a directory for a link in between). The last component is opened with
// O_NOFOLLOW, so a link put there after this check is refused, not followed.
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

export function register(registry) {
  registry.register('file_operation', {
    type: 'function',
    function: {
      name: 'file_operation',
      description: 'Read, write, append, list, or delete files in the agent workspace. Examples: list "." to see all files, write "notes.md" with content, append a line to "log.md", read "config.json", delete "old.txt". Use this to persist data between conversations.',
      parameters: {
        type: 'object',
        properties: {
          operation: { type: 'string', enum: ['read', 'write', 'append', 'list', 'delete'], description: 'The operation to perform' },
          path: { type: 'string', description: 'Relative path within the workspace' },
          content: { type: 'string', description: 'File content (for write operation)' },
        },
        required: ['operation', 'path'],
      },
    },
  }, async ({ operation, path, content }) => {
    const target = safePath(path);
    const root = await workspaceRoot();

    switch (operation) {
      case 'read': {
        const data = await readNoFollow(await realInside(target, root));
        // Flag sliced reads — silently cut content is indistinguishable
        // from a file that ends there.
        return {
          content: data.slice(0, 50000),
          ...(data.length > 50000 && { truncated: true, totalChars: data.length }),
        };
      }
      case 'write': {
        const real = await writableTarget(target, root);
        await writeNoFollow(real, content || '', O_TRUNC);
        await handOverToCommandUser(real, root);
        return { written: true, path };
      }
      case 'append': {
        const real = await writableTarget(target, root);
        await writeNoFollow(real, content || '', O_APPEND);
        await handOverToCommandUser(real, root);
        return { appended: true, path };
      }
      case 'list': {
        const real = await realInside(target, root);
        const info = await stat(real);
        if (!info.isDirectory()) return { error: 'Not a directory' };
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
        return { deleted: true, path };
      }
      default:
        return { error: `Unknown operation: ${operation}` };
    }
  });
}
