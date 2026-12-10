// Unit tests for the shared request-body presence check (src/lib/assertFields.js)
// and how jsonErrorHandler answers its ValidationError.
// Run with: npm test (node --test, stdlib only — no framework).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertFields, ValidationError } from '../src/lib/assertFields.js';
import { jsonErrorHandler } from '../src/web/errorHandler.js';

const rejects = (body, names, message) =>
  assert.throws(() => assertFields(body, names), err => err instanceof ValidationError && err.message === message);

test('assertFields: all present does not throw', () => {
  assert.doesNotThrow(() => assertFields({ name: 'a', model_id: 'm', extra: 1 }, ['name', 'model_id']));
});

test('assertFields: a missing or empty field throws, naming every required field', () => {
  rejects({}, ['name'], 'name required');
  rejects({ name: '' }, ['name'], 'name required');
  rejects({ name: 'a', model_id: null }, ['name', 'model_id'], 'name and model_id required');
  rejects({ agent_id: 1, name: 'bot' }, ['agent_id', 'type', 'name'], 'agent_id, type, and name required');
});

test('assertFields: no body counts as every field missing', () => {
  rejects(undefined, ['name'], 'name required');
  rejects('name', ['name'], 'name required');
});

test('jsonErrorHandler answers a ValidationError with 400 and its message', () => {
  const res = {
    headersSent: false,
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  jsonErrorHandler(new ValidationError('name required'), { method: 'POST', originalUrl: '/api/agents' }, res, () => {});
  assert.equal(res.code, 400);
  assert.deepEqual(res.body, { error: 'name required' });
});

test('ValidationError carries status 400 so Sentry does not report it', () => {
  assert.equal(new ValidationError('x').status, 400);
});
