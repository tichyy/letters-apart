import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

// chat.ts imports only chat.json (and types); supply the real file in its place.
const config = await readFile(new URL('../../chat.json', import.meta.url), 'utf8');
const source = await readFile(new URL('../src/chat.ts', import.meta.url), 'utf8');
const code = `const chat = ${config};\n${ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText.replace(/^import .*;\n/gm, '')}`;
const { ChatLog, chatWidth, cleanChat, fitEdit, lineLifetime } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

const line = (side, id, text, remaining = 5000) => ({ side, id, text, remaining });
const texts = bubble => bubble.lines.map(line => line.text);

test('cleaning matches the server: Czech kept, emoji dropped, whitespace flattened', () => {
  // The same case as tests/test_chat.py.
  assert.equal(cleanChat('Ahoj, jak se máš? Čau 👋\tŽluťoučký\n'), 'Ahoj, jak se máš? Čau  Žluťoučký ');
  assert.equal(cleanChat('c\u030c'), 'č');
});

test('the limit is the text\'s width, so narrow letters fit more of them', () => {
  // The same cases as tests/test_chat.py: 600 pixels.
  assert.equal(cleanChat('m'.repeat(120)), 'm'.repeat(100));
  assert.equal(cleanChat('x'.repeat(200)), 'x'.repeat(150));
  assert.equal(cleanChat('i'.repeat(400)), 'i'.repeat(300));
  assert.equal(cleanChat('i'.repeat(299) + 'm'), 'i'.repeat(299));
  assert.equal(chatWidth('mi x'), 6 + 2 + 5 + 4);
});

test('an edit is cleaned, and the caret stays after what was typed', () => {
  assert.deepEqual(fitEdit('ahoj', 'ahoj👋', 6), { text: 'ahoj', caret: 4 });
  assert.deepEqual(fitEdit('ahj', 'ahoj', 3), { text: 'ahoj', caret: 3 });
  assert.deepEqual(fitEdit('ahoj', 'ah\toj', 3), { text: 'ah oj', caret: 3 });
  // Deleting is left alone.
  assert.deepEqual(fitEdit('ahoj', 'ahj', 2), { text: 'ahj', caret: 2 });
});

test('at the limit, what is typed is cut short and nothing already there is lost', () => {
  const full = 'x'.repeat(150);
  // At the end, in the middle, and at the start: the typing goes, the text stays.
  assert.deepEqual(fitEdit(full, full + 'y', 151), { text: full, caret: 150 });
  assert.deepEqual(fitEdit(full, 'x'.repeat(75) + 'y' + 'x'.repeat(75), 76), { text: full, caret: 75 });
  assert.deepEqual(fitEdit(full, 'x' + full, 1), { text: full, caret: 0 });
  // A paste keeps as much as fits, as a maxlength field does.
  const most = 'x'.repeat(148);
  assert.deepEqual(fitEdit(most, most + 'abcd', 152), { text: most + 'ab', caret: 150 });
  // Room left by narrow letters takes a narrow one, but not a wide one.
  const nearly = 'x'.repeat(149) + 'i';
  assert.deepEqual(fitEdit(nearly, nearly + 'm', 151), { text: nearly, caret: 150 });
  assert.deepEqual(fitEdit(nearly, nearly + 'i', 151), { text: nearly + 'i', caret: 151 });
  // Replacing a selection with something as wide fits.
  assert.deepEqual(fitEdit(full, 'y' + full.slice(1), 1), { text: 'y' + full.slice(1), caret: 1 });
});

test('lifetime grows with length up to ten seconds', () => {
  assert.equal(lineLifetime(''), 4000);
  assert.equal(lineLifetime('x'.repeat(50)), 7000);
  assert.equal(lineLifetime('x'.repeat(100)), 10000);
});

test('a bubble holds three lines, the draft included', () => {
  const log = new ChatLog();
  for (const id of ['1', '2', '3', '4']) log.said(line('right', id, `line ${id}`), 0);
  assert.deepEqual(texts(log.bubble('right', 0)), ['line 2', 'line 3', 'line 4']);
  log.draft('right', 'typing');
  const bubble = log.bubble('right', 0);
  assert.deepEqual(texts(bubble), ['line 3', 'line 4']);
  assert.equal(bubble.draft, 'typing');
});

