import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signJwt, verifyJwt } from '../build/lib/jwt.mjs';
import { validateReservation, validateSignUp, fullMessages } from '../build/lib/validate.mjs';

test('signJwt and verifyJwt round-trip a payload', () => {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: '1', jti: 'abc', scp: 'user', iat: now, exp: now + 1800 };
  const token = signJwt(payload, 'secret');
  assert.equal(verifyJwt(token, 'secret')?.sub, '1');
});

test('verifyJwt rejects a wrong secret, tampering and expiry', () => {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: '1', jti: 'abc', scp: 'user', iat: now, exp: now + 1800 };
  const token = signJwt(payload, 'secret');
  assert.equal(verifyJwt(token, 'other'), null);
  assert.equal(verifyJwt(`${token}x`, 'secret'), null);
  assert.equal(verifyJwt(signJwt({ ...payload, exp: now - 1 }, 'secret'), 'secret'), null);
  assert.equal(verifyJwt('not-a-token', 'secret'), null);
});

test('validateSignUp mirrors Devise messages', () => {
  assert.deepEqual(validateSignUp({ username: 'jane', email: 'jane@example.com', password: 'longenough', passwordConfirmation: 'longenough' }), {});
  assert.deepEqual(validateSignUp({ username: '', email: 'nope', password: 'abc', passwordConfirmation: 'xyz' }), {
    username: ["can't be blank"],
    email: ['is invalid'],
    password: ['is too short (minimum is 6 characters)', "doesn't match confirmation"],
  });
});

test('validateReservation requires a future date', () => {
  assert.deepEqual(validateReservation({ placeId: 1, scheduleDate: '2999-01-01' }, '2024-01-01'), {});
  assert.deepEqual(validateReservation({ placeId: 1, scheduleDate: '2020-01-01' }, '2024-01-01'), {
    schedule_date: ['must be in the future'],
  });
  assert.deepEqual(validateReservation({ placeId: 1 }, '2024-01-01'), { schedule_date: ["can't be blank"] });
});

test('fullMessages reads like Rails', () => {
  assert.deepEqual(fullMessages({ schedule_date: ['must be in the future'] }), ['Schedule date must be in the future']);
});
