import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useTauriTheme } from './hooks/useTauriTheme'

const states = {
  queued: { label: 'Queued', color: 'var(--color-text-secondary)' },
  running: { label: 'Running locally', color: 'var(--color-agent-mcp)' },
  waiting_for_parent: {
    label: 'Waiting for the calling agent',
    color: 'var(--color-warning)',
    hint: 'Reply to the task in the app that sent it.',
  },
  waiting_for_approval: {
    label: 'Waiting for file review',
    color: 'var(--color-warning)',
    hint: 'Review the proposed change in the file review window.',
  },
  cancelling: { label: 'Cancelling', color: 'var(--color-text-secondary)' },
  cancelled: { label: 'Cancelled', color: 'var(--color-text-secondary)' },
  completed: { label: 'Completed', color: 'var(--color-success)' },
  failed: { label: 'Failed', color: 'var(--color-error)' },
} satisfies Record<string, { label: string; color: string; hint?: string }>

interface ActivityTask {
  id: string
  protocol: 'MCP' | 'A2A'
  hostSessionId: string | null
  prompt: string
  handoffContext: {
    sourceAgent: string | null
    summary: string | null
    constraints: string[]
    workingDirectory: string | null
    relevantFiles: string[]
  } | null
  webAccess: boolean
  state: keyof typeof states
  modelTurns: number
  events: { atMs: number; kind: string; path: string | null }[]
  result: { content: string; sources: string[] } | null
  error: string | null
}

const eventLabels: Record<string, string> = {
  received: 'Handoff received', model_pass: 'Local model pass', list: 'Listed workspace files',
  read: 'Read workspace file', search: 'Searched workspace', web_read: 'Read public page',
  web_search: 'Searched public web', needs_answer: 'Waiting for an answer', parent_answer: 'Answer received',
  write_review: 'Proposed file change', needs_approval: 'Waiting for your review',
  approved: 'File change approved', declined: 'File change declined', write_applied: 'Applied approved file change',
  completed: 'Task completed', failed: 'Task failed', cancelled: 'Task cancelled',
}

interface ActivitySnapshot {
  hostSessions: { id: string; connectedAtMs: number }[]
  tasks: ActivityTask[]
  unresolvedWrites: { operationId: string; relativePath: string }[]
}

function TaskRow({ task }: { task: ActivityTask }) {
  const state = states[task.state]
  const context = task.handoffContext
  const [saveState, setSaveState] = useState('')

  async function saveResult() {
    setSaveState('Opening save dialog…')
    try {
      await invoke('save_task_result', { taskId: task.id })
      setSaveState('Save dialog opened. Choose a location for the Markdown file.')
    } catch {
      setSaveState('Could not open the save dialog.')
    }
  }

  return (
    <li className="min-w-0 py-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-2 rounded-full bg-[var(--color-card-dark)] px-2.5 py-1 text-xs font-medium" role="status">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: state.color }} />{state.label}
        </p>
        {task.modelTurns > 0 && (
          <span className="text-[11px] tabular-nums text-[var(--color-text-muted)]">{task.modelTurns} model passes</span>
        )}
      </div>
      <h2 className="mt-3 max-h-36 overflow-auto whitespace-pre-wrap break-words text-sm font-medium leading-6">
        {task.prompt}
      </h2>
      <p className="mt-2 break-words text-xs text-[var(--color-text-muted)]">
        {[
          context?.sourceAgent,
          task.protocol,
          task.hostSessionId ? `Session ${task.hostSessionId.slice(0, 12)}` : null,
        ].filter(Boolean).join(' · ')}
      </p>
      {task.webAccess && (
        <p className="mt-3 rounded-lg bg-[var(--color-warning-bg)] p-3 text-xs leading-5 text-[var(--color-text-primary)]" role="status">
          Public web access is enabled. Search terms and URL paths and queries are sent as supplied. Outbound
          request planning uses the host task prompt and public web results, not workspace files or handoff notes.
          AI-Worker does not attach saved cookies or account credentials. Do not include secrets in the task prompt
          or URLs. Model inference stays on this device.
        </p>
      )}
      {'hint' in state && <p className="mt-2 text-xs leading-5">{state.hint}</p>}
      {task.error && <p role="alert" className="mt-3 rounded-lg border border-red-500/40 p-3 text-xs leading-5">{task.error}</p>}
      {task.result && <details className="mt-3 rounded-lg bg-[var(--color-card-dark)] p-3 text-xs leading-5">
        <summary className="cursor-pointer font-medium">Result and sources</summary>
        <p className="mt-2 whitespace-pre-wrap break-words text-[var(--color-text-primary)]">{task.result.content}</p>
        {task.result.sources.length > 0 && <ul className="mt-3 space-y-1 border-t border-[var(--color-border)] pt-2" aria-label="Task sources">
          {task.result.sources.map(source => <li key={source} className="break-all font-mono text-[var(--color-text-secondary)]">{source}</li>)}
        </ul>}
        <button type="button" onClick={() => void saveResult()} className="mt-3 rounded-md border border-[var(--color-border)] px-3 py-2 font-medium hover:bg-[var(--color-bg-dark)]">
          Save result…
        </button>
        {saveState && <p role="status" className="mt-2 text-[var(--color-text-secondary)]">{saveState}</p>}
      </details>}
      {task.events.length > 0 && <details className="mt-3 border-t border-[var(--color-border)] pt-3 text-xs leading-5">
        <summary className="cursor-pointer font-medium">Action history ({task.events.length})</summary>
        <ol className="mt-2 space-y-2 pl-4">
          {task.events.map((event, index) => <li key={`${event.atMs}-${index}`} className="break-words text-[var(--color-text-secondary)]">
            <time dateTime={new Date(event.atMs).toISOString()} className="mr-2 tabular-nums text-[var(--color-text-muted)]">{new Date(event.atMs).toLocaleTimeString()}</time>
            {eventLabels[event.kind] ?? 'Task activity'}{event.path && <span className="ml-1 break-all font-mono">· {event.path}</span>}
          </li>)}
        </ol>
      </details>}
      {context && (context.summary || context.workingDirectory || context.constraints.length > 0 || context.relevantFiles.length > 0) && (
        <details className="mt-3 border-t border-[var(--color-border)] pt-3 text-xs leading-5 text-[var(--color-text-secondary)]">
          <summary className="cursor-pointer font-medium">Handoff context</summary>
          <dl className="mt-2 space-y-2 break-words pl-3">
            {context.summary && <div><dt className="font-semibold">Summary</dt><dd className="whitespace-pre-wrap">{context.summary}</dd></div>}
            {context.workingDirectory && <div><dt className="font-semibold">Working directory</dt><dd>{context.workingDirectory}</dd></div>}
            {context.constraints.length > 0 && <div><dt className="font-semibold">Constraints</dt><dd>{context.constraints.join(' · ')}</dd></div>}
            {context.relevantFiles.length > 0 && <div><dt className="font-semibold">Relevant files</dt><dd>{context.relevantFiles.join(', ')}</dd></div>}
          </dl>
        </details>
      )}
    </li>
  )
}

