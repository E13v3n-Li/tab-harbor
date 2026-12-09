'use strict';

(function attachQuotesModel(scope) {
  const PREFERENCES_KEY = 'quotePreferences';
  const LEGACY_PREFERENCES_KEY = 'deskEnvironmentPreferences';
  const QUOTE_CATEGORIES = { all: '', literature: 'd', poetry: 'i', film: 'h', philosophy: 'k' };

  function normalizePreferences(input) {
    const value = input && typeof input === 'object' ? input : {};
    return {
      quoteSource: value.quoteSource === 'custom' ? 'custom' : 'hitokoto',
      quoteCategory: Object.hasOwn(QUOTE_CATEGORIES, value.quoteCategory) ? value.quoteCategory : 'all',
      customQuotes: typeof value.customQuotes === 'string' ? value.customQuotes.slice(0, 20000) : '',
    };
  }

  function parseCustomQuotes(text) {
    return String(text || '').slice(0, 20000).split(/\r?\n/).map(line => {
      const [content, ...source] = line.split(/[|｜]/);
      return { hitokoto: content.trim().slice(0, 1000), from: source.join('|').trim().slice(0, 300), from_who: '' };
    }).filter(quote => quote.hitokoto).slice(0, 200);
  }

  function normalizeQuote(value) {
    if (!value || typeof value.hitokoto !== 'string' || !value.hitokoto.trim()) return null;
    return { hitokoto: value.hitokoto.trim().slice(0, 1000),
      from: typeof value.from === 'string' ? value.from.trim().slice(0, 300) : '',
      from_who: typeof value.from_who === 'string' ? value.from_who.trim().slice(0, 200) : '' };
  }

  function nextCustomQuote(text, previous = '', random = Math.random) {
    const quotes = parseCustomQuotes(text);
    const candidates = quotes.filter(quote => quote.hitokoto !== previous);
    const choices = candidates.length ? candidates : quotes;
    return choices.length ? choices[Math.min(choices.length - 1, Math.max(0, Math.floor(random() * choices.length)))] : null;
  }

  function quoteUrl(category) {
    const type = QUOTE_CATEGORIES[category] || '';
    return `https://v1.hitokoto.cn/${type ? `?c=${type}` : ''}`;
  }

  const api = { PREFERENCES_KEY, LEGACY_PREFERENCES_KEY, normalizePreferences, parseCustomQuotes,
    normalizeQuote, nextCustomQuote, quoteUrl };
  scope.TabHarborQuotesModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
