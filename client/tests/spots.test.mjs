import assert from 'node:assert/strict';
import test from 'node:test';
import { actionAt } from '../src/spots.ts';
import fixture from '../../tests/fixtures/spots.json';

// The server decides these (tests/test_spot_parity.py). The hint must offer what the
// server will do, and only that.
test('what the player can do where they stand matches the server, case for case', () => {
  for (const [side, x, y, carrying, action] of fixture) {
    assert.equal(actionAt(side, x, y, carrying), action, JSON.stringify([side, x, y, carrying]));
  }
});
