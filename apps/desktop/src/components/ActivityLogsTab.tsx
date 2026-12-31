import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity,
  RefreshCw,
  Trash2,
  Search,
  ChevronDown,
  ChevronRight,
  MessageSquare,
  Terminal,
  Mic,
  Volume2,
  HardDrive,
} from 'lucide-react';
import { Button, Dropdown, Input } from './ui';
import {
  ActivityLogEntry,
  getActivityLogs,
  clearActivityLogs,
  loadStoredSettings,
  SETTINGS_UPDATED_EVENT,
} from '../services/api';

const CATEGORY_OPTIONS = [
  { value: 'all', label: 'All Types' },
  { value: 'chat', label: 'Chat' },
  { value: 'command', label: 'Commands' },
  { value: 'stt', label: 'STT' },
  { value: 'tts', label: 'TTS' },
  { value: 'model', label: 'Models' },
];

const STATUS_OPTIONS = [
  { value: 'all', label: 'All Status' },
  { value: 'ok', label: 'OK' },
  { value: 'error', label: 'Errors' },
  { value: 'info', label: 'Info' },
];

export const ActivityLogsTab: React.FC = () => {
  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [category, setCategory] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [refreshIntervalSec, setRefreshIntervalSec] = useState<number>(() => {
    const val = Number(loadStoredSettings()?.logAutoRefreshSec);
    return Number.isFinite(val) && val >= 0 ? val : 3;
  });
  const [maxEntries, setMaxEntries] = useState<number>(() => {
    const val = Number(loadStoredSettings()?.maxActivityLogs);
    return Number.isFinite(val) && val > 0 ? val : 150;
  });
  const [autoRefresh, setAutoRefresh] = useState<boolean>(() => {
    const val = Number(loadStoredSettings()?.logAutoRefreshSec);
    return Number.isFinite(val) ? val > 0 : true;
  });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => {
      const s = loadStoredSettings();
      const nextInterval = Number(s?.logAutoRefreshSec);
      const nextMax = Number(s?.maxActivityLogs);
      if (Number.isFinite(nextInterval) && nextInterval >= 0) {
        setRefreshIntervalSec(nextInterval);
        setAutoRefresh(nextInterval > 0);
      }
      if (Number.isFinite(nextMax) && nextMax > 0) {
        setMaxEntries(nextMax);
      }
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, sync);
  }, []);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getActivityLogs({
        category,
        status: statusFilter,
        q: query,
        limit: maxEntries,
      });
      setLogs(res.logs);
      setTotal(res.total);
      setError(null);
    } catch (e: any) {
      setError(e.message || 'Failed to load logs');
    } finally {
      setLoading(false);
    }
  }, [category, statusFilter, query, maxEntries]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  useEffect(() => {
    if (!autoRefresh) return;
    const intervalMs = (refreshIntervalSec > 0 ? refreshIntervalSec : 3) * 1000;
    const timer = setInterval(fetchLogs, intervalMs);
    return () => clearInterval(timer);
  }, [autoRefresh, refreshIntervalSec, fetchLogs]);

  const handleClear = async () => {
    if (!window.confirm('Clear all activity logs?')) return;
    try {
      await clearActivityLogs();
      setLogs([]);
      setTotal(0);
    } catch (e: any) {
      setError(e.message || 'Failed to clear logs');
    }
  };

  const catIcon = (cat: string) => {
    switch (cat) {
      case 'chat':
        return <MessageSquare className="w-3.5 h-3.5 text-[#2563EB]" />;
      case 'command':
        return <Terminal className="w-3.5 h-3.5 text-[#16A34A]" />;
      case 'stt':
        return <Mic className="w-3.5 h-3.5 text-[#D97706]" />;
      case 'tts':
        return <Volume2 className="w-3.5 h-3.5 text-[#7C3AED]" />;
      case 'model':
        return <HardDrive className="w-3.5 h-3.5 text-[#0EA5E9]" />;
      default:
        return <Activity className="w-3.5 h-3.5 text-[#71717A]" />;
    }
  };

  const statusDot = (status: ActivityLogEntry['status']) => {
    if (status === 'error') return 'bg-[#EF4444]';
    if (status === 'info') return 'bg-[#3B82F6]';
    return 'bg-[#10B981]';
  };

  const formatTime = (ms: number) => {
    try {
      return new Date(ms).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return '';
    }
  };

  return (
    <div className="space-y-3">
      {/* Borderless filter bar directly on the canvas */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[180px]">
          <Input
            size="sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            clearable
            onClear={() => setQuery('')}
            icon={<Search className="w-3.5 h-3.5" />}
            placeholder="Search logs..."
            className="!bg-[#FFFFFF] dark:!bg-[#212121]"
          />
        </div>

        <div className="w-32">
          <Dropdown
            size="sm"
            value={category}
            onChange={setCategory}
            options={CATEGORY_OPTIONS}
          />
        </div>

        <div className="w-28">
          <Dropdown
            size="sm"
            value={statusFilter}
            onChange={setStatusFilter}
            options={STATUS_OPTIONS}
          />
        </div>

        <button
          type="button"
          onClick={() => setAutoRefresh((v) => !v)}
          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 ${
            autoRefresh
              ? 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
              : 'bg-[#FAF7F2] text-[#71717A] border-[#EAE4DB]'
          }`}
          title={`Toggle ${refreshIntervalSec || 3}s auto-refresh`}
        >
          {autoRefresh ? 'Live' : 'Paused'}
        </button>

        <Button
          variant="ghost"
          size="xs"
          loading={loading}
          onClick={fetchLogs}
          title="Refresh"
          className="!p-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </Button>

        <Button
          variant="ghost"
          size="xs"
          onClick={handleClear}
          title="Clear logs"
          className="!p-1.5 text-[#A1A1AA] hover:text-[#DC2626]"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </div>

      {error && (
        <div className="px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#DC2626] font-mono">
          {error}
        </div>
      )}

      {/* Clean Compact Log List */}
      <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-xl shadow-card overflow-hidden">
        <div className="px-4 py-2 border-b border-[#F4EFEA] flex items-center justify-between text-[10px] font-mono text-[#8E887F] uppercase tracking-wider bg-[#FAF7F2]/60">
          <span>{logs.length} shown · {total} total</span>
          <span>Keys redacted</span>
        </div>

        {logs.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#8E887F]">No logs found.</div>
        ) : (
          <div className="divide-y divide-[#F4EFEA]">
            {logs.map((entry) => {
              const isOpen = expandedId === entry.id;
              return (
                <div key={entry.id} className="hover:bg-[#FDFBF7] transition-colors">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : entry.id)}
                    className="w-full px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDot(entry.status)}`} />
                    <span className="shrink-0">{catIcon(entry.category)}</span>
                    <span className="text-[11px] font-mono text-[#71717A] w-28 truncate shrink-0">
                      {entry.category}:{entry.action}
                    </span>
                    <span className="text-xs text-[#18181B] truncate flex-1">{entry.summary}</span>
                    {entry.provider && (
                      <span className="hidden sm:inline text-[10px] font-mono text-[#71717A] shrink-0">
                        {entry.provider}
                      </span>
                    )}
                    {entry.latency_ms !== null && entry.latency_ms !== undefined && (
                      <span className="text-[10px] font-mono text-[#A1A1AA] w-14 text-right shrink-0">
                        {Math.round(entry.latency_ms)}ms
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-[#A1A1AA] w-16 text-right shrink-0">
                      {formatTime(entry.timestamp)}
                    </span>
                    {isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[#A1A1AA] shrink-0" />
                    )}
                  </button>

                  {isOpen && (
                    <div className="px-4 pb-3">
                      <pre className="p-3 rounded-lg bg-[#18181B] text-[#F4EFEA] text-[11px] font-mono overflow-x-auto leading-relaxed">
                        {JSON.stringify(
                          {
                            id: entry.id,
                            time: new Date(entry.timestamp).toISOString(),
                            category: entry.category,
                            action: entry.action,
                            provider: entry.provider,
                            status: entry.status,
                            latency_ms: entry.latency_ms,
                            summary: entry.summary,
                            details: entry.details,
                          },
                          null,
                          2
                        )}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
