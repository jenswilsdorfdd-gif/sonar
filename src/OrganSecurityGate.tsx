// src/OrganSecurityGate.tsx
// Stufe 6.2d Paket 4 + Stufe 6.1b-2: DEFCON-Wartungsmaske, Quarantäne-Schutz, HQ-Pflicht-2FA, optionale SaaS-2FA & 60-Min.-Support-Freigabe

import { useState, useEffect, useCallback, type FormEvent, type ReactNode } from 'react'
import { supabase } from './supabaseClient'
import CockpitSupportGrantModal, { type SupportGrantState } from './CockpitSupportGrantModal'

interface GateStateResponse {
  is_locked_down?: boolean
  lockdown_notice?: string | null
  is_protected_owner?: boolean
  is_hq_member?: boolean
  is_quarantined?: boolean
  quarantine_reason?: string | null
  jwt_aal?: string
  device_trusted?: boolean
  device_trusted_until?: string | null
  support_grant?: SupportGrantState | null
}

interface TotpFactorItem {
  id: string
  friendly_name?: string
  status: string
}

export interface OrganSecurityGateProps {
  session: any
  children: ReactNode
}

const PAID_SAAS_TIERS = new Set(['bronze', 'silber', 'gold', 'enterprise'])

export async function computeCockpitDeviceHash(): Promise<string> {
  let seed = ''
  try {
    seed = localStorage.getItem('sonar_device_id_v1') || ''
    if (!seed) {
      seed =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      localStorage.setItem('sonar_device_id_v1', seed)
    }
  } catch {
    seed = `${Date.now()}-fallback`
  }
  const raw = `${seed}|${typeof navigator !== 'undefined' ? navigator.userAgent : 'browser'}`
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  }
  return `dev_${seed.replace(/[^a-zA-Z0-9]/g, '')}_fallback123456`
}

function getErrMsg(err: unknown, fallback: string): string {
  return err && typeof err === 'object' && 'message' in err
    ? String((err as { message?: unknown }).message || fallback)
    : fallback
}

