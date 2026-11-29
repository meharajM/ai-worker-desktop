import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
    User,
    Volume2,
    VolumeX,
    Palette,
    Info,
    ChevronRight,
    LogIn,
    LogOut,
    Cpu,
    Loader2,
    Check,
    AlertCircle,
    Flag,
    Download,
    HardDrive,
    Trash2,
    Globe,
    FolderOpen,
    FileText,
    Mic,
    Sparkles,
    Activity,
    Clock,
    Zap,
    Shield
} from 'lucide-react'
import { useLogStore } from '../stores/logStore'
import { useSettingsStore, Theme, LLMProviderType } from '../stores/settingsStore'
import { useAuthStore } from '../stores/authStore'
import { FEATURE_FLAGS, APP_INFO, VOICE_CONFIG } from '../lib/constants'
import { isDevelopmentMode } from '../lib/featureFlags'
import { EnhancedFeatureFlagsPanel } from './EnhancedFeatureFlagsPanel'
import { SystemDependenciesSettings } from './SystemDependenciesSettings'
import { Card, CardContent } from './primitives/Card'
import { StatusBadge } from './primitives/StatusDot'
import { AccountSettings } from './settings/AccountSettings'
import {
    chat,
    subscribeToWebLLMStatus,
    downloadBrowserModel,
    checkWebLLMModelCompatibility,
    testWebLLMConnection, // Kept from original
    WEBLLM_MODELS, // Kept from original
    deleteWebLLMModel // Kept from original
} from '../lib/llm'
import { MemoryPreferencesPanel } from './settings/MemoryPreferencesPanel'
import { ModelSelect } from './ModelSelect'
import { ErrorBoundary } from './ErrorBoundary'
import { LLMProviderSettings } from './settings/llm/LLMProviderSettings'
import { SidebarHeader } from './sidebar/SidebarHeader'
import { ArrowLeft } from 'lucide-react'
import { useChatStore } from '../stores/chatStore'
import { buildLegacyDataExport } from '../lib/legacy-data-export'
import { AgentConnectionsSettings } from './settings/AgentConnectionsSettings'

type SettingsSection = 'privacy' | 'account' | 'llm' | 'agents' | 'voice' | 'memory' | 'browser' | 'appearance' | 'logs' | 'flags' | 'about'

interface SettingsPanelProps {
    onClose: () => void;
    initialSection?: 'privacy' | 'llm' | 'agents';
}

