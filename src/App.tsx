import { useState, useEffect } from 'react'
import { supabase } from './supabaseClient'
// @ts-ignore
import Dashboard from './Dashboard'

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

  // Login-Modus ('password' | 'request') & Status-Meldungen
  const [loginMode, setLoginMode] = useState<'password' | 'request'>('password')
  const [authNotice, setAuthNotice] = useState<string | null>(null)
  const [authError, setAuthError] = useState<string | null>(null)

  // Responsive State für die Login-Box
  const [isMobile, setIsMobile] = useState(false)

  useEffect(() => {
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

  // Lädt den globalen Wartungshinweis für die Login-Seite (inkl. Echtzeit-Aktualisierung)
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

    fetchMaintenanceStatus()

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
      if (error.message.toLowerCase().includes('invalid login credentials')) {
        setAuthError('Ungültige Zugangsdaten: Bitte prüfe E-Mail-Adresse und Passwort (oder nutze deinen Aktivierungslink bzw. den Reiter „Zugang anfragen“).')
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
    return <Dashboard session={session} />
  }

  const inputBaseStyle = {
    padding: '12px 14px',
    width: '100%',
    borderRadius: '8px',
    border: '1px solid #334155',
    backgroundColor: '#020617',
    color: '#ffffff',
    fontSize: '14px',
    outline: 'none',
    boxSizing: 'border-box' as const
  }

  return (
    <div style={{
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      minHeight: '100vh',
      padding: '20px',
      backgroundColor: '#020617',
      color: '#ffffff',
      fontFamily: 'system-ui, -apple-system, sans-serif'
    }}>
      <div style={{
        background: '#0f172a',
        border: '1px solid #1e293b',
        padding: isMobile ? '24px 20px' : '36px 32px',
        borderRadius: '16px',
        boxShadow: '0 20px 40px rgba(0, 0, 0, 0.6)',
        width: '100%',
        maxWidth: '470px',
        textAlign: 'center',
        boxSizing: 'border-box'
      }}>
        {/* Branding Header */}
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
          <span style={{ fontSize: '24px', fontWeight: 'bold', color: '#00e5ff', letterSpacing: '1px' }}>
            ((o))
          </span>
          <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 'bold', color: '#ffffff', letterSpacing: '0.5px' }}>
            SONAR COCKPIT
          </h1>
        </div>
        <p style={{ margin: '0 0 20px 0', fontSize: '13px', color: '#94a3b8' }}>
          KI-gestütztes Unternehmens-, Dokumenten- &amp; Compliance-System
        </p>

        {/* GLOBALER WARTUNGS- & UPDATE-HINWEIS (STEUERBAR IM ADMIN SUPPORT-CENTER) */}
        {maintenanceActive && (
          <div style={{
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
          }}>
            <div style={{ color: '#fbbf24', fontWeight: 900, fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: '4px' }}>
              ⚠ Aktueller System- &amp; Update-Hinweis
            </div>
            <div>{maintenanceMessage}</div>
          </div>
        )}

        {setupChecking ? (
          <div style={{ padding: '26px 12px', color: '#00e5ff', fontSize: '14px', fontWeight: 'bold' }}>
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
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#94a3b8', marginBottom: '6px', textTransform: 'uppercase' }}>
                Freigeschaltete E-Mail-Adresse
              </label>
              <input
                type="email"
                value={setupEmail}
                readOnly
                style={{ ...inputBaseStyle, opacity: 0.75, cursor: 'not-allowed' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#94a3b8', marginBottom: '6px', textTransform: 'uppercase' }}>
                Eigenes Passwort wählen (mind. 8 Zeichen)*
              </label>
              <input
                type="password"
                required
                minLength={8}
                placeholder="Mindestens 8 Zeichen..."
                value={setupPassword}
                onChange={(e) => setSetupPassword(e.target.value)}
                style={inputBaseStyle}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#94a3b8', marginBottom: '6px', textTransform: 'uppercase' }}>
                Passwort wiederholen*
              </label>
              <input
                type="password"
                required
                minLength={8}
                placeholder="Passwort bestätigen..."
                value={setupPasswordConfirm}
                onChange={(e) => setSetupPasswordConfirm(e.target.value)}
                style={inputBaseStyle}
              />
            </div>

            {authError && (
              <div style={{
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
                color: '#94a3b8',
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
            <div style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '6px',
              background: '#020617',
              padding: '5px',
              borderRadius: '10px',
              border: '1px solid #1e293b',
              marginBottom: '22px'
            }}>
              <button
                type="button"
                onClick={() => { setLoginMode('password'); setAuthError(null); setAuthNotice(null); }}
                style={{
                  padding: '9px 10px',
                  borderRadius: '7px',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: 'bold',
                  backgroundColor: loginMode === 'password' ? '#00e5ff' : 'transparent',
                  color: loginMode === 'password' ? '#020617' : '#94a3b8',
                  transition: 'all 0.2s ease'
                }}
              >
                Unternehmens-Login
              </button>
              <button
                type="button"
                onClick={() => { setLoginMode('request'); setAuthError(null); setAuthNotice(null); }}
                style={{
                  padding: '9px 10px',
                  borderRadius: '7px',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: 'bold',
                  backgroundColor: loginMode === 'request' ? '#00e5ff' : 'transparent',
                  color: loginMode === 'request' ? '#020617' : '#94a3b8',
                  transition: 'all 0.2s ease'
                }}
              >
                Zugang anfragen
              </button>
            </div>

            {/* Formular */}
            <form onSubmit={loginMode === 'password' ? handleLogin : handleRequestAccess} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ textAlign: 'left' }}>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#94a3b8', marginBottom: '6px', textTransform: 'uppercase' }}>
                  Geschäftliche E-Mail-Adresse*
                </label>
                <input
                  type="email"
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
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#94a3b8', marginBottom: '6px', textTransform: 'uppercase' }}>
                        Ihr Name*
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="z.B. Max Mustermann"
                        value={requesterName}
                        onChange={(e) => setRequesterName(e.target.value)}
                        style={inputBaseStyle}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#94a3b8', marginBottom: '6px', textTransform: 'uppercase' }}>
                        Unternehmen / Firma*
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="z.B. Muster GmbH"
                        value={requesterFirma}
                        onChange={(e) => setRequesterFirma(e.target.value)}
                        style={inputBaseStyle}
                      />
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '10px', textAlign: 'left' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#94a3b8', marginBottom: '6px', textTransform: 'uppercase' }}>
                        Telefonnummer*
                      </label>
                      <input
                        type="tel"
                        required
                        placeholder="z.B. +49 170 1234567"
                        value={requesterTelefon}
                        onChange={(e) => setRequesterTelefon(e.target.value)}
                        style={inputBaseStyle}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#94a3b8', marginBottom: '6px', textTransform: 'uppercase' }}>
                        Webseite (optional)
                      </label>
                      <input
                        type="text"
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
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: '#94a3b8', marginBottom: '6px', textTransform: 'uppercase' }}>
                    Passwort
                  </label>
                  <input
                    type="password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    style={inputBaseStyle}
                  />
                </div>
              )}

              {authError && (
                <div style={{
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
                <div style={{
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
              <p style={{ marginTop: '16px', marginBottom: 0, fontSize: '11.5px', color: '#64748b', lineHeight: '1.45' }}>
                Nach kurzer Prüfung Ihrer B2B-Anfrage erhalten Sie einen persönlichen Aktivierungslink per E-Mail, über den Sie Ihr eigenes Passwort vergeben können.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