export default function OrganSecurityGate({ session, children }: OrganSecurityGateProps) {
  const actorEmail = String(session?.user?.email || '').trim().toLowerCase()
  const actorUid = String(session?.user?.id || '').trim()

  const [checking, setChecking] = useState(true)
  const [gate, setGate] = useState<GateStateResponse>({})
  const [verifiedFactors, setVerifiedFactors] = useState<TotpFactorItem[]>([])
  const [currentAal, setCurrentAal] = useState<string>('aal1')
  const [sessionUnlocked, setSessionUnlocked] = useState(false)
  const [isPaidSaasTenant, setIsPaidSaasTenant] = useState(false)

  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [trustDevice, setTrustDevice] = useState(true)

  const [enrollFactorId, setEnrollFactorId] = useState<string | null>(null)
  const [enrollQrSrc, setEnrollQrSrc] = useState<string | null>(null)
  const [enrollSecret, setEnrollSecret] = useState<string | null>(null)

  const [showOptInModal, setShowOptInModal] = useState(false)
  const [showSupportModal, setShowSupportModal] = useState(false)
  const [hideSaasBar, setHideSaasBar] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('sonar_hide_2fa_bar') === '1'
    } catch {
      return false
    }
  })

  const evaluateGate = useCallback(
    async (silent = false) => {
      if (!silent) setChecking(true)
      try {
        const hash = await computeCockpitDeviceHash()
        const [gateRes, factorsRes, aalRes, quotaRes] = await Promise.all([
          supabase.rpc('get_my_security_gate_state', {
            p_device_hash: hash,
            p_organ: 'cockpit',
          }),
          supabase.auth.mfa.listFactors(),
          supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
          actorUid
            ? supabase
                .from('tenant_quotas')
                .select('tier_id, is_unlimited')
                .eq('user_id', actorUid)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
        ])

        if (!gateRes.error && gateRes.data) {
          setGate(gateRes.data as GateStateResponse)
        }
        const totpList = (!factorsRes.error && factorsRes.data?.totp
          ? factorsRes.data.totp
          : []) as TotpFactorItem[]
        setVerifiedFactors(totpList.filter((f) => f.status === 'verified'))

        if (!aalRes.error && aalRes.data?.currentLevel) {
          setCurrentAal(aalRes.data.currentLevel)
        }

        const tier = String((quotaRes.data as { tier_id?: string } | null)?.tier_id || '').toLowerCase()
        setIsPaidSaasTenant(PAID_SAAS_TIERS.has(tier))
      } catch (err: unknown) {
        if (!silent) setErrorMsg(getErrMsg(err, 'Sicherheitsstatus konnte nicht geprüft werden.'))
      } finally {
        if (!silent) setChecking(false)
      }
    },
    [actorUid]
  )

  useEffect(() => {
    evaluateGate(false)
    const onFocus = () => {
      if (document.visibilityState === 'visible') evaluateGate(true)
    }
    const onOpenSupport = () => setShowSupportModal(true)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') evaluateGate(true)
    }, 45000)
    window.addEventListener('focus', onFocus)
    window.addEventListener('sonar-open-support-grant', onOpenSupport)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('sonar-open-support-grant', onOpenSupport)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [evaluateGate])

  const handleLogout = async () => {
    await supabase.auth.signOut()
  }

  const handleStartEnroll = async () => {
    setBusy(true)
    setErrorMsg(null)
    try {
      const existing = await supabase.auth.mfa.listFactors()
      const unverified = (existing.data?.totp || []).filter((f) => f.status !== 'verified')
      for (const old of unverified) {
        await supabase.auth.mfa.unenroll({ factorId: old.id })
      }
      const stamp = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `SONAR Cockpit (${new Date().toLocaleDateString('de-DE')} ${stamp})`,
      })
      if (error) throw error

      const qrRaw = String(data?.totp?.qr_code || '')
      const qrSrc = qrRaw.startsWith('data:')
        ? qrRaw
        : `data:image/svg+xml;utf-8,${encodeURIComponent(qrRaw)}`

      setEnrollFactorId(data?.id || null)
      setEnrollQrSrc(qrSrc)
      setEnrollSecret(data?.totp?.secret || null)
      setCode('')
    } catch (err: unknown) {
      setErrorMsg(getErrMsg(err, '2FA-Einrichtung konnte nicht gestartet werden.'))
    } finally {
      setBusy(false)
    }
  }

  const handleVerifyCode = async (e: FormEvent, targetFactorId: string, closeModalOnSuccess = false) => {
    e.preventDefault()
    if (!targetFactorId || code.trim().length < 6) return
    setBusy(true)
    setErrorMsg(null)
    try {
      const { data: chal, error: chalErr } = await supabase.auth.mfa.challenge({ factorId: targetFactorId })
      if (chalErr || !chal?.id) throw chalErr || new Error('2FA-Challenge fehlgeschlagen.')

      const { error: verErr } = await supabase.auth.mfa.verify({
        factorId: targetFactorId,
        challengeId: chal.id,
        code: code.trim(),
      })

      if (verErr) {
        const anom = await supabase.rpc('report_security_activity_and_check_anomaly', {
          p_organ: 'cockpit',
          p_activity_type: 'failed_2fa',
          p_units: 1,
          p_details: { factor_id: targetFactorId },
        })
        if ((anom.data as { quarantine_triggered?: boolean } | null)?.quarantine_triggered) {
          await supabase.functions.invoke('sonar-security-guard', {
            body: { action: 'sync_auto_quarantine_ban' },
          })
          await evaluateGate(false)
        }
        throw verErr
      }

      if (trustDevice) {
        const hash = await computeCockpitDeviceHash()
        await supabase.rpc('register_my_trusted_device', {
          p_device_hash: hash,
          p_device_label: 'SONAR Cockpit Arbeitsgerät (30 Tage)',
          p_days: 30,
        })
      }

      setCode('')
      setEnrollFactorId(null)
      setEnrollQrSrc(null)
      setEnrollSecret(null)
      setCurrentAal('aal2')
      setSessionUnlocked(true)
      if (closeModalOnSuccess) setShowOptInModal(false)
      await evaluateGate(true)
    } catch (err: unknown) {
      setErrorMsg(getErrMsg(err, '6-stelliger Sicherheitscode ungültig.'))
    } finally {
      setBusy(false)
    }
  }

  const handleDisableOptional2fa = async () => {
    if (!verifiedFactors[0] || gate.is_hq_member) return
    setBusy(true)
    setErrorMsg(null)
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: verifiedFactors[0].id })
      if (error) throw error
      setSessionUnlocked(false)
      setShowOptInModal(false)
      await evaluateGate(true)
    } catch (err: unknown) {
      setErrorMsg(
        getErrMsg(err, 'Zum Deaktivieren bitte zuerst einmalig den aktuellen 6-stelligen 2FA-Code bestätigen.')
      )
    } finally {
      setBusy(false)
    }
  }

  if (checking) {
    return (
      <div style={{ minHeight: '100vh', background: '#020617', color: '#94a3b8', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'monospace' }}>
        Prüfe Sicherheits- &amp; Sitzungsstatus...
      </div>
    )
  }

  if (gate.is_quarantined && !gate.is_protected_owner) {
    return (
      <div style={{ minHeight: '100vh', background: '#020617', color: '#ffffff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: 'system-ui, sans-serif' }}>
        <div role="alert" style={{ maxWidth: '500px', width: '100%', background: '#0f172a', border: '1px solid rgba(245,158,11,0.5)', borderTop: '4px solid #f59e0b', borderRadius: '16px', padding: '30px', textAlign: 'center' }}>
          <h1 style={{ margin: '0 0 12px 0', fontSize: '21px', color: '#fde68a' }}>🔒 Zugang vorübergehend sicherheitsisoliert</h1>
          <p style={{ color: '#cbd5e1', fontSize: '14.5px', lineHeight: 1.6, marginBottom: '22px' }}>
            {gate.quarantine_reason || 'Ihr Zugang wurde zum Schutz Ihrer Mandantendaten vorübergehend sicherheitsisoliert. Bitte wenden Sie sich an den SONAR Support.'}
          </p>
          <button type="button" onClick={handleLogout} style={{ padding: '10px 18px', borderRadius: '8px', background: '#1e293b', color: '#ffffff', border: '1px solid #475569', cursor: 'pointer', fontWeight: 700 }}>
            Abmelden
          </button>
        </div>
      </div>
    )
  }

  if (gate.is_locked_down && !gate.is_protected_owner) {
    return (
      <div style={{ minHeight: '100vh', background: '#020617', color: '#ffffff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: 'system-ui, sans-serif' }}>
        <div role="status" style={{ maxWidth: '520px', width: '100%', background: '#0f172a', border: '1px solid rgba(56,189,248,0.4)', borderTop: '4px solid #38bdf8', borderRadius: '16px', padding: '30px', textAlign: 'center' }}>
          <h1 style={{ margin: '0 0 12px 0', fontSize: '21px', color: '#7dd3fc' }}>🛡️ Sicherheits-Wartungsfenster aktiv</h1>
          <p style={{ color: '#e2e8f0', fontSize: '14.5px', lineHeight: 1.6, marginBottom: '22px' }}>
            {gate.lockdown_notice || 'Vorübergehendes Sicherheits-Wartungsfenster aktiv. Ihre Akten, Dokumente und eingehenden Fristnachrichten sind vollständig geschützt.'}
          </p>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => evaluateGate(false)} style={{ padding: '10px 18px', borderRadius: '8px', background: '#0284c7', color: '#ffffff', border: 'none', cursor: 'pointer', fontWeight: 700 }}>
              ↻ Status erneut prüfen
            </button>
            <button type="button" onClick={handleLogout} style={{ padding: '10px 18px', borderRadius: '8px', background: '#1e293b', color: '#cbd5e1', border: '1px solid #475569', cursor: 'pointer', fontWeight: 600 }}>
              Abmelden
            </button>
          </div>
        </div>
      </div>
    )
  }

  const hasTotp = verifiedFactors.length > 0
  const isAal2 = currentAal === 'aal2' || gate.jwt_aal === 'aal2' || sessionUnlocked
  const trustedBypassAllowed = Boolean(gate.device_trusted && !gate.is_locked_down)
  const supportGrantActive = Boolean(
    gate.support_grant?.active &&
      gate.support_grant?.expires_at &&
      new Date(gate.support_grant.expires_at).getTime() > Date.now()
  )

  if (gate.is_hq_member && !hasTotp) {
    return (
      <div style={{ minHeight: '100vh', background: '#020617', color: '#ffffff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ maxWidth: '470px', width: '100%', background: '#0f172a', border: '1px solid rgba(0,229,255,0.4)', borderTop: '4px solid #00e5ff', borderRadius: '16px', padding: '28px' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#00e5ff', letterSpacing: '0.08em' }}>SONAR HQ • PFLICHT-2FA</div>
          <h1 style={{ margin: '6px 0 10px 0', fontSize: '20px', color: '#ffffff' }}>🔐 Authenticator-App verbinden</h1>
          <p style={{ margin: '0 0 16px 0', fontSize: '13.5px', color: '#cbd5e1', lineHeight: 1.55 }}>
            Für den HQ-Zugang (<strong>{actorEmail}</strong>) ist 2-Faktor-Schutz verpflichtend (inkl. 30-Tage-Gerätevertrauen).
          </p>
          {errorMsg && <div role="alert" style={{ padding: '10px', borderRadius: '8px', background: 'rgba(244,63,94,0.16)', border: '1px solid #f43f5e', color: '#fda4af', fontSize: '13px', marginBottom: '14px' }}>{errorMsg}</div>}
          {!enrollFactorId || !enrollQrSrc ? (
            <div style={{ display: 'flex', gap: '10px' }}>
              <button type="button" disabled={busy} onClick={handleStartEnroll} style={{ flex: 1, padding: '12px', borderRadius: '8px', background: '#00e5ff', color: '#020617', border: 'none', fontWeight: 800, cursor: 'pointer' }}>
                {busy ? 'Erzeuge QR-Code...' : 'QR-Code anzeigen'}
              </button>
              <button type="button" onClick={handleLogout} style={{ padding: '12px 14px', borderRadius: '8px', background: '#1e293b', color: '#cbd5e1', border: '1px solid #475569', cursor: 'pointer' }}>Logout</button>
            </div>
          ) : (
            <form onSubmit={(e) => handleVerifyCode(e, enrollFactorId)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', background: '#020617', padding: '12px', borderRadius: '10px' }}>
                <img src={enrollQrSrc} alt="2FA QR-Code" style={{ width: '136px', height: '136px', background: '#fff', padding: '6px', borderRadius: '8px' }} />
                {enrollSecret && <code style={{ fontSize: '12px', color: '#a5f3fc', wordBreak: 'break-all' }}>{enrollSecret}</code>}
              </div>
              <input type="text" inputMode="numeric" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="000000" style={{ padding: '12px', borderRadius: '8px', background: '#020617', color: '#fff', border: '1px solid #475569', fontSize: '19px', textAlign: 'center', letterSpacing: '0.3em', fontWeight: 800 }} />
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#cbd5e1' }}>
                <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)} /> Diesem Gerät für 30 Tage vertrauen
              </label>
              <button type="submit" disabled={busy || code.length < 6} style={{ padding: '12px', borderRadius: '8px', background: '#10b981', color: '#020617', border: 'none', fontWeight: 900, cursor: 'pointer' }}>
                {busy ? 'Prüfe...' : '✓ 2FA aktivieren & Cockpit öffnen'}
              </button>
            </form>
          )}
        </div>
      </div>
    )
  }

  if (hasTotp && !isAal2 && !trustedBypassAllowed) {
    const primaryFactor = verifiedFactors[0]
    return (
      <div style={{ minHeight: '100vh', background: '#020617', color: '#ffffff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ maxWidth: '430px', width: '100%', background: '#0f172a', border: '1px solid rgba(0,229,255,0.4)', borderTop: '4px solid #00e5ff', borderRadius: '16px', padding: '28px' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#00e5ff', letterSpacing: '0.08em' }}>SONAR COCKPIT • 2-FAKTOR-SCHUTZ</div>
          <h1 style={{ margin: '6px 0 8px 0', fontSize: '20px', color: '#ffffff' }}>🔐 6-stelligen Sicherheitscode eingeben</h1>
          <p style={{ margin: '0 0 14px 0', fontSize: '13.5px', color: '#cbd5e1' }}>
            Konto: <strong>{actorEmail}</strong>
          </p>
          {errorMsg && <div role="alert" style={{ padding: '10px', borderRadius: '8px', background: 'rgba(244,63,94,0.16)', border: '1px solid #f43f5e', color: '#fda4af', fontSize: '13px', marginBottom: '14px' }}>{errorMsg}</div>}
          <form onSubmit={(e) => handleVerifyCode(e, primaryFactor.id)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <input type="text" inputMode="numeric" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="000000" style={{ padding: '12px', borderRadius: '8px', background: '#020617', color: '#fff', border: '1px solid #475569', fontSize: '20px', textAlign: 'center', letterSpacing: '0.32em', fontWeight: 800 }} />
            {!gate.is_locked_down && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#cbd5e1', cursor: 'pointer' }}>
                <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)} /> Diesem Arbeitsgerät für 30 Tage vertrauen
              </label>
            )}
            <div style={{ display: 'flex', gap: '10px' }}>
              <button type="submit" disabled={busy || code.length < 6} style={{ flex: 1, padding: '12px', borderRadius: '8px', background: '#00e5ff', color: '#020617', border: 'none', fontWeight: 800, cursor: 'pointer' }}>
                {busy ? 'Prüfe...' : 'Bestätigen'}
              </button>
              <button type="button" onClick={handleLogout} style={{ padding: '12px 14px', borderRadius: '8px', background: '#1e293b', color: '#cbd5e1', border: '1px solid #475569', cursor: 'pointer' }}>Logout</button>
            </div>
          </form>
        </div>
      </div>
    )
  }

  return (
    <>
      {gate.is_locked_down && gate.is_protected_owner && (
        <div role="alert" style={{ background: '#991b1b', color: '#ffffff', padding: '8px 16px', textAlign: 'center', fontSize: '13px', fontWeight: 800, borderBottom: '2px solid #fca5a5' }}>
          🚨 DEFCON LOCKDOWN AKTIV („HAUS IST DICHT“) – Nur dein Owner-Zugang ist freigeschaltet. Entriegelung über Flügel B im Managercockpit.
        </div>
      )}

      {supportGrantActive && (
        <div role="status" style={{ background: '#78350f', color: '#fef3c7', padding: '7px 14px', fontSize: '12.5px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderBottom: '1px solid #f59e0b' }}>
          <span>
            🔓 <strong>60-Min.-Support-Freigabe aktiv</strong> bis{' '}
            {gate.support_grant?.expires_at
              ? new Date(gate.support_grant.expires_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
              : '—'}{' '}
            Uhr (Protokollierte Zugriffe: {gate.support_grant?.access_count ?? 0})
          </span>
          <button type="button" onClick={() => setShowSupportModal(true)} style={{ padding: '3px 10px', borderRadius: '6px', background: '#f59e0b', color: '#020617', border: 'none', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}>
            Freigabe verwalten / sperren
          </button>
        </div>
      )}

      {isPaidSaasTenant && !gate.is_hq_member && !hideSaasBar && (
        <div style={{ background: '#0f172a', borderBottom: '1px solid #1e293b', color: '#cbd5e1', padding: '6px 14px', fontSize: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <span>
            🛡️ <strong>Kontoschutz:</strong>{' '}
            {hasTotp ? '2-Faktor-Schutz aktiv (30 Tage Gerätevertrauen).' : 'Optionaler 2-Faktor-Schutz mit 30-Tage-Gerätevertrauen verfügbar.'}
          </span>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setShowSupportModal(true)} style={{ padding: '3px 10px', borderRadius: '6px', background: supportGrantActive ? '#f59e0b' : '#1e293b', color: supportGrantActive ? '#020617' : '#fde68a', border: '1px solid #f59e0b', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}>
              {supportGrantActive ? '🔓 Support offen' : '🔑 60-Min.-Support'}
            </button>
            <button type="button" onClick={() => { setErrorMsg(null); setShowOptInModal(true) }} style={{ padding: '3px 10px', borderRadius: '6px', background: '#0284c7', color: '#ffffff', border: 'none', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}>
              {hasTotp ? '2FA verwalten' : '2FA einrichten'}
            </button>
            <button type="button" aria-label="Hinweis für diese Sitzung ausblenden" onClick={() => { setHideSaasBar(true); try { sessionStorage.setItem('sonar_hide_2fa_bar', '1') } catch {} }} style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: '13px', fontWeight: 700 }}>
              ✕
            </button>
          </div>
        </div>
      )}

      <CockpitSupportGrantModal
        open={showSupportModal}
        onClose={() => setShowSupportModal(false)}
        grant={gate.support_grant}
        actorEmail={actorEmail}
        onChanged={() => evaluateGate(true)}
      />

      {showOptInModal && (
        <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, zIndex: 11000, background: 'rgba(2,6,23,0.82)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ maxWidth: '460px', width: '100%', background: '#0f172a', border: '1px solid #38bdf8', borderRadius: '16px', padding: '24px', color: '#ffffff' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <h2 style={{ margin: 0, fontSize: '18px', color: '#ffffff' }}>🔐 2-Faktor-Schutz (30 Tage Ruhe)</h2>
              <button type="button" onClick={() => setShowOptInModal(false)} style={{ background: 'transparent', border: 'none', color: '#94a3b8', fontSize: '18px', cursor: 'pointer' }}>✕</button>
            </div>
            {errorMsg && <div role="alert" style={{ padding: '9px', borderRadius: '8px', background: 'rgba(244,63,94,0.16)', border: '1px solid #f43f5e', color: '#fda4af', fontSize: '12.5px', marginBottom: '12px' }}>{errorMsg}</div>}
            {hasTotp ? (
              <div style={{ fontSize: '13.5px', color: '#cbd5e1', lineHeight: 1.55 }}>
                <p style={{ marginTop: 0 }}>Ihr 2-Faktor-Schutz ist aktiv ({verifiedFactors[0]?.friendly_name || 'Authenticator-App'}).</p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '14px' }}>
                  <button type="button" disabled={busy} onClick={handleDisableOptional2fa} style={{ padding: '9px 13px', borderRadius: '8px', background: 'rgba(244,63,94,0.18)', color: '#fda4af', border: '1px solid #f43f5e', fontWeight: 700, cursor: 'pointer' }}>
                    2FA deaktivieren
                  </button>
                  <button type="button" onClick={() => setShowOptInModal(false)} style={{ padding: '9px 14px', borderRadius: '8px', background: '#1e293b', color: '#ffffff', border: '1px solid #475569', fontWeight: 600, cursor: 'pointer' }}>
                    Schließen
                  </button>
                </div>
              </div>
            ) : !enrollFactorId || !enrollQrSrc ? (
              <div style={{ fontSize: '13.5px', color: '#cbd5e1', lineHeight: 1.55 }}>
                <p style={{ marginTop: 0 }}>Schützen Sie Ihr Unternehmenskonto per Authenticator-App. Auf vertrauenswürdigen Arbeitsgeräten müssen Sie den Code 30 Tage lang nicht erneut eingeben.</p>
                <button type="button" disabled={busy} onClick={handleStartEnroll} style={{ width: '100%', padding: '11px', borderRadius: '8px', background: '#00e5ff', color: '#020617', border: 'none', fontWeight: 800, cursor: 'pointer' }}>
                  {busy ? 'Erzeuge QR-Code...' : 'QR-Code für Authenticator erzeugen'}
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => handleVerifyCode(e, enrollFactorId, true)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', background: '#020617', padding: '10px', borderRadius: '10px' }}>
                  <img src={enrollQrSrc} alt="2FA QR-Code" style={{ width: '132px', height: '132px', background: '#fff', padding: '6px', borderRadius: '8px' }} />
                  {enrollSecret && <code style={{ fontSize: '11.5px', color: '#a5f3fc', wordBreak: 'break-all' }}>{enrollSecret}</code>}
                </div>
                <input type="text" inputMode="numeric" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="6-stelliger Code" style={{ padding: '11px', borderRadius: '8px', background: '#020617', color: '#fff', border: '1px solid #475569', fontSize: '18px', textAlign: 'center', letterSpacing: '0.28em', fontWeight: 800 }} />
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#cbd5e1' }}>
                  <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)} /> Diesem Arbeitsgerät für 30 Tage vertrauen
                </label>
                <button type="submit" disabled={busy || code.length < 6} style={{ padding: '11px', borderRadius: '8px', background: '#10b981', color: '#020617', border: 'none', fontWeight: 900, cursor: 'pointer' }}>
                  {busy ? 'Prüfe...' : '✓ 2FA aktivieren'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {children}
    </>
  )
}