import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/input-mode.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
});
const { touchAfter } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

test('a tap switches to touch, a click back', () => {
  assert.equal(touchAfter(false, { type: 'pointerdown', pointerType: 'touch' }), true);
  assert.equal(touchAfter(true, { type: 'pointerdown', pointerType: 'mouse' }), false);
});

test('a pen keeps the current mode', () => {
  assert.equal(touchAfter(false, { type: 'pointerdown', pointerType: 'pen' }), false);
  assert.equal(touchAfter(true, { type: 'pointerdown', pointerType: 'pen' }), true);
});

test('a game key switches to the keyboard', () => {
  assert.equal(touchAfter(true, { type: 'keydown', editable: false }), false);
});

// A phone's on-screen keyboard sends keys while chatting or writing a postcard.
test('typing in a text field keeps touch', () => {
  assert.equal(touchAfter(true, { type: 'keydown', editable: true }), true);
});

// A touchscreen PC played with the mouse keeps the desktop layout however long
// it is played, until the screen itself is tapped.
test('a mouse player stays on the desktop layout', () => {
  let touch = false;
  for (let i = 0; i < 50; i++) {
    touch = touchAfter(touch, { type: 'pointerdown', pointerType: 'mouse' });
    touch = touchAfter(touch, { type: 'keydown', editable: i % 2 === 0 });
  }
  assert.equal(touch, false);
});
