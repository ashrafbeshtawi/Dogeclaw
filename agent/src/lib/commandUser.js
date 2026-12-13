// Shell commands (run_command) run as an unprivileged user, not as the agent.
// The agent runs as root in the container; a command running as root could
// read /proc/1/environ and the secret files under /run/secrets/. The image
// creates the `sandbox` user for this (see Dockerfile); the entrypoint hands
// it the workspace files directory.
//
// DOGECLAW_COMMAND_USER picks another account; empty or `root` runs commands
// as the agent's own user (the old behaviour). When the agent itself does not
// run as root it cannot switch users, and commands run as the agent.

import { readFileSync } from 'node:fs';
import { lchown } from 'node:fs/promises';
import { dirname, relative } from 'node:path';

export const DEFAULT_COMMAND_USER = 'sandbox';

// { uid, gid, home } of a user from /etc/passwd text, or null.
export function findPasswdUser(passwd, name) {
  for (const line of passwd.split('\n')) {
    const [user, , uid, gid, , home] = line.split(':');
    if (user === name && uid !== undefined && gid !== undefined) {
      return { uid: Number(uid), gid: Number(gid), home: home || '/' };
    }
  }
  return null;
}

// The user commands run as ({ name, uid, gid, home }), or null for the
// agent's own user. Throws when the configured user does not exist, so
// commands never silently fall back to root.
export function resolveCommandUser({
  env = process.env,
  isRoot = process.getuid?.() === 0,
  readPasswd = () => readFileSync('/etc/passwd', 'utf8'),
} = {}) {
  if (!isRoot) return null;
  const name = env.DOGECLAW_COMMAND_USER ?? DEFAULT_COMMAND_USER;
  if (!name || name === 'root') return null;
  const user = findPasswdUser(readPasswd(), name);
  if (!user) {
    throw new Error(
      `command user "${name}" does not exist in the container; create it or set DOGECLAW_COMMAND_USER=root to run commands as the agent`
    );
  }
  return { name, ...user };
}

// Gives a file the agent wrote in the workspace (and the directories between
// it and the workspace root) to the command user, so commands can change it.
// lchown: a link a command swapped in is re-owned itself, its target is not.
export async function handOver(path, root, user) {
  if (!user) return;
  for (let p = path; relative(root, p) && !relative(root, p).startsWith('..'); p = dirname(p)) {
    await lchown(p, user.uid, user.gid);
  }
}
