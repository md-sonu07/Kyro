import { executeCommand, loadStoredSettings, sendChatMessage } from './api';
import { runComputerControl } from './computer';

export type RoutineStepKind = 'command' | 'computer' | 'chat';

export interface RoutineStep {
  id: string;
  kind: RoutineStepKind;
  value: string;
}

export interface RoutineItem {
  id: string;
  name: string;
  description: string;
  triggerPhrase?: string;
  steps: RoutineStep[];
  lastRunAt?: number;
  lastSummary?: string;
  lastLatencyMs?: number;
  custom?: boolean;
}

export interface RoutineStepProgress {
  stepIndex: number;
  totalSteps: number;
  step: RoutineStep;
  status: 'running' | 'done' | 'error';
  output?: string;
}

export interface RoutineRunResult {
  ok: boolean;
  cancelled: boolean;
  summary: string;
  lines: string[];
  latencyMs: number;
}

export const ROUTINES_STORAGE_KEY = 'kyro_routines';
export const ROUTINES_UPDATED_EVENT = 'kyro:routines-updated';

export const DEFAULT_ROUTINES: RoutineItem[] = [
  {
    id: 'system-check',
    name: 'System Health Check',
    description: 'Checks Mac battery percentage and hardware status in one run.',
    triggerPhrase: 'system check',
    steps: [
      { id: 'sc-1', kind: 'command', value: 'Battery status' },
      { id: 'sc-2', kind: 'command', value: 'System info' },
    ],
  },
  {
    id: 'focus-mode',
    name: 'Focus Mode',
    description: 'Lowers volume and sets a comfortable screen brightness for deep work.',
    triggerPhrase: 'focus mode',
    steps: [
      { id: 'fm-1', kind: 'command', value: 'Set volume to 25%' },
      { id: 'fm-2', kind: 'command', value: 'Set brightness to 65%' },
    ],
  },
  {
    id: 'morning-setup',
    name: 'Morning Setup',
    description: 'Opens Chrome and checks your battery before starting the day.',
    triggerPhrase: 'morning setup',
    steps: [
      { id: 'ms-1', kind: 'command', value: 'Open Chrome' },
      { id: 'ms-2', kind: 'command', value: 'Battery status' },
    ],
  },
  {
    id: 'night-mode',
    name: 'Night Mode',
    description: 'Switches macOS appearance and softens system volume.',
    triggerPhrase: 'night mode',
    steps: [
      { id: 'nm-1', kind: 'command', value: 'Toggle dark mode' },
      { id: 'nm-2', kind: 'command', value: 'Set volume to 20%' },
    ],
  },
];

export function normalizePhrase(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^[\s.,!?;:।"'`]+|[\s.,!?;:।"'`]+$/g, '')
    .replace(/\s+/g, ' ');
}

export function loadStoredRoutines(): RoutineItem[] {
  try {
    const raw = localStorage.getItem(ROUTINES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore corrupted storage
  }

  // Gently migrate any user-created items from legacy kyro_tasks
  const migrated: RoutineItem[] = [];
  try {
    const legacyRaw = localStorage.getItem('kyro_tasks');
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || typeof item.id !== 'string' || typeof item.title !== 'string') continue;
          if (item.id === 't-1' || item.id === 't-2') continue;
          const cleanCmd = item.title
            .replace(/^Voice Command:\s*"?/i, '')
            .replace(/^Fast Action:\s*"?/i, '')
            .replace(/"?$/, '')
            .trim();
          if (!cleanCmd) continue;
          migrated.push({
            id: `migrated-${item.id}`,
            name: cleanCmd.slice(0, 48),
            description: 'Migrated from legacy Tasks',
            triggerPhrase: normalizePhrase(cleanCmd).slice(0, 32),
            steps: [{ id: `ms-${item.id}`, kind: 'command', value: cleanCmd }],
            custom: true,
          });
        }
      }
    }
  } catch {
    // ignore legacy storage errors
  }

  return [...migrated, ...DEFAULT_ROUTINES];
}

export function saveStoredRoutines(routines: RoutineItem[]): void {
  try {
    localStorage.setItem(ROUTINES_STORAGE_KEY, JSON.stringify(routines));
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ROUTINES_UPDATED_EVENT));
  }
}

