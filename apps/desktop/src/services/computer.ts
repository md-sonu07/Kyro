import { getApiBaseUrl, loadStoredSettings } from './api';

export type CursorPresetId =
  | 'sky-arrow'
  | 'obsidian-amber'
  | 'classic-light'
  | 'neon-emerald'
  | 'custom';

export const CURSOR_ANCHOR_ID = 'kyro-top-cursor-anchor';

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
}

export interface ComputerEvent {
  event: 'start' | 'cursor' | 'step' | 'done' | 'interrupted' | 'error';
  goal?: string;
  step?: number;
  max_steps?: number;
  action?: string;
  x?: number;
  y?: number;
  clicking?: boolean;
  label?: string;
  summary?: string;
  ok?: boolean;
  message?: string;
  needs_permission?: 'accessibility' | 'screen_recording';
}

const getElectronAPI = () => (window as any).electronAPI;

export function getStoredCursorConfig(): CursorStyleConfig {
  const s = loadStoredSettings();
  return {
    cursorStyle: (s?.cursorStyle as CursorPresetId) || 'sky-arrow',
    customCursorUrl: typeof s?.customCursorUrl === 'string' ? s.customCursorUrl : '',
    cursorHotspotX: Number.isFinite(Number(s?.cursorHotspotX)) ? Number(s?.cursorHotspotX) : 0,
    cursorHotspotY: Number.isFinite(Number(s?.cursorHotspotY)) ? Number(s?.cursorHotspotY) : 0,
  };
}

export function getTopCursorAnchorScreenPoint(): { x: number; y: number } {
  const el = document.getElementById(CURSOR_ANCHOR_ID);
  if (el) {
    const rect = el.getBoundingClientRect();
    const chromeOffsetY = Math.max(0, window.outerHeight - window.innerHeight);
    return {
      x: Math.round(window.screenX + rect.left + rect.width / 2),
      y: Math.round(window.screenY + chromeOffsetY + rect.top + rect.height / 2),
    };
  }
  return { x: Math.round(window.screen.width - 140), y: 40 };
}

export function updateOverlayCursor(payload: {
  x: number;
  y: number;
  clicking?: boolean;
  label?: string;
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

export function returnCursorToAnchorThenHide(): void {
  const home = getTopCursorAnchorScreenPoint();
  updateOverlayCursor({ x: home.x, y: home.y, label: '' });
  setTimeout(() => hideOverlayCursor(), 260);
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

export async function stopComputerControl(): Promise<void> {
  returnCursorToAnchorThenHide();
  await fetch(`${getApiBaseUrl()}/computer/stop`, { method: 'POST' }).catch(() => {});
}

export async function moveComputerCursor(x: number, y: number, label = 'Cairo'): Promise<void> {
  const home = getTopCursorAnchorScreenPoint();
  updateOverlayCursor({ x: home.x, y: home.y, label: '' });
  await new Promise((r) => setTimeout(r, 80));
  updateOverlayCursor({ x, y, label });
  await fetch(`${getApiBaseUrl()}/computer/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ x, y, smooth: true }),
  }).catch(() => {});
}

export async function runComputerControl(
  goal: string,
  onEvent: (evt: ComputerEvent) => void,
  signal?: AbortSignal,
  maxSteps = 12
): Promise<void> {
  // Lift off from the top-right Computer Control symbol just like Skydive
  const home = getTopCursorAnchorScreenPoint();
  updateOverlayCursor({ x: home.x, y: home.y, label: 'Starting...' });

  const apiKey = loadStoredSettings()?.providers?.gemini?.apiKey || undefined;
  const response = await fetch(`${getApiBaseUrl()}/computer/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ goal, max_steps: maxSteps, api_key: apiKey }),
    signal,
  });

  if (!response.ok || !response.body) {
    returnCursorToAnchorThenHide();
    throw new Error(`Computer control failed: HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let returnedHome = false;

  const returnHomeOnce = () => {
    if (returnedHome) return;
    returnedHome = true;
    returnCursorToAnchorThenHide();
  };

  const processBlock = (block: string) => {
    const trimmed = block.trim();
    if (!trimmed.startsWith('data: ')) return;
    try {
      const evt = JSON.parse(trimmed.slice(6)) as ComputerEvent;
      if (evt.event === 'cursor' && typeof evt.x === 'number' && typeof evt.y === 'number') {
        updateOverlayCursor({
          x: evt.x,
          y: evt.y,
          clicking: evt.clicking,
          label: evt.label || evt.action,
        });
      } else if (evt.event === 'done' || evt.event === 'interrupted' || evt.event === 'error') {
        returnHomeOnce();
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
    returnHomeOnce();
  }
}
