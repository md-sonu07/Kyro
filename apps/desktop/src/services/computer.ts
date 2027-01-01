import { getApiBaseUrl, loadStoredSettings } from './api';

export type CursorPresetId =
  | 'sky-arrow'
  | 'obsidian-amber'
  | 'classic-light'
  | 'neon-emerald'
  | 'custom';

export const CURSOR_ANCHOR_ID = 'kyro-composer-cursor-anchor';
export const CURSOR_BAY_STATE_EVENT = 'kyro-cursor-bay-state';

export type CursorAnimPhase = 'emerge' | 'move' | 'paused' | 'return';

export interface CursorBayState {
  computerMode: boolean;
  departed: boolean;
  paused: boolean;
  justDocked?: boolean;
  activeBay?: 'app' | 'notch' | null;
}

export interface CursorStyleConfig {
  cursorStyle: CursorPresetId;
  customCursorUrl?: string;
  cursorHotspotX?: number;
  cursorHotspotY?: number;
}

export interface ComputerStatus {
  platform: string;
  quartz_available: boolean;
  accessibility_trusted: boolean;
  screen_recording_allowed: boolean;
  display: { width: number; height: number };
  cursor: { x: number; y: number };
  vision_available: boolean;
  running: boolean;
  paused?: boolean;
}

export interface ComputerEvent {
  event: 'start' | 'cursor' | 'step' | 'paused' | 'resumed' | 'done' | 'interrupted' | 'error';
  goal?: string;
  step?: number;
  max_steps?: number;
  action?: string;
  x?: number;
  y?: number;
  clicking?: boolean;
  label?: string;
  summary?: string;
  reason?: string;
  ok?: boolean;
  message?: string;
  needs_permission?: 'accessibility' | 'screen_recording';
}

const getElectronAPI = () => (window as any).electronAPI;

let currentBayState: CursorBayState = {
  computerMode: false,
  departed: false,
  paused: false,
  justDocked: false,
  activeBay: null,
};
let dockClearTimer: number | null = null;
let returnInFlight: Promise<void> | null = null;

export function getCursorBayState(): CursorBayState {
  return { ...currentBayState };
}

export function setCursorBayState(patch: Partial<CursorBayState>): void {
  currentBayState = { ...currentBayState, ...patch };
  if (patch.justDocked) {
    if (dockClearTimer !== null) window.clearTimeout(dockClearTimer);
    dockClearTimer = window.setTimeout(() => {
      dockClearTimer = null;
      if (currentBayState.justDocked) {
        currentBayState = { ...currentBayState, justDocked: false };
        window.dispatchEvent(
          new CustomEvent<CursorBayState>(CURSOR_BAY_STATE_EVENT, {
            detail: { ...currentBayState },
          })
        );
      }
    }, 380);
  }
  window.dispatchEvent(
    new CustomEvent<CursorBayState>(CURSOR_BAY_STATE_EVENT, {
      detail: { ...currentBayState },
    })
  );
  try {
    getElectronAPI()?.send?.('kyro:cursor-bay-state', {
      computerMode: currentBayState.computerMode,
      departed: currentBayState.departed,
      paused: currentBayState.paused,
      activeBay: currentBayState.activeBay ?? null,
    });
  } catch {
    // ignore outside Electron
  }
}

export function getStoredCursorConfig(): CursorStyleConfig {
  const s = loadStoredSettings();
  return {
    cursorStyle: (s?.cursorStyle as CursorPresetId) || 'sky-arrow',
    customCursorUrl: typeof s?.customCursorUrl === 'string' ? s.customCursorUrl : '',
    cursorHotspotX: Number.isFinite(Number(s?.cursorHotspotX)) ? Number(s?.cursorHotspotX) : 0,
    cursorHotspotY: Number.isFinite(Number(s?.cursorHotspotY)) ? Number(s?.cursorHotspotY) : 0,
  };
}

