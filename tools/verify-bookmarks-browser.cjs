#!/usr/bin/env node
'use strict';

// Run against an isolated native extension profile, never the user's browser.
// Requires Playwright and CHROME_BIN (Chrome for Testing / Chromium).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');

(async () => {
  const root = path.resolve(__dirname, '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tab-harbor-bookmarks-'));
  const extensionPath = path.join(temp, 'extension');
  fs.cpSync(path.join(root, 'extension'), extensionPath, { recursive: true });
  let context;
  let browser;
  const mocked = process.env.BOOKMARKS_API_MOCK === '1';
  const exceptions = [];
  try {
    const launchOptions = {
      executablePath: process.env.CHROME_BIN,
      headless: true,
      viewport: { width: 1440, height: 1000 },
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--no-sandbox', '--enable-unsafe-extension-debugging'],
    };
    let url;
    if (mocked) {
      browser = await chromium.launch({ ...launchOptions, args: ['--no-sandbox', '--no-zygote', '--single-process'] });
      context = await browser.newContext({ viewport: launchOptions.viewport });
      await context.addInitScript(require('./bookmarks-api-fixture.cjs'));
      url = require('node:url').pathToFileURL(path.join(extensionPath, 'index.html')).href;
    } else {
      context = await chromium.launchPersistentContext(path.join(temp, 'profile'), launchOptions);
      const cdp = await context.browser().newBrowserCDPSession();
      const { id } = await cdp.send('Extensions.loadUnpacked', { path: extensionPath });
      url = `chrome-extension://${id}/index.html`;
    }
    const page = await context.newPage();
    page.on('pageerror', error => exceptions.push(error.message));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('bookmarksSection').hidden);
    assert.equal(page.url(), url, 'startup must not append a focus query');
    const fixture = await page.evaluate(async () => {
      await chrome.storage.local.set({ languagePreference: 'zh-CN' });
      const [rootNode] = await chrome.bookmarks.getTree();
      const bar = rootNode.children.find(node => node.folderType === 'bookmarks-bar') || rootNode.children[0];
      const first = await chrome.bookmarks.create({ parentId: bar.id, title: 'OpenAI', url: 'https://openai.com' });
      await chrome.bookmarks.create({ parentId: bar.id, title: 'Projects', url: 'https://example.com/projects' });
      const folder = await chrome.bookmarks.create({ parentId: bar.id, title: 'Reading' });
      const docs = await chrome.bookmarks.create({ parentId: folder.id, title: 'MDN', url: 'https://developer.mozilla.org' });
      const child = await chrome.bookmarks.create({ parentId: folder.id, title: 'Nested' });
      await chrome.bookmarks.create({ parentId: child.id, title: '<Research & writing>', url: 'https://example.com/research' });
      await chrome.bookmarks.create({ parentId: child.id, title: 'Bookmarklet', url: 'javascript:alert(1)' });
      return { bar: bar.id, first: first.id, folder: folder.id, docs: docs.id, child: child.id };
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelectorAll('.bookmark-tile').length === 2);
    assert.equal(await page.locator('#bookmarkHomeTitle').textContent(), '常用书签');
    assert.equal(await page.locator('#bookmarkHomeList').textContent().then(text => text.includes('Reading')), false);
    assert.ok(await page.locator('#greeting').textContent(), 'original dashboard still initializes');
    await page.locator('[data-bm-action="more"]').click();
    await page.locator('#bookmarkFolders [data-bm-id="' + fixture.folder + '"]').click();
    await page.locator('[data-bookmark-id="' + fixture.docs + '"] [data-bm-action="pin"]').click();
    await page.waitForFunction(() => document.querySelectorAll('.bookmark-tile').length === 3);
    await page.locator('#bookmarkNewFolder').click();
    await page.locator('#bookmarkEditor [name="title"]').fill('素材 & <归档>');
    await page.locator('#bookmarkEditor button[type="submit"]').click();
    await page.waitForFunction(() => document.getElementById('bookmarkEditor').hidden);
    const newFolder = await page.evaluate(async () => (await chrome.bookmarks.search({ title: '素材 & <归档>' }))[0]);
    assert.equal(newFolder.parentId, fixture.folder);
    await page.locator('[data-bookmark-id="' + fixture.docs + '"] [data-bm-action="edit"]').click();
    await page.locator('#bookmarkEditor [name="parentId"]').selectOption(newFolder.id);
    await page.locator('#bookmarkEditor button[type="submit"]').click();
    await page.waitForFunction(() => document.getElementById('bookmarkEditor').hidden);
    assert.equal(await page.evaluate(async id => (await chrome.bookmarks.get(id))[0].parentId, fixture.docs), newFolder.id);
    assert.ok((await page.locator('#bookmarkHomeList').textContent()).includes('MDN'), 'move preserves home selection');

    // Folder ancestry guards are reflected in the actual move selector.
    await page.locator('#bookmarkFolders [data-bm-action="folder"][data-bm-id="' + fixture.bar + '"]').click();
    await page.locator('[data-bookmark-id="' + fixture.folder + '"] [data-bm-action="edit"]').click();
    const choices = await page.locator('#bookmarkEditor [name="parentId"] option').evaluateAll(nodes => nodes.map(node => node.value));
    assert.ok(!choices.includes(fixture.folder) && !choices.includes(fixture.child) && !choices.includes(newFolder.id));
    await page.locator('[data-bm-action="cancel"]').click();
    await page.locator('#bookmarkSearch').fill('Reading research');
    await page.waitForFunction(() => document.querySelectorAll('.bookmark-row').length === 1);
    assert.equal(await page.locator('.bookmark-row a').textContent(), '<Research & writing>');
    assert.equal(await page.locator('#bookmarkManagerList script').count(), 0);
    await page.locator('#bookmarkSearch').fill('Bookmarklet');
    await page.waitForFunction(() => document.querySelectorAll('.bookmark-row').length === 1);
    assert.equal(await page.locator('.bookmark-row a').count(), 0, 'executable bookmarks do not become links');
    await page.locator('#bookmarkSearch').fill('');
    await page.evaluate(async id => chrome.bookmarks.update(id, { title: 'MDN updated' }), fixture.docs);
    await page.waitForFunction(() => document.getElementById('bookmarkHomeList').textContent.includes('MDN updated'));

    // Creating the native bookmark succeeds, then an injected preference error
    // fails the second phase. Retrying must reuse the already-created ID.
    await page.locator('#bookmarkNewLink').click();
    await page.locator('#bookmarkEditor [name="title"]').fill('Retry-safe bookmark');
    await page.locator('#bookmarkEditor [name="url"]').fill('javascript:alert(1)');
    await page.locator('#bookmarkEditor button[type="submit"]').click();
    assert.ok(await page.locator('#bookmarkEditorError').textContent());
    assert.equal(await page.evaluate(async () => (await chrome.bookmarks.search({ title: 'Retry-safe bookmark' })).length), 0);
    await page.locator('#bookmarkEditor [name="url"]').fill('https://example.com/retry');
    await page.locator('#bookmarkEditor [name="parentId"]').selectOption(newFolder.id);
    await page.locator('#bookmarkEditor [name="home"]').check();
    await page.evaluate(() => {
      const original = chrome.storage.local.set;
      chrome.storage.local.set = (...args) => {
        chrome.storage.local.set = original;
        return Promise.reject(new Error('Injected preference write failure'));
      };
    });
    await page.locator('#bookmarkEditor button[type="submit"]').click();
    await page.waitForFunction(() => document.getElementById('bookmarkEditorError').textContent.includes('未能保存全部更改'));
    assert.equal(await page.evaluate(async () => (await chrome.bookmarks.search({ title: 'Retry-safe bookmark' })).length), 1);
    await page.locator('#bookmarkEditor button[type="submit"]').click();
    await page.waitForFunction(() => document.getElementById('bookmarkEditor').hidden);
    assert.equal(await page.evaluate(async () => (await chrome.bookmarks.search({ title: 'Retry-safe bookmark' })).length), 1);
    await page.waitForFunction(() => document.getElementById('bookmarkHomeList').textContent.includes('Retry-safe bookmark'));

    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#bookmarksDialog').evaluate(node => node.open), false);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.bmAction), 'more');
    const expected = await page.locator('#bookmarkHomeList').textContent();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(text => document.getElementById('bookmarkHomeList').textContent === text, expected);

    // A second open extension page follows bookmark and selection changes.
    const second = await context.newPage();
    second.on('pageerror', error => exceptions.push(error.message));
    await second.goto(url, { waitUntil: 'domcontentloaded' });
    await second.waitForFunction(() => document.querySelectorAll('.bookmark-tile').length === 4);
    await page.evaluate(async () => chrome.storage.local.set({ bookmarkPreferences: { homeIds: [] } }));
    await second.waitForFunction(() => document.querySelectorAll('.bookmark-tile').length === 0);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('bookmarkHomeEmpty').hidden);
    assert.equal(await page.locator('.bookmark-tile').count(), 0, 'explicitly hiding all links survives reload');
    await second.close();
    await page.evaluate(async ({ first, docs }) => chrome.storage.local.set({ bookmarkPreferences: { homeIds: [first, docs] } }), fixture);
    await page.waitForFunction(() => document.querySelectorAll('.bookmark-tile').length === 2);
    await page.evaluate(async id => chrome.bookmarks.remove(id), fixture.docs);
    await page.waitForFunction(() => document.querySelectorAll('.bookmark-tile').length === 1);

    // Dark/reduced-motion/mobile reuse the same UI and theme tokens.
    await page.evaluate(() => saveThemePreferences({ mode: 'dark' }));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('[data-bm-action="more"]').click();
    await page.locator('#bookmarkNewFolder').click();
    const bounds = await page.locator('#bookmarksDialog').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390, 'dialog fits mobile viewport');
    assert.equal(await page.locator('#bookmarksDialog').evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await page.locator('[data-bm-action="cancel"]').click();
    await page.locator('[data-bm-action="close"]').click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(async fixture => {
      await saveThemePreferences({ mode: 'light' });
      await chrome.storage.local.set({ bookmarkPreferences: { homeIds: [fixture.first] } });
    }, fixture);
    if (process.env.BOOKMARKS_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.BOOKMARKS_SCREENSHOT_DIR, { recursive: true });
      await page.evaluate(async fixture => {
        const samples = [
          ['GitHub', 'https://github.com'], ['Figma', 'https://figma.com'],
          ['Notion', 'https://notion.so'], ['MDN 文档', 'https://developer.mozilla.org'],
          ['知乎', 'https://zhihu.com'], ['哔哩哔哩', 'https://bilibili.com'],
          ['工作邮箱', 'https://example.com/mail'], ['设计素材', 'https://example.com/design'],
          ['阅读清单', 'https://example.com/reading'], ['项目文档', 'https://example.com/docs'],
          ['日历', 'https://example.com/calendar'],
        ];
        const homeIds = [fixture.first];
        for (const [title, url] of samples) {
          homeIds.push((await chrome.bookmarks.create({ parentId: fixture.folder, title, url })).id);
        }
        await chrome.storage.local.set({ bookmarkPreferences: { homeIds } });
      }, fixture);
      await page.waitForFunction(() => document.querySelectorAll('.bookmark-tile').length === 12);
      // Wait for existing theme transitions before collecting review images.
      await page.evaluate(() => document.getAnimations().forEach(animation => animation.finish()));
      await page.waitForFunction(() => document.body.classList.contains('theme-tone-light'));
      await page.locator('#bookmarkHomeList').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(process.env.BOOKMARKS_SCREENSHOT_DIR, 'bookmarks-home.png'), fullPage: true });
      await page.locator('[data-bm-action="more"]').click();
      await page.locator('#bookmarkFolders [data-bm-id="' + fixture.folder + '"]').click();
      await page.screenshot({ path: path.join(process.env.BOOKMARKS_SCREENSHOT_DIR, 'bookmarks-more.png') });
    }
    assert.deepEqual(exceptions, [], 'no page initialization or runtime exceptions');
    console.log(`PASS (${mocked ? 'real Chromium DOM, fixture bookmark APIs' : 'native Chrome extension'}): home choices, folder creation/moves, safe rendering, failed-save retry, live updates, persistence, keyboard and mobile layout.`);
  } finally {
    await context?.close();
    await browser?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
