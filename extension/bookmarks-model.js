'use strict';

(function attachBookmarksModel(scope) {
  const PREFERENCES_KEY = 'bookmarkPreferences';

  // Native bookmark IDs remain authoritative; no second copy of the tree is stored.
  function buildBookmarkIndex(tree) {
    const nodes = new Map();
    const folders = [];
    const bookmarks = [];
    function visit(node, ancestors = [], managed = false) {
      const readonly = managed || Boolean(node.unmodifiable);
      const item = { ...node, id: String(node.id), ancestors, readonly };
      item.protected = !node.parentId || ancestors.length === 1 || Boolean(node.folderType);
      nodes.set(item.id, item);
      if (node.url) bookmarks.push(item);
      else folders.push(item);
      for (const child of node.children || []) visit(child, [...ancestors, item.id], readonly);
    }
    for (const node of tree || []) visit(node);
    return { nodes, folders, bookmarks };
  }

  function normalizeBookmarkPreferences(value) {
    // null means the first-run selection. An explicit [] means show no bookmarks.
    if (!value || !Array.isArray(value.homeIds)) return null;
    return { homeIds: [...new Set(value.homeIds.filter(id => typeof id === 'string' && id))] };
  }

  function isOpenableBookmark(url) {
    try {
      return ['http:', 'https:', 'file:', 'ftp:', 'chrome:', 'edge:', 'about:'].includes(new URL(url).protocol);
    } catch { return false; }
  }

  function getHomeBookmarks(index, preferences) {
    const saved = normalizeBookmarkPreferences(preferences);
    if (saved) return saved.homeIds.map(id => index.nodes.get(id)).filter(node => node?.url);
    // On first use, surface links directly on the bookmark bar. Folders always
    // stay in More. Explicit selections have no fixed display limit.
    const bars = index.folders.filter(node => node.folderType === 'bookmarks-bar');
    const barIds = new Set((bars.length ? bars : index.folders.filter(node => node.ancestors.length === 1).slice(0, 1)).map(node => node.id));
    return index.bookmarks.filter(node => barIds.has(node.parentId)).slice(0, 12);
  }

  function canMoveBookmark(index, id, destinationId) {
    const node = index.nodes.get(String(id));
    const destination = index.nodes.get(String(destinationId));
    return Boolean(node && !node.protected && !node.readonly && destination && !destination.url
      && destination.parentId && !destination.readonly && destination.id !== node.id
      && !destination.ancestors.includes(node.id));
  }

  function getBookmarkPath(index, node) {
    return node.ancestors.map(id => index.nodes.get(id)).filter(item => item?.parentId).map(item => item.title).join(' / ');
  }

  function searchBookmarks(index, query) {
    const terms = String(query || '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return [...index.nodes.values()].filter(node => node.parentId && terms.every(term =>
      `${node.title} ${node.url || ''} ${getBookmarkPath(index, node)}`.toLocaleLowerCase().includes(term)));
  }

  const api = { PREFERENCES_KEY, buildBookmarkIndex, normalizeBookmarkPreferences, isOpenableBookmark,
    getHomeBookmarks, canMoveBookmark, getBookmarkPath, searchBookmarks };
  scope.TabHarborBookmarksModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
