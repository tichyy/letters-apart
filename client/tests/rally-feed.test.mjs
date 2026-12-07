import assert from 'node:assert/strict';
import test from 'node:test';
import { RallyFeed } from '../src/rally-feed.ts';

const ended = (serial, streak, best, newBest = false, x = 500) => ({ serial, streak, best, newBest, x });
const rally = (streak, best, end = ended(0, 0, 0)) => ({ streak, best, end });

test('each catch shows its number, from 1', () => {
  const feed = new RallyFeed();
  assert.deepEqual(feed.observe(rally(0, 0), true), []);
  assert.deepEqual(feed.observe(rally(0, 0), false), []);
  assert.deepEqual(feed.observe(rally(1, 1), false), [{ kind: 'catch', text: '1' }]);
  assert.deepEqual(feed.observe(rally(1, 1), false), []);
  assert.deepEqual(feed.observe(rally(2, 2), false), [{ kind: 'catch', text: '2' }]);
});

test('a rally of three or more says how it went where it ended', () => {
  const feed = new RallyFeed();
  feed.observe(rally(3, 12), true);
  assert.deepEqual(feed.observe(rally(0, 12, ended(1, 3, 12, false, 640)), false),
    [{ kind: 'end', text: 'streak: 3 · best: 12', x: 640 }]);
  feed.observe(rally(13, 13, ended(1, 3, 12)), false);
  assert.deepEqual(feed.observe(rally(0, 13, ended(2, 13, 13, true, 80)), false),
    [{ kind: 'end', text: 'new best: 13!', x: 80 }]);
});

test('shorter rallies end quietly', () => {
  const feed = new RallyFeed();
  feed.observe(rally(2, 5), true);
  assert.deepEqual(feed.observe(rally(0, 5, ended(1, 2, 5)), false), []);
});

test('joining mid-rally or after one ended shows nothing old', () => {
  const feed = new RallyFeed();
  assert.deepEqual(feed.observe(rally(4, 9, ended(7, 6, 9)), true), []);
  assert.deepEqual(feed.observe(rally(4, 9, ended(7, 6, 9)), false), []);
});

test('a rally that ends and a new one caught in the same state both show', () => {
  const feed = new RallyFeed();
  feed.observe(rally(5, 5), true);
  assert.deepEqual(feed.observe(rally(1, 5, ended(1, 5, 5, true)), false), [
    { kind: 'end', text: 'new best: 5!', x: 500 },
    { kind: 'catch', text: '1' },
  ]);
});
