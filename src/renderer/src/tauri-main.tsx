import React from 'react'
import ReactDOM from 'react-dom/client'
import { ErrorBoundary } from './components/ErrorBoundary'
import './index.css'

const surface = new URLSearchParams(window.location.search).get('surface')
const root = ReactDOM.createRoot(document.getElementById('root')!)
const loadSurface = surface === 'write-approval'
  ? import('./WriteApprovalWindow').then(({ WriteApprovalWindow }) => WriteApprovalWindow)
  : surface === 'task-activity'
    ? import('./TaskActivityWindow').then(({ TaskActivityWindow }) => TaskActivityWindow)
    : import('./LocalApp').then(({ LocalApp }) => LocalApp)

function startupFailure(error: unknown) {
  const details = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  console.error('AI-Worker failed to load its interface:', error)
  root.render(
    <main role="alert" className="flex min-h-screen flex-col justify-center gap-4 bg-slate-950 p-8 text-slate-100">
      <h1 className="text-2xl font-semibold">AI-Worker couldn’t start</h1>
      <p className="max-w-2xl text-slate-300">The app interface failed to load. Retry opening the app; if this keeps happening, share this error with support.</p>
      <pre className="max-h-64 max-w-4xl overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/30 p-4 text-sm text-red-200">{details}</pre>
      <button className="w-fit rounded-md bg-slate-100 px-4 py-2 font-medium text-slate-950" onClick={() => window.location.reload()}>Retry</button>
    </main>,
  )
}

root.render(<main className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">Starting AI-Worker…</main>)
void loadSurface.then((Surface) => {
  root.render(<React.StrictMode><ErrorBoundary><Surface /></ErrorBoundary></React.StrictMode>)
}).catch(startupFailure)
