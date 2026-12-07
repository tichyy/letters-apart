import assert from 'node:assert/strict';
import test from 'node:test';
import world from '../../world.json';
import { move } from '../src/movement.ts';
import fixture from '../../tests/fixtures/movement.json';

// The server's physics generates this fixture (tests/test_movement_parity.py).
// Client prediction must reproduce it exactly, or players rubber-band.

test('client movement matches the server frame for frame', () => {
  let state = fixture.start;
  fixture.inputs.forEach(([direction, jump], frame) => {
    state = move(state, { seq: frame + 1, direction, jump });
    const actual = [state.x, state.y, state.vy, state.jumpChain, state.landingTicks];
    fixture.states[frame].forEach((expected, i) => {
      assert.ok(Math.abs(actual[i] - expected) < 1e-9,
        `frame ${frame} field ${i}: client ${actual[i]} != server ${expected}`);
    });
  });
});
