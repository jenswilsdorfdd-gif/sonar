// src/OrganSecurityGate.tsx
// Stufe 6.2d Paket 4 + Stufe 6.1b-2 + Stufe 6.4b + Stufe 6.5e-Fix: DEFCON-Wartungsmaske, Quarantäne-Schutz,
// HQ-Pflicht-2FA, optionale SaaS-2FA (update-festes 30-Tage-Gerätevertrauen inkl. Subdomain-Cookie) &
// 60-Min.-Support-Freigabe im ruhigen Papier-Weiß- & 3-Farben-System (0 Emojis)

import { useState, useEffect, useCallback, type FormEvent, type ReactNode } from 'react'
import { supabase } from './supabaseClient'
// @ts-ignore
import Icon from './Icon'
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

const PAID_SAAS_TIERS = new Set(['bronze', 'silber', 'gold', 'enterprise', 'enterprise_byok'])
const DEVICE_STORAGE_KEY = 'sonar_device_id_v1'

const C = {
  pageBg: '#F4F3EE', cardBg: '#FDFCF9', inputBg: '#F9F8F4', border: '#D5D9E0', inputBorder: '#CBD5E1',
  textMain: '#0B1329', textMuted: '#475569', blue: '#0F3D6E', softBlue: '#EBF4FC', softBlueBorder: '#B8D4EE',
  orange: '#C2410C', softOrange: '#FFF7ED', orangeBorder: '#FDBA74',
  red: '#DC2626', softRed: '#FEF2F2', redBorder: '#FCA5A5', redText: '#991B1B',
}
const FONT = "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"

function readDeviceSeedCookie(): string {
  if (typeof document === 'undefined' || !document.cookie) return ''
  try {
    const parts = document.cookie.split(';')
    for (const part of parts) {
      const trimmed = part.trim()
      if (trimmed.startsWith(`${DEVICE_STORAGE_KEY}=`)) {
        const val = decodeURIComponent(trimmed.slice(DEVICE_STORAGE_KEY.length + 1)).trim()
        if (val.length >= 16) return val
      }
    }
  } catch {
    return ''
  }
  return ''
}

function writeDeviceSeedCookie(seed: string): void {
  if (typeof document === 'undefined' || !seed) return
  try {
    const attrs = [
      `${DEVICE_STORAGE_KEY}=${encodeURIComponent(seed)}`,
      'Path=/',
      'Max-Age=31536000',
      'SameSite=Lax',
    ]
    if (typeof window !== 'undefined') {
      const host = String(window.location.hostname || '').toLowerCase()
      if (host === 'sonar-hub.de' || host.endsWith('.sonar-hub.de')) {
        attrs.push('Domain=.sonar-hub.de')
      } else if (host === 'agenturbooster.de' || host.endsWith('.agenturbooster.de')) {
        attrs.push('Domain=.agenturbooster.de')
      }
      if (window.location.protocol === 'https:') {
        attrs.push('Secure')
      }
    }
    document.cookie = attrs.join('; ')
  } catch {
    // Cookie-Schreibschutz im eingebetteten Preview-Kontext ignorieren
  }
}

