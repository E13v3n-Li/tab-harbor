'use strict';

(function attachQuotes(scope) {
  const model = scope.TabHarborQuotesModel;
  const byId = id => document.getElementById(id);
  const t = (key, vars) => scope.TabHarborI18n.t(key, vars);
  let preferences = model.normalizePreferences(null), quote = null;
  let quoteController, quotePromise, quoteVersion = 0;
  let mounted = false, saving = false, returnFocus, settingsLoaded = false;
  const quoteCacheKey = 'deskQuoteCache';
  const ready = (async () => {
    try {
      const stored = await chrome.storage.local.get([model.PREFERENCES_KEY, model.LEGACY_PREFERENCES_KEY, 'deskWeatherCache']);
      const current = stored[model.PREFERENCES_KEY];
      preferences = model.normalizePreferences(current === undefined ? stored[model.LEGACY_PREFERENCES_KEY] : current);
      settingsLoaded = true;
      // Preserve the old local quote source before discarding retired settings.
      // A failed preference write must not delete the only copy of local text.
      if (current === undefined || JSON.stringify(current) !== JSON.stringify(preferences)) {
        await chrome.storage.local.set({ [model.PREFERENCES_KEY]: preferences });
      }
      await chrome.storage.local.remove([model.LEGACY_PREFERENCES_KEY, 'deskWeatherCache']);
    } catch (error) { console.warn('Quote settings migration unavailable:', error); }
  })();

  async function fetchJson(url, controller) {
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!response.ok) throw new Error(`Service returned ${response.status}`);
      return await response.json();
    } finally { clearTimeout(timeout); }
  }

  function quotesEnabled() { return scope.TabOutThemeControls?.getThemePreferences?.().hitokotoEnabled !== false; }

  function cachedQuote() {
    try {
      const cached = JSON.parse(localStorage.getItem(quoteCacheKey) || 'null');
      if (cached?.category === preferences.quoteCategory) return model.normalizeQuote(cached.entry);
      if (preferences.quoteCategory === 'all') {
        const legacy = JSON.parse(localStorage.getItem('hitokotoCache') || '[]');
        return model.normalizeQuote(legacy?.[0]);
      }
    } catch { /* Cached remote text is optional. */ }
    return null;
  }

  function renderQuote() {
    const container = byId('hitokoto');
    const text = byId('hitokotoText');
    const source = byId('hitokotoFrom');
    if (!container || !text || !source) return false;
    container.style.display = quotesEnabled() ? '' : 'none';
    text.textContent = quote?.hitokoto || t(preferences.quoteSource === 'custom' ? 'deskCustomQuoteEmpty' : 'deskQuoteLoading');
    const author = quote ? [quote.from_who, quote.from].filter(Boolean).join(' · ') : '';
    source.textContent = author ? ` — ${author}` : '';
    return Boolean(quote);
  }

  function renderCachedQuote() {
    if (!quote) quote = preferences.quoteSource === 'custom'
      ? model.nextCustomQuote(preferences.customQuotes) : cachedQuote();
    return renderQuote();
  }

  async function refreshQuote(force = false) {
    await ready;
    if (!settingsLoaded || !quotesEnabled()) { renderQuote(); return; }
    if (preferences.quoteSource === 'custom') {
      quote = force || !quote ? model.nextCustomQuote(preferences.customQuotes, quote?.hitokoto) : quote;
      renderQuote();
      if (byId('quoteStatus')) byId('quoteStatus').textContent = '';
      return;
    }
    if (quotePromise && !force) return quotePromise;
    quoteController?.abort();
    const controller = new AbortController();
    quoteController = controller;
    const version = ++quoteVersion;
    const category = preferences.quoteCategory;
    const refreshButton = byId('quoteNextButton');
    if (refreshButton) refreshButton.disabled = true;
    const promise = (async () => {
      try {
        const next = model.normalizeQuote(await fetchJson(model.quoteUrl(category), controller));
        if (!next) throw new Error('Invalid quote response');
        if (version !== quoteVersion || preferences.quoteSource !== 'hitokoto' || !quotesEnabled()) return;
        quote = next;
        try { localStorage.setItem(quoteCacheKey, JSON.stringify({ category, entry: quote })); } catch { /* Optional cache. */ }
        renderQuote();
        if (byId('quoteStatus')) byId('quoteStatus').textContent = '';
      } catch (error) {
        if (version !== quoteVersion || !quotesEnabled()) return;
        renderQuote();
        if (!quote) byId('hitokotoText').textContent = t('deskQuoteUnavailable');
        if (byId('quoteStatus')) byId('quoteStatus').textContent = t('deskQuoteFetchFailed');
      } finally {
        if (version === quoteVersion) { quotePromise = null; if (refreshButton) refreshButton.disabled = false; }
      }
    })();
    quotePromise = promise;
    return promise;
  }

  function syncSourceFields() {
    const custom = byId('quoteSettingsForm').elements.quoteSource.value === 'custom';
    byId('quoteCategoryField').hidden = custom;
    byId('customQuotesField').hidden = !custom;
  }

  function openSettings(trigger) {
    const dialog = byId('quoteSettingsDialog');
    if (dialog.open) return;
    returnFocus = trigger || document.activeElement;
    const form = byId('quoteSettingsForm');
    form.elements.quotesEnabled.checked = quotesEnabled();
    form.elements.quoteSource.value = preferences.quoteSource;
    form.elements.quoteCategory.value = preferences.quoteCategory;
    form.elements.customQuotes.value = preferences.customQuotes;
    byId('quoteSettingsStatus').textContent = '';
    syncSourceFields();
    scope.TabOutThemeControls?.setThemeMenuOpen?.(false);
    dialog.showModal();
  }

  function applyPreferences(input) {
    const next = model.normalizePreferences(input);
    const changed = ['quoteSource', 'quoteCategory', 'customQuotes'].some(key => next[key] !== preferences[key]);
    if (changed) {
      quoteVersion++;
      quoteController?.abort();
      quotePromise = null;
      quote = null;
      if (byId('quoteNextButton')) byId('quoteNextButton').disabled = false;
    }
    preferences = next;
    renderCachedQuote();
    if (changed) void refreshQuote();
  }

  async function saveSettings(event) {
    event.preventDefault();
    if (saving) return;
    const form = byId('quoteSettingsForm');
    const next = model.normalizePreferences({ quoteSource: form.elements.quoteSource.value,
      quoteCategory: form.elements.quoteCategory.value, customQuotes: form.elements.customQuotes.value });
    const enabled = form.elements.quotesEnabled.checked;
    if (enabled && next.quoteSource === 'custom' && !model.parseCustomQuotes(next.customQuotes).length) {
      byId('quoteSettingsStatus').textContent = t('deskCustomQuoteRequired'); return;
    }
    saving = true;
    byId('quoteSettingsFields').disabled = true;
    try {
      await chrome.storage.local.set({ [model.PREFERENCES_KEY]: next });
      await scope.TabOutThemeControls.saveThemePreferences({ hitokotoEnabled: enabled });
      applyPreferences(next);
      byId('quoteSettingsDialog').close();
    } catch (error) {
      byId('quoteSettingsStatus').textContent = t('deskSaveFailed');
    } finally { saving = false; byId('quoteSettingsFields').disabled = false; }
  }

  async function mount() {
    if (mounted || !byId('quoteSettingsDialog')) return;
    mounted = true;
    await ready;
    const dialog = byId('quoteSettingsDialog');
    scope.TabHarborI18n.applyDomTranslations(dialog);
    scope.TabHarborI18n.applyDomTranslations(byId('quoteControls'));
    document.addEventListener('click', event => {
      const target = event.target.closest('[data-quote-action]');
      if (!target || saving) return;
      const action = target.dataset.quoteAction;
      if (action === 'settings') openSettings(target);
      if (action === 'close') dialog.close();
      if (action === 'next-quote') void refreshQuote(true);
    });
    byId('quoteSettingsForm').addEventListener('submit', saveSettings);
    byId('quoteSource').addEventListener('change', syncSourceFields);
    dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      const target = returnFocus?.isConnected ? returnFocus : byId('themeMenuTrigger');
      target?.focus({ preventScroll: true });
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (model.PREFERENCES_KEY in changes) applyPreferences(changes[model.PREFERENCES_KEY].newValue);
      if ('themePreferences' in changes) {
        if (!quotesEnabled()) {
          quoteVersion++; quoteController?.abort(); quotePromise = null;
          if (byId('quoteNextButton')) byId('quoteNextButton').disabled = false;
        } else if (changes.themePreferences.oldValue?.hitokotoEnabled === false) {
          renderCachedQuote(); void refreshQuote();
        }
        renderQuote();
      }
    });
    renderCachedQuote();
    if (preferences.quoteSource === 'custom') void refreshQuote();
  }

  scope.TabHarborQuotes = { ready, mount, refreshQuote, renderCachedQuote };
})(globalThis);
