import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  SquarePen,
  Search,
  Settings,
  Zap,
  Trash2,
  Pin,
  Sun,
  Moon,
  MoreHorizontal,
  Pencil,
  Share,
  Copy,
  ChevronRight,
} from 'lucide-react';
import { loadStoredSettings, SETTINGS_UPDATED_EVENT } from '../services/api';
import { getStoredThemeMode, resolveTheme, setThemeMode } from '../services/theme';
import { PersonaDropdown } from './PersonaDropdown';
import { Tooltip } from './ui/Tooltip';
import { ChatMessage } from '../types';

export interface RecentChat {
  id: string;
  title: string;
  desc: string;
  mode?: 'chat' | 'voice';
  pinned?: boolean;
  unread?: boolean;
  archived?: boolean;
  projectName?: string;
  messages?: ChatMessage[];
}

interface SidebarProps {
  currentTab: string;
  setCurrentTab: (tab: string) => void;
  onNewChat: () => void;
  onOpenSearch: () => void;
  recentChats: RecentChat[];
  activeChatId?: string | null;
  onSelectRecentChat: (chat: RecentChat) => void;
  onRenameChat: (id: string, nextTitle: string) => void;
  onTogglePinChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
}

function buildMarkdownTranscript(title: string, messages: ChatMessage[]): string {
  const lines: string[] = [`# ${title}`, ''];
  for (const m of messages) {
    const speaker = m.role === 'user' ? 'You' : 'Kyro';
    const meta = m.timestamp ? ` (${m.timestamp})` : '';
    lines.push(`### ${speaker}${meta}`);
    lines.push('');
    lines.push(m.content || '');
    lines.push('');
  }
  return lines.join('\n').trim() + '\n';
}

