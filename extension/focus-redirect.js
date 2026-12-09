'use strict';

// Keep the native new-tab URL. Only recover restored legacy focus URLs.
(function recoverLegacyNewTab() {
  if (location.protocol !== 'chrome-extension:') return;
  const original = new URL(location.href);
  if (!original.searchParams.getAll('focus').includes('1')) return;
  const tabs = globalThis.chrome?.tabs;
  if (!tabs?.getCurrent || !tabs.get || !tabs.update) return;
  globalThis.TabHarborNewTabRecovery = (async () => {
    try {
      const current = await tabs.getCurrent();
      if (!Number.isInteger(current?.id)) return false;
      const live = await tabs.get(current.id);
      const url = new URL(live.url || '');
      if (url.protocol !== original.protocol || url.host !== original.host
        || url.pathname !== original.pathname || !url.searchParams.getAll('focus').includes('1')) return false;
      await tabs.update(current.id, { url: 'chrome://newtab/' });
      return true;
    } catch { return false; }
  })();
})();
