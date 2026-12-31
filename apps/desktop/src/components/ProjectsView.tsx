import React, { useState, useEffect, useMemo } from 'react';
import {
  FolderKanban,
  FolderGit2,
  Copy,
  Check,
  MessageSquare,
  Plus,
  Trash2,
  X,
  Search,
} from 'lucide-react';
import { Button } from './ui';

interface WorkspaceItem {
  id: string;
  name: string;
  path: string;
  type: string;
  status: string;
  filesCount?: number;
  lastModified: string;
  custom?: boolean;
}

const WORKSPACES_STORAGE_KEY = 'kyro_workspaces';

const DEFAULT_WORKSPACES: WorkspaceItem[] = [
  {
    id: 'kyro-core',
    name: 'Kyro Desktop Monorepo',
    path: '/Users/danish/Desktop/Projects/My Projects/Kyro',
    type: 'TypeScript & Python',
    status: 'Active',
    filesCount: 42,
    lastModified: 'Just now',
  },
  {
    id: 'voice-engine',
    name: 'Voice Assistant Pipeline',
    path: 'apps/backend/app/voice',
    type: 'Python 3.14 · 16kHz Audio',
    status: 'Ready',
    filesCount: 6,
    lastModified: '15m ago',
  },
  {
    id: 'desktop-ui',
    name: 'Kyro Desktop UI',
    path: 'apps/desktop',
    type: 'React 18 · Vite · Tailwind',
    status: 'Ready',
    filesCount: 28,
    lastModified: '5m ago',
  },
];

