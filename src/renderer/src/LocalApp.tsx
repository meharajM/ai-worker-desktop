import { useCallback, useEffect, useRef, useState } from 'react'
import { Bot, Cpu, MessageSquareText, PlugZap, Settings, UserRound } from 'lucide-react'
import { Button } from './components/primitives/Button'
import { TextArea } from './components/input/TextArea'
import { LegacyDataImportPanel } from './components/LegacyDataImportPanel'
import { MemoryArchiveImportPanel } from './components/MemoryArchiveImportPanel'
import { AgentConnectionsSettings } from './components/settings/AgentConnectionsSettings'
import { useTauriTheme } from './hooks/useTauriTheme'
import { DesktopBridgeError, desktopBridge, type DesktopPreferences, type ModelCatalog, type ModelImportProgress } from './desktop-bridge'
import { HistoryError, openChatHistory, type ChatSession, type TerminalTurn } from './lib/chat-history'
import { buildLocalChatPrompt, MAX_LOCAL_CHAT_PROMPT_LENGTH } from './lib/local-chat-context'

type View = 'chat' | 'agents' | 'settings'
type PreferencePreset = DesktopPreferences['resourcePreset']
type ThemePreference = DesktopPreferences['theme']
type PreferenceLoadState = 'idle' | 'loading' | 'ready' | 'error' | 'unavailable'
type LocalChatMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  provider?: 'Ollama (local)' | 'llama.cpp'
  model?: string
  status?: TerminalTurn['status']
}

const LOCAL_CHAT_STORAGE_KEY = 'ai-worker.local-chat.v1'
const ACTIVE_CHAT_SESSION_KEY = 'ai-worker.local-chat.active-session.v1'
const MAX_LOCAL_CHAT_MESSAGES = 100
const HISTORY_PAGE_SIZE = 50
const LEGACY_SESSION_ID = 'tauri-legacy-v1'
const CRITICAL_AVAILABLE_MEMORY_BYTES = 512 * 1024 ** 2

function isLocalChatMessage(message: unknown): message is LocalChatMessage {
  return message !== null && typeof message === 'object' && !Array.isArray(message) &&
    'id' in message && typeof message.id === 'string' && message.id.length <= 96 &&
    'role' in message && (message.role === 'user' || message.role === 'assistant') &&
    'content' in message && typeof message.content === 'string' && message.content.length <= 64 * 1024 &&
    (message.role === 'user' || ('provider' in message && (message.provider === 'Ollama (local)' || message.provider === 'llama.cpp'))) &&
    (message.role === 'user' || ('model' in message && typeof message.model === 'string' && message.model.length <= 128))
}

function readLocalChat(): LocalChatMessage[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LOCAL_CHAT_STORAGE_KEY) ?? 'null')
    if (!value || typeof value !== 'object' || Array.isArray(value) || !('version' in value) || value.version !== 1 ||
      !('messages' in value) || !Array.isArray(value.messages) || value.messages.length > MAX_LOCAL_CHAT_MESSAGES ||
      !value.messages.every(isLocalChatMessage)) return []
    return value.messages
  } catch {
    return []
  }
}

function localChatDataIsUnsupported(): boolean {
  const stored = localStorage.getItem(LOCAL_CHAT_STORAGE_KEY)
  if (stored === null) return false
  try {
    const value: unknown = JSON.parse(stored)
    return !value || typeof value !== 'object' || Array.isArray(value) || !('version' in value) || value.version !== 1 ||
      !('messages' in value) || !Array.isArray(value.messages) || value.messages.length > MAX_LOCAL_CHAT_MESSAGES ||
      !value.messages.every(isLocalChatMessage)
  } catch {
    return true
  }
}

function legacyTimestamp(message: LocalChatMessage): string {
  const timestamp = Number(message.id.split('-', 1)[0])
  return Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp <= 8.64e15
    ? new Date(timestamp).toISOString()
    : new Date(0).toISOString()
}

function legacyTurns(messages: LocalChatMessage[]): TerminalTurn[] {
  const turns: TerminalTurn[] = []
  let pendingUser: LocalChatMessage | null = null
  const addTurn = (user: LocalChatMessage | null, assistant: LocalChatMessage | null) => {
    const endedAt = legacyTimestamp(assistant ?? user!)
    turns.push({
      turnId: `legacy-${turns.length}`,
      sessionId: LEGACY_SESSION_ID,
      userText: user?.content ?? '',
      assistantText: assistant?.content ?? '',
      status: user && assistant ? 'completed' : user ? 'failed' : 'completed',
      endedAt,
    })
  }

  for (const message of messages) {
    if (message.role === 'user') {
      if (pendingUser) addTurn(pendingUser, null)
      pendingUser = message
    } else if (pendingUser) {
      addTurn(pendingUser, message)
      pendingUser = null
    } else {
      addTurn(null, message)
    }
  }
  if (pendingUser) addTurn(pendingUser, null)
  return turns
}

function messagesFromTurns(turns: TerminalTurn[]): LocalChatMessage[] {
  return turns.flatMap((turn) => [
    ...(turn.userText ? [{ id: `${turn.turnId}-user`, role: 'user' as const, content: turn.userText }] : []),
    ...(turn.assistantText || turn.status !== 'completed' ? [{ id: `${turn.turnId}-assistant`, role: 'assistant' as const, content: turn.assistantText, status: turn.status }] : []),
  ]).slice(-MAX_LOCAL_CHAT_MESSAGES)
}

