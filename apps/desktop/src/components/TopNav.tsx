import React from 'react';
import { PanelTop } from 'lucide-react';
import { Tooltip } from './ui/Tooltip';

export type TopNavView = 'chats' | 'assistant';

interface TopNavProps {
  backendConnected: boolean;
  notchOpen?: boolean;
  onToggleNotch?: () => void;
  notchShortcut?: string;
}

export const TopNav: React.FC<TopNavProps> = ({
  backendConnected,
  notchOpen = false,
  onToggleNotch,
  notchShortcut,
}) => {
  return (
    <header className="h-14 w-full flex items-center justify-between pl-0 pr-6 titlebar-drag select-none shrink-0 bg-[#FAF7F2]/60 dark:bg-[#171717]/80 backdrop-blur-md border-b border-[#EBE5DC]/70 dark:border-[#242424] z-20 font-sans">
      {/* Kyro Brand Pill Tab — attached flush to left sidebar border, rounded-r-full */}
      <div className="titlebar-no-drag flex items-center gap-2 pl-3 pr-4 py-1.5 rounded-r-full bg-[#FFFFFF] dark:bg-[#212121] border border-l-0 border-[#EAE4DB] dark:border-[#2E2E2E] select-none">
        <img
          src="/kyro-logo.png"
          alt="Kyro"
          className="w-6 h-6 rounded-[6px] object-contain shrink-0"
        />
        <span className="text-[12.5px] font-bold tracking-[0.06em] text-[#18181B] dark:text-[#ECECEC] uppercase leading-none">
          Kyro
        </span>
      </div>

      {/* Unified Right Controls: Floating Notch HUD Toggle | Backend Status */}
      <div className="titlebar-no-drag flex items-center gap-2">
        <Tooltip
          label={notchOpen ? 'Hide Notch HUD' : 'Show Notch HUD'}
          shortcut={notchShortcut}
          position="bottom"
        >
          <button
            type="button"
            onClick={() => onToggleNotch?.()}
            aria-label={notchOpen ? 'Hide Floating Notch HUD' : 'Show Floating Notch HUD'}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              notchOpen
                ? 'border-[#18181B] bg-[#18181B] text-white dark:border-[#ECECEC] dark:bg-[#ECECEC] dark:text-[#171717]'
                : 'border-[#EAE4DB] bg-[#FFFFFF]/80 hover:bg-[#F0EBE3] text-[#52525B] hover:text-[#18181B] dark:border-[#2E2E2E] dark:bg-[#212121] dark:hover:bg-[#2A2A2A] dark:text-[#A3A3A3] dark:hover:text-[#ECECEC]'
            }`}
          >
            <PanelTop className="w-3.5 h-3.5" />
          </button>
        </Tooltip>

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
