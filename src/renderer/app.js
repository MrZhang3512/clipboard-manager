'use strict';

/* global window, document */

const api = window.clipshelf;

if (!api) {
  document.body.innerHTML =
    '<p style="padding:24px;font:13px system-ui">初始化失败：预加载脚本未就绪。</p>';
  throw new Error('preload API unavailable');
}

const isMac = api.platform === 'darwin';
document.body.classList.add(`platform-${api.platform}`);

/* ------------------------------------------------------------------ */
/* 图标                                                                */
/* ------------------------------------------------------------------ */

const ICONS = {
  pin:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 17v5"/>' +
    '<path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>' +
    '</svg>',
  trash:
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M3 6h18"/>' +
    '<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>' +
    '<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>' +
    '<path d="M10 11v6"/><path d="M14 11v6"/>' +
    '</svg>'
};

/* ------------------------------------------------------------------ */
/* 状态与元素                                                          */
/* ------------------------------------------------------------------ */

const state = {
  items: [],
  settings: null,
  info: null,
  filter: 'all',
  query: '',
  selectedId: null,
  view: 'list',
  recording: false,
  modal: null
};

const els = {
  list: document.getElementById('list'),
  empty: document.getElementById('empty'),
  emptyTitle: document.getElementById('empty-title'),
  emptyDesc: document.getElementById('empty-desc'),
  count: document.getElementById('count-label'),
  statusHints: document.getElementById('status-hints'),
  search: document.getElementById('search'),
  searchClear: document.getElementById('search-clear'),
  searchKbd: document.getElementById('search-kbd'),
  tabs: document.getElementById('tabs'),
  settingsBtn: document.getElementById('btn-settings'),
  pinBtn: document.getElementById('btn-pin'),

  settingsPanel: document.getElementById('settings-panel'),
  backBtn: document.getElementById('btn-back'),
  shortcutBtn: document.getElementById('shortcut-btn'),
  shortcutDisplay: document.getElementById('shortcut-display'),
  shortcutHint: document.getElementById('shortcut-hint'),
  shortcutWarn: document.getElementById('shortcut-warn'),
  maxItems: document.getElementById('max-items'),
  maxItemsHint: document.getElementById('max-items-hint'),
  dataDir: document.getElementById('data-dir'),
  openDirBtn: document.getElementById('btn-open-dir'),
  storageSummary: document.getElementById('storage-summary'),
  clearHistoryBtn: document.getElementById('btn-clear-history'),
  wipeAllBtn: document.getElementById('btn-wipe-all'),
  appVersion: document.getElementById('app-version'),

  modal: document.getElementById('modal'),
  modalTitle: document.getElementById('modal-title'),
  modalDesc: document.getElementById('modal-desc'),
  modalCancel: document.getElementById('modal-cancel'),
  modalConfirm: document.getElementById('modal-confirm'),

  toast: document.getElementById('toast')
};

let toastTimer = null;

// 单次最多渲染的条目数：数据仍完整保留，搜索/筛选会重新从全部条目里取
const RENDER_LIMIT = 300;

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

init();

async function init() {
  els.searchKbd.textContent = isMac ? '⌘F' : '/';
  els.statusHints.textContent = isMac
    ? '↑↓ 选择 · ⏎ 复制 · Esc 隐藏'
    : '↑↓ 选择 · Enter 复制 · Esc 隐藏';

  bindEvents();

  try {
    const payload = await api.getSettings();
    state.settings = payload.settings;
    state.info = payload.info;
    renderSettings();
    renderPinState();
    await refreshItems({ selectFirst: true });
  } catch (err) {
    console.error(err);
    els.list.hidden = true;
    els.empty.hidden = false;
    els.emptyTitle.textContent = '加载失败';
    els.emptyDesc.textContent = '请重新启动 ClipShelf。';
  }

  api.onShown(handleShown);
  api.onItemsChanged(() => refreshItems({ keepSelection: true }));
  api.onSettingsChanged((settings) => {
    state.settings = settings;
    renderSettings();
    renderPinState();
  });
  api.onOpenSettings(() => {
    if (state.view !== 'settings') openSettings();
  });

  // 每分钟刷新一次「几分钟前」这类相对时间，不重建列表避免图片闪烁
  window.setInterval(() => {
    if (document.hidden || state.view !== 'list') return;
    updateTimestamps();
  }, 60_000);

  if (state.view === 'list') {
    els.search.focus();
    ensureSelection();
    applySelection({ scroll: false });
  }
}

