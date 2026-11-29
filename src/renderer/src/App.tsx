/**
 * App.tsx — Root UI shell for the ai-worker renderer process.
 *
 * Architecture: This component is ONLY responsible for:
 *   1. Rendering the top-level layout (Sidebar, Header, main content area)
 *   2. Routing between views (chat, connections, settings)
 *
 * What this file does NOT do (extracted to hooks):
 *   - Agent execution logic → useAgent.ts
 *   - LLM status polling → useLLMStatus.ts
 *   - Auth persistence → useAuthPersistence.ts
 *   - Settings sync → useSettingsSync.ts
 *
 * Phase 3 note: This file does not change in Phase 3. The agent swap
 *   (local → remote) happens entirely inside useAgent.ts.
 */

import React, { useState, useEffect, useRef } from "react";
import { MessageSquare, Network, Settings as SettingsIcon } from "lucide-react";
import { VoiceInput } from "./components/VoiceInput";
import { ChatView } from "./components/ChatView";
import { ConnectionsPanel } from "./components/ConnectionsPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { FileChangeReview } from "./components/FileChangeReview";
import { CommandPalette } from "./components/CommandPalette";
import { Sidebar, View } from "./components/Sidebar";
import { Header } from "./components/Header";
import { WhatsAppConnectionDialog } from "./components/WhatsAppConnectionDialog";

import { useChatStore } from "./stores/chatStore";
import { useMcpStore } from "./stores/mcpStore";
import { useWhatsAppStore } from "./stores/whatsappStore";
import { useSettingsStore } from "./stores/settingsStore";
import { useAuthStore } from "./stores/authStore";
import electron from "./lib/electron";
import { useAuthPersistence } from "./hooks/useAuthPersistence";
import { useSettingsSync } from "./hooks/useSettingsSync";
import { useAgent } from "./hooks/useAgent";
import { useLLMStatus } from "./hooks/useLLMStatus";
import { ExternalTaskPlanner } from "./components/ExternalTaskPlanner";
import { useLocalMcpBridge } from "./hooks/useLocalMcpBridge";
import { useWhatsAppBridge } from "./hooks/useWhatsAppBridge";
import { MissingDependenciesScreen } from "./components/MissingDependenciesScreen";
import { ExperimentProvider } from "./lib/experiments/experimentProvider";
import { useThemeSync } from "./hooks/useThemeSync";
import { setFirebaseEnabled } from "./lib/firebase/init";

