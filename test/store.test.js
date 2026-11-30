'use strict';

/* ClipShelf 存储层测试：node test/store.test.js */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  Store,
  DEFAULT_SETTINGS,
  LIMITS,
  sanitizeSettings,
  dateKey
} = require('../src/main/store');

const results = { passed: 0, failed: 0 };

function test(name, fn) {
  try {
    fn();
    results.passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    results.failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
  }
}

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipshelf-test-'));
  const store = new Store(dir);
  store.init();
  return { dir, store };
}

function cleanup(...dirs) {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
}

const pngBuffer = (seed) => Buffer.from(`fake-png-${seed}`);

console.log('ClipShelf store tests\n');

/* ------------------------------------------------------------------ */

test('新增文本记录并保持最新在前', () => {
  const { dir, store } = makeStore();
  try {
    const first = store.addText('第一条');
    const second = store.addText('第二条');
    assert.ok(first && second);
    assert.equal(store.getItems().length, 2);
    assert.equal(store.getItems()[0].text, '第二条');
    assert.equal(store.getItems()[0].type, 'text');
    assert.match(store.getItems()[0].hash, /^[a-f0-9]{40}$/);
  } finally {
    cleanup(dir);
  }
});

test('空白文本不被记录', () => {
  const { dir, store } = makeStore();
  try {
    assert.equal(store.addText('   \n\t '), null);
    assert.equal(store.addText(''), null);
    assert.equal(store.addText(null), null);
    assert.equal(store.getItems().length, 0);
  } finally {
    cleanup(dir);
  }
});

test('重复内容去重并移动到最前', () => {
  const { dir, store } = makeStore();
  try {
    store.addText('A');
    store.addText('B');
    store.addText('C');
    const again = store.addText('A');
    assert.ok(again);
    assert.equal(store.getItems().length, 3);
    assert.equal(store.getItems()[0].text, 'A');
    assert.equal(store.getItems()[0].id, again.id);
  } finally {
    cleanup(dir);
  }
});

test('重复内容保留收藏状态', () => {
  const { dir, store } = makeStore();
  try {
    const item = store.addText('置顶内容');
    store.togglePin(item.id);
    store.addText('其他');
    store.addText('置顶内容');
    const top = store.getItems()[0];
    assert.equal(top.text, '置顶内容');
    assert.equal(top.pinned, true);
  } finally {
    cleanup(dir);
  }
});

test('超过 maxItems 时裁剪最旧的非收藏记录', () => {
  const { dir, store } = makeStore();
  try {
    store.updateSettings({ maxItems: 20 });
    const first = store.addText('第 1 条');
    store.togglePin(first.id);
    for (let i = 2; i <= 30; i += 1) store.addText(`第 ${i} 条`);

    const items = store.getItems();
    const unpinned = items.filter((item) => !item.pinned);
    assert.equal(unpinned.length, 20);
    assert.ok(items.some((item) => item.id === first.id && item.pinned));
  } finally {
    cleanup(dir);
  }
});

test('收藏记录不计入上限且不会被裁剪', () => {
  const { dir, store } = makeStore();
  try {
    store.updateSettings({ maxItems: 20 });
    const pinnedItems = [];
    for (let i = 0; i < 25; i += 1) {
      const item = store.addText(`收藏 ${i}`);
      store.togglePin(item.id);
      pinnedItems.push(item.id);
    }
    for (let i = 0; i < 30; i += 1) store.addText(`普通 ${i}`);

    const items = store.getItems();
    assert.equal(items.filter((item) => item.pinned).length, 25);
    assert.equal(items.filter((item) => !item.pinned).length, 20);
    for (const id of pinnedItems) assert.ok(items.some((item) => item.id === id));
  } finally {
    cleanup(dir);
  }
});

test('图片保存为 images 目录中的 PNG 文件', () => {
  const { dir, store } = makeStore();
  try {
    const png = pngBuffer('one');
    const item = store.addImage(png, { width: 120, height: 80 });
    assert.ok(item);
    assert.equal(item.type, 'image');
    assert.equal(item.width, 120);
    assert.equal(item.height, 80);
    assert.equal(item.imageFile, `${item.hash}.png`);

    const file = path.join(dir, 'images', item.imageFile);
    assert.ok(fs.existsSync(file));
    assert.deepEqual(fs.readFileSync(file), png);

    // 相同图片再次记录不会产生新文件
    const again = store.addImage(png);
    assert.equal(again.id, item.id);
    assert.equal(store.getItems().length, 1);
  } finally {
    cleanup(dir);
  }
});