/* ------------------------------------------------------------------ */
/* 事件绑定                                                            */
/* ------------------------------------------------------------------ */

function bindEvents() {
  els.search.addEventListener('input', () => {
    state.query = els.search.value;
    els.searchClear.hidden = !state.query;
    ensureSelection();
    renderList({ keepSelection: true });
  });

  els.search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (els.search.value) {
        clearSearch();
      } else {
        api.hideWindow();
      }
    }
  });

  els.searchClear.addEventListener('click', () => {
    clearSearch();
    els.search.focus();
  });

  els.tabs.addEventListener('click', (event) => {
    const tab = event.target.closest('.tab');
    if (!tab) return;
    setFilter(tab.dataset.filter);
  });

  els.settingsBtn.addEventListener('click', () => {
    if (state.view === 'settings') closeSettings();
    else openSettings();
  });
  els.backBtn.addEventListener('click', () => closeSettings());

  els.pinBtn.addEventListener('click', () => toggleAlwaysOnTop());

  els.shortcutBtn.addEventListener('click', () => {
    if (state.recording) stopRecording();
    else startRecording();
  });

  els.maxItems.addEventListener('change', onMaxItemsChange);
  els.openDirBtn.addEventListener('click', async () => {
    const result = await api.openDataFolder();
    if (!result || !result.ok) toast((result && result.error) || '无法打开文件夹');
  });

  els.clearHistoryBtn.addEventListener('click', () => {
    openModal({
      title: '清空历史记录？',
      description: '将删除全部文本与图片记录。快捷键、保留条数等设置会保留。此操作无法撤销。',
      confirmLabel: '清空',
      onConfirm: async () => {
        const result = await api.clearHistory();
        state.items = [];
        state.selectedId = null;
        if (result && result.info) state.info = result.info;
        renderList();
        renderSettings();
        toast('历史记录已清空');
      }
    });
  });

  els.wipeAllBtn.addEventListener('click', () => {
    openModal({
      title: '删除全部本地数据？',
      description: '历史记录、图片和设置都会被删除，快捷键与保留条数恢复为默认值。此操作无法撤销。',
      confirmLabel: '全部删除',
      onConfirm: async () => {
        const result = await api.clearAllData();
        if (!result || !result.ok) {
          toast('删除失败');
          return;
        }
        state.items = [];
        state.selectedId = null;
        state.settings = result.settings;
        state.info = result.info;
        renderList();
        renderSettings();
        toast(result.error || '本地数据已删除');
      }
    });
  });

  els.modalCancel.addEventListener('click', () => closeModal());
  els.modal.addEventListener('mousedown', (event) => {
    if (event.target === els.modal) closeModal();
  });
  els.modalConfirm.addEventListener('click', async () => {
    const action = state.modal && state.modal.onConfirm;
    closeModal();
    if (action) await action();
  });

  window.addEventListener('keydown', onRecordShortcut, true);
  document.addEventListener('keydown', onGlobalKeyDown);
}

/* ------------------------------------------------------------------ */
/* 列表数据                                                            */
/* ------------------------------------------------------------------ */

async function refreshItems(options = {}) {
  try {
    state.items = await api.listItems();
  } catch (err) {
    console.error(err);
    return;
  }

  if (options.selectFirst) {
    state.selectedId = null;
  }
  ensureSelection();
  renderList({ preserveScroll: Boolean(options.keepSelection), keepSelection: true });
}

function filteredItems() {
  const query = state.query.trim().toLowerCase();

  return state.items.filter((item) => {
    if (state.filter === 'pinned' && !item.pinned) return false;
    if (state.filter === 'text' && item.type !== 'text') return false;
    if (state.filter === 'image' && item.type !== 'image') return false;
    if (!query) return true;
    if (item.type === 'text') return item.text.toLowerCase().includes(query);
    return '图片 截图 image screenshot'.includes(query);
  });
}

/** 实际渲染的部分：匹配结果过多时只渲染最近的若干条 */
function visibleItems() {
  return filteredItems().slice(0, RENDER_LIMIT);
}

function ensureSelection() {
  const items = visibleItems();
  if (state.selectedId && items.some((item) => item.id === state.selectedId)) return;
  state.selectedId = items.length ? items[0].id : null;
}

