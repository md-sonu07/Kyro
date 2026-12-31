import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Brain, Sparkles } from 'lucide-react';
import { MarkdownContent } from './MarkdownContent';

interface ThinkingBlockProps {
  content: string;
}

export function parseThinkingContent(rawText: string): {
  thinking: string | null;
  answer: string;
  isThinkingActive: boolean;
} {
  if (!rawText) {
    return { thinking: null, answer: '', isThinkingActive: false };
  }

  // Check for <think> ... </think> or unclosed <think> ...
  const thinkStart = rawText.indexOf('<think>');
  if (thinkStart !== -1) {
    const thinkEnd = rawText.indexOf('</think>');
    if (thinkEnd !== -1) {
      const thinking = rawText.substring(thinkStart + 7, thinkEnd).trim();
      const answer = (rawText.substring(0, thinkStart) + rawText.substring(thinkEnd + 8)).trim();
      return { thinking, answer, isThinkingActive: false };
    } else {
      const thinking = rawText.substring(thinkStart + 7).trim();
      const answer = rawText.substring(0, thinkStart).trim();
      return { thinking, answer, isThinkingActive: true };
    }
  }

  return { thinking: null, answer: rawText, isThinkingActive: false };
}

export const ThinkingBlock: React.FC<ThinkingBlockProps> = ({ content }) => {
  const [isOpen, setIsOpen] = useState(false);
  const { thinking, answer, isThinkingActive } = parseThinkingContent(content);

  return (
    <div className="space-y-2.5 font-sans">
      {/* Collapsible Thinking Accordion */}
      {thinking && (
        <div className="rounded-xl border border-[#EAE4DB] bg-[#FAF7F2] overflow-hidden transition-colors">
          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left hover:bg-[#F2ECE3]/70 transition-colors cursor-pointer text-xs font-semibold text-[#71717A] select-none"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Brain
                className={`w-3.5 h-3.5 shrink-0 ${
                  isThinkingActive ? 'text-[#D97706] animate-pulse' : 'text-[#8E887F]'
                }`}
              />
              <span className="text-[#18181B] truncate">
                {isThinkingActive ? 'Thinking...' : 'Thought process'}
              </span>
              <span className="text-[10px] font-mono font-normal px-1.5 py-0.5 rounded-md bg-[#EBE3D7] text-[#52525B] shrink-0">
                {isThinkingActive ? 'Live' : isOpen ? 'Hide' : 'Show'}
              </span>
            </div>

            {isOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
            )}
          </button>

          {isOpen && (
            <div className="px-3.5 py-2.5 border-t border-[#EAE4DB] text-[12px] font-mono leading-relaxed text-[#52525B] bg-[#FFFFFF]/80 whitespace-pre-wrap max-h-56 overflow-y-auto select-text">
              {thinking}
            </div>
          )}
        </div>
      )}

      {/* Main Answer Content */}
      {answer ? (
        <MarkdownContent content={answer} />
      ) : isThinkingActive ? (
        <span className="inline-flex items-center gap-1.5 text-[#8E887F] text-xs font-medium py-0.5">
          <Sparkles className="w-3.5 h-3.5 text-[#D97706] animate-pulse" />
          Formulating answer...
        </span>
      ) : null}
    </div>
  );
};
