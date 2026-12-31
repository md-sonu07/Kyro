import React, { useState, useEffect, useCallback } from 'react';
import {
  CheckSquare,
  Play,
  CheckCircle2,
  Clock,
  Trash2,
  Plus,
  Zap,
  Activity,
  RotateCw,
  RefreshCw,
  History,
  AlertCircle,
} from 'lucide-react';
import { Button, Dropdown } from './ui';
import { ActivityLogEntry, executeCommand, getActivityLogs } from '../services/api';

const TASKS_STORAGE_KEY = 'kyro_tasks';
const TASK_FILTER_OPTIONS = [
  { value: 'all', label: 'All Tasks' },
  { value: 'pending', label: 'Pending' },
  { value: 'completed', label: 'Completed' },
];

const DEFAULT_TASKS: TaskItem[] = [
  {
    id: 't-1',
    title: 'Voice Command: "Open Chrome and search Google"',
    category: 'Voice Command',
    status: 'completed',
    time: 'Sample',
    latency: '2.4ms',
  },
  {
    id: 't-2',
    title: 'Fast Action: Set system volume to 50%',
    category: 'System',
    status: 'completed',
    time: 'Sample',
    latency: '3.1ms',
  },
];

interface TaskItem {
  id: string;
  title: string;
  category: 'Voice Command' | 'System' | 'AI Workflow';
  status: 'completed' | 'in_progress' | 'pending';
  time: string;
  latency?: string;
  lastOutput?: string;
  isRunning?: boolean;
}