export function matchRoutineByTrigger(
  utterance: string,
  routines?: RoutineItem[]
): RoutineItem | null {
  const cleaned = normalizePhrase(utterance || '');
  if (!cleaned) return null;

  const stripped = normalizePhrase(
    cleaned
      .replace(/^(?:please\s+)?(?:run|start|execute|trigger|activate|launch)\s+(?:the\s+|my\s+)?(?:routine\s+|automation\s+)?/i, '')
      .replace(/\s+(?:routine|automation|chalao|chala\s+do|start\s+karo|run\s+karo|चलाओ|शुरू\s+करो)$/i, '')
  );

  const list = routines ?? loadStoredRoutines();
  for (const routine of list) {
    const candidates = [routine.triggerPhrase, routine.name]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map(normalizePhrase)
      .filter((v) => v.length >= 3);

    for (const candidate of candidates) {
      if (cleaned === candidate || stripped === candidate) {
        return routine;
      }
    }
  }
  return null;
}

export async function executeRoutine(
  routine: RoutineItem,
  options?: {
    signal?: AbortSignal;
    provider?: string;
    onStepUpdate?: (progress: RoutineStepProgress) => void;
  }
): Promise<RoutineRunResult> {
  const startedAt = performance.now();
  const lines: string[] = [];
  const totalSteps = routine.steps.length;
  const provider = options?.provider || loadStoredSettings()?.activeProvider || 'gemini';
  let allOk = true;
  let cancelled = false;
  let lastOutput = '';

  for (let i = 0; i < totalSteps; i += 1) {
    if (options?.signal?.aborted) {
      cancelled = true;
      break;
    }

    const step = routine.steps[i];
    const stepNum = i + 1;
    options?.onStepUpdate?.({
      stepIndex: i,
      totalSteps,
      step,
      status: 'running',
    });

    try {
      let output = '';
      if (step.kind === 'command') {
        const res = await executeCommand(step.value, provider, true, options?.signal);
        output = (res?.text_response || 'Executed').trim();
      } else if (step.kind === 'computer') {
        let computerOut = '';
        await runComputerControl(
          step.value,
          (evt) => {
            if (evt.event === 'done') computerOut = evt.summary || 'Completed.';
            else if (evt.event === 'error') {
              throw new Error(evt.message || 'Computer control failed');
            } else if (evt.event === 'interrupted') {
              computerOut = 'Stopped.';
            }
          },
          options?.signal
        );
        output = computerOut || 'Completed';
      } else {
        const res = await sendChatMessage(step.value, provider, options?.signal);
        output = (res?.reply || '')
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .trim();
      }

      if (options?.signal?.aborted) {
        cancelled = true;
        break;
      }

      const compact = output.replace(/\s+/g, ' ').slice(0, 140);
      lastOutput = compact;
      lines.push(`✓ Step ${stepNum}/${totalSteps}: ${step.value}${compact ? ` — ${compact}` : ''}`);
      options?.onStepUpdate?.({
        stepIndex: i,
        totalSteps,
        step,
        status: 'done',
        output: compact,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || options?.signal?.aborted) {
        cancelled = true;
        break;
      }
      allOk = false;
      const msg = (err?.message || 'Step failed').slice(0, 120);
      lastOutput = msg;
      lines.push(`✗ Step ${stepNum}/${totalSteps}: ${step.value} — ${msg}`);
      options?.onStepUpdate?.({
        stepIndex: i,
        totalSteps,
        step,
        status: 'error',
        output: msg,
      });
    }
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  const summary = cancelled
    ? `${routine.name} stopped.`
    : allOk
      ? `${routine.name} completed (${totalSteps} step${totalSteps === 1 ? '' : 's'}).${lastOutput ? ` ${lastOutput}` : ''}`
      : `${routine.name} finished with errors.${lastOutput ? ` ${lastOutput}` : ''}`;

  if (!cancelled) {
    const existing = loadStoredRoutines();
    const updated = existing.map((item) =>
      item.id === routine.id
        ? {
            ...item,
            lastRunAt: Date.now(),
            lastSummary: summary.slice(0, 160),
            lastLatencyMs: latencyMs,
          }
        : item
    );
    saveStoredRoutines(updated);
  }

  return {
    ok: allOk && !cancelled,
    cancelled,
    summary,
    lines,
    latencyMs,
  };
}
