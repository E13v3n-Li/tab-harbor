#!/usr/bin/env node
'use strict';

// Real Chromium DOM with explicit Chrome API and quote-service fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

(async () => {
  const root = path.resolve(__dirname, '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tab-harbor-quotes-'));
  fs.cpSync(path.join(root, 'extension'), path.join(temp, 'extension'), { recursive: true });
  let browser, releaseQuote, quoteGate, quoteRequests = 0;
  const removedServiceRequests = [], exceptions = [];
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true,
      args: ['--no-sandbox', '--no-zygote', '--single-process'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(require('./bookmarks-api-fixture.cjs'));
    await context.addInitScript(() => {
      if (localStorage.getItem('quoteFixtureSeeded')) return;
      localStorage.setItem('quoteFixtureSeeded', '1');
      void chrome.storage.local.set({ languagePreference: 'zh-CN',
        themePreferences: { mode: 'dark', paletteId: 'blush', hitokotoEnabled: true },
        deskEnvironmentPreferences: { weatherEnabled: true, followWeather: true,
          city: { name: 'Shanghai', latitude: 31.23, longitude: 121.47 },
          quoteSource: 'custom', quoteCategory: 'poetry', customQuotes: '旧版句库第一句 | 我的笔记\n旧版句库第二句 | 我的句库' },
        deskWeatherCache: { cityKey: '31.2300,121.4700', fetchedAt: Date.now(), temperature: 12, code: 0, isDay: true },
      });
    });
    await context.route('https://fonts.googleapis.com/**', route => route.abort());
    await context.route(/https:\/\/[^/]*open-meteo\.com\//, route => {
      removedServiceRequests.push(route.request().url()); return route.abort();
    });
    await context.route('https://v1.hitokoto.cn/**', async route => {
      quoteRequests++;
      if (quoteGate) await quoteGate;
      await route.fulfill({ json: { hitokoto: 'Online test quote', from: 'Fixture', from_who: '' } }).catch(() => {});
    });
    const page = await context.newPage();
    page.on('pageerror', error => exceptions.push(error.message));
    const url = pathToFileURL(path.join(temp, 'extension/index.html')).href;
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('hitokotoText').textContent.startsWith('旧版句库'));
    assert.equal(page.url(), url, 'startup retains the native-page path without focus redirects');
    assert.equal(await page.locator('#deskWeatherButton, [name="weatherEnabled"], [name="followWeather"]').count(), 0);
    const migrated = await page.evaluate(() => chrome.storage.local.get(null));
    assert.deepEqual(migrated.quotePreferences, { quoteSource: 'custom', quoteCategory: 'poetry', customQuotes: '旧版句库第一句 | 我的笔记\n旧版句库第二句 | 我的句库' });
    assert.equal('deskEnvironmentPreferences' in migrated, false);
    assert.equal('deskWeatherCache' in migrated, false);
    assert.equal(quoteRequests, 0, 'migration retains local mode without online requests');
    assert.equal(await page.evaluate(() => TabOutThemeControls.getResolvedThemeDefinition().id), 'blush');
    assert.equal(await page.evaluate(() => TabOutThemeControls.getResolvedTone()), 'dark');
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--paper')), await page.evaluate(() => TabHarborThemePalettes.families.blush.dark['--paper']));

    const first = await page.locator('#hitokotoText').textContent();
    await page.locator('#quoteNextButton').click();
    await page.waitForFunction(previous => document.getElementById('hitokotoText').textContent !== previous, first);
    await page.locator('#quoteControls [data-quote-action="settings"]').click();
    assert.equal(await page.locator('#quoteSettingsTitle').textContent(), '名言设置');
    await page.locator('#quoteSettingsForm [name="customQuotes"]').fill('Open tabs | My notes\nText <script>alert(1)</script> | Notes');
    await page.locator('#quoteSettingsForm button[type="submit"]').click();
    await page.waitForFunction(() => !document.getElementById('quoteSettingsDialog').open);
    assert.equal(await page.locator('#hitokotoText script').count(), 0);
    const text = await page.locator('#hitokotoText').textContent();
    assert.ok(['Open tabs', 'Text <script>alert(1)</script>'].includes(text));
    await page.evaluate(() => TabHarborI18n.applyDomTranslations(document));
    assert.equal(await page.locator('#hitokotoText').textContent(), text);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => ['Open tabs', 'Text <script>alert(1)</script>'].includes(document.getElementById('hitokotoText').textContent));
    assert.equal(quoteRequests, 0);

    // A late online response cannot overwrite a newly selected local source.
    quoteGate = new Promise(resolve => { releaseQuote = resolve; });
    await page.locator('#quoteControls [data-quote-action="settings"]').click();
    await page.locator('#quoteSource').selectOption('hitokoto');
    const request = page.waitForRequest(request => request.url().startsWith('https://v1.hitokoto.cn/'));
    await page.locator('#quoteSettingsForm button[type="submit"]').click();
    await request;
    await page.locator('#quoteControls [data-quote-action="settings"]').click();
    await page.locator('#quoteSource').selectOption('custom');
    await page.locator('#quoteSettingsForm [name="customQuotes"]').fill('My preserved quote | Notes');
    await page.locator('#quoteSettingsForm button[type="submit"]').click();
    releaseQuote(); quoteGate = null;
    await page.waitForFunction(() => document.getElementById('hitokotoText').textContent === 'My preserved quote');
    const beforeLocal = quoteRequests;
    await page.locator('#quoteNextButton').click();
    assert.equal(await page.locator('#hitokotoText').textContent(), 'My preserved quote');
    assert.equal(quoteRequests, beforeLocal);
    await page.evaluate(() => TabOutThemeControls.saveThemePreferences({ mode: 'light', paletteId: 'sage' }));
    assert.equal(await page.evaluate(() => TabOutThemeControls.getResolvedThemeDefinition().id), 'sage');
    assert.equal(await page.evaluate(() => TabOutThemeControls.getResolvedTone()), 'light');

    // The settings entry stays reachable when quote display is disabled.
    await page.evaluate(() => TabOutThemeControls.saveThemePreferences({ hitokotoEnabled: false }));
    await page.waitForFunction(() => document.getElementById('hitokoto').style.display === 'none');
    await page.locator('#themeMenuTrigger').click();
    await page.locator('#themeMenuFeaturesTab').click();
    await page.locator('#themeMenuFeaturesPanel [data-quote-action="settings"]').click();
    await page.locator('#quoteSettingsForm [name="quotesEnabled"]').check();
    await page.locator('#quoteSettingsForm button[type="submit"]').click();
    await page.waitForFunction(() => document.getElementById('hitokoto').style.display !== 'none');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#quoteControls [data-quote-action="settings"]').click();
    const bounds = await page.locator('#quoteSettingsDialog').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    assert.equal(await page.locator('#quoteSettingsDialog').evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#quoteSettingsDialog').evaluate(node => node.open), false);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.quoteAction), 'settings');
    assert.deepEqual(removedServiceRequests, [], 'no requests to retired weather or city-search services');
    assert.deepEqual(exceptions, [], 'no script-loading or runtime exceptions');
    console.log('PASS: real Chromium with API fixtures — legacy quote migration, removed weather UI/requests, manual themes, local text, online-request race, persistence, settings entry, keyboard and mobile layout.');
  } finally {
    releaseQuote?.();
    await browser?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
