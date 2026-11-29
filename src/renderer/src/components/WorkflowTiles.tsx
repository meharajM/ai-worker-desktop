import React from 'react'
import {
    Search,
    ShoppingCart,
    Code,
    FileText,
    Layers,
    Database,
    Globe,
    Zap,
    ChevronRight
} from 'lucide-react'
import templatesData from '../assets/workflow-templates.json'

interface WorkflowTemplate {
    id: string
    title: string
    description: string
    prompt: string
    iconName: string
}

const ICON_MAP: Record<string, React.ReactNode> = {
    ShoppingCart: <ShoppingCart size={20} />,
    Search: <Search size={20} />,
    Code: <Code size={20} />,
    FileText: <FileText size={20} />,
    Layers: <Layers size={20} />,
    Database: <Database size={20} />,
    Globe: <Globe size={20} />,
    Zap: <Zap size={20} />
}

export function WorkflowTiles() {
    const handleTileClick = (prompt: string) => {
        const event = new CustomEvent('populate-chat-input', { detail: { prompt} })
        window.dispatchEvent(event)
    }

    const templates = templatesData as WorkflowTemplate[]

    const renderTemplates = (items: WorkflowTemplate[]) => items.map((template) => (
        <button key={template.id} type="button" onClick={() => handleTileClick(template.prompt)}
            className="group flex min-w-0 items-center gap-3 rounded-lg border border-[var(--color-border)] px-3 py-3 text-left transition-colors hover:bg-[var(--color-card-dark)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]">
            <span className="shrink-0 text-[var(--color-text-muted)] group-hover:text-[var(--color-primary)]">
                {ICON_MAP[template.iconName] || <Zap size={18} />}
            </span>
            <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-[var(--color-text-primary)]">{template.title}</span>
                <span className="mt-0.5 block line-clamp-1 text-xs text-[var(--color-text-muted)]">{template.description}</span>
            </span>
            <ChevronRight size={15} aria-hidden="true" className="shrink-0 text-[var(--color-text-dim)]" />
        </button>
    ))

    return (
        <section aria-label="Handoff templates" className="mt-7 w-full">
            <h2 className="mb-2 text-xs font-medium text-[var(--color-text-muted)]">Common tasks</h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{renderTemplates(templates.slice(0, 4))}</div>
            {templates.length > 4 && <details className="mt-3">
                <summary className="w-fit cursor-pointer rounded px-1 py-1 text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]">
                    More templates
                </summary>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">{renderTemplates(templates.slice(4))}</div>
            </details>}
        </section>
    )
}
