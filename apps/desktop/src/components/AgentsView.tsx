import React, { useState, useEffect } from 'react';
import {
  BotMessageSquare,
  Terminal,
  Code2,
  Search,
  Mic,
  Check,
  Plus,
  Trash2,
  X,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import { Button } from './ui';
import { loadStoredSettings, saveStoredSettings } from '../services/api';

interface AgentProfile {
  id: string;
  name: string;
  role: string;
  description: string;
  systemPrompt: string;
  badge: string;
  iconKey: 'mic' | 'code' | 'terminal' | 'search' | 'sparkles';
  custom?: boolean;
}

const AGENTS_STORAGE_KEY = 'kyro_agents';
const ACTIVE_AGENT_KEY = 'kyro_active_agent_id';

const DEFAULT_AGENTS: AgentProfile[] = [
  {
    id: 'voice-commander',
    name: 'Cairo Voice Commander',
    role: 'Voice-First Assistant',
    description:
      'Optimized for concise spoken answers, wake-word interaction, and fast macOS commands.',
    systemPrompt:
      'You are Cairo, a crisp, helpful macOS voice assistant. Keep replies concise, natural to speak aloud, and action-oriented.',
    badge: 'Core Engine',
    iconKey: 'mic',
  },
  {
    id: 'code-architect',
    name: 'Code & Refactor Agent',
    role: 'Pair Programmer',
    description:
      'Focused on clean TypeScript, Python, React architecture, debugging, and minimal diffs.',
    systemPrompt:
      'You are Cairo, a senior software engineer pair programmer. Provide exact, minimal, idiomatic code solutions with clear explanations.',
    badge: 'Coding',
    iconKey: 'code',
  },
  {
    id: 'terminal-executor',
    name: 'macOS Shell Agent',
    role: 'Terminal & Automation',
    description:
      'Helps craft safe zsh commands, diagnose builds, inspect ports, and automate Mac workflows.',
    systemPrompt:
      'You are Cairo, a macOS systems and zsh specialist. Give concise, safe terminal commands with brief explanations of flags.',
    badge: 'System',
    iconKey: 'terminal',
  },
  {
    id: 'web-researcher',
    name: 'Deep Research Agent',
    role: 'Summaries & Synthesis',
    description:
      'Breaks down documentation, compares options clearly, and summarizes trade-offs concisely.',
    systemPrompt:
      'You are Cairo, a focused technical researcher. Compare trade-offs clearly using concise bullets and structured takeaways.',
    badge: 'Research',
    iconKey: 'search',
  },
];

const AGENT_ICONS: Record<AgentProfile['iconKey'], React.ElementType> = {
  mic: Mic,
  code: Code2,
  terminal: Terminal,
  search: Search,
  sparkles: Sparkles,
};

interface AgentsViewProps {
  onStartChat?: () => void;
}

export const AgentsView: React.FC<AgentsViewProps> = ({ onStartChat }) => {
  const [agents, setAgents] = useState<AgentProfile[]>(() => {
    try {
      const raw = localStorage.getItem(AGENTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return DEFAULT_AGENTS;
  });

  const [activeAgentId, setActiveAgentId] = useState<string>(
    () => localStorage.getItem(ACTIVE_AGENT_KEY) || 'voice-commander'
  );
  const [isCreating, setIsCreating] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [description, setDescription] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(AGENTS_STORAGE_KEY, JSON.stringify(agents));
    } catch {
      // ignore
    }
  }, [agents]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 2400);
  };

  const handleActivateAgent = (agent: AgentProfile, openChat = false) => {
    setActiveAgentId(agent.id);
    localStorage.setItem(ACTIVE_AGENT_KEY, agent.id);
    const current = loadStoredSettings() || {};
    saveStoredSettings({ ...current, systemPrompt: agent.systemPrompt });
    showNotice(`Activated "${agent.name}"`);
    if (openChat) onStartChat?.();
  };

  const handleCreateAgent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !systemPrompt.trim()) {
      setError('Agent name and system prompt are required.');
      return;
    }
    const next: AgentProfile = {
      id: `agent-${Date.now()}`,
      name: name.trim(),
      role: role.trim() || 'Custom Persona',
      description: description.trim() || systemPrompt.trim().slice(0, 96),
      systemPrompt: systemPrompt.trim(),
      badge: 'Custom',
      iconKey: 'sparkles',
      custom: true,
    };
    setAgents((prev) => [next, ...prev]);
    setName('');
    setRole('');
    setDescription('');
    setSystemPrompt('');
    setError(null);
    setIsCreating(false);
    handleActivateAgent(next, false);
  };

  const handleDeleteAgent = (id: string) => {
    setAgents((prev) => prev.filter((a) => a.id !== id));
    if (activeAgentId === id) {
      handleActivateAgent(DEFAULT_AGENTS[0], false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-8 py-7 max-w-6xl mx-auto w-full select-none font-sans">
      {/* Clean Minimal Header */}
      <div className="flex items-center justify-between gap-4 pb-5 mb-6 border-b border-[#EBE5DC] dark:border-[#242424]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#EFF6FF] dark:bg-[#172033] text-[#2563EB] dark:text-[#60A5FA] border border-[#DBEAFE] dark:border-[#263B5E] flex items-center justify-center shrink-0">
            <BotMessageSquare className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-[#18181B] dark:text-[#ECECEC] leading-tight">
              Agents
            </h1>
            <p className="text-xs text-[#8E887F]">
              {notice || `${agents.length} personas · activating updates your live system prompt`}
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant={isCreating ? 'secondary' : 'primary'}
          size="sm"
          onClick={() => {
            setIsCreating((v) => !v);
            setError(null);
          }}
          icon={isCreating ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
        >
          {isCreating ? 'Cancel' : 'New Agent'}
        </Button>
      </div>

      {/* Inline Custom Agent Form */}
      {isCreating && (
        <form
          onSubmit={handleCreateAgent}
          className="mb-6 bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] rounded-2xl p-5 space-y-3.5"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              placeholder="Agent name (e.g. Hindi Tutor) *"
              className="px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#D97706]"
            />
            <input
              type="text"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="Role (e.g. Language Coach)"
              className="px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#D97706]"
            />
          </div>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short description (optional)"
            className="w-full px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#D97706]"
          />
          <textarea
            rows={2}
            value={systemPrompt}
            onChange={(e) => {
              setSystemPrompt(e.target.value);
              setError(null);
            }}
            placeholder="System prompt defining how this agent responds... *"
            className="w-full px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#D97706] resize-none"
          />
          {error && <div className="text-xs text-[#DC2626] font-medium">{error}</div>}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setIsCreating(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" icon={<Plus className="w-3.5 h-3.5" />}>
              Create & Activate
            </Button>
          </div>
        </form>
      )}

      {/* Clean Matte Agent Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {agents.map((agent) => {
          const Icon = AGENT_ICONS[agent.iconKey] || Sparkles;
          const isActive = agent.id === activeAgentId;
          return (
            <div
              key={agent.id}
              className={`bg-[#FFFFFF] dark:bg-[#212121] border rounded-2xl p-5 flex flex-col justify-between transition-colors ${
                isActive
                  ? 'border-[#D97706]/70 ring-1 ring-[#D97706]/20'
                  : 'border-[#EAE4DB] dark:border-[#2E2E2E] hover:border-[#D6CEC2] dark:hover:border-[#3E3E3E]'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                        isActive
                          ? 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A] dark:bg-[#3A2E14] dark:text-[#FBBF24] dark:border-[#5C451C]'
                          : 'bg-[#FAF6F0] text-[#52525B] border-[#EBE3D7] dark:bg-[#2A2A2A] dark:text-[#D4D4D4] dark:border-[#333333]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[#18181B] dark:text-[#ECECEC] truncate">
                        {agent.name}
                      </h3>
                      <span className="text-[11px] text-[#8E887F] truncate block">
                        {agent.role}
                      </span>
                    </div>
                  </div>

                  {isActive && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0] dark:bg-[#14261E] dark:text-[#34D399] dark:border-[#224435] shrink-0">
                      <Check className="w-3 h-3" /> Active
                    </span>
                  )}
                </div>

                <p className="mt-3 text-xs text-[#52525B] dark:text-[#A3A3A3] leading-relaxed">
                  {agent.description}
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-[#F4EFEA] dark:border-[#2A2A2A] flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono font-medium px-2 py-0.5 rounded-md bg-[#F4EFEA] dark:bg-[#2A2A2A] text-[#71717A] dark:text-[#A3A3A3]">
                  {agent.badge}
                </span>

                <div className="flex items-center gap-1.5">
                  {agent.custom && (
                    <button
                      type="button"
                      onClick={() => handleDeleteAgent(agent.id)}
                      title="Delete agent"
                      className="p-1.5 rounded-lg text-[#A1A1AA] hover:text-[#EF4444] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {isActive ? (
                    <Button
                      type="button"
                      variant="primary"
                      size="xs"
                      icon={<MessageSquare className="w-3 h-3" />}
                      onClick={() => onStartChat?.()}
                    >
                      Chat
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() => handleActivateAgent(agent, false)}
                    >
                      Activate
                    </Button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
