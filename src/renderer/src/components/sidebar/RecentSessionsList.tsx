import React, { useState } from 'react'
import { MessageSquare, Plus, Edit2, Trash2 } from 'lucide-react'
import { useChatStore, ChatSession } from '../../stores/chatStore'
import { useLogStore } from '../../stores/logStore'
import { View } from '../Sidebar'

interface RecentSessionsListProps {
  onViewChange?: (view: View) => void
}

export function RecentSessionsList({ onViewChange }: RecentSessionsListProps) {
  const {
    sessions,
    activeSessionId,
    createSession,
    deleteSession,
    setActiveSession,
    updateSessionTitle,
    _processingSessions,
  } = useChatStore()
  
  const { addLog } = useLogStore()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')

  const handleCreateSession = () => {
    const newSessionId = createSession()
    setActiveSession(newSessionId)
    addLog({
      eventType: 'SESSION_START',
      sessionId: newSessionId,
      component: 'RecentSessionsList',
      details: { metadata: { createdAt: new Date().toISOString() } }
    })
  }

  const startEditing = (e: React.MouseEvent, session: ChatSession) => {
    e.stopPropagation()
    setEditingId(session.id)
    setEditTitle(session.title)
  }

  const saveTitle = (id: string) => {
    if (editTitle.trim()) updateSessionTitle(id, editTitle.trim())
    setEditingId(null)
  }

  const handleKeyDown = (e: React.KeyboardEvent, id: string) => {
    if (e.key === 'Enter') saveTitle(id)
    if (e.key === 'Escape') setEditingId(null)
  }

  const handleDelete = (e: React.MouseEvent, id: string) => {
    e.stopPropagation()
    if (window.confirm('Delete this session?')) deleteSession(id)
  }

  return (
    <div className="flex-1 overflow-y-auto px-5 py-4">
      {/* Header section with + Icon */}
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-[10px] font-bold text-[var(--color-text-muted)] tracking-wider uppercase">
          Recent Sessions
        </h3>
        <button
          onClick={handleCreateSession}
          aria-label="New chat session"
          className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-text-primary)] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]"
          title="New Chat Session"
        >
          <Plus size={14} />
        </button>
      </div>

      <div className="flex flex-col gap-0.5">
        {sessions.map((session) => {
          const isActive = session.id === activeSessionId
          const isProcessing = _processingSessions.has(session.id)
          return (
            <div
              key={session.id}
              className={`group relative flex items-center gap-1 py-1 px-1 -mx-1 rounded-lg transition-colors focus-within:bg-[var(--color-surface)]
                ${isActive 
                  ? 'bg-[var(--color-surface)] text-[var(--color-text-primary)]'
                  : 'text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-text-primary)]'
                }`}
            >
              {editingId === session.id ? (
                <div className="flex min-w-0 flex-1 items-center gap-2 px-1">
                  <MessageSquare size={14} aria-hidden="true" className="flex-shrink-0 opacity-70" />
                  <input
                    autoFocus
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    onBlur={() => saveTitle(session.id)}
                    onKeyDown={(e) => handleKeyDown(e, session.id)}
                    aria-label="Chat title"
                    className="flex-1 min-w-0 bg-[var(--color-input-bg)] text-[var(--color-text-primary)] text-xs px-2 py-1 rounded outline-none border border-[var(--color-primary)]"
                  />
                </div>
              ) : (
                <button type="button" onClick={() => { setActiveSession(session.id); onViewChange?.('chat') }}
                  aria-current={isActive ? 'page' : undefined}
                  className="flex min-h-9 min-w-0 flex-1 items-center gap-3 rounded-md px-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]">
                  <MessageSquare size={14} aria-hidden="true" className="flex-shrink-0 opacity-70" />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">{session.title}</span>
                  {isProcessing && (
                  <span
                    className="flex-shrink-0 w-2 h-2 rounded-full bg-[var(--color-primary)]"
                    style={{ animation: 'pulse-dot 1.4s ease-in-out infinite' }}
                    aria-label="Processing"
                  />
                  )}
                </button>
              )}

              {editingId !== session.id && (
                <div className={`flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity ${isActive ? 'opacity-100' : ''}`}>
                  <button aria-label={`Rename ${session.title}`} title="Rename chat" onClick={(e) => startEditing(e, session)} className="flex h-8 w-8 items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]">
                    <Edit2 size={12} />
                  </button>
                  <button aria-label={`Delete ${session.title}`} title="Delete chat" onClick={(e) => handleDelete(e, session.id)} className="flex h-8 w-8 items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-error)] rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]">
                    <Trash2 size={12} />
                  </button>
                </div>
              )}
            </div>
          )
        })}

        {sessions.length === 0 && (
          <div className="text-center py-6 text-xs text-[var(--color-text-dim)]">
            No active sessions.
          </div>
        )}
      </div>
    </div>
  )
}
