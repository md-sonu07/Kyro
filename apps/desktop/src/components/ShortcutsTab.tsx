import React, { useState, useEffect } from 'react';
import { Keyboard, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { Button, Checkbox, Dropdown, Input } from './ui';
import {
  formatAccelerator,
  keyboardEventToAccelerator,
  loadShortcuts,
  resetShortcutsToDefault,
  saveShortcuts,
  ShortcutActionType,
  ShortcutItem,
  SHORTCUTS_UPDATED_EVENT,
} from '../services/shortcuts';

const CUSTOM_ACTION_OPTIONS: Array<{ value: ShortcutActionType; label: string }> = [
  { value: 'command', label: 'Mac Command' },
  { value: 'open_url', label: 'Open URL' },
  { value: 'toggle_mute', label: 'Toggle Mic Mute' },
  { value: 'toggle_speaker', label: 'Toggle Speaker' },
  { value: 'toggle_assistant', label: 'Toggle Voice Dock' },
  { value: 'toggle_recording', label: 'Start / Stop Recording' },
  { value: 'toggle_computer', label: 'Toggle Computer Control' },
  { value: 'toggle_notch', label: 'Toggle Floating Notch HUD' },
  { value: 'new_chat', label: 'New Chat' },
  { value: 'open_search', label: 'Search Chats' },
  { value: 'open_settings', label: 'Open Settings' },
];

export const ShortcutsTab: React.FC = () => {
  const [shortcuts, setShortcuts] = useState<ShortcutItem[]>(() => loadShortcuts());
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState('');
  const [newAction, setNewAction] = useState<ShortcutActionType>('command');
  const [newValue, setNewValue] = useState('');
  const [newAccel, setNewAccel] = useState('');
  const [newGlobal, setNewGlobal] = useState(true);
  const [isRecordingNew, setIsRecordingNew] = useState(false);

  useEffect(() => {
    const sync = () => setShortcuts(loadShortcuts());
    window.addEventListener(SHORTCUTS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SHORTCUTS_UPDATED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!recordingId && !isRecordingNew) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        setRecordingId(null);
        setIsRecordingNew(false);
        return;
      }
      const combo = keyboardEventToAccelerator(e);
      if (!combo) return;
      if (isRecordingNew) {
        setNewAccel(combo);
        setIsRecordingNew(false);
        return;
      }
      if (recordingId) {
        const next = shortcuts.map((s) =>
          s.id === recordingId ? { ...s, accelerator: combo } : s
        );
        setShortcuts(next);
        saveShortcuts(next);
        setRecordingId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [recordingId, isRecordingNew, shortcuts]);

  const updateItem = (id: string, patch: Partial<ShortcutItem>) => {
    const next = shortcuts.map((s) => (s.id === id ? { ...s, ...patch } : s));
    setShortcuts(next);
    saveShortcuts(next);
  };

  const deleteCustom = (id: string) => {
    const next = shortcuts.filter((s) => s.id !== id);
    setShortcuts(next);
    saveShortcuts(next);
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim();
    if (!label) return;
    if ((newAction === 'command' || newAction === 'open_url') && !newValue.trim()) return;
    const item: ShortcutItem = {
      id: `custom-${Date.now()}`,
      label,
      description:
        newAction === 'command' || newAction === 'open_url'
          ? newValue.trim()
          : CUSTOM_ACTION_OPTIONS.find((o) => o.value === newAction)?.label || label,
      accelerator: newAccel,
      enabled: true,
      global: newGlobal,
      actionType: newAction,
      value: newAction === 'command' || newAction === 'open_url' ? newValue.trim() : undefined,
      custom: true,
    };
    const next = [...shortcuts, item];
    setShortcuts(next);
    saveShortcuts(next);
    setNewLabel('');
    setNewValue('');
    setNewAccel('');
  };

  const handleReset = () => {
    setRecordingId(null);
    setIsRecordingNew(false);
    setShortcuts(resetShortcutsToDefault());
  };

  const builtIns = shortcuts.filter((s) => !s.custom);
  const customs = shortcuts.filter((s) => s.custom);
  const needsValue = newAction === 'command' || newAction === 'open_url';

  return (
    <div className="space-y-4">
      {/* Core App & Voice Shortcuts */}
      <div className="bg-[#FFFFFF] dark:bg-[#1E1E1E] border border-[#EAE4DB] dark:border-[#2E2E2E] rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#F4EFEA] dark:border-[#2A2A2A]">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-[#FAF6F0] dark:bg-[#262626] border border-[#EBE3D7] dark:border-[#323232] text-[#18181B] dark:text-[#ECECEC] flex items-center justify-center shrink-0">
              <Keyboard className="w-4 h-4" />
            </span>
            <div>
              <div className="text-xs font-bold text-[#18181B] dark:text-[#ECECEC]">
                Keyboard Shortcuts
              </div>
              <div className="text-[11px] text-[#8E887F]">
                Click any key combo to record a new shortcut (Esc to cancel)
              </div>
            </div>
          </div>
          <Button
            variant="secondary"
            size="xs"
            onClick={handleReset}
            icon={<RotateCcw className="w-3 h-3" />}
          >
            Reset Defaults
          </Button>
        </div>

        <div className="divide-y divide-[#F4EFEA] dark:divide-[#262626]">
          {builtIns.map((item) => {
            const isRec = recordingId === item.id;
            return (
              <div
                key={item.id}
                className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[#18181B] dark:text-[#ECECEC] truncate">
                      {item.label}
                    </span>
                    {item.global && (
                      <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded-full bg-[#FAF7F2] dark:bg-[#262626] border border-[#EAE4DB] dark:border-[#333333] text-[#71717A] dark:text-[#A3A3A3]">
                        Global
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#8E887F] truncate">{item.description}</div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsRecordingNew(false);
                      setRecordingId(isRec ? null : item.id);
                    }}
                    className={`min-w-[84px] px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                      isRec
                        ? 'bg-[#18181B] text-white border-[#18181B] dark:bg-[#ECECEC] dark:text-[#171717] dark:border-[#ECECEC] animate-pulse'
                        : 'bg-[#FAF7F2] hover:bg-[#F0EBE3] text-[#18181B] border-[#E5DFD5] dark:bg-[#262626] dark:hover:bg-[#303030] dark:text-[#ECECEC] dark:border-[#343434]'
                    }`}
                  >
                    {isRec ? 'Press keys…' : formatAccelerator(item.accelerator)}
                  </button>

                  {item.accelerator && (
                    <button
                      type="button"
                      onClick={() => updateItem(item.id, { accelerator: '' })}
                      title="Clear shortcut"
                      className="p-1 rounded-md text-[#8E887F] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}

                  <Checkbox
                    checked={item.enabled}
                    onChange={(checked) => updateItem(item.id, { enabled: checked })}
                    variant="switch"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Custom Shortcuts */}
      <div className="bg-[#FFFFFF] dark:bg-[#1E1E1E] border border-[#EAE4DB] dark:border-[#2E2E2E] rounded-2xl p-6 space-y-4">
        <div className="pb-3 border-b border-[#F4EFEA] dark:border-[#2A2A2A]">
          <div className="text-xs font-bold text-[#18181B] dark:text-[#ECECEC]">
            Custom Shortcuts
          </div>
          <div className="text-[11px] text-[#8E887F]">
            Add quick keys for apps, URLs, or actions — also triggerable by saying &ldquo;use shortcut &lt;name&gt;&rdquo;
          </div>
        </div>

        {customs.length > 0 && (
          <div className="divide-y divide-[#F4EFEA] dark:divide-[#262626]">
            {customs.map((item) => {
              const isRec = recordingId === item.id;
              return (
                <div
                  key={item.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#18181B] dark:text-[#ECECEC] truncate">
                        {item.label}
                      </span>
                      {item.global && (
                        <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded-full bg-[#FAF7F2] dark:bg-[#262626] border border-[#EAE4DB] dark:border-[#333333] text-[#71717A] dark:text-[#A3A3A3]">
                          Global
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-[#8E887F] truncate">
                      {item.description}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setIsRecordingNew(false);
                        setRecordingId(isRec ? null : item.id);
                      }}
                      className={`min-w-[84px] px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                        isRec
                          ? 'bg-[#18181B] text-white border-[#18181B] dark:bg-[#ECECEC] dark:text-[#171717]'
                          : 'bg-[#FAF7F2] hover:bg-[#F0EBE3] text-[#18181B] border-[#E5DFD5] dark:bg-[#262626] dark:text-[#ECECEC] dark:border-[#343434]'
                      }`}
                    >
                      {isRec ? 'Press keys…' : formatAccelerator(item.accelerator)}
                    </button>
                    <Checkbox
                      checked={item.enabled}
                      onChange={(checked) => updateItem(item.id, { enabled: checked })}
                      variant="switch"
                    />
                    <button
                      type="button"
                      onClick={() => deleteCustom(item.id)}
                      title="Delete custom shortcut"
                      className="p-1.5 rounded-md text-[#8E887F] hover:text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#3A1C1C] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <form onSubmit={handleAddCustom} className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <Input
            size="sm"
            label="Name"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="e.g. Open Chrome"
          />
          <Dropdown
            size="sm"
            label="Action"
            value={newAction}
            onChange={(val) => setNewAction(val as ShortcutActionType)}
            options={CUSTOM_ACTION_OPTIONS}
          />
          {needsValue && (
            <div className="sm:col-span-2">
              <Input
                size="sm"
                label={newAction === 'open_url' ? 'URL' : 'Command (e.g. open chrome, battery status)'}
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
                placeholder={newAction === 'open_url' ? 'https://github.com' : 'open chrome'}
              />
            </div>
          )}
          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => {
                setRecordingId(null);
                setIsRecordingNew((v) => !v);
              }}
              className={`h-8 px-3 rounded-lg text-[11px] font-mono font-semibold border transition-colors cursor-pointer flex-1 ${
                isRecordingNew
                  ? 'bg-[#18181B] text-white border-[#18181B] dark:bg-[#ECECEC] dark:text-[#171717] animate-pulse'
                  : 'bg-[#FAF7F2] hover:bg-[#F0EBE3] text-[#18181B] border-[#E5DFD5] dark:bg-[#262626] dark:text-[#ECECEC] dark:border-[#343434]'
              }`}
            >
              {isRecordingNew ? 'Press keys…' : formatAccelerator(newAccel)}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 pt-4">
            <Checkbox
              checked={newGlobal}
              onChange={(checked) => setNewGlobal(checked)}
              label="Global"
              variant="switch"
            />
            <Button
              type="submit"
              variant="primary"
              size="xs"
              icon={<Plus className="w-3.5 h-3.5" />}
            >
              Add Shortcut
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
