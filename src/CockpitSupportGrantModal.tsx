// src/CockpitSupportGrantModal.tsx
// Stufe 6.1b-2: 60-Minuten-Support-Freigabe (Zero-Standing-Access / Break-Glass) fuer SONAR_COCKPIT

import { useState, useEffect } from 'react'
import { supabase } from './supabaseClient'

export interface SupportGrantState {
  active?: boolean
  grant_id?: string | null
  organ?: string
  reason?: string | null
  granted_at?: string | null
  expires_at?: string | null
  access_count?: number
  last_accessed_at?: string | null
  last_accessed_by_email?: string | null
}

interface CockpitSupportGrantModalProps {
  open: boolean
  onClose: () => void
  grant: SupportGrantState | null | undefined
  actorEmail: string
  onChanged: () => Promise<void> | void
}

function formatRemaining(expiresAt?: string | null): string {
  if (!expiresAt) return ''
  const diffMs = new Date(expiresAt).getTime() - Date.now()
  if (diffMs <= 0) return 'abgelaufen'
  const totalSec = Math.floor(diffMs / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins} Min. ${String(secs).padStart(2, '0')} Sek.`
}

export default function CockpitSupportGrantModal({
  open,
  onClose,
  grant,
  actorEmail,
  onChanged,
}: CockpitSupportGrantModalProps) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [remainingText, setRemainingText] = useState('')

  const isActive = Boolean(
    grant?.active && grant?.expires_at && new Date(grant.expires_at).getTime() > Date.now()
  )

  // Live-Countdown aktualisieren, solange das Modal offen und die Freigabe aktiv ist
  useEffect(() => {
    if (!open || !isActive) {
      setRemainingText('')
      return
    }
    const update = () => setRemainingText(formatRemaining(grant?.expires_at))
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [open, isActive, grant?.expires_at])

  if (!open) return null

  const handleToggle = async (enable: boolean) => {
    setBusy(true)
    setErrorMsg(null)
    try {
      const { error } = await supabase.rpc('toggle_my_support_access_grant', {
        p_organ: 'cockpit',
        p_enable: enable,
        p_reason: enable ? reason.trim() || null : 'Vom Mandanten vorzeitig beendet',
        p_duration_minutes: 60,
      })
      if (error) throw error
      if (enable) setReason('')
      await onChanged()
    } catch (err: unknown) {
      const msg =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message?: unknown }).message || 'Aktion fehlgeschlagen.')
          : 'Aktion fehlgeschlagen.'
      setErrorMsg(msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="60-Minuten-Support-Freigabe"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 11100,
        background: 'rgba(2, 6, 23, 0.84)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        fontFamily: 'system-ui, sans-serif',
      }}
    >
      <div
        style={{
          maxWidth: '560px',
          width: '100%',
          background: '#0f172a',
          border: isActive ? '1px solid #f59e0b' : '1px solid #334155',
          borderTop: isActive ? '4px solid #f59e0b' : '4px solid #10b981',
          borderRadius: '16px',
          padding: '24px',
          color: '#ffffff',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '12px' }}>
          <h2 style={{ margin: 0, fontSize: '18px', color: '#ffffff' }}>
            🔑 60-Minuten-Support-Freigabe (Zero-Standing-Access)
          </h2>
          <button
            type="button"
            aria-label="Schließen"
            onClick={onClose}
            style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '18px', cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>

        <div style={{ marginBottom: '14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
          <span style={{ fontSize: '12.5px', color: '#94a3b8' }}>
            Konto: <strong style={{ color: '#e2e8f0' }}>{actorEmail}</strong>
          </span>
          <span
            style={{
              padding: '4px 10px',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: 700,
              background: isActive ? 'rgba(245, 158, 11, 0.18)' : 'rgba(16, 185, 129, 0.16)',
              color: isActive ? '#fde68a' : '#6ee7b7',
              border: isActive ? '1px solid rgba(245, 158, 11, 0.5)' : '1px solid rgba(16, 185, 129, 0.45)',
            }}
          >
            {isActive ? `🔓 Offen (${remainingText})` : '🔒 Gesperrt (Privat)'}
          </span>
        </div>

        <p style={{ margin: '0 0 16px 0', fontSize: '13.5px', color: '#cbd5e1', lineHeight: 1.55 }}>
          Schutz nach § 203 StGB &amp; Art. 28/32 DSGVO: Ohne diesen Schalter sieht der SONAR-Support
          ausschließlich technische Tarif-Metadaten – niemals Ihre Akten, Mandanten oder E-Mails.
          Nach Aktivierung ist ein protokollierter Einblick exakt 60 Minuten lang möglich.
        </p>

        {errorMsg && (
          <div
            role="alert"
            style={{
              padding: '10px',
              borderRadius: '8px',
              background: 'rgba(244, 63, 94, 0.16)',
              border: '1px solid #f43f5e',
              color: '#fda4af',
              fontSize: '13px',
              marginBottom: '14px',
            }}
          >
            {errorMsg}
          </div>
        )}

        {isActive ? (
          <div
            style={{
              background: '#020617',
              border: '1px solid #334155',
              borderRadius: '10px',
              padding: '14px',
              marginBottom: '16px',
              fontSize: '13px',
              color: '#e2e8f0',
              lineHeight: 1.6,
            }}
          >
            <div>
              <strong>Gültig bis:</strong>{' '}
              {grant?.expires_at ? new Date(grant.expires_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '—'} Uhr
            </div>
            {grant?.reason && (
              <div>
                <strong>Ihr Hinweis:</strong> {grant.reason}
              </div>
            )}
            <div>
              <strong>Protokollierte Support-Zugriffe:</strong> {grant?.access_count ?? 0}
              {grant?.last_accessed_at && (
                <span style={{ color: '#94a3b8' }}>
                  {' '}
                  (zuletzt {new Date(grant.last_accessed_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr)
                </span>
              )}
            </div>
          </div>
        ) : (
          <div style={{ marginBottom: '16px' }}>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Optionaler Hinweis (z. B. Rückfrage zu Akte oder E-Mail-Eingang)..."
              maxLength={180}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '11px 12px',
                borderRadius: '8px',
                background: '#020617',
                color: '#ffffff',
                border: '1px solid #475569',
                fontSize: '13.5px',
              }}
            />
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '10px 16px',
              borderRadius: '8px',
              background: '#1e293b',
              color: '#cbd5e1',
              border: '1px solid #475569',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Schließen
          </button>

          {isActive ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleToggle(false)}
              style={{
                padding: '10px 16px',
                borderRadius: '8px',
                background: '#dc2626',
                color: '#ffffff',
                border: 'none',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {busy ? 'Sperre...' : '🔒 Freigabe sofort sperren'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleToggle(true)}
              style={{
                padding: '10px 16px',
                borderRadius: '8px',
                background: '#f59e0b',
                color: '#020617',
                border: 'none',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {busy ? 'Aktiviere...' : '🔑 Für 60 Min. öffnen'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}