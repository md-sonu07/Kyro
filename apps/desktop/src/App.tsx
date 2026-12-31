import { useState, useEffect, useRef, useCallback } from 'react';
import { Mic, MicOff, X } from 'lucide-react';
import { TopNav, TopNavView } from './components/TopNav';
import { Sidebar, RecentChat } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { ProjectsView } from './components/ProjectsView';
import { TasksView } from './components/TasksView';
import { AgentsView } from './components/AgentsView';
import { CustomizeView } from './components/CustomizeView';
import { SearchModal } from './components/SearchModal';
import {
  VoiceAssistantView,
  LiveVoiceState,
  BackgroundVoiceTurn,
} from './components/VoiceAssistantView';
import { VoicePopup } from './components/VoicePopup';
import {
  CHAT_SESSIONS_CLEARED_EVENT,
  CHAT_SESSIONS_STORAGE_KEY,
  checkBackendHealth,
  loadStoredSettings,
  saveStoredSettings,
  SETTINGS_UPDATED_EVENT,
} from './services/api';
import { ChatMessage, ChatSession } from './types';

const STORAGE_KEY = CHAT_SESSIONS_STORAGE_KEY;

export function App() {
  const [activeView, setActiveView] = useState<TopNavView>('chats');
  const [currentTab, setCurrentTab] = useState('chats');
  const [backendConnected, setBackendConnected] = useState(false);
  const [isVoicePopupOpen, setIsVoicePopupOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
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
  const [liveVoiceState, setLiveVoiceState] = useState<LiveVoiceState>({
    visible: false,
    phase: 'listening',
    label: '',
  });
  const [notchVoiceState, setNotchVoiceState] = useState<LiveVoiceState>({
    visible: false,
    phase: 'listening',
    label: '',
  });
  const [computerMode, setComputerMode] = useState(false);
  const [voiceStopSignal, setVoiceStopSignal] = useState(0);
  const [voiceMicMuted, setVoiceMicMuted] = useState<boolean>(
    () => loadStoredSettings()?.voiceMicMuted === true
  );
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  const bgTurnSessionMapRef = useRef<Record<string, string>>({});

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  // Forward live voice status to Electron notch HUD (shown only when window is hidden/minimized/unfocused)
  useEffect(() => {
    const api = (window as any).electronAPI;
    api?.send?.('kyro:notch-update', {
      visible: notchVoiceState.visible,
      phase: notchVoiceState.phase,
      label: notchVoiceState.label,
      muted: voiceMicMuted,
    });
  }, [notchVoiceState, voiceMicMuted]);

  // Handle Mute/Stop clicks coming from the macOS notch HUD
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api?.on) return;
    return api.on('kyro:notch-action', (action: { type?: string }) => {
      if (action?.type === 'toggle-mute') {
        const current = loadStoredSettings() || {};
        const nextMuted = !current.voiceMicMuted;
        setVoiceMicMuted(nextMuted);
        saveStoredSettings({ ...current, voiceMicMuted: nextMuted });
      } else if (action?.type === 'stop') {
        setVoiceStopSignal((n) => n + 1);
      }
    });
  }, []);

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

  // Global keyboard shortcut: Cmd+K / Ctrl+K to open Voice Assistant
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsVoicePopupOpen((prev) => !prev);
      }
      if (e.key === 'Escape') {
        setIsVoicePopupOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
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
    };
    window.addEventListener(CHAT_SESSIONS_CLEARED_EVENT, onSessionsCleared);
    window.addEventListener(SETTINGS_UPDATED_EVENT, onSettingsUpdated);
    return () => {
      window.removeEventListener(CHAT_SESSIONS_CLEARED_EVENT, onSessionsCleared);
      window.removeEventListener(SETTINGS_UPDATED_EVENT, onSettingsUpdated);
    };
  }, []);

  const saveSessionsToStorage = (sessions: ChatSession[]) => {
    setChatSessions(sessions);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
    } catch (e) {
      console.error('Failed to persist chat sessions:', e);
    }
  };

  const handleSaveSession = (session: ChatSession) => {
    setChatSessions((prev) => {
      const existingIndex = prev.findIndex((s) => s.id === session.id);
      const updated =
        existingIndex >= 0
          ? prev.map((s, idx) => (idx === existingIndex ? session : s))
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
          desc: cleanDesc.slice(0, 50) || 'Voice reply from Cairo',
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
    setActiveView('chats');
  };

  const handleSelectRecentChat = (chat: RecentChat) => {
    setActiveSessionId(chat.id);
    const session = chatSessions.find((s) => s.id === chat.id);
    const isVoice = chat.mode === 'voice' || session?.mode === 'voice' || chat.title.startsWith('🎤');
    if (isVoice) {
      setActiveView('assistant');
      setCurrentTab('chats');
    } else {
      setActiveView('chats');
      setCurrentTab('chats');
    }
  };

  const handleDeleteRecentChat = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = chatSessions.filter((c) => c.id !== id);
    saveSessionsToStorage(updated);
    if (activeSessionId === id) {
      setActiveSessionId(null);
    }
  };

  const handleTopNavChange = (view: TopNavView) => {
    setActiveView(view);
    if (view === 'chats') {
      setCurrentTab('chats');
    }
  };

  const handleToggleComputerMode = useCallback(() => {
    setComputerMode((prev) => {
      const next = !prev;
      if (next && (activeView !== 'chats' || currentTab !== 'chats')) {
        setActiveView('chats');
        setCurrentTab('chats');
      }
      return next;
    });
  }, [activeView, currentTab]);

  const recentChats: RecentChat[] = chatSessions.map((s) => ({
    id: s.id,
    title: s.title,
    desc: s.desc,
    mode: s.mode,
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
            setActiveView('chats');
          }}
          onNewChat={handleNewChat}
          onOpenSearch={() => setIsSearchOpen(true)}
          recentChats={recentChats}
          activeChatId={activeSessionId}
          onSelectRecentChat={handleSelectRecentChat}
          onDeleteRecentChat={handleDeleteRecentChat}
        />

        {/* Main Canvas View with Warm Ambient Backdrop */}
        <main className="flex-1 warm-canvas-gradient overflow-hidden flex flex-col relative">
          {/* Top Navigation Bar with Traffic Lights & [ Chat | Voice Assistant ] Switcher */}
          <TopNav
            activeView={activeView}
            setActiveView={handleTopNavChange}
            backendConnected={backendConnected}
            computerMode={computerMode}
            onToggleComputerMode={handleToggleComputerMode}
          />

          <div className="flex-1 overflow-hidden flex flex-col">
            {/* Keep VoiceAssistantView persistently mounted so global wake word works in Chat & everywhere */}
            <div
              className={
                activeView === 'assistant' ? 'flex-1 overflow-hidden flex flex-col' : 'hidden'
              }
            >
              <VoiceAssistantView
                isActiveView={activeView === 'assistant'}
                activeSession={activeSession}
                onSaveSession={handleSaveSession}
                onNewChat={() => setActiveSessionId(null)}
                onBackToChat={() => handleTopNavChange('chats')}
                onLiveStateChange={setLiveVoiceState}
                onNotchStateChange={setNotchVoiceState}
                onBackgroundTurn={handleBackgroundTurn}
                stopSignal={voiceStopSignal}
              />
            </div>

            {activeView !== 'assistant' && (
              <>
                {currentTab === 'chats' && (
                  <ChatView
                    key={activeSessionId || 'new'}
                    activeSession={activeSession}
                    onSaveSession={handleSaveSession}
                    onNewChat={handleNewChat}
                    onOpenVoicePopup={() => setIsVoicePopupOpen(true)}
                    computerMode={computerMode}
                    onToggleComputerMode={handleToggleComputerMode}
                  />
                )}
                {currentTab === 'projects' && (
                  <ProjectsView
                    onStartChat={() => {
                      setActiveSessionId(null);
                      setCurrentTab('chats');
                      setActiveView('chats');
                    }}
                  />
                )}
                {currentTab === 'tasks' && <TasksView />}
                {currentTab === 'agents' && (
                  <AgentsView
                    onStartChat={() => {
                      setActiveSessionId(null);
                      setCurrentTab('chats');
                      setActiveView('chats');
                    }}
                  />
                )}
                {currentTab === 'customize' && <CustomizeView />}
              </>
            )}
          </div>

          {/* Floating Compact Top-Right Voice Active Pill (visible when awake/active outside Voice tab) */}
          {activeView !== 'assistant' && liveVoiceState.visible && (
            <div className="absolute top-[68px] right-5 z-40 flex items-center gap-2.5 pl-3 pr-2 py-2 rounded-2xl bg-[#FFFFFF]/95 dark:bg-[#212121]/95 border border-[#EAE4DB] dark:border-[#2E2E2E] shadow-lg backdrop-blur-md">
              <button
                type="button"
                onClick={() => handleTopNavChange('assistant')}
                className="flex items-center gap-2.5 cursor-pointer focus:outline-none"
                title="Open Voice Assistant"
              >
                {/* Pulsing Heartbeat Dot */}
                <span className="relative flex h-3 w-3 items-center justify-center shrink-0">
                  <span
                    className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${
                      liveVoiceState.phase === 'recording'
                        ? 'bg-[#EF4444] animate-ping'
                        : liveVoiceState.phase === 'speaking' || liveVoiceState.phase === 'thinking' || liveVoiceState.phase === 'transcribing'
                          ? 'bg-[#F59E0B] animate-ping'
                          : 'bg-[#10B981] animate-ping'
                    }`}
                  />
                  <span
                    className={`relative inline-flex rounded-full h-2 w-2 ${
                      liveVoiceState.phase === 'recording'
                        ? 'bg-[#EF4444]'
                        : liveVoiceState.phase === 'speaking' || liveVoiceState.phase === 'thinking' || liveVoiceState.phase === 'transcribing'
                          ? 'bg-[#F59E0B]'
                          : 'bg-[#10B981]'
                    }`}
                  />
                </span>

                {/* Compact Animated Sound Wave */}
                <div className="flex items-center gap-[3px] h-4" aria-hidden="true">
                  {[0.45, 0.85, 1, 0.7, 0.95, 0.6, 0.4].map((factor, idx) => (
                    <span
                      key={idx}
                      className={`w-[2.5px] rounded-full kyro-wave-bar ${
                        liveVoiceState.phase === 'recording'
                          ? 'bg-[#EF4444]'
                          : liveVoiceState.phase === 'speaking' || liveVoiceState.phase === 'thinking' || liveVoiceState.phase === 'transcribing'
                            ? 'bg-[#F59E0B]'
                            : 'bg-[#10B981]'
                      }`}
                      style={{
                        height: `${Math.round(6 + factor * 10)}px`,
                        animationDelay: `${idx * 0.1}s`,
                        animationDuration:
                          liveVoiceState.phase === 'recording' || liveVoiceState.phase === 'speaking'
                            ? '0.62s'
                            : '1.05s',
                      }}
                    />
                  ))}
                </div>

                <span className="text-[11px] font-semibold text-[#18181B] dark:text-[#ECECEC] whitespace-nowrap">
                  {liveVoiceState.label}
                </span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const nextMuted = !voiceMicMuted;
                  setVoiceMicMuted(nextMuted);
                  const current = loadStoredSettings() || {};
                  saveStoredSettings({ ...current, voiceMicMuted: nextMuted });
                }}
                title={voiceMicMuted ? 'Unmute microphone' : 'Mute microphone'}
                className={`p-1 rounded-lg transition-colors cursor-pointer ${
                  voiceMicMuted
                    ? 'bg-[#FEF2F2] text-[#DC2626] hover:bg-[#FEE2E2] dark:bg-[#3A1B1B] dark:text-[#F87171]'
                    : 'text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2E2E2E]'
                }`}
              >
                {voiceMicMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setVoiceStopSignal((n) => n + 1);
                }}
                title="Stop & dismiss"
                className="p-1 rounded-lg text-[#71717A] hover:text-[#18181B] hover:bg-[#F4EFEA] dark:hover:text-[#ECECEC] dark:hover:bg-[#2E2E2E] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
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
          const isVoice = session?.mode === 'voice' || session?.title.startsWith('🎤');
          setActiveView(isVoice ? 'assistant' : 'chats');
          setCurrentTab('chats');
        }}
        onNavigateTab={(tab) => {
          setCurrentTab(tab);
          setActiveView('chats');
        }}
      />

      {/* Floating Voice & Command Assistant Popup */}
      <VoicePopup
        isOpen={isVoicePopupOpen}
        onClose={() => setIsVoicePopupOpen(false)}
        selectedProvider={defaultProvider}
        onSaveSession={handleSaveSession}
      />
    </div>
  );
}

export default App;
