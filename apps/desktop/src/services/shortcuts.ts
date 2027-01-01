export type ShortcutActionType =
  | 'toggle_mute'
  | 'toggle_speaker'
  | 'toggle_assistant'
  | 'toggle_recording'
  | 'toggle_computer'
  | 'stop_computer'
  | 'toggle_notch'
  | 'new_chat'
  | 'open_search'
  | 'open_settings'
  | 'command'
  | 'open_url';

export interface ShortcutItem {
  id: string;
  label: string;
  description: string;
  accelerator: string;
  enabled: boolean;
  global: boolean;
  actionType: ShortcutActionType;
  value?: string;
  custom?: boolean;
}

export const SHORTCUTS_STORAGE_KEY = 'kyro_shortcuts';
export const SHORTCUTS_UPDATED_EVENT = 'kyro-shortcuts-updated';
export const SHORTCUT_TRIGGER_DICTATION_EVENT = 'kyro:trigger-dictation';

export const DEFAULT_SHORTCUTS: ShortcutItem[] = [
  {
    id: 'toggle-mute',
    label: 'Mute / Unmute Mic',
    description: 'Toggle live voice microphone',
    accelerator: 'CommandOrControl+Shift+M',
    enabled: true,
    global: true,
    actionType: 'toggle_mute',
  },
  {
    id: 'toggle-speaker',
    label: 'Speaker Output',
    description: 'Mute or enable spoken replies',
    accelerator: 'CommandOrControl+Shift+S',
    enabled: true,
    global: true,
    actionType: 'toggle_speaker',
  },
  {
    id: 'toggle-assistant',
    label: 'Voice Assistant Dock',
    description: 'Show or hide the inline Voice dock',
    accelerator: 'CommandOrControl+Shift+V',
    enabled: true,
    global: true,
    actionType: 'toggle_assistant',
  },
  {
    id: 'toggle-recording',
    label: 'Start / Stop Recording',
    description: 'Toggle live chat dictation wave',
    accelerator: 'CommandOrControl+Shift+D',
    enabled: true,
    global: true,
    actionType: 'toggle_recording',
  },
  {
    id: 'toggle-computer',
    label: 'Computer Control',
    description: 'Toggle screen arrow cursor mode',
    accelerator: 'CommandOrControl+Shift+C',
    enabled: true,
    global: true,
    actionType: 'toggle_computer',
  },
  {
    id: 'toggle-notch',
    label: 'Floating Notch HUD',
    description: 'Show or hide the Notch HUD on the active display',
    accelerator: 'CommandOrControl+Shift+N',
    enabled: true,
    global: true,
    actionType: 'toggle_notch',
  },
  {
    id: 'stop-computer',
    label: 'Stop Computer Control',
    description: 'Emergency stop for screen actions',
    accelerator: 'CommandOrControl+Shift+Escape',
    enabled: true,
    global: true,
    actionType: 'stop_computer',
  },
  {
    id: 'new-chat',
    label: 'New Chat',
    description: 'Start a fresh conversation',
    accelerator: 'CommandOrControl+N',
    enabled: true,
    global: false,
    actionType: 'new_chat',
  },
  {
    id: 'open-search',
    label: 'Search Chats',
    description: 'Open universal search modal',
    accelerator: 'CommandOrControl+F',
    enabled: true,
    global: false,
    actionType: 'open_search',
  },
  {
    id: 'open-settings',
    label: 'Open Settings',
    description: 'Jump straight to Kyro settings',
    accelerator: 'CommandOrControl+,',
    enabled: true,
    global: false,
    actionType: 'open_settings',
  },
];

export function syncShortcutsToElectron(list: ShortcutItem[]): void {
  const api = (window as unknown as { electronAPI?: { send?: (ch: string, data: unknown) => void } })
    .electronAPI;
  if (!api?.send) return;
  const payload = list
    .filter((s) => s.enabled && s.global && s.accelerator.trim())
    .map((s) => ({
      id: s.id,
      accelerator: s.accelerator.trim(),
      actionType: s.actionType,
      value: s.value || '',
      label: s.label,
    }));
  api.send('kyro:register-shortcuts', payload);
}