test('删除图片记录会删除对应文件', () => {
  const { dir, store } = makeStore();
  try {
    const item = store.addImage(pngBuffer('two'));
    const file = path.join(dir, 'images', item.imageFile);
    assert.ok(fs.existsSync(file));
    assert.equal(store.deleteItem(item.id), true);
    assert.equal(fs.existsSync(file), false);
    assert.equal(store.getItems().length, 0);
  } finally {
    cleanup(dir);
  }
});

test('清空历史会删除文件并写入空历史', () => {
  const { dir, store } = makeStore();
  try {
    store.addText('文本');
    const image = store.addImage(pngBuffer('three'));
    assert.ok(image);
    store.flush();

    store.clearHistory();

    assert.equal(store.getItems().length, 0);
    assert.equal(fs.readdirSync(path.join(dir, 'images')).length, 0);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8'));
    assert.equal(saved.version, 2);
    assert.deepEqual(saved.days, []);
  } finally {
    cleanup(dir);
  }
});

test('历史按本地日期分组保存', () => {
  const { dir, store } = makeStore();
  try {
    const now = Date.now();
    const today = new Date(now);
    today.setHours(9, 30, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const older = new Date(today);
    older.setDate(older.getDate() - 5);

    // 直接构造带指定时间的条目，再写入并按日分组
    const items = [
      { id: 'a', type: 'text', hash: Store.hashText('今天 A'), text: '今天 A', pinned: false, createdAt: today.getTime() },
      { id: 'b', type: 'text', hash: Store.hashText('今天 B'), text: '今天 B', pinned: false, createdAt: today.getTime() + 1000 },
      { id: 'c', type: 'text', hash: Store.hashText('昨天'), text: '昨天', pinned: false, createdAt: yesterday.getTime() },
      { id: 'd', type: 'text', hash: Store.hashText('更早'), text: '更早', pinned: false, createdAt: older.getTime() }
    ];
    fs.writeFileSync(
      path.join(dir, 'history.json'),
      JSON.stringify({ version: 1, items })
    );

    const reopened = new Store(dir);
    reopened.init();
    reopened.flush();

    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8'));
    assert.equal(saved.version, 2);
    assert.equal(saved.days.length, 3);
    assert.equal(saved.days[0].items.length, 2); // 今天 2 条
    assert.equal(saved.days[0].items[0].text, '今天 B'); // 最新的在前
    assert.equal(saved.days[1].items.length, 1);
    assert.equal(saved.days[2].items.length, 1);

    // 日期桶按本地时区计算，且与第一条记录的时间吻合
    assert.equal(saved.days[0].date, dateKey(today.getTime()));
    assert.equal(reopened.getItems().length, 4);
  } finally {
    cleanup(dir);
  }
});

test('选择不限条数时不按数量裁剪', () => {
  const { dir, store } = makeStore();
  try {
    store.updateSettings({ maxItems: 0 });
    for (let i = 0; i < 60; i += 1) store.addText(`不限 ${i}`);
    assert.equal(store.getItems().length, 60);
    assert.equal(store.getSettings().maxItems, 0);
  } finally {
    cleanup(dir);
  }
});

test('不限条数时仍受文本总量安全阀保护', () => {
  const { dir, store } = makeStore();
  try {
    store.updateSettings({ maxItems: 0 });
    const chunk = 'y'.repeat(480 * 1024);
    for (let i = 0; i < 160; i += 1) store.addText(`${i}:${chunk}`);
    const total = store
      .getItems()
      .reduce((sum, item) => sum + Buffer.byteLength(item.text, 'utf8'), 0);
    assert.ok(total <= LIMITS.maxHistoryTextBytesUnlimited);
    assert.ok(store.getItems().length >= 1);
    assert.ok(store.getItems()[0].text.startsWith('159:'));
  } finally {
    cleanup(dir);
  }
});

test('旧版 items 格式的文件在启动时自动迁移', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipshelf-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
    const now = Date.now();
    fs.writeFileSync(
      path.join(dir, 'history.json'),
      JSON.stringify({
        version: 1,
        items: [
          { id: 'x', type: 'text', hash: Store.hashText('旧格式'), text: '旧格式', pinned: false, createdAt: now }
        ]
      })
    );
    const store = new Store(dir);
    store.init();
    store.flush();
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8'));
    assert.equal(saved.version, 2);
    assert.equal(saved.days.length, 1);
    assert.equal(saved.days[0].items[0].text, '旧格式');
    assert.equal(store.getItems().length, 1);
  } finally {
    cleanup(dir);
  }
});

