import { useState, useEffect } from 'react'
import { supabase } from './supabaseClient'
// @ts-ignore
import Dashboard from './Dashboard'
// @ts-ignore
import LegalModal, { applyCockpitA11yPreferences } from './LegalModal'
// @ts-ignore
import { getActiveLegalOperator } from './config/sonarLegalConfig'
import OrganSecurityGate from './OrganSecurityGate'
import LegalAcceptanceGate from './LegalAcceptanceGate'
export default function App() {
  const [session, setSession] = useState<any>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [requesterName, setRequesterName] = useState('')
  const [requesterFirma, setRequesterFirma] = useState('')
  const [requesterTelefon, setRequesterTelefon] = useState('')
  const [requesterWebseite, setRequesterWebseite] = useState('')
  const [loading, setLoading] = useState(false)

  // Einmal-Aktivierungslink (Variante B: ?setup_token=...) & Partner-Tracking (?ref=...)
  const [setupToken, setSetupToken] = useState<string | null>(null)
  const [setupChecking, setSetupChecking] = useState(false)
  const [setupValid, setSetupValid] = useState(false)
  const [setupEmail, setSetupEmail] = useState('')
  const [setupName, setSetupName] = useState('')
  const [setupFirma, setSetupFirma] = useState('')
  const [setupPassword, setSetupPassword] = useState('')
  const [setupPasswordConfirm, setSetupPasswordConfirm] = useState('')
  const [affiliateRef, setAffiliateRef] = useState<string | null>(null)

  // Globaler Wartungs- & Update-Hinweis (live aus public.system_settings)
  const [maintenanceActive, setMaintenanceActive] = useState(false)
  const [maintenanceMessage, setMaintenanceMessage] = useState('')

  // Stufe 6.2d: Ruhiger DEFCON-Sicherheits-Wartungsstatus auf der Login-Seite
  const [defconLocked, setDefconLocked] = useState(false)
  const [defconNotice, setDefconNotice] = useState('')

  // Login-Modus ('password' | 'request'), Status-Meldungen & 4-Tab Rechts-/Barrierefreiheits-Modal
  const [loginMode, setLoginMode] = useState<'password' | 'request'>('password')
  const [authNotice, setAuthNotice] = useState<string | null>(null)
  const [authError, setAuthError] = useState<string | null>(null)
  const [legalModalTab, setLegalModalTab] = useState<string | null>(null)

  // Responsive State für die Login-Box
  const [isMobile, setIsMobile] = useState(false)

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = 'de'
    }
    applyCockpitA11yPreferences()

    const handleResize = () => setIsMobile(window.innerWidth <= 768)
    handleResize() // Initialer Check
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // URL-Parameter beim Einstieg auswerten (?setup_token=..., ?mode=request, ?ref=...)
  useEffect(() => {
    if (typeof window === 'undefined') return

    const params = new URLSearchParams(window.location.search)
    const incomingToken = (params.get('setup_token') || '').trim()
    const incomingMode = (params.get('mode') || '').trim().toLowerCase()
    const incomingRef = (params.get('ref') || params.get('partner') || params.get('aff') || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64)

    if (incomingRef) {
      setAffiliateRef(incomingRef)
      try {
        window.localStorage.setItem('sonar_affiliate_ref', incomingRef)
      } catch (_e) {
        // Ignorieren im Privatmodus
      }
    } else {
      try {
        const savedRef = window.localStorage.getItem('sonar_affiliate_ref')
        if (savedRef) setAffiliateRef(savedRef)
      } catch (_e) {
        // Ignorieren
      }
    }

    if (incomingMode === 'request') {
      setLoginMode('request')
    }

    if (incomingToken) {
      setSetupToken(incomingToken)
      setSetupChecking(true)
      setAuthError(null)
      setAuthNotice(null)

      ;(async () => {
        try {
          // Falls im Browser noch eine fremde/alte Session aktiv ist, sauber abmelden,
          // damit die Passwort-Vergabe für den eingeladenen Account angezeigt wird
          const { data: currentSess } = await supabase.auth.getSession()
          if (currentSess?.session) {
            await supabase.auth.signOut()
            setSession(null)
          }

          // Read-Only Vorprüfung (verbrennt den Einmal-Token NICHT bei E-Mail-Scannern!)
          const { data: inspectRes, error: inspectErr } = await supabase.functions.invoke('sonar-send-email', {
            body: {
              action: 'inspect_setup_token',
              setupToken: incomingToken
            }
          })

          if (inspectErr || !inspectRes?.valid) {
            const errMsg =
              inspectRes?.error ||
              inspectErr?.message ||
              'Dieser Aktivierungslink ist ungültig oder wurde bereits verwendet.'
            setSetupValid(false)
            setSetupToken(null)
            if (inspectRes?.email) {
              setEmail(inspectRes.email)
            }
            setLoginMode('password')
            setAuthError(errMsg)
            window.history.replaceState({}, '', window.location.pathname)
          } else {
            setSetupValid(true)
            setSetupEmail(inspectRes.email || '')
            setSetupName(inspectRes.name || '')
            setSetupFirma(inspectRes.firma || '')
            setEmail(inspectRes.email || '')
          }
        } catch (err: any) {
          setSetupValid(false)
          setSetupToken(null)
          setAuthError(err?.message || 'Aktivierungslink konnte nicht geprüft werden.')
        } finally {
          setSetupChecking(false)
        }
      })()
    }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
    })

    return () => subscription.unsubscribe()
  }, [])

  // Lädt den globalen Wartungshinweis & DEFCON-Wartungsstatus für die Login-Seite (inkl. Echtzeit-Aktualisierung)
  useEffect(() => {
    let isMounted = true

    const fetchMaintenanceStatus = async () => {
      try {
        const { data, error } = await supabase
          .from('system_settings')
          .select('maintenance_active, maintenance_message')
          .eq('id', 'global')
          .maybeSingle()

        if (!error && data && isMounted) {
          setMaintenanceActive(Boolean(data.maintenance_active))
          setMaintenanceMessage(
            data.maintenance_message ||
              'Achtung: Aktuell führen wir im Hintergrund System-Updates durch – es kann heute kurzzeitig zu leichten Einschränkungen kommen.'
          )
        }
      } catch (_err) {
        // Stilles Ignorieren, falls Tabelle noch nicht existiert
      }
    }

    const fetchDefconStatus = async () => {
      try {
        const { data, error } = await supabase.rpc('get_my_security_gate_state', {
          p_device_hash: null,
          p_organ: 'cockpit'
        })
        if (!error && data && isMounted) {
          const gateData = data as { is_locked_down?: boolean; lockdown_notice?: string | null }
          setDefconLocked(Boolean(gateData.is_locked_down))
          setDefconNotice(
            gateData.lockdown_notice ||
              'Vorübergehendes Sicherheits-Wartungsfenster aktiv. Ihre Akten und eingehenden Fristnachrichten sind vollständig geschützt.'
          )
        }
      } catch (_err) {
        // Stilles Ignorieren
      }
    }

    fetchMaintenanceStatus()
    fetchDefconStatus()

    const channel = supabase
      .channel('sonar_login_maintenance_watch')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'system_settings' },
        (payload: any) => {
          if (!isMounted) return
          const nextRow = payload?.new
          if (nextRow) {
            setMaintenanceActive(Boolean(nextRow.maintenance_active))
            if (nextRow.maintenance_message) {
              setMaintenanceMessage(nextRow.maintenance_message)
            }
          } else {
            fetchMaintenanceStatus()
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sonar_security_lockdown_state' },
        () => {
          if (isMounted) fetchDefconStatus()
        }
      )
      .subscribe()

    return () => {
      isMounted = false
      supabase.removeChannel(channel)
    }
  }, [])

  // Passwort über Einmal-Aktivierungslink festlegen & direkt einloggen (Variante B)
  const handleCompleteSetup = async (e: any) => {
    e.preventDefault()
    if (!setupToken || loading) return

    const cleanPwd = setupPassword.trim()
    const cleanConfirm = setupPasswordConfirm.trim()

    if (cleanPwd.length < 8) {
      setAuthError('Bitte wähle aus Sicherheitsgründen ein Passwort mit mindestens 8 Zeichen.')
      return
    }

    if (cleanPwd !== cleanConfirm) {
      setAuthError('Die beiden Passwörter stimmen nicht überein. Bitte prüfe deine Eingabe.')
      return
    }

    setLoading(true)
    setAuthError(null)
    setAuthNotice(null)

    try {
      const { data: compRes, error: compErr } = await supabase.functions.invoke('sonar-send-email', {
        body: {
          action: 'complete_password_setup',
          setupToken,
          newPassword: cleanPwd
        }
      })

      if (compErr || compRes?.error || !compRes?.success) {
        throw new Error(compRes?.error || compErr?.message || 'Passwort konnte nicht gespeichert werden.')
      }

      const targetLoginEmail = (compRes.email || setupEmail || email).trim().toLowerCase()

      // URL bereinigen, damit der verbrauchte Token nicht in der Adresszeile stehen bleibt
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', window.location.pathname)
      }

      // Direkt mit dem frisch gesetzten Passwort im Cockpit anmelden
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: targetLoginEmail,
        password: cleanPwd
      })

      setSetupToken(null)
      setSetupValid(false)
      setSetupPassword('')
      setSetupPasswordConfirm('')

      if (signInErr) {
        setEmail(targetLoginEmail)
        setLoginMode('password')
        setAuthNotice('Dein Passwort wurde erfolgreich gespeichert! Bitte melde dich jetzt damit an.')
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Fehler beim Festlegen des Passworts.')
    } finally {
      setLoading(false)
    }
  }

  // Einheitlicher Passwort-Login (Owner, Partner, Mandanten & freigeschaltete Konten)
  const handleLogin = async (e: any) => {
    e.preventDefault()
    setLoading(true)
    setAuthError(null)
    setAuthNotice(null)

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    })

    if (error) {
      const lowerMsg = error.message.toLowerCase()
      if (lowerMsg.includes('invalid login credentials')) {
        setAuthError('Ungültige Zugangsdaten: Bitte prüfe E-Mail-Adresse und Passwort (oder nutze deinen Aktivierungslink bzw. den Reiter „Zugang anfragen“).')
      } else if (lowerMsg.includes('banned') || lowerMsg.includes('user_banned')) {
        if (defconLocked) {
          setAuthError(
            defconNotice ||
              'Vorübergehendes Sicherheits-Wartungsfenster aktiv. Ihre Akten und eingehenden Fristnachrichten sind vollständig geschützt.'
          )
        } else {
          setAuthError(
            'Ihr Zugang wurde zum Schutz Ihrer Mandantendaten vorübergehend sicherheitsisoliert. Bitte wenden Sie sich an den SONAR Support.'
          )
        }
      } else {
        setAuthError(error.message)
      }
    }
    setLoading(false)
  }

  // Reines B2B-Zugangs-Anfrageformular für neue Interessenten (ohne Magic Link!)
  const handleRequestAccess = async (e: any) => {
    e.preventDefault()
    const cleanEmail = email.trim().toLowerCase()
    const cleanName = requesterName.trim()
    const cleanFirma = requesterFirma.trim()
    const cleanTelefon = requesterTelefon.trim()
    const cleanWebseite = requesterWebseite.trim()

    if (!cleanEmail) return
    if (!cleanName || !cleanFirma || !cleanTelefon) {
      setAuthError('Bitte fülle alle Pflichtfelder (Name, Unternehmen und Telefonnummer) vollständig aus.')
      return
    }

    setLoading(true)
    setAuthError(null)
    setAuthNotice(null)

    try {
      const composedName = affiliateRef ? `${cleanName} | Ref: ${affiliateRef}` : cleanName

      const { data: gateRes, error: gateErr } = await supabase.rpc('check_or_request_demo_access', {
        p_email: cleanEmail,
        p_name: composedName,
        p_firma: cleanFirma,
        p_telefon: cleanTelefon,
        p_webseite: cleanWebseite || null
      })

      if (gateErr) {
        throw new Error(gateErr.message || 'Zugangs-Anfrage konnte nicht übermittelt werden.')
      }

      const accessStatus = gateRes?.status || 'requested'

      if (accessStatus === 'invalid_email') {
        setAuthError('Bitte gib eine gültige geschäftliche E-Mail-Adresse ein.')
        setLoading(false)
        return
      }

      if (accessStatus === 'rejected') {
        setAuthError('Für diese E-Mail-Adresse konnte aktuell kein Zugang freigeschaltet werden.')
        setLoading(false)
        return
      }

      if (accessStatus === 'requested') {
        setAuthNotice(
          `Anfrage erfolgreich übermittelt: Wir haben deine Zugangs-Anfrage für ${cleanEmail} erhalten. Nach kurzer Freigabe erhältst du einen persönlichen Aktivierungslink per E-Mail, über den du dein eigenes Passwort festlegen kannst.`
        )
        setLoading(false)
        return
      }

      if (accessStatus === 'already_pending') {
        setAuthNotice(
          `Deine Anfrage für ${cleanEmail} liegt uns bereits zur Prüfung vor. Sobald dein Zugang freigeschaltet ist, erhältst du deinen persönlichen Aktivierungslink per E-Mail.`
        )
        setLoading(false)
        return
      }

      // Falls status === 'approved' -> Direkt auf den Passwort-Reiter umschalten!
      setLoginMode('password')
      setAuthNotice(
        `Die Adresse ${cleanEmail} ist bereits freigeschaltet! Bitte melde dich mit deinem gewählten Passwort an (oder nutze den Aktivierungslink aus deiner Freigabe-E-Mail).`
      )
    } catch (err: any) {
      setAuthError(err.message || 'Verbindungsfehler bei der Zugangs-Anfrage.')
    } finally {
      setLoading(false)
    }
  }

  if (session && !setupToken) {
    return (
      <OrganSecurityGate session={session}>
      <LegalAcceptanceGate session={session}>
            <Dashboard session={session} />
          </LegalAcceptanceGate>
      </OrganSecurityGate>
    )
  }

  const legalOperator = getActiveLegalOperator()
  const loginModalTheme = {
    cardBg: '#0f172a',
    inputBg: '#020617',
    border: '#1e293b',
    textMain: '#ffffff',
    textMuted: '#94a3b8'
  }

  const inputBaseStyle = {
    padding: '12px 14px',
    width: '100%',
    borderRadius: '8px',
    border: '1px solid #475569',
    backgroundColor: '#020617',
    color: '#ffffff',
    fontSize: '14px',
    outline: 'none',
    boxSizing: 'border-box' as const
  }

  const labelBaseStyle = {
    display: 'block',
    fontSize: '11px',
    fontWeight: 'bold' as const,
    color: '#cbd5e1',
    marginBottom: '6px',
    textTransform: 'uppercase' as const
  }

  const footerBtnStyle = {
    background: 'transparent',
    border: 'none',
    color: '#00e5ff',
    cursor: 'pointer',
    fontSize: '11.5px',
    fontWeight: 'bold' as const,
    padding: '2px 0',
    textDecoration: 'underline'
  }

  const handleSkipToLogin = (e: any) => {
    e.preventDefault()
    const mainEl = document.getElementById('login-hauptinhalt')
    if (mainEl) {
      mainEl.focus()
      mainEl.scrollIntoView({ behavior: 'auto' })
    }
  }

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      alignItems: 'center',
      minHeight: '100vh',
      padding: '24px 16px 18px',
      backgroundColor: '#020617',
      color: '#ffffff',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      boxSizing: 'border-box'
    }}>
      <style>{`
        .sonar-login-skip {
          position: fixed;
          top: -120px;
          left: 16px;
          z-index: 10200;
          background: #0f172a;
          color: #ffffff;
          border: 2px solid #00e5ff;
          padding: 10px 16px;
          border-radius: 8px;
          font-size: 13.5px;
          font-weight: 800;
          text-decoration: none;
          box-shadow: 0 10px 25px rgba(0, 0, 0, 0.65);
          transition: top 0.15s ease;
        }
        .sonar-login-skip:focus,
        .sonar-login-skip:focus-visible {
          top: 12px;
        }
      `}</style>

      <a
        href="#login-hauptinhalt"
        className="sonar-login-skip"
        onClick={handleSkipToLogin}
      >
        Direkt zur Anmeldung springen
      </a>

      <LegalModal
        legalModalTab={legalModalTab}
        setLegalModalTab={setLegalModalTab}
        theme={loginModalTheme}
        activeColor="#00e5ff"
        isDarkMode={true}
      />

      <div style={{ flex: '1 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%' }}>
        <main
          id="login-hauptinhalt"
          tabIndex={-1}
          aria-labelledby="sonar-login-heading"
          style={{
            background: '#0f172a',
            border: '1px solid #1e293b',
            padding: isMobile ? '24px 20px' : '34px 32px',
            borderRadius: '16px',
            boxShadow: '0 20px 40px rgba(0, 0, 0, 0.6)',
            width: '100%',
            maxWidth: '480px',
            textAlign: 'center',
            boxSizing: 'border-box',
            outline: 'none'
          }}
        >
          {/* Branding Header */}
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
            <span aria-hidden="true" style={{ fontSize: '24px', fontWeight: 'bold', color: '#00e5ff', letterSpacing: '1px' }}>
              ((o))
            </span>
            <h1 id="sonar-login-heading" style={{ margin: 0, fontSize: '22px', fontWeight: 'bold', color: '#ffffff', letterSpacing: '0.5px' }}>
              SONAR COCKPIT
            </h1>
          </div>
          <p style={{ margin: '0 0 18px 0', fontSize: '13px', color: '#cbd5e1' }}>
            KI-gestütztes Unternehmens-, Dokumenten- &amp; Compliance-System
          </p>

          {/* STUFE 6.2d: RUHIGER DEFCON-SICHERHEITS-WARTUNGSHINWEIS (OWNER-LOGIN BLEIBT OFFEN) */}
          {defconLocked && (
            <div
              role="status"
              aria-live="polite"
              style={{
                marginBottom: '20px',
                padding: '12px 14px',
                borderRadius: '10px',
                backgroundColor: 'rgba(56, 189, 248, 0.14)',
                border: '1.5px solid #38bdf8',
                color: '#e0f2fe',
                fontSize: '12.5px',
                fontWeight: 600,
                textAlign: 'left',
                lineHeight: '1.5'
              }}
            >
              <div style={{ color: '#7dd3fc', fontWeight: 900, fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: '4px' }}>
                🛡️ Sicherheits-Wartungsfenster aktiv
              </div>
              <div>
                {defconNotice ||
                  'Vorübergehendes Sicherheits-Wartungsfenster aktiv. Ihre Akten und eingehenden Fristnachrichten sind vollständig geschützt.'}
              </div>
            </div>
          )}

          {/* GLOBALER WARTUNGS- & UPDATE-HINWEIS (STEUERBAR IM ADMIN SUPPORT-CENTER) */}
          {maintenanceActive && (
            <div
              role="status"
              aria-live="polite"
              style={{
                marginBottom: '20px',
                padding: '12px 14px',
                borderRadius: '10px',
                backgroundColor: 'rgba(245, 158, 11, 0.14)',
                border: '1.5px solid #f59e0b',
                color: '#fde68a',
                fontSize: '12.5px',
                fontWeight: 600,
                textAlign: 'left',
                lineHeight: '1.5'
              }}
            >
              <div style={{ color: '#fbbf24', fontWeight: 900, fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: '4px' }}>
                ⚠ Aktueller System- &amp; Update-Hinweis
              </div>
              <div>{maintenanceMessage}</div>
            </div>
          )}

          {setupChecking ? (
            <div role="status" aria-live="polite" style={{ padding: '26px 12px', color: '#00e5ff', fontSize: '14px', fontWeight: 'bold' }}>
              Prüfe persönlichen Aktivierungslink...
            </div>
          ) : setupToken && setupValid ? (
            /* --- VARIANTE B: EIGENES PASSWORT FESTLEGEN ÜBER EINMAL-AKTIVIERUNGSLINK --- */
            <form onSubmit={handleCompleteSetup} style={{ display: 'flex', flexDirection: 'column', gap: '14px', textAlign: 'left' }}>
              <div style={{
                padding: '12px 14px',
                borderRadius: '10px',
                backgroundColor: 'rgba(0, 229, 255, 0.08)',
                border: '1px solid rgba(0, 229, 255, 0.35)',
                color: '#e2e8f0',
                fontSize: '13px',
                lineHeight: '1.5'
              }}>
                <div style={{ color: '#00e5ff', fontWeight: 'bold', marginBottom: '4px' }}>
                  Zugangs-Aktivierung{setupName ? ` für ${setupName}` : ''}{setupFirma ? ` (${setupFirma})` : ''}
                </div>
                <div>
                  Bitte vergebe jetzt dein persönliches Passwort für <strong>{setupEmail}</strong>. Danach wirst du direkt im SONAR Cockpit angemeldet.
                </div>
              </div>

              <div>
                <label htmlFor="sonar-setup-email" style={labelBaseStyle}>
                  Freigeschaltete E-Mail-Adresse
                </label>
                <input
                  id="sonar-setup-email"
                  type="email"
                  autoComplete="username"
                  value={setupEmail}
                  readOnly
                  style={{ ...inputBaseStyle, opacity: 0.75, cursor: 'not-allowed' }}
                />
              </div>

              <div>
                <label htmlFor="sonar-setup-pwd" style={labelBaseStyle}>
                  Eigenes Passwort wählen (mind. 8 Zeichen)*
                </label>
                <input
                  id="sonar-setup-pwd"
                  type="password"
                  autoComplete="new-password"
                  required
                  aria-required="true"
                  minLength={8}
                  placeholder="Mindestens 8 Zeichen..."
                  value={setupPassword}
                  onChange={(e) => setSetupPassword(e.target.value)}
                  style={inputBaseStyle}
                />
              </div>

              <div>
                <label htmlFor="sonar-setup-pwd-confirm" style={labelBaseStyle}>
                  Passwort wiederholen*
                </label>
                <input
                  id="sonar-setup-pwd-confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  aria-required="true"
                  minLength={8}
                  placeholder="Passwort bestätigen..."
                  value={setupPasswordConfirm}
                  onChange={(e) => setSetupPasswordConfirm(e.target.value)}
                  style={inputBaseStyle}
                />
              </div>

              {authError && (
                <div role="alert" aria-live="assertive" style={{
                  padding: '10px 12px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(244, 63, 94, 0.12)',
                  border: '1px solid #f43f5e',
                  color: '#fda4af',
                  fontSize: '13px',
                  lineHeight: '1.45'
                }}>
                  {authError}
                </div>
              )}

              <button
                disabled={loading}
                type="submit"
                style={{
                  marginTop: '6px',
                  padding: '13px',
                  width: '100%',
                  backgroundColor: '#10b981',
                  color: '#020617',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: loading ? 'wait' : 'pointer',
                  fontWeight: 900,
                  fontSize: '14px',
                  boxShadow: '0 4px 14px rgba(16, 185, 129, 0.25)',
                  opacity: loading ? 0.7 : 1
                }}
              >
                {loading ? 'Speichere Passwort & melde an...' : 'Passwort speichern & im Cockpit starten'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setSetupToken(null)
                  setSetupValid(false)
                  setAuthError(null)
                  if (typeof window !== 'undefined') {
                    window.history.replaceState({}, '', window.location.pathname)
                  }
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#cbd5e1',
                  fontSize: '12px',
                  cursor: 'pointer',
                  textAlign: 'center',
                  textDecoration: 'underline',
                  marginTop: '2px'
                }}
              >
                Abbrechen und zurück zum regulären Login
              </button>
            </form>
          ) : (
            <>
              {/* Umschalter: Unternehmens-Login (Passwort) vs. Zugang anfragen */}
              <div
                role="tablist"
                aria-label="Anmelde- oder Anfrage-Modus wählen"
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '6px',
                  background: '#020617',
                  padding: '5px',
                  borderRadius: '10px',
                  border: '1px solid #1e293b',
                  marginBottom: '20px'
                }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={loginMode === 'password'}
                  onClick={() => { setLoginMode('password'); setAuthError(null); setAuthNotice(null); }}
                  style={{
                    padding: '9px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: '13px',
                    fontWeight: 'bold',
                    backgroundColor: loginMode === 'password' ? '#00e5ff' : 'transparent',
                    color: loginMode === 'password' ? '#020617' : '#cbd5e1',
                    transition: 'all 0.2s ease'
                  }}
                >
                  Unternehmens-Login
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={loginMode === 'request'}
                  onClick={() => { setLoginMode('request'); setAuthError(null); setAuthNotice(null); }}
                  style={{
                    padding: '9px 10px',
                    borderRadius: '7px',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: '13px',
                    fontWeight: 'bold',
                    backgroundColor: loginMode === 'request' ? '#00e5ff' : 'transparent',
                    color: loginMode === 'request' ? '#020617' : '#cbd5e1',
                    transition: 'all 0.2s ease'
                  }}
                >
                  Zugang anfragen
                </button>
              </div>

              {/* Formular */}
              <form onSubmit={loginMode === 'password' ? handleLogin : handleRequestAccess} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ textAlign: 'left' }}>
                  <label htmlFor="sonar-auth-email" style={labelBaseStyle}>
                    Geschäftliche E-Mail-Adresse*
                  </label>
                  <input
                    id="sonar-auth-email"
                    type="email"
                    autoComplete="email"
                    aria-required="true"
                    placeholder="name@unternehmen.de"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    style={inputBaseStyle}
                  />
                </div>

                {loginMode === 'request' && (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '10px', textAlign: 'left' }}>
                      <div>
                        <label htmlFor="sonar-req-name" style={labelBaseStyle}>
                          Ihr Name*
                        </label>
                        <input
                          id="sonar-req-name"
                          type="text"
                          autoComplete="name"
                          required
                          aria-required="true"
                          placeholder="z.B. Max Mustermann"
                          value={requesterName}
                          onChange={(e) => setRequesterName(e.target.value)}
                          style={inputBaseStyle}
                        />
                      </div>
                      <div>
                        <label htmlFor="sonar-req-firma" style={labelBaseStyle}>
                          Unternehmen / Firma*
                        </label>
                        <input
                          id="sonar-req-firma"
                          type="text"
                          autoComplete="organization"
                          required
                          aria-required="true"
                          placeholder="z.B. Muster GmbH"
                          value={requesterFirma}
                          onChange={(e) => setRequesterFirma(e.target.value)}
                          style={inputBaseStyle}
                        />
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '10px', textAlign: 'left' }}>
                      <div>
                        <label htmlFor="sonar-req-phone" style={labelBaseStyle}>
                          Telefonnummer*
                        </label>
                        <input
                          id="sonar-req-phone"
                          type="tel"
                          autoComplete="tel"
                          required
                          aria-required="true"
                          placeholder="z.B. +49 170 1234567"
                          value={requesterTelefon}
                          onChange={(e) => setRequesterTelefon(e.target.value)}
                          style={inputBaseStyle}
                        />
                      </div>
                      <div>
                        <label htmlFor="sonar-req-web" style={labelBaseStyle}>
                          Webseite (optional)
                        </label>
                        <input
                          id="sonar-req-web"
                          type="text"
                          autoComplete="url"
                          placeholder="z.B. www.unternehmen.de"
                          value={requesterWebseite}
                          onChange={(e) => setRequesterWebseite(e.target.value)}
                          style={inputBaseStyle}
                        />
                      </div>
                    </div>
                  </>
                )}

                {loginMode === 'password' && (
                  <div style={{ textAlign: 'left' }}>
                    <label htmlFor="sonar-auth-password" style={labelBaseStyle}>
                      Passwort*
                    </label>
                    <input
                      id="sonar-auth-password"
                      type="password"
                      autoComplete="current-password"
                      aria-required="true"
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      style={inputBaseStyle}
                    />
                  </div>
                )}

                {authError && (
                  <div role="alert" aria-live="assertive" style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(244, 63, 94, 0.12)',
                    border: '1px solid #f43f5e',
                    color: '#fda4af',
                    fontSize: '13px',
                    textAlign: 'left',
                    lineHeight: '1.45'
                  }}>
                    {authError}
                  </div>
                )}

                {authNotice && (
                  <div role="status" aria-live="polite" style={{
                    padding: '12px 14px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(16, 185, 129, 0.12)',
                    border: '1px solid #10b981',
                    color: '#6ee7b7',
                    fontSize: '13px',
                    textAlign: 'left',
                    lineHeight: '1.45'
                  }}>
                    {authNotice}
                  </div>
                )}

                <button
                  disabled={loading}
                  type="submit"
                  style={{
                    marginTop: '6px',
                    padding: '13px',
                    width: '100%',
                    backgroundColor: '#00e5ff',
                    color: '#020617',
                    border: 'none',
                    borderRadius: '8px',
                    cursor: loading ? 'wait' : 'pointer',
                    fontWeight: 'bold',
                    fontSize: '14px',
                    boxShadow: '0 4px 14px rgba(0, 229, 255, 0.25)',
                    opacity: loading ? 0.7 : 1
                  }}
                >
                  {loading
                    ? 'Prüfe Zugang...'
                    : loginMode === 'password'
                      ? 'Im Cockpit anmelden'
                      : 'Zugang anfragen'}
                </button>
              </form>

              {loginMode === 'request' && (
                <p style={{ marginTop: '14px', marginBottom: 0, fontSize: '12px', color: '#94a3b8', lineHeight: '1.5' }}>
                  Reines B2B-Angebot (§ 14 BGB). Nach kurzer Prüfung Ihrer Anfrage erhalten Sie einen persönlichen Aktivierungslink per E-Mail (Hinweise unter{' '}
                  <button
                    type="button"
                    onClick={() => setLegalModalTab('datenschutz')}
                    style={{ ...footerBtnStyle, fontSize: '12px' }}
                  >
                    Datenschutz
                  </button>
                  ).
                </p>
              )}

              {/* ABMAHNSICHERE TECHNISCHE ARCHITEKTUR- & VERTRAUENS-SIEGEL (§ 5 UWG KONFORM) */}
              <div
                role="region"
                aria-label="Technische Sicherheitsmerkmale"
                style={{
                  marginTop: '20px',
                  paddingTop: '14px',
                  borderTop: '1px solid #1e293b',
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '8px',
                  textAlign: 'left',
                  fontSize: '11px',
                  color: '#94a3b8'
                }}
              >
                <div>✓ <strong style={{ color: '#e2e8f0' }}>Privacy-Shield</strong> (PII-Maskierung)</div>
                <div>✓ <strong style={{ color: '#e2e8f0' }}>Mandantenisoliert</strong> (RLS &amp; TLS)</div>
                <div>✓ <strong style={{ color: '#e2e8f0' }}>DSGVO &amp; KI-VO</strong> (0 Tracker)</div>
                <div>✓ <strong style={{ color: '#e2e8f0' }}>WCAG 2.1 AA</strong> orientiert</div>
              </div>
            </>
          )}
        </main>
      </div>

      {/* PFLICHT-RECHTS- & BARRIEREFREIHEITS-FOOTER VOR DEM LOGIN (§ 5 DDG / DSGVO / BFSG) */}
      <footer
        style={{
          width: '100%',
          maxWidth: '920px',
          marginTop: '24px',
          paddingTop: '14px',
          borderTop: '1px solid #1e293b',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          fontSize: '11.5px',
          color: '#94a3b8'
        }}
      >
        <span>{legalOperator?.footerCopyrightLine || '© 2026 SONAR Cockpit'}</span>

        <nav aria-label="Rechtliche Hinweise und Barrierefreiheit" style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" onClick={() => setLegalModalTab('impressum')} style={footerBtnStyle}>
            Impressum (§ 5 DDG)
          </button>
          <button type="button" onClick={() => setLegalModalTab('datenschutz')} style={footerBtnStyle}>
            Datenschutz (DSGVO / KI-VO)
          </button>
          <button type="button" onClick={() => setLegalModalTab('haftung')} style={footerBtnStyle}>
            Lizenz &amp; RDG/StBerG
          </button>
          <button type="button" onClick={() => setLegalModalTab('barrierefreiheit')} style={footerBtnStyle}>
            Barrierefreiheit (BFSG / WCAG)
          </button>
        </nav>
      </footer>
    </div>
  )
}