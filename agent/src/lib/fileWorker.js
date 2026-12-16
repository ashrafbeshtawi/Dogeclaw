// Child process for file_operation when shell commands run as another user
// (see lib/commandUser.js and tools/files.js). It is started as that user, so
// the kernel decides what it may open: a directory a background command swaps
// for a link to /etc or /run/secrets between the path check and the open
// leads to a file the command user cannot touch, never to one only root can.
//
// Reads one JSON request ({ operation, target, root, content }) from stdin,
// writes { result } or { error, code } to stdout.

import { runFileOperation } from './fileOps.js';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;

let reply;
try {
  reply = { result: await runFileOperation(JSON.parse(input)) };
} catch (err) {
  reply = { error: err.message, code: err.code };
}
process.stdout.write(JSON.stringify(reply));
