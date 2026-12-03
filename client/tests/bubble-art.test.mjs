import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/bubble-art.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const { bubbleCells, Cell, tailHeight, tipInset } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

// The .chat-bubble padding in style.css, in art pixels: the text sits inside it.
const padding = { x: 7, y: 5 };
// From the smallest bubble (style.css) to wider and taller than any message.
const sizes = [];
for (let width = 18; width <= 130; width += 3) {
  for (let height = 18; height <= 80; height += 2) sizes.push([width, height]);
}

function draw(width, height, tail) {
  const cells = bubbleCells(width, height, tail);
  return { rows: height + tailHeight, at: (x, y) => cells[y * width + x] };
}

test('the text, inside the padding, is always on paper', () => {
  for (const [width, height] of sizes) {
    const { at } = draw(width, height, 'left');
    for (let y = padding.y; y < height - padding.y; y++) {
      for (let x = padding.x; x < width - padding.x; x++) {
        assert.equal(at(x, y), Cell.Paper, `${width}x${height} at ${x},${y}`);
      }
    }
  }
});

test('the outline is closed: paper never touches the outside or the edge', () => {
  for (const [width, height] of sizes) {
    const { rows, at } = draw(width, height, 'left');
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < width; x++) {
        if (at(x, y) !== Cell.Paper) continue;
        for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
          const outside = nx < 0 || nx >= width || ny < 0 || ny >= rows;
          assert.ok(!outside && at(nx, ny) !== Cell.Empty, `${width}x${height} at ${x},${y}`);
        }
      }
    }
  }
});

test('a bubble with its tail on the right is the same bubble mirrored', () => {
  for (const [width, height] of [[18, 18], [47, 18], [90, 40]]) {
    const left = draw(width, height, 'left'), right = draw(width, height, 'right');
    for (let y = 0; y < left.rows; y++) {
      for (let x = 0; x < width; x++) assert.equal(right.at(width - 1 - x, y), left.at(x, y));
    }
  }
});

test('the tail\'s tip hangs where the layout puts it, under the bubble', () => {
  for (const [width, height] of sizes) {
    const { rows, at } = draw(width, height, 'left');
    const tip = tipInset(width) - 0.5;
    assert.equal(at(tip, rows - 2), Cell.Paper, `${width}x${height}`);
    assert.equal(at(tip, rows - 1), Cell.Line, `${width}x${height}`);
    // Nothing else reaches that low.
    for (let x = 0; x < width; x++) if (x !== tip) assert.notEqual(at(x, rows - 2), Cell.Paper);
  }
  // Under the middle of a small bubble; on a wide one, no further in than under a small one's.
  assert.equal(tipInset(18), 6.5);
  assert.equal(tipInset(120), 15.5);
});

test('the same size always draws the same bubble', () => {
  assert.deepEqual(bubbleCells(60, 30, 'left'), bubbleCells(60, 30, 'left'));
});
