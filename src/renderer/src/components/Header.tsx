import React, { useState } from 'react'
import { Wifi, WifiOff, User as UserIcon, LogOut, MessageCircle } from 'lucide-react'
import { useAuthStore } from '../stores/authStore'
import { AuthModal } from './AuthModal'
import { FEATURE_FLAGS } from '../lib/constants'
import { useWhatsAppStore } from '../stores/whatsappStore'
import { Button } from './primitives/Button'
import { StatusDot } from './primitives/StatusDot'
import { useSettingsStore } from '../stores/settingsStore'

interface HeaderProps {
    status: { provider: string | null; available: boolean }
}

export function Header({ status }: HeaderProps) {
    const [isAuthModalOpen, setIsAuthModalOpen] = useState(false)
    const { user, signOut } = useAuthStore()
    const { connectionState, whatsappEnabled, openDialog } = useWhatsAppStore()
    const privacyMode = useSettingsStore((s) => s.privacyMode)
    const connectedMode = privacyMode === 'connected'
    const isWhatsAppConnected = connectionState.status === 'connected'

    return (
        <header className="min-h-[var(--space-12)] flex items-center justify-between gap-2 px-3 sm:px-[var(--space-4)] border-b border-[var(--color-border)] flex-shrink-0">
            <div className="flex items-center gap-4">
                {/* User Auth Section */}
                {FEATURE_FLAGS.AUTH_ENABLED && connectedMode && (
                    <>
                        {user ? (
                            <div className="flex items-center gap-3">
                                <div className="flex items-center gap-2 text-[var(--text-sm)] text-[var(--color-text-primary)]">
                                    <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-[var(--color-brand-teal)] to-[var(--color-primary)] flex items-center justify-center text-[10px] font-[var(--font-weight-bold)] text-[var(--color-text-inverse)] uppercase">
                                        {user.displayName ? user.displayName[0] : user.email?.[0] || 'U'}
                                    </div>
                                    <span className="hidden sm:inline">{user.displayName || user.email?.split('@')[0]}</span>
                                </div>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => signOut()}
                                    className="p-1.5 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
                                    title="Sign Out"
                                >
                                    <LogOut size={14} />
                                </Button>
                            </div>
                        ) : (
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setIsAuthModalOpen(true)}
                                className="text-[var(--color-brand-teal)] hover:bg-[var(--color-brand-teal)]/10"
                            >
                                <UserIcon size={14} />
                                <span>Sign In</span>
                            </Button>
                        )}
                        <AuthModal isOpen={isAuthModalOpen} onClose={() => setIsAuthModalOpen(false)} />
                    </>
                )}
            </div>

            <div className="text-[10px] uppercase tracking-widest text-[var(--color-text-dim)] flex items-center gap-2 min-w-0">
                <StatusDot variant={status.available ? 'success' : 'warning'} size="sm" animated={status.available} />
                <span className="hidden sm:inline">{connectedMode ? 'connected mode' : 'local-only'}</span>

                {/* WhatsApp status indicator */}
                {connectedMode && isWhatsAppConnected && (
                    <button
                        id="header-whatsapp-status"
                        onClick={openDialog}
                        className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#25D366]/15 hover:bg-[#25D366]/25 transition-colors cursor-pointer"
                        title="WhatsApp connected — click to manage"
                    >
                        <MessageCircle size={10} className="text-[#25D366]" />
                        <span className="text-[#25D366] text-[9px] font-bold tracking-widest">
                            {whatsappEnabled ? 'WHATSAPP ON' : 'WHATSAPP'}
                        </span>
                        <span className="w-1 h-1 rounded-full bg-[#25D366] animate-pulse" />
                    </button>
                )}
            </div>

            {/* LLM Status */}
            <div className={`flex items-center gap-1.5 text-[10px] font-[var(--font-weight-medium)] min-w-0 ${status.available ? 'text-[var(--color-success)]' : 'text-[var(--color-warning)]'
                }`}>
                <span className="hidden min-[420px]:inline-flex">{status.available ? <Wifi size={12} /> : <WifiOff size={12} />}</span>
                <span className="truncate uppercase tracking-wide">
                    {status.available ? (status.provider || 'Ready') : (connectedMode ? 'No LLM' : 'Local model setup needed')}
                </span>
            </div>
        </header>
    )
}