interface ProjectsViewProps {
  onStartChat?: () => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({ onStartChat }) => {
  const [projects, setProjects] = useState<WorkspaceItem[]>(() => {
    try {
      const raw = localStorage.getItem(WORKSPACES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore corrupted storage
    }
    return DEFAULT_WORKSPACES;
  });

  const [query, setQuery] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [type, setType] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(WORKSPACES_STORAGE_KEY, JSON.stringify(projects));
    } catch {
      // ignore storage errors
    }
  }, [projects]);

  const showNotice = (msg: string) => {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(null), 2400);
  };

  const resetForm = () => {
    setName('');
    setPath('');
    setType('');
    setFormError(null);
    setIsCreating(false);
  };

  const handleCreateWorkspace = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedPath = path.trim();
    if (!trimmedName || !trimmedPath) {
      setFormError('Workspace name and path are required.');
      return;
    }

    const next: WorkspaceItem = {
      id: `ws-${Date.now()}`,
      name: trimmedName,
      path: trimmedPath,
      type: type.trim() || 'Custom Workspace',
      status: 'Ready',
      lastModified: 'Just now',
      custom: true,
    };
    setProjects((prev) => [next, ...prev]);
    resetForm();
    showNotice(`Created "${trimmedName}"`);
  };

  const handleCopyPath = (proj: WorkspaceItem) => {
    navigator.clipboard?.writeText(proj.path).catch(() => {});
    setCopiedId(proj.id);
    showNotice(`Copied path for "${proj.name}"`);
    setTimeout(() => setCopiedId((prev) => (prev === proj.id ? null : prev)), 1600);
  };

  const handleDeleteWorkspace = (id: string) => {
    setProjects((prev) => prev.filter((p) => p.id !== id));
    showNotice('Workspace removed');
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.path.toLowerCase().includes(q) ||
        p.type.toLowerCase().includes(q)
    );
  }, [projects, query]);

  return (
    <div className="flex-1 overflow-y-auto px-8 py-7 max-w-6xl mx-auto w-full select-none font-sans">
      {/* Clean Minimal Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 mb-5 border-b border-[#EBE5DC] dark:border-[#242424]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#FEF3C7] dark:bg-[#2A2418] text-[#D97706] border border-[#FDE68A] dark:border-[#4A3B1E] flex items-center justify-center shrink-0">
            <FolderKanban className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-[#18181B] dark:text-[#ECECEC] leading-tight">
              Projects
            </h1>
            <p className="text-xs text-[#8E887F]">
              {actionNotice || `${projects.length} saved workspaces`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8E887F] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter workspaces..."
              className="pl-8 pr-3 py-1.5 w-44 text-xs rounded-lg bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#D97706]"
            />
          </div>

          <Button
            type="button"
            variant={isCreating ? 'secondary' : 'primary'}
            size="sm"
            onClick={() => (isCreating ? resetForm() : setIsCreating(true))}
            icon={isCreating ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
          >
            {isCreating ? 'Cancel' : 'New Workspace'}
          </Button>
        </div>
      </div>

      {/* Inline New Workspace Form */}
      {isCreating && (
        <form
          onSubmit={handleCreateWorkspace}
          className="mb-6 bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] rounded-2xl p-5 space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#52525B] dark:text-[#A3A3A3] mb-1">
                Workspace Name *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFormError(null);
                }}
                placeholder="e.g. Portfolio App"
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#D97706]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#52525B] dark:text-[#A3A3A3] mb-1">
                Folder Path *
              </label>
              <input
                type="text"
                value={path}
                onChange={(e) => {
                  setPath(e.target.value);
                  setFormError(null);
                }}
                placeholder="/Users/.../my-project"
                className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#D97706]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#52525B] dark:text-[#A3A3A3] mb-1">
                Stack / Type
              </label>
              <input
                type="text"
                value={type}
                onChange={(e) => setType(e.target.value)}
                placeholder="e.g. Next.js · TypeScript"
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#D97706]"
              />
            </div>
          </div>

          {formError && <div className="text-xs text-[#DC2626] font-medium">{formError}</div>}

          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={resetForm}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" icon={<Plus className="w-3.5 h-3.5" />}>
              Create Workspace
            </Button>
          </div>
        </form>
      )}

      {/* Clean Matte Workspace Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.map((proj) => (
          <div
            key={proj.id}
            className="bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] hover:border-[#D6CEC2] dark:hover:border-[#3E3E3E] rounded-2xl p-5 flex flex-col justify-between transition-colors"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#FAF6F0] dark:bg-[#2A2A2A] text-[#D97706] border border-[#EBE3D7] dark:border-[#333333] flex items-center justify-center shrink-0">
                    <FolderGit2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-[#18181B] dark:text-[#ECECEC] truncate">
                      {proj.name}
                    </h3>
                    <span className="text-[11px] text-[#8E887F] font-mono truncate block">
                      {proj.type}
                    </span>
                  </div>
                </div>

                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0] dark:bg-[#14261E] dark:text-[#34D399] dark:border-[#224435] shrink-0">
                  {proj.status}
                </span>
              </div>

              <div className="mt-3.5 px-3 py-2 rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EFE9DF] dark:border-[#2A2A2A] text-[11px] font-mono text-[#52525B] dark:text-[#D4D4D4] truncate">
                {proj.path}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-[#F4EFEA] dark:border-[#2A2A2A] flex items-center justify-between gap-2 text-xs">
              <span className="text-[11px] text-[#8E887F]">
                {proj.filesCount !== undefined ? `${proj.filesCount} files` : proj.lastModified}
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleCopyPath(proj)}
                  title="Copy path"
                  className="p-1.5 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                >
                  {copiedId === proj.id ? (
                    <Check className="w-3.5 h-3.5 text-[#10B981]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                {proj.custom && (
                  <button
                    type="button"
                    onClick={() => handleDeleteWorkspace(proj.id)}
                    title="Remove workspace"
                    className="p-1.5 rounded-lg text-[#A1A1AA] hover:text-[#EF4444] hover:bg-[#FEF2F2] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  icon={<MessageSquare className="w-3 h-3" />}
                  onClick={() => {
                    navigator.clipboard?.writeText(proj.path).catch(() => {});
                    onStartChat?.();
                  }}
                >
                  Open Chat
                </Button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {filtered.length === 0 && (
        <div className="py-12 text-center text-xs text-[#8E887F]">
          No workspaces match &ldquo;{query}&rdquo;.
        </div>
      )}
    </div>
  );
};