export function TaskActivityWindow() {
  useTauriTheme()
  const [snapshot, setSnapshot] = useState<ActivitySnapshot | null>(null)
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>

    async function refresh() {
      try {
        const nextSnapshot = await invoke<ActivitySnapshot>('get_task_activity')
        if (!stopped) {
          setSnapshot(nextSnapshot)
          setUnavailable(false)
        }
      } catch {
        if (!stopped) setUnavailable(true)
      } finally {
        if (!stopped) timer = setTimeout(refresh, 1000)
      }
    }

    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])

  const needsYou = snapshot?.tasks.filter(task => task.state === 'waiting_for_approval' || task.state === 'waiting_for_parent') ?? []
  const otherTasks = snapshot?.tasks.filter(task => task.state !== 'waiting_for_approval' && task.state !== 'waiting_for_parent') ?? []

  return (
    <main className="flex h-full min-h-0 flex-col bg-[var(--color-bg-dark)] text-[var(--color-text-primary)]">
      <header className="shrink-0 border-b border-[var(--color-border)] px-5 pb-4 pt-5">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--color-primary)]">AI-Worker</p>
        <h1 className="mt-1 text-lg font-semibold tracking-tight">Task activity</h1>
        <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Local work from connected agents</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">
        {unavailable && <p className="py-4 text-sm" role="status">Activity unavailable. Retrying…</p>}
        {!unavailable && snapshot === null && <p className="py-4 text-sm" role="status">Loading tasks…</p>}
        {!unavailable && snapshot && snapshot.hostSessions.length > 0 && (
          <section aria-label="Connected host sessions" className="border-b border-[var(--color-border)] py-4">
            <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">Connected hosts <span className="ml-1 text-[var(--color-text-secondary)]">{snapshot.hostSessions.length}</span></h2>
            <ul className="mt-2 flex flex-wrap gap-2">
              {snapshot.hostSessions.map(session => (
                <li key={session.id} className="max-w-full truncate rounded-md bg-[var(--color-card-dark)] px-2.5 py-1.5 font-mono text-[10px] text-[var(--color-text-secondary)]">
                  {session.id.slice(0, 16)}
                </li>
              ))}
            </ul>
          </section>
        )}
        {(needsYou.length > 0 || (snapshot?.unresolvedWrites.length ?? 0) > 0) && <section aria-label="Tasks needing your attention" className="border-b border-[var(--color-border)]">
          <h2 className="pt-4 text-xs font-semibold uppercase tracking-wider text-[var(--color-warning)]">Needs you <span className="ml-1">{needsYou.length + (snapshot?.unresolvedWrites.length ?? 0)}</span></h2>
          {(snapshot?.unresolvedWrites.length ?? 0) > 0 && <ul className="divide-y divide-[var(--color-border)]">
            {snapshot?.unresolvedWrites.map(write => <li key={write.operationId} className="py-4">
              <p className="text-sm font-medium">An interrupted file change needs checking</p>
              <p className="mt-1 break-all font-mono text-xs text-[var(--color-text-secondary)]">{write.relativePath}</p>
              <p className="mt-2 text-xs leading-5 text-[var(--color-text-secondary)]">The current file did not match the saved before or proposed contents. Review it yourself before retrying; AI-Worker will not replay this change.</p>
            </li>)}
          </ul>}
          {needsYou.length > 0 && <ul className="divide-y divide-[var(--color-border)]">
            {needsYou.map(task => <TaskRow key={task.id} task={task} />)}
          </ul>}
        </section>}
        {otherTasks.length > 0 ? <section aria-label="Recent handoffs">
          <h2 className="pt-4 text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">Recent handoffs</h2>
          <ul className="divide-y divide-[var(--color-border)]">
            {otherTasks.map(task => <TaskRow key={task.id} task={task} />)}
          </ul>
        </section> : needsYou.length === 0 && !unavailable && snapshot && (
          <div className="py-10 text-center" role="status">
            <p className="text-sm font-medium">No recent handoffs</p>
            <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Tasks from connected agents will appear here.</p>
          </div>
        )}
      </div>
      <footer className="shrink-0 border-t border-[var(--color-border)] px-5 py-3 text-xs text-[var(--color-text-muted)]">
        Background tasks continue when this window closes.
      </footer>
    </main>
  )
}