test('重置全部数据会恢复默认设置', () => {
  const { dir, store } = makeStore();
  try {
    store.updateSettings({ shortcut: 'Control+Shift+K', maxItems: 500 });
    store.addText('会被删除');
    store.resetAll();

    assert.equal(store.getItems().length, 0);
    assert.deepEqual(store.getSettings(), { ...DEFAULT_SETTINGS });
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert.deepEqual(saved, { ...DEFAULT_SETTINGS });
  } finally {
    cleanup(dir);
  }
});

test('数据可持久化并在重启后恢复', () => {
  const { dir, store } = makeStore();
  try {
    const text = store.addText('持久化文本');
    const image = store.addImage(pngBuffer('four'));
    store.togglePin(text.id);
    store.updateSettings({ maxItems: 500 });
    store.flush();

    const reopened = new Store(dir);
    reopened.init();

    assert.equal(reopened.getItems().length, 2);
    assert.equal(reopened.getItems()[0].id, image.id);
    const restored = reopened.getItems().find((item) => item.id === text.id);
    assert.ok(restored);
    assert.equal(restored.pinned, true);
    assert.equal(reopened.getSettings().maxItems, 500);
    assert.equal(reopened.getSettings().shortcut, DEFAULT_SETTINGS.shortcut);
  } finally {
    cleanup(dir);
  }
});

test('启动时丢弃图片文件缺失的记录并清理孤立图片', () => {
  const { dir, store } = makeStore();
  try {
    const image = store.addImage(pngBuffer('five'));
    const text = store.addText('保留');
    store.flush();

    fs.unlinkSync(path.join(dir, 'images', image.imageFile));
    fs.writeFileSync(path.join(dir, 'images', 'stray.png'), 'stray');
    const strayFile = path.join(dir, 'images', 'stray.png');
    assert.ok(fs.existsSync(strayFile));

    const reopened = new Store(dir);
    reopened.init();

    assert.equal(reopened.getItems().length, 1);
    assert.equal(reopened.getItems()[0].id, text.id);
    assert.equal(fs.existsSync(strayFile), false);
  } finally {
    cleanup(dir);
  }
});

test('限制超大文本与超大图片', () => {
  const { dir, store } = makeStore();
  try {
    const bigText = 'x'.repeat(LIMITS.maxTextChars + 1);
    assert.equal(store.addText(bigText), null);

    const bigImage = Buffer.alloc(LIMITS.maxImageBytes + 1);
    assert.equal(store.addImage(bigImage), null);

    assert.equal(store.getItems().length, 0);
  } finally {
    cleanup(dir);
  }
});

test('设置清洗：非法值回落到默认值并限制范围', () => {
  assert.deepEqual(sanitizeSettings({}), { ...DEFAULT_SETTINGS });
  assert.equal(sanitizeSettings({ maxItems: -5 }).maxItems, DEFAULT_SETTINGS.maxItems);
  assert.equal(sanitizeSettings({ maxItems: 5 }).maxItems, LIMITS.maxItemsFloor);
  assert.equal(sanitizeSettings({ maxItems: 99999 }).maxItems, LIMITS.maxItemsCeiling);
  assert.equal(sanitizeSettings({ maxItems: 'abc' }).maxItems, DEFAULT_SETTINGS.maxItems);
  assert.equal(sanitizeSettings({ maxItems: 0 }).maxItems, 0); // 0 = 不限
  assert.equal(sanitizeSettings({ shortcut: '   ' }).shortcut, DEFAULT_SETTINGS.shortcut);
  assert.equal(sanitizeSettings({ shortcut: 'x'.repeat(80) }).shortcut, DEFAULT_SETTINGS.shortcut);
  assert.equal(sanitizeSettings({ shortcut: 'Ctrl+Alt+J' }).shortcut, 'Ctrl+Alt+J');
  assert.equal(sanitizeSettings({ maxItems: 150 }).maxItems, 150);
});

