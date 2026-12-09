'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildBookmarkIndex, normalizeBookmarkPreferences, getHomeBookmarks, canMoveBookmark,
  searchBookmarks, isOpenableBookmark } = require('./bookmarks-model.js');

function tree() {
  return [{ id: 'root', title: '', children: [
    { id: 'bar', parentId: 'root', title: 'Bookmarks bar', folderType: 'bookmarks-bar', children: [
      { id: 'first', parentId: 'bar', title: '<Work & tools>', url: 'https://example.com' },
      { id: 'work', parentId: 'bar', title: 'Development', children: [
        { id: 'nested', parentId: 'work', title: 'Docs', url: 'https://docs.example.com' },
        { id: 'deep', parentId: 'work', title: 'Archive', children: [] },
      ] },
    ] },
    { id: 'other', parentId: 'root', title: 'Other bookmarks', children: [
      { id: 'rare', parentId: 'other', title: 'Rare', url: 'https://rare.example.com' },
    ] },
    { id: 'managed', parentId: 'root', title: 'Company', unmodifiable: 'managed', children: [
      { id: 'policy', parentId: 'managed', title: 'Policy', url: 'https://company.example.com' },
      { id: 'locked', parentId: 'managed', title: 'Locked folder', children: [] },
    ] },
  ] }];
}

// @lat: [[bookmarks#Home selection]]
test('home starts with direct bookmark-bar links, preserves explicit emptiness and resolves live native nodes', () => {
  const index = buildBookmarkIndex(tree());
  assert.deepEqual(getHomeBookmarks(index, null).map(node => node.id), ['first']);
  assert.deepEqual(getHomeBookmarks(index, { homeIds: [] }), []);
  assert.deepEqual(getHomeBookmarks(index, { homeIds: ['nested', 'missing', 'work', 'first'] }).map(node => node.id), ['nested', 'first']);
  assert.deepEqual(normalizeBookmarkPreferences({ homeIds: ['first', 'first', null, 42, 'nested'] }), { homeIds: ['first', 'nested'] });
  assert.equal(normalizeBookmarkPreferences({ homeIds: 'bad' }), null);
  const many = buildBookmarkIndex([{ id: 'root', children: [{ id: 'bar', parentId: 'root', children:
    Array.from({ length: 30 }, (_, i) => ({ id: String(i), parentId: 'bar', url: 'https://example.com', title: String(i) })) }] }]);
  assert.equal(getHomeBookmarks(many, null).length, 12);
  assert.equal(getHomeBookmarks(many, { homeIds: Array.from({ length: 30 }, (_, i) => String(i)) }).length, 30);
});

// @lat: [[bookmarks#Native folder protection]]
test('moves reject system roots, managed ancestors, missing targets and folder cycles', () => {
  const index = buildBookmarkIndex(tree());
  assert.equal(canMoveBookmark(index, 'first', 'other'), true);
  assert.equal(canMoveBookmark(index, 'work', 'other'), true);
  assert.equal(canMoveBookmark(index, 'first', 'bar'), true);
  for (const [source, target] of [['bar', 'other'], ['first', 'root'], ['work', 'work'],
    ['work', 'deep'], ['first', 'locked'], ['policy', 'bar'], ['first', 'first'], ['missing', 'bar']]) {
    assert.equal(canMoveBookmark(index, source, target), false, `${source} → ${target}`);
  }
});

// @lat: [[bookmarks#Search and safe links]]
test('search matches titles, URLs and folder paths; executable bookmark URLs cannot be opened', () => {
  const index = buildBookmarkIndex(tree());
  assert.deepEqual(searchBookmarks(index, 'development docs').map(node => node.id), ['nested']);
  assert.deepEqual(searchBookmarks(index, 'RARE.EXAMPLE').map(node => node.id), ['rare']);
  assert.deepEqual(searchBookmarks(index, 'does not exist'), []);
  for (const url of ['https://example.com', 'http://localhost', 'chrome://bookmarks', 'file:///notes.txt']) assert.ok(isOpenableBookmark(url));
  for (const url of ['javascript:alert(1)', 'data:text/html,hello', 'not a URL', '']) assert.equal(isOpenableBookmark(url), false);
});
