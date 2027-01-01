import { app, BrowserWindow, globalShortcut, ipcMain, screen, shell } from 'electron';
import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

process.env.APP_ROOT = path.join(__dirname, '..');

export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron');
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist');

process.env.VITE_PUBLIC = process.env.VITE_DEV_SERVER_URL
  ? path.join(process.env.APP_ROOT, 'public')
  : RENDERER_DIST;

let win: BrowserWindow | null = null;
let cursorWin: BrowserWindow | null = null;
let notchWin: BrowserWindow | null = null;
let backendProc: ChildProcess | null = null;
let lastNotchPayload: Record<string, any> | null = null;
let lastCursorRenderPayload: Record<string, any> | null = null;
let notchHideTimer: ReturnType<typeof setTimeout> | null = null;
let cursorHideTimer: ReturnType<typeof setTimeout> | null = null;
let notchCustomPos: { x: number; y: number } | null = null;
let notchManuallyDismissed = false;
let notchPinnedOpen = false;
let notchComputerMode = false;
let notchCursorDeparted = false;
let notchCursorPaused = false;
let notchActiveBay: 'app' | 'notch' | null = null;
let notchCursorBayOffset = { x: 26, y: 24 };

function buildNotchRenderPayload(visible: boolean): Record<string, any> {
  const base = lastNotchPayload || {};
  const fallbackLabel = notchCursorPaused
    ? 'Paused'
    : notchComputerMode
      ? notchCursorDeparted
        ? 'Controlling...'
        : 'Cursor Ready'
      : 'Ready';
  return {
    ...base,
    visible,
    phase: base.phase || 'listening',
    label: base.label && String(base.label).trim() ? base.label : fallbackLabel,
    caption: base.caption || '',
    muted: Boolean(base.muted),
    computerMode: notchComputerMode,
    cursorDeparted: notchCursorDeparted,
    cursorPaused: notchCursorPaused,
    activeBay: notchActiveBay,
  };
}

function positionNotchOnActiveDisplay(overlay: BrowserWindow): void {
  const cursorPt = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursorPt);
  const b = display.bounds;
  const [nw, nh] = overlay.getSize();

  if (notchCustomPos) {
    const cx = notchCustomPos.x + nw / 2;
    const cy = notchCustomPos.y + nh / 2;
    const insideActive =
      cx >= b.x && cx <= b.x + b.width && cy >= b.y && cy <= b.y + b.height;
    if (insideActive) {
      const clampedX = Math.min(b.x + b.width - nw, Math.max(b.x, notchCustomPos.x));
      const clampedY = Math.min(b.y + b.height - nh, Math.max(b.y, notchCustomPos.y));
      overlay.setPosition(clampedX, clampedY, false);
      return;
    }
  }

  overlay.setPosition(Math.round(b.x + (b.width - nw) / 2), b.y + 4, false);
}

function emitNotchState(visible: boolean): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send('kyro:notch-state', {
      pinnedOpen: notchPinnedOpen,
      visible,
    });
  }
}

function shouldShowNotch(): boolean {
  return (
    notchPinnedOpen ||
    (!notchManuallyDismissed &&
      (Boolean(lastNotchPayload?.enabled) ||
        Boolean(lastNotchPayload?.visible) ||
        notchComputerMode))
  );
}

function syncNotchOverlay(repositionToActiveScreen = false): void {
  const showAtNotch = shouldShowNotch();

  if (!showAtNotch) {
    if (notchWin && !notchWin.isDestroyed() && notchWin.isVisible()) {
      notchWin.webContents.send('kyro:notch-render', buildNotchRenderPayload(false));
      if (notchHideTimer) clearTimeout(notchHideTimer);
      notchHideTimer = setTimeout(() => {
        if (notchWin && !notchWin.isDestroyed() && !shouldShowNotch()) {
          notchWin.hide();
        }
      }, 180);
    }
    emitNotchState(false);
    return;
  }

  if (notchHideTimer) {
    clearTimeout(notchHideTimer);
    notchHideTimer = null;
  }
  const overlay = createNotchOverlay();
  const hasCaption = Boolean(lastNotchPayload?.caption && String(lastNotchPayload.caption).trim());
  const desiredHeight = hasCaption ? 112 : 52;
  const [cw, ch] = overlay.getSize();
  if (ch !== desiredHeight || cw !== 420) {
    overlay.setSize(420, desiredHeight, false);
  }
  const wasVisible = overlay.isVisible();
  if (repositionToActiveScreen || !wasVisible) {
    positionNotchOnActiveDisplay(overlay);
  }
  if (!wasVisible) overlay.showInactive();
  if (!overlay.webContents.isLoading()) {
    overlay.webContents.send('kyro:notch-render', buildNotchRenderPayload(true));
  }
  emitNotchState(true);
}

