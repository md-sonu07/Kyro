import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Download,
  Trash2,
  Check,
  Loader2,
  RefreshCw,
  Mic,
  Volume2,
  Waves,
  Play,
  Square,
  FlaskConical,
  AlertCircle,
  Plus,
  X,
  CheckCircle2,
  FolderOpen,
  Link2,
} from 'lucide-react';
import { Button, Dropdown, Input } from './ui';
import {
  ModelPackInfo,
  ModelsListResponse,
  ModelTestResult,
  getModelPacks,
  addCustomModelPack,
  downloadModelPack,
  deleteModelPack,
  previewModelPackAudio,
  testModelPack,
} from '../services/api';

interface LocalModelsTabProps {
  activeSttPack: string;
  activeTtsVoice: string;
  activeTtsProvider: string;
  onSelectSttPack: (packId: string) => void;
  onSelectTtsVoice: (modelRef: string, engine?: 'piper' | 'mithi') => void;
  onModelsChanged?: () => void;
}

const FILTER_OPTIONS = [
  { value: 'all', label: 'All Packs' },
  { value: 'stt', label: 'Speech-to-Text' },
  { value: 'tts', label: 'Text-to-Speech' },
  { value: 'vad', label: 'VAD' },
];

const SOURCE_OPTIONS = [
  { value: 'local', label: 'Local File Path' },
  { value: 'url', label: 'Download URL' },
];

const CATEGORY_OPTIONS = [
  { value: 'tts', label: 'Text-to-Speech (TTS)' },
  { value: 'stt', label: 'Speech-to-Text (STT)' },
  { value: 'vad', label: 'VAD' },
];

const ENGINE_OPTIONS = [
  { value: 'piper', label: 'Piper' },
  { value: 'mithi', label: 'Mithi' },
  { value: 'tinyasr', label: 'TinyASR' },
  { value: 'custom', label: 'Custom' },
];