function renderList(options = {}) {
  const scrollTop = options.preserveScroll ? els.list.scrollTop : 0;
  const matched = filteredItems();
  const items = matched.slice(0, RENDER_LIMIT);

  els.list.replaceChildren();

  if (!items.length) {
    els.list.hidden = true;
    els.empty.hidden = false;
    state.selectedId = null;
    updateEmptyCopy();
    updateCount(matched);
    return;
  }

  els.empty.hidden = true;
  els.list.hidden = false;

  if (state.selectedId && !items.some((item) => item.id === state.selectedId)) {
    state.selectedId = null;
  }
  ensureSelection();

  const fragment = document.createDocumentFragment();

  // 按本地日期分组，日期头把列表切成「今天 / 昨天 / 11 月 28 日」
  const dayCounts = new Map();
  for (const item of items) {
    const key = localDateKey(item.createdAt);
    dayCounts.set(key, (dayCounts.get(key) || 0) + 1);
  }

  let currentDay = null;
  for (const item of items) {
    const key = localDateKey(item.createdAt);
    if (key !== currentDay) {
      currentDay = key;
      fragment.appendChild(createDateHeader(key, dayCounts.get(key)));
    }
    fragment.appendChild(createItemRow(item));
  }

  if (matched.length > items.length) {
    const more = document.createElement('div');
    more.className = 'list-more';
    more.textContent = `还有 ${formatNumber(matched.length - items.length)} 条更早的记录，输入关键词搜索查看`;
    fragment.appendChild(more);
  }

  els.list.appendChild(fragment);

  updateCount(matched);
  applySelection({ scroll: false });
  els.list.scrollTop = scrollTop;
}

function createDateHeader(key, count) {
  const header = document.createElement('div');
  header.className = 'date-header';
  header.dataset.date = key;

  const label = document.createElement('span');
  label.className = 'date-label';
  label.textContent = formatDateHeader(key);

  const meta = document.createElement('span');
  meta.className = 'date-count';
  meta.textContent = `${count} 条`;

  header.append(label, meta);
  return header;
}

function createItemRow(item) {
  const row = document.createElement('div');
  row.className = 'item';
  row.dataset.id = item.id;
  row.setAttribute('role', 'option');

  if (item.type === 'image') {
    const thumb = document.createElement('div');
    thumb.className = 'thumb';

    const img = document.createElement('img');
    img.src = `clipimg://local/${item.imageFile}`;
    img.alt = '图片';
    img.draggable = false;
    img.addEventListener('error', () => {
      thumb.classList.add('thumb-broken');
      thumb.textContent = '图片不可用';
    });
    thumb.appendChild(img);

    if (item.width && item.height) {
      const size = document.createElement('span');
      size.className = 'thumb-size';
      size.textContent = `${item.width} × ${item.height}`;
      thumb.appendChild(size);
    }

    row.appendChild(thumb);
  } else {
    const preview = document.createElement('p');
    preview.className = 'preview';
    appendHighlighted(preview, item.text, state.query.trim());
    row.appendChild(preview);
  }

  const footer = document.createElement('div');
  footer.className = 'item-footer';

  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = item.type === 'image' ? '图片' : '文本';
  footer.appendChild(badge);

  const sep = document.createElement('span');
  sep.className = 'meta-sep';
  footer.appendChild(sep);

  const time = document.createElement('span');
  time.className = 'meta-text time';
  time.dataset.createdAt = String(item.createdAt);
  time.textContent = formatTime(item.createdAt);
  time.title = fullDateTime(item.createdAt);
  footer.appendChild(time);

  if (item.type === 'text') {
    const sep2 = document.createElement('span');
    sep2.className = 'meta-sep';
    footer.appendChild(sep2);

    const chars = document.createElement('span');
    chars.className = 'meta-text';
    chars.textContent = `${formatNumber(item.text.length)} 字`;
    footer.appendChild(chars);
  }

  const actions = document.createElement('div');
  actions.className = 'item-actions';

  const pinBtn = document.createElement('button');
  pinBtn.type = 'button';
  pinBtn.className = `item-action pin${item.pinned ? ' is-pinned' : ''}`;
  pinBtn.innerHTML = ICONS.pin;
  pinBtn.title = item.pinned ? '取消收藏' : '收藏';
  pinBtn.setAttribute('aria-label', pinBtn.title);
  pinBtn.addEventListener('mousedown', (event) => event.stopPropagation());
  pinBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    togglePin(item.id);
  });

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'item-action delete';
  deleteBtn.innerHTML = ICONS.trash;
  deleteBtn.title = '删除';
  deleteBtn.setAttribute('aria-label', '删除这条记录');
  deleteBtn.addEventListener('mousedown', (event) => event.stopPropagation());
  deleteBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    deleteItem(item.id);
  });

  actions.appendChild(pinBtn);
  actions.appendChild(deleteBtn);
  footer.appendChild(actions);
  row.appendChild(footer);

  row.addEventListener('click', () => copyItem(item.id));
  row.addEventListener('mouseenter', () => {
    state.selectedId = item.id;
    applySelection({ scroll: false });
  });

  if (item.id === state.selectedId) row.classList.add('is-selected');
  return row;
}