test('lines fade out and disappear when they expire', () => {
  const log = new ChatLog();
  log.said(line('left', 'a', 'Ahoj', 1000), 0);
  assert.equal(log.bubble('left', 500).lines[0].opacity, 1);
  assert.equal(log.bubble('left', 850).lines[0].opacity, 0.5);
  assert.deepEqual(log.bubble('left', 1000).lines, []);
});

test('lines leave in order: a newer short line waits for an older long one', () => {
  const log = new ChatLog();
  log.said(line('left', 'a', 'a long, slow line', 10000), 0);
  log.said(line('left', 'b', 'hi', 4000), 1000);
  assert.deepEqual(texts(log.bubble('left', 6000)), ['a long, slow line', 'hi']);
  // They fade out together, then go together.
  assert.deepEqual(log.bubble('left', 9850).lines.map(line => line.opacity), [0.5, 0.5]);
  assert.deepEqual(log.bubble('left', 10000).lines, []);
});

test('a refused older line no longer holds up the newer ones', () => {
  const log = new ChatLog();
  log.pending('left', 'a', 'x'.repeat(100), 0);
  log.pending('left', 'b', 'hi', 0);
  log.fail('a');
  assert.deepEqual(texts(log.bubble('left', 4000)), ['hi']);
  assert.deepEqual(log.bubble('left', lineLifetime('hi')).lines, []);
});

test('the partner saying a line ends their draft', () => {
  const log = new ChatLog();
  log.draft('right', 'Ahoj');
  log.said(line('right', 'a', 'Ahoj'), 0);
  assert.equal(log.bubble('right', 0).draft, null);
});

test('our confirmed line keeps its place and leaves what we type next', () => {
  const log = new ChatLog();
  log.pending('left', 'a', 'first', 0);
  log.pending('left', 'b', 'second', 0);
  log.draft('left', 'third, being typed');
  log.said(line('left', 'a', 'first', 4000), 100);
  const bubble = log.bubble('left', 100);
  assert.deepEqual(texts(bubble), ['first', 'second']);
  assert.equal(bubble.draft, 'third, being typed');
});

test('a refused line leaves every confirmed line in place', () => {
  const log = new ChatLog();
  for (const id of ['1', '2', '3']) log.said(line('left', id, `line ${id}`), 0);
  log.pending('left', 'p', 'too fast', 0);
  assert.deepEqual(texts(log.bubble('left', 0)), ['line 2', 'line 3', 'too fast']);
  log.fail('p');
  assert.deepEqual(texts(log.bubble('left', 0)), ['line 1', 'line 2', 'line 3']);
  // Once confirmed, the server has dropped its oldest line, and so do we.
  log.pending('left', 'q', 'later', 0);
  log.said(line('left', 'q', 'later'), 0);
  log.fail('q');
  assert.deepEqual(texts(log.bubble('left', 0)), ['line 2', 'line 3', 'later']);
});

test('a refused line is taken back; unknown ids are not ours', () => {
  const log = new ChatLog();
  log.pending('left', 'a', 'too fast', 0);
  assert.equal(log.fail('unknown'), false);
  assert.equal(log.fail('a'), true);
  assert.deepEqual(log.bubble('left', 0).lines, []);
  // Confirmed lines are the server's; a late error can't remove them.
  log.said(line('left', 'b', 'kept'), 0);
  assert.equal(log.fail('b'), false);
});

test('a sync replaces everything, with empty drafts meaning nobody is typing', () => {
  const log = new ChatLog();
  log.pending('left', 'old', 'lost in the reconnect', 0);
  log.sync([line('right', 'r', 'still up', 2000)], { left: '', right: 'píšu' }, 0);
  assert.deepEqual(log.bubble('left', 0), { lines: [], draft: null });
  assert.deepEqual(texts(log.bubble('right', 0)), ['still up']);
  assert.equal(log.bubble('right', 0).draft, 'píšu');
  assert.deepEqual(log.bubble('right', 2000).lines, []);
});
