// src/CockpitSupportGrantModal.tsx
// Stufe 6.1b-2 + Stufe 6.4b: 60-Minuten-Support-Freigabe (Zero-Standing-Access / Break-Glass)
// im ruhigen Papier-Weiß- & 3-Farben-System (0 Emojis)

import { useState, useEffect } from 'react'
import { supabase } from './supabaseClient'
// @ts-ignore
import Icon from './Icon'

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

const C = {
  cardBg: '#FDFCF9', inputBg: '#F9F8F4', border: '#D5D9E0', inputBorder: '#CBD5E1',
  textMain: '#0B1329', textMuted: '#475569', blue: '#0F3D6E', softBlue: '#EBF4FC', softBlueBorder: '#B8D4EE',
  orange: '#C2410C', softOrange: '#FFF7ED', orangeBorder: '#FDBA74',
  red: '#DC2626', softRed: '#FEF2F2', redBorder: '#FCA5A5', redText: '#991B1B',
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
        background: 'rgba(11, 19, 41, 0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
      }}
    >
      <div
        style={{
          maxWidth: '560px',
          width: '100%',
          background: C.cardBg,
          border: `1px solid ${isActive ? C.orangeBorder : C.border}`,
          borderTop: `4px solid ${isActive ? C.orange : C.blue}`,
          borderRadius: '14px',
          padding: '24px',
          color: C.textMain,
          boxShadow: '0 20px 50px rgba(11, 19, 41, 0.25)',
          textAlign: 'left',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '12px' }}>
          <h2 style={{ margin: 0, fontSize: '17.5px', fontWeight: 800, color: isActive ? C.orange : C.blue, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Icon name="shield" size={20} style={{ flexShrink: 0 }} />
            <span>60-Minuten-Support-Freigabe (Zero-Standing-Access)</span>
          </h2>
          <button
            type="button"
            aria-label="Schließen"
            onClick={onClose}
            style={{ background: C.cardBg, border: `1px solid ${C.border}`, borderRadius: '6px', color: C.textMuted, padding: '4px 8px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
          >
            <Icon name="x" size={16} />
          </button>
        </div>

        <div style={{ marginBottom: '14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
          <span style={{ fontSize: '12.5px', color: C.textMuted }}>
            Konto: <strong style={{ color: C.textMain }}>{actorEmail}</strong>
          </span>
          <span
            style={{
              padding: '4px 10px',
              borderRadius: '999px',
              fontSize: '12px',
              fontWeight: 800,
              background: isActive ? C.softOrange : C.softBlue,
              color: isActive ? C.orange : C.blue,
              border: `1px solid ${isActive ? C.orangeBorder : C.softBlueBorder}`,
            }}
          >
            {isActive ? `Offen (${remainingText})` : 'Gesperrt (Privat)'}
          </span>
        </div>

        <p style={{ margin: '0 0 16px 0', fontSize: '13.5px', color: C.textMuted, lineHeight: 1.55 }}>
          Schutz nach § 203 StGB &amp; Art. 28/32 DSGVO: Ohne diesen Schalter sieht der SONAR-Support
          ausschließlich technische Tarif-Metadaten – niemals Ihre Akten, Mandanten oder E-Mails.
          Nach Aktivierung ist ein protokollierter Einblick exakt 60 Minuten lang möglich.
        </p>

        {errorMsg && (
          <div
            role="alert"
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              background: C.softRed,
              border: `1px solid ${C.redBorder}`,
              color: C.redText,
              fontSize: '13px',
              fontWeight: 600,
              marginBottom: '14px',
            }}
          >
            {errorMsg}
          </div>
        )}

        {isActive ? (
          <div
            style={{
              background: C.inputBg,
              border: `1px solid ${C.orangeBorder}`,
              borderRadius: '10px',
              padding: '14px',
              marginBottom: '16px',
              fontSize: '13px',
              color: C.textMain,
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
                <span style={{ color: C.textMuted }}>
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
                background: C.inputBg,
                color: C.textMain,
                border: `1px solid ${C.inputBorder}`,
                fontSize: '13.5px',
                outline: 'none',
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
              background: C.cardBg,
              color: C.textMain,
              border: `1px solid ${C.border}`,
              fontWeight: 700,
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
                background: C.red,
                color: '#ffffff',
                border: 'none',
                fontWeight: 800,
                cursor: busy ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Icon name="x" size={14} />
              <span>{busy ? 'Sperre...' : 'Freigabe sofort sperren'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleToggle(true)}
              style={{
                padding: '10px 16px',
                borderRadius: '8px',
                background: C.orange,
                color: '#FFFFFF',
                border: 'none',
                fontWeight: 800,
                cursor: busy ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Icon name="shield" size={14} />
              <span>{busy ? 'Aktiviere...' : 'Für 60 Min. öffnen'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