function appendHighlighted(parent, text, query) {
  const limit = 600;
  const slice = text.length > limit ? text.slice(0, limit) : text;

  if (!query) {
    parent.textContent = slice + (text.length > limit ? '…' : '');
    return;
  }

  const lower = slice.toLowerCase();
  const needle = query.toLowerCase();
  let cursor = 0;
  let index = lower.indexOf(needle);

  while (index !== -1) {
    if (index > cursor) parent.appendChild(document.createTextNode(slice.slice(cursor, index)));
    const mark = document.createElement('mark');
    mark.textContent = slice.slice(index, index + needle.length);
    parent.appendChild(mark);
    cursor = index + needle.length;
    index = lower.indexOf(needle, cursor);
  }

  if (cursor < slice.length) parent.appendChild(document.createTextNode(slice.slice(cursor)));
  if (text.length > limit) parent.appendChild(document.createTextNode('…'));
}

function applySelection(options = {}) {
  const shouldScroll = options.scroll !== false;
  const rows = els.list.querySelectorAll('.item');
  let selectedRow = null;

  for (const row of rows) {
    const selected = row.dataset.id === state.selectedId;
    row.classList.toggle('is-selected', selected);
    row.setAttribute('aria-selected', selected ? 'true' : 'false');
    if (selected) selectedRow = row;
  }

  if (selectedRow && shouldScroll) selectedRow.scrollIntoView({ block: 'nearest' });
}

function moveSelection(delta) {
  const items = visibleItems();
  if (!items.length) return;

  let index = items.findIndex((item) => item.id === state.selectedId);
  if (index === -1) index = delta > 0 ? -1 : 0;
  index = Math.max(0, Math.min(items.length - 1, index + delta));
  state.selectedId = items[index].id;
  applySelection();
}

function updateTimestamps() {
  for (const node of els.list.querySelectorAll('.item-footer .time[data-created-at]')) {
    const createdAt = Number(node.dataset.createdAt);
    if (Number.isFinite(createdAt)) node.textContent = formatTime(createdAt);
  }
  // 跨过零点后，「今天」的标题要变成「昨天」
  for (const node of els.list.querySelectorAll('.date-header[data-date]')) {
    const label = node.querySelector('.date-label');
    if (label) label.textContent = formatDateHeader(node.dataset.date);
  }
}

function updateCount(items) {
  const total = state.items.length;
  if (items.length === total) {
    els.count.textContent = `共 ${total} 条`;
  } else {
    els.count.textContent = `显示 ${items.length} / 共 ${total} 条`;
  }
}

function updateEmptyCopy() {
  const query = state.query.trim();

  if (query) {
    els.emptyTitle.textContent = '没有找到匹配的记录';
    els.emptyDesc.textContent = '换个关键词试试，或清空搜索。';
    return;
  }

  switch (state.filter) {
    case 'pinned':
      els.emptyTitle.textContent = '还没有收藏';
      els.emptyDesc.textContent = '把鼠标移到记录上，点击图钉按钮即可收藏。';
      break;
    case 'text':
      els.emptyTitle.textContent = '还没有文本记录';
      els.emptyDesc.textContent = '复制任何文本，它会自动出现在这里。';
      break;
    case 'image':
      els.emptyTitle.textContent = '还没有图片记录';
      els.emptyDesc.textContent = '复制一张图片或截图，它会自动出现在这里。';
      break;
    default:
      els.emptyTitle.textContent = '还没有记录';
      els.emptyDesc.textContent = '复制任意文本或图片，它会自动出现在这里。';
  }
}

