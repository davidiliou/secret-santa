import assert from 'node:assert/strict';
import test from 'node:test';
import { CODE_ALPHABET, generateCode, normalizeCode, uniqueCode } from '../src/codes.js';
import { normalizeName } from '../src/names.js';

test('compare les prénoms sans casse ni accent', () => {
  assert.equal(normalizeName('  Inès  '), 'ines');
  assert.equal(normalizeName('ÉLODIE'), 'elodie');
  assert.equal(normalizeName('José'), normalizeName('jose'));
  assert.equal(normalizeName('Sœur'), normalizeName('soeur'));
  assert.equal(normalizeName('Jean  Pierre'), 'jean pierre');
  assert.notEqual(normalizeName('Jean-Pierre'), normalizeName('Jean Pierre'));
  assert.equal(normalizeName('N’Guessan'), normalizeName("N'Guessan"));
});

test('génère des codes lisibles et uniques', () => {
  const used = new Set();
  const pattern = new RegExp(`^[${CODE_ALPHABET}]{5}$`);
  for (let index = 0; index < 200; index += 1) {
    const code = uniqueCode(used);
    assert.match(code, pattern);
    assert.equal(generateCode().length, 5);
  }
  assert.equal(used.size, 200);
  assert.equal(normalizeCode(' ab 12c '), 'AB12C');
  assert.equal(/[0O1IL]/.test(CODE_ALPHABET), false);
});
