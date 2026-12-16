// The agent's secrets can come from files instead of its environment: every
// process in the container that runs as root can read /proc/1/environ, and
// nothing done to process.env at runtime changes that file. Set
// <NAME>_FILE to a file holding the value (e.g. a Docker Compose secret under
// /run/secrets/) and leave <NAME> unset. A plain <NAME> still works, for
// local development.

import { readFileSync, statSync } from 'node:fs';

export const SECRET_VARS = ['POSTGRES_PASSWORD', 'DOGECLAW_WEB_PASSWORD', 'DOGECLAW_WEB_SECRET'];

const defaultFs = {
  read: path => readFileSync(path, 'utf8'),
  mode: path => statSync(path).mode,
};

// The value of one secret: the contents of <name>_FILE (one trailing newline
// dropped, as `echo` writes it) when that is set, otherwise env[name].
export function readSecret(name, env = process.env, fs = defaultFs) {
  const file = env[`${name}_FILE`];
  if (!file) return env[name];

  let value;
  try {
    value = fs.read(file);
  } catch (err) {
    throw new Error(`${name}_FILE: cannot read ${file} (${err.code || err.message})`);
  }
  value = value.replace(/\r?\n$/, '');
  if (!value) throw new Error(`${name}_FILE: ${file} is empty`);
  if (fs.mode(file) & 0o004) {
    console.warn(`[secrets] ${file} (${name}) is readable by every user; chmod 600 it on the host so shell commands can't read it`);
  }
  return value;
}

// A copy of env with every secret resolved from its file.
export function withSecrets(env = process.env, fs = defaultFs) {
  const resolved = { ...env };
  for (const name of SECRET_VARS) {
    const value = readSecret(name, env, fs);
    if (value === undefined) delete resolved[name];
    else resolved[name] = value;
  }
  return resolved;
}
