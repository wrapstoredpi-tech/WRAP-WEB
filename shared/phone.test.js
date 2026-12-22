import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toIndianMobile, formatIndianMobile } from './phone.js';

test('accepts the ways people type an Indian mobile number', () => {
  for (const input of ['9876543210', '98765 43210', '+91 98765-43210', '919876543210', '09876543210']) {
    assert.equal(toIndianMobile(input), '9876543210', input);
  }
});

test('rejects landlines, short numbers and other countries', () => {
  for (const input of ['', null, undefined, '12345', '4412345678', '+1 415 555 0100', '98765432101234']) {
    assert.equal(toIndianMobile(input), '', String(input));
  }
});

test('formats for display', () => {
  assert.equal(formatIndianMobile('919876543210'), '+91 98765 43210');
  assert.equal(formatIndianMobile('+14155550100'), '+14155550100');
});