test('文本总量超过上限时丢弃最旧的文本记录', () => {
  const { dir, store } = makeStore();
  try {
    store.updateSettings({ maxItems: 2000 });
    const chunk = 'x'.repeat(256 * 1024);
    for (let i = 0; i < 40; i += 1) store.addText(`${i}:${chunk}`);
    const total = store
      .getItems()
      .filter((item) => item.type === 'text')
      .reduce((sum, item) => sum + Buffer.byteLength(item.text, 'utf8'), 0);
    assert.ok(total <= LIMITS.maxHistoryTextBytes);
    assert.ok(store.getItems().length >= 1);
    assert.ok(store.getItems()[0].text.startsWith('39:'));
  } finally {
    cleanup(dir);
  }
});

test('窗口固定设置：默认关闭、取布尔值、重置后恢复默认', () => {
  assert.equal(DEFAULT_SETTINGS.alwaysOnTop, false);
  assert.equal(sanitizeSettings({}).alwaysOnTop, false);
  assert.equal(sanitizeSettings({ alwaysOnTop: true }).alwaysOnTop, true);
  assert.equal(sanitizeSettings({ alwaysOnTop: 'yes' }).alwaysOnTop, true);
  assert.equal(sanitizeSettings({ alwaysOnTop: 0 }).alwaysOnTop, false);

  const { dir, store } = makeStore();
  try {
    store.updateSettings({ alwaysOnTop: true });
    assert.equal(store.getSettings().alwaysOnTop, true);

    const reopened = new Store(dir);
    reopened.init();
    assert.equal(reopened.getSettings().alwaysOnTop, true);

    reopened.resetAll();
    assert.equal(reopened.getSettings().alwaysOnTop, false);
  } finally {
    cleanup(dir);
  }
});

test('哈希稳定且文本/图片哈希互不冲突', () => {
  assert.equal(Store.hashText('abc'), Store.hashText('abc'));
  assert.notEqual(Store.hashText('abc'), Store.hashText('abd'));
  assert.doesNotMatch(Store.hashText('abc'), /^image/);
  const imageHash = Store.hashImage(Buffer.from('abc'));
  assert.match(imageHash, /^[a-f0-9]{40}$/);
  assert.notEqual(imageHash, Store.hashText('abc'));
});

test('损坏的历史文件不会导致启动失败', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipshelf-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'history.json'), '{ broken json');
    const store = new Store(dir);
    store.init();
    assert.equal(store.getItems().length, 0);
    store.addText('仍然可用');
    assert.equal(store.getItems().length, 1);
  } finally {
    cleanup(dir);
  }
});

test('历史文件中的重复记录在启动时去重', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipshelf-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
    const now = Date.now();
    const hash = Store.hashText('重复');
    const makeItem = (id, offset) => ({
      id,
      type: 'text',
      hash,
      text: '重复',
      pinned: false,
      createdAt: now - offset
    });
    fs.writeFileSync(
      path.join(dir, 'history.json'),
      JSON.stringify({ version: 1, items: [makeItem('a', 0), makeItem('b', 1000)] })
    );
    const store = new Store(dir);
    store.init();
    assert.equal(store.getItems().length, 1);
  } finally {
    cleanup(dir);
  }
});

test('唯一 id 与哈希格式', () => {
  const { dir, store } = makeStore();
  try {
    const a = store.addText('一');
    const b = store.addText('二');
    assert.notEqual(a.id, b.id);
    assert.equal(a.id.length, crypto.randomUUID().length);
  } finally {
    cleanup(dir);
  }
});

console.log(`\n${results.passed} passed, ${results.failed} failed`);
process.exit(results.failed === 0 ? 0 : 1);
