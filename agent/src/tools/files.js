import { spawn } from 'node:child_process';
import { mkdir, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import config from '../config.js';
import { resolveCommandUser } from '../lib/commandUser.js';
import { isInside, runFileOperation } from '../lib/fileOps.js';

const WORKER = fileURLToPath(new URL('../lib/fileWorker.js', import.meta.url));
const WORKER_TIMEOUT_MS = 30000;

function safePath(userPath) {
  const resolved = resolve(config.paths.files, userPath);
  if (!isInside(config.paths.files, resolved)) throw new Error('Path traversal not allowed');
  return resolved;
}

async function workspaceRoot() {
  await mkdir(config.paths.files, { recursive: true });
  return realpath(config.paths.files);
}

// spawn options for the worker: the command user's uid/gid and no inherited
// environment (the agent's env may hold passwords).
export function workerOptions(user) {
  return { uid: user.uid, gid: user.gid, env: {}, cwd: '/', stdio: ['pipe', 'pipe', 'pipe'] };
}

// Runs the operation in lib/fileWorker.js as `user`. Commands run as that
// user and own the files directory, so they can swap a directory for a link
// at any moment (a background loop outlives run_command); a check in this
// root process followed by an open can always lose that race. As the command
// user the open cannot reach anything the command could not reach itself.
export function runAsUser(user, request) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [WORKER], workerOptions(user));
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), WORKER_TIMEOUT_MS);
    child.stdout.setEncoding('utf8').on('data', d => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', d => { stderr += d.slice(0, 2000); });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      let reply;
      try {
        reply = JSON.parse(stdout);
      } catch {
        reject(new Error(`file worker failed (${signal || `exit ${code}`}): ${stderr.trim() || 'no output'}`));
        return;
      }
      if (reply.error !== undefined) {
        const err = new Error(reply.error);
        if (reply.code) err.code = reply.code;
        reject(err);
      } else {
        resolvePromise(reply.result);
      }
    });
    child.stdin.on('error', () => {}); // a worker that died early is reported on close
    child.stdin.end(JSON.stringify(request));
  });
}

// The command user when there is one. A configured user that does not exist
// means run_command refuses to run at all, so nothing can race the checks;
// the operation then runs in this process like it does without a command user.
function commandUserOrNull() {
  try {
    return resolveCommandUser();
  } catch {
    return null;
  }
}

export function register(registry, { commandUser = commandUserOrNull } = {}) {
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
    if (!['read', 'write', 'append', 'list', 'delete'].includes(operation)) {
      return { error: `Unknown operation: ${operation}` };
    }
    const target = safePath(path);
    const root = await workspaceRoot();
    const user = commandUser();
    const request = { operation, target, root, content };
    const res = user ? await runAsUser(user, request) : await runFileOperation(request);

    switch (operation) {
      case 'read':
        // Flag sliced reads — silently cut content is indistinguishable
        // from a file that ends there.
        return {
          content: res.data.slice(0, 50000),
          ...(res.data.length > 50000 && { truncated: true, totalChars: res.data.length }),
        };
      case 'write':
        return { written: true, path };
      case 'append':
        return { appended: true, path };
      case 'list':
        return res.notDirectory ? { error: 'Not a directory' } : { entries: res.entries };
      case 'delete':
        return { deleted: true, path };
    }
  });
}
