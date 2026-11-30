'use strict';

/**
 * 端到端自检（仅开发期，由 CLIPSHELF_E2E=1 触发）。
 * 覆盖：剪贴板监听、去重、图片保存、IPC、渲染层点击复制、搜索、清空数据。
 */

const fs = require('node:fs');
const path = require('node:path');

const results = [];

function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      results.push({ name, ok: true });
      console.log(`  ✓ ${name}`);
    })
    .catch((err) => {
      results.push({ name, ok: false, error: err.message });
      console.error(`  ✗ ${name}\n    ${err.message}`);
    });
}

const assert = require('node:assert/strict');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, timeout = 4000, interval = 100) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await sleep(interval);
  }
  throw lastError || new Error('等待超时');
}

async function run(ctx) {
  const { store, win, clipboard, nativeImage, showWindow } = ctx;
  const root = path.resolve(__dirname, '..');
  const stamp = Date.now().toString(36);
  const textA = `自检文本 A ${stamp}`;
  const textB = `自检文本 B ${stamp}`;
  const imagePath = path.join(root, 'build', 'icon.png');

  const js = (code) => win.webContents.executeJavaScript(code, true);
  const items = () => store.getItems();
  const texts = () => items().filter((item) => item.type === 'text').map((item) => item.text);
  const ownTexts = () => texts().filter((text) => text.includes(stamp));

  console.log('\nClipShelf E2E\n');

  await check('监听剪贴板并记录新文本', async () => {
    clipboard.writeText(textA);
    await waitFor(() => ownTexts().includes(textA));
    assert.equal(items()[0].text, textA);
  });

  await check('新复制的文本排在前面', async () => {
    clipboard.writeText(textB);
    await waitFor(() => ownTexts().includes(textB));
    assert.equal(items()[0].text, textB);
    assert.equal(ownTexts().length, 2);
  });

  await check('重复文本去重并移动到最前', async () => {
    clipboard.writeText(textA);
    await waitFor(() => items()[0].text === textA);
    assert.equal(ownTexts().filter((text) => text === textA).length, 1);
    assert.equal(ownTexts().length, 2);
  });

  await check('监听剪贴板图片并写盘', async () => {
    const image = nativeImage.createFromPath(imagePath);
    assert.equal(image.isEmpty(), false);
    clipboard.writeImage(image);
    await waitFor(() => items()[0].type === 'image');

    const item = items()[0];
    assert.ok(fs.existsSync(path.join(store.imagesDir, item.imageFile)));
    assert.ok(item.width > 0 && item.height > 0);
  });

  await check('渲染层点击条目复制文本并隐藏窗口', async () => {
    showWindow();
    await sleep(400);
    await js(`(() => {
      const input = document.getElementById('search');
      input.value = '自检文本 B';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    const rows = await waitFor(async () => {
      const count = await js(`document.querySelectorAll('.item').length`);
      return count > 0 ? count : 0;
    });
    assert.equal(rows, 1);

    await js(`document.querySelector('.item').click()`);
    await waitFor(() => clipboard.readText() === textB);
    assert.equal(win.isVisible(), false);
  });

  await check('渲染层点击图片条目复制图片并隐藏窗口', async () => {
    showWindow();
    await sleep(400);
    await js(`(() => {
      const input = document.getElementById('search');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await waitFor(async () => (await js(`document.querySelectorAll('.item').length`)) > 1);

    await js(`(() => {
      const rows = [...document.querySelectorAll('.item')];
      const row = rows.find((node) => node.querySelector('.thumb'));
      if (!row) throw new Error('找不到图片条目');
      row.click();
      return true;
    })()`);
    await waitFor(() => !clipboard.readImage().isEmpty());
    assert.equal(win.isVisible(), false);
  });

  await check('图片通过 clipimg 协议正常显示', async () => {
    showWindow();
    await sleep(300);
    await waitFor(async () => (await js(`document.querySelectorAll('.thumb img').length`)) > 0);
    const loaded = await waitFor(async () => {
      const state = await js(`(() => {
        const img = document.querySelector('.thumb img');
        return img ? { complete: img.complete, width: img.naturalWidth } : null;
      })()`);
      return state && state.complete && state.width > 0 ? state : null;
    });
    assert.ok(loaded.width > 0);
  });

  await check('收藏操作通过 IPC 生效', async () => {
    showWindow();
    await sleep(300);
    const item = items().find((candidate) => candidate.type === 'text');
    const result = await js(
      `window.clipshelf.togglePin(${JSON.stringify(item.id)})`
    );
    assert.equal(result.ok, true);
    assert.equal(result.pinned, true);
    assert.equal(store.getItems().find((candidate) => candidate.id === item.id).pinned, true);
  });

  await check('搜索无结果时显示空状态', async () => {
    await js(`(() => {
      const input = document.getElementById('search');
      input.value = '不存在的关键词-${stamp}';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(250);
    const hidden = await js(`document.getElementById('empty').hidden`);
    assert.equal(hidden, false);
    assert.equal(await js(`document.getElementById('list').hidden`), true);
  });

  await check('列表按日期分组显示', async () => {
    // 注入一条昨天的记录，确认出现多个日期头
    const yesterday = Date.now() - 24 * 60 * 60 * 1000;
    store.items.push({
      id: 'e2e-yesterday',
      type: 'text',
      hash: require('node:crypto').createHash('sha1').update(`text:昨日记录 ${stamp}`).digest('hex'),
      text: `昨日记录 ${stamp}`,
      pinned: false,
      createdAt: yesterday
    });
    store.items.sort((a, b) => b.createdAt - a.createdAt);
    showWindow();
    await sleep(500);

    const headers = await js(`[...document.querySelectorAll('.date-header .date-label')].map((n) => n.textContent)`);
    assert.ok(headers.length >= 2, `期望至少 2 个日期头，实际 ${JSON.stringify(headers)}`);
    assert.equal(headers[0], '今天');
    assert.equal(headers[1], '昨天');
    const counts = await js(`[...document.querySelectorAll('.date-header .date-count')].map((n) => n.textContent)`);
    assert.match(counts[0], /条$/);
  });

  await check('清空历史记录会删除数据与图片', async () => {
    await js(`window.clipshelf.clearHistory()`);
    await sleep(600);
    assert.equal(store.getItems().length, 0);
    assert.equal(fs.readdirSync(store.imagesDir).length, 0);
    const history = JSON.parse(fs.readFileSync(path.join(store.baseDir, 'history.json'), 'utf8'));
    assert.equal(history.version, 2);
    assert.deepEqual(history.days, []);
  });

  await check('恢复已复制过的内容不会立刻被重新记录', async () => {
    await sleep(1200);
    assert.equal(store.getItems().length, 0);
  });

  await check('唤出窗口时默认选中最新记录', async () => {
    clipboard.writeText(`最新记录 ${stamp}`);
    await waitFor(() => items()[0].text === `最新记录 ${stamp}`);
    showWindow();
    await waitFor(async () => {
      const selected = await js(
        `(document.querySelector('.item.is-selected .preview') || {}).textContent || ''`
      );
      return selected === `最新记录 ${stamp}`;
    });
  });

  await check('通过录制界面自定义快捷键', async () => {
    const { globalShortcut } = require('electron');
    await js(`document.getElementById('btn-settings').click()`);
    await waitFor(async () => await js(`document.getElementById('settings-panel').classList.contains('is-open')`));
    await js(`document.getElementById('shortcut-btn').click()`);
    await waitFor(async () => await js(`document.getElementById('shortcut-btn').classList.contains('is-recording')`));

    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'J', modifiers: ['control', 'alt'] });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'J', modifiers: ['control', 'alt'] });

    const settings = await waitFor(async () => {
      const value = await js(`window.clipshelf.getSettings()`);
      return value.settings.shortcut === 'Control+Alt+J' ? value : null;
    });
    assert.equal(settings.settings.shortcut, 'Control+Alt+J');
    assert.equal(globalShortcut.isRegistered('Control+Alt+J'), true);
    assert.equal(globalShortcut.isRegistered('Alt+Shift+V'), false);
    assert.equal(await js(`document.getElementById('shortcut-btn').classList.contains('is-recording')`), false);
  });

  await check('拒绝没有修饰键的快捷键', async () => {
    await js(`document.getElementById('shortcut-btn').click()`);
    await waitFor(async () => await js(`document.getElementById('shortcut-btn').classList.contains('is-recording')`));
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'K' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'K' });
    await sleep(300);
    const value = await js(`window.clipshelf.getSettings()`);
    assert.equal(value.settings.shortcut, 'Control+Alt+J');
    assert.equal(await js(`document.getElementById('shortcut-btn').classList.contains('is-recording')`), true);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor(async () => !(await js(`document.getElementById('shortcut-btn').classList.contains('is-recording')`)));
  });

  await check('设置修改与校验', async () => {
    const ok = await js(`window.clipshelf.updateSettings({ maxItems: 500 })`);
    assert.equal(ok.ok, true);
    assert.equal(ok.settings.maxItems, 500);

    // 0 表示不限条数
    const unlimited = await js(`window.clipshelf.updateSettings({ maxItems: 0 })`);
    assert.equal(unlimited.ok, true);
    assert.equal(unlimited.settings.maxItems, 0);

    // 无效的 Accelerator 被拒绝，原有设置保持不变
    const bad = await js(`window.clipshelf.updateSettings({ shortcut: 'Ctrl+Alt+NotAKey' })`);
    assert.equal(bad.ok, false);
    assert.equal(store.getSettings().shortcut, 'Control+Alt+J');
    assert.equal(store.getSettings().maxItems, 0);
  });

  await check('删除全部本地数据会恢复默认设置', async () => {
    const result = await js(`window.clipshelf.clearAllData()`);
    assert.equal(result.ok, true);
    assert.equal(result.settings.maxItems, 200);
    assert.equal(result.settings.shortcut, 'Alt+Shift+V');
    assert.equal(store.getItems().length, 0);
  });

  const failed = results.filter((entry) => !entry.ok);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed\n`);
  return failed.length === 0;
}

module.exports = { run };