function setFilter(filter) {
  state.filter = filter;
  for (const tab of els.tabs.querySelectorAll('.tab')) {
    const active = tab.dataset.filter === filter;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  ensureSelection();
  renderList();
  els.list.scrollTop = 0;
}

function clearSearch() {
  els.search.value = '';
  state.query = '';
  els.searchClear.hidden = true;
  ensureSelection();
  renderList();
}

/* ------------------------------------------------------------------ */
/* 条目操作                                                            */
/* ------------------------------------------------------------------ */

async function copyItem(id) {
  const result = await api.copyItem(id);
  if (!result || !result.ok) toast((result && result.error) || '复制失败');
}

async function deleteItem(id) {
  const result = await api.deleteItem(id);
  if (!result || !result.ok) {
    toast('删除失败');
    return;
  }
  state.items = state.items.filter((item) => item.id !== id);
  if (state.selectedId === id) state.selectedId = null;
  ensureSelection();
  renderList({ keepSelection: true });
  toast('已删除');
}

async function togglePin(id) {
  const result = await api.togglePin(id);
  if (!result || !result.ok) {
    toast('操作失败');
    return;
  }
  const item = state.items.find((candidate) => candidate.id === id);
  if (item) item.pinned = result.pinned;
  ensureSelection();
  renderList({ preserveScroll: true, keepSelection: true });
  toast(result.pinned ? '已收藏' : '已取消收藏');
}

/* ------------------------------------------------------------------ */
/* 窗口显示                                                            */
/* ------------------------------------------------------------------ */

async function handleShown() {
  if (state.view === 'settings') return;
  // 每次唤出都回到干净的列表视图
  if (state.query) {
    els.search.value = '';
    state.query = '';
    els.searchClear.hidden = true;
  }
  els.search.focus();
  els.search.select();
  // 默认选中最新的记录，方便直接 Enter 复制
  await refreshItems({ selectFirst: true });
  els.list.scrollTop = 0;
}

/* ------------------------------------------------------------------ */
/* 设置                                                                */
/* ------------------------------------------------------------------ */

async function openSettings() {
  state.view = 'settings';
  api.setView('settings');
  els.settingsPanel.classList.add('is-open');
  els.settingsPanel.setAttribute('aria-hidden', 'false');
  await refreshSettings();
}

function closeSettings() {
  if (state.recording) stopRecording();
  state.view = 'list';
  api.setView('list');
  els.settingsPanel.classList.remove('is-open');
  els.settingsPanel.setAttribute('aria-hidden', 'true');
  els.search.focus();
  els.search.select();
}

async function refreshSettings() {
  try {
    const payload = await api.getSettings();
    state.settings = payload.settings;
    state.info = payload.info;
    renderSettings();
  } catch (err) {
    console.error(err);
  }
}

/* ------------------------------------------------------------------ */
/* 窗口固定在最上层                                                    */
/* ------------------------------------------------------------------ */

function renderPinState() {
  if (!els.pinBtn) return;
  const pinned = Boolean(state.settings && state.settings.alwaysOnTop);
  els.pinBtn.classList.toggle('is-pinned', pinned);
  els.pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
  const label = pinned ? '取消固定（当前在最上层）' : '固定在最上层';
  els.pinBtn.title = label;
  els.pinBtn.setAttribute('aria-label', label);
}

async function toggleAlwaysOnTop() {
  const result = await api.toggleAlwaysOnTop();
  if (!result || !result.ok) {
    toast((result && result.error) || '无法切换窗口层级');
    return;
  }
  if (state.settings) state.settings.alwaysOnTop = result.alwaysOnTop;
  renderPinState();
  toast(result.alwaysOnTop ? '已固定在最上层' : '已取消固定');
}

function renderSettings() {
  if (!state.settings || !state.info) return;

  els.shortcutDisplay.textContent = state.recording
    ? els.shortcutDisplay.textContent
    : prettyAccelerator(state.settings.shortcut);

  els.shortcutWarn.hidden = Boolean(state.info.shortcutActive) || state.recording;
  els.shortcutBtn.classList.toggle('is-recording', state.recording);

  const maxItems = String(state.settings.maxItems);
  if (![...els.maxItems.options].some((option) => option.value === maxItems)) {
    const option = document.createElement('option');
    option.value = maxItems;
    option.textContent = maxItems === '0' ? '不限条数' : `${maxItems} 条`;
    els.maxItems.appendChild(option);
  }
  els.maxItems.value = maxItems;
  els.maxItemsHint.textContent =
    maxItems === '0'
      ? '不限制条数。文本总量仍受 64 MB 上限保护，超出后删除最旧的未收藏记录。'
      : '超过上限时，优先删除最旧的未收藏记录。';

  els.dataDir.textContent = state.info.dataDir || '';
  els.dataDir.title = state.info.dataDir || '';
  els.storageSummary.textContent = `共 ${state.info.count} 条记录 · 图片占用 ${formatBytes(
    state.info.imageBytes
  )}`;
  els.appVersion.textContent = state.info.version || '1.0.0';
}

async function onMaxItemsChange() {
  const value = Number(els.maxItems.value);
  const result = await api.updateSettings({ maxItems: value });
  if (!result || !result.ok) {
    toast((result && result.error) || '设置失败');
    await refreshSettings();
    return;
  }
  state.settings = result.settings;
  state.info = result.info;
  await refreshItems({ keepSelection: true });
  renderSettings();
  toast('设置已保存');
}

/* ------------------------------------------------------------------ */
/* 快捷键录制                                                          */
/* ------------------------------------------------------------------ */

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'OS', 'AltGraph']);

