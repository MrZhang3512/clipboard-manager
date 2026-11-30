'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  ipcMain,
  clipboard,
  nativeImage,
  nativeTheme,
  screen,
  shell,
  protocol,
  net,
  dialog
} = require('electron');

const { Store } = require('./store');

const APP_NAME = 'ClipShelf';
const isMac = process.platform === 'darwin';
const ASSETS_DIR = path.join(__dirname, '..', '..', 'assets');

let mainWindow = null;
let tray = null;
let store = null;
let isQuitting = false;
let hasShownWindow = false;

let lastSignature = null;
let lastImageSignature = null;
let clipboardTimer = null;

let activeShortcut = null;

let uiView = 'list';
let suppressHideUntil = 0;
let lastBlurHideAt = 0;
let programmaticHideAt = 0;

/* ------------------------------------------------------------------ */
/* 窗口几何：跨屏 DPI 变化时保持逻辑尺寸不变                            */
/* ------------------------------------------------------------------ */

const WINDOW_SIZE = Object.freeze({ width: 460, height: 680 });

// 用户期望的逻辑尺寸（DIP）。跨不同缩放的显示器时用它把窗口尺寸拉回来。
let desiredSize = { ...WINDOW_SIZE };
// 上次完成校正时所在显示器的缩放比例，用于识别用户手动拖到另一块屏
let lastScaleFactor = null;
// 程序化移动/校正期间的锁定截止时间，期间产生的 resize 事件一律忽略
let geometryLockUntil = 0;
let settleTimer = null;
let settleDeadline = 0;

/* ------------------------------------------------------------------ */
/* 自定义图片协议 clipimg://local/<hash>.png                            */
/* ------------------------------------------------------------------ */

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'clipimg',
    privileges: { standard: true, secure: true, supportFetchAPI: true }
  }
]);

function handleImageRequest(request) {
  try {
    const url = new URL(request.url);
    const name = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    if (url.hostname !== 'local' || !/^[a-f0-9]{40}\.png$/.test(name)) {
      return new Response('Not found', { status: 404 });
    }
    const file = path.join(store.imagesDir, name);
    return net.fetch(pathToFileURL(file).toString());
  } catch {
    return new Response('Bad request', { status: 400 });
  }
}

/* ------------------------------------------------------------------ */
/* 单实例                                                              */
/* ------------------------------------------------------------------ */

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId('com.clipshelf.app');

// 仅开发期：隔离测试用的数据目录与截图模式，打包后不生效
const SMOKE = !app.isPackaged && Boolean(process.env.CLIPSHELF_SMOKE);
const E2E = !app.isPackaged && Boolean(process.env.CLIPSHELF_E2E);

// 测试/截图模式一律使用独立数据目录；未指定时落到系统临时目录，
// 避免测试数据写进用户真实的 %APPDATA%\ClipShelf
let autoUserDataDir = null;
if (SMOKE || E2E) {
  const explicit = process.env.CLIPSHELF_USER_DATA;
  if (explicit) {
    app.setPath('userData', explicit);
  } else {
    autoUserDataDir = path.join(
      app.getPath('temp'),
      `clipshelf-${SMOKE ? 'smoke' : 'e2e'}-${process.pid}`
    );
    app.setPath('userData', autoUserDataDir);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (app.isReady()) showWindow();
  });

  app.whenReady().then(bootstrap).catch((err) => {
    console.error('[main] 启动失败:', err);
    app.quit();
  });

  app.on('activate', () => showWindow());

  // 窗口关闭时只是隐藏，应用继续驻留托盘
  app.on('window-all-closed', () => {});

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', () => {
    stopClipboardWatcher();
    globalShortcut.unregisterAll();
    if (store) store.flush();
    if (autoUserDataDir) {
      try {
        fs.rmSync(autoUserDataDir, { recursive: true, force: true });
      } catch {
        /* 临时目录清理失败可忽略 */
      }
    }
  });
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

