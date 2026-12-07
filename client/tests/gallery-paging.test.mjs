import assert from 'node:assert/strict';
import test from 'node:test';
import { GalleryPaging } from '../src/gallery-paging.ts';

const page = count => Array.from({ length: count }, (_, id) => ({ id }));

test('the library opens on its first card, and an empty one has none to show', () => {
  const paging = new GalleryPaging();
  paging.open();
  assert.equal(paging.arrived(page(12), 0), 0);
  paging.open();
  assert.equal(paging.arrived([], 0), -1);
});

test('turning back lands on the last card of the page before, or on the first of the next', () => {
  const paging = new GalleryPaging();
  paging.open();
  paging.arrived(page(12), 0);
  assert.equal(paging.next(), 1);
  assert.equal(paging.arrived(page(5), 1), 0);
  assert.equal(paging.previous(), 0);
  assert.equal(paging.arrived(page(12), 0), 11);
});

test('after a delete it shows the card that took the deleted one\'s place', () => {
  const paging = new GalleryPaging();
  paging.open();
  paging.arrived(page(12), 0);
  paging.removing(4);
  assert.equal(paging.arrived(page(11), 0), 4);
  // The last card deleted: the one before it.
  paging.removing(10);
  assert.equal(paging.arrived(page(10), 0), 9);
});

test('deleting the only card on the last page shows the last card of the page before', () => {
  const paging = new GalleryPaging();
  paging.open();
  paging.arrived(page(12), 0);
  paging.arrived(page(1), paging.next());
  paging.removing(0);
  // The server answers with the page before, the asked-for one being empty now.
  assert.equal(paging.arrived(page(12), 0), 11);
  assert.equal(paging.page, 0);
});

test('a page arriving unasked, after one was shown, starts from its first card', () => {
  const paging = new GalleryPaging();
  paging.open();
  paging.arrived(page(12), 0);
  paging.removing(7);
  paging.arrived(page(11), 0);
  assert.equal(paging.arrived(page(11), 0), 0);
});
