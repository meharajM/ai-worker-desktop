import { useCallback, useEffect, useState } from 'react'
import { Button } from './components/primitives/Button'
import { DesktopBridgeError, writeApprovalBridge, type PendingWriteApproval } from './desktop-bridge'
import { useTauriTheme } from './hooks/useTauriTheme'

function safeMessage(error: unknown) {
  return error instanceof DesktopBridgeError && error.code === 'unavailable'
    ? 'This review is only available inside AI-Worker.'
    : 'The write request expired or is no longer available. Close this window and retry the task.'
}

function displayPath(proposal: PendingWriteApproval) {
  const root = proposal.workspaceRoot.replace(/[\\/]+$/, '')
  return `${root}/${proposal.relativePath.replace(/\\/g, '/')}`
}

function ContentPreview({ title, content }: { title: string; content: string }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      <pre className="max-h-[42vh] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--color-bg-dark)] p-4 font-mono text-xs leading-5">
        {content || <span className="italic text-[var(--color-text-secondary)]">Empty file</span>}
      </pre>
    </section>
  )
}

export function WriteApprovalWindow() {
  useTauriTheme()
  const [proposal, setProposal] = useState<PendingWriteApproval | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadProposal = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setProposal(await writeApprovalBridge.getPendingWriteApproval())
    } catch (reason) {
      setProposal(null)
      setError(safeMessage(reason))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadProposal() }, [loadProposal])

  async function decide(approved: boolean) {
    if (!proposal || busy) return
    setBusy(true)
    setError('')
    try {
      await writeApprovalBridge.resolveWriteApproval(proposal.taskId, proposal.approvalId, approved)
      setNotice(approved ? 'Approved. AI-Worker will apply this file change.' : 'Declined. AI-Worker will not write this file.')
    } catch (reason) {
      setError(safeMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex h-full min-h-0 flex-col bg-[var(--color-bg-dark)] text-[var(--color-text-primary)]">
      <header className="shrink-0 border-b border-[var(--color-border)] px-6 py-4 max-[760px]:px-4">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--color-primary)]">AI-Worker · approval required</p>
        <h1 className="mt-1 text-lg font-semibold tracking-tight">Review file change</h1>
        <p className="mt-1 max-w-3xl text-sm leading-5 text-[var(--color-text-secondary)]">
            AI-Worker can read selected workspace files without prompts. It needs your approval before writing. Approval applies the exact proposed text shown below.
        </p>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5 max-[760px]:px-4">
        <div className="mx-auto flex max-w-4xl flex-col gap-5">
        {loading && <p role="status">Loading write request…</p>}
        {!loading && !proposal && !error && (
          <div className="py-12 text-center">
            <p className="text-base font-medium" role="status">No file change is waiting for approval.</p>
            <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => void loadProposal()}>
              Check again
            </Button>
          </div>
        )}
        {proposal && (
          <>
            <section aria-labelledby="approval-task-heading" className="border-b border-[var(--color-border)] pb-4">
              <h2 id="approval-task-heading" className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">Requested task</h2>
              <p className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap text-sm leading-6">{proposal.taskPrompt}</p>
              {proposal.handoffContext && (
                <dl className="mt-3 grid gap-2 border-t border-[var(--color-border)] pt-3 text-xs">
                  {proposal.handoffContext.sourceAgent && <div><dt className="text-[var(--color-text-secondary)]">Source agent</dt><dd>{proposal.handoffContext.sourceAgent}</dd></div>}
                  {proposal.handoffContext.summary && <div><dt className="text-[var(--color-text-secondary)]">Summary</dt><dd className="whitespace-pre-wrap">{proposal.handoffContext.summary}</dd></div>}
                  {proposal.handoffContext.constraints?.length ? <div><dt className="text-[var(--color-text-secondary)]">Constraints</dt><dd>{proposal.handoffContext.constraints.join(' · ')}</dd></div> : null}
                  {proposal.handoffContext.workingDirectory && <div><dt className="text-[var(--color-text-secondary)]">Working directory</dt><dd className="break-all font-mono">{proposal.handoffContext.workingDirectory}</dd></div>}
                  {proposal.handoffContext.relevantFiles?.length ? <div><dt className="text-[var(--color-text-secondary)]">Relevant files</dt><dd className="break-all font-mono">{proposal.handoffContext.relevantFiles.join(', ')}</dd></div> : null}
                </dl>
              )}
            </section>

            <section aria-labelledby="approval-file-heading" className="rounded-lg bg-[var(--color-card-dark)] px-4 py-3">
              <h2 id="approval-file-heading" className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">File to change</h2>
              <p className="mt-1 break-all font-mono text-xs leading-5">{displayPath(proposal)}</p>
              {proposal.before === null && <p className="mt-2 text-xs text-[var(--color-text-secondary)]">New file · no existing contents</p>}
            </section>

            <div className="grid gap-4 lg:grid-cols-2">
              {proposal.before !== null && <ContentPreview title="Current contents" content={proposal.before} />}
              <ContentPreview title={proposal.before === null ? 'New file contents' : 'Proposed contents'} content={proposal.proposed} />
            </div>

          </>
        )}

        {error && (
          <div className="rounded-lg border border-red-500/40 p-3 text-sm">
            <p role="alert">{error}</p>
            {!proposal && <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => void loadProposal()}>Check again</Button>}
          </div>
        )}
        {notice && <p role="status" aria-live="polite" className="rounded-lg border border-[var(--color-border)] p-3 text-sm">{notice}</p>}
        </div>
      </div>
      {proposal && <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] bg-[var(--color-card-dark)] px-6 py-3 max-[760px]:px-4">
        <p className="max-w-md text-xs text-[var(--color-text-secondary)]">Approval applies exactly the proposed contents above.</p>
        <div className="flex gap-2">
          <Button type="button" variant="danger" onClick={() => void decide(false)} disabled={busy}>{busy ? 'Sending…' : 'Decline'}</Button>
          <Button type="button" onClick={() => void decide(true)} disabled={busy}>{busy ? 'Sending…' : 'Approve change'}</Button>
        </div>
      </footer>}
    </main>
  )
}