export async function computeCockpitDeviceHash(): Promise<string> {
  let seed = ''
  try {
    // First-Party-Cookie hat Vorrang, damit alle *.sonar-hub.de-Organe denselben Geräte-Seed teilen
    const cookieSeed = readDeviceSeedCookie()
    const lsSeed = localStorage.getItem(DEVICE_STORAGE_KEY) || ''
    seed = cookieSeed || lsSeed
    if (!seed || seed.length < 16) {
      seed = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
    }
    if (lsSeed !== seed) {
      localStorage.setItem(DEVICE_STORAGE_KEY, seed)
    }
    writeDeviceSeedCookie(seed)
  } catch {
    seed = readDeviceSeedCookie() || `${Date.now()}-fallback-device-seed`
  }

  // Stabiler Hash ohne navigator.userAgent, damit stille Browser-Updates das 30-Tage-Vertrauen nicht brechen
  const raw = `sonar-trusted-device-v2|${seed}`
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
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
    try { return sessionStorage.getItem('sonar_hide_2fa_bar') === '1' } catch { return false }
  })

  const evaluateGate = useCallback(async (silent = false) => {
    if (!silent) setChecking(true)
    try {
      const hash = await computeCockpitDeviceHash()
      const [gateRes, factorsRes, aalRes, quotaRes] = await Promise.all([
        supabase.rpc('get_my_security_gate_state', { p_device_hash: hash, p_organ: 'cockpit' }),
        supabase.auth.mfa.listFactors(),
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        actorUid
          ? supabase.from('tenant_quotas').select('tier_id, is_unlimited').eq('user_id', actorUid).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ])

      if (!gateRes.error && gateRes.data) setGate(gateRes.data as GateStateResponse)
      const totpList = (!factorsRes.error && factorsRes.data?.totp ? factorsRes.data.totp : []) as TotpFactorItem[]
      setVerifiedFactors(totpList.filter((f) => f.status === 'verified'))
      if (!aalRes.error && aalRes.data?.currentLevel) setCurrentAal(aalRes.data.currentLevel)

      const tier = String((quotaRes.data as { tier_id?: string } | null)?.tier_id || '').toLowerCase()
      setIsPaidSaasTenant(PAID_SAAS_TIERS.has(tier))
    } catch (err: unknown) {
      if (!silent) setErrorMsg(getErrMsg(err, 'Sicherheitsstatus konnte nicht geprüft werden.'))
    } finally {
      if (!silent) setChecking(false)
    }
  }, [actorUid])

  useEffect(() => {
    evaluateGate(false)
    const onFocus = () => { if (document.visibilityState === 'visible') evaluateGate(true) }
    const onOpenSupport = () => setShowSupportModal(true)
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') evaluateGate(true) }, 45000)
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

  const handleLogout = async () => { await supabase.auth.signOut() }

  const handleStartEnroll = async () => {
    setBusy(true)
    setErrorMsg(null)
    try {
      const existing = await supabase.auth.mfa.listFactors()
      const unverified = (existing.data?.totp || []).filter((f) => f.status !== 'verified')
      for (const old of unverified) await supabase.auth.mfa.unenroll({ factorId: old.id })

      const stamp = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `SONAR Cockpit (${new Date().toLocaleDateString('de-DE')} ${stamp})`,
      })
      if (error) throw error

      const qrRaw = String(data?.totp?.qr_code || '')
      const qrSrc = qrRaw.startsWith('data:') ? qrRaw : `data:image/svg+xml;utf-8,${encodeURIComponent(qrRaw)}`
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
          await supabase.functions.invoke('sonar-security-guard', { body: { action: 'sync_auto_quarantine_ban' } })
          await evaluateGate(false)
        }
        throw verErr
      }

      if (trustDevice) {
        const hash = await computeCockpitDeviceHash()
        const { error: trustErr } = await supabase.rpc('register_my_trusted_device', {
          p_device_hash: hash,
          p_device_label: 'SONAR Arbeitsgerät (30 Tage)',
          p_days: 30,
        })
        if (trustErr) {
          console.error('[SONAR 2FA] 30-Tage-Gerätevertrauen konnte nicht gespeichert werden:', trustErr)
        }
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
      setErrorMsg(getErrMsg(err, 'Zum Deaktivieren bitte zuerst einmalig den aktuellen 6-stelligen 2FA-Code bestätigen.'))
    } finally {
      setBusy(false)
    }
  }

  if (checking) {
    return (
      <div style={{ minHeight: '100vh', background: C.pageBg, color: C.textMuted, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: FONT, fontSize: '14px', fontWeight: 700 }}>
        Prüfe Sicherheits- &amp; Sitzungsstatus...
      </div>
    )
  }

  if (gate.is_quarantined && !gate.is_protected_owner) {
    return (
      <div style={{ minHeight: '100vh', background: C.pageBg, color: C.textMain, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: FONT }}>
        <div role="alert" style={{ maxWidth: '500px', width: '100%', background: C.cardBg, border: `1px solid ${C.orangeBorder}`, borderTop: `4px solid ${C.orange}`, borderRadius: '14px', padding: '30px', textAlign: 'center', boxShadow: '0 14px 36px rgba(15,61,110,0.08)' }}>
          <div style={{ display: 'inline-flex', padding: '10px', borderRadius: '10px', background: C.softOrange, border: `1px solid ${C.orangeBorder}`, color: C.orange, marginBottom: '12px' }}><Icon name="shield" size={24} /></div>
          <h1 style={{ margin: '0 0 10px 0', fontSize: '20px', fontWeight: 800, color: C.orange }}>Zugang vorübergehend sicherheitsisoliert</h1>
          <p style={{ color: C.textMuted, fontSize: '14px', lineHeight: 1.6, marginBottom: '22px' }}>
            {gate.quarantine_reason || 'Ihr Zugang wurde zum Schutz Ihrer Mandantendaten vorübergehend sicherheitsisoliert. Bitte wenden Sie sich an den SONAR Support.'}
          </p>
          <button type="button" onClick={handleLogout} style={{ padding: '10px 20px', borderRadius: '8px', background: C.blue, color: '#FFFFFF', border: `1px solid ${C.blue}`, cursor: 'pointer', fontWeight: 800, fontSize: '13.5px' }}>Abmelden</button>
        </div>
      </div>
    )
  }

  if (gate.is_locked_down && !gate.is_protected_owner) {
    return (
      <div style={{ minHeight: '100vh', background: C.pageBg, color: C.textMain, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: FONT }}>
        <div role="status" style={{ maxWidth: '520px', width: '100%', background: C.cardBg, border: `1px solid ${C.border}`, borderTop: `4px solid ${C.blue}`, borderRadius: '14px', padding: '30px', textAlign: 'center', boxShadow: '0 14px 36px rgba(15,61,110,0.08)' }}>
          <div style={{ display: 'inline-flex', padding: '10px', borderRadius: '10px', background: C.softBlue, border: `1px solid ${C.softBlueBorder}`, color: C.blue, marginBottom: '12px' }}><Icon name="shield" size={24} /></div>
          <h1 style={{ margin: '0 0 10px 0', fontSize: '20px', fontWeight: 800, color: C.blue }}>Sicherheits-Wartungsfenster aktiv</h1>
          <p style={{ color: C.textMuted, fontSize: '14px', lineHeight: 1.6, marginBottom: '22px' }}>
            {gate.lockdown_notice || 'Vorübergehendes Sicherheits-Wartungsfenster aktiv. Ihre Akten, Dokumente und eingehenden Fristnachrichten sind vollständig geschützt.'}
          </p>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => evaluateGate(false)} style={{ padding: '10px 18px', borderRadius: '8px', background: C.blue, color: '#FFFFFF', border: `1px solid ${C.blue}`, cursor: 'pointer', fontWeight: 800, fontSize: '13.5px' }}>Status erneut prüfen</button>
            <button type="button" onClick={handleLogout} style={{ padding: '10px 18px', borderRadius: '8px', background: C.cardBg, color: C.textMuted, border: `1px solid ${C.border}`, cursor: 'pointer', fontWeight: 700, fontSize: '13.5px' }}>Abmelden</button>
          </div>
        </div>
      </div>
    )
  }

  const hasTotp = verifiedFactors.length > 0
  const isAal2 = currentAal === 'aal2' || gate.jwt_aal === 'aal2' || sessionUnlocked
  const trustedBypassAllowed = Boolean(gate.device_trusted && !gate.is_locked_down)
  const supportGrantActive = Boolean(gate.support_grant?.active && gate.support_grant?.expires_at && new Date(gate.support_grant.expires_at).getTime() > Date.now())

  if (gate.is_hq_member && !hasTotp) {
    return (
      <div style={{ minHeight: '100vh', background: C.pageBg, color: C.textMain, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: FONT }}>
        <div style={{ maxWidth: '470px', width: '100%', background: C.cardBg, border: `1px solid ${C.border}`, borderTop: `3px solid ${C.blue}`, borderRadius: '14px', padding: '28px', boxShadow: '0 14px 36px rgba(15,61,110,0.08)', textAlign: 'left' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 800, color: C.blue, letterSpacing: '0.06em', textTransform: 'uppercase' }}>SONAR HQ • PFLICHT-2FA</div>
          <h1 style={{ margin: '8px 0 10px 0', fontSize: '19px', fontWeight: 800, color: C.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Icon name="shield" size={21} style={{ color: C.blue, flexShrink: 0 }} /><span>Authenticator-App verbinden</span>
          </h1>
          <p style={{ margin: '0 0 16px 0', fontSize: '13.5px', color: C.textMuted, lineHeight: 1.55 }}>
            Für den HQ-Zugang (<strong style={{ color: C.textMain }}>{actorEmail}</strong>) ist 2-Faktor-Schutz verpflichtend (inkl. 30-Tage-Gerätevertrauen).
          </p>
          {errorMsg && <div role="alert" style={{ padding: '10px 12px', borderRadius: '8px', background: C.softRed, border: `1px solid ${C.redBorder}`, color: C.redText, fontSize: '13px', fontWeight: 600, marginBottom: '14px' }}>{errorMsg}</div>}
          {!enrollFactorId || !enrollQrSrc ? (
            <div style={{ display: 'flex', gap: '10px' }}>
              <button type="button" disabled={busy} onClick={handleStartEnroll} style={{ flex: 1, padding: '12px', borderRadius: '8px', background: C.blue, color: '#FFFFFF', border: `1px solid ${C.blue}`, fontWeight: 800, fontSize: '13.5px', cursor: busy ? 'wait' : 'pointer' }}>
                {busy ? 'Erzeuge QR-Code...' : 'QR-Code anzeigen'}
              </button>
              <button type="button" onClick={handleLogout} style={{ padding: '12px 16px', borderRadius: '8px', background: C.cardBg, color: C.textMuted, border: `1px solid ${C.border}`, fontWeight: 700, fontSize: '13.5px', cursor: 'pointer' }}>Abmelden</button>
            </div>
          ) : (
            <form onSubmit={(e) => handleVerifyCode(e, enrollFactorId)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', background: C.inputBg, border: `1px solid ${C.border}`, padding: '12px', borderRadius: '10px' }}>
                <img src={enrollQrSrc} alt="2FA QR-Code" style={{ width: '136px', height: '136px', background: '#FFFFFF', padding: '6px', borderRadius: '8px', border: `1px solid ${C.border}` }} />
                {enrollSecret && <code style={{ fontSize: '12px', color: C.blue, fontWeight: 700, wordBreak: 'break-all' }}>{enrollSecret}</code>}
              </div>
              <input type="text" inputMode="numeric" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="000000" style={{ padding: '12px', borderRadius: '8px', background: C.inputBg, color: C.textMain, border: `1px solid ${C.inputBorder}`, fontSize: '20px', textAlign: 'center', letterSpacing: '0.32em', fontWeight: 800, outline: 'none' }} />
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: C.textMuted, cursor: 'pointer' }}>
                <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)} style={{ width: '16px', height: '16px', accentColor: C.blue }} />
                <span>Diesem Arbeitsgerät für 30 Tage vertrauen</span>
              </label>
              <button type="submit" disabled={busy || code.length < 6} style={{ padding: '12px', borderRadius: '8px', background: C.blue, color: '#FFFFFF', border: `1px solid ${C.blue}`, fontWeight: 800, fontSize: '14px', cursor: busy || code.length < 6 ? 'not-allowed' : 'pointer', opacity: busy || code.length < 6 ? 0.65 : 1 }}>
                {busy ? 'Prüfe...' : '2FA aktivieren & Cockpit öffnen'}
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
      <div style={{ minHeight: '100vh', background: C.pageBg, color: C.textMain, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: FONT }}>
        <style>{`
          .sonar-mfa-input:focus { border-color: #0F3D6E !important; box-shadow: 0 0 0 3px rgba(15,61,110,0.12); }
          .sonar-mfa-submit:hover:not(:disabled) { background-color: #0B2B4E !important; }
        `}</style>
        <div style={{ maxWidth: '440px', width: '100%', background: C.cardBg, border: `1px solid ${C.border}`, borderTop: `3px solid ${C.blue}`, borderRadius: '14px', padding: '30px 28px', boxShadow: '0 14px 36px rgba(15,61,110,0.08)', textAlign: 'center' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 800, color: C.blue, letterSpacing: '0.07em', textTransform: 'uppercase' }}>SONAR COCKPIT • 2-FAKTOR-SCHUTZ</div>
          <h1 style={{ margin: '10px 0 8px 0', fontSize: '19px', fontWeight: 800, color: C.textMain, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
            <Icon name="shield" size={21} style={{ color: C.blue, flexShrink: 0 }} /><span>6-stelligen Sicherheitscode eingeben</span>
          </h1>
          <p style={{ margin: '0 0 16px 0', fontSize: '13.5px', color: C.textMuted }}>Konto: <strong style={{ color: C.textMain }}>{actorEmail}</strong></p>
          {errorMsg && <div role="alert" style={{ padding: '10px 12px', borderRadius: '8px', background: C.softRed, border: `1px solid ${C.redBorder}`, color: C.redText, fontSize: '13px', fontWeight: 600, marginBottom: '14px', textAlign: 'left' }}>{errorMsg}</div>}
          <form onSubmit={(e) => handleVerifyCode(e, primaryFactor.id)} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <input type="text" className="sonar-mfa-input" inputMode="numeric" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="000000" style={{ padding: '13px 14px', borderRadius: '8px', background: C.inputBg, color: C.textMain, border: `1px solid ${C.inputBorder}`, fontSize: '21px', textAlign: 'center', letterSpacing: '0.32em', fontWeight: 800, outline: 'none' }} />
            {!gate.is_locked_down && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: C.textMuted, cursor: 'pointer', textAlign: 'left' }}>
                <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)} style={{ width: '16px', height: '16px', accentColor: C.blue, flexShrink: 0 }} />
                <span>Diesem Arbeitsgerät für 30 Tage vertrauen</span>
              </label>
            )}
            <div style={{ display: 'flex', gap: '10px', marginTop: '2px' }}>
              <button type="submit" className="sonar-mfa-submit" disabled={busy || code.length < 6} style={{ flex: 1, padding: '12px 16px', borderRadius: '8px', background: C.blue, color: '#FFFFFF', border: `1px solid ${C.blue}`, fontWeight: 800, fontSize: '14px', cursor: busy || code.length < 6 ? 'not-allowed' : 'pointer', opacity: busy || code.length < 6 ? 0.65 : 1 }}>
                {busy ? 'Prüfe...' : 'Bestätigen'}
              </button>
              <button type="button" onClick={handleLogout} style={{ padding: '12px 16px', borderRadius: '8px', background: C.cardBg, color: C.textMuted, border: `1px solid ${C.border}`, fontWeight: 700, fontSize: '13.5px', cursor: 'pointer' }}>Abmelden</button>
            </div>
          </form>
        </div>
      </div>
    )
  }

  return (
    <>
      {gate.is_locked_down && gate.is_protected_owner && (
        <div role="alert" style={{ background: C.red, color: '#FFFFFF', padding: '8px 16px', textAlign: 'center', fontSize: '13px', fontWeight: 800, borderBottom: '2px solid #991B1B', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', fontFamily: FONT }}>
          <Icon name="alert" size={16} />
          <span>DEFCON LOCKDOWN AKTIV („HAUS IST DICHT“) – Nur dein Owner-Zugang ist freigeschaltet. Entriegelung über Flügel B im Managercockpit.</span>
        </div>
      )}

      {supportGrantActive && (
        <div role="status" style={{ background: C.softOrange, color: C.textMain, padding: '8px 16px', fontSize: '12.5px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', borderBottom: `1px solid ${C.orangeBorder}`, fontFamily: FONT }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
            <Icon name="shield" size={15} style={{ color: C.orange }} />
            <span>
              <strong style={{ color: C.orange }}>60-Min.-Support-Freigabe aktiv</strong> bis{' '}
              {gate.support_grant?.expires_at ? new Date(gate.support_grant.expires_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '—'} Uhr (Protokollierte Zugriffe: {gate.support_grant?.access_count ?? 0})
            </span>
          </span>
          <button type="button" onClick={() => setShowSupportModal(true)} style={{ padding: '4px 11px', borderRadius: '6px', background: C.orange, color: '#FFFFFF', border: 'none', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}>
            Freigabe verwalten / sperren
          </button>
        </div>
      )}

      {isPaidSaasTenant && !gate.is_hq_member && !hideSaasBar && (
        <div style={{ background: C.softBlue, borderBottom: `1px solid ${C.softBlueBorder}`, color: C.textMain, padding: '7px 16px', fontSize: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', fontFamily: FONT }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
            <Icon name="shield" size={15} style={{ color: C.blue }} />
            <span><strong style={{ color: C.blue }}>Kontoschutz:</strong> {hasTotp ? '2-Faktor-Schutz aktiv (30 Tage Gerätevertrauen).' : 'Optionaler 2-Faktor-Schutz mit 30-Tage-Gerätevertrauen verfügbar.'}</span>
          </span>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setShowSupportModal(true)} style={{ padding: '4px 10px', borderRadius: '6px', background: supportGrantActive ? C.orange : C.cardBg, color: supportGrantActive ? '#FFFFFF' : C.orange, border: `1px solid ${C.orange}`, fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}>
              {supportGrantActive ? 'Support offen' : '60-Min.-Support'}
            </button>
            <button type="button" onClick={() => { setErrorMsg(null); setShowOptInModal(true) }} style={{ padding: '4px 10px', borderRadius: '6px', background: C.blue, color: '#FFFFFF', border: `1px solid ${C.blue}`, fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}>
              {hasTotp ? '2FA verwalten' : '2FA einrichten'}
            </button>
            <button type="button" aria-label="Hinweis für diese Sitzung ausblenden" onClick={() => { setHideSaasBar(true); try { sessionStorage.setItem('sonar_hide_2fa_bar', '1') } catch {} }} style={{ background: 'transparent', border: 'none', color: C.textMuted, cursor: 'pointer', padding: '2px 4px', display: 'inline-flex', alignItems: 'center' }}>
              <Icon name="x" size={14} />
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
        <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, zIndex: 11000, background: 'rgba(11,19,41,0.72)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', fontFamily: FONT }}>
          <div style={{ maxWidth: '460px', width: '100%', background: C.cardBg, border: `1.5px solid ${C.blue}`, borderRadius: '14px', padding: '24px', color: C.textMain, boxShadow: '0 20px 50px rgba(11,19,41,0.25)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ margin: 0, fontSize: '17.5px', fontWeight: 800, color: C.blue, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="shield" size={19} /><span>2-Faktor-Schutz (30 Tage Ruhe)</span>
              </h2>
              <button type="button" onClick={() => setShowOptInModal(false)} style={{ background: C.cardBg, border: `1px solid ${C.border}`, borderRadius: '6px', color: C.textMuted, padding: '4px 8px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}><Icon name="x" size={15} /></button>
            </div>
            {errorMsg && <div role="alert" style={{ padding: '9px 11px', borderRadius: '8px', background: C.softRed, border: `1px solid ${C.redBorder}`, color: C.redText, fontSize: '12.5px', fontWeight: 600, marginBottom: '12px' }}>{errorMsg}</div>}
            {hasTotp ? (
              <div style={{ fontSize: '13.5px', color: C.textMuted, lineHeight: 1.55 }}>
                <p style={{ marginTop: 0 }}>Ihr 2-Faktor-Schutz ist aktiv (<strong style={{ color: C.textMain }}>{verifiedFactors[0]?.friendly_name || 'Authenticator-App'}</strong>).</p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '14px' }}>
                  <button type="button" disabled={busy} onClick={handleDisableOptional2fa} style={{ padding: '9px 13px', borderRadius: '8px', background: C.softRed, color: C.red, border: `1px solid ${C.redBorder}`, fontWeight: 700, cursor: 'pointer' }}>2FA deaktivieren</button>
                  <button type="button" onClick={() => setShowOptInModal(false)} style={{ padding: '9px 14px', borderRadius: '8px', background: C.cardBg, color: C.textMain, border: `1px solid ${C.border}`, fontWeight: 700, cursor: 'pointer' }}>Schließen</button>
                </div>
              </div>
            ) : !enrollFactorId || !enrollQrSrc ? (
              <div style={{ fontSize: '13.5px', color: C.textMuted, lineHeight: 1.55 }}>
                <p style={{ marginTop: 0 }}>Schützen Sie Ihr Unternehmenskonto per Authenticator-App. Auf vertrauenswürdigen Arbeitsgeräten müssen Sie den Code 30 Tage lang nicht erneut eingeben.</p>
                <button type="button" disabled={busy} onClick={handleStartEnroll} style={{ width: '100%', padding: '11px', borderRadius: '8px', background: C.blue, color: '#FFFFFF', border: `1px solid ${C.blue}`, fontWeight: 800, cursor: 'pointer' }}>
                  {busy ? 'Erzeuge QR-Code...' : 'QR-Code für Authenticator erzeugen'}
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => handleVerifyCode(e, enrollFactorId, true)} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', background: C.inputBg, border: `1px solid ${C.border}`, padding: '10px', borderRadius: '10px' }}>
                  <img src={enrollQrSrc} alt="2FA QR-Code" style={{ width: '132px', height: '132px', background: '#FFFFFF', padding: '6px', borderRadius: '8px', border: `1px solid ${C.border}` }} />
                  {enrollSecret && <code style={{ fontSize: '11.5px', color: C.blue, fontWeight: 700, wordBreak: 'break-all' }}>{enrollSecret}</code>}
                </div>
                <input type="text" inputMode="numeric" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="6-stelliger Code" style={{ padding: '11px', borderRadius: '8px', background: C.inputBg, color: C.textMain, border: `1px solid ${C.inputBorder}`, fontSize: '18px', textAlign: 'center', letterSpacing: '0.28em', fontWeight: 800, outline: 'none' }} />
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: C.textMuted, cursor: 'pointer' }}>
                  <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)} style={{ width: '16px', height: '16px', accentColor: C.blue }} />
                  <span>Diesem Arbeitsgerät für 30 Tage vertrauen</span>
                </label>
                <button type="submit" disabled={busy || code.length < 6} style={{ padding: '11px', borderRadius: '8px', background: C.blue, color: '#FFFFFF', border: `1px solid ${C.blue}`, fontWeight: 800, cursor: busy || code.length < 6 ? 'not-allowed' : 'pointer', opacity: busy || code.length < 6 ? 0.65 : 1 }}>
                  {busy ? 'Prüfe...' : '2FA aktivieren'}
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
