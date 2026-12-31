import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownContentProps {
  content: string;
}

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="my-2.5 rounded-xl border border-[#27272A] dark:border-[#2A2A2A] bg-[#18181B] dark:bg-[#0D0D0D] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#27272A]/80 dark:bg-[#181818] border-b border-[#3F3F46]/60 dark:border-[#262626]">
        <span className="text-[11px] font-mono text-[#A1A1AA] lowercase">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-[#D4D4D8] hover:text-white hover:bg-[#3F3F46]/70 transition-colors cursor-pointer select-none"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-[#34D399]" />
              <span className="text-[#34D399]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[12px] font-mono leading-relaxed text-[#F4EFEA] select-text">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function isSafeHref(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('mailto:')
  );
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|(?<!\*)\*[^*\n]+\*(?!\*))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code
          key={key}
          className="px-1.5 py-0.5 rounded-md bg-[#F4EFEA] border border-[#EAE4DB] text-[12px] font-mono text-[#B45309]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong key={key} className="font-semibold text-[#18181B]">
          {renderInline(token.slice(2, -2), `${key}-b`)}
        </strong>
      );
    } else if (token.startsWith('[') && token.includes('](') && token.endsWith(')')) {
      const splitIdx = token.indexOf('](');
      const label = token.slice(1, splitIdx);
      const href = token.slice(splitIdx + 2, -1);
      if (isSafeHref(href)) {
        tokens.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#B45309] underline decoration-[#D97706]/40 hover:decoration-[#B45309] transition-colors"
          >
            {label}
          </a>
        );
      } else {
        tokens.push(label);
      }
    } else if (token.startsWith('*') && token.endsWith('*')) {
      tokens.push(
        <em key={key} className="italic text-[#27272A]">
          {token.slice(1, -1)}
        </em>
      );
    } else {
      tokens.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}

function renderTextBlocks(text: string, blockPrefix: string): React.ReactNode[] {
  const lines = text.split('\n');
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let bIdx = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      nodes.push(<hr key={`${blockPrefix}-hr-${bIdx++}`} className="border-t border-[#EFE9DF] my-3" />);
      i += 1;
      continue;
    }

    // Headings (#, ##, ###)
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const body = renderInline(headingMatch[2], `${blockPrefix}-h-${bIdx}`);
      if (level === 1) {
        nodes.push(
          <h1 key={`${blockPrefix}-h-${bIdx++}`} className="text-[16px] font-bold text-[#18181B] pt-1 leading-snug">
            {body}
          </h1>
        );
      } else if (level === 2) {
        nodes.push(
          <h2 key={`${blockPrefix}-h-${bIdx++}`} className="text-[15px] font-semibold text-[#18181B] pt-1 leading-snug">
            {body}
          </h2>
        );
      } else {
        nodes.push(
          <h3 key={`${blockPrefix}-h-${bIdx++}`} className="text-[13.5px] font-semibold text-[#18181B] pt-0.5 leading-snug">
            {body}
          </h3>
        );
      }
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      nodes.push(
        <blockquote
          key={`${blockPrefix}-q-${bIdx++}`}
          className="border-l-2 border-[#D97706]/50 pl-3 py-0.5 my-2 text-[#52525B] italic"
        >
          {renderInline(quoteLines.join('\n'), `${blockPrefix}-qi-${bIdx}`)}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      const listKey = `${blockPrefix}-ul-${bIdx++}`;
      nodes.push(
        <ul key={listKey} className="list-disc pl-5 space-y-1 my-1.5 marker:text-[#D97706]">
          {items.map((item, idx) => (
            <li key={`${listKey}-${idx}`} className="leading-relaxed">
              {renderInline(item, `${listKey}-li-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      const listKey = `${blockPrefix}-ol-${bIdx++}`;
      nodes.push(
        <ol
          key={listKey}
          className="list-decimal pl-5 space-y-1 my-1.5 marker:text-[#8E887F] marker:font-mono marker:text-xs"
        >
          {items.map((item, idx) => (
            <li key={`${listKey}-${idx}`} className="leading-relaxed">
              {renderInline(item, `${listKey}-li-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (gather consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3}\s+|[-*•]\s+|\d+\.\s+|>\s+|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    nodes.push(
      <p key={`${blockPrefix}-p-${bIdx++}`} className="leading-relaxed whitespace-pre-wrap break-words">
        {renderInline(paraLines.join('\n'), `${blockPrefix}-pi-${bIdx}`)}
      </p>
    );
  }

  return nodes;
}

export const MarkdownContent: React.FC<MarkdownContentProps> = React.memo(({ content }) => {
  if (!content) return null;

  const segments: Array<{ type: 'text' | 'code'; language?: string; value: string }> = [];
  const fenceRe = /```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRe.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: content.slice(lastIndex, match.index) });
    }
    segments.push({
      type: 'code',
      language: (match[1] || 'code').toLowerCase(),
      value: match[2].replace(/\n$/, ''),
    });
    lastIndex = match.index + match[0].length;
  }

  // Handle trailing text or unclosed code fence gracefully while streaming
  if (lastIndex < content.length) {
    const rest = content.slice(lastIndex);
    const openFenceMatch = rest.match(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*)$/);
    if (openFenceMatch && openFenceMatch.index !== undefined) {
      if (openFenceMatch.index > 0) {
        segments.push({ type: 'text', value: rest.slice(0, openFenceMatch.index) });
      }
      segments.push({
        type: 'code',
        language: (openFenceMatch[1] || 'code').toLowerCase(),
        value: openFenceMatch[2],
      });
    } else {
      segments.push({ type: 'text', value: rest });
    }
  }

  return (
    <div className="select-text text-[14px] leading-[1.65] text-[#18181B] space-y-2 break-words">
      {segments.map((seg, idx) =>
        seg.type === 'code' ? (
          <CodeBlock key={`code-${idx}`} language={seg.language || 'code'} code={seg.value} />
        ) : (
          <React.Fragment key={`txt-${idx}`}>{renderTextBlocks(seg.value, `seg-${idx}`)}</React.Fragment>
        )
      )}
    </div>
  );
});

MarkdownContent.displayName = 'MarkdownContent';
