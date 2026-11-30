'use strict';

/**
 * 界面自检（不读写系统剪贴板，可在此环境剪贴板被占用时运行）。
 * 用法：CLIPSHELF_E2E=1 CLIPSHELF_E2E_FILE=e2e-ui npx electron .
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 缩放屏上会有 1~2 DIP 的物理像素取整误差 */
function assertSizeClose(actual, expected, message) {
  assert.ok(
    Math.abs(actual[0] - expected[0]) <= 2 && Math.abs(actual[1] - expected[1]) <= 2,
    `${message}：期望 ${expected.join('x')}（±2），实际 ${actual.join('x')}`
  );
}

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

const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
}

function textHash(text) {
  return crypto.createHash('sha1').update(`text:${text}`, 'utf8').digest('hex');
}

function localKey(timestamp) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

async function run(ctx) {
  const { store, win, showWindow, hideWindow } = ctx;
  const root = path.resolve(__dirname, '..');
  const stamp = Date.now().toString(36);
  const js = (code) => win.webContents.executeJavaScript(code, true);

  const now = Date.now();
  const todayStart = new Date(now);
  todayStart.setHours(0, 5, 0, 0);
  const yesterday = todayStart.getTime() - 24 * 60 * 60 * 1000;
  const older = todayStart.getTime() - 5 * 24 * 60 * 60 * 1000;

  // 直接写入三条不同日期的记录，绕开系统剪贴板
  store.items = [
    { id: 'ui-a', type: 'text', hash: textHash(`今天记录 ${stamp}`), text: `今天记录 ${stamp}`, pinned: false, createdAt: todayStart.getTime() },
    { id: 'ui-b', type: 'text', hash: textHash(`昨天记录 ${stamp}`), text: `昨天记录 ${stamp}`, pinned: false, createdAt: yesterday },
    { id: 'ui-c', type: 'text', hash: textHash(`更早记录 ${stamp}`), text: `更早记录 ${stamp}`, pinned: false, createdAt: older }
  ].sort((a, b) => b.createdAt - a.createdAt);
  store.dirty = true;
  store.flush();

  console.log('\nClipShelf UI E2E\n');

  await check('列表按日期分组，日期头顺序与条数正确', async () => {
    showWindow();
    await waitFor(async () => (await js(`document.querySelectorAll('.item').length`)) === 3);
    const labels = await js(
      `[...document.querySelectorAll('.date-header .date-label')].map((n) => n.textContent)`
    );
    assert.deepEqual(labels, ['今天', '昨天', `${new Date(older).getMonth() + 1} 月 ${new Date(older).getDate()} 日`]);

    const counts = await js(
      `[...document.querySelectorAll('.date-header .date-count')].map((n) => n.textContent)`
    );
    assert.deepEqual(counts, ['1 条', '1 条', '1 条']);
  });

  await check('同一天的记录归入同一个日期头', async () => {
    const second = {
      id: 'ui-d',
      type: 'text',
      hash: textHash(`今天第二条 ${stamp}`),
      text: `今天第二条 ${stamp}`,
      pinned: false,
      createdAt: todayStart.getTime() + 60 * 1000
    };
    store.items.unshift(second);
    store.dirty = true;
    store.flush();
    win.webContents.send('items:changed');
    await waitFor(async () => (await js(`document.querySelectorAll('.item').length`)) === 4);
    const counts = await js(
      `[...document.querySelectorAll('.date-header .date-count')].map((n) => n.textContent)`
    );
    assert.deepEqual(counts, ['2 条', '1 条', '1 条']);
    // 最新的在同一天内排在最前
    const firstText = await js(`document.querySelector('.item .preview').textContent`);
    assert.equal(firstText, `今天第二条 ${stamp}`);
  });

  await check('history.json 按日期分组保存', async () => {
    const saved = JSON.parse(fs.readFileSync(path.join(store.baseDir, 'history.json'), 'utf8'));
    assert.equal(saved.version, 2);
    const keys = [localKey(todayStart.getTime()), localKey(yesterday), localKey(older)];
    assert.deepEqual(saved.days.map((day) => day.date), keys);
    assert.equal(saved.days[0].items.length, 2);
    assert.equal(saved.days[1].items.length, 1);
    assert.ok(!('items' in saved), 'v2 格式不应再有顶层 items 数组');
  });

  await check('设置页提供「不限条数」选项', async () => {
    await js(`document.getElementById('btn-settings').click()`);
    await waitFor(async () => await js(`document.getElementById('settings-panel').classList.contains('is-open')`));
    const options = await js(
      `[...document.getElementById('max-items').options].map((o) => o.textContent)`
    );
    assert.ok(options.includes('不限条数'), `实际选项: ${JSON.stringify(options)}`);
    assert.ok(options.some((label) => label.startsWith('2000')), `实际选项: ${JSON.stringify(options)}`);
  });

  await check('选择不限条数后保存并更新提示文案', async () => {
    await js(`(() => {
      const select = document.getElementById('max-items');
      select.value = '0';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor(() => store.getSettings().maxItems === 0);
    const hint = await js(`document.getElementById('max-items-hint').textContent`);
    assert.match(hint, /不限/);
    assert.equal(await js(`document.getElementById('max-items').value`), '0');
  });

  await check('不限条数时不再按数量裁剪', async () => {
    const before = store.getItems().length;
    for (let i = 0; i < 40; i += 1) store.addText(`批量 ${stamp} ${i}`);
    assert.equal(store.getItems().length, before + 40);
    store.clearHistory();
    win.webContents.send('items:changed');
    await sleep(400);
  });

  await check('条目过多时限制渲染数量并提示搜索', async () => {
    const before = store.getItems().length;
    for (let i = 0; i < 320; i += 1) store.addText(`压测 ${stamp} ${i}`);
    win.webContents.send('items:changed');
    await waitFor(async () => (await js(`document.querySelectorAll('.item').length`)) === 300);
    const more = await js(`(document.querySelector('.list-more') || {}).textContent || ''`);
    assert.match(more, /还有 \d+ 条更早的记录/);
    assert.ok(store.getItems().length > before + 300);

    // 搜索能命中被渲染上限挡住的旧记录
    await js(`(() => {
      const input = document.getElementById('search');
      input.value = '压测 ${stamp} 0';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(async () => (await js(`document.querySelectorAll('.item').length`)) > 0);
    const found = await js(`[...document.querySelectorAll('.preview')].map((n) => n.textContent)`);
    assert.ok(found.some((text) => text.includes(`压测 ${stamp} 0`)));
    await js(`(() => {
      const input = document.getElementById('search');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    store.clearHistory();
    win.webContents.send('items:changed');
    await sleep(300);
  });

  await check('窗口逻辑尺寸固定为 460×680，多次显隐不漂移', async () => {
    // 跨屏 DPI 的验证见 test/geometry-check.js（需要真实多显示器）
    showWindow();
    await sleep(450);
    assertSizeClose(win.getSize(), [460, 680], '初始尺寸');

    for (let round = 1; round <= 3; round += 1) {
      hideWindow();
      await sleep(200);
      showWindow();
      await sleep(400);
      assertSizeClose(win.getSize(), [460, 680], `第 ${round} 轮显示后`);
    }
  });

  await check('收敛期内被 DPI 改小的窗口会拉回目标尺寸', async () => {
    // 跨屏换 DPI 时 Windows 会异步把窗口改成缩小后的 DIP 尺寸，
    // 这个变化不能被误判成「用户手动调整」而改写目标尺寸
    showWindow();
    await sleep(120);
    win.setSize(307, 453); // 相当于 460x680 在 150% 屏上被换算后的结果
    await sleep(700);
    assertSizeClose(win.getSize(), [460, 680], '收敛后');
  });

  await check('手动调整的尺寸在显隐后保持', async () => {
    showWindow();
    await sleep(300);
    win.setSize(520, 720);
    await sleep(400);
    const set = win.getSize();

    hideWindow();
    await sleep(200);
    showWindow();
    await sleep(450);
    const after = win.getSize();

    // 缩放屏上 setSize 会有 1~2 DIP 的物理像素取整误差
    assert.ok(
      Math.abs(after[0] - set[0]) <= 2 && Math.abs(after[1] - set[1]) <= 2,
      `调整到 ${set}，显隐后变成 ${after}`
    );

    // 恢复默认尺寸，避免影响后续用例
    win.setSize(460, 680);
    await sleep(400);
  });

  await check('图钉按钮切换窗口固定在最上层', async () => {
    showWindow();
    await sleep(300);
    // 初始应为未固定
    assert.equal(await js(`document.getElementById('btn-pin').classList.contains('is-pinned')`), false);
    assert.equal(win.isAlwaysOnTop(), false);

    await js(`document.getElementById('btn-pin').click()`);
    await waitFor(async () => (await js(`document.getElementById('btn-pin').classList.contains('is-pinned')`)) === true);
    assert.equal(win.isAlwaysOnTop(), true);
    assert.equal(store.getSettings().alwaysOnTop, true);
    assert.equal(await js(`document.getElementById('btn-pin').getAttribute('aria-pressed')`), 'true');

    // 状态持久化到 settings.json
    const saved = JSON.parse(fs.readFileSync(path.join(store.baseDir, 'settings.json'), 'utf8'));
    assert.equal(saved.alwaysOnTop, true);

    // 再次点击取消
    await js(`document.getElementById('btn-pin').click()`);
    await waitFor(async () => (await js(`document.getElementById('btn-pin').classList.contains('is-pinned')`)) === false);
    assert.equal(win.isAlwaysOnTop(), false);
    assert.equal(store.getSettings().alwaysOnTop, false);
  });

  await check('固定状态下复制条目不隐藏窗口', async () => {
    const item = store.addText(`固定复制测试 ${stamp}`);
    win.webContents.send('items:changed');
    await waitFor(async () => (await js(`document.querySelectorAll('.item').length`)) > 0);

    await js(`window.clipshelf.toggleAlwaysOnTop()`);
    await waitFor(() => win.isAlwaysOnTop());

    await js(`window.clipshelf.copyItem(${JSON.stringify(item.id)})`);
    await sleep(400);
    assert.equal(win.isVisible(), true, '固定时复制后窗口应保持可见');

    await js(`window.clipshelf.toggleAlwaysOnTop()`);
    await waitFor(() => !win.isAlwaysOnTop());
    store.deleteItem(item.id);
    win.webContents.send('items:changed');
    await sleep(200);
  });

  await check('两个清理操作的说明文字有明确区别', async () => {
    const texts = await js(`(() => {
      const items = [...document.querySelectorAll('.danger-item')];
      return items.map((node) => ({
        title: node.querySelector('.field-label').textContent,
        desc: node.querySelector('.hint').textContent,
        action: node.querySelector('button').textContent
      }));
    })()`);
    assert.equal(texts.length, 2);
    assert.match(texts[0].title, /清空历史记录/);
    assert.match(texts[0].desc, /保留/);
    assert.match(texts[1].title, /删除全部本地数据/);
    assert.match(texts[1].desc, /设置/);
    assert.notEqual(texts[0].desc, texts[1].desc);
  });

  await check('清空历史保留设置', async () => {
    store.settings.maxItems = 0;
    store.addText(`清空前 ${stamp}`);
    await js(`window.clipshelf.clearHistory()`);
    await sleep(400);
    assert.equal(store.getItems().length, 0);
    assert.equal(store.getSettings().maxItems, 0);
  });

  await check('删除全部本地数据会恢复默认设置', async () => {
    const result = await js(`window.clipshelf.clearAllData()`);
    assert.equal(result.ok, true);
    assert.equal(result.settings.maxItems, 200);
    assert.equal(result.settings.shortcut, 'Alt+Shift+V');
    assert.equal(store.getItems().length, 0);
  });

  await check('设置项持久化到 settings.json', async () => {
    await js(`window.clipshelf.updateSettings({ maxItems: 0 })`);
    const saved = JSON.parse(fs.readFileSync(path.join(store.baseDir, 'settings.json'), 'utf8'));
    assert.equal(saved.maxItems, 0);
    await js(`window.clipshelf.updateSettings({ maxItems: 200 })`);
  });

  const failed = results.filter((entry) => !entry.ok);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed\n`);
  return failed.length === 0;
}

module.exports = { run };
