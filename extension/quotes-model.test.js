'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('./quotes-model.js');

// @lat: [[quotes#Local quote selection]]
test('local quote parsing preserves sources and skips empty lines without consecutive repeats', () => {
  const text = '\n First <safe> | Notes\n\n Second｜Journal\n';
  assert.deepEqual(model.parseCustomQuotes(text), [
    { hitokoto: 'First <safe>', from: 'Notes', from_who: '' },
    { hitokoto: 'Second', from: 'Journal', from_who: '' },
  ]);
  assert.equal(model.nextCustomQuote(text, 'First <safe>', () => 0).hitokoto, 'Second');
  assert.equal(model.nextCustomQuote('Only one', 'Only one').hitokoto, 'Only one');
  assert.equal(model.nextCustomQuote('\n | source'), null);
  assert.equal(model.normalizeQuote({ hitokoto: '' }), null);
  assert.equal(model.normalizeQuote({ hitokoto: 123 }), null);
  assert.equal(model.normalizeQuote({ hitokoto: 'Text', from: { malicious: true } }).from, '');
});

test('quote normalization retains only quote preferences from previous combined settings', () => {
  assert.deepEqual(model.normalizePreferences({ quoteSource: 'custom', quoteCategory: 'poetry', customQuotes: 'Text',
    weatherEnabled: true, followWeather: true, city: { name: 'Shanghai' } }),
  { quoteSource: 'custom', quoteCategory: 'poetry', customQuotes: 'Text' });
  assert.equal(model.normalizePreferences({ quoteSource: 'custom', customQuotes: 'x'.repeat(30000) }).customQuotes.length, 20000);
});

test('online categories use only the fixed Hitokoto endpoint', () => {
  assert.equal(model.quoteUrl('poetry'), 'https://v1.hitokoto.cn/?c=i');
  assert.equal(model.quoteUrl('philosophy'), 'https://v1.hitokoto.cn/?c=k');
  assert.equal(model.quoteUrl('https://evil.example'), 'https://v1.hitokoto.cn/');
});
