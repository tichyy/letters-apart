import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const world = JSON.parse(await readFile(new URL('../../world.json', import.meta.url), 'utf8'));
const text = await readFile(new URL('../src/step-playback.ts', import.meta.url), 'utf8');
const code = `const world=${JSON.stringify(world)};\n` + ts.transpileModule(text, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText.replace(/^import .*;\n/gm, '');
const { StepPlayback } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const dt = 1000 / 60;
const speed = world.speed / world.tickRate;
const dog = (step, extra = {}) => ({
  x: 100 + step * speed, y: 0, vy: 0, landingTicks: 0,
  moving: true, sitting: false, flipX: false, step, ...extra,
});

// Deliver states as `arrivals(step)` says (ms), drawing at 60 Hz; returns drawn x per frame.
function play(arrival, steps, until) {
  const playback = new StepPlayback(['x', 'y', 'vy', 'landingTicks']);
  const drawn = [];
  let next = 0;
  for (let now = 0; now <= until; now += dt) {
    while (next < steps && arrival(next) <= now) playback.push(dog(next), next === 0), next++;
    if (playback.ready) drawn.push(playback.advance(dt).x);
  }
  return drawn;
}

test('a steady stream plays back smoothly, a couple of steps behind', () => {
  const drawn = play(step => step * dt, 240, 4500);
  for (let i = 1; i < drawn.length; i++) {
    const step = drawn[i] - drawn[i - 1];
    assert.ok(step >= 0 && step <= speed * 1.5 + 1e-9, `frame ${i}: ${step}`);
  }
  assert.equal(drawn.at(-1), dog(239).x);
});

test('states that keep arriving in bursts never make the dog stop and start', () => {
  // Every 100 ms, the last 6 steps arrive together, the whole way.
  const drawn = play(step => Math.ceil((step + 1) / 6) * 100, 600, 9000);
  const moving = drawn.slice(30, -60);
  for (let i = 1; i < moving.length; i++) {
    assert.ok(moving[i] > moving[i - 1], `stalled at frame ${i}`);
  }
});

test('when states stop arriving the dog holds where it was, then catches up by jumping', () => {
  const playback = new StepPlayback(['x', 'y', 'vy', 'landingTicks']);
  for (let step = 0; step < 10; step++) playback.push(dog(step), step === 0);
  let pose;
  for (let frame = 0; frame < 300; frame++) pose = playback.advance(dt);
  assert.equal(pose.x, dog(9).x);
  // A long stall, then everything at once: no fast-forward through 5 seconds.
  for (let step = 10; step < 310; step++) playback.push(dog(step), false);
  pose = playback.advance(dt);
  assert.ok(pose.x >= dog(309 - 15).x);
  // A stall is not jitter: the buffer stays shallow afterwards.
  for (let step = 310; step < 400; step++) playback.push(dog(step), false), pose = playback.advance(dt);
  assert.ok(dog(399).x - pose.x <= 3 * speed + 1e-9);
});

test('a restarted server, whose steps count from zero again, starts afresh', () => {
  const playback = new StepPlayback(['x', 'y', 'vy', 'landingTicks']);
  for (let step = 0; step < 100; step++) playback.push(dog(step), step === 0);
  playback.advance(dt);
  playback.push(dog(0, { x: 60, moving: false }), false);
  assert.equal(playback.advance(dt).x, 60);
});

test('flags come from the step being approached', () => {
  const playback = new StepPlayback(['x', 'y', 'vy', 'landingTicks']);
  playback.push(dog(0, { sitting: false }), true);
  playback.push(dog(1, { sitting: true }), false);
  assert.equal(playback.advance(dt / 2).sitting, true);
});