function getAppAnchorClientPoint(): { x: number; y: number } | null {
  const el = document.getElementById(CURSOR_ANCHOR_ID);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  // Exact arrow tip of the 16×16 MousePointer2 icon centered inside the composer button
  return {
    x: Math.round(rect.left + rect.width / 2 - 5),
    y: Math.round(rect.top + rect.height / 2 - 6),
  };
}

export function getTopCursorAnchorScreenPoint(): { x: number; y: number } {
  const pt = getAppAnchorClientPoint();
  if (pt) {
    const chromeOffsetY = Math.max(0, window.outerHeight - window.innerHeight);
    return {
      x: Math.round(window.screenX + pt.x),
      y: Math.round(window.screenY + chromeOffsetY + pt.y),
    };
  }
  return { x: Math.round(window.screen.width * 0.5), y: 28 };
}

export async function resolveCursorHome(): Promise<{ bay: 'app' | 'notch'; x: number; y: number }> {
  const api = getElectronAPI();
  const clientPt = getAppAnchorClientPoint();
  if (api?.invoke) {
    try {
      const res = await api.invoke('kyro:get-cursor-home', clientPt);
      if (
        res &&
        Number.isFinite(Number(res.x)) &&
        Number.isFinite(Number(res.y))
      ) {
        return {
          bay: res.bay === 'app' ? 'app' : 'notch',
          x: Math.round(Number(res.x)),
          y: Math.round(Number(res.y)),
        };
      }
    } catch {
      // fall through to browser fallback
    }
  }
  const fallback = getTopCursorAnchorScreenPoint();
  return { bay: clientPt ? 'app' : 'notch', x: fallback.x, y: fallback.y };
}

export function updateOverlayCursor(payload: {
  x: number;
  y: number;
  clicking?: boolean;
  label?: string;
  phase?: CursorAnimPhase;
  durationMs?: number;
}): void {
  try {
    getElectronAPI()?.send?.('kyro:cursor-update', {
      ...payload,
      ...getStoredCursorConfig(),
    });
  } catch {
    // ignore outside Electron
  }
}

export function hideOverlayCursor(): void {
  try {
    getElectronAPI()?.send?.('kyro:cursor-hide');
  } catch {
    // ignore outside Electron
  }
}

export async function emergeCursorFromHome(label = 'Starting...'): Promise<{ bay: 'app' | 'notch'; x: number; y: number }> {
  const home = await resolveCursorHome();
  setCursorBayState({ departed: true, paused: false, justDocked: false, activeBay: home.bay });
  updateOverlayCursor({ x: home.x, y: home.y, label, phase: 'emerge' });
  await new Promise((r) => setTimeout(r, 170));
  return home;
}

export async function returnCursorToHome(keepComputerMode = true): Promise<void> {
  if (returnInFlight) {
    await returnInFlight;
    if (!keepComputerMode) setCursorBayState({ computerMode: false });
    return;
  }
  const task = (async () => {
    const home = await resolveCursorHome();
    updateOverlayCursor({
      x: home.x,
      y: home.y,
      label: '',
      phase: 'return',
      durationMs: 380,
    });
    // Seat the visible cursor inside its active resting bay right as the glide arrives (zero blank frame)
    await new Promise((r) => setTimeout(r, 380));
    setCursorBayState({
      computerMode: keepComputerMode ? currentBayState.computerMode : false,
      departed: false,
      paused: false,
      justDocked: keepComputerMode,
      activeBay: home.bay,
    });
    await new Promise((r) => setTimeout(r, 90));
    hideOverlayCursor();
  })();
  returnInFlight = task;
  try {
    await task;
  } finally {
    returnInFlight = null;
  }
}

export function returnCursorToAnchorThenHide(): void {
  void returnCursorToHome(true);
}

