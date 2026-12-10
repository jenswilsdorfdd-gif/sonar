import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import { runEuDataActZipExport } from './utils/euDataActZipExporter';

// Erzeugt einen stabilen, datensparsamen SHA-256-Geräte-Fingerprint für das 30-Tage-2FA-Gerätevertrauen
async function computeCockpitDeviceHash() {
  let seed = '';
  try {
    seed = localStorage.getItem('sonar_device_id_v1') || '';
    if (!seed) {
      seed =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem('sonar_device_id_v1', seed);
    }
  } catch {
    seed = `${Date.now()}-fallback`;
  }
  const raw = `${seed}|${typeof navigator !== 'undefined' ? navigator.userAgent : 'browser'}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `dev_${seed.replace(/[^a-zA-Z0-9]/g, '')}_fallback123456`;
}

// Live-Gatekeeper-Hook: Überwacht DEFCON-Lockdown, Einzel-Quarantäne und fremde 2FA-Geräte
export function useCockpitSecurityGate(session) {
  const [gateState, setGateState] = useState({
    checking: Boolean(session?.user?.id),
    allowed: true,
    ownerBypass: false,
    globalLockdown: false,
    tenantQuarantined: false,
    userMessage: ''
  });
  const [mfaPrompt, setMfaPrompt] = useState({
    required: false,
    factorId: null
  });

  const refreshSecurityGate = useCallback(async () => {
    if (!session?.user?.id) {
      setGateState((prev) => ({ ...prev, checking: false, allowed: true }));
      return;
    }

    try {
      const { data, error } = await supabase.rpc('get_sonar_security_gate_state');
      if (!error && data) {
        setGateState({
          checking: false,
          allowed: data.allowed !== false,
          ownerBypass: Boolean(data.owner_bypass),
          globalLockdown: Boolean(data.global_lockdown),
          tenantQuarantined: Boolean(data.tenant_quarantined),
          userMessage: String(data.user_message || '')
        });
      } else {
        setGateState((prev) => ({ ...prev, checking: false, allowed: true }));
      }
    } catch {
      setGateState((prev) => ({ ...prev, checking: false, allowed: true }));
    }

    // Nervfreie 2FA-Prüfung: Nur abfragen, wenn TOTP aktiv, aktuelle Sitzung noch aal1 und Gerät unbekannt ist
    try {
      const [{ data: aal }, { data: factors }] = await Promise.all([
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        supabase.auth.mfa.listFactors()
      ]);
      const verifiedTotp = (factors?.totp || []).filter((f) => f.status === 'verified');
      if (verifiedTotp.length > 0 && aal?.currentLevel !== 'aal2') {
        const deviceHash = await computeCockpitDeviceHash();
        const { data: devRes } = await supabase.rpc('check_my_trusted_device', {
          p_device_hash: deviceHash
        });
        if (!devRes?.trusted) {
          setMfaPrompt({ required: true, factorId: verifiedTotp[0].id });
        } else {
          setMfaPrompt({ required: false, factorId: null });
        }
      } else {
        setMfaPrompt({ required: false, factorId: null });
      }
    } catch {
      // Stiller Fallback, falls TOTP-MFA im Projekt noch nicht aktiviert ist
    }
  }, [session?.user?.id]);

  useEffect(() => {
    refreshSecurityGate();
    if (!session?.user?.id) return;

    const channel = supabase
      .channel('sonar_cockpit_security_gate_watch')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sonar_security_lockdown_state' },
        () => refreshSecurityGate()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sonar_tenant_quarantine' },
        () => refreshSecurityGate()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id, refreshSecurityGate]);

  return { gateState, mfaPrompt, setMfaPrompt, refreshSecurityGate };
}

// Vollbild-Sperrwand bei aktivem DEFCON-Lockdown oder Einzel-Mandanten-Quarantäne
export function CockpitLockdownScreen({ gateState, onLogout }) {
  return (
    <div style={{ minHeight: '100vh', background: '#F4F3EE', color: '#0B1329', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" }}>
      <div style={{ maxWidth: '520px', width: '100%', background: '#FDFCF9', border: '2px solid #DC2626', borderRadius: '14px', padding: '28px', textAlign: 'center', boxShadow: '0 16px 40px rgba(11, 19, 41, 0.14)' }}>
        <div style={{ display: 'inline-flex', padding: '12px', borderRadius: '50%', background: '#FEF2F2', color: '#DC2626', border: '1px solid #FCA5A5', marginBottom: '14px' }}>
          <Icon name="shield" size={28} />
        </div>
        <h2 style={{ margin: '0 0 10px 0', color: '#DC2626', fontSize: '20px', fontWeight: 800 }}>
          {gateState.tenantQuarantined ? 'Zugang vorübergehend gesperrt' : 'Sicherheitswartung aktiv'}
        </h2>
        <p style={{ margin: '0 0 20px 0', fontSize: '14px', color: '#475569', lineHeight: 1.6 }}>
          {gateState.userMessage || 'Das SONAR-System befindet sich in einer kurzfristigen Sicherheitswartung. Eingehende Nachrichten werden im Hintergrund sicher gespeichert.'}
        </p>
        <button
          type="button"
          onClick={onLogout}
          style={{ background: '#0F3D6E', color: '#FFFFFF', border: '1px solid #0F3D6E', padding: '10px 20px', borderRadius: '8px', fontWeight: 700, cursor: 'pointer', fontSize: '13.5px' }}
        >
          Abmelden
        </button>
      </div>
    </div>
  );
}

// Nervfreie 2FA-Challenge nur bei fremden/unbekannten Geräten
export function CockpitMfaChallengeScreen({ factorId, onVerified, onLogout }) {
  const [code, setCode] = useState('');
  const [trust30Days, setTrust30Days] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!factorId || code.trim().length < 6 || busy) return;
    setBusy(true);
    setErrMsg('');
    try {
      const { data: chal, error: chalErr } = await supabase.auth.mfa.challenge({ factorId });
      if (chalErr || !chal?.id) throw chalErr || new Error('2FA-Abfrage fehlgeschlagen.');

      const { error: verErr } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: chal.id,
        code: code.trim()
      });
      if (verErr) throw verErr;

      if (trust30Days) {
        const deviceHash = await computeCockpitDeviceHash();
        await supabase.rpc('register_my_trusted_device', {
          p_device_hash: deviceHash,
          p_device_label: 'SONAR Cockpit Arbeitsgerät',
          p_days: 30
        });
      }
      onVerified();
    } catch (err) {
      setErrMsg(err?.message || 'Der 6-stellige Code ist ungültig oder abgelaufen.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', background: '#F4F3EE', color: '#0B1329', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" }}>
      <form onSubmit={handleSubmit} style={{ maxWidth: '430px', width: '100%', background: '#FDFCF9', border: '1.5px solid #0F3D6E', borderRadius: '14px', padding: '26px', display: 'flex', flexDirection: 'column', gap: '14px', boxShadow: '0 16px 40px rgba(11, 19, 41, 0.12)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#0F3D6E', fontWeight: 800, fontSize: '16px' }}>
          <Icon name="shield" size={22} />
          <span>2-Faktor-Bestätigung (Neues Gerät)</span>
        </div>
        <p style={{ margin: 0, fontSize: '13.5px', color: '#475569', lineHeight: 1.5 }}>
          Bitte gib den aktuellen 6-stelligen Code aus deiner Authenticator-App ein.
        </p>
        <input
          type="text"
          inputMode="numeric"
          autoFocus
          maxLength={6}
          required
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          placeholder="000000"
          style={{ padding: '12px', borderRadius: '8px', background: '#F9F8F4', border: '1px solid #CBD5E1', color: '#0B1329', fontSize: '20px', letterSpacing: '0.35em', textAlign: 'center', fontWeight: 800 }}
        />
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: '#475569', cursor: 'pointer' }}>
          <input type="checkbox" checked={trust30Days} onChange={(e) => setTrust30Days(e.target.checked)} style={{ accentColor: '#0F3D6E' }} />
          <span>Diesem Gerät für 30 Tage vertrauen (kein erneuter Code)</span>
        </label>
        {errMsg && <div style={{ fontSize: '12.5px', color: '#DC2626', fontWeight: 700 }}>{errMsg}</div>}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', marginTop: '4px' }}>
          <button type="button" onClick={onLogout} style={{ background: '#FDFCF9', border: '1px solid #CBD5E1', color: '#475569', padding: '10px 14px', borderRadius: '8px', cursor: 'pointer', fontWeight: 700 }}>
            Abmelden
          </button>
          <button type="submit" disabled={busy || code.length < 6} style={{ background: '#0F3D6E', color: '#FFFFFF', border: 'none', padding: '10px 18px', borderRadius: '8px', cursor: busy || code.length < 6 ? 'not-allowed' : 'pointer', fontWeight: 800, opacity: busy || code.length < 6 ? 0.6 : 1 }}>
            {busy ? 'Prüfe...' : 'Bestätigen & öffnen'}
          </button>
        </div>
      </form>
    </div>
  );
}

// Modal: 60-Min.-Support-Freigabe (Zero-Standing-Access), 2FA & EU-Data-Act-1-Klick-ZIP-Export
// Stufe 6.4b: Striktes SONAR-3-Farben-System (Dunkelblau, Hellblau, Orange; Rot nur für Widerruf/Sperre; keine Emojis)
export default function CockpitSecurityCenterModal({
  session,
  theme,
  isDarkMode,
  isOpen,
  onClose,
  onSupportGrantStateChange,
  showToast
}) {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activeGrant, setActiveGrant] = useState(null);
  const [grantReason, setGrantReason] = useState('');
  const [mfaFactors, setMfaFactors] = useState([]);
  const [deviceTrustedUntil, setDeviceTrustedUntil] = useState(null);
  const [enrollData, setEnrollData] = useState(null);
  const [totpCode, setTotpCode] = useState('');

  // Stufe 6.1d: EU Data Act 1-Klick-Datenexport (.zip)
  const [ownCompanies, setOwnCompanies] = useState([]);
  const [exportCompanyFilter, setExportCompanyFilter] = useState('');
  const [exportIncludeInbound, setExportIncludeInbound] = useState(true);
  const [exportRunning, setExportRunning] = useState(false);
  const [exportProgress, setExportProgress] = useState(null);
  const [exportResult, setExportResult] = useState(null);

  const loadSecurityProfile = useCallback(async () => {
    if (!session?.user?.id) return;
    setLoading(true);
    try {
      const deviceHash = await computeCockpitDeviceHash();
      const [grantRes, mfaRes, devRes, mandantenRes] = await Promise.all([
        supabase
          .from('support_access_grants')
          .select('*')
          .eq('grantor_user_id', session.user.id)
          .eq('organ', 'cockpit')
          .eq('is_active', true)
          .is('revoked_at', null)
          .gt('expires_at', new Date().toISOString())
          .order('granted_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase.auth.mfa.listFactors(),
        supabase.rpc('check_my_trusted_device', { p_device_hash: deviceHash }),
        supabase
          .from('mandanten')
          .select('firmenname')
          .eq('user_id', session.user.id)
          .order('firmenname', { ascending: true })
      ]);

      const grant = !grantRes.error && grantRes.data ? grantRes.data : null;
      setActiveGrant(grant);
      onSupportGrantStateChange?.(Boolean(grant));
      if (!mfaRes.error && mfaRes.data?.totp) {
        setMfaFactors(mfaRes.data.totp.filter((f) => f.status === 'verified'));
      }
      setDeviceTrustedUntil(devRes?.data?.trusted ? devRes.data.trusted_until : null);

      if (!mandantenRes.error && Array.isArray(mandantenRes.data)) {
        const uniqueNames = Array.from(
          new Set(
            mandantenRes.data
              .map((m) => String(m?.firmenname || '').trim())
              .filter(Boolean)
          )
        );
        setOwnCompanies(uniqueNames);
      }
    } catch (err) {
      console.warn('Sicherheitsprofil Hinweis:', err);
    } finally {
      setLoading(false);
    }
  }, [session?.user?.id, onSupportGrantStateChange]);

  useEffect(() => {
    loadSecurityProfile();
  }, [loadSecurityProfile, isOpen]);

  if (!isOpen) return null;

  // Strikte SONAR-3-Farben-Palette für Light Mode & Dark Mode
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.12)' : '#EBF4FC';
  const orangeAccent = isDarkMode ? '#F97316' : '#C2410C';
  const orangeSoftBg = isDarkMode ? 'rgba(249, 115, 22, 0.14)' : '#FFF7ED';
  const orangeBorder = isDarkMode ? 'rgba(249, 115, 22, 0.55)' : '#FDBA74';
  const dangerRed = isDarkMode ? '#EF4444' : '#DC2626';
  const dangerBorder = isDarkMode ? 'rgba(239, 68, 68, 0.55)' : '#FCA5A5';

  const handleToggleSupportGrant = async (enable) => {
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('toggle_my_support_access_grant', {
        p_organ: 'cockpit',
        p_enable: enable,
        p_reason: enable ? grantReason.trim() || 'Befristete Support-Unterstützung' : 'Manuell beendet',
        p_duration_minutes: 60,
        p_berater_tenant_id: null
      });
      if (error) throw error;
      if (enable) {
        const endTime = data?.expires_at ? new Date(data.expires_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
        showToast?.(`Support-Freigabe für 60 Minuten geöffnet (automatisches Ende um ${endTime} Uhr).`, 'success');
      } else {
        showToast?.('Support-Freigabe sofort geschlossen – Zero-Standing-Access wieder aktiv.', 'success');
      }
      setGrantReason('');
      await loadSecurityProfile();
    } catch (err) {
      showToast?.('Support-Freigabe konnte nicht geändert werden: ' + (err?.message || err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleStartTotpEnroll = async () => {
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `SONAR Cockpit (${new Date().toLocaleDateString('de-DE')})`
      });
      if (error) throw error;
      const qrRaw = String(data?.totp?.qr_code || '');
      const qrSrc = qrRaw.startsWith('data:') ? qrRaw : `data:image/svg+xml;utf-8,${encodeURIComponent(qrRaw)}`;
      setEnrollData({ id: data.id, qrSrc, secret: data?.totp?.secret || '' });
      setTotpCode('');
    } catch (err) {
      showToast?.('2FA-Start fehlgeschlagen (bitte prüfen, ob TOTP in Supabase Auth aktiv ist): ' + (err?.message || err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyTotpEnroll = async (e) => {
    e.preventDefault();
    if (!enrollData?.id || totpCode.trim().length < 6) return;
    setBusy(true);
    try {
      const { data: chal, error: chalErr } = await supabase.auth.mfa.challenge({ factorId: enrollData.id });
      if (chalErr || !chal?.id) throw chalErr || new Error('Challenge fehlgeschlagen');
      const { error: verErr } = await supabase.auth.mfa.verify({
        factorId: enrollData.id,
        challengeId: chal.id,
        code: totpCode.trim()
      });
      if (verErr) throw verErr;

      const deviceHash = await computeCockpitDeviceHash();
      await supabase.rpc('register_my_trusted_device', {
        p_device_hash: deviceHash,
        p_device_label: 'SONAR Cockpit Stammgerät',
        p_days: 30
      });

      setEnrollData(null);
      setTotpCode('');
      showToast?.('2FA erfolgreich aktiviert und dieses Gerät für 30 Tage freigegeben.', 'success');
      await loadSecurityProfile();
    } catch (err) {
      showToast?.('6-stelliger Authenticator-Code ungültig.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveTotp = async (factorId) => {
    setBusy(true);
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      if (error) throw error;
      showToast?.('Authenticator-App wurde entfernt.', 'success');
      await loadSecurityProfile();
    } catch (err) {
      showToast?.('Entfernen fehlgeschlagen: ' + (err?.message || err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTrustDevice = async () => {
    setBusy(true);
    try {
      const deviceHash = await computeCockpitDeviceHash();
      const { error } = await supabase.rpc('register_my_trusted_device', {
        p_device_hash: deviceHash,
        p_device_label: 'SONAR Cockpit Arbeitsgerät',
        p_days: 30
      });
      if (error) throw error;
      showToast?.('Dieses Gerät ist jetzt für 30 Tage vertrauenswürdig.', 'success');
      await loadSecurityProfile();
    } catch (err) {
      showToast?.('Gerätevertrauen fehlgeschlagen: ' + (err?.message || err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeDevices = async () => {
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('revoke_my_trusted_devices');
      if (error) throw error;
      showToast?.(`${Number(data?.revoked_count || 0)} gespeicherte(s) Gerät(e) widerrufen.`, 'success');
      await loadSecurityProfile();
    } catch (err) {
      showToast?.('Widerruf fehlgeschlagen: ' + (err?.message || err), 'error');
    } finally {
      setBusy(false);
    }
  };

  // Stufe 6.1d: 1-Klick-EU-Data-Act-Komplettexport (.zip)
  const handleRunEuDataActExport = async () => {
    if (exportRunning || busy) return;
    setExportRunning(true);
    setExportResult(null);
    setExportProgress({ stage: 'manifest', percent: 3, detail: 'Starte EU-Data-Act-Komplettexport...' });
    try {
      const result = await runEuDataActZipExport({
        includeInbound: exportIncludeInbound,
        companyFilter: exportCompanyFilter || null,
        onProgress: (prog) => setExportProgress(prog)
      });
      setExportResult(result);
      showToast?.(
        `EU-Data-Act-Export erfolgreich erstellt (${result.zipFileName} • ${result.totalEntries} Dateien).`,
        'success'
      );
    } catch (err) {
      showToast?.('Datenexport fehlgeschlagen: ' + (err?.message || err), 'error');
      setExportProgress(null);
    } finally {
      setExportRunning(false);
    }
  };

  return (
    <div
      data-sonar-modal-root="true"
      role="dialog"
      aria-modal="true"
      aria-label="Sicherheit, 2FA, Support-Freigabe und EU-Data-Act-Datenexport"
      style={{ position: 'fixed', inset: 0, zIndex: 10090, background: 'rgba(11, 19, 41, 0.68)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
      onClick={(e) => { if (e.target === e.currentTarget && !exportRunning) onClose(); }}
    >
      <div style={{ width: '100%', maxWidth: '660px', maxHeight: '90vh', overflowY: 'auto', background: theme.cardBg, color: theme.textMain, border: `1.5px solid ${accentBlue}`, borderRadius: '14px', padding: '22px', display: 'flex', flexDirection: 'column', gap: '16px', textAlign: 'left', boxShadow: isDarkMode ? '0 24px 60px rgba(0,0,0,0.55)' : '0 20px 50px rgba(11,19,41,0.22)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', borderBottom: `1px solid ${theme.border}`, paddingBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '16.5px', fontWeight: 800, color: accentBlue }}>
            <Icon name="shield" size={20} />
            <span>Konto-Sicherheit, 2FA, Support &amp; Datenexport</span>
          </div>
          <button
            type="button"
            disabled={exportRunning}
            onClick={onClose}
            aria-label="Schließen"
            style={{ background: theme.cardBg, border: `1px solid ${theme.border}`, borderRadius: '8px', color: theme.textMain, cursor: exportRunning ? 'not-allowed' : 'pointer', padding: '6px 10px', fontWeight: 700, fontSize: '12.5px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
          >
            <Icon name="x" size={16} />
            <span>Schließen</span>
          </button>
        </div>

        {loading ? (
          <div style={{ padding: '24px', textAlign: 'center', color: theme.textMuted }}>Lade Sicherheitsstatus...</div>
        ) : (
          <>
            {/* BLOCK 1: 60-MINUTEN-SUPPORT-FREIGABE (ZERO-STANDING-ACCESS) */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', background: theme.inputBg, border: `1px solid ${activeGrant ? orangeBorder : theme.border}`, borderLeft: activeGrant ? `4px solid ${orangeAccent}` : `4px solid ${accentBlue}`, display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <strong style={{ fontSize: '14px', color: theme.textMain, display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                  <Icon name="shield" size={16} style={{ color: activeGrant ? orangeAccent : accentBlue, flexShrink: 0 }} />
                  <span>60-Minuten-Support-Freigabe (Zero-Standing-Access)</span>
                </strong>
                <span style={{ padding: '3px 10px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 800, background: activeGrant ? orangeSoftBg : softBlueBg, border: `1px solid ${activeGrant ? orangeBorder : theme.border}`, color: activeGrant ? orangeAccent : accentBlue }}>
                  {activeGrant ? `OFFEN bis ${new Date(activeGrant.expires_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr` : 'Gesperrt (Privat)'}
                </span>
              </div>
              <div style={{ fontSize: '12.5px', color: theme.textMuted, lineHeight: 1.5 }}>
                Im Normalbetrieb hat der SONAR-Support keinen Einblick in deine Akten oder Dokumente (§ 203 StGB / Art. 32 DSGVO). Nur wenn du diesen Schalter aktivierst, wird ein protokolliertes 60-Minuten-Zeitfenster geöffnet.
              </div>
              {activeGrant ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleToggleSupportGrant(false)}
                  style={{ alignSelf: 'flex-start', background: dangerRed, color: '#FFFFFF', border: 'none', padding: '8px 14px', borderRadius: '8px', fontWeight: 800, fontSize: '12.5px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <Icon name="x" size={14} />
                  <span>Support-Freigabe sofort schließen</span>
                </button>
              ) : (
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    value={grantReason}
                    onChange={(e) => setGrantReason(e.target.value)}
                    placeholder="Optionaler Hinweis (z. B. Rückfrage zu Akte #12)..."
                    style={{ flex: '1 1 210px', padding: '8px 10px', borderRadius: '8px', background: theme.cardBg, border: `1px solid ${theme.inputBorder}`, color: theme.textMain, fontSize: '12.5px' }}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleToggleSupportGrant(true)}
                    style={{ background: orangeAccent, color: '#FFFFFF', border: 'none', padding: '8px 14px', borderRadius: '8px', fontWeight: 800, fontSize: '12.5px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <Icon name="shield" size={14} />
                    <span>Für 60 Min. öffnen</span>
                  </button>
                </div>
              )}
            </div>

            {/* BLOCK 2: NERVFREIE 2-FAKTOR-AUTHENTIFIZIERUNG + 30-TAGE-GERÄTEVERTRAUEN */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', background: theme.inputBg, border: `1px solid ${theme.border}`, borderLeft: `4px solid ${accentBlue}`, display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <strong style={{ fontSize: '14px', color: theme.textMain, display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                  <Icon name="settings" size={16} style={{ color: accentBlue, flexShrink: 0 }} />
                  <span>2-Faktor-Schutz (Authenticator-App &amp; 30-Tage-Gerät)</span>
                </strong>
                <span style={{ fontSize: '11.5px', fontWeight: 800, padding: '3px 10px', borderRadius: '999px', background: mfaFactors.length > 0 ? softBlueBg : 'transparent', border: `1px solid ${mfaFactors.length > 0 ? accentBlue : theme.border}`, color: mfaFactors.length > 0 ? accentBlue : theme.textMuted }}>
                  {mfaFactors.length > 0 ? 'Aktiv' : 'Optional / Nicht eingerichtet'}
                </span>
              </div>
              <div style={{ fontSize: '12.5px', color: theme.textMuted, lineHeight: 1.5 }}>
                Schützt deinen Account gegen Phishing und gestohlene Passwörter. Auf deinem vertrauenswürdigen Büro-PC wird der Code nur alle 30 Tage abgefragt.
                {deviceTrustedUntil && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: '5px', marginTop: '5px', color: accentBlue, fontWeight: 700 }}>
                    <Icon name="check" size={13} />
                    <span>Dieses Gerät ist vertrauenswürdig bis {new Date(deviceTrustedUntil).toLocaleDateString('de-DE')}.</span>
                  </span>
                )}
              </div>

              {mfaFactors.map((f) => (
                <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', borderRadius: '8px', background: theme.cardBg, border: `1px solid ${theme.border}`, fontSize: '12.5px' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}>
                    <Icon name="check" size={13} style={{ color: accentBlue }} />
                    <span>{f.friendly_name || 'Authenticator-App'}</span>
                  </span>
                  <button type="button" disabled={busy} onClick={() => handleRemoveTotp(f.id)} style={{ background: 'transparent', border: 'none', color: dangerRed, fontWeight: 700, cursor: 'pointer', fontSize: '12px' }}>
                    Entfernen
                  </button>
                </div>
              ))}

              {enrollData ? (
                <form onSubmit={handleVerifyTotpEnroll} style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px', borderRadius: '8px', background: theme.cardBg, border: `1px solid ${accentBlue}` }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 700 }}>1. QR-Code in Google/Microsoft Authenticator scannen:</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <img src={enrollData.qrSrc} alt="2FA QR-Code" style={{ width: '128px', height: '128px', background: '#FFFFFF', padding: '6px', borderRadius: '8px', border: `1px solid ${theme.border}` }} />
                    {enrollData.secret && <code style={{ fontSize: '11.5px', wordBreak: 'break-all', flex: '1 1 150px', color: accentBlue }}>{enrollData.secret}</code>}
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="6-stelliger Code"
                      style={{ flex: '1 1 140px', padding: '8px 10px', borderRadius: '8px', background: theme.inputBg, border: `1px solid ${theme.inputBorder}`, color: theme.textMain, letterSpacing: '0.2em', fontWeight: 700 }}
                    />
                    <button type="submit" disabled={busy} style={{ background: primaryBlue, color: '#FFFFFF', border: 'none', padding: '8px 14px', borderRadius: '8px', fontWeight: 800, cursor: 'pointer' }}>
                      Aktivieren
                    </button>
                    <button type="button" onClick={() => setEnrollData(null)} style={{ background: theme.cardBg, border: `1px solid ${theme.border}`, color: theme.textMain, padding: '8px 12px', borderRadius: '8px', fontWeight: 700, cursor: 'pointer' }}>
                      Abbrechen
                    </button>
                  </div>
                </form>
              ) : (
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button type="button" disabled={busy} onClick={handleStartTotpEnroll} style={{ background: primaryBlue, color: '#FFFFFF', border: `1px solid ${primaryBlue}`, padding: '8px 14px', borderRadius: '8px', fontWeight: 800, fontSize: '12.5px', cursor: 'pointer' }}>
                    + Authenticator-App einrichten
                  </button>
                  <button type="button" disabled={busy} onClick={handleTrustDevice} style={{ background: theme.cardBg, border: `1px solid ${theme.border}`, color: theme.textMain, padding: '8px 12px', borderRadius: '8px', fontWeight: 700, fontSize: '12px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <Icon name="check" size={13} style={{ color: accentBlue }} />
                    <span>Gerät 30 Tage vertrauen</span>
                  </button>
                  <button type="button" disabled={busy} onClick={handleRevokeDevices} style={{ background: theme.cardBg, border: `1px solid ${dangerBorder}`, color: dangerRed, padding: '8px 12px', borderRadius: '8px', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}>
                    Alle Geräte widerrufen
                  </button>
                </div>
              )}
            </div>

            {/* BLOCK 3: EU DATA ACT 1-KLICK-DATENEXPORT (.ZIP – STUFE 6.1d) */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', background: theme.inputBg, border: `1px solid ${theme.border}`, borderLeft: `4px solid ${accentBlue}`, display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <strong style={{ fontSize: '14px', color: theme.textMain, display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                  <Icon name="folder" size={16} style={{ color: accentBlue, flexShrink: 0 }} />
                  <span>EU Data Act 1-Klick-Datenexport (.zip)</span>
                </strong>
                <span style={{ fontSize: '11.5px', fontWeight: 700, color: theme.textMuted }}>
                  Verordnung (EU) 2023/2854 &amp; Art. 20 DSGVO
                </span>
              </div>
              <div style={{ fontSize: '12.5px', color: theme.textMuted, lineHeight: 1.5 }}>
                Exportiert jederzeit deine kompletten eigenen Akten, <code>FALLAKTE_*.md</code>-Dossiers, Original-PDFs, <code>.md</code>-Zwillinge, Stammdaten (JSON &amp; CSV) sowie optional dein E-Mail-Archiv als strukturiertes ZIP-Archiv.
              </div>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                {ownCompanies.length > 1 && (
                  <select
                    aria-label="Export auf eine eigene Firma eingrenzen"
                    disabled={exportRunning}
                    value={exportCompanyFilter}
                    onChange={(e) => setExportCompanyFilter(e.target.value)}
                    style={{ flex: '1 1 200px', padding: '8px 10px', borderRadius: '8px', background: theme.cardBg, border: `1px solid ${theme.inputBorder}`, color: theme.textMain, fontSize: '12.5px' }}
                  >
                    <option value="">Alle eigenen Firmen &amp; Akten</option>
                    {ownCompanies.map((name) => (
                      <option key={name} value={name}>
                        Nur Firma: {name}
                      </option>
                    ))}
                  </select>
                )}

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', color: theme.textMain, cursor: exportRunning ? 'not-allowed' : 'pointer' }}>
                  <input
                    type="checkbox"
                    disabled={exportRunning}
                    checked={exportIncludeInbound}
                    onChange={(e) => setExportIncludeInbound(e.target.checked)}
                    style={{ accentColor: primaryBlue }}
                  />
                  <span>E-Mail-Posteingang &amp; Anhänge einbeziehen</span>
                </label>
              </div>

              {exportProgress && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 12px', borderRadius: '8px', background: theme.cardBg, border: `1px solid ${theme.border}` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 700 }}>
                    <span>{exportProgress.detail}</span>
                    <span style={{ color: accentBlue }}>{exportProgress.percent}%</span>
                  </div>
                  <div style={{ width: '100%', height: '8px', borderRadius: '999px', background: isDarkMode ? '#2D3748' : '#E2E8F0', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${Math.min(100, Math.max(0, Number(exportProgress.percent || 0)))}%`,
                        height: '100%',
                        background: accentBlue,
                        transition: 'width 0.2s ease'
                      }}
                    />
                  </div>
                </div>
              )}

              {exportResult && !exportRunning && (
                <div style={{ padding: '10px 12px', borderRadius: '8px', background: softBlueBg, border: `1px solid ${accentBlue}`, fontSize: '12px', color: theme.textMain, lineHeight: 1.5 }}>
                  <strong style={{ color: accentBlue }}>Download gestartet:</strong> <code>{exportResult.zipFileName}</code> ({exportResult.totalEntries} Einträge • {exportResult.binary_size_mb} MB Dokumente).
                  {exportResult.files_skipped_ram_limit > 0 && (
                    <span style={{ display: 'block', marginTop: '4px', color: orangeAccent, fontWeight: 700 }}>
                      Hinweis: {exportResult.files_skipped_ram_limit} Datei(en) wurden wegen des 350-MB-Browser-RAM-Schutzes ausgelassen – nutze oben den Firmenfilter für Teil-Exporte.
                    </span>
                  )}
                </div>
              )}

              <div>
                <button
                  type="button"
                  disabled={exportRunning || busy}
                  onClick={handleRunEuDataActExport}
                  style={{
                    background: primaryBlue,
                    color: '#FFFFFF',
                    border: `1px solid ${primaryBlue}`,
                    padding: '9px 16px',
                    borderRadius: '8px',
                    fontWeight: 800,
                    fontSize: '12.5px',
                    cursor: exportRunning || busy ? 'wait' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px'
                  }}
                >
                  <Icon name={exportRunning ? 'signal' : 'folder'} size={14} />
                  <span>{exportRunning ? 'Packe ZIP-Archiv...' : 'Komplettexport (.zip) jetzt herunterladen'}</span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
