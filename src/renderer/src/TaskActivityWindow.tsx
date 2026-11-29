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
}

interface ActivitySnapshot {
  hostSessions: { id: string; connectedAtMs: number }[]
  tasks: ActivityTask[]
}

function TaskRow({ task }: { task: ActivityTask }) {
  const state = states[task.state]
  const context = task.handoffContext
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
        {snapshot?.tasks.length ? <section aria-label="Recent handoffs">
          <h2 className="pt-4 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">Recent handoffs</h2>
          <ul className="divide-y divide-[var(--color-border)]">
            {snapshot.tasks.map(task => <TaskRow key={task.id} task={task} />)}
          </ul>
        </section> : !unavailable && snapshot && (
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