function App() {
  const [currentView, setCurrentView] = useState<View>("chat");
  const [settingsInitialSection, setSettingsInitialSection] = useState<'privacy' | 'llm' | 'agents'>('privacy');
  const [chatDraft, setChatDraft] = useState('');
  const handleViewChange = (view: View) => {
    if (view === 'settings') setSettingsInitialSection('privacy');
    setCurrentView(view);
  };
  const openModelSettings = () => {
    setSettingsInitialSection('llm');
    setCurrentView('settings');
  };
  const openAgentSettings = () => {
    setSettingsInitialSection('agents');
    setCurrentView('settings');
  };
  const privacyMode = useSettingsStore((s) => s.privacyMode);
  const previousPrivacyMode = useRef(privacyMode);

  useEffect(() => {
    setFirebaseEnabled(privacyMode === 'connected');
    void electron.store.set('privacyMode', privacyMode).catch((error) => {
      console.error('[Privacy] Failed to update main-process mode:', error);
    });

    if (previousPrivacyMode.current === 'connected' && privacyMode === 'local-only') {
      const mcp = useMcpStore.getState();
      const whatsapp = useWhatsAppStore.getState();
      whatsapp.setWhatsAppEnabled(false);
      whatsapp.closeDialog();
      void Promise.allSettled([
        ...mcp.servers.filter((server) => server.connected).map((server) => mcp.disconnect(server.id)),
        electron.whatsapp.disconnect(false),
        useAuthStore.getState().signOut(),
      ]);
    }

    previousPrivacyMode.current = privacyMode;
  }, [privacyMode]);
  
  // Expose store for E2E tests
  if (import.meta.env.MODE === 'test') {
    (window as any).useChatStore = useChatStore;
  }

  const [dependenciesResolved, setDependenciesResolved] = useState(() => {
    // Only skip the long background shell check during automated test runs.
    // Using process.env.NODE_ENV ensures this bypass is compile-time and
    // can never leak into production or persist across user sessions.
    return import.meta.env.MODE === 'test'
  });

  useEffect(() => {
    const triggerCheck = () => setDependenciesResolved(false);
    window.addEventListener('app:check-dependencies', triggerCheck);
    return () => window.removeEventListener('app:check-dependencies', triggerCheck);
  }, []);

  // ── Store subscriptions ───────────────────────────────────────────────────
  const {
    activeSessionId,
    sessions,
    isSessionProcessing,
    abortSession,
  } = useChatStore();

  const activeSession = sessions.find((s) => s.id === activeSessionId);
  // Whether the currently-active session is processing (used to disable the input)
  const activeIsProcessing = activeSessionId ? isSessionProcessing(activeSessionId) : false;

  // ── Side-effect hooks ─────────────────────────────────────────────────────
  useAuthPersistence();
  useSettingsSync();
  useThemeSync();
  useWhatsAppBridge(privacyMode === 'connected'); // Connected mode only; never restore or process integrations locally.

  // Ensure MCP is initialized for the chat view. ConnectionsPanel also calls
  // initialize(), but we need it ready before the user opens that panel.
  useEffect(() => {
    const mcp = useMcpStore.getState();
    if (!mcp.initialized) {
      mcp.initialize();
    }
  }, []);

  // ── Business logic hooks ──────────────────────────────────────────────────
  // All agent execution logic lives in useAgent. All LLM status polling lives
  // in useLLMStatus. App.tsx just wires their outputs to the UI.

  const { handleSubmit } = useAgent();
  const { llmStatus, localModelReady } = useLLMStatus(currentView);
  useLocalMcpBridge();
  const chatReady = privacyMode === 'local-only' ? localModelReady : llmStatus.available;
  const headerStatus = privacyMode === 'local-only' && !localModelReady
    ? { provider: null, available: false }
    : llmStatus;

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <ExperimentProvider>
    <div className="flex h-full min-h-0 min-w-0 bg-[var(--color-bg-dark)] text-[var(--color-text-primary)] font-sans overflow-hidden">
      <CommandPalette onViewChange={handleViewChange} />
      {!dependenciesResolved && <MissingDependenciesScreen onResolved={() => setDependenciesResolved(true)} />}
      
      {currentView !== "settings" && (
        <Sidebar currentView={currentView} onViewChange={handleViewChange} />
      )}

      <div className="flex-1 flex flex-col relative min-w-0 min-h-0">
        <Header status={headerStatus} />

        <main className="flex-1 flex flex-col overflow-hidden min-w-0 min-h-0">
          {currentView === "chat" && (
            <div className="flex-1 flex flex-col overflow-hidden min-w-0 min-h-0 relative">
              <div className="flex-1 min-h-0 overflow-hidden flex flex-col relative w-full pb-0 bg-[var(--color-bg-dark)] z-0">
                <ChatView llmReady={chatReady} localModelReady={localModelReady} onOpenSettings={openModelSettings} onOpenAgentSettings={openAgentSettings} />
              </div>

              <div className="pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] px-3 sm:px-6 flex justify-center w-full z-10 bg-[var(--color-bg-dark)] shrink-0 shadow-[var(--shadow-top)]">
                <div className="w-full max-w-2xl">
                  <VoiceInput
                    onSubmit={handleSubmit}
                    draft={chatDraft}
                    onDraftChange={setChatDraft}
                    localModelReady={localModelReady}
                    onOpenSettings={openModelSettings}
                    // Only disable input while THIS session is the one processing
                    disabled={activeIsProcessing}
                    onAbort={activeSessionId ? () => abortSession(activeSessionId) : undefined}
                  />
                </div>
              </div>
            </div>
          )}

          {currentView === "connections" && <ConnectionsPanel />}
          {currentView === "settings" && <SettingsPanel initialSection={settingsInitialSection} onClose={() => setCurrentView("chat")} />}
        </main>
        <nav aria-label="Main navigation" className="md:hidden shrink-0 grid grid-cols-3 border-t border-[var(--color-border)] bg-[var(--color-card-dark)] px-2 pb-[env(safe-area-inset-bottom)]">
          {([
            ['chat', 'Chat', MessageSquare],
            ['connections', 'Connections', Network],
            ['settings', 'Settings', SettingsIcon],
          ] as const).map(([view, label, Icon]) => (
            <button key={view} type="button" onClick={() => handleViewChange(view)} aria-current={currentView === view ? 'page' : undefined}
              className={`flex min-h-12 flex-col items-center justify-center gap-0.5 text-[11px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)] ${currentView === view ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-muted)]'}`}>
              <Icon size={17} aria-hidden="true" />{label}
            </button>
          ))}
        </nav>
      </div>

      <FileChangeReview />
      <ExternalTaskPlanner />
      {privacyMode === 'connected' && <WhatsAppConnectionDialog />}
    </div>
    </ExperimentProvider>
  );
}

export default App;
