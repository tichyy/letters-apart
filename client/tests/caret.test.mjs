import assert from 'node:assert/strict';
import test from 'node:test';
import { caretParts } from '../src/caret.ts';
import { masked } from '../src/passphrase.ts';

test('the caret marks the letter after it, or a space at the end', () => {
  assert.deepEqual(caretParts('ahoj', 0), ['', 'a', 'hoj']);
  assert.deepEqual(caretParts('ahoj', 2), ['ah', 'o', 'j']);
  assert.deepEqual(caretParts('ahoj', 4), ['ahoj', ' ', '']);
  assert.deepEqual(caretParts('', 0), ['', ' ', '']);
});

test('a selection is marked whole', () => {
  assert.deepEqual(caretParts('ahoj', 1, 3), ['a', 'ho', 'j']);
  assert.deepEqual(caretParts('ahoj', 0, 4), ['', 'ahoj', '']);
});

test('a passphrase shows one star per character, with the caret where it is', () => {
  assert.deepEqual(masked('', 0, 0), { text: '', start: 0, end: 0 });
  assert.deepEqual(masked('quiet amber', 5, 5), { text: '***********', start: 5, end: 5 });
  assert.deepEqual(masked('žluťoučký', 9, 9), { text: '*********', start: 9, end: 9 });
  // An emoji is two UTF-16 units but one star; the caret after it is after one star.
  assert.deepEqual(masked('a😀b', 3, 3), { text: '***', start: 2, end: 2 });
  assert.deepEqual(masked('a😀b', 1, 4), { text: '***', start: 1, end: 3 });
});
