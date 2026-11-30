'use strict';

/**
 * ClipShelf 本地数据存储。
 *
 * 所有数据都保存在 baseDir 下：
 *   history.json   —— 历史记录（明文 JSON）
 *   settings.json  —— 设置（明文 JSON）
 *   images/        —— 图片条目（PNG 文件以内容哈希命名）
 *
 * 本模块不依赖 Electron，便于单独测试。
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_SETTINGS = Object.freeze({
  shortcut: 'Alt+Shift+V',
  maxItems: 200,
  // 窗口是否固定在所有窗口最上层
  alwaysOnTop: false
});

const LIMITS = Object.freeze({
  maxTextChars: 512 * 1024,
  maxImageBytes: 10 * 1024 * 1024,
  // 历史文本总量上限，避免 history.json 无限膨胀
  maxHistoryTextBytes: 8 * 1024 * 1024,
  // 选择「不限条数」时的文本总量上限（仍保留一个安全阀）
  maxHistoryTextBytesUnlimited: 64 * 1024 * 1024,
  maxItemsFloor: 20,
  maxItemsCeiling: 2000
});

// v2：按日期分组的 { days: [{ date, items }] }；读取时兼容 v1 的 { items: [...] }
const HISTORY_VERSION = 2;

/* ------------------------------------------------------------------ */
/* 日期分组                                                            */
/* ------------------------------------------------------------------ */

/** 本地时区的 YYYY-MM-DD */
function dateKey(timestamp) {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 把按时间倒序排列的条目分组成按日期倒序的桶 */
function groupByDate(items) {
  const days = [];
  const index = new Map();
  for (const item of items) {
    const key = dateKey(item.createdAt);
    let bucket = index.get(key);
    if (!bucket) {
      bucket = { date: key, items: [] };
      index.set(key, bucket);
      days.push(bucket);
    }
    bucket.items.push(item);
  }
  return days;
}

/** 从任意历史格式中取出条目数组 */
function itemsFromHistory(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw.items)) return raw.items;
  if (Array.isArray(raw.days)) {
    const items = [];
    for (const bucket of raw.days) {
      if (bucket && Array.isArray(bucket.items)) items.push(...bucket.items);
    }
    return items;
  }
  return [];
}