function slugifyFilename(title: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'kyro-chat';
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  setCurrentTab,
  onNewChat,
  onOpenSearch,
  recentChats,
  activeChatId,
  onSelectRecentChat,
  onRenameChat,
  onTogglePinChat,
  onDeleteChat,
}) => {
  const [userName, setUserName] = useState<string>(() => loadStoredSettings()?.userName || 'Danish');
  const [isDark, setIsDark] = useState<boolean>(
    () => resolveTheme(getStoredThemeMode()) === 'dark'
  );
  const [openMenuChatId, setOpenMenuChatId] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    bottom: number;
    left: number;
    flipUp: boolean;
  } | null>(null);
  const [isCopyOpen, setIsCopyOpen] = useState(false);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const menuPortalRef = useRef<HTMLDivElement>(null);
  const activeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const userInitial = userName.trim().charAt(0).toUpperCase() || 'K';
  const hasElectronAPI = typeof window !== 'undefined' && Boolean((window as any).electronAPI);

  const closeMenu = useCallback(() => {
    setOpenMenuChatId(null);
    setMenuPos(null);
    setIsCopyOpen(false);
    activeTriggerRef.current = null;
  }, []);

  const showFeedback = useCallback((text: string) => {
    setFeedback(text);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setFeedback(null), 1800);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (renamingChatId) {
      setTimeout(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      }, 0);
    }
  }, [renamingChatId]);

  useEffect(() => {
    if (!openMenuChatId) return;
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuPortalRef.current?.contains(target)) return;
      if (activeTriggerRef.current?.contains(target)) return;
      closeMenu();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu();
      }
    };
    const handleResize = () => closeMenu();
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [openMenuChatId, closeMenu]);

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      setUserName(s?.userName || 'Danish');
      setIsDark(resolveTheme(getStoredThemeMode()) === 'dark');
    };
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    mq?.addEventListener('change', sync);
    return () => {
      window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
      mq?.removeEventListener('change', sync);
    };
  }, []);

  const handleToggleTheme = () => {
    const next = isDark ? 'light' : 'dark';
    setIsDark(setThemeMode(next) === 'dark');
  };

  const handleWindowControl = (action: 'close' | 'minimize' | 'maximize') => {
    (window as any).electronAPI?.send?.('kyro:window-control', action);
  };

  const commitRename = (chatId: string, originalTitle: string) => {
    const trimmed = draftTitle.trim();
    setRenamingChatId(null);
    if (trimmed && trimmed !== originalTitle) {
      onRenameChat(chatId, trimmed);
      showFeedback('Renamed');
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showFeedback(label);
    } catch {
      showFeedback('Copy failed');
    }
    closeMenu();
  };

  const handleShareMarkdown = (chat: RecentChat) => {
    try {
      const cleanTitle = chat.title.replace(/^🎤\s*/, '').trim() || 'Untitled';
      const md = buildMarkdownTranscript(cleanTitle, chat.messages || []);
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugifyFilename(cleanTitle)}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showFeedback('Exported .md');
    } catch {
      showFeedback('Export failed');
    }
    closeMenu();
  };

  const activeMenuChat = openMenuChatId
    ? recentChats.find((c) => c.id === openMenuChatId) || null
    : null;
  const activeMenuTitle = activeMenuChat
    ? activeMenuChat.title.replace(/^🎤\s*/, '').trim() || 'Untitled'
    : '';
  const activeMenuMessages = activeMenuChat?.messages || [];
  const activeLastAssistantMsg = [...activeMenuMessages]
    .reverse()
    .find((m) => m.role === 'assistant');

  const menuItemClass =
    'w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]';

  return (
    <aside className="w-60 h-full bg-[#FAF7F2] dark:bg-[#121212] border-r border-[#EBE5DC] dark:border-[#242424] flex flex-col justify-between select-none text-[#18181B] font-sans shrink-0 relative">
      {/* Top Drag Strip: larger right-shifted macOS window controls + compact Search icon */}
      <div className="h-14 pl-5 pr-2.5 flex items-center justify-between titlebar-drag shrink-0">
        {hasElectronAPI ? (
          <div
            className="titlebar-no-drag flex items-center gap-2.5 group/wc"
            aria-label="Window controls"
          >
            <button
              type="button"
              onClick={() => handleWindowControl('close')}
              title="Close"
              className="w-3.5 h-3.5 rounded-full bg-[#FF5F57] border border-[#E0443E]/70 flex items-center justify-center cursor-pointer transition-opacity hover:brightness-95 focus:outline-none"
            >
              <svg
                viewBox="0 0 8 8"
                className="w-2 h-2 opacity-0 group-hover/wc:opacity-100 transition-opacity"
                fill="none"
                stroke="#4D0000"
                strokeWidth="1.5"
                strokeLinecap="round"
              >
                <line x1="1.6" y1="1.6" x2="6.4" y2="6.4" />
                <line x1="6.4" y1="1.6" x2="1.6" y2="6.4" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => handleWindowControl('minimize')}
              title="Minimize"
              className="w-3.5 h-3.5 rounded-full bg-[#FEBC2E] border border-[#D89E24]/70 flex items-center justify-center cursor-pointer transition-opacity hover:brightness-95 focus:outline-none"
            >
              <svg
                viewBox="0 0 8 8"
                className="w-2 h-2 opacity-0 group-hover/wc:opacity-100 transition-opacity"
                fill="none"
                stroke="#5F3D00"
                strokeWidth="1.5"
                strokeLinecap="round"
              >
                <line x1="1.4" y1="4" x2="6.6" y2="4" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => handleWindowControl('maximize')}
              title="Maximize / Zoom"
              className="w-3.5 h-3.5 rounded-full bg-[#28C840] border border-[#1AAB29]/70 flex items-center justify-center cursor-pointer transition-opacity hover:brightness-95 focus:outline-none"
            >
              <svg
                viewBox="0 0 8 8"
                className="w-2 h-2 opacity-0 group-hover/wc:opacity-100 transition-opacity"
                fill="none"
                stroke="#004D00"
                strokeWidth="1.4"
                strokeLinecap="round"
              >
                <line x1="4" y1="1.5" x2="4" y2="6.5" />
                <line x1="1.5" y1="4" x2="6.5" y2="4" />
              </svg>
            </button>
          </div>
        ) : (
          <span />
        )}

        <div className="titlebar-no-drag">
          <Tooltip label="Search" shortcut="⌘F" position="bottom" align="right">
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Search chats, routines & commands"
              className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:text-[#A3A3A3] dark:hover:text-[#ECECEC] dark:hover:bg-[#242424] transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>
      </div>

      <div className="flex flex-col flex-1 min-h-0 overflow-hidden pl-2.5 pr-1 pb-3 space-y-3">
        {/* Fixed Top Controls (Never Scroll Away) */}
        <div className="shrink-0 space-y-3 pr-1.5">
          {/* Primary Actions */}
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={onNewChat}
              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] font-medium text-[#18181B] hover:bg-[#F0EBE3] dark:hover:bg-[#1E1E1E] rounded-lg transition-colors text-left cursor-pointer group"
            >
              <SquarePen className="w-4 h-4 text-[#71717A] group-hover:text-[#18181B] transition-colors shrink-0" />
              <span>New chat</span>
            </button>

            <button
              type="button"
              onClick={() => setCurrentTab('automations')}
              className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] rounded-lg transition-colors text-left cursor-pointer group ${
                currentTab === 'automations'
                  ? 'bg-[#EFE9DF] dark:bg-[#242424] text-[#18181B] font-medium'
                  : 'text-[#3F3F46] hover:bg-[#F0EBE3] dark:hover:bg-[#1E1E1E] hover:text-[#18181B] font-medium'
              }`}
            >
              <Zap
                className={`w-4 h-4 shrink-0 transition-colors ${
                  currentTab === 'automations'
                    ? 'text-[#18181B]'
                    : 'text-[#71717A] group-hover:text-[#18181B]'
                }`}
              />
              <span>Automations</span>
            </button>

            <PersonaDropdown variant="sidebar" />

            <button
              type="button"
              onClick={() => setCurrentTab('customize')}
              className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] rounded-lg transition-colors text-left cursor-pointer group ${
                currentTab === 'customize'
                  ? 'bg-[#EFE9DF] dark:bg-[#242424] text-[#18181B] font-medium'
                  : 'text-[#3F3F46] hover:bg-[#F0EBE3] dark:hover:bg-[#1E1E1E] hover:text-[#18181B] font-medium'
              }`}
            >
              <Settings className="w-4 h-4 text-[#71717A] group-hover:text-[#18181B] transition-colors shrink-0" />
              <span>Settings</span>
            </button>
          </div>

          <div className="border-t border-[#EBE5DC]/70 dark:border-[#222222] mx-1" />
        </div>

        {/* Independently Scrollable Recents List */}
        <div className="flex flex-col flex-1 min-h-0 space-y-1">
          <div className="flex items-center justify-between px-2.5 pb-0.5 shrink-0 gap-2">
            <span className="text-[11px] font-medium text-[#8E887F]">Recents</span>
            {feedback ? (
              <span className="text-[10px] font-medium text-[#8E887F]">{feedback}</span>
            ) : (
              recentChats.length > 0 && (
                <span className="text-[10px] font-mono text-[#A1A1AA]">{recentChats.length}</span>
              )
            )}
          </div>

          <div
            onScroll={() => {
              if (openMenuChatId) closeMenu();
            }}
            className="flex-1 min-h-0 overflow-y-auto no-scrollbar space-y-0.5 pr-1"
          >
            {recentChats.map((chat) => {
              const isSelected = activeChatId === chat.id;
              const isMenuOpen = openMenuChatId === chat.id;
              const isRenaming = renamingChatId === chat.id;
              const isVoice = chat.mode === 'voice' || chat.title.startsWith('🎤');
              const cleanTitle = chat.title.replace(/^🎤\s*/, '').trim() || 'Untitled';
              return (
                <div
                  key={chat.id}
                  onClick={() => {
                    if (!isRenaming) onSelectRecentChat(chat);
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left transition-colors group cursor-pointer flex items-center justify-between gap-1.5 ${
                    isSelected
                      ? 'bg-[#EFE9DF] dark:bg-[#242424] text-[#18181B] font-medium'
                      : 'text-[#3F3F46] hover:bg-[#F0EBE3] dark:hover:bg-[#1C1C1C] hover:text-[#18181B]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {chat.pinned && (
                      <Pin
                        className="w-3 h-3 text-[#D97706] dark:text-[#F59E0B] shrink-0"
                        aria-label="Pinned"
                      />
                    )}
                    {isVoice && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[#D97706] shrink-0"
                        title="Voice conversation"
                      />
                    )}
                    {isRenaming ? (
                      <input
                        ref={renameInputRef}
                        type="text"
                        value={draftTitle}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitRename(chat.id, cleanTitle);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setRenamingChatId(null);
                          }
                        }}
                        onBlur={() => commitRename(chat.id, cleanTitle)}
                        className="w-full min-w-0 bg-[#FFFFFF] dark:bg-[#212121] border border-[#D97706] dark:border-[#F59E0B] rounded px-1.5 py-0.5 text-[12px] font-medium text-[#18181B] dark:text-[#ECECEC] focus:outline-none"
                      />
                    ) : (
                      <span className="text-[13px] truncate">{cleanTitle}</span>
                    )}
                  </div>

                  {!isRenaming && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isMenuOpen) {
                          closeMenu();
                          return;
                        }
                        const rect = e.currentTarget.getBoundingClientRect();
                        activeTriggerRef.current = e.currentTarget;
                        setIsCopyOpen(false);
                        setMenuPos({
                          top: rect.top,
                          bottom: rect.bottom,
                          left: rect.left,
                          flipUp: rect.bottom + 215 > window.innerHeight,
                        });
                        setOpenMenuChatId(chat.id);
                      }}
                      className={`p-1 rounded-md transition-all cursor-pointer shrink-0 ${
                        isMenuOpen
                          ? 'opacity-100 bg-[#E5DFD5] dark:bg-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC]'
                          : 'opacity-0 group-hover:opacity-100 text-[#8E887F] hover:text-[#18181B] hover:bg-[#E5DFD5] dark:hover:text-[#ECECEC] dark:hover:bg-[#2E2E2E]'
                      }`}
                      title="Chat options"
                      aria-label="Chat options"
                    >
                      <MoreHorizontal className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}

            {recentChats.length === 0 && (
              <div className="px-2.5 py-3 text-xs text-[#A1A1AA]">No conversations yet</div>
            )}
          </div>
        </div>
      </div>

      {/* Compact Bottom Profile Footer */}
      <div className="px-2.5 py-2.5 border-t border-[#EBE5DC] dark:border-[#222222] bg-[#FAF7F2] dark:bg-[#121212] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-full bg-[#18181B] dark:bg-[#2F2F2F] text-white dark:text-[#ECECEC] flex items-center justify-center font-bold text-[11px] shrink-0">
            {userInitial}
          </div>
          <span className="text-xs font-semibold text-[#18181B] truncate">{userName}</span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleTheme}
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:hover:bg-[#242424] transition-colors cursor-pointer"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setCurrentTab('customize')}
            title="Settings"
            className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:hover:bg-[#242424] transition-colors cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Portaled Three-Dot Chat Options Dropdown (Matches ModelDropdown Design) */}
      {activeMenuChat &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuPortalRef}
            role="menu"
            style={{
              left: `${Math.max(8, Math.min(menuPos.left - 4, window.innerWidth - 200))}px`,
              ...(menuPos.flipUp
                ? { bottom: `${window.innerHeight - menuPos.top + 4}px` }
                : { top: `${menuPos.bottom + 4}px` }),
            }}
            className="fixed z-[80] w-44 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl dark:shadow-none p-1.5 space-y-0.5 font-sans"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onTogglePinChat(activeMenuChat.id);
                showFeedback(activeMenuChat.pinned ? 'Unpinned' : 'Pinned');
                closeMenu();
              }}
              className={menuItemClass}
            >
              <span className="inline-flex items-center gap-2">
                <Pin className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
                <span>{activeMenuChat.pinned ? 'Unpin' : 'Pin'}</span>
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetId = activeMenuChat.id;
                const initialTitle = activeMenuTitle;
                closeMenu();
                setDraftTitle(initialTitle);
                setRenamingChatId(targetId);
              }}
              className={menuItemClass}
            >
              <span className="inline-flex items-center gap-2">
                <Pencil className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
                <span>Rename</span>
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => handleShareMarkdown(activeMenuChat)}
              className={menuItemClass}
            >
              <span className="inline-flex items-center gap-2">
                <Share className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
                <span>Share</span>
              </span>
            </button>

            <div className="relative" onMouseEnter={() => setIsCopyOpen(true)}>
              <button
                type="button"
                role="menuitem"
                onClick={() => setIsCopyOpen((v) => !v)}
                className={menuItemClass}
              >
                <span className="inline-flex items-center gap-2">
                  <Copy className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
                  <span>Copy</span>
                </span>
                <ChevronRight className="w-3 h-3 text-[#8E887F] shrink-0" />
              </button>

              {isCopyOpen && (
                <div
                  className={`absolute left-full ml-1.5 ${
                    menuPos.flipUp ? 'bottom-0' : 'top-0'
                  } w-48 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl dark:shadow-none z-[90] p-1.5 space-y-0.5 font-sans`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        buildMarkdownTranscript(activeMenuTitle, activeMenuMessages),
                        'Copied'
                      )
                    }
                    className={menuItemClass}
                  >
                    <span className="truncate">Copy transcript (Markdown)</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeLastAssistantMsg}
                    onClick={() => {
                      if (!activeLastAssistantMsg) return;
                      void handleCopyText(activeLastAssistantMsg.content, 'Copied');
                    }}
                    className={`${menuItemClass} disabled:opacity-40 disabled:cursor-not-allowed`}
                  >
                    <span className="truncate">Copy last reply</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyText(activeMenuTitle, 'Copied')}
                    className={menuItemClass}
                  >
                    <span className="truncate">Copy title</span>
                  </button>
                </div>
              )}
            </div>

            <div className="mt-1 pt-1 border-t border-[#F4EFEA] dark:border-[#2A2A2A]">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDeleteChat(activeMenuChat.id);
                  closeMenu();
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-2 transition-colors cursor-pointer text-[#DC2626] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#3B1818]/40"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Delete</span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </aside>
  );
};
