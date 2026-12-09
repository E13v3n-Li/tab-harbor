'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('failed upgrade writes keep the original local quotes and do not delete retired settings prematurely', async () => {
  const legacy = { quoteSource: 'custom', quoteCategory: 'poetry', customQuotes: 'My only copy | Notes',
    city: { name: 'Old city' }, followWeather: true };
  const store = { deskEnvironmentPreferences: legacy, deskWeatherCache: { old: true } };
  const removed = [];
  const nodes = { hitokoto: { style: {} }, hitokotoText: { textContent: '' }, hitokotoFrom: { textContent: '' } };
  const context = vm.createContext({
    console: { warn() {} }, document: { getElementById: id => nodes[id] },
    TabHarborI18n: { t: key => key }, TabOutThemeControls: { getThemePreferences: () => ({ hitokotoEnabled: true }) },
    chrome: { storage: { local: {
      async get() { return store; },
      async set() { throw new Error('Injected storage write failure'); },
      async remove(keys) { removed.push(...keys); },
    } } },
  });
  for (const file of ['quotes-model.js', 'quotes-manager.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, file), 'utf8'), context);
  await context.TabHarborQuotes.ready;
  context.TabHarborQuotes.renderCachedQuote();
  assert.equal(store.deskEnvironmentPreferences.customQuotes, legacy.customQuotes);
  assert.deepEqual(removed, []);
  assert.equal(nodes.hitokotoText.textContent, 'My only copy');
});
