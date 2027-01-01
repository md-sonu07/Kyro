import { useState, useEffect, useRef, useCallback } from 'react';
import { TopNav } from './components/TopNav';
import { Sidebar, RecentChat } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { AutomationsView } from './components/AutomationsView';
import { CustomizeView } from './components/CustomizeView';
import { SearchModal } from './components/SearchModal';
import {
  VoiceAssistantView,
  LiveVoiceState,
  BackgroundVoiceTurn,
  VOICE_AUDIO_LEVEL_EVENT,
  VoiceEngineHandle,
  VoiceEngineSnapshot,
} from './components/VoiceAssistantView';
import {
  CHAT_SESSIONS_CLEARED_EVENT,
  CHAT_SESSIONS_STORAGE_KEY,
  checkBackendHealth,
  executeCommand,
  loadStoredSettings,
  OPEN_SETTINGS_SECTION_EVENT,
  saveStoredSettings,
  SETTINGS_UPDATED_EVENT,
  SettingsSectionTarget,
} from './services/api';
import {
  eventMatchesAccelerator,
  formatAccelerator,
  loadShortcuts,
  SHORTCUT_TRIGGER_DICTATION_EVENT,
  ShortcutItem,
  SHORTCUTS_UPDATED_EVENT,
  syncShortcutsToElectron,
} from './services/shortcuts';
import { resumeComputerControl, setCursorBayState, stopComputerControl } from './services/computer';
import { ChatMessage, ChatSession } from './types';

const STORAGE_KEY = CHAT_SESSIONS_STORAGE_KEY;
const VOICE_DOCK_OPEN_KEY = 'kyro_voice_dock_open';