export async function getComputerStatus(): Promise<ComputerStatus | null> {
  try {
    const res = await fetch(`${getApiBaseUrl()}/computer/status`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function openPrivacySettings(pane: 'accessibility' | 'screen_recording'): Promise<void> {
  await fetch(`${getApiBaseUrl()}/computer/open-settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pane }),
  }).catch(() => {});
}

export async function pauseComputerControl(): Promise<void> {
  await fetch(`${getApiBaseUrl()}/computer/pause`, { method: 'POST' }).catch(() => {});
  setCursorBayState({ paused: true });
}

export async function resumeComputerControl(): Promise<void> {
  await fetch(`${getApiBaseUrl()}/computer/resume`, { method: 'POST' }).catch(() => {});
  setCursorBayState({ paused: false });
}

export async function stopComputerControl(turnOffMode = false): Promise<void> {
  await fetch(`${getApiBaseUrl()}/computer/stop`, { method: 'POST' }).catch(() => {});
  if (currentBayState.departed) {
    await returnCursorToHome(!turnOffMode);
  } else {
    hideOverlayCursor();
    setCursorBayState({
      computerMode: turnOffMode ? false : currentBayState.computerMode,
      departed: false,
      paused: false,
    });
  }
}

export async function moveComputerCursor(
  x: number,
  y: number,
  label = 'Kyro',
  moveRealMouse = false
): Promise<void> {
  await emergeCursorFromHome(label);
  updateOverlayCursor({ x, y, clicking: true, label, phase: 'move', durationMs: 340 });
  if (moveRealMouse) {
    await fetch(`${getApiBaseUrl()}/computer/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ x, y, smooth: true, move_real_mouse: true }),
    }).catch(() => {});
  }
  await new Promise((r) => setTimeout(r, 1200));
  await returnCursorToHome(true);
}

export async function runComputerControl(
  goal: string,
  onEvent: (evt: ComputerEvent) => void,
  signal?: AbortSignal,
  maxSteps = 16
): Promise<void> {
  await emergeCursorFromHome('Starting...');

  const apiKey = loadStoredSettings()?.providers?.gemini?.apiKey || undefined;
  let response: Response;
  try {
    response = await fetch(`${getApiBaseUrl()}/computer/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal, max_steps: maxSteps, api_key: apiKey }),
      signal,
    });
  } catch (err) {
    await returnCursorToHome(true);
    throw err;
  }

  if (!response.ok || !response.body) {
    await returnCursorToHome(true);
    throw new Error(`Computer control failed: HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let returnedHome = false;
  let lastX = Math.round(window.screen.width * 0.5);
  let lastY = Math.round(window.screen.height * 0.45);

  const returnHomeOnce = async () => {
    if (returnedHome) return;
    returnedHome = true;
    await returnCursorToHome(true);
  };

  const processBlock = (block: string) => {
    const trimmed = block.trim();
    if (!trimmed.startsWith('data: ')) return;
    try {
      const evt = JSON.parse(trimmed.slice(6)) as ComputerEvent;
      if (evt.event === 'cursor' && typeof evt.x === 'number' && typeof evt.y === 'number') {
        lastX = evt.x;
        lastY = evt.y;
        setCursorBayState({ departed: true, paused: false });
        updateOverlayCursor({
          x: evt.x,
          y: evt.y,
          clicking: evt.clicking,
          label: evt.label || evt.action,
          phase: 'move',
        });
      } else if (evt.event === 'paused') {
        const px = typeof evt.x === 'number' ? evt.x : lastX;
        const py = typeof evt.y === 'number' ? evt.y : lastY;
        setCursorBayState({ departed: true, paused: true });
        updateOverlayCursor({
          x: px,
          y: py,
          clicking: false,
          label: evt.message || 'Paused — cursor moved',
          phase: 'paused',
        });
      } else if (evt.event === 'resumed') {
        setCursorBayState({ departed: true, paused: false });
        updateOverlayCursor({
          x: lastX,
          y: lastY,
          clicking: false,
          label: 'Resuming...',
          phase: 'move',
        });
      } else if (evt.event === 'done' || evt.event === 'interrupted' || evt.event === 'error') {
        void returnHomeOnce();
      }
      onEvent(evt);
    } catch {
      // ignore malformed SSE chunk
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';
      for (const b of blocks) processBlock(b);
    }
    if (buffer.trim()) processBlock(buffer);
  } finally {
    await returnHomeOnce();
  }
}