export function SettingsPanel({ onClose, initialSection = 'privacy' }: SettingsPanelProps) {
    const [activeSection, setActiveSection] = useState<SettingsSection>(initialSection)

    const [testingBrowser, setTestingBrowser] = useState(false)
    const [downloadingBrowser, setDownloadingBrowser] = useState(false)
    const [downloadingModelId, setDownloadingModelId] = useState<string | null>(null)
    const [downloadProgress, setDownloadProgress] = useState(0)
    const [testResults, setTestResults] = useState<{ browser?: string }>({})
    const [modelCompatibility, setModelCompatibility] = useState<Record<string, { compatible: boolean; reasons: string[] }>>({})

    const settings = useSettingsStore()
    const auth = useAuthStore()
    const { openLogFolder, getLogPath } = useLogStore()
    const [logPath, setLogPath] = useState<string>('')
    const [dataExportMessage, setDataExportMessage] = useState('')

    useEffect(() => {
        if (settings.privacyMode !== 'connected' && activeSection === 'account') {
            setActiveSection('privacy')
        }
    }, [activeSection, settings.privacyMode])

    useEffect(() => {
        getLogPath().then(setLogPath)
    }, [getLogPath])

    const exportMigrationData = async () => {
        if (!useChatStore.persist.hasHydrated() || !useSettingsStore.persist.hasHydrated()) {
            setDataExportMessage('Chat or settings are still loading. Try again in a moment.')
            return
        }

        setDataExportMessage('Preparing your export…')
        try {
            const settings = useSettingsStore.getState()
            const result = await buildLegacyDataExport(useChatStore.getState().sessions, {
                theme: settings.theme,
                displayMode: settings.displayMode,
                speechLang: settings.speechLang,
                offlineSpeech: settings.offlineSpeech,
                ttsEnabled: settings.ttsEnabled,
                ttsRate: settings.ttsRate,
                ttsPitch: settings.ttsPitch,
                ttsVoice: settings.ttsVoice,
            })
            const url = URL.createObjectURL(new Blob([result.json], { type: 'application/json' }))
            const link = document.createElement('a')
            link.href = url
            link.download = `ai-worker-export-${new Date().toISOString().slice(0, 10)}.json`
            link.click()
            window.setTimeout(() => URL.revokeObjectURL(url), 0)
            setDataExportMessage(`Exported ${result.sessionCount} chats and ${result.turnCount} turns to a local JSON file.`)
        } catch (error) {
            setDataExportMessage(error instanceof Error ? error.message : 'Could not create the data export.')
        }
    }


    // Synchronize with global background download status
    useEffect(() => {
        const unsubscribe = subscribeToWebLLMStatus((status) => {
            // Update local state if a background download is active
            if (status.backgroundDownload) {
                setDownloadingModelId(status.backgroundDownload.modelId);
                setDownloadProgress(status.backgroundDownload.progress);
                setDownloadingBrowser(true);
            } else if (status.isLoading) {
                // If main engine is loading, it's the preferred browser model
                setDownloadingModelId(settings.browserModel);
                setDownloadProgress(status.loadingProgress);
                setDownloadingBrowser(true);
            } else {
                // No active loading/downloading in global state
                // If our local state says we ARE downloading, check if it's actually finished
                setDownloadingModelId(null);
                setDownloadProgress(0);
                setDownloadingBrowser(false);
            }
        });
        return () => unsubscribe();
    }, [settings.browserModel]);


    const sections: { id: SettingsSection; label: string; icon: React.ReactNode }[] = [
        { id: 'privacy', label: 'Privacy & Mode', icon: <Shield size={20} /> },
        ...(FEATURE_FLAGS.AUTH_ENABLED && settings.privacyMode === 'connected' ? [{ id: 'account' as const, label: 'Account', icon: <User size={20} /> }] : []),
        { id: 'llm', label: 'LLM Provider', icon: <Cpu size={20} /> },
        { id: 'agents', label: 'AI Agents', icon: <Sparkles size={20} /> },
        { id: 'voice', label: 'Speech Recognition', icon: <Mic size={20} /> },
        { id: 'memory', label: 'Memory', icon: <HardDrive size={20} /> },
        { id: 'browser', label: 'Browser Automation', icon: <Globe size={20} /> },
        { id: 'appearance', label: 'Appearance', icon: <Palette size={20} /> },
        { id: 'logs', label: 'Auditing', icon: <FileText size={20} /> },
        ...(isDevelopmentMode() ? [{ id: 'flags' as const, label: 'Feature Flags', icon: <Flag size={20} /> }] : []),
        { id: 'about', label: 'About', icon: <Info size={20} /> },
    ]

    return (
        <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
            {/* Sidebar styling matched exactly to Co-Worker Hub */}
            <aside aria-label="Settings sections" className="hidden min-[760px]:flex w-56 lg:w-64 flex-shrink-0 bg-[var(--color-card-dark)] flex-col min-h-0 border-r border-[var(--color-border)] transition-all duration-300">
                <SidebarHeader />

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4">
                    <h3 className="text-[10px] font-[var(--font-weight-bold)] text-[var(--color-text-dim)] tracking-wider uppercase mb-3">
                        Settings
                    </h3>
                    <nav className="flex flex-col gap-1">
                        {sections.map((section) => (
                            <button
                                key={section.id}
                                onClick={() => setActiveSection(section.id)}
                                aria-current={activeSection === section.id ? 'page' : undefined}
                                className={`w-full flex items-center gap-3 px-2 py-2 -mx-2 rounded-lg text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)] ${activeSection === section.id
                                    ? 'bg-[var(--color-surface)] text-[var(--color-text-primary)]'
                                    : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface)]'
                                    }`}
                            >
                                <span className={activeSection === section.id ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-dim)]'}>
                                    {section.icon}
                                </span>
                                {section.label}
                            </button>
                        ))}
                    </nav>
                </div>

                <div className="px-5 py-4 border-t border-[var(--color-border)]">
                    <button
                        onClick={onClose}
                        title="Chat"
                        className="w-full flex items-center justify-between py-2 px-2 -mx-2 rounded-lg transition-colors group cursor-pointer text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-text-primary)]"
                    >
                        <div className="flex items-center gap-3">
                            <ArrowLeft size={16} className="text-[var(--color-text-dim)] group-hover:text-[var(--color-text-primary)]" />
                            <span className="text-xs font-medium">Back to chat</span>
                        </div>
                    </button>
                </div>
            </aside>

            <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden bg-[var(--color-bg-dark)]">
              <div className="min-[760px]:hidden shrink-0 border-b border-[var(--color-border)] p-3">
                <label htmlFor="settings-section" className="sr-only">Settings section</label>
                <select id="settings-section" value={activeSection} onChange={(event) => setActiveSection(event.target.value as SettingsSection)}
                    className="w-full min-h-10 rounded-lg border border-[var(--color-border)] bg-[var(--color-card-elevated)] px-3 text-sm text-[var(--color-text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]">
                    {sections.map((section) => <option key={section.id} value={section.id}>{section.label}</option>)}
                </select>
              </div>
              <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain p-4 sm:p-6 lg:p-10">
                {activeSection === 'privacy' && (
                    <div className="max-w-3xl">
                        <h3 className="text-xl font-bold mb-2">Privacy & Connectivity</h3>
                        <p className="text-sm text-[var(--color-text-muted)] mb-6">
                            Choose whether AI-Worker may use configured online services.
                        </p>

                        <div role="radiogroup" aria-label="Privacy mode" className="grid sm:grid-cols-2 gap-3 mb-5">
                            {([
                                ['local-only', 'Local-only'],
                                ['connected', 'Connected services'],
                            ] as const).map(([mode, label]) => (
                                <button
                                    key={mode}
                                    type="button"
                                    role="radio"
                                    aria-checked={settings.privacyMode === mode}
                                    onClick={() => { void settings.setPrivacyMode(mode) }}
                                    className={`rounded-xl border p-4 text-left transition-colors ${settings.privacyMode === mode
                                        ? 'border-[var(--color-brand-teal)] bg-[var(--color-brand-teal)]/10'
                                        : 'border-[var(--color-border)] bg-[var(--color-card-elevated)] hover:border-[var(--color-brand-teal)]/50'
                                    }`}
                                >
                                    <span className="block text-sm font-semibold text-[var(--color-text-primary)]">{label}</span>
                                    <span className="block text-xs text-[var(--color-text-muted)] mt-1">
                                        {mode === 'local-only'
                                            ? 'Use on-device WebLLM or Ollama only.'
                                            : 'Allow configured cloud providers and account sync.'}
                                    </span>
                                </button>
                            ))}
                        </div>

                        <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-elevated)] p-5 space-y-3 text-sm text-[var(--color-text-secondary)]">
                            {settings.privacyMode === 'local-only' ? (
                                <>
                                    <p><strong className="text-[var(--color-text-primary)]">Local-only is active.</strong> Chat inference uses only an already-downloaded WebLLM model or an installed Ollama model on this device. It does not fall back to a cloud provider or perform IP-based location lookup.</p>
                                    <p>Chats, memory, and selected workspace data stay in local app storage. Ollama requests are limited to loopback. Switching here from Connected services signs out this device and stops its saved Firebase session; sign in again if you later switch back.</p>
                                    <p><strong className="text-[var(--color-text-primary)]">Network use:</strong> downloading an AI model uses the internet only when you choose Download. Local Vosk voice input is currently unavailable under the secure runtime; the microphone does not download speech models. Connected services remain unavailable until you switch modes and connect them explicitly.</p>
                                </>
                            ) : (
                                <>
                                    <p><strong className="text-[var(--color-text-primary)]">Connected services are enabled.</strong> Configured cloud providers and Firebase account sync may use the network. A saved Firebase session may be restored and synchronized while this mode is active.</p>
                                    <p>Pending Firebase writes stay queued on this device while Local-only is active and may sync if you switch back to Connected services. Firebase App Check/reCAPTCHA is unavailable in this secure desktop build, so projects that require App Check cannot use account sync.</p>
                                    <p>MCP servers, browser automation, and WhatsApp still require an explicit connection. Each service can access its configured data or pages you choose to visit.</p>
                                    <p>AI model downloads also use the internet when you choose Download. Local Vosk voice input is currently unavailable under the secure runtime.</p>
                                </>
                            )}
                        </div>
                    </div>
                )}

                {/* Account Section */}
                {activeSection === 'account' && FEATURE_FLAGS.AUTH_ENABLED && settings.privacyMode === 'connected' && (
                    <AccountSettings />
                )}

                {/* Memory Section */}
                {activeSection === 'memory' && (
                    <ErrorBoundary>
                        <MemoryPreferencesPanel />
                    </ErrorBoundary>
                )}

                {/* LLM Provider Section */}
                {activeSection === 'llm' && (
                    <ErrorBoundary>
                        <LLMProviderSettings />
                    </ErrorBoundary>
                )}

                {activeSection === 'agents' && (
                    <ErrorBoundary>
                        <AgentConnectionsSettings />
                    </ErrorBoundary>
                )}

                {/* Voice Section */}
                {
                    activeSection === 'voice' && (
                        <div>
                            <h3 className="text-xl font-bold mb-6">Speech Recognition</h3>

                            {/* Speech Recognition Settings */}
                            <div className="bg-[var(--color-card-elevated)] border border-[var(--color-border)] rounded-xl p-4">
                                <div className="flex items-center justify-between mb-4">
                                    <div>
                                        <p className="font-medium text-[var(--color-text-primary)]">Speech Recognition Engine</p>
                                        <p className="text-xs text-[var(--color-text-muted)]">
                                            Local Vosk is currently unavailable under the secure runtime.
                                        </p>
                                    </div>
                                    <div className="px-3 py-1 rounded-full text-xs font-medium bg-[var(--color-success)]/20 text-[var(--color-success)] border border-[var(--color-success)]/30">
                                        Voice Unavailable
                                    </div>
                                </div>

                                <div className="mb-4">
                                    <label className="block text-sm text-[var(--color-text-secondary)] mb-2">Language Model</label>
                                    <select
                                        disabled
                                        value={settings.voskModel}
                                        onChange={(e) => settings.setVoskModel(e.target.value)}
                                        className="w-full bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text-primary)] focus:border-[var(--color-primary)] focus:outline-none appearance-none"
                                    >
                                        <option value="auto">Auto-Detect (System Default)</option>
                                        <option disabled>──────────</option>
                                        {VOICE_CONFIG.VOSK_MODELS.map((model) => (
                                            <option key={model.id} value={model.id}>
                                                {model.name}
                                            </option>
                                        ))}
                                    </select>
                                    <p className="text-xs text-[var(--color-text-dim)] mt-2">
                                        Selected: {settings.voskModel === 'auto' ? 'Auto (based on system locale)' : VOICE_CONFIG.VOSK_MODELS.find(m => m.id === settings.voskModel)?.name || settings.voskModel}
                                    </p>
                                </div>

                                <p className="text-xs text-[var(--color-text-dim)]">
                                    Vosk currently requires dynamic code that this secure runtime blocks. Voice input and speech model downloads are disabled. Existing downloaded models are preserved.
                                </p>
                            </div>
                        </div>
                    )
                }

                {/* Browser Automation Section */}
                {
                    activeSection === 'browser' && (
                        <div>
                            <h3 className="text-xl font-bold mb-6 text-[var(--color-text-primary)]">Browser Automation</h3>
                            <p className="text-[var(--color-text-secondary)] text-sm mb-6">
                                Configure the browser used by the AI agent for web automation tasks.
                            </p>

                            {/* Browser Selection */}
                            <div className="bg-[var(--color-card-elevated)] border border-[var(--color-border)] rounded-xl p-4 mb-4">
                                <label className="block text-sm text-[var(--color-text-secondary)] mb-3">Browser Engine</label>
                                <select
                                    value={settings.playwrightBrowser || 'auto'}
                                    onChange={(e) => settings.setPlaywrightBrowser(e.target.value as any)}
                                    className="w-full bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg px-4 py-2 text-[var(--color-text-primary)] focus:outline-none focus:border-[var(--color-brand-teal)]"
                                >
                                    <option value="auto">Auto (OS Default)</option>
                                    <option value="chrome">Google Chrome</option>
                                    <option value="msedge">Microsoft Edge</option>
                                    <option value="firefox">Mozilla Firefox</option>
                                    <option value="webkit">Safari (WebKit)</option>
                                    <option value="chromium">Chromium (Bundled)</option>
                                </select>
                                <p className="text-xs text-[var(--color-text-dim)] mt-2">
                                    Auto selects the best browser for your OS: Windows uses Edge, macOS/Linux use Chrome.
                                </p>
                            </div>

                            {/* Headless Mode */}
                            <div className="bg-[var(--color-card-elevated)] border border-[var(--color-border)] rounded-xl p-4 mb-4">
                                <div className="flex items-center justify-between">
                                    <div>
                                        <label className="block text-sm text-[var(--color-text-primary)] mb-1">Show Browser Window</label>
                                        <p className="text-xs text-[var(--color-text-muted)]">
                                            When enabled, you can see what the AI is doing in the browser.
                                        </p>
                                    </div>
                                    <input
                                        type="checkbox"
                                        className="toggle toggle-success"
                                        checked={!settings.playwrightHeadless}
                                        onChange={() => settings.setPlaywrightHeadless(!settings.playwrightHeadless)}
                                    />
                                </div>
                            </div>

                            <div className="bg-[var(--color-card-elevated)] border border-[var(--color-border)] rounded-xl p-4 mb-4">
                                <p className="text-sm text-[var(--color-text-primary)] mb-1">File review required</p>
                                <p className="text-xs text-[var(--color-text-muted)]">
                                    File edits wait for your approval. Internal task records are saved automatically.
                                </p>
                            </div>

                            {/* Info Box */}
                            <div className="bg-[var(--color-brand-teal)]/10 border border-[var(--color-brand-teal)]/30 rounded-xl p-4">
                                <div className="flex items-start gap-3">
                                    <Info size={20} className="text-[var(--color-brand-teal)] flex-shrink-0 mt-0.5" />
                                    <div className="text-sm text-[var(--color-text-secondary)]">
                                        <p className="font-medium text-[var(--color-text-primary)] mb-1">Session Persistence</p>
                                        <p>
                                            The browser maintains a dedicated profile for the AI agent.
                                            Login sessions and cookies are preserved between automation runs.
                                        </p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )
                }

                {/* Appearance Section */}
                {
                    activeSection === 'appearance' && (
                        <div>
                            <h3 className="text-xl font-bold mb-6 text-[var(--color-text-primary)]">Appearance</h3>

                            <div className="bg-[var(--color-card-elevated)] border border-[var(--color-border)] rounded-xl p-4">
                                <label className="block text-sm text-[var(--color-text-secondary)] mb-3">Theme</label>
                                <div className="flex gap-2">
                                    {(['dark', 'light', 'system'] as Theme[]).map((theme) => (
                                        <button
                                            key={theme}
                                            onClick={() => settings.setTheme(theme)}
                                            className={`flex-1 py-2 px-4 rounded-lg text-sm capitalize transition-colors ${settings.theme === theme
                                                ? 'bg-[var(--color-brand-teal)] text-[var(--color-text-inverse)]'
                                                : 'bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-border)]'
                                                }`}
                                        >
                                            {theme}
                                        </button>
                                    ))}
                                </div>
                                <p className="text-xs text-[var(--color-text-muted)] mt-2">
                                    Choose your preferred color scheme. System follows your OS preference.
                                </p>
                            </div>
                        </div>
                    )
                }

                {/* Audit Logs Section */}
                {
                    activeSection === 'logs' && (
                        <div>
                            <h3 className="text-xl font-bold mb-6 text-[var(--color-text-primary)]">Audit Logs</h3>
                            <div className="bg-[var(--color-card-elevated)] border border-[var(--color-border)] rounded-xl p-6">
                                <div className="flex items-start gap-4 mb-6">
                                    <div className="p-3 bg-blue-500/10 rounded-lg">
                                        <FileText className="text-blue-400" size={24} />
                                    </div>
                                    <div>
                                        <h4 className="font-medium mb-1 text-[var(--color-text-primary)]">Corporate Logging Enabled</h4>
                                        <p className="text-sm text-[var(--color-text-secondary)]">
                                            All chat sessions, prompts, and tool executions are logged to the local file system for auditing purposes.
                                            Logs are strictly append-only.
                                        </p>
                                    </div>
                                </div>

                                <div className="bg-[var(--color-surface)] rounded-lg p-4 mb-4">
                                    <label className="text-[10px] uppercase font-bold text-[var(--color-text-dim)] mb-2 block">Local Log Path</label>
                                    <code className="text-xs text-[var(--color-text-primary)] font-mono break-all block select-all">
                                        {logPath || 'Loading...'}
                                    </code>
                                </div>

                                <button
                                    onClick={() => openLogFolder()}
                                    className="flex items-center gap-2 px-4 py-2 bg-[var(--color-surface)] hover:bg-[var(--color-border)] text-[var(--color-text-primary)] rounded-lg transition-colors text-sm"
                                >
                                    <FolderOpen size={16} />
                                    Reveal in File Explorer
                                </button>
                            </div>
                        </div>
                    )
                }

                {/* Feature Flags Section */}
                {
                    activeSection === 'flags' && isDevelopmentMode() && (
                        <EnhancedFeatureFlagsPanel isDevMode={true} />
                    )
                }

                {/* About Section */}
                {
                    activeSection === 'about' && (
                        <div className="space-y-6">
                            <h3 className="text-[var(--text-xl)] font-[var(--font-weight-bold)] text-[var(--color-text-primary)]">About</h3>

                            <Card variant="glass" padding="lg" className="text-center">
                                <div className="w-20 h-20 bg-[var(--color-primary)] rounded-[var(--radius-xl)] flex items-center justify-center mx-auto mb-[var(--space-4)] shadow-lg">
                                    <Sparkles className="w-10 h-10 text-[var(--color-text-inverse)]" />
                                </div>
                                <h4 className="text-[var(--text-2xl)] font-[var(--font-weight-bold)] text-[var(--color-text-primary)]">{APP_INFO.NAME}</h4>
                                <p className="text-[var(--text-sm)] text-[var(--color-text-muted)] mt-[var(--space-1)]">Version {APP_INFO.VERSION}</p>
                                <p className="text-[var(--text-sm)] text-[var(--color-text-secondary)] mt-[var(--space-4)] max-w-sm mx-auto">
                                    Desktop AI workspace with MCP integration. Built for AI-assisted productivity.
                                </p>
                                <div className="mt-[var(--space-6)] pt-[var(--space-4)] border-t border-[var(--color-border)]">
                                    <p className="text-[var(--text-xs)] text-[var(--color-text-dim)]">
                                        Built with Tauri, Rust, React, and TypeScript
                                    </p>
                                </div>
                            </Card>

                            <div className="grid grid-cols-2 gap-[var(--space-3)]">
                                <Card variant="default" padding="md" className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-[var(--radius-md)] bg-[var(--color-success)]/15 flex items-center justify-center">
                                        <Activity className="w-5 h-5 text-[var(--color-success)]" />
                                    </div>
                                    <div>
                                        <p className="text-[var(--text-xs)] text-[var(--color-text-dim)]">Status</p>
                                        <StatusBadge variant="success" label="Active" animated />
                                    </div>
                                </Card>
                                <Card variant="default" padding="md" className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-[var(--radius-md)] bg-[var(--color-primary)]/15 flex items-center justify-center">
                                        <Zap className="w-5 h-5 text-[var(--color-primary)]" />
                                    </div>
                                    <div>
                                        <p className="text-[var(--text-xs)] text-[var(--color-text-dim)]">Platform</p>
                                        <p className="text-[var(--text-sm)] font-[var(--font-weight-medium)] text-[var(--color-text-primary)]">Tauri</p>
                                    </div>
                                </Card>
                                <Card variant="default" padding="md" className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-[var(--radius-md)] bg-[var(--color-accent)]/15 flex items-center justify-center">
                                        <Clock className="w-5 h-5 text-[var(--color-accent)]" />
                                    </div>
                                    <div>
                                        <p className="text-[var(--text-xs)] text-[var(--color-text-dim)]">Launch</p>
                                        <p className="text-[var(--text-sm)] font-[var(--font-weight-medium)] text-[var(--color-text-primary)]">Ready</p>
                                    </div>
                                </Card>
                                <Card variant="default" padding="md" className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-[var(--radius-md)] bg-[var(--color-brand-teal)]/15 flex items-center justify-center">
                                        <Cpu className="w-5 h-5 text-[var(--color-brand-teal)]" />
                                    </div>
                                    <div>
                                        <p className="text-[var(--text-xs)] text-[var(--color-text-dim)]">Engine</p>
                                        <p className="text-[var(--text-sm)] font-[var(--font-weight-medium)] text-[var(--color-text-primary)]">React</p>
                                    </div>
                                </Card>
                            </div>

                            <Card variant="default" padding="md">
                                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                    <div>
                                        <h5 className="text-sm font-semibold text-[var(--color-text-primary)]">Export chat data</h5>
                                        <p className="mt-1 max-w-2xl text-xs text-[var(--color-text-secondary)]">
                                            Create a local file that is not uploaded. It includes up to 50 chats and 512 turns plus safe display/speech preferences; it excludes credentials, workspace paths, approvals, tool records, attachments, memory, MCP configuration, and connected-account data. Keep the file private. Tauri import is not available yet.
                                        </p>
                                        <p role="status" aria-live="polite" className="mt-2 text-xs text-[var(--color-text-muted)]">{dataExportMessage}</p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => void exportMigrationData()}
                                        className="flex shrink-0 items-center justify-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-text-primary)] transition-colors hover:bg-[var(--color-border)]"
                                    >
                                        <Download size={16} />
                                        Export data
                                    </button>
                                </div>
                            </Card>

                            <SystemDependenciesSettings />
                        </div>
                    )
                }
              </div>
            </div>
        </div>
    )
}