function isLegacyHistory(raw) {
  return Boolean(raw) && !Array.isArray(raw) && Array.isArray(raw.items);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJSON(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeFileAtomic(file, data) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function safeUnlink(file) {
  try {
    fs.unlinkSync(file);
  } catch {
    /* 文件不存在等情况忽略 */
  }
}

function sanitizeSettings(input) {
  const source = input && typeof input === 'object' ? input : {};

  const rawShortcut = typeof source.shortcut === 'string' ? source.shortcut.trim() : '';
  const shortcut =
    rawShortcut && rawShortcut.length <= 64 ? rawShortcut : DEFAULT_SETTINGS.shortcut;

  let maxItems = Number(source.maxItems);
  if (!Number.isFinite(maxItems)) maxItems = DEFAULT_SETTINGS.maxItems;
  maxItems = Math.round(maxItems);
  if (maxItems < 0) {
    maxItems = DEFAULT_SETTINGS.maxItems;
  } else if (maxItems > 0) {
    // 0 表示不限条数，只有正整数才收敛到允许区间
    maxItems = Math.min(LIMITS.maxItemsCeiling, Math.max(LIMITS.maxItemsFloor, maxItems));
  }

  const alwaysOnTop = Boolean(source.alwaysOnTop);

  return { shortcut, maxItems, alwaysOnTop };
}

function isTimestamp(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

class Store {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.imagesDir = path.join(baseDir, 'images');
    this.historyFile = path.join(baseDir, 'history.json');
    this.settingsFile = path.join(baseDir, 'settings.json');

    this.items = [];
    this.settings = { ...DEFAULT_SETTINGS };
    this.saveTimer = null;
    this.dirty = false;
  }

  /* ---------------- 初始化 ---------------- */

  init() {
    ensureDir(this.baseDir);
    ensureDir(this.imagesDir);

    this.settings = sanitizeSettings(readJSON(this.settingsFile));
    if (!fs.existsSync(this.settingsFile)) this.saveSettings();

    const raw = readJSON(this.historyFile);
    const list = itemsFromHistory(raw);
    const legacy = isLegacyHistory(raw);

    const seen = new Set();
    const items = [];
    for (const candidate of list) {
      const item = this.normalizeItem(candidate);
      if (!item || seen.has(item.hash)) continue;
      seen.add(item.hash);
      items.push(item);
    }
    items.sort((a, b) => b.createdAt - a.createdAt);
    this.items = items;

    const before = this.items.length;
    this.prune();
    this.removeOrphanImages();
    if (legacy || this.items.length !== list.length || this.items.length !== before) {
      this.scheduleSave();
    }
  }

  normalizeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.type !== 'text' && raw.type !== 'image') return null;

    const hash = typeof raw.hash === 'string' && /^[a-f0-9]{40}$/.test(raw.hash) ? raw.hash : null;
    if (!hash) return null;

    const createdAt = isTimestamp(raw.createdAt) ? raw.createdAt : Date.parse(raw.createdAt);
    const id = typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID();
    const pinned = Boolean(raw.pinned);
    const time = Number.isFinite(createdAt) ? createdAt : Date.now();

    if (raw.type === 'text') {
      if (typeof raw.text !== 'string' || !raw.text.trim()) return null;
      return { id, type: 'text', hash, text: raw.text, pinned, createdAt: time };
    }

    const imageFile =
      typeof raw.imageFile === 'string' && /^[a-f0-9]{40}\.png$/.test(raw.imageFile)
        ? raw.imageFile
        : `${hash}.png`;
    if (!fs.existsSync(path.join(this.imagesDir, imageFile))) return null;

    return {
      id,
      type: 'image',
      hash,
      imageFile,
      width: Number.isFinite(raw.width) ? raw.width : 0,
      height: Number.isFinite(raw.height) ? raw.height : 0,
      pinned,
      createdAt: time
    };
  }

  /* ---------------- 读取 ---------------- */

  getItems() {
    return this.items;
  }

  getSettings() {
    return { ...this.settings };
  }

  getStats() {
    let imageBytes = 0;
    try {
      for (const name of fs.readdirSync(this.imagesDir)) {
        if (!name.endsWith('.png')) continue;
        try {
          imageBytes += fs.statSync(path.join(this.imagesDir, name)).size;
        } catch {
          /* 忽略单个文件错误 */
        }
      }
    } catch {
      /* 目录不存在等情况忽略 */
    }
    return {
      count: this.items.length,
      pinned: this.items.filter((item) => item.pinned).length,
      imageBytes
    };
  }

  /* ---------------- 写入 ---------------- */

  addText(text) {
    if (typeof text !== 'string') return null;
    if (!text.trim()) return null;
    if (text.length > LIMITS.maxTextChars) return null;

    return this.upsert({ type: 'text', hash: Store.hashText(text), text });
  }

  /**
   * @param {Buffer} png
   * @param {{ hash?: string, width?: number, height?: number }} [meta]
   */
  addImage(png, meta = {}) {
    if (!Buffer.isBuffer(png) || png.length === 0) return null;
    if (png.length > LIMITS.maxImageBytes) return null;

    const hash = typeof meta.hash === 'string' && /^[a-f0-9]{40}$/.test(meta.hash)
      ? meta.hash
      : Store.hashImage(png);
    const imageFile = `${hash}.png`;

    try {
      const target = path.join(this.imagesDir, imageFile);
      if (!fs.existsSync(target)) fs.writeFileSync(target, png);
    } catch (err) {
      console.error('[store] 保存图片失败:', err.message);
      return null;
    }

    return this.upsert({
      type: 'image',
      hash,
      imageFile,
      width: Number.isFinite(meta.width) ? meta.width : 0,
      height: Number.isFinite(meta.height) ? meta.height : 0
    });
  }

  upsert(data) {
    const now = Date.now();
    const existingIndex = this.items.findIndex((item) => item.hash === data.hash);

    let item;
    if (existingIndex !== -1) {
      // 内容已存在：移动到最新位置并更新时间，保留收藏状态
      const [existing] = this.items.splice(existingIndex, 1);
      existing.createdAt = now;
      item = existing;
    } else {
      item = {
        id: crypto.randomUUID(),
        pinned: false,
        createdAt: now,
        ...data
      };
    }

    this.items.unshift(item);
    this.prune();
    this.scheduleSave();
    return item;
  }

  deleteItem(id) {
    const index = this.items.findIndex((item) => item.id === id);
    if (index === -1) return false;
    const [item] = this.items.splice(index, 1);
    this.removeImage(item);
    this.scheduleSave();
    return true;
  }

  togglePin(id) {
    const item = this.items.find((candidate) => candidate.id === id);
    if (!item) return null;
    item.pinned = !item.pinned;
    this.scheduleSave();
    return item;
  }

  clearHistory() {
    for (const item of this.items) this.removeImage(item);
    this.items = [];
    this.clearImagesDir();
    this.dirty = true;
    this.flush();
    return true;
  }

  /** 清除全部本地数据：历史记录 + 图片 + 设置（恢复为默认值） */
  resetAll() {
    this.clearHistory();
    this.settings = { ...DEFAULT_SETTINGS };
    safeUnlink(this.settingsFile);
    this.saveSettings();
    return this.getSettings();
  }

  updateSettings(patch) {
    const merged = sanitizeSettings({ ...this.settings, ...(patch || {}) });
    this.settings = merged;
    this.saveSettings();
    this.prune();
    this.scheduleSave();
    return this.getSettings();
  }

  /* ---------------- 内部 ---------------- */

  prune() {
    const unlimited = this.settings.maxItems === 0;
    const limit = unlimited ? Infinity : this.settings.maxItems;
    const textCap = unlimited
      ? LIMITS.maxHistoryTextBytesUnlimited
      : LIMITS.maxHistoryTextBytes;

    let unpinned = 0;
    let textBytes = 0;
    const kept = [];
    for (const item of this.items) {
      const size = item.type === 'text' ? Buffer.byteLength(item.text, 'utf8') : 0;
      if (item.pinned) {
        kept.push(item);
        textBytes += size;
        continue;
      }
      unpinned += 1;
      if (unpinned <= limit && textBytes + size <= textCap) {
        kept.push(item);
        textBytes += size;
      } else {
        this.removeImage(item);
      }
    }
    this.items = kept;
  }

  removeImage(item) {
    if (!item || item.type !== 'image' || !item.imageFile) return;
    safeUnlink(path.join(this.imagesDir, item.imageFile));
  }

  clearImagesDir() {
    try {
      for (const name of fs.readdirSync(this.imagesDir)) {
        safeUnlink(path.join(this.imagesDir, name));
      }
    } catch {
      /* 忽略 */
    }
  }

  removeOrphanImages() {
    try {
      const used = new Set(
        this.items.filter((item) => item.type === 'image').map((item) => item.imageFile)
      );
      for (const name of fs.readdirSync(this.imagesDir)) {
        if (!used.has(name)) safeUnlink(path.join(this.imagesDir, name));
      }
    } catch {
      /* 忽略 */
    }
  }

  saveSettings() {
    try {
      writeFileAtomic(this.settingsFile, JSON.stringify(this.settings, null, 2));
    } catch (err) {
      console.error('[store] 保存设置失败:', err.message);
    }
  }

  scheduleSave() {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 250);
    if (typeof this.saveTimer.unref === 'function') this.saveTimer.unref();
  }

  flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.dirty) return;
    this.dirty = false;
    try {
      writeFileAtomic(
        this.historyFile,
        JSON.stringify({
          version: HISTORY_VERSION,
          days: groupByDate(this.items)
        })
      );
    } catch (err) {
      this.dirty = true;
      console.error('[store] 保存历史记录失败:', err.message);
    }
  }

  static hashText(text) {
    return crypto.createHash('sha1').update(`text:${text}`, 'utf8').digest('hex');
  }

  static hashImage(buffer) {
    return crypto
      .createHash('sha1')
      .update('image:')
      .update(buffer)
      .digest('hex');
  }
}

module.exports = {
  Store,
  DEFAULT_SETTINGS,
  LIMITS,
  HISTORY_VERSION,
  sanitizeSettings,
  dateKey,
  groupByDate,
  itemsFromHistory
};
