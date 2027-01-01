import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Zap,
  Play,
  Square,
  Plus,
  Trash2,
  Pencil,
  X,
  Mic,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  History,
} from 'lucide-react';
import { Button, Dropdown, DropdownOption } from './ui';
import { ActivityLogEntry, getActivityLogs } from '../services/api';
import {
  executeRoutine,
  loadStoredRoutines,
  RoutineItem,
  RoutineStep,
  RoutineStepKind,
  ROUTINES_UPDATED_EVENT,
  saveStoredRoutines,
} from '../services/routines';

const STEP_KIND_OPTIONS: DropdownOption[] = [
  { value: 'command', label: 'Mac Command' },
  { value: 'computer', label: 'Computer Control' },
  { value: 'chat', label: 'AI Prompt' },
];

const STEP_KIND_LABELS: Record<RoutineStepKind, string> = {
  command: 'Cmd',
  computer: 'Cursor',
  chat: 'AI',
};

function makeEmptyStep(): RoutineStep {
  return {
    id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: 'command',
    value: '',
  };
}

export const AutomationsView: React.FC = () => {
  const [routines, setRoutines] = useState<RoutineItem[]>(() => loadStoredRoutines());
  const [commandHistory, setCommandHistory] = useState<ActivityLogEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggerPhrase, setTriggerPhrase] = useState('');
  const [steps, setSteps] = useState<RoutineStep[]>([makeEmptyStep()]);
  const [formError, setFormError] = useState<string | null>(null);

  const [runningRoutineId, setRunningRoutineId] = useState<string | null>(null);
  const [stepStatuses, setStepStatuses] = useState<Record<number, 'running' | 'done' | 'error'>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const runAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const sync = () => setRoutines(loadStoredRoutines());
    window.addEventListener(ROUTINES_UPDATED_EVENT, sync);
    return () => window.removeEventListener(ROUTINES_UPDATED_EVENT, sync);
  }, []);

  const fetchCommandHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await getActivityLogs({ category: 'command', limit: 25 });
      setCommandHistory(res.logs || []);
    } catch {
      // keep existing history on transient error
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void fetchCommandHistory();
  }, [fetchCommandHistory]);

  const showNotice = (text: string) => {
    setNotice(text);
    setTimeout(() => setNotice((prev) => (prev === text ? null : prev)), 2600);
  };

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setTriggerPhrase('');
    setSteps([makeEmptyStep()]);
    setFormError(null);
    setIsFormOpen(false);
  };

  const startEdit = (routine: RoutineItem) => {
    setEditingId(routine.id);
    setName(routine.name);
    setDescription(routine.description || '');
    setTriggerPhrase(routine.triggerPhrase || '');
    setSteps(
      routine.steps.length > 0
        ? routine.steps.map((s) => ({ ...s }))
        : [makeEmptyStep()]
    );
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const validSteps = steps
      .map((s) => ({ ...s, value: s.value.trim() }))
      .filter((s) => s.value.length > 0);

    if (!trimmedName) {
      setFormError('Routine name is required.');
      return;
    }
    if (validSteps.length === 0) {
      setFormError('Add at least one step.');
      return;
    }

    const nextItem: RoutineItem = {
      id: editingId || `routine-${Date.now()}`,
      name: trimmedName,
      description: description.trim(),
      triggerPhrase: triggerPhrase.trim() || undefined,
      steps: validSteps,
      custom: true,
    };

    const updated = editingId
      ? routines.map((r) => (r.id === editingId ? { ...r, ...nextItem } : r))
      : [nextItem, ...routines];

    setRoutines(updated);
    saveStoredRoutines(updated);
    showNotice(editingId ? `Updated "${trimmedName}"` : `Created "${trimmedName}"`);
    resetForm();
  };

  const handleDeleteRoutine = (id: string) => {
    if (runningRoutineId === id) {
      runAbortRef.current?.abort();
    }
    const updated = routines.filter((r) => r.id !== id);
    setRoutines(updated);
    saveStoredRoutines(updated);
    showNotice('Routine deleted');
  };

  const handleRunRoutine = async (routine: RoutineItem) => {
    if (runningRoutineId === routine.id) {
      runAbortRef.current?.abort();
      return;
    }
    if (runningRoutineId) return;

    const controller = new AbortController();
    runAbortRef.current = controller;
    setRunningRoutineId(routine.id);
    setStepStatuses({});

    const result = await executeRoutine(routine, {
      signal: controller.signal,
      onStepUpdate: (progress) => {
        setStepStatuses((prev) => ({
          ...prev,
          [progress.stepIndex]: progress.status,
        }));
      },
    });

    runAbortRef.current = null;
    setRunningRoutineId(null);
    setRoutines(loadStoredRoutines());
    showNotice(result.summary);
    void fetchCommandHistory();
  };

  return (
    <div className="flex-1 overflow-y-auto no-scrollbar px-8 py-7 max-w-5xl mx-auto w-full select-none font-sans">
      {/* Clean Monochrome Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 mb-5 border-b border-[#EBE5DC] dark:border-[#242424]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#FAF6F0] dark:bg-[#232323] text-[#18181B] dark:text-[#ECECEC] border border-[#EAE4DB] dark:border-[#2E2E2E] flex items-center justify-center shrink-0">
            <Zap className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-[#18181B] dark:text-[#ECECEC] leading-tight">
              Automations
            </h1>
            <p className="text-xs text-[#8E887F] truncate">
              {notice || `${routines.length} routines · trigger by voice, chat, or 1 click`}
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant={isFormOpen ? 'secondary' : 'primary'}
          size="sm"
          onClick={() => (isFormOpen ? resetForm() : setIsFormOpen(true))}
          icon={isFormOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
        >
          {isFormOpen ? 'Cancel' : 'New Routine'}
        </Button>
      </div>

      {/* Inline Create / Edit Form */}
      {isFormOpen && (
        <form
          onSubmit={handleSaveForm}
          className="mb-6 bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] rounded-2xl p-5 space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A3A3A3]">
                Routine name *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFormError(null);
                }}
                placeholder="e.g. Morning Setup"
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#18181B] dark:focus:border-[#ECECEC]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A3A3A3]">
                Voice / Chat trigger phrase
              </label>
              <input
                type="text"
                value={triggerPhrase}
                onChange={(e) => setTriggerPhrase(e.target.value)}
                placeholder="e.g. morning setup"
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#18181B] dark:focus:border-[#ECECEC]"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A3A3A3]">
              Description (optional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What does this routine do?"
              className="w-full px-3 py-2 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#18181B] dark:focus:border-[#ECECEC]"
            />
          </div>

          {/* Ordered Steps Builder */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A3A3A3]">
                Steps (run sequentially)
              </label>
              <button
                type="button"
                onClick={() => setSteps((prev) => [...prev, makeEmptyStep()])}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#18181B] dark:text-[#ECECEC] hover:opacity-75 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>Add step</span>
              </button>
            </div>

            <div className="space-y-2">
              {steps.map((step, idx) => (
                <div key={step.id} className="flex items-center gap-2">
                  <span className="text-[11px] font-mono text-[#8E887F] w-5 shrink-0 text-right">
                    {idx + 1}.
                  </span>
                  <div className="w-40 shrink-0">
                    <Dropdown
                      size="sm"
                      value={step.kind}
                      options={STEP_KIND_OPTIONS}
                      onChange={(val) =>
                        setSteps((prev) =>
                          prev.map((s) =>
                            s.id === step.id ? { ...s, kind: val as RoutineStepKind } : s
                          )
                        )
                      }
                    />
                  </div>
                  <input
                    type="text"
                    value={step.value}
                    onChange={(e) => {
                      setFormError(null);
                      setSteps((prev) =>
                        prev.map((s) => (s.id === step.id ? { ...s, value: e.target.value } : s))
                      );
                    }}
                    placeholder={
                      step.kind === 'command'
                        ? 'e.g. Open Chrome or Set volume to 30%'
                        : step.kind === 'computer'
                          ? 'e.g. Click Settings tab'
                          : 'e.g. Summarize my focus checklist'
                    }
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg bg-[#FAF7F2] dark:bg-[#171717] border border-[#EAE4DB] dark:border-[#2E2E2E] text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA] focus:outline-none focus:border-[#18181B] dark:focus:border-[#ECECEC]"
                  />
                  {steps.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSteps((prev) => prev.filter((s) => s.id !== step.id))}
                      title="Remove step"
                      className="p-1.5 rounded-lg text-[#8E887F] hover:text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#3B1818]/40 transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {formError && <div className="text-xs text-[#DC2626] dark:text-[#F87171]">{formError}</div>}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={resetForm}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {editingId ? 'Save Routine' : 'Create Routine'}
            </Button>
          </div>
        </form>
      )}

      {/* Routines Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {routines.map((routine) => {
          const isRunning = runningRoutineId === routine.id;
          return (
            <div
              key={routine.id}
              className="bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] rounded-xl p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[#18181B] dark:text-[#ECECEC] truncate">
                      {routine.name}
                    </h3>
                    {routine.description && (
                      <p className="text-[11px] text-[#71717A] dark:text-[#A3A3A3] mt-0.5 leading-snug">
                        {routine.description}
                      </p>
                    )}
                  </div>
                  {routine.triggerPhrase && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FAF6F0] dark:bg-[#2A2A2A] border border-[#EAE4DB] dark:border-[#333333] text-[10px] font-medium text-[#52525B] dark:text-[#A3A3A3] shrink-0">
                      <Mic className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate max-w-[110px]">&ldquo;{routine.triggerPhrase}&rdquo;</span>
                    </span>
                  )}
                </div>

                {/* Ordered Step Preview */}
                <div className="space-y-1">
                  {routine.steps.map((step, idx) => {
                    const status = isRunning ? stepStatuses[idx] : undefined;
                    return (
                      <div
                        key={step.id}
                        className="flex items-center gap-2 text-[11px] text-[#3F3F46] dark:text-[#D4D4D4]"
                      >
                        <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                          {status === 'running' ? (
                            <Loader2 className="w-3 h-3 animate-spin text-[#18181B] dark:text-[#ECECEC]" />
                          ) : status === 'done' ? (
                            <CheckCircle2 className="w-3 h-3 text-[#10B981]" />
                          ) : status === 'error' ? (
                            <AlertCircle className="w-3 h-3 text-[#EF4444]" />
                          ) : (
                            <span className="text-[10px] font-mono text-[#8E887F]">{idx + 1}.</span>
                          )}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#F4EFEA] dark:bg-[#2A2A2A] text-[#71717A] dark:text-[#A3A3A3] shrink-0">
                          {STEP_KIND_LABELS[step.kind]}
                        </span>
                        <span className="truncate flex-1 min-w-0">{step.value}</span>
                      </div>
                    );
                  })}
                </div>

                {routine.lastSummary && (
                  <div className="text-[10.5px] text-[#8E887F] truncate pt-0.5">
                    {routine.lastSummary}
                    {typeof routine.lastLatencyMs === 'number' && (
                      <span className="font-mono ml-1.5">· {routine.lastLatencyMs}ms</span>
                    )}
                  </div>
                )}
              </div>

              <div className="pt-2.5 border-t border-[#F4EFEA] dark:border-[#2A2A2A] flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-mono text-[#8E887F]">
                  {routine.steps.length} step{routine.steps.length === 1 ? '' : 's'}
                </span>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => startEdit(routine)}
                    title="Edit routine"
                    className="p-1.5 rounded-lg text-[#8E887F] hover:text-[#18181B] hover:bg-[#FAF7F2] dark:hover:text-[#ECECEC] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteRoutine(routine.id)}
                    title="Delete routine"
                    className="p-1.5 rounded-lg text-[#8E887F] hover:text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#3B1818]/40 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <Button
                    type="button"
                    variant={isRunning ? 'secondary' : 'primary'}
                    size="xs"
                    disabled={Boolean(runningRoutineId && !isRunning)}
                    onClick={() => void handleRunRoutine(routine)}
                    icon={
                      isRunning ? (
                        <Square className="w-3 h-3 fill-current" />
                      ) : (
                        <Play className="w-3 h-3 fill-current" />
                      )
                    }
                  >
                    {isRunning ? 'Stop' : 'Run'}
                  </Button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Executed Command History */}
      <div className="mt-8 pt-6 border-t border-[#EBE5DC] dark:border-[#242424]">
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="text-sm font-semibold text-[#18181B] dark:text-[#ECECEC] flex items-center gap-2">
            <History className="w-4 h-4 text-[#8E887F]" />
            <span>Recent Command Runs</span>
            <span className="text-[11px] font-normal text-[#8E887F]">({commandHistory.length})</span>
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            loading={loadingHistory}
            onClick={() => void fetchCommandHistory()}
            icon={<RefreshCw className="w-3 h-3" />}
          >
            Refresh
          </Button>
        </div>

        {commandHistory.length === 0 ? (
          <div className="p-6 text-center rounded-xl border border-dashed border-[#E5DFD5] dark:border-[#2E2E2E] text-xs text-[#8E887F]">
            No executed Mac commands yet. Run a routine above or say &ldquo;system check&rdquo; in Voice/Chat.
          </div>
        ) : (
          <div className="bg-[#FFFFFF] dark:bg-[#212121] border border-[#EAE4DB] dark:border-[#2E2E2E] rounded-xl divide-y divide-[#F4EFEA] dark:divide-[#2A2A2A] overflow-hidden">
            {commandHistory.map((entry) => {
              const timeStr = new Date(entry.timestamp).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
              const responseText =
                typeof entry.details?.response === 'string' ? entry.details.response : '';
              return (
                <div
                  key={entry.id}
                  className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-[#FAF7F2]/70 dark:hover:bg-[#262626] transition-colors"
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    {entry.status === 'ok' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981] shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-medium text-[#18181B] dark:text-[#ECECEC] truncate">
                          {entry.summary}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#F4EFEA] dark:bg-[#2A2A2A] text-[#71717A] dark:text-[#A3A3A3]">
                          {entry.action}
                        </span>
                      </div>
                      {responseText && (
                        <div className="text-[11px] text-[#71717A] dark:text-[#A3A3A3] truncate mt-0.5">
                          {responseText}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 text-[11px] font-mono text-[#8E887F]">
                    {entry.latency_ms !== null && entry.latency_ms !== undefined && (
                      <span>{entry.latency_ms.toFixed(1)}ms</span>
                    )}
                    <span>{timeStr}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