function bootstrap() {
  if (SMOKE && process.env.CLIPSHELF_THEME) {
    nativeTheme.themeSource = process.env.CLIPSHELF_THEME === 'dark' ? 'dark' : 'light';
  }

  const dataDir = path.join(app.getPath('userData'), 'data');
  store = new Store(dataDir);
  store.init();

  protocol.handle('clipimg', handleImageRequest);

  nativeTheme.on('updated', syncTheme);

  // 插拔显示器、修改系统缩放比例后重新校正窗口尺寸与位置
  // 缩放比例被修改：原地校正尺寸并夹回可视区域，不改变用户放置的位置
  const onMetricsChanged = () => {
    if (isQuitting || !mainWindow || mainWindow.isDestroyed()) return;
    if (!mainWindow.isVisible()) return;
    clampToDisplay();
    settleGeometry();
  };
  // 插拔显示器后布局变化，重新按鼠标所在屏幕定位
  const onDisplaysChanged = () => {
    if (isQuitting || !mainWindow || mainWindow.isDestroyed()) return;
    if (!mainWindow.isVisible()) return;
    positionWindow();
  };
  screen.on('display-metrics-changed', onMetricsChanged);
  screen.on('display-added', onDisplaysChanged);
  screen.on('display-removed', onDisplaysChanged);

  registerIpc();
  buildApplicationMenu();
  createWindow();

  if (E2E) {
    startClipboardWatcher({ prime: false });
    runE2E();
    return;
  }

  if (SMOKE) {
    // 截图模式也注册快捷键，避免设置页出现「未生效」告警
    const smokeShortcut = registerAppShortcut(store.getSettings().shortcut);
    if (!smokeShortcut.ok) console.warn('[smoke] shortcut:', smokeShortcut.error);
    setupSmokeCapture();
    return;
  }

  createTray();

  const result = registerAppShortcut(store.getSettings().shortcut);
  if (!result.ok) console.warn('[shortcut]', result.error);

  startClipboardWatcher();
}

function runE2E() {
  mainWindow.webContents.once('did-finish-load', async () => {
    let passed = false;
    try {
      showWindow();
      const moduleName = process.env.CLIPSHELF_E2E_FILE || 'e2e';
      const { run } = require(`../../test/${moduleName}`);
      passed = await run({
        app,
        store,
        win: mainWindow,
        showWindow,
        hideWindow,
        clipboard,
        nativeImage
      });
    } catch (err) {
      console.error('[e2e] 运行失败:', err);
    } finally {
      isQuitting = true;
      cleanupAutoUserData();
      app.exit(passed ? 0 : 1);
    }
  });
}

/** 清理测试模式自动创建的临时数据目录（app.exit 不会触发 will-quit） */
function cleanupAutoUserData() {
  if (!autoUserDataDir) return;
  try {
    fs.rmSync(autoUserDataDir, { recursive: true, force: true });
  } catch {
    /* 忽略 */
  }
}