export function loadShortcuts(): ShortcutItem[] {
  try {
    const raw = localStorage.getItem(SHORTCUTS_STORAGE_KEY);
    if (!raw) return DEFAULT_SHORTCUTS.map((s) => ({ ...s }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_SHORTCUTS.map((s) => ({ ...s }));

    const savedById = new Map<string, Partial<ShortcutItem>>();
    const customs: ShortcutItem[] = [];
    for (const item of parsed) {
      if (!item || typeof item.id !== 'string') continue;
      if (item.custom) {
        customs.push({
          id: item.id,
          label: String(item.label || 'Custom Shortcut'),
          description: String(item.description || item.value || 'Custom shortcut'),
          accelerator: String(item.accelerator || ''),
          enabled: item.enabled !== false,
          global: Boolean(item.global),
          actionType: (item.actionType || 'command') as ShortcutActionType,
          value: item.value ? String(item.value) : undefined,
          custom: true,
        });
      } else {
        savedById.set(item.id, item);
      }
    }

    const mergedBuiltins = DEFAULT_SHORTCUTS.map((def) => {
      const saved = savedById.get(def.id);
      if (!saved) return { ...def };
      return {
        ...def,
        accelerator: typeof saved.accelerator === 'string' ? saved.accelerator : def.accelerator,
        enabled: typeof saved.enabled === 'boolean' ? saved.enabled : def.enabled,
        global: typeof saved.global === 'boolean' ? saved.global : def.global,
      };
    });

    return [...mergedBuiltins, ...customs];
  } catch {
    return DEFAULT_SHORTCUTS.map((s) => ({ ...s }));
  }
}

export function saveShortcuts(list: ShortcutItem[]): void {
  try {
    localStorage.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
  syncShortcutsToElectron(list);
  window.dispatchEvent(new CustomEvent(SHORTCUTS_UPDATED_EVENT, { detail: list }));
}

export function resetShortcutsToDefault(): ShortcutItem[] {
  const defaults = DEFAULT_SHORTCUTS.map((s) => ({ ...s }));
  saveShortcuts(defaults);
  return defaults;
}

const isMac = () =>
  typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent || '');

export function formatAccelerator(accel: string): string {
  if (!accel) return 'Unset';
  const mac = isMac();
  const map: Record<string, string> = mac
    ? {
        CommandOrControl: '⌘',
        Command: '⌘',
        Cmd: '⌘',
        Meta: '⌘',
        Control: '⌃',
        Ctrl: '⌃',
        Alt: '⌥',
        Option: '⌥',
        Shift: '⇧',
        Escape: 'Esc',
        Enter: '↵',
        Space: 'Space',
        ArrowUp: '↑',
        ArrowDown: '↓',
        ArrowLeft: '←',
        ArrowRight: '→',
      }
    : {
        CommandOrControl: 'Ctrl',
        Command: 'Meta',
        Cmd: 'Meta',
        Escape: 'Esc',
      };
  const sep = mac ? '' : '+';
  return accel
    .split('+')
    .map((part) => map[part] || (part.length === 1 ? part.toUpperCase() : part))
    .join(sep);
}

const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'OS']);

export function keyboardEventToAccelerator(e: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const parts: string[] = [];
  if (e.metaKey || e.ctrlKey) parts.push('CommandOrControl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');

  let key = e.key;
  if (key === ' ') key = 'Space';
  else if (key.length === 1) key = key.toUpperCase();
  else if (key === 'Esc') key = 'Escape';

  // Require at least one modifier key (or Escape / F-key) to avoid hijacking plain typing
  if (parts.length === 0 && !/^F\d{1,2}$/.test(key)) return null;

  parts.push(key);
  return parts.join('+');
}

export function eventMatchesAccelerator(e: KeyboardEvent, accel: string): boolean {
  if (!accel) return false;
  const tokens = accel.split('+').filter(Boolean);
  if (tokens.length === 0) return false;

  let needCmdOrCtrl = false;
  let needAlt = false;
  let needShift = false;
  let targetKey = '';

  for (const tok of tokens) {
    if (tok === 'CommandOrControl' || tok === 'Command' || tok === 'Cmd' || tok === 'Control' || tok === 'Ctrl') {
      needCmdOrCtrl = true;
    } else if (tok === 'Alt' || tok === 'Option') {
      needAlt = true;
    } else if (tok === 'Shift') {
      needShift = true;
    } else {
      targetKey = tok.toLowerCase();
    }
  }

  const hasCmdOrCtrl = e.metaKey || e.ctrlKey;
  if (hasCmdOrCtrl !== needCmdOrCtrl) return false;
  if (e.altKey !== needAlt) return false;
  if (e.shiftKey !== needShift) return false;

  const eventKey = e.key === ' ' ? 'space' : e.key.toLowerCase();
  return eventKey === targetKey;
}

export function matchShortcutByVoice(
  text: string,
  shortcuts: ShortcutItem[]
): ShortcutItem | null {
  const lower = text
    .trim()
    .toLowerCase()
    .replace(/^[\s.,!?;:।]+|[\s.,!?;:।]+$/g, '');
  const m = lower.match(
    /^(?:please\s+|can\s+you\s+)?(?:use|run|trigger|press|execute|activate)\s+(?:the\s+|my\s+)?(?:shortcut\s+)?(.+?)(?:\s+shortcut)?$/i
  );
  if (!m) return null;
  const target = m[1].trim();
  const explicitShortcutWord = /\bshortcut\b/.test(lower);
  if (!explicitShortcutWord && !target) return null;

  for (const s of shortcuts) {
    if (!s.enabled) continue;
    const lbl = s.label.toLowerCase();
    if (explicitShortcutWord && (lbl === target || lbl.includes(target) || target.includes(lbl))) {
      return s;
    }
    if (s.custom && (lbl === target || lbl.includes(target))) {
      return s;
    }
  }
  return null;
}