const KEY_NAMES = {
  ' ': 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Enter: 'Return',
  Escape: 'Esc',
  Backspace: 'Backspace',
  Tab: 'Tab',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  PrintScreen: 'PrintScreen',
  '+': 'Plus',
  '-': '-',
  '=': '=',
  ',': ',',
  '.': '.',
  '/': '/',
  ';': ';',
  "'": "'",
  '[': '[',
  ']': ']',
  '\\': '\\',
  '`': '`'
};

function keyToken(event) {
  const key = event.key;
  if (!key || MODIFIER_KEYS.has(key)) return null;
  if (/^[a-zA-Z]$/.test(key)) return key.toUpperCase();
  if (/^[0-9]$/.test(key)) return key;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return key;
  return KEY_NAMES[key] || null;
}

function modifierTokens(event) {
  const tokens = [];
  if (event.metaKey) tokens.push(isMac ? 'Command' : 'Super');
  if (event.ctrlKey) tokens.push('Control');
  if (event.altKey) tokens.push('Alt');
  if (event.shiftKey) tokens.push('Shift');
  return tokens;
}

function startRecording() {
  state.recording = true;
  els.shortcutBtn.classList.add('is-recording');
  els.shortcutDisplay.textContent = '按下组合键…';
  els.shortcutWarn.hidden = true;
  els.shortcutHint.textContent = isMac
    ? '需要包含 ⌘ / ⌥ / ⌃ / ⇧ 中的至少一个，Esc 取消。'
    : '需要包含 Ctrl / Alt / Shift 中的至少一个，Esc 取消。';
  els.shortcutBtn.focus();
}

function stopRecording(message) {
  state.recording = false;
  els.shortcutBtn.classList.remove('is-recording');
  els.shortcutHint.textContent = '点击后按下新的组合键，Esc 取消。';
  renderSettings();
  if (message) toast(message);
}

function onRecordShortcut(event) {
  if (!state.recording) return;

  event.preventDefault();
  event.stopPropagation();

  if (event.key === 'Escape') {
    stopRecording();
    return;
  }
  if (event.repeat) return;

  const mods = modifierTokens(event);
  const key = keyToken(event);

  if (!key) {
    els.shortcutDisplay.textContent = mods.length
      ? `${prettyAccelerator(mods.join('+'))}${isMac ? '' : ' + '}…`
      : '按下组合键…';
    return;
  }

  if (mods.length === 0) {
    els.shortcutHint.textContent = isMac
      ? '请至少包含一个修饰键（⌘ / ⌥ / ⌃ / ⇧）。'
      : '请至少包含一个修饰键（Ctrl / Alt / Shift）。';
    return;
  }

  saveShortcut([...mods, key].join('+'));
}

async function saveShortcut(accelerator) {
  els.shortcutDisplay.textContent = prettyAccelerator(accelerator);
  state.recording = false;
  els.shortcutBtn.classList.remove('is-recording');

  const result = await api.updateSettings({ shortcut: accelerator });

  if (!result || !result.ok) {
    stopRecording((result && result.error) || '快捷键设置失败');
    return;
  }

  state.settings = result.settings;
  state.info = result.info;
  stopRecording('快捷键已更新');
}

