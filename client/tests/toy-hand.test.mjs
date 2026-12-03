import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const world = JSON.parse(await readFile(new URL('../../world.json', import.meta.url), 'utf8'));
async function source(name) {
  const text = await readFile(new URL(`../src/${name}.ts`, import.meta.url), 'utf8');
  return ts.transpileModule(text, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText.replace(/^import .*;\n/gm, '').replace(/^export \{\};\n/gm, '');
}
const code = `const world=${JSON.stringify(world)};\n` + await source('toy-physics') + await source('toy-hand');
const { ToyHand, stepToy } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

const toyAt = (x, y = 0, holder = null) => ({ x, y, holder });
const step = 1000 / 60;

test('a press must land on the toy, a fingertip a little further off, wherever the toy is', () => {
  const hand = new ToyHand('left');
  const toy = toyAt(1030);
  assert.ok(hand.canGrab({ x: 1038, y: 0 }, toy, false));
  assert.ok(!hand.canGrab({ x: 1045, y: 0 }, toy, false));
  assert.ok(hand.canGrab({ x: 1045, y: 0 }, toy, true));
  const far = toyAt(3000, -200);
  assert.ok(hand.canGrab({ x: 3000, y: -200 }, far, false));
  assert.ok(!hand.canGrab({ x: 1030, y: 0 }, toyAt(1030, 0, 'right'), false));
});

test('held, the toy follows the pointer anywhere in the world, above the ground', () => {
  const hand = new ToyHand('left');
  hand.grab(toyAt(1030), 0);
  hand.move({ x: 1010, y: -50 }, 10);
  assert.deepEqual([hand.drawn().x, hand.drawn().y], [1010, -50]);
  hand.move({ x: 1500, y: -300 }, 20);
  assert.deepEqual([hand.drawn().x, hand.drawn().y], [1500, -300]);
  hand.move({ x: 1010, y: 40 }, 30);
  assert.equal(hand.drawn().y, 0);
  hand.move({ x: 0, y: -30 }, 40);
  assert.equal(hand.drawn().x, world.minX);
  assert.equal(hand.drawn().holder, 'left');
});

test('a throw takes three quarters of the speed of the last 100 ms of the hand, capped', () => {
  const hand = new ToyHand('left');
  hand.grab(toyAt(1000, -30), 0);
  // Still for a while, then a quick flick right and up over 100 ms.
  for (let t = 0; t <= 500; t += step) hand.move({ x: 990, y: -30 }, t);
  for (let i = 1; i <= 6; i++) hand.move({ x: 990 + i * 5, y: -30 - i * 3 }, 500 + i * step);
  const toss = hand.release(500 + 6 * step);
  assert.ok(Math.abs(toss.vx - 225) < 1, `vx ${toss.vx}`);
  assert.ok(Math.abs(toss.vy + 135) < 1, `vy ${toss.vy}`);

  const fast = new ToyHand('left');
  fast.grab(toyAt(1000, -30), 0);
  fast.move({ x: 960, y: -30 }, 0);
  fast.move({ x: 1040, y: -30 }, step);
  const capped = fast.release(step);
  assert.ok(Math.abs(Math.hypot(capped.vx, capped.vy) - world.maxThrow) < 1e-6);
});

test('a hand that stopped before letting go, or lost the window, just drops it', () => {
  const hand = new ToyHand('left');
  hand.grab(toyAt(1000, -30), 0);
  hand.move({ x: 960, y: -30 }, 0);
  hand.move({ x: 1020, y: -30 }, 50);
  for (let t = 50; t <= 300; t += step) hand.move({ x: 1020, y: -30 }, t);
  assert.deepEqual(hand.release(300), { x: 1020, y: -30, vx: 0, vy: 0 });
  const lost = new ToyHand('left');
  lost.grab(toyAt(1000, -30), 0);
  lost.move({ x: 960, y: -30 }, 0);
  lost.move({ x: 1020, y: -30 }, step);
  assert.deepEqual(lost.release(step, true), { x: 1020, y: -30, vx: 0, vy: 0 });
});

test('holds go out at most 30 times a second, and once a second while still', () => {
  const hand = new ToyHand('left');
  hand.grab(toyAt(1000, -30), 0);
  let sent = 0;
  for (let t = 0; t < 1000; t += step / 2) {
    hand.move({ x: 990 + t / 100, y: -30 }, t);
    if (hand.hold(t)) sent++;
  }
  assert.ok(sent >= 28 && sent <= 31, `${sent} moving`);
  sent = 0;
  for (let t = 1000; t < 6000; t += step) {
    hand.move({ x: 1000, y: -30 }, t);
    if (hand.hold(t)) sent++;
  }
  assert.ok(sent >= 5 && sent <= 6, `${sent} still`);
});

test('a refused grab, or the server giving the toy to someone else, frees the hand', () => {
  const refused = new ToyHand('left');
  refused.confirm(false, refused.grab(toyAt(1000), 0));
  assert.equal(refused.state, 'free');
  assert.equal(refused.drawn(), undefined);

  const hand = new ToyHand('left');
  const id = hand.grab(toyAt(1000), 0);
  hand.observe({ x: 1000, y: 0, frame: 1, step: 1, holder: null }); // Not answered yet.
  assert.equal(hand.state, 'holding');
  hand.confirm(true, id);
  hand.observe({ x: 1000, y: 0, frame: 3, step: 2, holder: 'left' });
  assert.equal(hand.state, 'holding');
  hand.observe({ x: 1000, y: 0, frame: 1, step: 3, holder: null }); // Dropped by the server.
  assert.equal(hand.state, 'free');
});

test('a throw plays out as the server will, then hands over once both agree', () => {
  const hand = new ToyHand('left');
  hand.grab(toyAt(1000, -30), 0);
  hand.move({ x: 1000, y: -30 }, 0);
  hand.move({ x: 1010, y: -36 }, step);
  const toss = hand.release(step);
  let motion = { ...toss, spin: 3 };
  for (let i = 0; i < 20; i++) {
    hand.advance(step);
    motion = stepToy(motion);
    assert.ok(Math.abs(hand.drawn().x - motion.x) < 1e-9 && Math.abs(hand.drawn().y - motion.y) < 1e-9);
  }
  assert.equal(hand.drawn().holder, null);
  // Until it settles, and a moment more: well within the time it waits to agree.
  while (!(motion.y === 0 && motion.vx === 0 && motion.vy === 0)) hand.advance(step), motion = stepToy(motion);
  for (let i = 0; i < 10; i++) hand.advance(step);
  hand.settle({ x: motion.x + 30, y: 0, frame: 1, step: 900, holder: null });
  assert.equal(hand.state, 'flying'); // Still differs: wait.
  hand.settle({ x: motion.x, y: 0, frame: 1, step: 901, holder: null });
  assert.equal(hand.state, 'free');
});

test('a throw that never agrees hands over anyway, and a catch mid-flight hands over at once', () => {
  const hand = new ToyHand('left');
  hand.grab(toyAt(1000, -30), 0);
  hand.release(0);
  for (let i = 0; i < 200; i++) hand.advance(step);
  hand.settle({ x: 5, y: 0, frame: 1, step: 1, holder: null });
  assert.equal(hand.state, 'free');

  const caught = new ToyHand('left');
  caught.grab(toyAt(1000, -30), 0);
  caught.release(0);
  caught.advance(step);
  caught.settle({ x: 1000, y: -20, frame: 3, step: 2, holder: 'right' });
  assert.equal(caught.state, 'free');
});

test('a flick down into the ground still throws at the speed of the hand', () => {
  const hand = new ToyHand('left');
  hand.grab(toyAt(1000, -10), 0);
  hand.move({ x: 1000, y: -10 }, 0);
  for (let i = 1; i <= 6; i++) hand.move({ x: 1000 + i * 10, y: -10 + i * 10 }, i * step);
  const toss = hand.release(6 * step);
  assert.equal(toss.y, 0);
  assert.ok(toss.vx > 400 && toss.vy > 400, `${toss.vx}, ${toss.vy}`);
});

test('after a throw, the server still showing it in our hand does not cut the flight short', () => {
  const hand = new ToyHand('left');
  hand.confirm(true, hand.grab(toyAt(1000, -30), 0));
  hand.move({ x: 1000, y: -30 }, 0);
  hand.move({ x: 1010, y: -36 }, step);
  hand.release(step);
  for (let i = 0; i < 12; i++) {
    hand.advance(step);
    // The server hasn't had the throw yet: it shows the toy held where we let go.
    hand.observe({ x: 1010, y: -36, frame: 3, step: i, holder: 'left' });
    hand.settle({ x: 1010, y: -36, frame: 3, step: i, holder: 'left' });
    assert.equal(hand.state, 'flying', `frame ${i}`);
  }
  assert.ok(hand.drawn().x > 1015);
});

test('a throw hands over only once the toy as drawn has landed, not the newest one', () => {
  // The server's toy is drawn steps behind its newest state. Handing over on the
  // newest replayed the end of the landing and jumped the toy back.
  const hand = new ToyHand('left');
  hand.confirm(true, hand.grab(toyAt(1000, -30), 0));
  hand.move({ x: 1000, y: -30 }, 0);
  hand.move({ x: 1010, y: -36 }, step);
  const toss = hand.release(step);
  const flight = [{ ...toss, spin: 3 }];
  while (!(flight.at(-1).y === 0 && flight.at(-1).vx === 0 && flight.at(-1).vy === 0)) flight.push(stepToy(flight.at(-1)));
  const rest = flight.at(-1);
  for (let i = 0; i < flight.length; i++) hand.advance(step);
  const lag = 8;
  const newest = { x: rest.x, y: 0, frame: 1, step: flight.length, holder: null };
  hand.observe(newest);
  const drawn = flight.at(-1 - lag);
  hand.settle({ x: drawn.x, y: drawn.y, frame: 1, step: flight.length - lag, holder: null });
  assert.equal(hand.state, 'flying');
  hand.settle(newest);
  assert.equal(hand.state, 'free');
});

test('a dropped toy the server still shows in our hand is not handed over yet', () => {
  const hand = new ToyHand('left');
  hand.confirm(true, hand.grab(toyAt(1000, 0), 0));
  hand.release(10, true);
  hand.advance(step);
  hand.settle({ x: 1000, y: 0, frame: 3, step: 1, holder: 'left' });
  assert.equal(hand.state, 'flying');
  hand.settle({ x: 1000, y: 0, frame: 1, step: 2, holder: null });
  assert.equal(hand.state, 'free');
});

test('an answer to an earlier grab does not confirm a quick grab after it', () => {
  const hand = new ToyHand('left');
  const first = hand.grab(toyAt(1000), 0);
  hand.release(10, true);
  const second = hand.grab(toyAt(1000), 20);
  hand.confirm(true, first);
  // A state from before the second grab reached the server: still ours to hold.
  hand.observe({ x: 1000, y: 0, frame: 1, step: 5, holder: null });
  assert.equal(hand.state, 'holding');
  hand.confirm(false, first);
  assert.equal(hand.state, 'holding');
  hand.confirm(true, second);
  hand.observe({ x: 1000, y: 0, frame: 3, step: 6, holder: 'left' });
  assert.equal(hand.state, 'holding');
});
