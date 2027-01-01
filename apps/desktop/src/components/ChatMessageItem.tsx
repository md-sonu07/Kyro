import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  RotateCcw,
  Square,
  Volume2,
  Zap,
} from 'lucide-react';
import { ThinkingBlock, parseThinkingContent } from './ThinkingBlock';

export interface ChatMessageItemProps {
  role: 'user' | 'assistant';
  content: string;
  timestamp?: string;
  userName?: string;
  provider?: string;
  model?: string;
  fallbackFrom?: string;
  fallbackReason?: string;
  intentType?: string;
  actionExecuted?: string;
  executionTimeMs?: number;
  isStreaming?: boolean;
  isSpeaking?: boolean;
  isLastAssistant?: boolean;
  onSpeak?: (text: string) => void;
  onRegenerate?: () => void;
}

export const ChatMessageItem: React.FC<ChatMessageItemProps> = ({
  role,
  content,
  provider,
  model,
  fallbackFrom,
  fallbackReason,
  intentType,
  actionExecuted,
  executionTimeMs,
  isStreaming = false,
  isSpeaking = false,
  isLastAssistant = false,
  onSpeak,
  onRegenerate,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const cleanText =
      role === 'assistant'
        ? parseThinkingContent(content).answer || content
        : content;
    try {
      await navigator.clipboard.writeText(cleanText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  if (role === 'user') {
    return (
      <div className="flex justify-end items-center gap-1.5 w-full group">
        <button
          type="button"
          onClick={handleCopy}
          title={copied ? 'Copied' : 'Copy'}
          className={`p-1.5 rounded-lg text-[#8E887F] hover:text-[#18181B] hover:bg-[#EFE9DF]/80 dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-all cursor-pointer select-none ${
            copied
              ? 'opacity-100 text-[#059669]'
              : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
          }`}
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
        <div className="w-fit max-w-[75%] bg-[#EFEAE2]/90 dark:bg-[#262626] border border-[#E5DFD5]/70 dark:border-[#303030] text-[#18181B] dark:text-[#ECECEC] rounded-[20px] px-4 py-2 text-[14px] leading-relaxed whitespace-pre-wrap break-words select-text">
          {content}
        </div>
      </div>
    );
  }

  const showActionBar = Boolean(content) && !isStreaming;
  const alwaysShowActions = isLastAssistant || copied || isSpeaking;

  return (
    <div className="w-full group">
      {/* Subtle Fallback Notice when selected model wasn't available */}
      {fallbackFrom && (
        <div
          className="inline-flex flex-wrap items-center gap-1.5 mb-2 px-2.5 py-1 rounded-lg bg-[#FFFBEB] dark:bg-[#2A2418] border border-[#FDE68A] dark:border-[#4A3B1E] text-[11px] text-[#B45309] dark:text-[#FBBF24] select-none"
          title={fallbackReason || `${fallbackFrom} unavailable`}
        >
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span>
            <span className="font-semibold">{fallbackFrom}</span> unavailable — replied with{' '}
            <span className="font-mono font-medium">
              {provider || 'fallback'}
              {model ? ` / ${model}` : ''}
            </span>
          </span>
        </div>
      )}

      {/* Subtle Command Metadata Strip (only for actual desktop actions) */}
      {intentType &&
        intentType !== 'AI_QUERY' &&
        intentType !== 'GREETING' &&
        intentType !== 'UNKNOWN' && (
        <div className="inline-flex flex-wrap items-center gap-2 mb-2 px-2.5 py-1 rounded-lg bg-[#FAF6F0] dark:bg-[#1E1E1E] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[11px] select-none">
          <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-[#B45309] dark:text-[#FBBF24]">
            <Zap className="w-3 h-3" />
            {intentType.replace(/_/g, ' ')}
          </span>
          {actionExecuted && (
            <span className="font-mono text-[11px] text-[#52525B] dark:text-[#A3A3A3] truncate max-w-xs">
              {actionExecuted}
            </span>
          )}
          {executionTimeMs !== undefined && (
            <span className="font-mono text-[10px] text-[#A1A1AA] dark:text-[#71717A]">
              {Math.round(executionTimeMs)}ms
            </span>
          )}
        </div>
      )}

      {/* Clean Borderless Assistant Prose Directly on Canvas */}
      <div className="w-full text-[14px] leading-[1.65] text-[#18181B] dark:text-[#ECECEC] select-text">
        {content ? (
          <ThinkingBlock content={content} />
        ) : (
          <div className="inline-flex items-center gap-2 py-1 text-xs text-[#8E887F] select-none">
            <span className="inline-flex items-center gap-1">
              <span
                className="w-1.5 h-1.5 rounded-full bg-[#D97706] animate-bounce"
                style={{ animationDelay: '0ms' }}
              />
              <span
                className="w-1.5 h-1.5 rounded-full bg-[#D97706] animate-bounce"
                style={{ animationDelay: '150ms' }}
              />
              <span
                className="w-1.5 h-1.5 rounded-full bg-[#D97706] animate-bounce"
                style={{ animationDelay: '300ms' }}
              />
            </span>
          </div>
        )}
      </div>

      {/* Compact Icon-Only Action Row Below Assistant Reply */}
      {showActionBar && (
        <div
          className={`flex items-center gap-0.5 mt-2 -ml-1.5 transition-opacity select-none ${
            alwaysShowActions
              ? 'opacity-80 group-hover:opacity-100'
              : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={handleCopy}
            title={copied ? 'Copied' : 'Copy'}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              copied
                ? 'text-[#059669] bg-[#ECFDF5] dark:bg-[#14261E] dark:text-[#34D399]'
                : 'text-[#8E887F] hover:text-[#18181B] hover:bg-[#EFE9DF]/80 dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A]'
            }`}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          </button>

          {onSpeak && (
            <button
              type="button"
              onClick={() => onSpeak(content)}
              title={isSpeaking ? 'Stop speaking' : 'Read aloud'}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isSpeaking
                  ? 'text-[#B45309] bg-[#FEF3C7] dark:bg-[#3A2E14] dark:text-[#FBBF24]'
                  : 'text-[#8E887F] hover:text-[#18181B] hover:bg-[#EFE9DF]/80 dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A]'
              }`}
            >
              {isSpeaking ? (
                <Square className="w-3 h-3 fill-current" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
            </button>
          )}

          {onRegenerate && (
            <button
              type="button"
              onClick={onRegenerate}
              title="Regenerate response"
              className="p-1.5 rounded-lg text-[#8E887F] hover:text-[#18181B] hover:bg-[#EFE9DF]/80 dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