function prettyAccelerator(accelerator) {
  return String(accelerator)
    .split('+')
    .map((token) => {
      const value = token.trim();
      switch (value) {
        case 'CommandOrControl':
          return isMac ? '⌘' : 'Ctrl';
        case 'Command':
        case 'Cmd':
          return '⌘';
        case 'Control':
        case 'Ctrl':
          return 'Ctrl';
        case 'Alt':
        case 'Option':
          return isMac ? '⌥' : 'Alt';
        case 'Shift':
          return isMac ? '⇧' : 'Shift';
        case 'Super':
        case 'Meta':
          return 'Win';
        default:
          return value;
      }
    })
    .join(isMac ? '' : ' + ');
}

/* ------------------------------------------------------------------ */
/* 弹窗与提示                                                          */
/* ------------------------------------------------------------------ */

function openModal(options) {
  state.modal = { onConfirm: options.onConfirm };
  els.modalTitle.textContent = options.title;
  els.modalDesc.textContent = options.description;
  els.modalConfirm.textContent = options.confirmLabel || '确认';
  els.modal.hidden = false;
  els.modalConfirm.focus();
}

function closeModal() {
  state.modal = null;
  els.modal.hidden = true;
}

function toast(message) {
  if (!message) return;
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    els.toast.classList.remove('is-visible');
    toastTimer = null;
  }, 2200);
}

/* ------------------------------------------------------------------ */
/* 全局键盘                                                            */
/* ------------------------------------------------------------------ */

function onGlobalKeyDown(event) {
  const modalOpen = !els.modal.hidden;

  if (modalOpen) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeModal();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const action = state.modal && state.modal.onConfirm;
      closeModal();
      if (action) action();
    }
    return;
  }

  if (state.recording) return; // 录制快捷键时由捕获阶段处理

  const primary = isMac ? event.metaKey : event.ctrlKey;

  if (primary && event.key === ',') {
    event.preventDefault();
    if (state.view === 'settings') closeSettings();
    else openSettings();
    return;
  }

  if (event.key === 'Escape') {
    event.preventDefault();
    if (state.view === 'settings') closeSettings();
    else api.hideWindow();
    return;
  }

  if (state.view === 'settings') return;

  if (primary && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    els.search.focus();
    els.search.select();
    return;
  }

  const activeElement = document.activeElement;
  const typing = activeElement && (activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA');

  if (event.key === '/' && !typing) {
    event.preventDefault();
    els.search.focus();
    return;
  }

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    moveSelection(1);
    return;
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault();
    moveSelection(-1);
    return;
  }

  if (event.key === 'Enter' && (!typing || activeElement === els.search)) {
    if (state.selectedId) {
      event.preventDefault();
      copyItem(state.selectedId);
    }
    return;
  }

  if ((event.key === 'Delete' || event.key === 'Backspace') && !typing && state.selectedId) {
    event.preventDefault();
    deleteItem(state.selectedId);
  }
}

/* ------------------------------------------------------------------ */
/* 格式化                                                              */
/* ------------------------------------------------------------------ */

/** 本地时区的 YYYY-MM-DD，与主进程 store.js 的 dateKey 保持一致 */
function localDateKey(timestamp) {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatDateHeader(key) {
  const today = Date.now();
  if (key === localDateKey(today)) return '今天';

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (key === localDateKey(yesterday.getTime())) return '昨天';

  const [year, month, day] = key.split('-').map(Number);
  const currentYear = new Date(today).getFullYear();
  return year === currentYear ? `${month} 月 ${day} 日` : `${year} 年 ${month} 月 ${day} 日`;
}

/** 条目只显示时刻，日期由分组标题承担 */
function formatTime(timestamp) {
  const now = Date.now();
  if (localDateKey(timestamp) === localDateKey(now)) {
    const diff = Math.max(0, now - timestamp);
    if (diff < 60_000) return '刚刚';
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  }
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit'
  });
}

function fullDateTime(timestamp) {
  return new Date(timestamp).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function formatBytes(bytes) {
  if (!bytes || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const digits = index === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[index]}`;
}

function formatNumber(value) {
  return Number(value).toLocaleString('zh-CN');
}
