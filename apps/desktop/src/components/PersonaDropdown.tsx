import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  Code2,
  Mic,
  Plus,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { loadStoredSettings, saveStoredSettings, SETTINGS_UPDATED_EVENT } from '../services/api';

interface PersonaProfile {
  id: string;
  name: string;
  role: string;
  systemPrompt: string;
  iconKey: 'mic' | 'code' | 'terminal' | 'search' | 'sparkles';
  custom?: boolean;
}

const AGENTS_STORAGE_KEY = 'kyro_agents';
const ACTIVE_AGENT_KEY = 'kyro_active_agent_id';

const DEFAULT_PERSONAS: PersonaProfile[] = [
  {
    id: 'voice-commander',
    name: 'Assistant',
    role: 'Voice & Chat',
    systemPrompt:
      'You are Kyro, a crisp, helpful macOS voice assistant. Keep replies concise, natural to speak aloud, and action-oriented.',
    iconKey: 'mic',
  },
  {
    id: 'code-architect',
    name: 'Coder',
    role: 'Code & Refactor',
    systemPrompt:
      'You are Kyro, a senior software engineer pair programmer. Provide exact, minimal, idiomatic code solutions with clear explanations.',
    iconKey: 'code',
  },
  {
    id: 'terminal-executor',
    name: 'Shell',
    role: 'macOS Terminal',
    systemPrompt:
      'You are Kyro, a macOS systems and zsh specialist. Give concise, safe terminal commands with brief explanations of flags.',
    iconKey: 'terminal',
  },
  {
    id: 'web-researcher',
    name: 'Research',
    role: 'Summaries & Web',
    systemPrompt:
      'You are Kyro, a focused technical researcher. Compare trade-offs clearly using concise bullets and structured takeaways.',
    iconKey: 'search',
  },
];

const LEGACY_PERSONA_NAMES = new Set([
  'Voice Commander',
  'Code & Refactor',
  'Code & Refactor Architect',
  'macOS Shell',
  'macOS Terminal Executor',
  'Deep Research',
  'Deep Research Analyst',
  'System Shell',
  'Terminal Commander',
]);

const PERSONA_ICONS: Record<PersonaProfile['iconKey'], React.ElementType> = {
  mic: Mic,
  code: Code2,
  terminal: Terminal,
  search: Search,
  sparkles: Sparkles,
};