async function listAllTurns(history: Awaited<ReturnType<typeof openChatHistory>>, sessionId: string): Promise<TerminalTurn[]> {
  const turns: TerminalTurn[] = []
  let cursor: { endedAt: string; turnId: string } | undefined
  do {
    const page = await history.listTurns(sessionId, { limit: HISTORY_PAGE_SIZE, cursor })
    turns.push(...page.rows)
    if (turns.length > HISTORY_PAGE_SIZE) turns.splice(0, turns.length - HISTORY_PAGE_SIZE)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return turns
}

async function restoreLegacyChat(history: Awaited<ReturnType<typeof openChatHistory>>): Promise<void> {
  const messages = readLocalChat()
  if (!messages.length) return

  const turns = legacyTurns(messages)
  const encoder = new TextEncoder()
  if (turns.some((turn) => turn.userText.length + turn.assistantText.length > 32 * 1024 ||
      encoder.encode(turn.userText).byteLength + encoder.encode(turn.assistantText).byteLength > 32 * 1024)) {
    throw new HistoryError('invalid_schema')
  }
  const createdAt = legacyTimestamp(messages[0])
  const updatedAt = legacyTimestamp(messages[messages.length - 1])
  const firstUserText = messages.find((message) => message.role === 'user')?.content
  await history.ensureSession({
    id: LEGACY_SESSION_ID,
    title: firstUserText?.slice(0, 64) || 'Earlier local chat',
    createdAt,
    updatedAt: updatedAt < createdAt ? createdAt : updatedAt,
  })
  for (const turn of turns) await history.commitTerminalTurn(turn)
}

function preferencesFor(resourcePreset: PreferencePreset, allowOnlineResearch: boolean, theme: ThemePreference, ollamaModel: string | null): DesktopPreferences {
  return {
    schemaVersion: 1,
    selectedProfileId: null,
    resourcePreset,
    idlePolicy: resourcePreset === 'balanced' ? 'shortIdle' : 'taskEnd',
    ollamaModel,
    allowOnlineResearch,
    theme,
  }
}

function safeError(error: unknown) {
  return error instanceof DesktopBridgeError ? error.message : 'Native app request failed.'
}

function historyErrorMessage(error: unknown) {
  if (!(error instanceof HistoryError)) return 'Local chat history could not be saved. Existing chat data remains on this device.'
  switch (error.code) {
    case 'history_full': return 'Local chat history reached its storage limit. Existing chats remain available.'
    case 'storage_full': return 'This device is low on storage. Existing chat data remains available.'
    case 'unsupported_version': return 'Local chat history uses a newer format. The saved data was left untouched.'
    case 'conflict': return 'Local chat history changed during restore. The original local chat was left untouched.'
    default: return 'Local chat history could not be opened. Existing chat data remains on this device.'
  }
}

function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  return `${Math.round(bytes / 1024 ** 2)} MB`
}

