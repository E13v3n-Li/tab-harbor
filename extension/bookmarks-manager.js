'use strict';

(function attachBookmarksManager(scope) {
  const model = scope.TabHarborBookmarksModel;
  const escape = value => scope.TabOutIconUtils.escapeHtmlAttribute(String(value ?? ''));
  const t = (key, vars) => scope.TabHarborI18n.t(key, vars);
  const state = { index: null, preferences: null, folderId: null, query: '', editor: null, busy: false };
  let section, dialog, refreshTimer, refreshVersion = 0, mounted = false, returnFocus;
  const byId = id => document.getElementById(id);
  const button = (action, label, id = '', extra = '') => `<button type="button" data-bm-action="${action}" data-bm-id="${escape(id)}" ${extra}>${label}</button>`;
  const folderIcon = '<svg class="bookmark-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Z"/></svg>';
  const linkIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 4h12v17l-6-4-6 4V4Z"/></svg>';

  function homeBookmarks() { return model.getHomeBookmarks(state.index, state.preferences); }
  function isPinned(id) { return homeBookmarks().some(node => node.id === id); }
  function icon(node) {
    if (!node.url) return folderIcon;
    if (!/^https?:/i.test(node.url)) return `<span class="bookmark-icon">${linkIcon}</span>`;
    const favicon = new URL(chrome.runtime.getURL('/_favicon/'));
    favicon.searchParams.set('pageUrl', node.url);
    favicon.searchParams.set('size', '32');
    return `<span class="bookmark-icon"><img class="bookmark-favicon" src="${escape(favicon.href)}" alt="" loading="lazy"><span hidden>${linkIcon}</span></span>`;
  }
  function link(node, className = '') {
    const title = node.title || node.url;
    const content = `${icon(node)}<span class="bookmark-label">${escape(title)}</span>`;
    return model.isOpenableBookmark(node.url)
      ? `<a class="${className}" href="${escape(node.url)}" target="_blank" rel="noopener noreferrer" title="${escape(node.url)}">${content}</a>`
      : `<span class="${className}" title="${escape(t('bookmarksUnsupportedUrl'))}">${content}</span>`;
  }

  function renderHome() {
    const home = homeBookmarks();
    byId('bookmarkHomeCount').textContent = String(home.length);
    byId('bookmarkHomeList').innerHTML = home.map(node => `<div class="bookmark-tile">
      ${link(node, 'bookmark-home-link')}
      ${button(node.readonly ? 'locate' : 'edit', '⋯', node.id, `class="bookmark-home-edit" aria-label="${escape(node.readonly ? t('bookmarksMore') : t('bookmarksEditNamed', { name: node.title || node.url }))}"`)}
    </div>`).join('');
    byId('bookmarkHomeEmpty').hidden = home.length > 0;
  }

  function preserveFocus(render) {
    const active = document.activeElement;
    const action = active?.dataset?.bmAction;
    const id = active?.dataset?.bmId;
    render();
    if (action && !active.isConnected) {
      const replacement = [...dialog.querySelectorAll('[data-bm-action]')].find(el => el.dataset.bmAction === action && el.dataset.bmId === id);
      (replacement || byId('bookmarkSearch')).focus({ preventScroll: true });
    }
  }

  function renderManager() {
    if (!dialog.open || !state.index) return;
    preserveFocus(() => {
      const current = state.index.nodes.get(state.folderId);
      if (!current || current.url) state.folderId = null;
      const folder = state.index.nodes.get(state.folderId);
      const search = state.query.trim();
      const nodes = search ? model.searchBookmarks(state.index, search)
        : folder ? (folder.children || []).map(node => state.index.nodes.get(String(node.id)))
          : state.index.folders.filter(node => node.ancestors.length === 1);
      byId('bookmarkFolders').innerHTML = button('folder', escape(t('bookmarksAllFolders')), '', `aria-current="${!state.folderId ? 'page' : 'false'}"`)
        + state.index.folders.filter(node => node.parentId).map(node => button('folder', `${icon(node)}<span>${escape(node.title || t('bookmarksUntitled'))}</span>`, node.id,
          `style="--bookmark-depth:${Math.min(node.ancestors.length - 1, 6)}" aria-current="${node.id === state.folderId ? 'page' : 'false'}"`)).join('');
      byId('bookmarkCurrentFolder').textContent = search ? t('bookmarksSearchResults', { count: nodes.length })
        : folder ? [...model.getBookmarkPath(state.index, folder).split(' / ').filter(Boolean), folder.title].join(' / ') : t('bookmarksAllFolders');
      const pinned = new Set(homeBookmarks().map(node => node.id));
      byId('bookmarkManagerList').innerHTML = nodes.map(node => `<div class="bookmark-row" data-bookmark-id="${escape(node.id)}">
        <div class="bookmark-row-main">${node.url ? link(node, 'bookmark-row-link') : button('folder', `${icon(node)}<span class="bookmark-label">${escape(node.title || t('bookmarksUntitled'))}</span>`, node.id, 'class="bookmark-row-link"')}
          ${search ? `<small>${escape(model.getBookmarkPath(state.index, node))}</small>` : ''}
        </div>
        ${node.url ? button('pin', pinned.has(node.id) ? '★' : '☆', node.id, `class="bookmark-pin" aria-pressed="${pinned.has(node.id)}" aria-label="${escape(t(pinned.has(node.id) ? 'bookmarksUnpinNamed' : 'bookmarksPinNamed', { name: node.title || node.url }))}"`) : ''}
        ${!node.readonly && !node.protected ? button('edit', escape(t('bookmarksEdit')), node.id) : `<span class="bookmark-readonly">${escape(t('bookmarksReadonly'))}</span>`}
      </div>`).join('') || `<p class="bookmark-empty">${escape(t(search ? 'bookmarksNoResults' : 'bookmarksFolderEmpty'))}</p>`;
      byId('bookmarkNewFolder').disabled = state.busy || !writableFolders().length;
      byId('bookmarkNewLink').disabled = state.busy || !writableFolders().length;
      dialog.classList.toggle('is-busy', state.busy);
      byId('bookmarkManagerList').setAttribute('aria-busy', String(state.busy));
    });
  }

  function setStatus(message, error = false) {
    const status = byId('bookmarkStatus');
    status.textContent = message;
    status.classList.toggle('is-error', error);
  }

  async function refresh() {
    const version = ++refreshVersion;
    const [tree, stored] = await Promise.all([
      chrome.bookmarks.getTree(), chrome.storage.local.get(model.PREFERENCES_KEY),
    ]);
    if (version !== refreshVersion) return;
    state.index = model.buildBookmarkIndex(tree);
    state.preferences = model.normalizeBookmarkPreferences(stored[model.PREFERENCES_KEY]);
    byId('bookmarkHomeError').hidden = true;
    renderHome();
    renderManager();
  }

  function reportError(error) {
    console.warn('Bookmark operation failed:', error);
    if (dialog.open) setStatus(t('bookmarksOperationFailed'), true);
    else {
      byId('bookmarkHomeError').textContent = t('bookmarksLoadFailed');
      byId('bookmarkHomeError').hidden = false;
    }
  }

  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => refresh().catch(reportError), 100);
  }

  async function setPinned(id, pinned) {
    // Re-read just before writing, so another open dashboard's selection is kept.
    const stored = await chrome.storage.local.get(model.PREFERENCES_KEY);
    const current = model.getHomeBookmarks(state.index, stored[model.PREFERENCES_KEY]).map(node => node.id);
    const homeIds = current.filter(value => value !== id);
    if (pinned) homeIds.push(id);
    const preferences = { homeIds };
    await chrome.storage.local.set({ [model.PREFERENCES_KEY]: preferences });
    state.preferences = preferences;
  }

  function openManager(trigger) {
    if (!dialog.open) {
      returnFocus = trigger || document.activeElement;
      dialog.showModal();
    }
    renderManager();
    if (!state.index) refresh().catch(reportError);
  }

  function writableFolders() {
    return state.index?.folders.filter(node => node.parentId && !node.readonly) || [];
  }

  function openEditor(node, kind = 'bookmark') {
    if (node && (node.readonly || node.protected)) return;
    const folders = writableFolders().filter(folder => !node || model.canMoveBookmark(state.index, node.id, folder.id));
    if (!folders.length) { setStatus(t('bookmarksNoWritableFolder'), true); return; }
    const parentId = node?.parentId || (folders.some(folder => folder.id === state.folderId) ? state.folderId : folders[0].id);
    state.editor = { id: node?.id || null, kind: node ? (node.url ? 'bookmark' : 'folder') : kind };
    const isBookmark = state.editor.kind === 'bookmark';
    const form = byId('bookmarkEditor');
    form.hidden = false;
    byId('bookmarkEditorTitle').textContent = t(node ? 'bookmarksEdit' : isBookmark ? 'bookmarksNewLink' : 'bookmarksNewFolder');
    form.elements.title.value = node?.title || '';
    form.elements.url.value = node?.url || '';
    form.elements.url.required = isBookmark;
    byId('bookmarkUrlField').hidden = !isBookmark;
    byId('bookmarkPinnedField').hidden = !isBookmark;
    form.elements.home.checked = node ? isPinned(node.id) : false;
    form.elements.parentId.innerHTML = folders.map(folder => `<option value="${escape(folder.id)}">${escape([model.getBookmarkPath(state.index, folder), folder.title || t('bookmarksUntitled')].filter(Boolean).join(' / '))}</option>`).join('');
    form.elements.parentId.value = parentId;
    byId('bookmarkEditorError').textContent = '';
    setStatus('');
    form.elements.title.focus();
  }

  function closeEditor() {
    state.editor = null;
    byId('bookmarkEditor').hidden = true;
    byId('bookmarkSearch').focus();
  }

  async function saveEditor(event) {
    event.preventDefault();
    if (state.busy || !state.editor) return;
    const editor = state.editor;
    const form = byId('bookmarkEditor');
    const title = form.elements.title.value.trim();
    const url = form.elements.url.value.trim();
    const parentId = form.elements.parentId.value;
    const pinned = form.elements.home.checked;
    if (!title) { byId('bookmarkEditorError').textContent = t('bookmarksTitleRequired'); return; }
    if (editor.kind === 'bookmark' && !model.isOpenableBookmark(url)) {
      byId('bookmarkEditorError').textContent = t('bookmarksUnsupportedUrl'); return;
    }
    state.busy = true;
    byId('bookmarkEditorFields').disabled = true;
    renderManager();
    try {
      // Native folders may have changed while the editor was open.
      const index = model.buildBookmarkIndex(await chrome.bookmarks.getTree());
      const destination = index.nodes.get(parentId);
      if (!destination?.parentId || destination.url || destination.readonly) throw new Error('Destination is not writable');
      if (editor.id) {
        if (!model.canMoveBookmark(index, editor.id, parentId)) throw new Error('Bookmark is no longer editable');
        const node = index.nodes.get(editor.id);
        // Move first. If a later update fails, retrying the editor is safe.
        if (node.parentId !== parentId) await chrome.bookmarks.move(editor.id, { parentId });
        await chrome.bookmarks.update(editor.id, { title, ...(editor.kind === 'bookmark' ? { url } : {}) });
      } else {
        const created = await chrome.bookmarks.create({ parentId, title, ...(editor.kind === 'bookmark' ? { url } : {}) });
        // A later preference failure must not create a duplicate on retry.
        editor.id = created.id;
      }
      if (editor.kind === 'bookmark') await setPinned(editor.id, pinned);
      await refresh();
      closeEditor();
      setStatus(t('bookmarksSaved'));
    } catch (error) {
      console.warn('Bookmark save failed:', error);
      byId('bookmarkEditorError').textContent = t('bookmarksSaveFailed');
      await refresh().catch(reportError);
    } finally {
      state.busy = false;
      byId('bookmarkEditorFields').disabled = false;
      renderManager();
    }
  }

  async function handleClick(event) {
    const trigger = event.target.closest('[data-bm-action]');
    if (!trigger || state.busy) return;
    const action = trigger.dataset.bmAction;
    const id = trigger.dataset.bmId;
    if (action === 'more') { openManager(trigger); return; }
    if (action === 'close') { dialog.close(); return; }
    if (action === 'cancel') { closeEditor(); return; }
    if (action === 'retry') { await refresh(); return; }
    if (!state.index) return;
    if (action === 'folder') {
      state.folderId = id || null;
      state.query = '';
      byId('bookmarkSearch').value = '';
      closeEditor();
      renderManager();
    } else if (action === 'new-folder' || action === 'new-link') {
      openEditor(null, action === 'new-folder' ? 'folder' : 'bookmark');
    } else if (action === 'locate') {
      state.folderId = state.index.nodes.get(id)?.parentId || null;
      state.query = '';
      byId('bookmarkSearch').value = '';
      openManager(trigger);
    } else if (action === 'edit') {
      openManager(trigger);
      const node = state.index.nodes.get(id);
      if (node) openEditor(node);
    } else if (action === 'pin') {
      state.busy = true;
      renderManager();
      try {
        await setPinned(id, !isPinned(id));
        renderHome();
        setStatus(t('bookmarksHomeUpdated'));
      } finally { state.busy = false; renderManager(); }
    }
  }

  async function mount() {
    if (mounted) return;
    section = byId('bookmarksSection');
    dialog = byId('bookmarksDialog');
    if (!section || !dialog) return;
    mounted = true;
    section.hidden = false;
    scope.TabHarborI18n.applyDomTranslations(section);
    scope.TabHarborI18n.applyDomTranslations(dialog);
    section.addEventListener('click', event => handleClick(event).catch(reportError));
    dialog.addEventListener('click', event => handleClick(event).catch(reportError));
    const useFallbackIcon = event => {
      if (!event.target.classList?.contains('bookmark-favicon')) return;
      event.target.hidden = true;
      event.target.nextElementSibling.hidden = false;
    };
    section.addEventListener('error', useFallbackIcon, true);
    dialog.addEventListener('error', useFallbackIcon, true);
    dialog.addEventListener('cancel', event => { if (state.busy) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      state.editor = null;
      byId('bookmarkEditor').hidden = true;
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    });
    byId('bookmarkEditor').addEventListener('submit', saveEditor);
    byId('bookmarkSearch').addEventListener('input', event => {
      state.query = event.target.value;
      renderManager();
    });
    for (const name of ['onCreated', 'onChanged', 'onMoved', 'onRemoved', 'onChildrenReordered', 'onImportEnded']) {
      chrome.bookmarks?.[name]?.addListener(scheduleRefresh);
    }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && model.PREFERENCES_KEY in changes) scheduleRefresh();
    });
    await refresh().catch(reportError);
  }

  scope.TabHarborBookmarks = { mount };
})(globalThis);
