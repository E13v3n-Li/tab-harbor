'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, 'focus-redirect.js'), 'utf8');
const extension = 'chrome-extension://test-extension-id/index.html';
async function run({ href = extension, liveUrl = href, tabId = 7, autofocus = '1', failure } = {}) {
  const updates = [];
  let reads = 0;
  const context = vm.createContext({ URL,
    location: { href, protocol: new URL(href).protocol, replace: () => { throw new Error('Unexpected page navigation'); } },
    localStorage: { getItem: () => autofocus },
    chrome: { tabs: {
      async getCurrent() { reads++; if (failure === 'getCurrent') throw new Error('Context gone'); return { id: tabId }; },
      async get(id) { return { id, url: liveUrl }; },
      async update(id, payload) { if (failure === 'update') throw new Error('Tab closed'); updates.push({ id, ...payload }); },
    } },
  });
  vm.runInContext(code, context);
  return { updates, reads, recovered: await context.TabHarborNewTabRecovery };
}
// @lat: [[startup#Native new-tab URL]]
test('fresh tabs never navigate regardless of search-focus preference', async () => {
  for (const autofocus of ['1', '0', null]) for (const href of [extension, `${extension}#work`, `${extension}?other=1`]) {
    const result = await run({ href, autofocus });
    assert.equal(result.reads, 0); assert.deepEqual(result.updates, []);
  }
});
test('legacy focus URLs recover the same tab to the native new-tab URL once', async () => {
  for (const href of [`${extension}?focus=1`, `${extension}?other=1&focus=1#work`, 'chrome-extension://test-extension-id/extension/index.html?focus=1']) {
    const result = await run({ href });
    assert.equal(result.recovered, true);
    assert.deepEqual(result.updates, [{ id: 7, url: 'chrome://newtab/' }]);
    assert.deepEqual((await run()).updates, []);
  }
});
test('legacy recovery preserves tabs that navigated elsewhere', async () => {
  for (const liveUrl of ['https://example.com', 'chrome://newtab/', extension, 'chrome-extension://another/index.html?focus=1', 'chrome-extension://test-extension-id/options.html?focus=1']) {
    const result = await run({ href: `${extension}?focus=1`, liveUrl });
    assert.equal(result.recovered, false); assert.deepEqual(result.updates, []);
  }
});
test('web and local test pages are never redirected', async () => {
  for (const href of ['https://example.com/?focus=1', 'file:///tmp/index.html?focus=1', 'chrome://newtab/']) {
    const result = await run({ href }); assert.equal(result.reads, 0); assert.deepEqual(result.updates, []);
  }
});
test('lookalike parameters, missing tabs and API errors are handled without navigation', async () => {
  for (const href of [`${extension}?focus=0`, `${extension}?ref=focus=1`]) assert.equal((await run({ href })).reads, 0);
  for (const options of [{ tabId: null }, { failure: 'getCurrent' }, { failure: 'update' }]) {
    const result = await run({ href: `${extension}?focus=1`, ...options });
    assert.equal(result.recovered, false); assert.deepEqual(result.updates, []);
  }
});