function loadStoredPersonas(): PersonaProfile[] {
  try {
    const raw = localStorage.getItem(AGENTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const defaultsById = new Map(DEFAULT_PERSONAS.map((d) => [d.id, d]));
        let changed = false;
        const migrated = parsed.map((p: PersonaProfile) => {
          let next = p;
          if (!p.custom && defaultsById.has(p.id)) {
            const def = defaultsById.get(p.id)!;
            if (p.name.startsWith('Cairo ') || LEGACY_PERSONA_NAMES.has(p.name)) {
              next = { ...next, name: def.name, role: def.role };
              changed = true;
            }
          }
          if (typeof next.systemPrompt === 'string' && next.systemPrompt.includes('You are Cairo')) {
            next = {
              ...next,
              systemPrompt: next.systemPrompt.replace(/\bYou are Cairo\b/g, 'You are Kyro'),
            };
            changed = true;
          }
          return next;
        });
        if (changed) {
          try {
            localStorage.setItem(AGENTS_STORAGE_KEY, JSON.stringify(migrated));
          } catch {
            // ignore storage errors
          }
        }
        return migrated;
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return DEFAULT_PERSONAS;
}

interface PersonaDropdownProps {
  variant?: 'header' | 'sidebar';
}

export const PersonaDropdown: React.FC<PersonaDropdownProps> = ({ variant = 'header' }) => {
  const [personas, setPersonas] = useState<PersonaProfile[]>(() => loadStoredPersonas());
  const [activeId, setActiveId] = useState<string>(
    () => localStorage.getItem(ACTIVE_AGENT_KEY) || 'voice-commander'
  );
  const [isOpen, setIsOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [portalPos, setPortalPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const [draftName, setDraftName] = useState('');
  const [draftRole, setDraftRole] = useState('');
  const [draftPrompt, setDraftPrompt] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuPortalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const s = loadStoredSettings();
    if (typeof s?.systemPrompt === 'string' && s.systemPrompt.includes('You are Cairo')) {
      saveStoredSettings({
        ...s,
        systemPrompt: s.systemPrompt.replace(/\bYou are Cairo\b/g, 'You are Kyro'),
      });
    }
  }, []);

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      const list = loadStoredPersonas();
      setPersonas(list);
      if (s?.systemPrompt) {
        const match = list.find((p) => p.systemPrompt === s.systemPrompt);
        if (match) {
          setActiveId(match.id);
          return;
        }
      }
      const storedId = localStorage.getItem(ACTIVE_AGENT_KEY);
      if (storedId) setActiveId(storedId);
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (dropdownRef.current?.contains(target)) return;
      if (menuPortalRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsOpen(false);
      }
    };
    const handleResize = () => {
      if (variant === 'sidebar' && triggerRef.current) {
        const rect = triggerRef.current.getBoundingClientRect();
        setPortalPos({ top: rect.bottom + 6, left: rect.left, width: Math.max(224, rect.width) });
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [isOpen, variant]);

  const activePersona = personas.find((p) => p.id === activeId) || personas[0] || DEFAULT_PERSONAS[0];
  const ActiveIcon = PERSONA_ICONS[activePersona.iconKey] || Sparkles;

  const activatePersona = (persona: PersonaProfile) => {
    setActiveId(persona.id);
    try {
      localStorage.setItem(ACTIVE_AGENT_KEY, persona.id);
    } catch {
      // ignore storage errors
    }
    const current = loadStoredSettings() || {};
    saveStoredSettings({ ...current, systemPrompt: persona.systemPrompt });
    setIsOpen(false);
  };

  const handleDeleteCustom = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const updated = personas.filter((p) => p.id !== id);
    setPersonas(updated);
    try {
      localStorage.setItem(AGENTS_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // ignore storage errors
    }
    if (activeId === id) {
      activatePersona(updated[0] || DEFAULT_PERSONAS[0]);
    }
  };

  const handleCreatePersona = (e: React.FormEvent) => {
    e.preventDefault();
    const name = draftName.trim();
    const prompt = draftPrompt.trim();
    if (!name || !prompt) {
      setFormError('Name and system prompt are required.');
      return;
    }
    const next: PersonaProfile = {
      id: `agent-${Date.now()}`,
      name,
      role: draftRole.trim() || 'Custom Persona',
      systemPrompt: prompt,
      iconKey: 'sparkles',
      custom: true,
    };
    const updated = [next, ...personas];
    setPersonas(updated);
    try {
      localStorage.setItem(AGENTS_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // ignore storage errors
    }
    setDraftName('');
    setDraftRole('');
    setDraftPrompt('');
    setFormError(null);
    setIsModalOpen(false);
    activatePersona(next);
  };

  const toggleOpen = () => {
    if (!isOpen && variant === 'sidebar' && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setPortalPos({ top: rect.bottom + 6, left: rect.left, width: Math.max(224, rect.width) });
    }
    setIsOpen((v) => !v);
  };

  const menuContent = (
    <>
      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#8E887F]">
        Persona
      </div>
      <div className="max-h-64 overflow-y-auto no-scrollbar space-y-0.5">
        {personas.map((persona) => {
          const Icon = PERSONA_ICONS[persona.iconKey] || Sparkles;
          const isSelected = persona.id === activePersona.id;
          return (
            <div
              key={persona.id}
              onClick={() => activatePersona(persona)}
              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer group ${
                isSelected
                  ? 'bg-[#FAF6F0] dark:bg-[#2E2E2E] font-semibold text-[#18181B] dark:text-[#ECECEC]'
                  : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <Icon className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate">{persona.name}</div>
                  <div className="text-[10px] font-normal text-[#8E887F] truncate">
                    {persona.role}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {persona.custom && (
                  <button
                    type="button"
                    onClick={(e) => handleDeleteCustom(e, persona.id)}
                    title="Delete persona"
                    className="opacity-0 group-hover:opacity-100 p-1 rounded text-[#8E887F] hover:text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#3B1818]/40 transition-all cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
                {isSelected && <Check className="w-3.5 h-3.5 text-[#D97706] shrink-0" />}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-1 pt-1 border-t border-[#F4EFEA] dark:border-[#2A2A2A]">
        <button
          type="button"
          onClick={() => {
            setIsOpen(false);
            setFormError(null);
            setIsModalOpen(true);
          }}
          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#FAF7F2] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5 text-[#8E887F] shrink-0" />
          <span>New Persona...</span>
        </button>
      </div>
    </>
  );

  return (
    <div
      className={variant === 'sidebar' ? 'relative w-full' : 'relative inline-block text-left'}
      ref={dropdownRef}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        title="Active persona / system prompt"
        className={
          variant === 'sidebar'
            ? `w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[13px] font-medium rounded-lg transition-colors text-left cursor-pointer group ${
                isOpen
                  ? 'bg-[#EFE9DF] dark:bg-[#242424] text-[#18181B] dark:text-[#ECECEC]'
                  : 'text-[#3F3F46] dark:text-[#D4D4D4] hover:bg-[#F0EBE3] dark:hover:bg-[#1E1E1E] hover:text-[#18181B] dark:hover:text-[#ECECEC]'
              }`
            : `flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[#52525B] hover:text-[#18181B] hover:bg-[#F4EFEA]/80 dark:text-[#A3A3A3] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer select-none ${
                isOpen ? 'bg-[#F4EFEA] text-[#18181B] dark:bg-[#2A2A2A] dark:text-[#ECECEC]' : ''
              }`
        }
      >
        <span className={variant === 'sidebar' ? 'flex items-center gap-2.5 min-w-0 flex-1' : 'flex items-center gap-1.5 min-w-0'}>
          <ActiveIcon
            className={
              variant === 'sidebar'
                ? 'w-4 h-4 text-[#71717A] group-hover:text-[#18181B] dark:group-hover:text-[#ECECEC] transition-colors shrink-0'
                : 'w-3.5 h-3.5 text-[#8E887F] shrink-0'
            }
          />
          <span className={variant === 'sidebar' ? 'truncate' : 'truncate max-w-[140px]'}>
            {activePersona.name}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#8E887F] transition-transform duration-150 shrink-0 ${
            isOpen ? 'rotate-180 text-[#18181B] dark:text-[#ECECEC]' : ''
          }`}
        />
      </button>

      {isOpen && variant === 'sidebar' && portalPos && typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuPortalRef}
            style={{ top: `${portalPos.top}px`, left: `${portalPos.left}px`, width: `${portalPos.width}px` }}
            className="fixed rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl dark:shadow-none z-[90] p-1.5 space-y-0.5 font-sans"
          >
            {menuContent}
          </div>,
          document.body
        )}

      {isOpen && variant !== 'sidebar' && (
        <div className="absolute left-0 top-full mt-1.5 w-64 rounded-xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-xl dark:shadow-none z-50 p-1.5 space-y-0.5 font-sans">
          {menuContent}
        </div>
      )}

      {isModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-center justify-center px-4 bg-black/45 backdrop-blur-sm font-sans"
            onClick={() => setIsModalOpen(false)}
          >
            <form
              onSubmit={handleCreatePersona}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-2xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#18181B] dark:text-[#ECECEC]">
                  New Persona
                </h2>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="p-1 rounded-lg text-[#8E887F] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A3A3A3]">
                    Name *
                  </label>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => {
                      setDraftName(e.target.value);
                      setFormError(null);
                    }}
                    placeholder="e.g. Hindi Tutor"
                    className="w-full px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#18181B] dark:focus:border-[#ECECEC]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A3A3A3]">
                    Role (optional)
                  </label>
                  <input
                    type="text"
                    value={draftRole}
                    onChange={(e) => setDraftRole(e.target.value)}
                    placeholder="e.g. Language Coach"
                    className="w-full px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#18181B] dark:focus:border-[#ECECEC]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A3A3A3]">
                    System prompt *
                  </label>
                  <textarea
                    rows={3}
                    value={draftPrompt}
                    onChange={(e) => {
                      setDraftPrompt(e.target.value);
                      setFormError(null);
                    }}
                    placeholder="Describe how Kyro should respond..."
                    className="w-full px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#18181B] dark:focus:border-[#ECECEC] resize-none"
                  />
                </div>
                {formError && (
                  <div className="text-xs text-[#DC2626] dark:text-[#F87171]">{formError}</div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-[#52525B] dark:text-[#A3A3A3] hover:bg-[#F4EFEA] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#18181B] hover:bg-[#27272A] text-white dark:bg-[#ECECEC] dark:hover:bg-white dark:text-[#171717] transition-colors cursor-pointer"
                >
                  Create & Activate
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
};
