import React, { useState, useEffect } from 'react';
import {
  SquarePen,
  Search,
  Settings,
  MessageSquare,
  FolderKanban,
  CheckSquare,
  BotMessageSquare,
  Trash2,
  Sun,
  Moon,
} from 'lucide-react';
import { loadStoredSettings, SETTINGS_UPDATED_EVENT } from '../services/api';
import { getStoredThemeMode, resolveTheme, setThemeMode } from '../services/theme';

export interface RecentChat {
  id: string;
  title: string;
  desc: string;
  mode?: 'chat' | 'voice';
}

interface SidebarProps {
  currentTab: string;
  setCurrentTab: (tab: string) => void;
  onNewChat: () => void;
  onOpenSearch: () => void;
  recentChats: RecentChat[];
  activeChatId?: string | null;
  onSelectRecentChat: (chat: RecentChat) => void;
  onDeleteRecentChat: (id: string, e: React.MouseEvent) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  setCurrentTab,
  onNewChat,
  onOpenSearch,
  recentChats,
  activeChatId,
  onSelectRecentChat,
  onDeleteRecentChat,
}) => {
  const [userName, setUserName] = useState<string>(() => loadStoredSettings()?.userName || 'Danish');
  const [isDark, setIsDark] = useState<boolean>(
    () => resolveTheme(getStoredThemeMode()) === 'dark'
  );
  const userInitial = userName.trim().charAt(0).toUpperCase() || 'K';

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

  const mainNav = [
    { id: 'chats', label: 'Chats', icon: MessageSquare },
    { id: 'projects', label: 'Projects', icon: FolderKanban },
    { id: 'tasks', label: 'Tasks', icon: CheckSquare },
    { id: 'agents', label: 'Agents', icon: BotMessageSquare },
  ];

  return (
    <aside className="w-60 h-full bg-[#FAF7F2] dark:bg-[#121212] border-r border-[#EBE5DC] dark:border-[#242424] flex flex-col justify-between select-none text-[#18181B] font-sans shrink-0 relative">
      {/* Top Drag Strip with Compact Search Icon on Top-Right (ChatGPT-style) */}
      <div className="h-14 px-2.5 flex items-center justify-end titlebar-drag shrink-0">
        <button
          type="button"
          onClick={onOpenSearch}
          title="Search chats, commands & workspaces"
          className="titlebar-no-drag p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#EFE9DF] dark:text-[#A3A3A3] dark:hover:text-[#ECECEC] dark:hover:bg-[#242424] transition-colors cursor-pointer"
        >
          <Search className="w-4 h-4" />
        </button>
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

          {/* Workspace Navigation */}
          <div className="space-y-0.5">
            {mainNav.map((item) => {
              const Icon = item.icon;
              const isActive = currentTab === item.id;
              return (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => setCurrentTab(item.id)}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#EFE9DF] dark:bg-[#242424] text-[#18181B] font-medium'
                      : 'text-[#3F3F46] hover:bg-[#F0EBE3] dark:hover:bg-[#1E1E1E] hover:text-[#18181B] font-medium'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#18181B]' : 'text-[#71717A]'}`}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="border-t border-[#EBE5DC]/70 dark:border-[#222222] mx-1" />
        </div>

        {/* Independently Scrollable Recents List */}
        <div className="flex flex-col flex-1 min-h-0 space-y-1">
          <div className="flex items-center justify-between px-2.5 pb-0.5 shrink-0">
            <span className="text-[11px] font-medium text-[#8E887F]">Recents</span>
            {recentChats.length > 0 && (
              <span className="text-[10px] font-mono text-[#A1A1AA]">{recentChats.length}</span>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto space-y-0.5 pr-1">
            {recentChats.map((chat) => {
              const isSelected = activeChatId === chat.id;
              const isVoice = chat.mode === 'voice' || chat.title.startsWith('🎤');
              const cleanTitle = chat.title.replace(/^🎤\s*/, '').trim() || 'Untitled';
              return (
                <div
                  key={chat.id}
                  onClick={() => onSelectRecentChat(chat)}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left transition-colors group cursor-pointer flex items-center justify-between gap-1.5 ${
                    isSelected
                      ? 'bg-[#EFE9DF] dark:bg-[#242424] text-[#18181B] font-medium'
                      : 'text-[#3F3F46] hover:bg-[#F0EBE3] dark:hover:bg-[#1C1C1C] hover:text-[#18181B]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {isVoice && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[#D97706] shrink-0"
                        title="Voice conversation"
                      />
                    )}
                    <span className="text-[13px] truncate">{cleanTitle}</span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => onDeleteRecentChat(chat.id, e)}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-[#8E887F] hover:text-[#DC2626] hover:bg-[#E5DFD5] dark:hover:bg-[#2E2E2E] transition-all cursor-pointer shrink-0"
                    title="Delete chat"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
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
    </aside>
  );
};