function ChatMessageArticle({ message }: { message: LocalChatMessage }) {
  return (
    <article className="flex min-w-0 gap-3 text-sm">
      <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg ${message.role === 'user' ? 'bg-[var(--color-surface)] text-[var(--color-text-secondary)]' : 'bg-[var(--color-primary-bg)] text-[var(--color-primary)]'}`}>
        {message.role === 'user' ? <UserRound size={15} aria-hidden="true" /> : <Bot size={15} aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="mb-1 text-xs font-semibold text-[var(--color-text-secondary)]">{message.role === 'user' ? 'You' : `AI-Worker · ${message.provider ?? 'local'}`}</p>
        <p className="whitespace-pre-wrap break-words leading-6">{message.content}</p>
        {message.status === 'canceled' && <p className="text-xs text-[var(--color-text-muted)]">Reply stopped.</p>}
        {message.status === 'failed' && <p className="text-xs text-[var(--color-text-muted)]">Reply interrupted.</p>}
        {message.role === 'assistant' && message.model && <p className="mt-2 text-[11px] text-[var(--color-text-muted)]">Model · {message.model}</p>}
      </div>
    </article>
  )
}

export function LocalApp() {
  const [view, setView] = useState<View>('chat')
  const [status, setStatus] = useState('Checking native bridge…')
  const [text, setText] = useState('')
  const [messages, setMessages] = useState<LocalChatMessage[]>([])
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [historyReady, setHistoryReady] = useState(false)
  const [chatBusy, setChatBusy] = useState(false)
  const [partialReply, setPartialReply] = useState('')
  const [stopState, setStopState] = useState<'waiting' | 'ready' | 'stopping'>('waiting')
  const chatRequest = useRef<string | null>(null)
  const [chatError, setChatError] = useState('')
  const [chatStorageWarning, setChatStorageWarning] = useState('')
  const [preferenceLoadState, setPreferenceLoadState] = useState<PreferenceLoadState>('idle')
  const [preferences, setPreferences] = useState<DesktopPreferences>()
  const [selectedPreset, setSelectedPreset] = useState<PreferencePreset | ''>('')
  const [selectedAllowOnlineResearch, setSelectedAllowOnlineResearch] = useState(false)
  const [selectedTheme, setSelectedTheme] = useState<ThemePreference>()
  const [preferenceError, setPreferenceError] = useState('')
  const [saveNotice, setSaveNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [modelCatalog, setModelCatalog] = useState<ModelCatalog>()
  const [modelSetupState, setModelSetupState] = useState<'idle' | 'loading' | 'picking' | 'importing' | 'installing' | 'completed' | 'cancelled' | 'failed'>('idle')
  const [modelProgress, setModelProgress] = useState<ModelImportProgress>()
  const [modelRequestId, setModelRequestId] = useState<string>()
  const [modelOperation, setModelOperation] = useState<'import' | 'install' | null>(null)
  const [modelError, setModelError] = useState('')
  const saveBusy = useRef(false)
  const preferencesGeneration = useRef(0)
  const checkGeneration = useRef(0)
  const mounted = useRef(false)
  const modelRequestIdRef = useRef<string>()
  const modelOperationRef = useRef<'import' | 'install' | null>(null)
  const historyRef = useRef<Awaited<ReturnType<typeof openChatHistory>> | null>(null)
  const historyGeneration = useRef(0)
  const chatBusyRef = useRef(false)

  useTauriTheme(selectedTheme)

  const checkStatus = useCallback(async () => {
    const generation = ++checkGeneration.current
    if (!desktopBridge.isAvailable()) {
      setStatus('Native bridge unavailable in browser preview')
      return
    }

    setStatus('Checking native bridge…')
    try {
      const result = await desktopBridge.getStatus()
      if (!mounted.current || generation !== checkGeneration.current) return
      setStatus(result.available ? `Native bridge ready · v${result.appVersion}` : 'Native bridge unavailable')
    } catch (error) {
      if (!mounted.current || generation !== checkGeneration.current) return
      const message = error instanceof DesktopBridgeError ? error.message : 'Native bridge request failed.'
      setStatus(message)
    }
  }, [])

  const loadPreferences = useCallback(async () => {
    const generation = ++preferencesGeneration.current
    setPreferenceError('')
    setSaveNotice('')
    setPreferences(undefined)
    setSelectedPreset('')
    setSelectedAllowOnlineResearch(false)
    if (!desktopBridge.isAvailable()) {
      setPreferenceLoadState('unavailable')
      return
    }
    setPreferenceLoadState('loading')
    try {
      const result = await desktopBridge.getPreferences()
      if (!mounted.current || generation !== preferencesGeneration.current) return
      setPreferences(result.preferences)
      setSelectedPreset(result.preferences.resourcePreset)
      setSelectedAllowOnlineResearch(result.preferences.allowOnlineResearch)
      setSelectedTheme(result.preferences.theme)
      setPreferenceLoadState('ready')
    } catch (error) {
      if (!mounted.current || generation !== preferencesGeneration.current) return
      setPreferenceError(safeError(error))
      setPreferenceLoadState('error')
    }
  }, [])

  const savePreferences = useCallback(async () => {
    if (saveBusy.current || preferenceLoadState !== 'ready' || !selectedPreset || !preferences) return
    saveBusy.current = true
    const generation = ++preferencesGeneration.current
    setSaving(true)
    setPreferenceError('')
    setSaveNotice('')
    try {
      const result = await desktopBridge.updatePreferences(preferencesFor(selectedPreset, selectedAllowOnlineResearch, selectedTheme ?? preferences.theme, preferences.ollamaModel))
      if (!mounted.current || generation !== preferencesGeneration.current) return
      setPreferences(result.preferences)
      setSelectedPreset(result.preferences.resourcePreset)
      setSelectedAllowOnlineResearch(result.preferences.allowOnlineResearch)
      setSelectedTheme(result.preferences.theme)
      setSaveNotice('Preferences saved.')
    } catch (error) {
      if (!mounted.current || generation !== preferencesGeneration.current) return
      setPreferenceError(safeError(error))
    } finally {
      saveBusy.current = false
      if (mounted.current) setSaving(false)
    }
  }, [preferenceLoadState, preferences, selectedAllowOnlineResearch, selectedPreset, selectedTheme])

  const selectLocalModel = useCallback(async (model: string) => {
    if (!preferences || !modelCatalog?.installedModels.includes(model) || saving) return
    setModelError('')
    setSaving(true)
    try {
      const result = await desktopBridge.updatePreferences({ ...preferences, ollamaModel: model })
      if (!mounted.current) return
      setPreferences(result.preferences)
      setModelCatalog((current) => current ? { ...current, configuredModel: model, selectedModel: model } : current)
      setSaveNotice('Local model selected.')
    } catch (error) {
      if (mounted.current) setModelError(safeError(error))
    } finally {
      if (mounted.current) setSaving(false)
    }
  }, [modelCatalog?.installedModels, preferences, saving])

  const loadModelCatalog = useCallback(async () => {
    if (!desktopBridge.isAvailable()) return
    setModelSetupState((current) => current === 'idle' ? 'loading' : current)
    try {
      const result = await desktopBridge.getModelCatalog()
      if (!mounted.current) return
      setModelCatalog(result)
      setModelSetupState((current) => current === 'loading' ? 'idle' : current)
    } catch (error) {
      if (!mounted.current) return
      setModelError(safeError(error))
      setModelSetupState('failed')
    }
  }, [])

  const onModelProgress = useCallback((progress: ModelImportProgress) => {
    if (modelRequestIdRef.current && progress.requestId !== modelRequestIdRef.current) return
    modelRequestIdRef.current = progress.requestId
    setModelRequestId(progress.requestId)
    setModelProgress(progress)
    if (progress.state === 'progress') {
      setModelSetupState(progress.message?.startsWith('Choose') ? 'picking' : modelOperationRef.current === 'install' ? 'installing' : 'importing')
    } else if (progress.state === 'completed') {
      setModelSetupState('completed')
      modelOperationRef.current = null
      setModelOperation(null)
      setModelError('')
      void loadModelCatalog()
    } else if (progress.state === 'cancelled') {
      setModelSetupState('cancelled')
      modelOperationRef.current = null
      setModelOperation(null)
      setModelError(progress.message ?? 'Import canceled.')
    } else if (progress.state === 'failed') {
      setModelSetupState('failed')
      modelOperationRef.current = null
      setModelOperation(null)
      setModelError(progress.message ?? 'Model import failed.')
    }
  }, [loadModelCatalog])

  const startModelInstall = useCallback(async (modelId: string) => {
    if (modelOperationRef.current) return
    modelOperationRef.current = 'install'
    setModelOperation('install')
    modelRequestIdRef.current = undefined
    setModelRequestId(undefined)
    setModelProgress(undefined)
    setModelError('')
    setModelSetupState('installing')
    try {
      const result = await desktopBridge.installModel(modelId, onModelProgress)
      if (!result.started) {
        modelOperationRef.current = null
        setModelOperation(null)
        setModelSetupState('idle')
        return
      }
      modelRequestIdRef.current = result.requestId
      setModelRequestId(result.requestId)
      setModelSetupState((current) => ['completed', 'cancelled', 'failed'].includes(current) ? current : 'installing')
    } catch (error) {
      modelOperationRef.current = null
      setModelOperation(null)
      setModelError(safeError(error))
      setModelSetupState('failed')
    }
  }, [onModelProgress])

  const importModel = useCallback(async () => {
    if (modelOperationRef.current) return
    modelOperationRef.current = 'import'
    setModelOperation('import')
    setModelError('')
    setModelProgress(undefined)
    modelRequestIdRef.current = undefined
    setModelRequestId(undefined)
    setModelSetupState('picking')
    try {
      const result = await desktopBridge.importModel(onModelProgress)
      if (!result.started) {
        modelOperationRef.current = null
        setModelOperation(null)
        setModelSetupState('idle')
        return
      }
      modelRequestIdRef.current = result.requestId
      setModelRequestId(result.requestId)
      setModelSetupState((current) => ['completed', 'cancelled', 'failed', 'picking'].includes(current) ? current : 'importing')
    } catch (error) {
      modelOperationRef.current = null
      setModelOperation(null)
      setModelError(safeError(error))
      setModelSetupState('failed')
    }
  }, [onModelProgress])

  const cancelModelOperation = useCallback(async () => {
    if (!modelRequestId) return
    try {
      if (modelOperationRef.current === 'install') await desktopBridge.cancelModelInstall(modelRequestId)
      else await desktopBridge.cancelModelImport(modelRequestId)
    } catch (error) {
      setModelError(safeError(error))
    }
  }, [modelRequestId])

  const refreshSessions = useCallback(async () => {
    const history = historyRef.current
    if (!history) throw new HistoryError('closed')
    const rows = await history.listSessions()
    setSessions(rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
  }, [])

  const selectSession = useCallback(async (sessionId: string | null) => {
    const generation = ++historyGeneration.current
    setChatStorageWarning('')
    if (!sessionId) {
      setActiveSessionId(null)
      setMessages([])
      try { localStorage.removeItem(ACTIVE_CHAT_SESSION_KEY) } catch { /* selection can remain in memory */ }
      return
    }
    try {
      const history = historyRef.current
      if (!history) throw new HistoryError('closed')
      const turns = await listAllTurns(history, sessionId)
      if (!mounted.current || generation !== historyGeneration.current) return
      setActiveSessionId(sessionId)
      setMessages(messagesFromTurns(turns))
      localStorage.setItem(ACTIVE_CHAT_SESSION_KEY, sessionId)
    } catch (error) {
      if (!mounted.current || generation !== historyGeneration.current) return
      setChatStorageWarning(historyErrorMessage(error))
    }
  }, [])

  const handleLegacyImported = useCallback(async (sessionIds: string[]) => {
    await refreshSessions()
    if (sessionIds.length) await selectSession(sessionIds[0])
  }, [refreshSessions, selectSession])

  const handleLegacyRolledBack = useCallback(async (sessionIds: string[]) => {
    await refreshSessions()
    if (!activeSessionId || !sessionIds.includes(activeSessionId)) return
    const remaining = await historyRef.current?.listSessions()
    await selectSession(remaining?.[0]?.id ?? null)
  }, [activeSessionId, refreshSessions, selectSession])

  const startNewChat = useCallback(() => {
    if (chatBusy) return
    void selectSession(null)
  }, [chatBusy, selectSession])

  const stopChat = async () => {
    const requestId = chatRequest.current
    if (!requestId || stopState !== 'ready') return
    setStopState('stopping')
    try {
      await desktopBridge.cancelLocalChat(requestId)
    } catch (error) {
      if (chatRequest.current !== requestId) return
      setStopState('ready')
      setChatError(safeError(error))
    }
  }

  const sendChat = useCallback(async () => {
    const prompt = text.trim()
    if (!prompt || chatBusyRef.current || !historyReady) return
    if (prompt.length > MAX_LOCAL_CHAT_PROMPT_LENGTH) {
      setChatError('Local prompts are limited to 8,000 characters. Shorten this message and retry.')
      return
    }
    chatBusyRef.current = true
    setChatBusy(true)
    setStopState('waiting')
    const userMessage: LocalChatMessage = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      role: 'user',
      content: prompt,
    }
    try {
      const history = historyRef.current
      if (!history) throw new HistoryError('closed')
      let sessionId = activeSessionId
      if (!sessionId) {
        const session = await history.createSession(prompt.slice(0, 64) || 'Local chat')
        sessionId = session.id
        setActiveSessionId(sessionId)
        setSessions((current) => [session, ...current].slice(0, 50))
        localStorage.setItem(ACTIVE_CHAT_SESSION_KEY, sessionId)
      }
      setMessages((current) => [...current, userMessage].slice(-MAX_LOCAL_CHAT_MESSAGES))
      setText('')
      setChatError('')
      const turnId = crypto.randomUUID()
      let partial = ''
      let assistantMessage: LocalChatMessage = { id: `${turnId}-assistant`, role: 'assistant', content: '' }
      let turnStatus: TerminalTurn['status'] = 'completed'
      chatRequest.current = turnId
      try {
        const reply = await desktopBridge.sendLocalChatStream(buildLocalChatPrompt(messages, prompt), turnId, (event) => {
          if (chatRequest.current !== turnId) return
          if (event.type === 'ready') {
            if (mounted.current) setStopState('ready')
            else void desktopBridge.cancelLocalChat(turnId).catch(() => {})
          } else {
            partial += event.content
            setPartialReply(partial)
          }
        })
        assistantMessage = { ...assistantMessage, content: reply.content, provider: reply.provider, model: reply.model }
      } catch (error) {
        turnStatus = error instanceof DesktopBridgeError && error.code === 'chat_cancelled' ? 'canceled' : 'failed'
        assistantMessage = { ...assistantMessage, content: partial, status: turnStatus }
        if (turnStatus === 'failed') {
          setChatError(error instanceof DesktopBridgeError && error.code === 'transport_error'
            ? 'The local model is unavailable or still loading. Check On-device model setup in Settings and retry.'
            : safeError(error))
        }
      } finally {
        chatRequest.current = null
        setStopState('waiting')
        setPartialReply('')
      }
      if (assistantMessage.content || turnStatus !== 'completed') {
        setMessages((current) => [...current, assistantMessage].slice(-MAX_LOCAL_CHAT_MESSAGES))
      }

      try {
        await history.commitTerminalTurn({
          turnId,
          sessionId,
          userText: prompt,
          assistantText: assistantMessage.content,
          status: turnStatus,
          endedAt: new Date().toISOString(),
        })
        await refreshSessions()
        setChatStorageWarning('')
      } catch (error) {
        setChatStorageWarning(historyErrorMessage(error))
      }
    } catch (error) {
      setChatStorageWarning(historyErrorMessage(error))
    } finally {
      chatBusyRef.current = false
      setChatBusy(false)
    }
  }, [activeSessionId, historyReady, messages, refreshSessions, text])

  useEffect(() => {
    let current = true
    mounted.current = true
    void checkStatus()
    void loadModelCatalog()
    void (async () => {
      try {
        const history = await openChatHistory()
        if (!current) {
          history.close()
          return
        }
        historyRef.current = history
        const oldChatUnsupported = localChatDataIsUnsupported()
        let restoreError: unknown = null
        try {
          await restoreLegacyChat(history)
        } catch (error) {
          restoreError = error
        }
        const rows = await history.listSessions()
        if (!current) return
        rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        const visibleRows = restoreError ? rows.filter((session) => session.id !== LEGACY_SESSION_ID) : rows
        setSessions(visibleRows)
        const storedSession = localStorage.getItem(ACTIVE_CHAT_SESSION_KEY)
        const selected = visibleRows.find((session) => session.id === storedSession)?.id ?? visibleRows[0]?.id ?? null
        setActiveSessionId(selected)
        if (selected) {
          const turns = await listAllTurns(history, selected)
          if (!current) return
          setMessages(messagesFromTurns(turns))
          localStorage.setItem(ACTIVE_CHAT_SESSION_KEY, selected)
        } else if (restoreError || oldChatUnsupported) {
          setMessages(readLocalChat())
        }
        if (oldChatUnsupported) {
          setChatStorageWarning('Earlier local chat data uses an unsupported format and remains preserved in local app storage.')
        } else if (restoreError) {
          setChatStorageWarning(`${historyErrorMessage(restoreError)} Earlier local chat data remains preserved in local app storage.`)
        }
        setHistoryReady(true)
      } catch (error) {
        if (!current) return
        setMessages(readLocalChat())
        setChatStorageWarning(historyErrorMessage(error))
        setHistoryReady(false)
      }
    })()
    return () => {
      current = false
      mounted.current = false
      if (chatRequest.current) void desktopBridge.cancelLocalChat(chatRequest.current).catch(() => {})
      checkGeneration.current += 1
      historyGeneration.current += 1
      historyRef.current?.close()
      historyRef.current = null
    }
  }, [checkStatus, loadModelCatalog])

  useEffect(() => {
    if (view !== 'settings') {
      preferencesGeneration.current += 1
      return
    }
    void loadPreferences()
    void loadModelCatalog()
    return () => {
      preferencesGeneration.current += 1
    }
  }, [loadModelCatalog, loadPreferences, view])

  const selectedModelOption = modelCatalog?.modelOptions.find((option) => option.ollamaName === modelCatalog.selectedModel)
  const selectedModelNeedsMemory = modelCatalog?.selectedModel && (
    selectedModelOption
      ? modelCatalog.system.totalMemoryBytes < selectedModelOption.minimumMemoryBytes || modelCatalog.system.availableMemoryBytes < selectedModelOption.minimumAvailableMemoryBytes
      : modelCatalog.system.availableMemoryBytes < CRITICAL_AVAILABLE_MEMORY_BYTES
  )

  return (
    <main className="flex h-full min-h-0 bg-[var(--color-bg-dark)] text-[var(--color-text-primary)]">
      <nav aria-label="Main navigation" className="flex w-60 shrink-0 flex-col bg-[var(--color-card-dark)] px-3 py-4 max-[760px]:w-14 max-[760px]:items-center max-[760px]:px-2">
        <h1 className="mb-5 flex items-center gap-3 px-2 text-sm font-semibold tracking-tight max-[760px]:justify-center max-[760px]:px-0">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--color-primary-bg)] text-[var(--color-primary)]"><Bot size={17} aria-hidden="true" /></span>
          <span className="max-[760px]:sr-only">AI-Worker</span>
        </h1>
        <div className="flex flex-col gap-1.5 max-[760px]:w-full">
          {(['chat', 'agents', 'settings'] as const).map((item) => (
            <Button
              key={item}
              type="button"
              variant={view === item ? 'secondary' : 'ghost'}
              className="justify-start gap-2.5 capitalize max-[760px]:justify-center max-[760px]:px-0"
              aria-current={view === item ? 'page' : undefined}
              aria-label={item === 'chat' ? 'Local chat' : item === 'agents' ? 'AI agents' : 'Settings'}
              title={item === 'chat' ? 'Local chat' : item === 'agents' ? 'AI agents' : 'Settings'}
              onClick={() => setView(item)}
            >
              {item === 'chat' ? <MessageSquareText size={16} aria-hidden="true" /> : item === 'agents' ? <PlugZap size={16} aria-hidden="true" /> : <Settings size={16} aria-hidden="true" />}
              <span className="max-[760px]:sr-only">{item === 'chat' ? 'Local chat' : item === 'agents' ? 'AI agents' : 'Settings'}</span>
            </Button>
          ))}
        </div>
        {view === 'chat' && (
          <section aria-label="Chat sessions" className="mt-6 flex min-h-0 flex-1 flex-col">
            <div className="mb-2 flex items-center justify-between gap-2 px-2 max-[760px]:sr-only">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">Recent chats</h2>
              <Button type="button" variant="ghost" size="sm" onClick={startNewChat} disabled={!historyReady || chatBusy}>
                New
              </Button>
            </div>
            {!historyReady && <p role="status" className="px-2 text-xs text-[var(--color-text-secondary)] max-[760px]:hidden">Opening local history…</p>}
            <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto max-[760px]:hidden">
              {sessions.map((session) => (
                <Button
                  key={session.id}
                  type="button"
                  variant={session.id === activeSessionId ? 'secondary' : 'ghost'}
                  size="sm"
                  className="justify-start truncate rounded-md text-left"
                  title={session.title}
                  onClick={() => void selectSession(session.id)}
                  disabled={!historyReady || chatBusy}
                  aria-current={session.id === activeSessionId ? 'page' : undefined}
                >
                  {session.title}
                </Button>
              ))}
            </div>
          </section>
        )}
        <div className="mt-auto border-t border-[var(--color-border)] pt-3 max-[760px]:hidden">
          <div className="flex items-start gap-2 px-2 py-1">
            <span className={`mt-1.5 size-2 shrink-0 rounded-full ${status.includes('ready') ? 'bg-[var(--color-success)]' : 'bg-[var(--color-warning)]'}`} />
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">Device</p>
              <p role="status" aria-live="polite" className="mt-1 break-words text-xs text-[var(--color-text-secondary)]">{status}</p>
            </div>
          </div>
          <Button variant="ghost" size="sm" className="mt-2 w-full justify-start" onClick={() => { void checkStatus(); void loadModelCatalog() }}>
            Check device
          </Button>
        </div>
      </nav>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        {view === 'chat' ? (
          <>
            <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--color-border)] px-7 py-4 max-[760px]:px-4 max-[760px]:py-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold tracking-tight">Local chat</h2>
                <p className="mt-1 flex items-center gap-2 text-xs text-[var(--color-text-secondary)]">
                  <span className={`size-1.5 rounded-full ${modelCatalog?.selectedModel ? 'bg-[var(--color-success)]' : 'bg-[var(--color-warning)]'}`} />
                  {modelCatalog?.selectedModel ? `On this device · ${modelCatalog.selectedModel}` : 'Private by default · no cloud fallback'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <label className="sr-only" htmlFor="compact-chat-session">Current chat</label>
                <select
                  id="compact-chat-session"
                  value={activeSessionId ?? ''}
                  onChange={(event) => void selectSession(event.target.value)}
                  disabled={!historyReady || chatBusy || sessions.length === 0}
                  className="hidden max-w-44 rounded-lg border border-[var(--color-border)] bg-[var(--color-card-dark)] px-2.5 py-2 text-xs text-[var(--color-text-primary)] max-[760px]:block"
                >
                  {sessions.length === 0 ? <option value="">No saved chats</option> : sessions.map((session) => (
                    <option key={session.id} value={session.id}>{session.title}</option>
                  ))}
                </select>
                <Button type="button" variant="secondary" size="sm" onClick={startNewChat} disabled={!historyReady || chatBusy}>
                  <span className="max-[760px]:hidden">New chat</span><span className="hidden max-[760px]:inline">New</span>
                </Button>
              </div>
            </header>
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-6 max-[760px]:px-4 max-[760px]:py-4" role="log" aria-label="Local chat messages" aria-live="polite">
                <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-7">
                  {!messages.length && (
                    <div className="my-auto max-w-xl py-12 max-[760px]:py-6">
                      <span className="mb-5 grid size-11 place-items-center rounded-xl bg-[var(--color-primary-bg)] text-[var(--color-primary)]"><Cpu size={22} aria-hidden="true" /></span>
                      <h3 className="text-2xl font-semibold tracking-tight">A private place to think.</h3>
                      <p className="mt-3 max-w-lg text-sm leading-6 text-[var(--color-text-secondary)]">Ask your local model a question or work through an idea. Prompts and chat history stay on this device, with no cloud fallback.</p>
                      {!modelCatalog?.selectedModel && <Button type="button" variant="secondary" size="sm" className="mt-5" onClick={() => setView('settings')}>Set up a local model</Button>}
                    </div>
                  )}
                  {!historyReady && <p role="status" aria-live="polite" className="text-sm text-[var(--color-text-secondary)]">Opening local history…</p>}
                  {modelSetupState === 'installing' && (
                    <div role="status" aria-live="polite" className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-dark)] p-4">
                      <p className="text-sm font-medium">{modelProgress?.message ?? 'Preparing the recommended local model…'}</p>
                      <p className="mt-1 text-xs text-[var(--color-text-secondary)]">The download can take a while. Other app operations remain available.</p>
                      <progress className="mt-3 w-full" aria-label="Local model download" />
                      {modelOperation === 'install' && modelRequestId && <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => void cancelModelOperation()}>Cancel setup</Button>}
                    </div>
                  )}
                  {modelCatalog && !modelCatalog.selectedModel && modelSetupState !== 'installing' && (
                    <div role="status" className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-card-dark)] p-4">
                      <div><p className="text-sm font-medium">No local model is ready</p><p className="mt-1 text-xs text-[var(--color-text-secondary)]">Downloads start only after you choose Install.</p></div>
                      <Button type="button" variant="secondary" size="sm" onClick={() => setView('settings')}>Choose a model</Button>
                    </div>
                  )}
                  {messages.map((message) => <ChatMessageArticle key={message.id} message={message} />)}
                  {partialReply && <ChatMessageArticle message={{ id: 'streaming', role: 'assistant', content: partialReply }} />}
                  {chatBusy && !partialReply && chatRequest.current && <p role="status" className="text-sm text-[var(--color-text-secondary)]">Waiting for the local model…</p>}
                  {chatError && <p role="alert" className="rounded-lg border border-red-500/40 bg-[var(--color-error-bg)] p-3 text-sm text-[var(--color-text-primary)]">{chatError} No cloud fallback was used.</p>}
                  {chatStorageWarning && <p role="status" className="text-xs text-[var(--color-warning)]">{chatStorageWarning}</p>}
                </div>
              </div>
              <footer className="shrink-0 border-t border-[var(--color-border)] bg-[var(--color-card-dark)] px-6 py-4 max-[760px]:px-3 max-[760px]:py-3">
                <div className="mx-auto w-full max-w-3xl rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-dark)] p-2.5 focus-within:border-[var(--color-primary)]">
                  <label htmlFor="local-chat-input" className="sr-only">Message the local model</label>
                  <TextArea
                    id="local-chat-input"
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault()
                        void sendChat()
                      }
                    }}
                    placeholder="Message your local model…"
                    disabled={chatBusy || !historyReady}
                  />
                  <div className="flex items-center justify-between gap-3 px-1 pt-1">
                    <p className="text-[10px] text-[var(--color-text-muted)]">Enter to send · Shift + Enter for a new line</p>
                    {chatBusy ? (
                      <Button type="button" size="sm" onClick={() => void stopChat()} disabled={stopState !== 'ready'}>
                        {stopState === 'stopping' ? 'Stopping…' : 'Stop'}
                      </Button>
                    ) : (
                      <Button type="button" size="sm" onClick={() => void sendChat()} disabled={!text.trim() || !historyReady || !desktopBridge.isAvailable() || !modelCatalog?.selectedModel}>Send</Button>
                    )}
                  </div>
                </div>
              </footer>
            </div>
          </>
        ) : view === 'agents' ? (
          <>
            <header className="border-b border-[var(--color-border)] px-6 py-4 max-[760px]:px-4 max-[760px]:py-3">
              <h2 className="text-lg font-medium">AI agent connections</h2>
              <p className="mt-1 text-sm text-[var(--color-text-secondary)]">Choose which installed agents can connect to AI-Worker.</p>
            </header>
            <div className="mx-auto min-h-0 w-full max-w-3xl flex-1 overflow-y-auto px-6 py-5 max-[760px]:px-4 max-[760px]:py-4">
              <AgentConnectionsSettings />
            </div>
          </>
        ) : (
          <>
            <header className="border-b border-[var(--color-border)] px-6 py-4 max-[760px]:px-4 max-[760px]:py-3">
              <h2 className="text-lg font-medium">Settings</h2>
              <p className="mt-1 text-sm text-[var(--color-text-secondary)]">Choose your model and app preferences.</p>
            </header>
            <div className="mx-auto min-h-0 w-full max-w-3xl flex-1 overflow-y-auto px-7 py-3 max-[760px]:px-4">
              <section aria-labelledby="model-heading" className="border-b border-[var(--color-border)] py-6">
                <h3 id="model-heading" className="text-lg font-semibold tracking-tight">Local AI model</h3>
                <p className="mt-2 text-sm text-[var(--color-text-secondary)]">Choose the model for chat and agent tasks. It runs on this device.</p>
                {modelCatalog && (
                  <>
                    <details className="mt-4 text-xs text-[var(--color-text-secondary)]">
                      <summary className="cursor-pointer">Device details</summary>
                      <dl className="mt-3 grid gap-x-8 gap-y-3 min-[761px]:grid-cols-2">
                        <div><dt className="text-[var(--color-text-muted)]">System</dt><dd className="mt-1">{modelCatalog.system.operatingSystem} · {modelCatalog.system.architecture}</dd></div>
                        <div><dt className="text-[var(--color-text-muted)]">Processor</dt><dd className="mt-1">{modelCatalog.system.logicalCpuCount} logical cores</dd></div>
                        <div><dt className="text-[var(--color-text-muted)]">Memory</dt><dd className="mt-1">{formatBytes(modelCatalog.system.totalMemoryBytes)} total · {formatBytes(modelCatalog.system.availableMemoryBytes)} available</dd></div>
                        <div><dt className="text-[var(--color-text-muted)]">Model storage</dt><dd className="mt-1">{modelCatalog.system.availableModelDiskBytes === null ? 'Free space unavailable' : `${formatBytes(modelCatalog.system.availableModelDiskBytes)} free`}</dd></div>
                      </dl>
                    </details>
                    {!modelCatalog.ollamaAvailable && (
                      <p role="status" className="mt-4 text-sm text-[var(--color-text-secondary)]">
                        Ollama is not running. Open it to download a model, then select Check device. <a className="underline" href="https://ollama.com/download" target="_blank" rel="noreferrer">Install Ollama</a> if needed.
                      </p>
                    )}
                    {modelCatalog.selectedModel && (
                      <p role="status" className="mt-4 text-sm">Installed model: <span className="font-medium">{modelCatalog.selectedModel}</span></p>
                    )}
                    {selectedModelNeedsMemory && (
                      <p role="status" className="mt-2 text-sm text-[var(--color-warning)]">
                        This model needs more free memory. Close apps using a lot of memory or choose a smaller model, then select Check device.
                      </p>
                    )}
                    {modelCatalog.installedModels.length > 0 && (
                      <label className="mt-4 block max-w-xl text-sm" htmlFor="ollama-model-select">
                        Model for chat and tasks
                        <select
                          id="ollama-model-select"
                          className="mt-2 block w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-card-dark)] px-3 py-2 text-[var(--color-text-primary)]"
                          value={modelCatalog.selectedModel ?? ''}
                          disabled={saving || !preferences}
                          onChange={(event) => void selectLocalModel(event.target.value)}
                        >
                          {!modelCatalog.selectedModel && <option value="" disabled>Select an installed local model</option>}
                          {modelCatalog.installedModels.map((model) => <option key={model} value={model}>{model}</option>)}
                        </select>
                      </label>
                    )}
                    {!modelCatalog.selectedModel && modelCatalog.configuredModel && (
                      <p role="status" className="mt-4 text-sm text-[var(--color-text-secondary)]">
                        {modelCatalog.configuredModel} is not installed or does not fit this device. Choose an installed model or free memory and storage.
                      </p>
                    )}
                    <div className="mt-6">
                      <h4 className="font-medium">Choose a model</h4>
                      <p className="mt-1 max-w-2xl text-xs leading-5 text-[var(--color-text-secondary)]">Memory and storage figures are conservative app estimates. Keep the listed RAM available before loading; longer chats or other open apps may need more.</p>
                      <ul className="mt-2 divide-y divide-[var(--color-border)]">
                        {modelCatalog.modelOptions.map((option) => {
                          const installed = modelCatalog.installedModels.includes(option.ollamaName)
                          const selected = modelCatalog.selectedModel === option.ollamaName
                          const systemMemoryFits = modelCatalog.system.totalMemoryBytes >= option.minimumMemoryBytes
                          const availableMemoryFits = modelCatalog.system.availableMemoryBytes >= option.minimumAvailableMemoryBytes
                          const diskFits = modelCatalog.system.availableModelDiskBytes === null || modelCatalog.system.availableModelDiskBytes >= option.diskRequiredBytes
                          const canInstall = systemMemoryFits && availableMemoryFits && diskFits && modelCatalog.ollamaAvailable
                          const status = selected ? 'Selected' : installed ? 'Installed' : !systemMemoryFits ? 'Needs more system memory' : !availableMemoryFits ? 'Free memory first' : !diskFits ? 'Free storage first' : modelCatalog.ollamaAvailable ? 'Fits this device' : 'Start Ollama to install'
                          return (
                            <li key={option.id} className="py-4 first:pt-3 last:pb-0">
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                    <h5 className="font-medium">{option.name}</h5>
                                    {modelCatalog.recommendedModel?.id === option.id && <span className="text-xs text-[var(--color-primary)]">Recommended for this device</span>}
                                  </div>
                                  <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">{option.ollamaName} · {option.purpose}</p>
                                </div>
                                <span className="rounded-full bg-[var(--color-card-dark)] px-2.5 py-1 text-xs">{status}</span>
                              </div>
                              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs min-[761px]:grid-cols-4">
                                <div><dt className="text-[var(--color-text-muted)]">System RAM</dt><dd className="mt-0.5">{formatBytes(option.minimumMemoryBytes)}</dd></div>
                                <div><dt className="text-[var(--color-text-muted)]">Free RAM to load</dt><dd className="mt-0.5">{formatBytes(option.minimumAvailableMemoryBytes)}</dd></div>
                                <div><dt className="text-[var(--color-text-muted)]">Download</dt><dd className="mt-0.5">~{formatBytes(option.estimatedSizeBytes)}</dd></div>
                                <div><dt className="text-[var(--color-text-muted)]">Storage to install</dt><dd className="mt-0.5">{formatBytes(option.diskRequiredBytes)}</dd></div>
                              </dl>
                              <div className="mt-3">
                                {installed ? (
                                  <Button type="button" size="sm" variant={selected ? 'ghost' : 'secondary'} onClick={() => void selectLocalModel(option.ollamaName)} disabled={selected || saving || !preferences}>
                                    {selected ? 'Selected' : 'Use this model'}
                                  </Button>
                                ) : (
                                  <Button type="button" size="sm" variant="secondary" onClick={() => void startModelInstall(option.id)} disabled={!canInstall || Boolean(modelOperation)}>
                                    {canInstall ? 'Download model' : status}
                                  </Button>
                                )}
                              </div>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                    {modelError && <p role="alert" className="mt-3 text-sm text-red-300">{modelError}</p>}
                    {modelSetupState === 'loading' && <p role="status" className="mt-3 text-sm">Checking hardware and local models…</p>}
                    {modelOperation === 'install' && modelSetupState === 'installing' && (
                      <div className="mt-3" role="status" aria-live="polite">
                        <p className="text-xs">{modelProgress?.message ?? 'Downloading the local model. Other app operations remain available.'}</p>
                        <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Ollama reports completion after the pull finishes; the status bar is indeterminate during transfer.</p>
                        <progress className="mt-1 w-full" aria-label="Local model download progress" />
                      </div>
                    )}
                  </>
                )}
                {!modelCatalog && modelSetupState === 'loading' && <p role="status" className="mt-3 text-sm">Checking this device…</p>}
                {!modelCatalog && modelSetupState === 'failed' && (
                  <Button type="button" variant="secondary" className="mt-3" onClick={() => void loadModelCatalog()}>Check again</Button>
                )}
                {modelCatalog?.developerCandidate && (
                  <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
                    <h4 className="font-medium">{modelCatalog.developerCandidate.name}</h4>
                    <p className="mt-1 text-sm text-amber-200">{modelCatalog.developerCandidate.status}</p>
                    <dl className="mt-4 grid gap-3 text-xs min-[761px]:grid-cols-2">
                      <div><dt className="text-[var(--color-text-secondary)]">License</dt><dd>{modelCatalog.developerCandidate.license}</dd></div>
                      <div><dt className="text-[var(--color-text-secondary)]">Artifact size</dt><dd>{modelCatalog.developerCandidate.artifactSize.toLocaleString()} bytes</dd></div>
                      <div className="sm:col-span-2"><dt className="text-[var(--color-text-secondary)]">Source (pinned revision)</dt><dd className="break-all">{modelCatalog.developerCandidate.source}</dd></div>
                      <div className="sm:col-span-2"><dt className="text-[var(--color-text-secondary)]">GGUF SHA-256</dt><dd className="break-all font-mono">{modelCatalog.developerCandidate.artifactSha256}</dd></div>
                      <div className="sm:col-span-2"><dt className="text-[var(--color-text-secondary)]">Chat template SHA-256</dt><dd className="break-all font-mono">{modelCatalog.developerCandidate.templateSha256}</dd></div>
                      <div className="sm:col-span-2"><dt className="text-[var(--color-text-secondary)]">llama-server binary SHA-256</dt><dd className="break-all font-mono">{modelCatalog.developerCandidate.runtimeSha256}</dd></div>
                      <div><dt className="text-[var(--color-text-secondary)]">Import disk space</dt><dd>{(modelCatalog.developerCandidate.diskRequired / 1_000_000_000).toFixed(2)} GB minimum</dd></div>
                      <div><dt className="text-[var(--color-text-secondary)]">Model file</dt><dd>{modelCatalog.developerCandidate.installed ? 'Present; hash is checked before use' : 'Not imported'}</dd></div>
                    </dl>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button type="button" variant="secondary" onClick={() => void importModel()} disabled={Boolean(modelOperation)}>
                        {modelOperation === 'import' && modelSetupState === 'picking' ? 'Choose a GGUF file…' : modelOperation === 'import' && modelSetupState === 'importing' ? 'Importing…' : modelSetupState === 'failed' || modelSetupState === 'cancelled' ? 'Retry import' : modelCatalog.developerCandidate.installed ? 'Replace with verified GGUF' : 'Import and verify GGUF'}
                      </Button>
                      {modelOperation === 'import' && modelRequestId && (modelSetupState === 'picking' || modelSetupState === 'importing') && <Button type="button" variant="ghost" onClick={() => void cancelModelOperation()}>Cancel import</Button>}
                    </div>
                    {modelOperation === 'import' && modelProgress?.state === 'progress' && modelProgress.total > 0 && (
                      <div className="mt-3" role="status" aria-live="polite">
                        <p className="text-xs">{modelProgress.message ?? `Verifying and importing: ${modelProgress.copied.toLocaleString()} / ${modelProgress.total.toLocaleString()} bytes`}</p>
                        <progress className="mt-1 w-full" max={modelProgress.total} value={modelProgress.copied} aria-label="Model import progress" />
                      </div>
                    )}
                  </div>
                )}
              </section>
              <section aria-labelledby="preferences-heading" aria-busy={preferenceLoadState === 'loading' || saving} className="py-6">
                <h3 id="preferences-heading" className="text-lg font-semibold tracking-tight">Preferences</h3>
                <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
                  Chats and agent tasks use your local model. Web search is optional and off by default.
                </p>
                {preferenceLoadState === 'unavailable' && (
                  <p role="status" className="mt-4 text-sm text-[var(--color-text-secondary)]">Native preferences are available in the desktop app only.</p>
                )}
                {preferenceLoadState === 'loading' && (
                  <p role="status" className="mt-4 text-sm text-[var(--color-text-secondary)]">Loading preferences…</p>
                )}
                {preferenceLoadState === 'error' && (
                  <div className="mt-5 grid gap-x-5 gap-y-4 min-[761px]:grid-cols-2">
                    <p role="alert" className="text-sm text-[var(--color-text-secondary)]">{preferenceError}</p>
                    <Button type="button" variant="secondary" className="mt-3" onClick={() => void loadPreferences()}>Retry</Button>
                  </div>
                )}
                {preferenceLoadState === 'ready' && preferences && (
                  <div className="mt-4">
                    <label htmlFor="theme-preference" className="block text-sm font-medium">Color theme</label>
                    <select
                      id="theme-preference"
                      value={selectedTheme ?? preferences.theme}
                      disabled={saving}
                      onChange={(event) => setSelectedTheme(event.target.value as ThemePreference)}
                      className="mt-2 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-dark)] px-3 py-2 text-sm text-[var(--color-text-primary)] disabled:opacity-60"
                    >
                      <option value="dark">Dark</option>
                      <option value="light">Light</option>
                      <option value="system">Match device</option>
                    </select>
                    <label htmlFor="resource-preset" className="block text-sm font-medium">Model memory</label>
                    <select
                      id="resource-preset"
                      value={selectedPreset}
                      disabled={saving}
                      onChange={(event) => setSelectedPreset(event.target.value as PreferencePreset)}
                      className="mt-2 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-dark)] px-3 py-2 text-sm text-[var(--color-text-primary)] disabled:opacity-60"
                    >
                      <option value="lowImpact">Use less memory (Low impact)</option>
                      <option value="balanced">Keep model ready longer (Balanced)</option>
                    </select>
                    <p className="mt-2 text-xs text-[var(--color-text-secondary)]">
                      Low impact unloads after 30 seconds idle. Balanced stays ready for up to 5 minutes for faster replies.
                    </p>
                    <label className="flex items-start gap-3 rounded-xl bg-[var(--color-card-dark)] p-4 sm:col-span-2">
                      <input
                        id="allow-online-research"
                        type="checkbox"
                        checked={selectedAllowOnlineResearch}
                        disabled={saving}
                        onChange={(event) => setSelectedAllowOnlineResearch(event.target.checked)}
                        className="mt-1"
                      />
                      <span>
                        <span className="block text-sm font-medium">Allow web search for agent tasks</span>
                        <details className="mt-2 text-xs leading-5 text-[var(--color-text-secondary)]">
                          <summary className="cursor-pointer">What gets shared?</summary>
                          <span className="mt-1 block">When an agent requests web research, search terms and public page links leave this device. Project files, handoff notes, saved cookies, and account credentials are not included. Do not put secrets in prompts or URLs.</span>
                        </details>
                      </span>
                    </label>
                    <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
                      <Button type="button" variant="secondary" onClick={() => void savePreferences()} disabled={saving || ((selectedTheme ?? preferences.theme) === preferences.theme && selectedPreset === preferences.resourcePreset && selectedAllowOnlineResearch === preferences.allowOnlineResearch)}>
                        {saving ? 'Saving…' : 'Save preferences'}
                      </Button>
                    </div>
                    {preferenceError && <p role="alert" className="mt-3 text-sm text-[var(--color-text-secondary)]">{preferenceError}</p>}
                    {saveNotice && <p role="status" className="mt-3 text-sm text-[var(--color-text-secondary)]">{saveNotice}</p>}
                  </div>
                )}
              </section>
              {historyReady && historyRef.current && (
                <LegacyDataImportPanel
                  history={historyRef.current}
                  disabled={chatBusy}
                  onImported={handleLegacyImported}
                  onRolledBack={handleLegacyRolledBack}
                />
              )}
              {desktopBridge.isAvailable() && <MemoryArchiveImportPanel />}
            </div>
          </>
        )}
      </section>
    </main>
  )
}
