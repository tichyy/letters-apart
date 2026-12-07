import assert from 'node:assert/strict';
import test from 'node:test';
import world from '../../world.json';
import { stepToy, toyResting } from '../src/toy-physics.ts';
import fixture from '../../tests/fixtures/toy.json';

// The server's toy generates this fixture (tests/test_toy_parity.py). The thrower's
// screen must reproduce it exactly, or the toy jumps when the server takes over.

test('the client toy matches the server step for step', () => {
  fixture.throws.forEach((start, throwIndex) => {
    let motion = start;
    const expected = fixture.states[throwIndex];
    expected.forEach((want, frame) => {
      motion = stepToy(motion);
      const got = [motion.x, motion.y, motion.vx, motion.vy, motion.spin];
      want.forEach((value, i) => assert.ok(Math.abs(got[i] - value) < 1e-9,
        `throw ${throwIndex} frame ${frame} field ${i}: client ${got[i]} != server ${value}`));
    });
    assert.ok(toyResting(motion), `throw ${throwIndex} settles`);
  });
});