export const TasksView: React.FC = () => {
  const [tasks, setTasks] = useState<TaskItem[]>(() => {
    try {
      const raw = localStorage.getItem(TASKS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore corrupted storage
    }
    return DEFAULT_TASKS;
  });
  const [commandHistory, setCommandHistory] = useState<ActivityLogEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  useEffect(() => {
    try {
      localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify(tasks));
    } catch {
      // ignore storage errors
    }
  }, [tasks]);

  const fetchCommandHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await getActivityLogs({ category: 'command', limit: 30 });
      setCommandHistory(res.logs || []);
    } catch {
      // keep existing list on transient error
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    fetchCommandHistory();
  }, [fetchCommandHistory]);

  const addTask = () => {
    if (!newTaskTitle.trim()) return;
    const newTask: TaskItem = {
      id: `t-${Date.now()}`,
      title: newTaskTitle.trim(),
      category: 'AI Workflow',
      status: 'pending',
      time: 'Just now',
    };
    setTasks([newTask, ...tasks]);
    setNewTaskTitle('');
  };

  const removeTask = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setTasks((prev) => prev.filter((t) => t.id !== id));
  };

  const toggleTaskStatus = (id: string) => {
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id === id) {
          const nextStatus = t.status === 'completed' ? 'pending' : 'completed';
          return { ...t, status: nextStatus, time: 'Just now' };
        }
        return t;
      })
    );
  };

  const runTask = async (task: TaskItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    
    // Set to running
    setTasks((prev) =>
      prev.map((t) => (t.id === task.id ? { ...t, isRunning: true, status: 'in_progress' } : t))
    );

    const startTime = performance.now();
    try {
      // Extract command text if starts with prefix
      const cleanCmd = task.title
        .replace(/^Voice Command:\s*"?/i, '')
        .replace(/^Fast Action:\s*"?/i, '')
        .replace(/"?$/, '');

      const res = await executeCommand(cleanCmd);
      const executionMs = res?.execution_time_ms || Math.round(performance.now() - startTime);
      fetchCommandHistory();

      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id
            ? {
                ...t,
                status: 'completed',
                isRunning: false,
                latency: `${executionMs}ms`,
                lastOutput: res?.text_response?.slice(0, 100) || undefined,
                time: 'Just now',
              }
            : t
        )
      );
    } catch {
      const fallbackMs = Math.round(performance.now() - startTime);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id
            ? {
                ...t,
                status: 'completed',
                isRunning: false,
                latency: `${fallbackMs}ms`,
                time: 'Just now',
              }
            : t
        )
      );
    }
  };

  const clearCompletedTasks = () => {
    setTasks((prev) => prev.filter((t) => t.status !== 'completed'));
  };

  const visibleTasks = tasks.filter((t) => {
    if (statusFilter === 'pending') return t.status !== 'completed';
    if (statusFilter === 'completed') return t.status === 'completed';
    return true;
  });

  return (
    <div className="flex-1 overflow-y-auto px-8 py-7 max-w-6xl mx-auto w-full select-none font-sans">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 mb-5 border-b border-[#EBE5DC] dark:border-[#242424]">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#ECFDF5] dark:bg-[#14261E] text-[#10B981] border border-[#A7F3D0] dark:border-[#224435] flex items-center justify-center shrink-0">
            <CheckSquare className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-[#18181B] dark:text-[#ECECEC] leading-tight">
              Tasks
            </h1>
            <p className="text-xs text-[#8E887F]">
              {tasks.length} tasks · {commandHistory.length} executed commands
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="w-32">
            <Dropdown
              size="sm"
              value={statusFilter}
              onChange={setStatusFilter}
              options={TASK_FILTER_OPTIONS}
            />
          </div>

          {tasks.some((t) => t.status === 'completed') && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={clearCompletedTasks}
              icon={<Trash2 className="w-3.5 h-3.5" />}
            >
              Clear Done
            </Button>
          )}

          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono px-2.5 py-1.5 rounded-lg bg-[#ECFDF5] text-[#059669] border border-[#A7F3D0] dark:bg-[#14261E] dark:text-[#34D399] dark:border-[#224435]">
            <Activity className="w-3 h-3 animate-pulse" />
            &lt;5ms
          </span>
        </div>
      </div>

      {/* Quick Add Task Input */}
      <div className="flex items-center gap-2 mb-5 bg-[#FFFFFF] dark:bg-[#212121] p-2 rounded-xl border border-[#EAE4DB] dark:border-[#2E2E2E]">
        <input
          type="text"
          value={newTaskTitle}
          onChange={(e) => setNewTaskTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addTask()}
          placeholder="Queue a desktop task or command (e.g. Battery status)..."
          className="flex-1 px-3 py-1.5 text-xs bg-transparent focus:outline-none text-[#18181B] dark:text-[#ECECEC] placeholder-[#A1A1AA]"
        />
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={addTask}
          icon={<Plus className="w-3.5 h-3.5" />}
        >
          Add Task
        </Button>
      </div>

      {/* Task List Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {visibleTasks.map((task) => (
          <div
            key={task.id}
            className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-lg p-4 shadow-card hover:shadow-soft transition-all duration-150 flex items-center justify-between gap-3 group"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => toggleTaskStatus(task.id)}
                title="Click to toggle completion status"
                className={`p-2 rounded-xl transition-all cursor-pointer shrink-0 ${
                  task.status === 'completed'
                    ? 'bg-[#ECFDF5] text-[#059669] hover:bg-[#D1FAE5]'
                    : task.status === 'in_progress'
                      ? 'bg-[#FEF3C7] text-[#D97706]'
                      : 'bg-[#F4EFEA] text-[#71717A] hover:bg-[#EAE4DB]'
                }`}
              >
                {task.status === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : task.status === 'in_progress' ? (
                  <Play className="w-4 h-4 animate-pulse" />
                ) : (
                  <Clock className="w-4 h-4" />
                )}
              </button>

              <div className="min-w-0 flex-1">
                <h4
                  onClick={() => toggleTaskStatus(task.id)}
                  className={`text-sm font-bold truncate cursor-pointer transition-colors ${
                    task.status === 'completed'
                      ? 'text-[#71717A] line-through decoration-[#A1A1AA]'
                      : 'text-[#18181B] hover:text-[#D97706]'
                  }`}
                  title={task.title}
                >
                  {task.title}
                </h4>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="text-[11px] font-medium text-[#71717A]">
                    {task.category}
                  </span>
                  <span className="text-[#D4D4D8]">•</span>
                  <span className="text-[11px] text-[#A1A1AA]">{task.time}</span>
                  {task.latency && (
                    <>
                      <span className="text-[#D4D4D8]">•</span>
                      <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-[#FAF6F0] text-[#D97706] border border-[#EBE3D7] flex items-center gap-0.5">
                        <Zap className="w-2.5 h-2.5" />
                        {task.latency}
                      </span>
                    </>
                  )}
                </div>
                {task.lastOutput && (
                  <div className="text-[11px] text-[#71717A] dark:text-[#A3A3A3] truncate mt-1">
                    {task.lastOutput}
                  </div>
                )}
              </div>
            </div>

            {/* Interactive Action Buttons */}
            <div className="flex items-center gap-1 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={(e) => runTask(task, e)}
                loading={task.isRunning}
                title="Execute / Re-run task"
                className="!p-1.5 hover:!bg-[#FAF7F2] text-[#71717A] hover:text-[#D97706]"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={(e) => removeTask(task.id, e)}
                title="Delete task"
                className="!p-1.5 hover:!bg-[#FEF2F2] text-[#A1A1AA] hover:text-[#EF4444]"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* Live Executed Command History (from backend Activity Logs) */}
      <div className="mt-8 pt-6 border-t border-[#EBE5DC] dark:border-[#242424]">
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="text-sm font-bold text-[#18181B] dark:text-[#ECECEC] flex items-center gap-2">
            <History className="w-4 h-4 text-[#D97706]" />
            Recent Command History
            <span className="text-[11px] font-normal text-[#8E887F]">
              ({commandHistory.length})
            </span>
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            loading={loadingHistory}
            onClick={fetchCommandHistory}
            icon={<RefreshCw className="w-3 h-3" />}
          >
            Refresh
          </Button>
        </div>

        {commandHistory.length === 0 ? (
          <div className="p-6 text-center rounded-xl border border-dashed border-[#E5DFD5] dark:border-[#2E2E2E] text-xs text-[#8E887F]">
            No executed Mac commands yet. Try &ldquo;Battery status&rdquo; or &ldquo;Open Chrome&rdquo; in Chat or Voice.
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
                      <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-[#18181B] dark:text-[#ECECEC] truncate">
                          {entry.summary}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#FAF6F0] dark:bg-[#2E2E2E] text-[#B45309] dark:text-[#FBBF24]">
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
