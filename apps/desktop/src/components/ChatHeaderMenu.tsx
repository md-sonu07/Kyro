import React, { useState, useEffect, useRef } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Pencil,
  Pin,
  Share,
  Trash2,
} from 'lucide-react';
import { ChatMessage, ChatSession } from '../types';

interface ChatHeaderMenuProps {
  title: string;
  session: ChatSession | null;
  messages: ChatMessage[];
  onRename: (nextTitle: string) => void;
  onTogglePin: () => void;
  onDelete: () => void;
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

export const ChatHeaderMenu: React.FC<ChatHeaderMenuProps> = ({
  title,
  session,
  messages,
  onRename,
  onTogglePin,
  onDelete,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isCopyOpen, setIsCopyOpen] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState(title);
  const [feedback, setFeedback] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFeedback = (text: string) => {
    setFeedback(text);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setFeedback(null), 1800);
  };

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isRenaming) {
      setDraftTitle(title);
    }
  }, [title, isRenaming]);

  useEffect(() => {
    if (isRenaming) {
      setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 0);
    }
  }, [isRenaming]);

  useEffect(() => {
    if (!isOpen) {
      setIsCopyOpen(false);
    }
  }, [isOpen]);

  // Close on outside click & handle keyboard shortcuts while open
  useEffect(() => {
    if (!isOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === 'p') {
        e.preventDefault();
        onTogglePin();
        showFeedback(session?.pinned ? 'Unpinned' : 'Pinned');
        setIsOpen(false);
      } else if (key === 'r') {
        e.preventDefault();
        setIsOpen(false);
        setDraftTitle(title);
        setIsRenaming(true);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onTogglePin, session, title]);

  const commitRename = () => {
    const trimmed = draftTitle.trim();
    setIsRenaming(false);
    if (trimmed && trimmed !== title) {
      onRename(trimmed);
      showFeedback('Renamed');
    } else {
      setDraftTitle(title);
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showFeedback(label);
    } catch {
      showFeedback('Copy failed');
    }
    setIsOpen(false);
  };

  const handleShareMarkdown = () => {
    try {
      const md = buildMarkdownTranscript(title, messages);
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugifyFilename(title)}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showFeedback('Exported .md');
    } catch {
      showFeedback('Export failed');
    }
    setIsOpen(false);
  };

  const lastAssistantMsg = [...messages].reverse().find((m) => m.role === 'assistant');

  const menuItemClass =
    'w-full flex items-center justify-between gap-3 px-3 py-2 text-[13px] text-[#18181B] dark:text-[#ECECEC] hover:bg-[#F4EFEA] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer text-left rounded-lg';

  return (
    <div ref={containerRef} className="relative flex items-center gap-2 min-w-0">
      {/* Trigger Pill */}
      {isRenaming ? (
        <div className="flex items-center gap-1.5 rounded-full px-3 py-1 bg-[#FFFFFF] dark:bg-[#232323] border border-[#D97706] dark:border-[#F59E0B] max-w-[360px]">
          <input
            ref={inputRef}
            type="text"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitRename();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setDraftTitle(title);
                setIsRenaming(false);
              }
            }}
            onBlur={commitRename}
            className="bg-transparent text-xs font-semibold text-[#18181B] dark:text-[#ECECEC] focus:outline-none w-56 sm:w-64"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setIsOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 bg-[#EFE9DF]/70 hover:bg-[#E7E0D4] dark:bg-[#232323] dark:hover:bg-[#2B2B2B] border border-[#E6DFD5] dark:border-[#2E2E2E] transition-colors cursor-pointer max-w-full min-w-0"
          title="Chat options"
        >
          {session?.pinned && (
            <Pin className="w-3 h-3 text-[#D97706] dark:text-[#F59E0B] shrink-0" />
          )}
          <span className="text-xs font-semibold text-[#18181B] dark:text-[#ECECEC] truncate max-w-[240px] sm:max-w-[340px]">
            {title}
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-[#71717A] dark:text-[#A3A3A3] shrink-0 transition-transform duration-150 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      )}

      {/* Subtle inline feedback */}
      {feedback && (
        <span className="text-[11px] font-medium text-[#71717A] dark:text-[#A3A3A3] px-2 py-0.5 rounded-full bg-[#EFE9DF]/70 dark:bg-[#232323] border border-[#E6DFD5] dark:border-[#2E2E2E] shrink-0">
          {feedback}
        </span>
      )}

      {/* Dropdown Menu — Pin, Rename, Share, Copy, Delete */}
      {isOpen && (
        <div
          className="absolute left-0 top-full mt-2 w-56 rounded-2xl bg-[#FFFFFF] dark:bg-[#1E1E1E] border border-[#E6DFD5] dark:border-[#2E2E2E] shadow-lg dark:shadow-none p-1.5 z-40"
          role="menu"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onTogglePin();
              showFeedback(session?.pinned ? 'Unpinned' : 'Pinned');
              setIsOpen(false);
            }}
            className={menuItemClass}
          >
            <span className="flex items-center gap-2.5">
              <Pin className="w-4 h-4 text-[#71717A] dark:text-[#A3A3A3]" />
              <span>{session?.pinned ? 'Unpin' : 'Pin'}</span>
            </span>
            <span className="text-[11px] font-mono text-[#A1A1AA] dark:text-[#6B6B6B]">P</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setIsOpen(false);
              setDraftTitle(title);
              setIsRenaming(true);
            }}
            className={menuItemClass}
          >
            <span className="flex items-center gap-2.5">
              <Pencil className="w-4 h-4 text-[#71717A] dark:text-[#A3A3A3]" />
              <span>Rename</span>
            </span>
            <span className="text-[11px] font-mono text-[#A1A1AA] dark:text-[#6B6B6B]">R</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={handleShareMarkdown}
            className={menuItemClass}
          >
            <span className="flex items-center gap-2.5">
              <Share className="w-4 h-4 text-[#71717A] dark:text-[#A3A3A3]" />
              <span>Share</span>
            </span>
          </button>

          {/* Copy Submenu */}
          <div className="relative" onMouseEnter={() => setIsCopyOpen(true)}>
            <button
              type="button"
              role="menuitem"
              onClick={() => setIsCopyOpen((v) => !v)}
              className={menuItemClass}
            >
              <span className="flex items-center gap-2.5">
                <Copy className="w-4 h-4 text-[#71717A] dark:text-[#A3A3A3]" />
                <span>Copy</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-[#A1A1AA] dark:text-[#6B6B6B]" />
            </button>

            {isCopyOpen && (
              <div className="absolute left-full top-0 ml-1.5 w-52 rounded-2xl bg-[#FFFFFF] dark:bg-[#1E1E1E] border border-[#E6DFD5] dark:border-[#2E2E2E] shadow-lg dark:shadow-none p-1.5 z-50">
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(buildMarkdownTranscript(title, messages), 'Copied')
                  }
                  className={menuItemClass}
                >
                  <span className="truncate">Copy transcript (Markdown)</span>
                </button>
                <button
                  type="button"
                  disabled={!lastAssistantMsg}
                  onClick={() => {
                    if (!lastAssistantMsg) return;
                    void handleCopyText(lastAssistantMsg.content, 'Copied');
                  }}
                  className={`${menuItemClass} disabled:opacity-40 disabled:cursor-not-allowed`}
                >
                  <span className="truncate">Copy last reply</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyText(title, 'Copied')}
                  className={menuItemClass}
                >
                  <span className="truncate">Copy title</span>
                </button>
              </div>
            )}
          </div>

          <div className="border-t border-[#F1ECE4] dark:border-[#2A2A2A] my-1.5 mx-1" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onDelete();
              setIsOpen(false);
            }}
            className="w-full flex items-center justify-between gap-3 px-3 py-2 text-[13px] text-[#DC2626] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#3A1B1B]/60 transition-colors cursor-pointer text-left rounded-lg"
          >
            <span className="flex items-center gap-2.5">
              <Trash2 className="w-4 h-4" />
              <span>Delete</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
