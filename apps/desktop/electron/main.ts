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
  const display = screen.getPrimaryDisplay();
  const { x, y, width } = display.bounds;
  const notchWidth = 360;
  const notchHeight = 52;

  notchWin = new BrowserWindow({
    x: Math.round(x + (width - notchWidth) / 2),
    y: y + 4,
    width: notchWidth,
    height: notchHeight,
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

  notchWin.setAlwaysOnTop(true, 'screen-saver');
  notchWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  if (process.env.VITE_DEV_SERVER_URL) {
    notchWin.loadURL(`${process.env.VITE_DEV_SERVER_URL}/notch.html`);
  } else {
    notchWin.loadFile(path.join(RENDERER_DIST, 'notch.html'));
  }

  notchWin.on('closed', () => {
    notchWin = null;
  });

  return notchWin;
}

function isMainWindowVisibleAndFocused(): boolean {
  if (!win || win.isDestroyed()) return false;
  return win.isVisible() && !win.isMinimized() && win.isFocused();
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
  cursorWin.setAlwaysOnTop(true, 'screen-saver');
  cursorWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  if (process.env.VITE_DEV_SERVER_URL) {
    cursorWin.loadURL(`${process.env.VITE_DEV_SERVER_URL}/cursor.html`);
  } else {
    cursorWin.loadFile(path.join(RENDERER_DIST, 'cursor.html'));
  }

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
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0B0F19',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  win.setWindowButtonVisibility(true);
  win.on('ready-to-show', () => win?.setWindowButtonVisibility(true));
  win.on('show', () => win?.setWindowButtonVisibility(true));
  win.on('focus', () => win?.setWindowButtonVisibility(true));
  win.on('restore', () => win?.setWindowButtonVisibility(true));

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
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:platform', () => process.platform);

  // Floating click-through custom arrow cursor overlay IPC
  ipcMain.on('kyro:cursor-update', (_event, payload) => {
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
    // Convert global screen coordinates into overlay-window-local coordinates so arrow tip aligns accurately (even below macOS notch/menu bar)
    const actualBounds = overlay.getBounds();
    overlay.webContents.send('kyro:cursor-render', {
      ...payload,
      x: Math.round((Number(payload?.x) || 0) - actualBounds.x),
      y: Math.round((Number(payload?.y) || 0) - actualBounds.y),
      visible: true,
    });
  });

  ipcMain.on('kyro:cursor-hide', () => {
    if (cursorWin && !cursorWin.isDestroyed()) {
      cursorWin.webContents.send('kyro:cursor-render', { visible: false });
      setTimeout(() => {
        if (cursorWin && !cursorWin.isDestroyed()) cursorWin.hide();
      }, 220);
    }
  });

  // Notch HUD updates: show at notch ONLY when main window is hidden/minimized/unfocused
  ipcMain.on('kyro:notch-update', (_event, payload) => {
    const showAtNotch = Boolean(payload?.visible) && !isMainWindowVisibleAndFocused();
    if (!showAtNotch) {
      if (notchWin && !notchWin.isDestroyed() && notchWin.isVisible()) {
        notchWin.webContents.send('kyro:notch-render', { visible: false });
        setTimeout(() => {
          if (notchWin && !notchWin.isDestroyed()) notchWin.hide();
        }, 180);
      }
      return;
    }
    const overlay = createNotchOverlay();
    if (!overlay.isVisible()) overlay.showInactive();
    overlay.webContents.send('kyro:notch-render', { ...payload, visible: true });
  });

  ipcMain.on('kyro:notch-action', (_event, action) => {
    if (action?.type === 'open') {
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
      if (notchWin && !notchWin.isDestroyed()) {
        notchWin.webContents.send('kyro:notch-render', { visible: false });
        notchWin.hide();
      }
      return;
    }
    if (win && !win.isDestroyed()) {
      win.webContents.send('kyro:notch-action', action);
    }
  });

  // Global emergency interrupt hotkey: Cmd+Shift+Escape
  globalShortcut.register('CommandOrControl+Shift+Escape', () => {
    if (cursorWin && !cursorWin.isDestroyed()) {
      cursorWin.webContents.send('kyro:cursor-render', { visible: false });
      cursorWin.hide();
    }
    if (win && !win.isDestroyed()) {
      win.webContents.send('kyro:computer-stop');
    }
  });

  void startBundledBackendIfNeeded();
  createWindow();
  // Create overlays lazily/hidden so macOS window traffic lights stay rock-solid when idle
  win?.on('focus', () => {
    if (notchWin && !notchWin.isDestroyed()) {
      notchWin.webContents.send('kyro:notch-render', { visible: false });
      notchWin.hide();
    }
    win?.setWindowButtonVisibility(true);
  });
});