/* 开发期截图助手：CLIPSHELF_SCREENSHOT=<png 路径>，可配合 CLIPSHELF_SCREENSHOT_VIEW=settings */
function setupSmokeCapture() {
  const target = process.env.CLIPSHELF_SCREENSHOT;
  if (!target) return;

  mainWindow.webContents.once('did-finish-load', async () => {
    try {
      await new Promise((resolve) => setTimeout(resolve, 900));
      if (process.env.CLIPSHELF_SCREENSHOT_VIEW === 'settings') {
        await mainWindow.webContents.executeJavaScript(
          "document.getElementById('btn-settings').click()"
        );
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      if (process.env.CLIPSHELF_SCREENSHOT_JS) {
        const output = await mainWindow.webContents.executeJavaScript(
          process.env.CLIPSHELF_SCREENSHOT_JS,
          true
        );
        if (output !== undefined) console.log('[smoke] js result:', JSON.stringify(output));
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const image = await mainWindow.webContents.capturePage();
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, image.toPNG());
      console.log('[smoke] screenshot saved:', target);
    } catch (err) {
      console.error('[smoke] capture failed:', err);
    } finally {
      isQuitting = true;
      cleanupAutoUserData();
      app.quit();
    }
  });
}

/* ------------------------------------------------------------------ */
/* 窗口                                                                */
/* ------------------------------------------------------------------ */

const THEME_COLORS = {
  // overlay 与页面 --bg 保持一致，避免 Windows 标题栏出现色差接缝
  light: { bg: '#f4f4f8', bar: '#f4f4f8', symbol: '#4a4a56' },
  dark: { bg: '#131317', bar: '#131317', symbol: '#c8c8d4' }
};

function themeColors() {
  return nativeTheme.shouldUseDarkColors ? THEME_COLORS.dark : THEME_COLORS.light;
}

function createWindow() {
  const colors = themeColors();

  mainWindow = new BrowserWindow({
    width: 460,
    height: 680,
    minWidth: 380,
    minHeight: 460,
    show: false,
    frame: true,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    titleBarOverlay: isMac
      ? undefined
      : { color: colors.bar, symbolColor: colors.symbol, height: 46 },
    trafficLightPosition: isMac ? { x: 16, y: 16 } : undefined,
    backgroundColor: colors.bg,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: store.getSettings().alwaysOnTop,
    title: APP_NAME,
    icon: path.join(ASSETS_DIR, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  });

  if (!isMac) mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // 仅自检模式：暴露几何相关的钩子，用于在真实多显示器上验证跨屏行为
  if (E2E) {
    global.__clipshelfGeometry = {
      displays: () =>
        screen.getAllDisplays().map((display) => ({
          id: display.id,
          scaleFactor: display.scaleFactor,
          bounds: display.bounds,
          workArea: display.workArea,
          label: display.label
        })),
      moveTo: (x, y) => {
        mainWindow.setPosition(Math.round(x), Math.round(y));
        settleGeometry();
      },
      state: () => ({
        size: mainWindow.getSize(),
        position: mainWindow.getPosition(),
        desired: { ...desiredSize },
        lastScaleFactor
      }),
      reset: () => {
        desiredSize = { ...WINDOW_SIZE };
        settleGeometry();
      }
    };
  }

  // 窗口创建时所在显示器的缩放比例作为基准
  try {
    lastScaleFactor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).scaleFactor;
  } catch {
    lastScaleFactor = null;
  }

  mainWindow.on('resize', () => {
    if (isQuitting || !mainWindow || mainWindow.isDestroyed()) return;
    // 程序化移动/校正期间产生的 resize 一律忽略，由 settleGeometry 收敛
    if (Date.now() < geometryLockUntil) return;

    const [width, height] = mainWindow.getSize();
    const display = displayForWindow();

    // 用户把窗口拖到不同缩放的显示器上：恢复逻辑尺寸，不记成用户调整
    if (display && lastScaleFactor !== null && display.scaleFactor !== lastScaleFactor) {
      settleGeometry();
      return;
    }

    // 缩放相关的尺寸变化（含系统把 DIP 当物理像素应用的整倍数情况）：纠正，不记录
    if (isScaleArtifact(width, height)) {
      restoreDesiredSize();
      return;
    }

    // 缩放取整等小幅偏差：纠正回去，也不算用户调整。
    // 只有明显的人为拖拽（超过 USER_RESIZE_EPS）才会改写目标尺寸，
    // 避免一次 DPI 换屏把窗口「缩水」的状态永久记住。
    const deviation = Math.max(
      Math.abs(width - desiredSize.width),
      Math.abs(height - desiredSize.height)
    );
    if (deviation <= USER_RESIZE_EPS) {
      if (deviation > 2) restoreDesiredSize();
      return;
    }

    // 同屏内用户手动调整尺寸：记住它，换屏时按这个逻辑尺寸恢复
    desiredSize = { width, height };
  });

  mainWindow.once('ready-to-show', () => {
    if (hasShownWindow) return;
    hasShownWindow = true;
    showWindow();
  });

  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    mainWindow.hide();
  });

  mainWindow.on('blur', () => {
    if (isQuitting || !mainWindow || mainWindow.isDestroyed()) return;
    if (!mainWindow.isVisible()) return;
    if (uiView === 'settings') return;
    // 固定在最上层时不自动隐藏，否则「固定」就没意义了
    if (isPinned()) return;
    // 由复制、Esc 等主动隐藏引起的失焦不算「点击外部」
    if (Date.now() - programmaticHideAt < 250) return;
    if (Date.now() < suppressHideUntil) return;
    lastBlurHideAt = Date.now();
    mainWindow.hide();
  });

  mainWindow.on('show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:shown');
    }
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
}

function syncTheme() {
  const colors = themeColors();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setBackgroundColor(colors.bg);
  if (!isMac) {
    try {
      mainWindow.setTitleBarOverlay({
        color: colors.bar,
        symbolColor: colors.symbol,
        height: 46
      });
    } catch {
      /* 旧版本不支持时忽略 */
    }
  }
}

function positionWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const area = display.workArea;
    const { width, height } = desiredSize;
    const x = Math.round(area.x + (area.width - width) / 2);
    const y = Math.round(area.y + Math.max(24, (area.height - height) * 0.2));

    // 先移动到目标显示器（DPI 变化随移动生效），随后由 settleGeometry 收敛尺寸
    mainWindow.setPosition(x, y);
    settleGeometry();
  } catch {
    /* 定位失败时保留当前位置 */
  }
}

/** 把窗口拉回当前显示器的可视区域，避免改缩放后跑到屏幕外 */
function clampToDisplay() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const display = displayForWindow() || screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const area = display.workArea;
    const [x, y] = mainWindow.getPosition();
    const maxX = area.x + Math.max(0, area.width - desiredSize.width);
    const maxY = area.y + Math.max(0, area.height - desiredSize.height);
    const nextX = Math.min(Math.max(x, area.x), maxX);
    const nextY = Math.min(Math.max(y, area.y), maxY);
    if (nextX !== x || nextY !== y) mainWindow.setPosition(nextX, nextY);
  } catch {
    /* 忽略 */
  }
}

/** 窗口所在的显示器 */
function displayForWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  try {
    return screen.getDisplayMatching(mainWindow.getBounds());
  } catch {
    return null;
  }
}

/**
 * 把窗口尺寸恢复成期望的逻辑尺寸。
 *
 * Windows 跨不同缩放比例的显示器时保留物理像素尺寸，导致 DIP 尺寸变化
 * （例如 100% 屏上的 460px 到 150% 屏变成 307px），这里按 DIP 重新设置。
 */
function restoreDesiredSize() {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const [width, height] = mainWindow.getSize();
  // 偏差在取整误差范围内就不要动：缩放屏上反复 setSize 会累积成明显的漂移
  if (Math.abs(width - desiredSize.width) <= 2 && Math.abs(height - desiredSize.height) <= 2) {
    return;
  }

  // 每次只调用一次 setSize：紧循环连调会被物理像素取整反复放大（460 → 462 → 466），
  // 由 settleGeometry 按时间间隔多次尝试来收敛。
  mainWindow.setSize(desiredSize.width, desiredSize.height, false);
}

/** 常见的缩放比例，用于识别「尺寸被按比例放大/缩小」这种非用户意图的变化 */
const SCALE_RATIOS = [0.25, 0.5, 0.75, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3];

// 小于这个幅度的尺寸变化不算用户有意调整（缩放取整、系统微调）
const USER_RESIZE_EPS = 8;

/**
 * 判断一次尺寸变化是否是缩放相关的（系统把 DIP 当成物理像素应用等）。
 *
 * 只认「宽高按同一比例变化，且比例正好是常见缩放倍数」的情况；
 * 用户手动拖拽几乎不可能刚好落在这些比例上。
 */
function isScaleArtifact(width, height) {
  if (!desiredSize.width || !desiredSize.height) return false;
  const rx = width / desiredSize.width;
  const ry = height / desiredSize.height;
  if (Math.abs(rx - ry) > 0.02) return false;
  if (Math.abs(rx - 1) <= 0.02) return false;
  return SCALE_RATIOS.some((ratio) => Math.abs(rx - ratio) <= 0.02);
}

/**
 * 收敛窗口几何。
 *
 * 跨屏移动与 DPI 切换在 Windows 上是异步生效的：setPosition 之后可能过几十毫秒
 * 才真正换 DPI，并触发一次「DIP 尺寸变小」的 resize。若允许这次 resize 走
 * 「用户手动调整」的分支，desiredSize 就会被改写成缩小后的尺寸。
 * 因此这里在锁定窗口期内反复把尺寸拉回目标值，结束后才记录当前缩放比例。
 */
function settleGeometry(duration = 400) {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const start = Date.now();
  geometryLockUntil = start + duration;
  settleDeadline = geometryLockUntil;

  restoreDesiredSize();
  if (settleTimer) clearTimeout(settleTimer);

  const tick = () => {
    settleTimer = null;
    if (isQuitting || !mainWindow || mainWindow.isDestroyed()) return;

    restoreDesiredSize();

    if (Date.now() < settleDeadline - 60) {
      settleTimer = setTimeout(tick, 60);
      return;
    }

    const display = displayForWindow();
    if (display) lastScaleFactor = display.scaleFactor;

    if (process.env.CLIPSHELF_GEOMETRY_LOG === '1') {
      console.log(
        '[geometry]',
        JSON.stringify({
          scaleFactor: display ? display.scaleFactor : null,
          workArea: display ? display.workArea : null,
          size: mainWindow.getSize(),
          desired: desiredSize
        })
      );
    }
  };

  settleTimer = setTimeout(tick, 60);
}
function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  positionWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  // 隐藏状态下定位时 Windows 会延迟应用 DPI 变化，显示后再走一轮收敛
  settleGeometry();
}

function hideWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) return;
  programmaticHideAt = Date.now();
  mainWindow.hide();
}

/** 窗口当前是否固定在所有窗口之上 */
function isPinned() {
  return Boolean(store && store.getSettings().alwaysOnTop);
}

/**
 * 应用「固定在最上层」并持久化。
 * @returns {{ok: true, alwaysOnTop: boolean, settings: object} | {ok: false, error: string}}
 */
function setAlwaysOnTop(enabled) {
  const pinned = Boolean(enabled);
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(pinned, 'floating');
    }
  } catch (err) {
    return { ok: false, error: err.message || '无法设置窗口层级' };
  }

  try {
    const settings = store.updateSettings({ alwaysOnTop: pinned });
    broadcast('settings:changed', settings);
    return { ok: true, alwaysOnTop: pinned, settings };
  } catch (err) {
    return { ok: false, error: err.message || '保存设置失败' };
  }
}

function toggleWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }

  // 点击托盘时窗口会先失去焦点而自动隐藏，这里视为「关闭」而非「打开」
  if (!mainWindow.isVisible() && Date.now() - lastBlurHideAt < 350) {
    lastBlurHideAt = 0;
    return;
  }

  if (mainWindow.isVisible() && mainWindow.isFocused()) hideWindow();
  else showWindow();
}

/* ------------------------------------------------------------------ */
/* 托盘                                                                */
/* ------------------------------------------------------------------ */

function createTray() {
  let image;
  if (isMac) {
    image = nativeImage.createFromPath(path.join(ASSETS_DIR, 'trayTemplate.png'));
    if (!image.isEmpty()) image.setTemplateImage(true);
  } else {
    image = nativeImage.createFromPath(path.join(ASSETS_DIR, 'tray.png'));
    if (!image.isEmpty() && process.platform === 'win32') {
      image = image.resize({ width: 16, height: 16 });
    }
  }

  if (image.isEmpty()) {
    console.warn('[tray] 托盘图标加载失败');
    return;
  }

  tray = new Tray(image);
  tray.setToolTip(APP_NAME);
  tray.setIgnoreDoubleClickEvents(true);

  tray.on('click', () => toggleWindow());
  tray.on('right-click', () => {
    lastBlurHideAt = 0; // 托盘菜单是独立窗口，避免影响下次点击判定
    tray.popUpContextMenu(buildTrayMenu());
  });
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: '打开 ClipShelf', click: () => showWindow() },
    { type: 'separator' },
    { label: '清空历史记录…', click: () => confirmClear('history') },
    { label: '删除全部本地数据…', click: () => confirmClear('all') },
    { type: 'separator' },
    {
      label: `退出 ${APP_NAME}`,
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
}

async function confirmClear(mode) {
  const isAll = mode === 'all';
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: APP_NAME,
    message: isAll ? '删除全部本地数据？' : '清空剪贴板历史？',
    detail: isAll
      ? '将删除所有历史记录、图片以及设置，并恢复默认快捷键和默认保留条数。此操作无法撤销。'
      : '将删除全部文本与图片记录，快捷键和保留条数等设置会保留。此操作无法撤销。',
    buttons: ['取消', isAll ? '全部删除' : '清空'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  if (response !== 1) return;

  if (isAll) {
    const settings = store.resetAll();
    const result = registerAppShortcut(settings.shortcut, { restorePrevious: false });
    if (!result.ok) console.warn('[shortcut]', result.error);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(settings.alwaysOnTop, 'floating');
    }
    broadcast('settings:changed', settings);
  } else {
    store.clearHistory();
  }
  broadcastItemsChanged();
}

/* ------------------------------------------------------------------ */
/* 应用菜单（macOS 需要编辑菜单才能使用输入框快捷键）                    */
/* ------------------------------------------------------------------ */

