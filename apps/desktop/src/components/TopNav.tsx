import React from 'react';
import { Sparkles, MessageSquare, Mic, MousePointer2 } from 'lucide-react';
import { CURSOR_ANCHOR_ID } from '../services/computer';

export type TopNavView = 'chats' | 'assistant';

interface TopNavProps {
  activeView: TopNavView;
  setActiveView: (view: TopNavView) => void;
  backendConnected: boolean;
  computerMode?: boolean;
  onToggleComputerMode?: () => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  activeView,
  setActiveView,
  backendConnected,
  computerMode = false,
  onToggleComputerMode,
}) => {
  return (
    <header className="h-14 w-full flex items-center justify-between px-6 titlebar-drag select-none shrink-0 bg-[#FAF7F2]/60 dark:bg-[#171717]/80 backdrop-blur-md border-b border-[#EBE5DC]/70 dark:border-[#242424] z-20 font-sans">
      {/* Kyro AI Brand Badge */}
      <div className="titlebar-no-drag flex items-center gap-2.5 group">
        <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#18181B] to-[#3F3F46] border border-[#3F3F46] flex items-center justify-center text-white shadow-sm group-hover:scale-105 transition-transform">
          <Sparkles className="w-3.5 h-3.5 text-[#F59E0B]" />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-extrabold tracking-tight text-[#18181B] uppercase">
            Kyro
          </span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A] font-semibold leading-none">
            AI
          </span>
        </div>
      </div>

      {/* Center Segmented Pill Controller [ Chat | Voice Assistant ] */}
      <div className="titlebar-no-drag bg-[#EBE5DC]/80 dark:bg-[#222222] p-1 rounded-full flex items-center shadow-inner text-xs font-medium border border-[#E0D9CE] dark:border-[#2E2E2E]">
        <button
          type="button"
          onClick={() => setActiveView('chats')}
          className={`flex items-center gap-1.5 px-4 py-1.5 rounded-full transition-all cursor-pointer ${
            activeView === 'chats'
              ? 'bg-[#FFFFFF] text-[#18181B] dark:bg-[#2F2F2F] dark:text-white font-bold shadow-sm'
              : 'text-[#71717A] hover:text-[#18181B]'
          }`}
        >
          <MessageSquare
            className={`w-3.5 h-3.5 ${
              activeView === 'chats' ? 'text-[#18181B] dark:text-white' : 'text-[#8E887F]'
            }`}
          />
          <span>Chat</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveView('assistant')}
          className={`flex items-center gap-1.5 px-4 py-1.5 rounded-full transition-all cursor-pointer ${
            activeView === 'assistant'
              ? 'bg-[#18181B] text-[#FFFFFF] dark:bg-[#ECECEC] dark:text-[#171717] font-bold shadow-sm'
              : 'text-[#71717A] hover:text-[#18181B]'
          }`}
        >
          <Mic
            className={`w-3.5 h-3.5 ${
              activeView === 'assistant'
                ? 'text-[#F59E0B] dark:text-[#D97706] animate-pulse'
                : 'text-[#8E887F]'
            }`}
          />
          <span>Voice Assistant</span>
        </button>
      </div>

      {/* Right Computer-Control Cursor Symbol & Backend Status Pill */}
      <div className="titlebar-no-drag flex items-center gap-2">
        <button
          id={CURSOR_ANCHOR_ID}
          type="button"
          onClick={onToggleComputerMode}
          title={
            computerMode
              ? 'Computer Control active — click to hide'
              : 'Activate Computer Control (arrow cursor)'
          }
          className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
            computerMode
              ? 'border-[#38BDF8] bg-[#E0F2FE] text-[#0284C7] dark:bg-[#0C4A6E]/50 dark:text-[#7DD3FC] dark:border-[#0284C7]'
              : 'border-[#EAE4DB] bg-[#FFFFFF]/80 hover:bg-[#F0EBE3] text-[#52525B] hover:text-[#18181B] dark:border-[#2E2E2E] dark:bg-[#212121] dark:hover:bg-[#2A2A2A] dark:text-[#A3A3A3] dark:hover:text-[#ECECEC]'
          }`}
        >
          <MousePointer2 className="w-3.5 h-3.5" />
        </button>

        <div
          className={`flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-mono ${
            backendConnected
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
              : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              backendConnected ? 'bg-[#10B981] animate-pulse' : 'bg-[#EF4444]'
            }`}
          />
          <span>{backendConnected ? 'Online · :8000' : 'Offline'}</span>
        </div>
      </div>
    </header>
  );
};
