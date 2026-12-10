// Presence check for request bodies, shared by the /api routers:
//
//   assertFields(req.body, ['name', 'model_id']);
//
// A missing field throws ValidationError; Express 5 passes it to
// jsonErrorHandler, which answers 400 { error }. A field counts as missing when
// it is falsy (undefined, null, '', 0, false). The message names every required
// field, not just the missing ones: "agent_id, type, and name required".

export class ValidationError extends Error {
  // Sentry's Express handler only reports errors with status >= 500.
  status = 400;
}

export function assertFields(body, names) {
  const source = body && typeof body === 'object' ? body : {};
  if (names.some(n => !source[n])) throw new ValidationError(`${listNames(names)} required`);
}

function listNames(names) {
  if (names.length <= 1) return names.join('');
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`;
}