function buildApplicationMenu() {
  if (!isMac) {
    Menu.setApplicationMenu(null);
    return;
  }

  const template = [
    {
      label: APP_NAME,
      submenu: [
        { role: 'about', label: `关于 ${APP_NAME}` },
        { type: 'separator' },
        { label: '设置…', accelerator: 'Command+,', click: () => openSettingsFromMenu() },
        { type: 'separator' },
        { role: 'hide', label: `隐藏 ${APP_NAME}` },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: `退出 ${APP_NAME}` }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { label: '打开 ClipShelf', click: () => showWindow() },
        { role: 'minimize', label: '最小化' },
        { role: 'hide', label: '隐藏窗口' }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function openSettingsFromMenu() {
  uiView = 'settings';
  showWindow();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('ui:open-settings');
  }
}

/* ------------------------------------------------------------------ */
/* 全局快捷键                                                          */
/* ------------------------------------------------------------------ */

function prettyAccelerator(accel) {
  return String(accel)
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

function registerAppShortcut(accelerator, options = {}) {
  const restorePrevious = options.restorePrevious !== false;
  const target = typeof accelerator === 'string' ? accelerator.trim() : '';
  if (!target) return { ok: false, error: '快捷键不能为空' };
  if (target === activeShortcut) return { ok: true, accelerator: target };

  const previous = activeShortcut;
  if (previous) {
    try {
      globalShortcut.unregister(previous);
    } catch {
      /* 忽略 */
    }
    activeShortcut = null;
  }

  let registered = false;
  try {
    registered = globalShortcut.register(target, () => toggleWindow());
  } catch {
    registered = false;
  }

  if (!registered) {
    if (previous && restorePrevious) {
      try {
        if (globalShortcut.register(previous, () => toggleWindow())) activeShortcut = previous;
      } catch {
        /* 忽略 */
      }
    }
    return {
      ok: false,
      error: `无法注册 ${prettyAccelerator(target)}，可能已被其他应用占用`
    };
  }

  activeShortcut = target;
  return { ok: true, accelerator: target };
}

/* ------------------------------------------------------------------ */
/* 剪贴板监听                                                          */
/* ------------------------------------------------------------------ */

function startClipboardWatcher(options = {}) {
  // 自检模式下不预热指纹，确保任何剪贴板变化都会被记录
  if (options.prime !== false) primeClipboardSignature();
  clipboardTimer = setInterval(scanClipboard, 800);
}

/**
 * 启动时只记录当前剪贴板内容的指纹，不写入历史。
 * 避免应用启动前复制的内容（可能是密码等敏感信息）被自动保存。
 */
function primeClipboardSignature() {
  try {
    const formats = clipboard.availableFormats() || [];
    if (formats.some((format) => format.startsWith('image/'))) {
      const image = clipboard.readImage();
      if (!image.isEmpty()) {
        const png = image.toPNG();
        if (png && png.length) lastSignature = Store.hashImage(png);
        const { width, height } = image.getSize();
        if (width && height) {
          lastImageSignature = `img:${width}x${height}:${Store.hashImage(image.toBitmap())}`;
        }
        return;
      }
    }
    const text = clipboard.readText();
    if (text && text.trim()) lastSignature = Store.hashText(text);
  } catch {
    /* 忽略 */
  }
}

function stopClipboardWatcher() {
  if (clipboardTimer) {
    clearInterval(clipboardTimer);
    clipboardTimer = null;
  }
}

function scanClipboard() {
  if (!store) return;
  try {
    const formats = clipboard.availableFormats();
    if (!formats || formats.length === 0) return;

    const hasImage = formats.some((format) => format.startsWith('image/'));
    if (hasImage) {
      const image = clipboard.readImage();
      if (image.isEmpty()) return;

      const { width, height } = image.getSize();
      if (!width || !height) return;

      // PNG 编码开销较大，先用原始位图指纹判断内容是否变化
      const bitmapSignature = `img:${width}x${height}:${Store.hashImage(image.toBitmap())}`;
      if (bitmapSignature === lastImageSignature) return;
      lastImageSignature = bitmapSignature;

      const png = image.toPNG();
      if (!png || png.length === 0) return;

      const hash = Store.hashImage(png);
      if (hash === lastSignature) return;
      lastSignature = hash;

      const item = store.addImage(png, { hash, width, height });
      if (item) broadcastItemsChanged();
      return;
    }

    const text = clipboard.readText();
    if (!text || !text.trim()) return;

    const hash = Store.hashText(text);
    if (hash === lastSignature) return;
    lastSignature = hash;

    const item = store.addText(text);
    if (item) broadcastItemsChanged();
  } catch (err) {
    console.warn('[clipboard] 读取失败:', err.message);
  }
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function buildInfo() {
  return {
    version: app.getVersion(),
    platform: process.platform,
    dataDir: store.baseDir,
    shortcutActive: Boolean(activeShortcut),
    activeShortcut: activeShortcut || '',
    alwaysOnTop: isPinned(),
    ...store.getStats()
  };
}

function broadcast(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function broadcastItemsChanged() {
  broadcast('items:changed');
}

function findItem(id) {
  if (typeof id !== 'string') return null;
  return store.getItems().find((item) => item.id === id) || null;
}

function registerIpc() {
  ipcMain.handle('items:list', () => store.getItems());

  ipcMain.handle('items:copy', (_event, id) => {
    const item = findItem(id);
    if (!item) return { ok: false, error: '记录不存在' };

    try {
      if (item.type === 'text') {
        clipboard.writeText(item.text);
      } else {
        const image = nativeImage.createFromPath(path.join(store.imagesDir, item.imageFile));
        if (image.isEmpty()) return { ok: false, error: '图片文件已丢失' };
        clipboard.writeImage(image);
      }
      // 避免把自己写入的剪贴板当成新内容再次记录
      lastSignature = item.hash;
      // 固定在最上层时保留窗口，方便连续复制多条
      if (!isPinned()) hideWindow();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || '复制失败' };
    }
  });

  ipcMain.handle('items:delete', (_event, id) => {
    const deleted = store.deleteItem(id);
    if (deleted) broadcastItemsChanged();
    return { ok: deleted };
  });

  ipcMain.handle('items:toggle-pin', (_event, id) => {
    const item = store.togglePin(id);
    if (!item) return { ok: false, error: '记录不存在' };
    broadcastItemsChanged();
    return { ok: true, pinned: item.pinned };
  });

  ipcMain.handle('items:clear', () => {
    store.clearHistory();
    broadcastItemsChanged();
    return { ok: true, info: buildInfo() };
  });

  ipcMain.handle('settings:get', () => ({
    settings: store.getSettings(),
    info: buildInfo()
  }));

  ipcMain.handle('settings:update', (_event, patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return { ok: false, error: '无效的设置' };
    }

    const previousShortcut = store.getSettings().shortcut;

    if (patch.shortcut !== undefined) {
      const target = typeof patch.shortcut === 'string' ? patch.shortcut.trim() : '';
      if (!target || target.length > 64) return { ok: false, error: '无效的快捷键' };

      const result = registerAppShortcut(target, { restorePrevious: true });
      if (!result.ok) return { ok: false, error: result.error };
    }

    try {
      const settings = store.updateSettings(patch);
      if (activeShortcut && settings.shortcut !== activeShortcut) {
        const result = registerAppShortcut(settings.shortcut);
        if (!result.ok) {
          store.updateSettings({ shortcut: previousShortcut });
          return { ok: false, error: result.error };
        }
      }
      if (patch.alwaysOnTop !== undefined && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setAlwaysOnTop(settings.alwaysOnTop, 'floating');
      }
      broadcast('settings:changed', settings);
      broadcastItemsChanged();
      return { ok: true, settings, info: buildInfo() };
    } catch (err) {
      return { ok: false, error: err.message || '保存设置失败' };
    }
  });

  ipcMain.handle('window:toggle-pin', () => setAlwaysOnTop(!isPinned()));

  ipcMain.handle('app:open-data-folder', async () => {
    suppressHideUntil = Date.now() + 1200;
    const error = await shell.openPath(store.baseDir);
    suppressHideUntil = Date.now() + 1200;
    return { ok: !error, error: error || '' };
  });

  ipcMain.handle('app:clear-data', () => {
    const settings = store.resetAll();
    const result = registerAppShortcut(settings.shortcut, { restorePrevious: false });
    // 重置后「固定在最上层」也回到默认关闭
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(settings.alwaysOnTop, 'floating');
    }
    broadcast('settings:changed', settings);
    broadcastItemsChanged();
    return {
      ok: true,
      settings,
      info: buildInfo(),
      error: result.ok ? '' : result.error
    };
  });

  ipcMain.on('ui:view', (_event, view) => {
    uiView = view === 'settings' ? 'settings' : 'list';
  });

  ipcMain.on('window:hide', () => hideWindow());
}
