import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search,
  MessageSquare,
  Terminal,
  Zap,
  CornerDownLeft,
  X,
  Loader2,
  Mic,
} from 'lucide-react';
import { ChatSession } from '../types';
import { executeCommand } from '../services/api';
import { executeRoutine, loadStoredRoutines } from '../services/routines';

interface SearchResultItem {
  id: string;
  group: 'Chats' | 'Routines' | 'Commands';
  title: string;
  subtitle: string;
  icon: React.ElementType;
  action: () => void | Promise<void>;
  isVoice?: boolean;
}

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  chatSessions: ChatSession[];
  onSelectSession: (id: string) => void;
  onNavigateTab: (tab: string) => void;
  onCommandResult?: (command: string, response: string) => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  isOpen,
  onClose,
  chatSessions,
  onSelectSession,
  onNavigateTab,
  onCommandResult,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setActiveIndex(0);
      setRunningId(null);
      setStatusMessage(null);
      return;
    }
    setTimeout(() => inputRef.current?.focus(), 20);
  }, [isOpen]);

  const savedRoutines = useMemo(() => {
    if (!isOpen) return [];
    return loadStoredRoutines();
  }, [isOpen]);

  const allItems = useMemo<SearchResultItem[]>(() => {
    const chats: SearchResultItem[] = chatSessions.map((session) => {
      const isVoice = session.mode === 'voice' || session.title.startsWith('🎤');
      const cleanTitle = session.title.replace(/^🎤\s*/, '').trim() || 'Untitled chat';
      const fallbackDesc = session.messages?.[0]?.content?.slice(0, 72) || 'Conversation';
      return {
        id: `chat-${session.id}`,
        group: 'Chats',
        title: cleanTitle,
        subtitle: (session.desc || fallbackDesc).replace(/[*#`_~]/g, ''),
        icon: isVoice ? Mic : MessageSquare,
        isVoice,
        action: () => {
          onSelectSession(session.id);
          onClose();
        },
      };
    });

    const commands: SearchResultItem[] = [
      { id: 'cmd-battery', title: 'Battery status', desc: 'Check Mac battery level & time left' },
      { id: 'cmd-dark', title: 'Toggle dark mode', desc: 'Switch macOS appearance mode' },
      { id: 'cmd-brightness', title: 'Set brightness to 80%', desc: 'Adjust display brightness' },
      { id: 'cmd-volume', title: 'Set volume to 50%', desc: 'Adjust macOS audio volume' },
      { id: 'cmd-specs', title: 'System info', desc: 'Show Mac hardware & OS details' },
    ].map((c) => ({
      id: c.id,
      group: 'Commands',
      title: c.title,
      subtitle: c.desc,
      icon: Terminal,
      action: async () => {
        setRunningId(c.id);
        setStatusMessage(null);
        try {
          const res = await executeCommand(c.title, undefined, true);
          const msg = res.text_response || 'Executed';
          setStatusMessage(msg);
          onCommandResult?.(c.title, msg);
          setTimeout(() => onClose(), 900);
        } catch (err: any) {
          setStatusMessage(`Failed: ${err?.message || 'error'}`);
        } finally {
          setRunningId(null);
        }
      },
    }));

    const routines: SearchResultItem[] = [
      ...savedRoutines.map((routine) => ({
        id: `routine-${routine.id}`,
        group: 'Routines' as const,
        title: routine.name,
        subtitle: routine.triggerPhrase
          ? `Trigger: "${routine.triggerPhrase}" · ${routine.steps.length} step${routine.steps.length === 1 ? '' : 's'}`
          : `${routine.steps.length} step${routine.steps.length === 1 ? '' : 's'}`,
        icon: Zap,
        action: async () => {
          setRunningId(`routine-${routine.id}`);
          setStatusMessage(null);
          try {
            const res = await executeRoutine(routine);
            setStatusMessage(res.summary);
            onCommandResult?.(routine.name, res.summary);
            setTimeout(() => onClose(), 900);
          } catch (err: any) {
            setStatusMessage(`Failed: ${err?.message || 'error'}`);
          } finally {
            setRunningId(null);
          }
        },
      })),
      {
        id: 'nav-automations',
        group: 'Routines' as const,
        title: 'Manage Automations',
        subtitle: 'Create, edit, and run multi-step routines',
        icon: Zap,
        action: () => {
          onNavigateTab('automations');
          onClose();
        },
      },
    ];

    return [...chats, ...routines, ...commands];
  }, [chatSessions, savedRoutines, onSelectSession, onNavigateTab, onClose, onCommandResult]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 12);
    return allItems.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
    );
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) =>
          filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        void filtered[activeIndex].action();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, filtered, activeIndex, onClose]);

  if (!isOpen) return null;

  const groupedOrder: Array<SearchResultItem['group']> = ['Chats', 'Routines', 'Commands'];
  let runningCounter = 0;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-start justify-center pt-[12vh] px-4 bg-black/45 backdrop-blur-sm font-sans"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-2xl overflow-hidden flex flex-col max-h-[68vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Search Input */}
        <div className="h-14 px-4 border-b border-[#EFE9DF] dark:border-[#2E2E2E] flex items-center gap-3 shrink-0">
          <Search className="w-4 h-4 text-[#8E887F] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats, routines, commands..."
            className="flex-1 text-sm bg-transparent text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none select-text"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              title="Clear search"
              className="p-1 rounded-md text-[#8E887F] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2E2E2E] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="Close"
            className="px-1.5 py-0.5 rounded-md border border-[#E5DFD5] dark:border-[#333333] text-[10px] font-mono text-[#8E887F] hover:text-[#18181B] dark:hover:text-[#ECECEC] cursor-pointer"
          >
            Esc
          </button>
        </div>

        {/* Status Toast for Executed Command */}
        {statusMessage && (
          <div className="px-4 py-2 bg-[#ECFDF5] dark:bg-[#14261E] border-b border-[#A7F3D0] dark:border-[#224435] text-xs font-medium text-[#047857] dark:text-[#34D399] truncate">
            {statusMessage}
          </div>
        )}

        {/* Results */}
        <div className="flex-1 overflow-y-auto no-scrollbar p-2 space-y-2">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#8E887F]">
              No matches found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            groupedOrder.map((group) => {
              const items = filtered.filter((it) => it.group === group);
              if (items.length === 0) return null;
              return (
                <div key={group}>
                  <div className="px-3 pt-1.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#8E887F]">
                    {group}
                  </div>
                  <div className="space-y-0.5">
                    {items.map((item) => {
                      const idx = runningCounter++;
                      const isActive = idx === activeIndex;
                      const Icon = item.icon;
                      const isRunning = runningId === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => void item.action()}
                          className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-[#FAF6F0] dark:bg-[#2C2C2C]'
                              : 'hover:bg-[#FAF7F2] dark:hover:bg-[#282828]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <span
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                item.isVoice
                                  ? 'bg-[#FEF3C7] text-[#B45309] dark:bg-[#3A2E14] dark:text-[#FBBF24]'
                                  : 'bg-[#F4EFEA] text-[#52525B] dark:bg-[#2E2E2E] dark:text-[#D4D4D4]'
                              }`}
                            >
                              {isRunning ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Icon className="w-3.5 h-3.5" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-medium text-[#18181B] dark:text-[#ECECEC] truncate">
                                {item.title}
                              </div>
                              <div className="text-[11px] text-[#8E887F] truncate">
                                {item.subtitle}
                              </div>
                            </div>
                          </div>

                          {isActive && (
                            <CornerDownLeft className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Minimal Footer */}
        <div className="px-4 py-2 border-t border-[#EFE9DF] dark:border-[#2A2A2A] flex items-center justify-between text-[10.5px] text-[#8E887F] shrink-0">
          <span>↑↓ Navigate · Enter Open/Run</span>
          <span className="font-mono">{filtered.length} results</span>
        </div>
      </div>
    </div>
  );
};
