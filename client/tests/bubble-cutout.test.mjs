import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const world = JSON.parse(await readFile(new URL('../../world.json', import.meta.url), 'utf8'));
async function source(name) {
  const text = await readFile(new URL(`../src/${name}.ts`, import.meta.url), 'utf8');
  return ts.transpileModule(text, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText.replace(/^import .*;\n/gm, '');
}
// The real world view, without booting a canvas or DOM.
const stubs = `
const world=${JSON.stringify(world)};
const Phaser={Scene:class{},GameObjects:{Extern:class{}},Math:{Clamp:(v,a,b)=>Math.max(a,Math.min(b,v)),Linear:(a,b,t)=>a+(b-a)*t}};
`;
const code = stubs + await source('movement') + await source('pixel-grid') + await source('partner-playback') + await source('world-view');
const { WorldView } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

// A 2x display: an 800x600 CSS-pixel canvas at (10, 20) on the page, 1600x1200 device pixels.
function bubbleView() {
  const rect = { left: 10, top: 20, width: 800, height: 600, right: 810, bottom: 620 };
  let reads = 0;
  const view = new WorldView({
    cameras: { main: { zoom: 2, scrollX: 0, scrollY: 0 } },
    scale: { width: 1600, height: 1200 },
    game: { canvas: { getBoundingClientRect: () => (reads++, rect) } },
  });
  view.sprites.set('left', { x: 100, y: 300 });
  view.sprites.set('right', { x: 300, y: 300 });
  view.partnerCutout = { holes: [] };
  view.ownCutout = { holes: [] };
  return { view, reads: () => reads };
}

test('bubbles are cut out at their place on the canvas, in device pixels', () => {
  const { view } = bubbleView();
  view.bubbleAnchors('left');
  const art = {};
  view.cutBubbles([{ art, left: 110, top: 70, own: false }]);
  assert.deepEqual(view.partnerCutout.holes, [{ art, x: 200, y: 100 }]);
});

test('your own bubble is cut above the whole world, the partner\'s under the foreground', () => {
  const { view } = bubbleView();
  view.bubbleAnchors('left');
  const own = {}, partner = {};
  view.cutBubbles([{ art: own, left: 10, top: 20, own: true }, { art: partner, left: 60, top: 20, own: false }]);
  assert.deepEqual(view.ownCutout.holes, [{ art: own, x: 0, y: 0 }]);
  assert.deepEqual(view.partnerCutout.holes, [{ art: partner, x: 100, y: 0 }]);
});

test('cutting reuses the canvas place read for the anchors: no second layout per frame', () => {
  const { view, reads } = bubbleView();
  for (let frame = 0; frame < 3; frame++) {
    view.bubbleAnchors('left');
    view.cutBubbles([{ art: {}, left: 50, top: 50, own: true }]);
  }
  assert.equal(reads(), 3);
});

test('bubbles that go away stop being cut out', () => {
  const { view } = bubbleView();
  view.bubbleAnchors('left');
  view.cutBubbles([{ art: {}, left: 50, top: 50, own: true }, { art: {}, left: 50, top: 50, own: false }]);
  view.cutBubbles([]);
  assert.deepEqual(view.ownCutout.holes, []);
  assert.deepEqual(view.partnerCutout.holes, []);
});
