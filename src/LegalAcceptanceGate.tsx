import { useState, useEffect, useCallback, type ReactNode } from 'react'
import { supabase } from './supabaseClient'

interface PendingLegalDoc {
  id: string
  doc_type: 'agb' | 'avv' | 'datenschutz' | 'subprocessors' | string
  version: string
  title: string
  content_md: string
  change_summary: string
  requires_reacceptance: boolean
  effective_from: string
  published_at: string | null
}

interface LegalAcceptanceGateProps {
  session: any
  children: ReactNode
}

function formatDateDe(iso?: string | null): string {
  if (!iso) return 'sofort'
  try {
    return new Intl.DateTimeFormat('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function docTypeBadgeLabel(docType: string): string {
  switch (docType) {
    case 'agb':
      return 'B2B-AGB'
    case 'avv':
      return 'AVV · Art. 28 DSGVO'
    case 'subprocessors':
      return 'Unterauftragsverarbeiter'
    case 'datenschutz':
      return 'Datenschutz'
    default:
      return docType.toUpperCase()
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export default function LegalAcceptanceGate({ session, children }: LegalAcceptanceGateProps) {
  const [checking, setChecking] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [pendingDocs, setPendingDocs] = useState<PendingLegalDoc[]>([])
  const [checkedBox, setCheckedBox] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const userId = session?.user?.id as string | undefined

  const loadPendingDocuments = useCallback(async () => {
    if (!userId) {
      setPendingDocs([])
      setLoadError(null)
      setChecking(false)
      return
    }

    setChecking(true)
    setLoadError(null)
    setErrorMsg(null)
    try {
      const { data, error } = await supabase.rpc('get_my_pending_legal_documents')
      if (error) {
        console.warn('LegalAcceptanceGate: Konnte offene Rechtsdokumente nicht laden:', error.message)
        setPendingDocs([])
        setLoadError(error.message || 'Vertrags- und Datenschutzstatus konnte nicht geladen werden.')
      } else {
        setPendingDocs(Array.isArray(data) ? (data as PendingLegalDoc[]) : [])
      }
    } catch (err: any) {
      console.warn('LegalAcceptanceGate: Unerwarteter Fehler:', err?.message || err)
      setPendingDocs([])
      setLoadError(err?.message || 'Verbindungsfehler bei der Prüfung des Vertragsstatus.')
    } finally {
      setChecking(false)
    }
  }, [userId])

  useEffect(() => {
    loadPendingDocuments()
  }, [loadPendingDocuments])

  // Checkbox beim Wechsel zum nächsten Dokument zurücksetzen
  const currentDoc = pendingDocs[0] ?? null
  useEffect(() => {
    setCheckedBox(false)
    setErrorMsg(null)
  }, [currentDoc?.id])

  const handlePrintCurrentDoc = () => {
    if (!currentDoc || typeof window === 'undefined') return
    // Ohne noopener im Feature-String öffnen, damit Browser kein null-Handle zurückgeben
    const printWin = window.open('', '_blank', 'width=860,height=920')
    if (!printWin) {
      setErrorMsg('Druckfenster wurde vom Browser blockiert. Bitte erlauben Sie Popups für diese Seite und versuchen Sie es erneut.')
      return
    }
    printWin.opener = null

    const html = `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(currentDoc.title)} (Version ${escapeHtml(currentDoc.version)})</title>
  <style>
    body { font-family: Arial, sans-serif; color: #0f172a; line-height: 1.55; margin: 32px; max-width: 820px; }
    h1 { font-size: 20px; margin-bottom: 4px; color: #0b2545; }
    .meta { font-size: 12px; color: #475569; margin-bottom: 20px; border-bottom: 1px solid #cbd5e1; padding-bottom: 10px; }
    pre { white-space: pre-wrap; font-family: inherit; font-size: 13.5px; margin: 0; }
  </style>
</head>
<body>
  <h1>${escapeHtml(currentDoc.title)}</h1>
  <div class="meta">
    Typ: ${escapeHtml(docTypeBadgeLabel(currentDoc.doc_type))} · Version: ${escapeHtml(currentDoc.version)} · Gültig ab: ${escapeHtml(formatDateDe(currentDoc.effective_from))} · Betreiber: Unternehmensberatung Nicolas Luca Afritsch, Am Teich 1, 22941 Delingsdorf
  </div>
  <pre>${escapeHtml(currentDoc.content_md || '')}</pre>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`

    printWin.document.open()
    printWin.document.write(html)
    printWin.document.close()
  }

  const handleAccept = async () => {
    if (!currentDoc || !checkedBox || submitting) return
    setSubmitting(true)
    setErrorMsg(null)

    try {
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : null
      const { error } = await supabase.rpc('accept_sonar_legal_document', {
        p_document_id: currentDoc.id,
        p_user_agent: ua
      })

      if (error) {
        throw new Error(error.message || 'Zustimmung konnte nicht gespeichert werden.')
      }

      setPendingDocs((prev) => prev.filter((doc) => doc.id !== currentDoc.id))
    } catch (err: any) {
      setErrorMsg(err?.message || 'Fehler beim Speichern Ihrer Zustimmung. Bitte erneut versuchen.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleSignOut = async () => {
    await supabase.auth.signOut()
  }

  if (checking) {
    return (
      <div
        role="status"
        aria-live="polite"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#020617',
          color: '#00e5ff',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: '14px',
          fontWeight: 700
        }}
      >
        Prüfe Vertrags- &amp; Datenschutzstatus...
      </div>
    )
  }

  // Fail-Closed-Sperre bei RPC- oder Verbindungsfehlern (kein stiller AGB-/AVV-Bypass)
  if (loadError) {
    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sonar-legal-error-title"
        style={{
          minHeight: '100vh',
          backgroundColor: '#020617',
          color: '#ffffff',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px 16px',
          boxSizing: 'border-box'
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '520px',
            backgroundColor: '#0f172a',
            border: '1px solid #f43f5e',
            borderRadius: '16px',
            boxShadow: '0 24px 50px rgba(0, 0, 0, 0.65)',
            padding: '28px',
            boxSizing: 'border-box'
          }}
        >
          <h1 id="sonar-legal-error-title" style={{ margin: '0 0 10px 0', fontSize: '19px', fontWeight: 800, color: '#ffffff' }}>
            Vertragsstatus konnte nicht geprüft werden
          </h1>
          <p style={{ margin: '0 0 14px 0', fontSize: '13.5px', lineHeight: '1.55', color: '#cbd5e1' }}>
            Aus Sicherheits- und Datenschutzgründen bleibt der Zugang gesperrt, bis der aktuelle AGB- und AVV-Status verifiziert werden konnte.
          </p>
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(244, 63, 94, 0.14)',
              border: '1px solid rgba(244, 63, 94, 0.5)',
              color: '#fda4af',
              fontSize: '12.5px',
              marginBottom: '20px',
              wordBreak: 'break-word'
            }}
          >
            Technischer Hinweis: {loadError}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleSignOut}
              style={{
                background: 'transparent',
                border: '1px solid #334155',
                color: '#94a3b8',
                borderRadius: '8px',
                padding: '10px 14px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Abmelden
            </button>
            <button
              type="button"
              onClick={loadPendingDocuments}
              style={{
                backgroundColor: '#00e5ff',
                color: '#020617',
                border: 'none',
                borderRadius: '8px',
                padding: '11px 18px',
                fontSize: '13.5px',
                fontWeight: 800,
                cursor: 'pointer'
              }}
            >
              Erneut prüfen
            </button>
          </div>
        </div>
      </div>
    )
  }

  // Keine offenen Dokumente (gilt auch immer für Owner Jens & Nico)
  if (!currentDoc) {
    return <>{children}</>
  }

  const remainingCount = pendingDocs.length

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sonar-legal-gate-title"
      style={{
        minHeight: '100vh',
        backgroundColor: '#020617',
        color: '#ffffff',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 16px',
        boxSizing: 'border-box'
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '780px',
          backgroundColor: '#0f172a',
          border: '1px solid #1e293b',
          borderRadius: '16px',
          boxShadow: '0 24px 50px rgba(0, 0, 0, 0.65)',
          padding: '28px',
          boxSizing: 'border-box'
        }}
      >
        {/* Kopfzeile */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
              <span
                style={{
                  backgroundColor: 'rgba(0, 229, 255, 0.14)',
                  border: '1px solid rgba(0, 229, 255, 0.45)',
                  color: '#00e5ff',
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '3px 9px',
                  borderRadius: '999px',
                  letterSpacing: '0.4px'
                }}
              >
                {docTypeBadgeLabel(currentDoc.doc_type)}
              </span>
              <span style={{ fontSize: '12px', color: '#94a3b8', fontWeight: 600 }}>
                Version {currentDoc.version} · Gültig ab {formatDateDe(currentDoc.effective_from)}
              </span>
              {remainingCount > 1 && (
                <span style={{ fontSize: '11.5px', color: '#fbbf24', fontWeight: 700 }}>
                  ({remainingCount} Dokumente offen)
                </span>
              )}
            </div>
            <h1 id="sonar-legal-gate-title" style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#ffffff' }}>
              {currentDoc.title}
            </h1>
          </div>

          <button
            type="button"
            onClick={handlePrintCurrentDoc}
            style={{
              backgroundColor: '#1e293b',
              color: '#e2e8f0',
              border: '1px solid #334155',
              borderRadius: '8px',
              padding: '8px 12px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            Drucken / PDF speichern
          </button>
        </div>

        {/* Änderungs-Zusammenfassung */}
        {currentDoc.change_summary && (
          <div
            style={{
              backgroundColor: 'rgba(2, 132, 199, 0.12)',
              borderLeft: '4px solid #38bdf8',
              borderRadius: '6px',
              padding: '10px 14px',
              marginBottom: '16px',
              fontSize: '13px',
              color: '#e0f2fe',
              lineHeight: '1.5'
            }}
          >
            <strong style={{ color: '#7dd3fc' }}>Änderungshinweis: </strong>
            {currentDoc.change_summary}
          </div>
        )}

        {/* Scrollbarer Dokument-Text */}
        <div
          tabIndex={0}
          aria-label="Vertragstext"
          style={{
            backgroundColor: '#020617',
            border: '1px solid #334155',
            borderRadius: '10px',
            padding: '16px 18px',
            maxHeight: '340px',
            overflowY: 'auto',
            whiteSpace: 'pre-wrap',
            fontSize: '13.5px',
            lineHeight: '1.6',
            color: '#e2e8f0',
            marginBottom: '18px'
          }}
        >
          {currentDoc.content_md}
        </div>

        {/* Click-Wrap Checkbox */}
        <label
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px',
            padding: '12px 14px',
            backgroundColor: 'rgba(15, 23, 42, 0.9)',
            border: checkedBox ? '1.5px solid #10b981' : '1px solid #475569',
            borderRadius: '10px',
            cursor: 'pointer',
            marginBottom: '16px',
            fontSize: '13.5px',
            color: '#f8fafc',
            lineHeight: '1.45'
          }}
        >
          <input
            type="checkbox"
            checked={checkedBox}
            onChange={(e) => setCheckedBox(e.target.checked)}
            style={{ width: '18px', height: '18px', marginTop: '2px', accentColor: '#10b981', cursor: 'pointer' }}
          />
          <span>
            Ich habe <strong>{currentDoc.title} (Version {currentDoc.version})</strong> zur Kenntnis genommen und akzeptiere die Regelungen elektronisch für mein Unternehmen (kein Papier-Ausdruck erforderlich; Zeitstempel &amp; Version werden revisionssicher protokolliert).
          </span>
        </label>

        {errorMsg && (
          <div
            role="alert"
            aria-live="assertive"
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(244, 63, 94, 0.14)',
              border: '1px solid #f43f5e',
              color: '#fda4af',
              fontSize: '13px',
              marginBottom: '14px'
            }}
          >
            {errorMsg}
          </div>
        )}

        {/* Aktionsleiste */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleSignOut}
            style={{
              background: 'transparent',
              border: '1px solid #334155',
              color: '#94a3b8',
              borderRadius: '8px',
              padding: '10px 14px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            Abmelden
          </button>

          <button
            type="button"
            disabled={!checkedBox || submitting}
            onClick={handleAccept}
            style={{
              backgroundColor: checkedBox ? '#10b981' : '#334155',
              color: checkedBox ? '#020617' : '#94a3b8',
              border: 'none',
              borderRadius: '8px',
              padding: '12px 20px',
              fontSize: '14px',
              fontWeight: 800,
              cursor: checkedBox && !submitting ? 'pointer' : 'not-allowed',
              opacity: submitting ? 0.7 : 1
            }}
          >
            {submitting
              ? 'Speichere Zustimmung...'
              : remainingCount > 1
                ? 'Zustimmen & nächstes Dokument anzeigen'
                : 'Verbindlich zustimmen & ins Cockpit starten'}
          </button>
        </div>
      </div>
    </div>
  )
}