function isBackendHealthy(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port: 8000, path: '/health', timeout: 800 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function getBundledBackendExecutable(): string | null {
  const candidates = [
    path.join(process.resourcesPath, 'backend', 'kyro-backend'),
    path.join(process.resourcesPath, 'backend', 'kyro-backend', 'kyro-backend'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

async function startBundledBackendIfNeeded(): Promise<void> {
  if (backendProc && !backendProc.killed) return;
  if (await isBackendHealthy()) return;
  const executable = getBundledBackendExecutable();
  if (!executable) {
    // No bundled backend binary yet; external/dev backend may still be started separately
    return;
  }
  try {
    backendProc = spawn(executable, [], {
      cwd: path.dirname(executable),
      stdio: 'ignore',
      env: { ...process.env, KYRO_HOST: '127.0.0.1', KYRO_PORT: '8000' },
    });
    backendProc.on('exit', () => {
      backendProc = null;
    });
  } catch (err) {
    console.error('Failed to spawn bundled backend:', err);
    backendProc = null;
  }
}

function stopManagedBackend(): void {
  if (backendProc && !backendProc.killed) {
    try {
      backendProc.kill('SIGTERM');
    } catch {
      // ignore exit race
    }
    backendProc = null;
  }
}

function createNotchOverlay() {
  if (notchWin && !notchWin.isDestroyed()) return notchWin;
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width } = display.bounds;
  const notchWidth = 420;
  const notchHeight = 52;

  notchWin = new BrowserWindow({
    x: notchCustomPos ? notchCustomPos.x : Math.round(x + (width - notchWidth) / 2),
    y: notchCustomPos ? notchCustomPos.y : y + 4,
    width: notchWidth,
    height: notchHeight,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: true,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    // Non-activating macOS NSPanel prevents clicking Mute / Cursor / Close / dragging from bringing the main app window forward
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  notchWin.setAlwaysOnTop(true, 'screen-saver');
  notchWin.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  notchWin.setFocusable(false);

  if (process.env.VITE_DEV_SERVER_URL) {
    notchWin.loadURL(`${process.env.VITE_DEV_SERVER_URL}/notch.html`);
  } else {
    notchWin.loadFile(path.join(RENDERER_DIST, 'notch.html'));
  }

  notchWin.webContents.on('did-finish-load', () => {
    if (shouldShowNotch()) {
      notchWin?.webContents.send('kyro:notch-render', buildNotchRenderPayload(true));
    }
  });

  notchWin.on('closed', () => {
    notchWin = null;
  });

  return notchWin;
}

function createCursorOverlay() {
  if (cursorWin && !cursorWin.isDestroyed()) return cursorWin;
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;

  cursorWin = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  cursorWin.setIgnoreMouseEvents(true, { forward: true });
  // Global cursor overlay stays non-activating across all workspaces
  cursorWin.setAlwaysOnTop(true, 'screen-saver');
  cursorWin.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    cursorWin.loadURL(`${process.env.VITE_DEV_SERVER_URL}/cursor.html`);
  } else {
    cursorWin.loadFile(path.join(RENDERER_DIST, 'cursor.html'));
  }

  cursorWin.webContents.on('did-finish-load', () => {
    if (lastCursorRenderPayload) {
      cursorWin?.webContents.send('kyro:cursor-render', lastCursorRenderPayload);
    }
  });

  cursorWin.on('closed', () => {
    cursorWin = null;
  });

  return cursorWin;
}

function createWindow() {
  win = new BrowserWindow({
    title: 'Kyro — AI Desktop Agent',
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    titleBarStyle: 'hidden',
    backgroundColor: '#0B0F19',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  if (process.platform === 'darwin') {
    win.setWindowButtonVisibility(false);
  }
  win.on('ready-to-show', () => {
    if (process.platform === 'darwin') win?.setWindowButtonVisibility(false);
  });
  win.on('show', () => {
    if (process.platform === 'darwin') win?.setWindowButtonVisibility(false);
    syncNotchOverlay(false);
  });
  win.on('focus', () => {
    if (process.platform === 'darwin') win?.setWindowButtonVisibility(false);
    syncNotchOverlay(false);
  });
  win.on('restore', () => {
    if (process.platform === 'darwin') win?.setWindowButtonVisibility(false);
    syncNotchOverlay(false);
  });
  win.on('blur', () => syncNotchOverlay(false));
  win.on('hide', () => syncNotchOverlay(false));
  win.on('minimize', () => syncNotchOverlay(false));

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(RENDERER_DIST, 'index.html'));
  }
}

app.on('window-all-closed', () => {
  if (cursorWin && !cursorWin.isDestroyed()) {
    cursorWin.close();
  }
  if (notchWin && !notchWin.isDestroyed()) {
    notchWin.close();
  }
  if (process.platform !== 'darwin') {
    app.quit();
    win = null;
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopManagedBackend();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void startBundledBackendIfNeeded();
    createWindow();
  }
});

app.whenReady().then(() => {
  if (process.platform === 'darwin') {
    const dockIconCandidates = [
      path.join(process.env.APP_ROOT || '', 'build', 'icon.png'),
      path.join(process.env.VITE_PUBLIC || '', 'kyro-logo.png'),
    ];
    const dockIconPath = dockIconCandidates.find((p) => p && fs.existsSync(p));
    if (dockIconPath) {
      app.dock?.setIcon(dockIconPath);
    }
  }
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:platform', () => process.platform);

  ipcMain.handle('kyro:get-notch-state', () => ({
    pinnedOpen: notchPinnedOpen,
    visible: Boolean(notchWin && !notchWin.isDestroyed() && notchWin.isVisible()),
  }));

  ipcMain.handle(
    'kyro:get-cursor-home',
    (_event, appAnchorClient?: { x?: number; y?: number } | null) => {
      // Deterministic bay rule:
      // - When Notch HUD is ON (visible/enabled/pinned), resting & going position is ALWAYS the Notch bay.
      // - When Notch HUD is OFF (dismissed), NEVER auto-reopen it; rest & launch from the Chat composer bay.
      if (shouldShowNotch()) {
        syncNotchOverlay(false);
        const overlay = createNotchOverlay();
        const bounds = overlay.getBounds();
        return {
          bay: 'notch',
          x: Math.round(bounds.x + notchCursorBayOffset.x),
          y: Math.round(bounds.y + notchCursorBayOffset.y),
        };
      }

      if (
        win &&
        !win.isDestroyed() &&
        appAnchorClient &&
        Number.isFinite(Number(appAnchorClient.x)) &&
        Number.isFinite(Number(appAnchorClient.y))
      ) {
        const content = win.getContentBounds();
        return {
          bay: 'app',
          x: Math.round(content.x + Number(appAnchorClient.x)),
          y: Math.round(content.y + Number(appAnchorClient.y)),
        };
      }

      const display = screen.getPrimaryDisplay();
      const b = display.bounds;
      return {
        bay: 'app',
        x: Math.round(b.x + b.width / 2),
        y: Math.round(b.y + 32),
      };
    }
  );

  ipcMain.on('kyro:window-control', (_event, action: string) => {
    if (!win || win.isDestroyed()) return;
    if (action === 'close') win.close();
    else if (action === 'minimize') win.minimize();
    else if (action === 'maximize') {
      if (win.isFullScreen()) win.setFullScreen(false);
      else if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    }
  });

  // Floating click-through custom arrow cursor overlay IPC
  ipcMain.on('kyro:cursor-update', (_event, payload) => {
    if (cursorHideTimer) {
      clearTimeout(cursorHideTimer);
      cursorHideTimer = null;
    }
    const overlay = createCursorOverlay();
    const display = screen.getDisplayNearestPoint({
      x: Math.round(Number(payload?.x) || 0),
      y: Math.round(Number(payload?.y) || 0),
    });
    const desired = display.bounds;
    const current = overlay.getBounds();
    if (
      current.x !== desired.x ||
      current.y !== desired.y ||
      current.width !== desired.width ||
      current.height !== desired.height
    ) {
      overlay.setBounds(desired);
    }
    if (!overlay.isVisible()) overlay.showInactive();
    const actualBounds = overlay.getBounds();
    const renderPayload = {
      ...payload,
      x: Math.round((Number(payload?.x) || 0) - actualBounds.x),
      y: Math.round((Number(payload?.y) || 0) - actualBounds.y),
      phase: payload?.phase || 'move',
      durationMs: Number.isFinite(Number(payload?.durationMs))
        ? Number(payload.durationMs)
        : undefined,
      visible: true,
    };
    lastCursorRenderPayload = renderPayload;
    if (!overlay.webContents.isLoading()) {
      overlay.webContents.send('kyro:cursor-render', renderPayload);
    }
  });

  ipcMain.on('kyro:cursor-hide', () => {
    if (cursorHideTimer) {
      clearTimeout(cursorHideTimer);
      cursorHideTimer = null;
    }
    lastCursorRenderPayload = { visible: false };
    if (cursorWin && !cursorWin.isDestroyed()) {
      cursorWin.webContents.send('kyro:cursor-render', { visible: false });
      cursorHideTimer = setTimeout(() => {
        cursorHideTimer = null;
        if (cursorWin && !cursorWin.isDestroyed()) cursorWin.hide();
      }, 240);
    }
  });

  ipcMain.on('kyro:cursor-bay-state', (_event, payload) => {
    if (typeof payload?.computerMode === 'boolean') {
      notchComputerMode = payload.computerMode;
    }
    if (typeof payload?.departed === 'boolean') {
      notchCursorDeparted = payload.departed;
    }
    if (typeof payload?.paused === 'boolean') {
      notchCursorPaused = payload.paused;
    }
    if (payload?.activeBay === 'app' || payload?.activeBay === 'notch' || payload?.activeBay === null) {
      notchActiveBay = payload.activeBay;
    }
    syncNotchOverlay(false);
  });

  ipcMain.on('kyro:notch-bay-rect', (_event, payload) => {
    const bx = Number(payload?.x);
    const by = Number(payload?.y);
    if (Number.isFinite(bx) && Number.isFinite(by)) {
      notchCursorBayOffset = { x: Math.round(bx), y: Math.round(by) };
    }
  });

  ipcMain.on('kyro:notch-toggle', (_event, payload) => {
    if (typeof payload?.open === 'boolean') {
      notchPinnedOpen = payload.open;
    } else {
      notchPinnedOpen = !notchPinnedOpen;
    }
    notchManuallyDismissed = !notchPinnedOpen;
    syncNotchOverlay(notchPinnedOpen);
  });

  // Notch HUD updates: show at notch automatically when unfocused, OR always when pinned open
  ipcMain.on('kyro:notch-update', (_event, payload) => {
    if (typeof payload?.enabled === 'boolean' && !notchPinnedOpen) {
      notchManuallyDismissed = !payload.enabled;
    }
    lastNotchPayload = payload ? { ...payload } : null;
    syncNotchOverlay(false);
  });

  ipcMain.on('kyro:notch-level', (_event, payload) => {
    if (notchWin && !notchWin.isDestroyed() && notchWin.isVisible()) {
      notchWin.webContents.send('kyro:notch-level', payload);
    }
  });

  ipcMain.on('kyro:notch-move', (_event, payload) => {
    if (!notchWin || notchWin.isDestroyed()) return;
    const rawX = Math.round(Number(payload?.x));
    const rawY = Math.round(Number(payload?.y));
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return;
    const [nw, nh] = notchWin.getSize();
    const display = screen.getDisplayNearestPoint({ x: rawX + nw / 2, y: rawY + nh / 2 });
    const b = display.bounds;
    const clampedX = Math.min(b.x + b.width - nw, Math.max(b.x, rawX));
    const clampedY = Math.min(b.y + b.height - nh, Math.max(b.y, rawY));
    notchCustomPos = { x: clampedX, y: clampedY };
    notchWin.setPosition(clampedX, clampedY, false);
  });

  ipcMain.on('kyro:notch-action', (_event, action) => {
    if (action?.type === 'open') {
      notchPinnedOpen = false;
      notchManuallyDismissed = false;
      if (process.platform === 'darwin') {
        app.focus({ steal: true });
      }
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
      syncNotchOverlay(false);
      if (win && !win.isDestroyed()) {
        win.webContents.send('kyro:notch-action', action);
      }
      return;
    }
    if (
      action?.type === 'toggle-mute' ||
      action?.type === 'toggle-computer' ||
      action?.type === 'resume-computer'
    ) {
      if (win && !win.isDestroyed()) {
        win.webContents.send('kyro:notch-action', action);
      }
      // Keep focus on whatever app the user is currently using
      if (notchWin && !notchWin.isDestroyed()) {
        notchWin.blur();
      }
      return;
    }
    if (action?.type === 'stop') {
      notchPinnedOpen = false;
      notchManuallyDismissed = true;
      lastNotchPayload = { ...(lastNotchPayload || {}), visible: false, caption: '' };
      if (notchWin && !notchWin.isDestroyed()) {
        notchWin.webContents.send('kyro:notch-render', buildNotchRenderPayload(false));
        notchWin.hide();
      }
      emitNotchState(false);
    }
    if (win && !win.isDestroyed()) {
      win.webContents.send('kyro:notch-action', action);
    }
  });

  // Dynamic global shortcuts registered from Settings -> Shortcuts
  const registerDynamicShortcuts = (
    items: Array<{ id?: string; accelerator?: string; actionType?: string; value?: string; label?: string }>
  ) => {
    globalShortcut.unregisterAll();
    const stopItem = items.find((s) => s.actionType === 'stop_computer' && s.accelerator);
    let stopRegistered = false;

    for (const item of items) {
      const accel = typeof item.accelerator === 'string' ? item.accelerator.trim() : '';
      if (!accel) continue;
      try {
        const ok = globalShortcut.register(accel, () => {
          if (item.actionType === 'stop_computer') {
            if (win && !win.isDestroyed()) {
              win.webContents.send('kyro:computer-stop');
            } else if (cursorWin && !cursorWin.isDestroyed()) {
              cursorWin.webContents.send('kyro:cursor-render', { visible: false });
              cursorWin.hide();
            }
            return;
          }
          if (item.actionType === 'toggle_notch') {
            // Toggle Floating Notch HUD directly on whichever display is active without stealing focus
            notchPinnedOpen = !notchPinnedOpen;
            notchManuallyDismissed = !notchPinnedOpen;
            syncNotchOverlay(notchPinnedOpen);
            return;
          }
          if (
            item.actionType === 'toggle_assistant' ||
            item.actionType === 'toggle_recording' ||
            item.actionType === 'new_chat' ||
            item.actionType === 'open_search' ||
            item.actionType === 'open_settings'
          ) {
            if (process.platform === 'darwin') app.focus({ steal: true });
            if (win && !win.isDestroyed()) {
              if (win.isMinimized()) win.restore();
              win.show();
              win.focus();
            }
          }
          if (win && !win.isDestroyed()) {
            win.webContents.send('kyro:shortcut-fired', item);
          }
        });
        if (ok && item.actionType === 'stop_computer') stopRegistered = true;
      } catch (err) {
        console.warn('[Shortcuts] Failed to register:', accel, err);
      }
    }

    // Always keep emergency stop fallback if not already registered
    if (!stopRegistered && !stopItem) {
      try {
        globalShortcut.register('CommandOrControl+Shift+Escape', () => {
          if (win && !win.isDestroyed()) {
            win.webContents.send('kyro:computer-stop');
          } else if (cursorWin && !cursorWin.isDestroyed()) {
            cursorWin.webContents.send('kyro:cursor-render', { visible: false });
            cursorWin.hide();
          }
        });
      } catch {
        // ignore if unavailable
      }
    }
  };

  ipcMain.on('kyro:register-shortcuts', (_event, payload) => {
    if (Array.isArray(payload)) {
      registerDynamicShortcuts(payload);
    }
  });

  // Register safe default global shortcuts immediately until renderer syncs saved overrides
  registerDynamicShortcuts([
    { id: 'toggle-mute', accelerator: 'CommandOrControl+Shift+M', actionType: 'toggle_mute', label: 'Mute / Unmute Mic' },
    { id: 'toggle-speaker', accelerator: 'CommandOrControl+Shift+S', actionType: 'toggle_speaker', label: 'Speaker Output' },
    { id: 'toggle-assistant', accelerator: 'CommandOrControl+Shift+V', actionType: 'toggle_assistant', label: 'Voice Assistant Dock' },
    { id: 'toggle-recording', accelerator: 'CommandOrControl+Shift+D', actionType: 'toggle_recording', label: 'Start / Stop Recording' },
    { id: 'toggle-computer', accelerator: 'CommandOrControl+Shift+C', actionType: 'toggle_computer', label: 'Computer Control' },
    { id: 'toggle-notch', accelerator: 'CommandOrControl+Shift+N', actionType: 'toggle_notch', label: 'Floating Notch HUD' },
    { id: 'stop-computer', accelerator: 'CommandOrControl+Shift+Escape', actionType: 'stop_computer', label: 'Stop Computer Control' },
  ]);

  void startBundledBackendIfNeeded();
  createWindow();
});
