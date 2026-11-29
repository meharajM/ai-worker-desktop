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
  const sourceAgent = context?.sourceAgent?.trim()
  const sourceLabel = sourceAgent ? `Sent by ${sourceAgent}` : 'Sent by a connected agent'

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
      <p className="inline-flex items-center gap-2 rounded-full bg-[var(--color-card-dark)] px-2.5 py-1 text-xs font-medium" role="status">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: state.color }} />{state.label}
      </p>
      <h2 className="mt-3 max-h-36 overflow-auto whitespace-pre-wrap break-words text-sm font-medium leading-6">
        {task.prompt}
      </h2>
      <p className="mt-2 break-words text-xs text-[var(--color-text-muted)]">
        {sourceLabel}{task.events.length > 0 && ` · Updated ${new Date(task.events[task.events.length - 1].atMs).toLocaleTimeString()}`}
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
  const activeTasks = snapshot?.tasks.filter(task => task.state === 'queued' || task.state === 'running' || task.state === 'cancelling') ?? []
  const recentTasks = snapshot?.tasks.filter(task => task.state === 'completed' || task.state === 'failed' || task.state === 'cancelled') ?? []
  const unresolvedWriteCount = snapshot?.unresolvedWrites.length ?? 0
  const attentionCount = needsYou.length + unresolvedWriteCount
  const hasTasks = (snapshot?.tasks.length ?? 0) > 0

  return (
    <main className="flex h-full min-h-0 flex-col bg-[var(--color-bg-dark)] text-[var(--color-text-primary)]">
      <header className="shrink-0 border-b border-[var(--color-border)] px-5 pb-4 pt-5">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--color-primary)]">AI-Worker</p>
        <h1 className="mt-1 text-lg font-semibold tracking-tight">Task activity</h1>
        <p className="mt-1 text-xs text-[var(--color-text-secondary)]">See what connected agents ask AI-Worker to do.</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">
        {unavailable && <p className="py-4 text-sm" role="status">Activity unavailable. Retrying…</p>}
        {!unavailable && snapshot === null && <p className="py-4 text-sm" role="status">Loading tasks…</p>}
        {!unavailable && snapshot && (
          <section aria-label="Activity summary" className="grid grid-cols-3 divide-x divide-[var(--color-border)] border-b border-[var(--color-border)] py-3">
            <p className="pr-2 text-xs text-[var(--color-text-secondary)]"><strong className="mr-1 text-sm text-[var(--color-text-primary)]">{activeTasks.length}</strong> working</p>
            <p className="px-3 text-xs text-[var(--color-text-secondary)]"><strong className="mr-1 text-sm text-[var(--color-text-primary)]">{attentionCount}</strong> needs you</p>
            <p className="pl-3 text-xs text-[var(--color-text-secondary)]"><strong className="mr-1 text-sm text-[var(--color-text-primary)]">{recentTasks.length}</strong> recent</p>
          </section>
        )}
        {!unavailable && snapshot && snapshot.hostSessions.length > 0 && (
          <section aria-label="Agent connections" className="flex items-baseline justify-between gap-3 border-b border-[var(--color-border)] py-3">
            <div>
              <h2 className="text-xs font-semibold">Agent connections</h2>
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">Ready to receive delegated tasks</p>
            </div>
            <p className="shrink-0 text-xs font-medium text-[var(--color-text-secondary)]">{snapshot.hostSessions.length} connected</p>
          </section>
        )}
        {(needsYou.length > 0 || unresolvedWriteCount > 0) && <section aria-label="Tasks needing your attention" className="border-b border-[var(--color-border)]">
          <h2 className="pt-4 text-xs font-semibold uppercase tracking-wider text-[var(--color-warning)]">Needs you <span className="ml-1">{attentionCount}</span></h2>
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
        {activeTasks.length > 0 && <section aria-label="Work in progress" className="border-b border-[var(--color-border)]">
          <h2 className="pt-4 text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">In progress</h2>
          <ul className="divide-y divide-[var(--color-border)]">
            {activeTasks.map(task => <TaskRow key={task.id} task={task} />)}
          </ul>
        </section>}
        {recentTasks.length > 0 && <section aria-label="Recent results">
          <h2 className="pt-4 text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">Recent results</h2>
          <ul className="divide-y divide-[var(--color-border)]">
            {recentTasks.map(task => <TaskRow key={task.id} task={task} />)}
          </ul>
        </section>}
        {!unavailable && snapshot && !hasTasks && unresolvedWriteCount === 0 && (
          <section className="py-7" role="status">
            <p className="text-sm font-semibold">You’re all caught up</p>
            {snapshot.hostSessions.length > 0 ? (
              <>
                <p className="mt-2 max-w-prose text-xs leading-5 text-[var(--color-text-secondary)]">
                  {snapshot.hostSessions.length} connected {snapshot.hostSessions.length === 1 ? 'agent is' : 'agents are'} ready. Ask one to hand off a task; its progress and result will appear here.
                </p>
                <p className="mt-2 max-w-prose text-xs leading-5 text-[var(--color-text-muted)]">
                  AI-Worker uses your on-device model and asks you before applying proposed file changes.
                </p>
              </>
            ) : (
              <p className="mt-2 max-w-prose text-xs leading-5 text-[var(--color-text-secondary)]">
                Connect an MCP-compatible agent, then ask it to hand off work to AI-Worker. Progress, questions, and results will appear here.
              </p>
            )}
          </section>
        )}
      </div>
      <footer className="shrink-0 border-t border-[var(--color-border)] px-5 py-3 text-xs text-[var(--color-text-muted)]">
        Close this window anytime; active tasks keep running in the background.
      </footer>
    </main>
  )
}
