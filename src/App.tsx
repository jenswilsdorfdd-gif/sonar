import { useState, useEffect } from 'react'
import { supabase } from './supabaseClient'
// @ts-ignore
import Dashboard from './Dashboard'
// @ts-ignore
import Icon from './Icon'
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

  // --- STUFE 6.4b: EINHEITLICHES SONAR PAPIER-WEISS- & 3-FARBEN-DESIGN FÜR LOGIN, DEMO-ANFRAGE & AKTIVIERUNG ---
  const legalOperator = getActiveLegalOperator()
  const colors = {
    pageBg: '#F4F3EE',
    cardBg: '#FDFCF9',
    inputBg: '#F9F8F4',
    border: '#D5D9E0',
    inputBorder: '#CBD5E1',
    textMain: '#0B1329',
    textMuted: '#475569',
    primaryBlue: '#0F3D6E',
    primaryBlueHover: '#0B2B4E',
    softBlueBg: '#EBF4FC',
    softBlueBorder: '#B8D4EE',
    orangeAccent: '#C2410C',
    orangeSoftBg: '#FFF7ED',
    orangeBorder: '#FDBA74',
    dangerRed: '#DC2626',
    dangerSoftBg: '#FEF2F2',
    dangerBorder: '#FCA5A5',
    dangerText: '#991B1B'
  }

  const loginModalTheme = {
    cardBg: colors.cardBg,
    inputBg: colors.inputBg,
    border: colors.border,
    textMain: colors.textMain,
    textMuted: colors.textMuted
  }

  const inputBaseStyle = {
    padding: '12px 14px',
    width: '100%',
    borderRadius: '8px',
    border: `1px solid ${colors.inputBorder}`,
    backgroundColor: colors.inputBg,
    color: colors.textMain,
    fontSize: '14px',
    outline: 'none',
    boxSizing: 'border-box' as const
  }

  const labelBaseStyle = {
    display: 'block',
    fontSize: '11.5px',
    fontWeight: 700,
    color: colors.textMuted,
    marginBottom: '6px',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.02em'
  }

  const footerBtnStyle = {
    background: 'transparent',
    border: 'none',
    color: colors.primaryBlue,
    cursor: 'pointer',
    fontSize: '11.5px',
    fontWeight: 700,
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
      backgroundColor: colors.pageBg,
      color: colors.textMain,
      fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
      boxSizing: 'border-box'
    }}>
      <style>{`
        html, body, #root {
          margin: 0 !important;
          padding: 0 !important;
          width: 100% !important;
          min-height: 100vh !important;
          background-color: #F4F3EE !important;
          color: #0B1329;
        }
        .sonar-login-skip {
          position: fixed;
          top: -120px;
          left: 16px;
          z-index: 10200;
          background: #0F3D6E;
          color: #FFFFFF;
          border: 2px solid #0B1329;
          padding: 10px 16px;
          border-radius: 8px;
          font-size: 13.5px;
          font-weight: 800;
          text-decoration: none;
          box-shadow: 0 10px 25px rgba(15, 61, 110, 0.25);
          transition: top 0.15s ease;
        }
        .sonar-login-skip:focus,
        .sonar-login-skip:focus-visible {
          top: 12px;
        }
        .sonar-login-input:focus {
          border-color: #0F3D6E !important;
          box-shadow: 0 0 0 3px rgba(15, 61, 110, 0.12);
        }
        .sonar-login-submit:hover:not(:disabled) {
          background-color: #0B2B4E !important;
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
        activeColor={colors.primaryBlue}
        isDarkMode={false}
      />

      <div style={{ flex: '1 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%' }}>
        <main
          id="login-hauptinhalt"
          tabIndex={-1}
          aria-labelledby="sonar-login-heading"
          style={{
            background: colors.cardBg,
            border: `1px solid ${colors.border}`,
            borderTop: `3px solid ${colors.primaryBlue}`,
            padding: isMobile ? '24px 20px' : '34px 32px',
            borderRadius: '14px',
            boxShadow: '0 14px 36px rgba(15, 61, 110, 0.08)',
            width: '100%',
            maxWidth: '480px',
            textAlign: 'center',
            boxSizing: 'border-box',
            outline: 'none'
          }}
        >
          {/* Branding Header */}
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
            <Icon name="signal" size={26} style={{ color: colors.primaryBlue, flexShrink: 0 }} />
            <h1 id="sonar-login-heading" style={{ margin: 0, fontSize: '22px', fontWeight: 800, color: colors.textMain, letterSpacing: '0.02em' }}>
              SONAR COCKPIT
            </h1>
          </div>
          <p style={{ margin: '0 0 20px 0', fontSize: '13px', color: colors.textMuted, fontWeight: 500 }}>
            KI-gestütztes Unternehmens-, Dokumenten- &amp; Compliance-System
          </p>

          {/* STUFE 6.2d: RUHIGER DEFCON-SICHERHEITS-WARTUNGSHINWEIS (OWNER-LOGIN BLEIBT OFFEN) */}
          {defconLocked && (
            <div
              role="status"
              aria-live="polite"
              style={{
                marginBottom: '18px',
                padding: '12px 14px',
                borderRadius: '10px',
                backgroundColor: colors.softBlueBg,
                border: `1px solid ${colors.softBlueBorder}`,
                borderLeft: `4px solid ${colors.primaryBlue}`,
                color: colors.textMain,
                fontSize: '12.5px',
                fontWeight: 500,
                textAlign: 'left',
                lineHeight: 1.5
              }}
            >
              <div style={{ color: colors.primaryBlue, fontWeight: 800, fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Icon name="shield" size={14} />
                <span>Sicherheits-Wartungsfenster aktiv</span>
              </div>
              <div>
                {defconNotice ||
                  'Vorübergehendes Sicherheits-Wartungsfenster aktiv. Ihre Akten und eingehenden Fristnachrichten sind vollständig geschützt.'}
              </div>
            </div>
          )}

          {/* GLOBALER WARTUNGS- & UPDATE-HINWEIS (WEBSEITEN-ORANGE) */}
          {maintenanceActive && (
            <div
              role="status"
              aria-live="polite"
              style={{
                marginBottom: '18px',
                padding: '12px 14px',
                borderRadius: '10px',
                backgroundColor: colors.orangeSoftBg,
                border: `1px solid ${colors.orangeBorder}`,
                borderLeft: `4px solid ${colors.orangeAccent}`,
                color: colors.textMain,
                fontSize: '12.5px',
                fontWeight: 500,
                textAlign: 'left',
                lineHeight: 1.5
              }}
            >
              <div style={{ color: colors.orangeAccent, fontWeight: 800, fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Icon name="alert" size={14} />
                <span>Aktueller System- &amp; Update-Hinweis</span>
              </div>
              <div>{maintenanceMessage}</div>
            </div>
          )}

          {setupChecking ? (
            <div role="status" aria-live="polite" style={{ padding: '26px 12px', color: colors.primaryBlue, fontSize: '14px', fontWeight: 700 }}>
              Prüfe persönlichen Aktivierungslink...
            </div>
          ) : setupToken && setupValid ? (
            /* --- VARIANTE B: EIGENES PASSWORT FESTLEGEN ÜBER EINMAL-AKTIVIERUNGSLINK --- */
            <form onSubmit={handleCompleteSetup} style={{ display: 'flex', flexDirection: 'column', gap: '14px', textAlign: 'left' }}>
              <div style={{
                padding: '12px 14px',
                borderRadius: '10px',
                backgroundColor: colors.softBlueBg,
                border: `1px solid ${colors.softBlueBorder}`,
                color: colors.textMain,
                fontSize: '13px',
                lineHeight: 1.5
              }}>
                <div style={{ color: colors.primaryBlue, fontWeight: 800, marginBottom: '4px' }}>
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
                  style={{ ...inputBaseStyle, opacity: 0.72, cursor: 'not-allowed' }}
                />
              </div>

              <div>
                <label htmlFor="sonar-setup-pwd" style={labelBaseStyle}>
                  Eigenes Passwort wählen (mind. 8 Zeichen)*
                </label>
                <input
                  id="sonar-setup-pwd"
                  className="sonar-login-input"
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
                  className="sonar-login-input"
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
                  backgroundColor: colors.dangerSoftBg,
                  border: `1px solid ${colors.dangerBorder}`,
                  color: colors.dangerText,
                  fontSize: '13px',
                  fontWeight: 600,
                  lineHeight: 1.45
                }}>
                  {authError}
                </div>
              )}

              <button
                disabled={loading}
                type="submit"
                className="sonar-login-submit"
                style={{
                  marginTop: '6px',
                  padding: '13px',
                  width: '100%',
                  backgroundColor: colors.primaryBlue,
                  color: '#FFFFFF',
                  border: `1px solid ${colors.primaryBlue}`,
                  borderRadius: '8px',
                  cursor: loading ? 'wait' : 'pointer',
                  fontWeight: 800,
                  fontSize: '14px',
                  opacity: loading ? 0.7 : 1,
                  transition: 'background-color 0.15s ease'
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
                  color: colors.textMuted,
                  fontSize: '12px',
                  fontWeight: 600,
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
                  background: colors.softBlueBg,
                  padding: '5px',
                  borderRadius: '10px',
                  border: `1px solid ${colors.softBlueBorder}`,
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
                    fontWeight: 800,
                    backgroundColor: loginMode === 'password' ? colors.primaryBlue : 'transparent',
                    color: loginMode === 'password' ? '#FFFFFF' : colors.primaryBlue,
                    transition: 'all 0.15s ease'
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
                    fontWeight: 800,
                    backgroundColor: loginMode === 'request' ? colors.primaryBlue : 'transparent',
                    color: loginMode === 'request' ? '#FFFFFF' : colors.primaryBlue,
                    transition: 'all 0.15s ease'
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
                    className="sonar-login-input"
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
                          className="sonar-login-input"
                          type="text"
                          autoComplete="name"
                          required
                          aria-required="true"
                          placeholder="z. B. Max Mustermann"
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
                          className="sonar-login-input"
                          type="text"
                          autoComplete="organization"
                          required
                          aria-required="true"
                          placeholder="z. B. Muster GmbH"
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
                          className="sonar-login-input"
                          type="tel"
                          autoComplete="tel"
                          required
                          aria-required="true"
                          placeholder="z. B. +49 170 1234567"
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
                          className="sonar-login-input"
                          type="text"
                          autoComplete="url"
                          placeholder="z. B. www.unternehmen.de"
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
                      className="sonar-login-input"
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
                    backgroundColor: colors.dangerSoftBg,
                    border: `1px solid ${colors.dangerBorder}`,
                    color: colors.dangerText,
                    fontSize: '13px',
                    fontWeight: 600,
                    textAlign: 'left',
                    lineHeight: 1.45
                  }}>
                    {authError}
                  </div>
                )}

                {authNotice && (
                  <div role="status" aria-live="polite" style={{
                    padding: '12px 14px',
                    borderRadius: '8px',
                    backgroundColor: colors.softBlueBg,
                    border: `1px solid ${colors.softBlueBorder}`,
                    color: colors.primaryBlue,
                    fontSize: '13px',
                    fontWeight: 600,
                    textAlign: 'left',
                    lineHeight: 1.45
                  }}>
                    {authNotice}
                  </div>
                )}

                <button
                  disabled={loading}
                  type="submit"
                  className="sonar-login-submit"
                  style={{
                    marginTop: '6px',
                    padding: '13px',
                    width: '100%',
                    backgroundColor: colors.primaryBlue,
                    color: '#FFFFFF',
                    border: `1px solid ${colors.primaryBlue}`,
                    borderRadius: '8px',
                    cursor: loading ? 'wait' : 'pointer',
                    fontWeight: 800,
                    fontSize: '14px',
                    opacity: loading ? 0.7 : 1,
                    transition: 'background-color 0.15s ease'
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
                <p style={{ marginTop: '14px', marginBottom: 0, fontSize: '12px', color: colors.textMuted, lineHeight: 1.5 }}>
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
                  borderTop: `1px solid ${colors.border}`,
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '8px',
                  textAlign: 'left',
                  fontSize: '11.5px',
                  color: colors.textMuted
                }}
              >
                <div>✓ <strong style={{ color: colors.textMain }}>Privacy-Shield</strong> (PII-Maskierung)</div>
                <div>✓ <strong style={{ color: colors.textMain }}>Mandantenisoliert</strong> (RLS &amp; TLS)</div>
                <div>✓ <strong style={{ color: colors.textMain }}>DSGVO &amp; KI-VO</strong> (0 Tracker)</div>
                <div>✓ <strong style={{ color: colors.textMain }}>WCAG 2.1 AA</strong> orientiert</div>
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
          borderTop: `1px solid ${colors.border}`,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          fontSize: '11.5px',
          color: colors.textMuted
        }}
      >
        <span style={{ fontWeight: 600, color: colors.textMain }}>
          {legalOperator?.footerCopyrightLine || '© 2026 SONAR Cockpit'}
        </span>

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
