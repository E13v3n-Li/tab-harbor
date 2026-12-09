'use strict';

// Optional DOM-test fallback for hosts without extension-capable Chrome.
// This fixture deliberately does not claim to verify native permissions/APIs.
module.exports = function installBookmarkApiFixture() {
  const clone = value => JSON.parse(JSON.stringify(value));
  const event = () => {
    const listeners = new Set();
    return { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn),
      emit: (...args) => listeners.forEach(fn => fn(...args)) };
  };
  const storageChanged = event();
  const bookmarkEvents = Object.fromEntries(['onCreated', 'onChanged', 'onMoved', 'onRemoved', 'onChildrenReordered', 'onImportEnded'].map(name => [name, event()]));
  const treeKey = '__tab_harbor_fixture_tree';
  const storageKey = '__tab_harbor_fixture_storage';
  const readTree = () => JSON.parse(localStorage.getItem(treeKey)) || [{ id: '0', title: '', children: [
    { id: '1', parentId: '0', folderType: 'bookmarks-bar', title: 'Bookmarks bar', children: [] },
    { id: '2', parentId: '0', folderType: 'other', title: 'Other bookmarks', children: [] },
  ] }];
  const flatten = tree => tree.flatMap(node => [node, ...flatten(node.children || [])]);
  const writeTree = (tree, name, ...args) => {
    localStorage.setItem(treeKey, JSON.stringify(tree));
    bookmarkEvents[name].emit(...args);
  };
  addEventListener('storage', event => {
    if (event.key === treeKey) bookmarkEvents.onChanged.emit();
    if (event.key === storageKey) {
      const previous = JSON.parse(event.oldValue || '{}');
      const next = JSON.parse(event.newValue || '{}');
      storageChanged.emit(Object.fromEntries([...new Set([...Object.keys(previous), ...Object.keys(next)])]
        .filter(key => JSON.stringify(previous[key]) !== JSON.stringify(next[key]))
        .map(key => [key, { oldValue: previous[key], newValue: next[key] }])), 'local');
    }
  });
  const tab = { id: 10, windowId: 1, url: 'https://example.com', title: 'Example tab', active: true, lastAccessed: Date.now(), groupId: -1 };
  globalThis.chrome = {
    runtime: { id: 'bookmark-fixture', getURL: file => new URL(file.replace(/^\//, ''), location.href).href,
      onMessage: event(), sendMessage: async () => undefined, getManifest: () => ({ version: '1.1.2' }),
      get lastError() { return undefined; } },
    storage: { onChanged: storageChanged, local: {
      async get(keys) {
        const data = JSON.parse(localStorage.getItem(storageKey) || '{}');
        if (keys == null) return data;
        return Object.fromEntries((Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys))
          .filter(key => key in data).map(key => [key, data[key]]));
      },
      async set(payload) {
        const previous = JSON.parse(localStorage.getItem(storageKey) || '{}');
        localStorage.setItem(storageKey, JSON.stringify({ ...previous, ...payload }));
        storageChanged.emit(Object.fromEntries(Object.entries(payload).map(([key, value]) => [key, { oldValue: previous[key], newValue: value }])), 'local');
      },
      async remove(keys) {
        const data = JSON.parse(localStorage.getItem(storageKey) || '{}');
        for (const key of [].concat(keys)) delete data[key];
        localStorage.setItem(storageKey, JSON.stringify(data));
      },
    } },
    bookmarks: { ...bookmarkEvents,
      async getTree() { return readTree(); },
      async get(ids) { return flatten(readTree()).filter(node => [].concat(ids).includes(node.id)); },
      async search(query) {
        return flatten(readTree()).filter(node => typeof query === 'object' ? node.title === query.title
          : `${node.title} ${node.url || ''}`.includes(query));
      },
      async create(data) {
        const tree = readTree();
        const parent = flatten(tree).find(node => node.id === data.parentId);
        if (!parent || parent.url) throw new Error('Invalid parent');
        const node = { id: `fixture-${Date.now()}-${Math.random()}`, ...data, ...(!data.url ? { children: [] } : {}) };
        parent.children.push(node);
        writeTree(tree, 'onCreated', node.id, clone(node));
        return clone(node);
      },
      async update(id, changes) {
        const tree = readTree();
        const node = flatten(tree).find(node => node.id === id);
        if (!node) throw new Error('Missing bookmark');
        Object.assign(node, changes);
        writeTree(tree, 'onChanged', id, changes);
        return clone(node);
      },
      async move(id, { parentId }) {
        const tree = readTree();
        const nodes = flatten(tree);
        const node = nodes.find(node => node.id === id);
        const previous = nodes.find(item => item.id === node.parentId);
        const next = nodes.find(item => item.id === parentId);
        previous.children = previous.children.filter(item => item.id !== id);
        node.parentId = parentId;
        next.children.push(node);
        writeTree(tree, 'onMoved', id, { parentId });
        return clone(node);
      },
      async remove(id) {
        const tree = readTree();
        const nodes = flatten(tree);
        const node = nodes.find(item => item.id === id);
        const parent = nodes.find(item => item.id === node.parentId);
        parent.children = parent.children.filter(item => item.id !== id);
        writeTree(tree, 'onRemoved', id, { parentId: parent.id });
      },
    },
    tabs: { query: async () => [tab], get: async () => tab, getCurrent: async () => undefined,
      create: async options => ({ ...tab, ...options }),
      onCreated: event(), onUpdated: event(), onRemoved: event(), onActivated: event() },
    tabGroups: { query: async () => [], get: async () => undefined, onCreated: event(), onUpdated: event(), onRemoved: event() },
    windows: { getCurrent: async () => ({ id: 1 }), update: async () => ({ id: 1 }) },
    history: { search: async () => [] }, search: { query: async () => undefined },
  };
};