export const LocalModelsTab: React.FC<LocalModelsTabProps> = ({
  activeSttPack,
  activeTtsVoice,
  activeTtsProvider,
  onSelectSttPack,
  onSelectTtsVoice,
  onModelsChanged,
}) => {
  const [data, setData] = useState<ModelsListResponse | null>(null);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, ModelTestResult>>({});

  // Custom model import/add form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [submittingCustom, setSubmittingCustom] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const [sourceMode, setSourceMode] = useState<'local' | 'url'>('local');
  const [customName, setCustomName] = useState('');
  const [customCategory, setCustomCategory] = useState<'stt' | 'tts' | 'vad'>('tts');
  const [customEngine, setCustomEngine] = useState<'tinyasr' | 'piper' | 'mithi' | 'custom'>('piper');
  const [customLanguage, setCustomLanguage] = useState('en-US');
  const [customLocalPath, setCustomLocalPath] = useState('');
  const [customDownloadUrl, setCustomDownloadUrl] = useState('');
  const [customConfigUrl, setCustomConfigUrl] = useState('');
  const [customDescription, setCustomDescription] = useState('');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  const stopPreview = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setPreviewingId(null);
  }, []);

  useEffect(() => () => stopPreview(), [stopPreview]);

  const fetchModels = useCallback(async () => {
    try {
      const res = await getModelPacks();
      setData(res);
      setError(null);
    } catch (e: any) {
      setError(e.message || 'Unable to load models');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchModels();
  }, [fetchModels]);

  const anyDownloading = data?.models.some((m) => m.downloading) ?? false;
  useEffect(() => {
    if (!anyDownloading) return;
    const timer = setInterval(async () => {
      try {
        const res = await getModelPacks();
        setData(res);
        if (!res.models.some((m) => m.downloading) && onModelsChanged) {
          onModelsChanged();
        }
      } catch {}
    }, 1000);
    return () => clearInterval(timer);
  }, [anyDownloading, onModelsChanged]);

  const resetCustomForm = () => {
    setCustomName('');
    setCustomCategory('tts');
    setCustomEngine('piper');
    setCustomLanguage('en-US');
    setCustomLocalPath('');
    setCustomDownloadUrl('');
    setCustomConfigUrl('');
    setCustomDescription('');
    setCustomError(null);
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomError(null);
    if (!customName.trim()) {
      setCustomError('Model name is required.');
      return;
    }
    if (sourceMode === 'local' && !customLocalPath.trim()) {
      setCustomError('Enter a valid local file path.');
      return;
    }
    if (sourceMode === 'url' && !customDownloadUrl.trim()) {
      setCustomError('Enter a valid http(s) download URL.');
      return;
    }

    setSubmittingCustom(true);
    try {
      await addCustomModelPack({
        name: customName.trim(),
        category: customCategory,
        engine: customEngine,
        language: customLanguage.trim() || 'en-US',
        description: customDescription.trim(),
        local_path: sourceMode === 'local' ? customLocalPath.trim() : undefined,
        download_url: sourceMode === 'url' ? customDownloadUrl.trim() : undefined,
        config_url:
          sourceMode === 'url' && customEngine === 'piper' && customConfigUrl.trim()
            ? customConfigUrl.trim()
            : undefined,
      });
      resetCustomForm();
      setShowAddForm(false);
      await fetchModels();
      if (onModelsChanged) onModelsChanged();
    } catch (err: any) {
      setCustomError(err.message || 'Failed to add custom model');
    } finally {
      setSubmittingCustom(false);
    }
  };

  const handleDownload = async (packId: string) => {
    setBusyId(packId);
    try {
      await downloadModelPack(packId);
      await fetchModels();
    } catch (e: any) {
      setError(e.message || 'Download failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (pack: ModelPackInfo) => {
    const confirmMsg =
      pack.is_custom && pack.local_path
        ? `Remove "${pack.name}" from Kyro? Your file on disk will remain untouched.`
        : pack.is_custom && !pack.installed
          ? `Remove custom model "${pack.name}"?`
          : `Delete "${pack.name}" (${pack.size_mb} MB)?`;
    if (!window.confirm(confirmMsg)) return;
    if (previewingId === pack.id) stopPreview();
    setBusyId(pack.id);
    try {
      await deleteModelPack(pack.id);
      setTestResults((prev) => {
        const next = { ...prev };
        delete next[pack.id];
        return next;
      });
      await fetchModels();
      if (onModelsChanged) onModelsChanged();
    } catch (e: any) {
      setError(e.message || 'Delete failed');
    } finally {
      setBusyId(null);
    }
  };

  const handlePreview = async (pack: ModelPackInfo) => {
    if (previewingId === pack.id) {
      stopPreview();
      return;
    }
    stopPreview();
    setLoadingPreviewId(pack.id);
    try {
      const blob = await previewModelPackAudio(pack.id);
      if (!blob || blob.size === 0) {
        setError(`Preview unavailable for ${pack.name}`);
        return;
      }
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audioUrlRef.current = url;
      setPreviewingId(pack.id);
      audio.onended = stopPreview;
      audio.onerror = stopPreview;
      await audio.play();
    } catch {
      stopPreview();
      setError(`Could not play preview for ${pack.name}`);
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleTest = async (pack: ModelPackInfo) => {
    setTestingId(pack.id);
    try {
      const res = await testModelPack(pack.id);
      setTestResults((prev) => ({ ...prev, [pack.id]: res }));
    } catch (e: any) {
      setTestResults((prev) => ({
        ...prev,
        [pack.id]: { ok: false, error: e.message || 'Test failed' },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const filteredPacks = (data?.models || []).filter((m) =>
    filter === 'all' ? true : m.category === filter
  );
  const downloadedPacks = filteredPacks.filter((m) => m.installed);
  const availablePacks = filteredPacks.filter((m) => !m.installed);
  const downloadedFilteredMb = downloadedPacks
    .reduce((acc, p) => acc + p.size_mb, 0)
    .toFixed(1);

  const catIcon = (cat: ModelPackInfo['category']) => {
    if (cat === 'stt') return <Mic className="w-3.5 h-3.5 text-[#D97706]" />;
    if (cat === 'tts') return <Volume2 className="w-3.5 h-3.5 text-[#2563EB]" />;
    return <Waves className="w-3.5 h-3.5 text-[#059669]" />;
  };

  const renderPackRow = (pack: ModelPackInfo) => {
    const isActiveStt = pack.category === 'stt' && activeSttPack === pack.id;
    const isActiveTts =
      pack.category === 'tts' &&
      ((pack.engine === 'piper' && activeTtsProvider === 'piper' && activeTtsVoice === pack.model_ref) ||
        (pack.engine === 'mithi' &&
          activeTtsProvider === 'mithi' &&
          (activeTtsVoice === pack.model_ref || activeTtsVoice.startsWith(`${pack.id}:`))));
    const testRes = testResults[pack.id];
    const canTest =
      pack.installed &&
      !pack.is_custom &&
      (pack.category === 'stt' || (pack.category === 'tts' && pack.engine_available));

    return (
      <div key={pack.id} className="px-4 py-3 space-y-2 hover:bg-[#FDFBF7] transition-colors">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Icon + Name + Compact Metadata */}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="p-2 rounded-lg bg-[#FAF7F2] border border-[#EFE9DF] shrink-0">
              {catIcon(pack.category)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[#18181B] truncate">{pack.name}</span>
                {pack.is_custom && (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#F5F3FF] text-[#6D28D9] border border-[#DDD6FE] shrink-0">
                    Custom
                  </span>
                )}
                <span className="text-[10px] font-mono text-[#8E887F] shrink-0">
                  {pack.size_mb} MB · {pack.language}
                </span>
                {(isActiveStt || isActiveTts) && (
                  <span className="text-[10px] font-bold text-[#059669] flex items-center gap-0.5 shrink-0">
                    <Check className="w-3 h-3" /> Active
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[#71717A] truncate mt-0.5">
                {pack.sample_input && pack.sample_output
                  ? `Sample: "${pack.sample_output}" (${pack.sample_latency || ''})`
                  : pack.local_path
                    ? pack.local_path
                    : pack.description}
              </div>
            </div>
          </div>

          {/* Right: Action Buttons */}
          <div className="flex items-center gap-1.5 shrink-0">
            {pack.category === 'tts' && (pack.preview_url || pack.sample_input || pack.installed) && !pack.is_custom && (
              <Button
                variant="ghost"
                size="xs"
                loading={loadingPreviewId === pack.id}
                onClick={() => handlePreview(pack)}
                icon={
                  previewingId === pack.id ? (
                    <Square className="w-3 h-3 fill-current" />
                  ) : (
                    <Play className="w-3 h-3" />
                  )
                }
                title="Preview voice sample"
              >
                {previewingId === pack.id ? 'Stop' : 'Preview'}
              </Button>
            )}

            {pack.installed ? (
              <>
                {pack.category === 'stt' && !isActiveStt && (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => onSelectSttPack(pack.id)}
                  >
                    Use
                  </Button>
                )}
                {pack.category === 'tts' &&
                  (pack.engine === 'piper' || pack.engine === 'mithi') &&
                  !isActiveTts && (
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={!pack.engine_available}
                      onClick={() => onSelectTtsVoice(pack.model_ref, pack.engine as 'piper' | 'mithi')}
                    >
                      Use
                    </Button>
                  )}
                {canTest && (
                  <Button
                    variant="ghost"
                    size="xs"
                    loading={testingId === pack.id}
                    onClick={() => handleTest(pack)}
                    icon={<FlaskConical className="w-3 h-3" />}
                    title="Run live self-test"
                  >
                    Test
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="xs"
                  loading={busyId === pack.id}
                  onClick={() => handleDelete(pack)}
                  title={pack.is_custom && pack.local_path ? 'Remove entry' : 'Delete pack'}
                  className="!p-1.5 text-[#A1A1AA] hover:text-[#DC2626]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="primary"
                  size="xs"
                  loading={pack.downloading || busyId === pack.id}
                  disabled={pack.downloading}
                  onClick={() => handleDownload(pack.id)}
                  icon={<Download className="w-3 h-3" />}
                >
                  {pack.downloading ? `${pack.progress}%` : 'Download'}
                </Button>
                {pack.is_custom && (
                  <Button
                    variant="ghost"
                    size="xs"
                    loading={busyId === pack.id}
                    onClick={() => handleDelete(pack)}
                    title="Remove custom model"
                    className="!p-1.5 text-[#A1A1AA] hover:text-[#DC2626]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Progress bar */}
        {pack.downloading && (
          <div className="h-1 w-full rounded-full bg-[#EFE9DF] overflow-hidden">
            <div
              className="h-full bg-[#D97706] transition-all duration-300"
              style={{ width: `${Math.max(4, pack.progress)}%` }}
            />
          </div>
        )}

        {/* Engine missing hint */}
        {pack.category === 'tts' && pack.engine === 'piper' && !pack.engine_available && (
          <div className="text-[10px] font-mono text-[#B45309]">
            Install `piper` CLI to synthesize locally (Preview works without it).
          </div>
        )}
        {pack.category === 'tts' && pack.engine === 'mithi' && !pack.engine_available && (
          <div className="text-[10px] font-mono text-[#71717A] dark:text-[#A3A3A3]">
            Weights download directly; local synthesis needs Mithi Python deps (torch, transformers, safetensors, soundfile, misaki, espeakng-loader).
          </div>
        )}

        {/* Download error */}
        {pack.error && (
          <div className="text-[11px] font-mono text-[#DC2626] flex items-center gap-1">
            <AlertCircle className="w-3 h-3 shrink-0" /> {pack.error}
          </div>
        )}

        {/* Inline Live Test Result */}
        {testRes && (
          <div
            className={`px-3 py-1.5 rounded-lg text-[11px] font-mono ${
              testRes.ok
                ? 'bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]'
                : 'bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]'
            }`}
          >
            {testRes.ok
              ? testRes.transcript
                ? `✓ ${testRes.latency_ms}ms · "${testRes.transcript}"`
                : `✓ ${testRes.latency_ms}ms · ${testRes.bytes} bytes`
              : `✗ ${testRes.error}`}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Compact Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-44 shrink-0">
            <Dropdown size="sm" value={filter} onChange={setFilter} options={FILTER_OPTIONS} />
          </div>
          {data && (
            <span className="font-mono text-[11px] text-[#71717A] whitespace-nowrap">
              {data.installed_total_mb} MB on disk
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden lg:flex items-center gap-2.5 text-[11px] font-mono text-[#71717A] mr-1">
            <span className="truncate max-w-[140px]" title="Active STT pack">
              STT: <strong className="text-[#18181B]">{activeSttPack || 'auto'}</strong>
            </span>
            <span className="text-[#DDD5C8]">|</span>
            <span className="truncate max-w-[160px]" title="Active TTS voice">
              TTS: <strong className="text-[#18181B]">{activeTtsVoice}</strong>
            </span>
          </div>
          <Button
            variant={showAddForm ? 'secondary' : 'primary'}
            size="xs"
            onClick={() => {
              setShowAddForm((v) => !v);
              setCustomError(null);
            }}
            icon={showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
          >
            {showAddForm ? 'Close' : 'Add Custom'}
          </Button>
          <Button
            variant="ghost"
            size="xs"
            onClick={fetchModels}
            title="Refresh"
            className="!p-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Add / Import Custom Model Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddCustom}
          className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl p-5 shadow-card space-y-4"
        >
          <div className="flex items-center justify-between pb-2.5 border-b border-[#F4EFEA]">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-[#F5F3FF] border border-[#DDD6FE] text-[#6D28D9] flex items-center justify-center shrink-0">
                {sourceMode === 'local' ? (
                  <FolderOpen className="w-3.5 h-3.5" />
                ) : (
                  <Link2 className="w-3.5 h-3.5" />
                )}
              </span>
              <span className="text-xs font-bold text-[#18181B]">Import / Add Custom Model</span>
            </div>
            <div className="w-40">
              <Dropdown
                size="sm"
                value={sourceMode}
                onChange={(val) => {
                  setSourceMode(val as 'local' | 'url');
                  setCustomError(null);
                }}
                options={SOURCE_OPTIONS}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <Input
              size="sm"
              label="Model Name"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="My Hindi Voice"
            />
            <Dropdown
              size="sm"
              label="Category"
              value={customCategory}
              onChange={(val) => setCustomCategory(val as 'stt' | 'tts' | 'vad')}
              options={CATEGORY_OPTIONS}
            />
            <Dropdown
              size="sm"
              label="Engine"
              value={customEngine}
              onChange={(val) => setCustomEngine(val as 'tinyasr' | 'piper' | 'mithi' | 'custom')}
              options={ENGINE_OPTIONS}
            />
            <Input
              size="sm"
              label="Language"
              value={customLanguage}
              onChange={(e) => setCustomLanguage(e.target.value)}
              placeholder="en-US / hi-IN"
            />
          </div>

          {sourceMode === 'local' ? (
            <Input
              size="sm"
              label="Local File Path"
              value={customLocalPath}
              onChange={(e) => setCustomLocalPath(e.target.value)}
              placeholder="/Users/you/models/voice.onnx or .tzf.gz"
            />
          ) : (
            <div className={`grid grid-cols-1 gap-3 ${customEngine === 'piper' ? 'md:grid-cols-2' : ''}`}>
              <Input
                size="sm"
                label="Model Download URL"
                value={customDownloadUrl}
                onChange={(e) => setCustomDownloadUrl(e.target.value)}
                placeholder="https://.../model.onnx"
              />
              {customEngine === 'piper' && (
                <Input
                  size="sm"
                  label="Config JSON URL (Optional)"
                  value={customConfigUrl}
                  onChange={(e) => setCustomConfigUrl(e.target.value)}
                  placeholder="https://.../model.onnx.json"
                />
              )}
            </div>
          )}

          <Input
            size="sm"
            label="Description (Optional)"
            value={customDescription}
            onChange={(e) => setCustomDescription(e.target.value)}
            placeholder="Short note about this model"
          />

          {customError && (
            <div className="px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#DC2626] font-mono">
              {customError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                resetCustomForm();
                setShowAddForm(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="xs"
              loading={submittingCustom}
              icon={<Plus className="w-3.5 h-3.5" />}
            >
              Add Model
            </Button>
          </div>
        </form>
      )}

      {error && (
        <div className="px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#DC2626] font-mono flex items-center justify-between">
          <span className="truncate">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="ml-2 font-bold cursor-pointer"
          >
            ×
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="p-10 text-center text-xs text-[#8E887F] flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#D97706]" /> Loading...
        </div>
      ) : (
        <div className="space-y-4">
          {/* Downloaded / Installed Section */}
          <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl shadow-card overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#F4EFEA] bg-[#FAF7F2]/70 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#059669]" />
                <span className="text-xs font-bold text-[#18181B]">Downloaded</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]">
                  {downloadedPacks.length}
                </span>
              </div>
              <span className="text-[10px] font-mono text-[#71717A]">{downloadedFilteredMb} MB</span>
            </div>

            {downloadedPacks.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-[#8E887F]">
                No downloaded models in this category yet.
              </div>
            ) : (
              <div className="divide-y divide-[#F4EFEA]">{downloadedPacks.map(renderPackRow)}</div>
            )}
          </div>

          {/* Available to Download Section */}
          <div className="bg-[#FFFFFF] border border-[#EAE4DB] rounded-2xl shadow-card overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#F4EFEA] bg-[#FAF7F2]/70 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Download className="w-3.5 h-3.5 text-[#D97706]" />
                <span className="text-xs font-bold text-[#18181B]">Available to Download</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#B45309] border border-[#FDE68A]">
                  {availablePacks.length}
                </span>
              </div>
            </div>

            {availablePacks.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-[#8E887F]">
                All models in this category are already downloaded.
              </div>
            ) : (
              <div className="divide-y divide-[#F4EFEA]">{availablePacks.map(renderPackRow)}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
