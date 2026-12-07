import assert from 'node:assert/strict';
import test from 'node:test';
import world from '../../world.json';
import { WorldView } from '../src/world-view.ts';

// The real world view, without booting a canvas or DOM.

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
  // Hidden (its owner away, say) until a test shows it.
  view.dog = { x: 200, y: 300, visible: false };
  view.dogFeetY = 300;
  view.bubbleCutout = { holes: [] };
  return { view, reads: () => reads };
}

test('bubbles are cut out at their place on the canvas, in device pixels', () => {
  const { view } = bubbleView();
  const art = {};
  view.drawBubbles('left', () => [{ art, left: 110, top: 70 }]);
  assert.deepEqual(view.bubbleCutout.holes, [{ art, x: 200, y: 100 }]);
});

test('bubbles point over each head, in CSS pixels on the page', () => {
  const { view } = bubbleView();
  let anchors;
  view.drawBubbles('left', given => ((anchors = given), []));
  // 2x zoom, half as many CSS as device pixels: world units map one to one, plus the
  // canvas's place on the page; heads are 76 units above the feet.
  assert.deepEqual(anchors, { left: { x: 110, y: 244 }, right: { x: 310, y: 244 } });
});

test("the dog's bubble points over its head while it is in view", () => {
  const { view } = bubbleView();
  view.dog.visible = true;
  let anchors;
  view.drawBubbles('left', given => ((anchors = given), []));
  // Just over its head, 36 units above its feet.
  assert.deepEqual(anchors.dog, { x: 210, y: 284 });
  // Mid-jump its sprite is drawn lower (its art is higher in the frame): the bubble
  // still goes from its feet.
  view.dog.y = 340;
  view.drawBubbles('left', given => ((anchors = given), []));
  assert.deepEqual(anchors.dog, { x: 210, y: 284 });
  view.dog.x = 5000;
  view.drawBubbles('left', given => ((anchors = given), []));
  assert.equal(anchors.dog, undefined);
});

test('both bubbles are cut out together', () => {
  const { view } = bubbleView();
  const own = {}, partner = {};
  view.drawBubbles('left', () => [{ art: own, left: 10, top: 20 }, { art: partner, left: 60, top: 20 }]);
  assert.deepEqual(view.bubbleCutout.holes, [{ art: own, x: 0, y: 0 }, { art: partner, x: 100, y: 0 }]);
});

test('the page is read once a frame, before the chat lays out its bubbles', () => {
  const { view, reads } = bubbleView();
  for (let frame = 0; frame < 3; frame++) {
    view.drawBubbles('left', () => {
      assert.equal(reads(), frame + 1);
      return [{ art: {}, left: 50, top: 50 }];
    });
  }
  assert.equal(reads(), 3);
});

test('bubbles that go away stop being cut out, and none show outside the world', () => {
  const { view, reads } = bubbleView();
  view.drawBubbles('left', () => [{ art: {}, left: 50, top: 50 }, { art: {}, left: 60, top: 50 }]);
  view.drawBubbles('left', () => []);
  assert.deepEqual(view.bubbleCutout.holes, []);
  view.drawBubbles('left', () => [{ art: {}, left: 50, top: 50 }]);
  let anchors;
  view.drawBubbles(null, given => ((anchors = given), []));
  assert.deepEqual([anchors, view.bubbleCutout.holes, reads()], [{}, [], 3]);
});