export function App() {
  const [currentTab, setCurrentTab] = useState('chats');
  const [settingsInitialPage, setSettingsInitialPage] = useState<SettingsSectionTarget | null>(null);
  const [backendConnected, setBackendConnected] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [shortcuts, setShortcuts] = useState<ShortcutItem[]>(() => loadShortcuts());
  const shortcutsRef = useRef<ShortcutItem[]>(shortcuts);
  const [defaultProvider, setDefaultProvider] = useState<string>(
    () => loadStoredSettings()?.activeProvider || 'gemini'
  );
  const [chatSessions, setChatSessions] = useState<ChatSession[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [notchVoiceState, setNotchVoiceState] = useState<LiveVoiceState>({
    visible: false,
    phase: 'listening',
    label: '',
    caption: '',
  });
  const [notchHudEnabled, setNotchHudEnabled] = useState<boolean>(
    () => loadStoredSettings()?.notchHudEnabled !== false
  );
  const [computerMode, setComputerMode] = useState(false);
  const [notchOpen, setNotchOpen] = useState(false);
  const [voiceStopSignal, setVoiceStopSignal] = useState(0);
  const [voiceMicMuted, setVoiceMicMuted] = useState<boolean>(
    () => loadStoredSettings()?.voiceMicMuted === true
  );
  const [voiceDockOpen, setVoiceDockOpenState] = useState<boolean>(() => {
    try {
      if (localStorage.getItem(VOICE_DOCK_OPEN_KEY) === 'false') return false;
    } catch {
      // ignore storage errors
    }
    return true;
  });
  const setVoiceDockOpen = useCallback((open: boolean) => {
    setVoiceDockOpenState(open);
    try {
      localStorage.setItem(VOICE_DOCK_OPEN_KEY, String(open));
    } catch {
      // ignore storage errors
    }
  }, []);
  const voiceEngineRef = useRef<VoiceEngineHandle | null>(null);
  const [voiceSnapshot, setVoiceSnapshot] = useState<VoiceEngineSnapshot>(() => {
    const s = loadStoredSettings();
    const listenMode =
      s?.voiceListenMode === 'wakeword' || s?.voiceListenMode === 'ptt'
        ? s.voiceListenMode
        : 'handsfree';
    const isListening = s?.voiceMicMuted !== true;
    const wakeWord = s?.wakeWord || 'Hey Kyro';
    return {
      phase: 'listening',
      label: !isListening
        ? 'Mic muted'
        : listenMode === 'ptt'
          ? 'Click orb to speak'
          : listenMode === 'wakeword'
            ? `Say "${wakeWord}"`
            : 'Listening...',
      caption: '',
      isListening,
      isRecording: false,
      isTranscribing: false,
      isProcessing: false,
      isSpeaking: false,
      isAwake: false,
      listenMode,
      wakeWord,
      voiceSpeechEnabled: s?.autoSpeak ?? true,
      micError: null,
      statusNote: null,
    };
  });
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  const bgTurnSessionMapRef = useRef<Record<string, string>>({});

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  // Forward live voice status & captions to Electron notch HUD (shown when window is hidden/minimized/unfocused)
  // Controlled by Settings -> Floating Notch HUD (and toggled off when user clicks X on the HUD)
  useEffect(() => {
    const api = (window as any).electronAPI;
    const isActivelyBusy =
      notchVoiceState.visible &&
      (notchVoiceState.phase === 'speaking' ||
        notchVoiceState.phase === 'recording' ||
        notchVoiceState.phase === 'thinking' ||
        notchVoiceState.phase === 'transcribing');
    const isMutedIdle = voiceMicMuted && !isActivelyBusy;
    api?.send?.('kyro:notch-update', {
      enabled: notchHudEnabled,
      visible: notchHudEnabled && (isActivelyBusy || notchVoiceState.visible || isMutedIdle),
      phase: isMutedIdle ? 'listening' : notchVoiceState.phase,
      label: '',
      caption: isMutedIdle ? '' : notchVoiceState.caption || '',
      muted: voiceMicMuted,
    });
  }, [notchVoiceState, notchHudEnabled, voiceMicMuted]);

  // Pipe throttled live mic/voice audio levels straight into the Floating Notch HUD underline wave
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api?.send) return;
    let lastSentAt = 0;
    const onLevel = (e: Event) => {
      const now = performance.now();
      const level = Number((e as CustomEvent<number>).detail) || 0;
      if (level > 0.01 && now - lastSentAt < 38) return;
      lastSentAt = now;
      api.send('kyro:notch-level', { level });
    };
    window.addEventListener(VOICE_AUDIO_LEVEL_EVENT, onLevel);
    return () => window.removeEventListener(VOICE_AUDIO_LEVEL_EVENT, onLevel);
  }, []);

  // Handle Mute/Stop/Open/Cursor clicks coming from the macOS notch HUD
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api?.on) return;
    if (api.invoke) {
      void api.invoke('kyro:get-notch-state').then((st: { pinnedOpen?: boolean } | null) => {
        if (st && typeof st.pinnedOpen === 'boolean') setNotchOpen(st.pinnedOpen);
      });
    }
    const unsubNotchState = api.on('kyro:notch-state', (st: { pinnedOpen?: boolean }) => {
      if (st && typeof st.pinnedOpen === 'boolean') setNotchOpen(st.pinnedOpen);
    });
    const unsubNotchAction = api.on('kyro:notch-action', (action: { type?: string }) => {
      if (action?.type === 'toggle-mute') {
        const current = loadStoredSettings() || {};
        const nextMuted = !current.voiceMicMuted;
        setVoiceMicMuted(nextMuted);
        saveStoredSettings({ ...current, voiceMicMuted: nextMuted });
      } else if (action?.type === 'toggle-computer') {
        setComputerMode((prev) => {
          const next = !prev;
          if (!next) void stopComputerControl(true);
          return next;
        });
      } else if (action?.type === 'resume-computer') {
        void resumeComputerControl();
      } else if (action?.type === 'stop') {
        const current = loadStoredSettings() || {};
        setNotchHudEnabled(false);
        saveStoredSettings({ ...current, notchHudEnabled: false });
        setVoiceStopSignal((n) => n + 1);
      } else if (action?.type === 'open') {
        const current = loadStoredSettings() || {};
        setNotchHudEnabled(true);
        saveStoredSettings({ ...current, notchHudEnabled: true });
      }
    });
    return () => {
      unsubNotchState?.();
      unsubNotchAction?.();
    };
  }, []);

  useEffect(() => {
    setCursorBayState({ computerMode });
  }, [computerMode]);

  useEffect(() => {
    const pingBackend = async () => {
      try {
        const res = await checkBackendHealth();
        setBackendConnected(res.status === 'ok');
      } catch {
        setBackendConnected(false);
      }
    };
    pingBackend();
    const interval = setInterval(pingBackend, 5000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    shortcutsRef.current = shortcuts;
  }, [shortcuts]);

  useEffect(() => {
    syncShortcutsToElectron(shortcutsRef.current);
    const onShortcutsUpdated = () => {
      setShortcuts(loadShortcuts());
    };
    window.addEventListener(SHORTCUTS_UPDATED_EVENT, onShortcutsUpdated);
    return () => window.removeEventListener(SHORTCUTS_UPDATED_EVENT, onShortcutsUpdated);
  }, []);

  const executeShortcutAction = useCallback(
    (item: { actionType?: string; value?: string }) => {
      switch (item?.actionType) {
        case 'toggle_mute':
          voiceEngineRef.current?.toggleMic();
          break;
        case 'toggle_speaker':
          voiceEngineRef.current?.toggleSpeechOutput();
          break;
        case 'toggle_assistant':
          if (currentTab !== 'chats') {
            setCurrentTab('chats');
            setVoiceDockOpen(true);
          } else {
            setVoiceDockOpen(!voiceDockOpen);
          }
          break;
        case 'toggle_recording':
          if (currentTab !== 'chats') setCurrentTab('chats');
          setTimeout(() => {
            window.dispatchEvent(new Event(SHORTCUT_TRIGGER_DICTATION_EVENT));
          }, 40);
          break;
        case 'toggle_computer':
          setComputerMode((prev) => {
            const next = !prev;
            if (next && currentTab !== 'chats') setCurrentTab('chats');
            if (!next) void stopComputerControl(true);
            return next;
          });
          break;
        case 'stop_computer':
          void stopComputerControl(false);
          break;
        case 'toggle_notch':
          (window as any).electronAPI?.send?.('kyro:notch-toggle');
          break;
        case 'new_chat':
          setActiveSessionId(null);
          setCurrentTab('chats');
          break;
        case 'open_search':
          setIsSearchOpen(true);
          break;
        case 'open_settings':
          setCurrentTab('customize');
          break;
        case 'command':
          if (item.value) {
            void executeCommand(item.value, defaultProvider, true);
          }
          break;
        case 'open_url':
          if (item.value) {
            void executeCommand(`open ${item.value}`, defaultProvider, true);
          }
          break;
        default:
          break;
      }
    },
    [currentTab, voiceDockOpen, setVoiceDockOpen, defaultProvider]
  );

  const executeShortcutRef = useRef(executeShortcutAction);
  useEffect(() => {
    executeShortcutRef.current = executeShortcutAction;
  }, [executeShortcutAction]);

  // Global shortcuts from Electron + in-app keyboard shortcut matcher
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        return;
      }
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable)
      );
      for (const item of shortcutsRef.current) {
        if (!item.enabled || !item.accelerator) continue;
        // Avoid hijacking plain Cmd+N/F when editing unless user added Shift/Alt
        if (inEditable && item.actionType === 'open_search' && !e.shiftKey) continue;
        if (eventMatchesAccelerator(e, item.accelerator)) {
          e.preventDefault();
          executeShortcutRef.current(item);
          return;
        }
      }
    };
    const onExecuteShortcut = (e: Event) => {
      const detail = (e as CustomEvent<{ actionType?: string; value?: string }>).detail;
      if (detail) executeShortcutRef.current(detail);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('kyro:execute-shortcut', onExecuteShortcut);
    const unsubGlobalShortcut = (window as any).electronAPI?.on?.(
      'kyro:shortcut-fired',
      (item: { actionType?: string; value?: string }) => {
        executeShortcutRef.current(item);
      }
    );
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('kyro:execute-shortcut', onExecuteShortcut);
      unsubGlobalShortcut?.();
    };
  }, []);

  useEffect(() => {
    const onSessionsCleared = () => {
      setChatSessions([]);
      setActiveSessionId(null);
    };
    const onSettingsUpdated = () => {
      const s = loadStoredSettings();
      if (s?.activeProvider) setDefaultProvider(s.activeProvider);
      if (typeof s?.voiceMicMuted === 'boolean') setVoiceMicMuted(s.voiceMicMuted);
      if (typeof s?.notchHudEnabled === 'boolean') setNotchHudEnabled(s.notchHudEnabled);
    };
    const onOpenSettingsSection = (e: Event) => {
      const page = (e as CustomEvent<{ page?: SettingsSectionTarget }>)?.detail?.page;
      if (page) setSettingsInitialPage(page);
      setCurrentTab('customize');
    };
    window.addEventListener(CHAT_SESSIONS_CLEARED_EVENT, onSessionsCleared);
    window.addEventListener(SETTINGS_UPDATED_EVENT, onSettingsUpdated);
    window.addEventListener(OPEN_SETTINGS_SECTION_EVENT, onOpenSettingsSection);
    return () => {
      window.removeEventListener(CHAT_SESSIONS_CLEARED_EVENT, onSessionsCleared);
      window.removeEventListener(SETTINGS_UPDATED_EVENT, onSettingsUpdated);
      window.removeEventListener(OPEN_SETTINGS_SECTION_EVENT, onOpenSettingsSection);
    };
  }, []);

  const handleSaveSession = (session: ChatSession) => {
    setChatSessions((prev) => {
      const existingIndex = prev.findIndex((s) => s.id === session.id);
      const updated =
        existingIndex >= 0
          ? prev.map((s, idx) => (idx === existingIndex ? { ...s, ...session } : s))
          : [session, ...prev];
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {
        console.error('Failed to persist chat sessions:', e);
      }
      return updated;
    });
    setActiveSessionId(session.id);
  };

  const handleUpdateSessionMeta = useCallback(
    (
      id: string,
      patch: Partial<
        Pick<ChatSession, 'title' | 'pinned' | 'unread' | 'archived' | 'projectId' | 'projectName'>
      >
    ) => {
      setChatSessions((prev) => {
        const updated = prev.map((s) =>
          s.id === id ? { ...s, ...patch, updatedAt: Date.now() } : s
        );
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
        } catch (e) {
          console.error('Failed to persist chat session metadata:', e);
        }
        return updated;
      });
    },
    []
  );

  const handleDeleteSessionById = useCallback((id: string) => {
    setChatSessions((prev) => {
      const updated = prev.filter((c) => c.id !== id);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {
        console.error('Failed to delete chat session:', e);
      }
      return updated;
    });
    setActiveSessionId((prevId) => (prevId === id ? null : prevId));
  }, []);

  const handleBackgroundTurn = useCallback((turn: BackgroundVoiceTurn) => {
    // Route all chunks of one voice turn into the same Chat session (creating one if on Hero view)
    let targetId = bgTurnSessionMapRef.current[turn.userMsgId];
    if (!targetId) {
      targetId = activeSessionIdRef.current || `s-${Date.now()}`;
      bgTurnSessionMapRef.current[turn.userMsgId] = targetId;
      activeSessionIdRef.current = targetId;
      setActiveSessionId(targetId);
    }

    const userMsg: ChatMessage = {
      id: turn.userMsgId,
      role: 'user',
      content: turn.userText,
      timestamp: turn.timestamp,
      provider: turn.provider,
    };
    const assistantMsg: ChatMessage = {
      id: turn.assistantMsgId,
      role: 'assistant',
      content: turn.assistantText,
      timestamp: turn.timestamp,
      provider: turn.provider,
      intentType: turn.intent,
      actionExecuted: turn.action,
      executionTimeMs: turn.latency,
    };

    setChatSessions((prev) => {
      const existing = prev.find((s) => s.id === targetId);
      let nextSession: ChatSession;
      if (existing) {
        const msgs = [...(existing.messages || [])];
        const uIdx = msgs.findIndex((m) => m.id === turn.userMsgId);
        if (uIdx >= 0) msgs[uIdx] = userMsg;
        else msgs.push(userMsg);
        const aIdx = msgs.findIndex((m) => m.id === turn.assistantMsgId);
        if (aIdx >= 0) msgs[aIdx] = assistantMsg;
        else msgs.push(assistantMsg);
        const cleanDesc = (turn.assistantText || '')
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .replace(/[*#`_~]/g, '')
          .trim();
        nextSession = {
          ...existing,
          messages: msgs,
          desc: cleanDesc.slice(0, 50) || existing.desc,
          updatedAt: Date.now(),
          provider: turn.provider,
        };
      } else {
        const cleanDesc = (turn.assistantText || '')
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .replace(/[*#`_~]/g, '')
          .trim();
        nextSession = {
          id: targetId,
          title: turn.userText.slice(0, 38) || 'Voice chat',
          desc: cleanDesc.slice(0, 50) || 'Voice reply from Kyro',
          messages: [userMsg, assistantMsg],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          provider: turn.provider,
          mode: 'chat',
        };
      }

      const updated = existing
        ? prev.map((s) => (s.id === targetId ? nextSession : s))
        : [nextSession, ...prev];
      if (turn.isDone) {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
        } catch (e) {
          console.error('Failed to persist voice chat session:', e);
        }
        delete bgTurnSessionMapRef.current[turn.userMsgId];
      }
      return updated;
    });
  }, []);

  const handleNewChat = () => {
    setActiveSessionId(null);
    setCurrentTab('chats');
  };

  const handleSelectRecentChat = (chat: RecentChat) => {
    setActiveSessionId(chat.id);
    const session = chatSessions.find((s) => s.id === chat.id);
    if (session?.unread) {
      handleUpdateSessionMeta(chat.id, { unread: false });
    }
    setCurrentTab('chats');
  };

  const handleToggleNotch = useCallback(() => {
    (window as any).electronAPI?.send?.('kyro:notch-toggle');
  }, []);

  const recentChats: RecentChat[] = [...chatSessions]
    .sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff !== 0) return pinDiff;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    })
    .map((s) => ({
      id: s.id,
      title: s.title,
      desc: s.desc,
      mode: s.mode,
      pinned: s.pinned,
      unread: s.unread,
      archived: s.archived,
      projectName: s.projectName,
      messages: s.messages,
    }));

  const activeSession = chatSessions.find((s) => s.id === activeSessionId) || null;

  return (
    <div className="flex flex-col h-screen w-screen bg-[#F8F5EE] overflow-hidden select-none font-sans">
      
      {/* Main App Workspace */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left Navigation Sidebar */}
        <Sidebar
          currentTab={currentTab}
          setCurrentTab={(tab) => {
            setCurrentTab(tab);
          }}
          onNewChat={handleNewChat}
          onOpenSearch={() => setIsSearchOpen(true)}
          recentChats={recentChats}
          activeChatId={activeSessionId}
          onSelectRecentChat={handleSelectRecentChat}
          onRenameChat={(id, nextTitle) => handleUpdateSessionMeta(id, { title: nextTitle })}
          onTogglePinChat={(id) => {
            const target = chatSessions.find((s) => s.id === id);
            if (target) handleUpdateSessionMeta(id, { pinned: !target.pinned });
          }}
          onDeleteChat={handleDeleteSessionById}
        />

        {/* Main Canvas View with Warm Ambient Backdrop */}
        <main className="flex-1 warm-canvas-gradient overflow-hidden flex flex-col relative">
          {/* Top Navigation Bar */}
          <TopNav
            backendConnected={backendConnected}
            notchOpen={notchOpen}
            onToggleNotch={handleToggleNotch}
            notchShortcut={formatAccelerator(
              shortcuts.find((s) => s.id === 'toggle-notch' && s.enabled)?.accelerator || ''
            )}
          />

          <div className="flex-1 overflow-hidden flex flex-col min-h-0">
            {/* Unified Main Workspace: Chat + Live Voice / Automations / Settings */}
            {currentTab === 'chats' && (
              <ChatView
                key={activeSessionId || 'new'}
                activeSession={activeSession}
                onSaveSession={handleSaveSession}
                onNewChat={handleNewChat}
                computerMode={computerMode}
                onToggleComputerMode={() => {
                  setComputerMode((prev) => {
                    const next = !prev;
                    if (!next) void stopComputerControl(true);
                    return next;
                  });
                }}
                onSetComputerMode={setComputerMode}
                voiceDockOpen={voiceDockOpen}
                onSetVoiceDockOpen={setVoiceDockOpen}
                voiceSnapshot={voiceSnapshot}
                voiceEngineRef={voiceEngineRef}
                shortcutLabels={{
                  mute: formatAccelerator(
                    shortcuts.find((s) => s.id === 'toggle-mute' && s.enabled)?.accelerator || ''
                  ),
                  speaker: formatAccelerator(
                    shortcuts.find((s) => s.id === 'toggle-speaker' && s.enabled)?.accelerator || ''
                  ),
                  assistant: formatAccelerator(
                    shortcuts.find((s) => s.id === 'toggle-assistant' && s.enabled)?.accelerator || ''
                  ),
                  recording: formatAccelerator(
                    shortcuts.find((s) => s.id === 'toggle-recording' && s.enabled)?.accelerator || ''
                  ),
                  computer: formatAccelerator(
                    shortcuts.find((s) => s.id === 'toggle-computer' && s.enabled)?.accelerator || ''
                  ),
                }}
              />
            )}
            {currentTab === 'automations' && <AutomationsView />}
            {currentTab === 'customize' && <CustomizeView initialPage={settingsInitialPage} />}
          </div>

          {/* Headless Always-On Voice Engine (keeps "Hey Kyro", Live Dock & macOS Notch HUD active) */}
          <VoiceAssistantView
            ref={voiceEngineRef}
            headless
            isActiveView={false}
            activeSession={activeSession}
            onSaveSession={handleSaveSession}
            onNewChat={() => setActiveSessionId(null)}
            onBackToChat={() => setCurrentTab('chats')}
            onNotchStateChange={setNotchVoiceState}
            onSnapshotChange={setVoiceSnapshot}
            onBackgroundTurn={handleBackgroundTurn}
            onWake={() => setVoiceDockOpen(true)}
            onSetComputerMode={(enabled) => {
              setComputerMode(enabled);
              if (enabled && currentTab !== 'chats') setCurrentTab('chats');
            }}
            computerMode={computerMode}
            stopSignal={voiceStopSignal}
          />

        </main>
      </div>

      {/* Centered Universal Search Popup (ChatGPT-style) */}
      <SearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        chatSessions={chatSessions}
        onSelectSession={(id) => {
          setActiveSessionId(id);
          const session = chatSessions.find((s) => s.id === id);
          if (session?.unread) {
            handleUpdateSessionMeta(id, { unread: false });
          }
          setCurrentTab('chats');
        }}
        onNavigateTab={(tab) => {
          setCurrentTab(tab);
        }}
      />
    </div>
  );
}

export default App;
