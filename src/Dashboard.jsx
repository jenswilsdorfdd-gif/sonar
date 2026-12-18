import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import AktenCockpit from './AktenCockpit';
import Wissensspeicher from './Wissensspeicher';
import FirmenTresor from './FirmenTresor';
import GegnerCrm from './GegnerCrm';
import SonarAdressbuchPanel from './SonarAdressbuchPanel';
import SonarKalenderPanel from './SonarKalenderPanel';
import ComplianceRadar from './ComplianceRadar';
import RssFeedHealthAlert from './RssFeedHealthAlert';
import InteractiveHelpDock from './InteractiveHelpDock';
import SupportCenterModal from './SupportCenterModal';
import LegalModal, { applyCockpitA11yPreferences } from './LegalModal';
import OnboardingConversionModal from './OnboardingConversionModal';
import QuotaTrafficLightModal from './QuotaTrafficLightModal';
import SystemCheckupModal from './SystemCheckupModal';
import SaasSetupAssistantBar from './SaasSetupAssistantBar';
import { getActiveLegalOperator } from './config/sonarLegalConfig';
import { isFullAccessSession } from './config/authRoles';
import CockpitSecurityCenterModal, {
  useCockpitSecurityGate,
  CockpitLockdownScreen,
  CockpitMfaChallengeScreen
} from './CockpitSecurityCenterModal';

function buildCompanyInitials(companyName) {
  const clean = String(companyName || '').trim();
  if (!clean) return 'MF';
  const words = clean
    .replace(/[^a-zA-ZäöüÄÖÜß0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function resolveMandantLogoUrl(mandantRow) {
  if (!mandantRow || typeof mandantRow !== 'object') return '';
  const directUrl = String(mandantRow.logo_url || '').trim();
  if (directUrl) return directUrl;
  const cpUrl = String(mandantRow?.compliance_profile?.logo_url || '').trim();
  return cpUrl;
}

// Stufe 5.10: Bereinigt Suchbegriffe für die serverseitige Mail-Schnellsuche in der Kopfleiste
function sanitizeGlobalMailSearch(raw) {
  return String(raw || '')
    .trim()
    .replace(/[,()%*"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export default function Dashboard({ session }) {
  // Vollzugangs-Erkennung (Jens + Partner-Vollzugang Nico) sowie Mandanten-Tariferkennung (Bronze/Silber/Gold/BYOK)
  const hasFullAccess = isFullAccessSession(session);
  const [isPaidTenant, setIsPaidTenant] = useState(false);
  const isDemoUser = Boolean(session?.user?.id && !hasFullAccess && !isPaidTenant);
  const legalOperator = getActiveLegalOperator();

  // --- ZWEITE SICHERHEITS-SCHRANKE & ERST-LOGIN-HAFTUNGSAUSSCHLUSS FÜR REINE DEMO-ZUGÄNGE ---
  const [approvalChecking, setApprovalChecking] = useState(Boolean(session?.user?.id && !hasFullAccess));
  const [approvalDenied, setApprovalDenied] = useState(false);
  const [disclaimerRequired, setDisclaimerRequired] = useState(false);
  const [disclaimerChecked, setDisclaimerChecked] = useState(false);
  const [disclaimerSaving, setDisclaimerSaving] = useState(false);

  // --- GLOBALER WARTUNGS- & UPDATE-HINWEIS (ECHTZEIT AUS PUBLIC.SYSTEM_SETTINGS) ---
  const [maintenanceActive, setMaintenanceActive] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState('');

  // --- GLOBALES ROUTING & THEME (STUFE 6.4a/6.4b: TAGES-STARTSEITE 'start' & RUHIGER LIGHT-MODE ALS STANDARD) ---
  const [activeTab, setActiveTab] = useState('start');
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);

  // --- STUFE 6.5a: EXKLUSIV-TOGGLE FÜR STARTSEITEN-BEREICHE & TOP-MENÜ SCANNER-SETUP ---
  // Werte: null | 'scanner' | 'posteingang' | 'fristen' | 'schnellanalyse' | 'kalender' | 'kontakte'
  const [activeStartPanel, setActiveStartPanel] = useState(null);
  const isScannerSetupOpen = activeTab === 'start' && activeStartPanel === 'scanner';
  const handleToggleScannerSetup = () => {
    if (activeTab === 'start' && activeStartPanel === 'scanner') {
      setActiveStartPanel(null);
    } else {
      setActiveTab('start');
      setActiveStartPanel('scanner');
    }
  };

  // --- LIVE-BEDIENHILFE (2/3 DESKTOP-DOCK & SMARTPHONE "i"-BADGES) ---
  const [isHelpOpen, setIsHelpOpen] = useState(false);

  // --- ZENTRALES SUPPORT-, FREIGABE- & TICKET-CENTER ---
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const [supportUnreadCount, setSupportUnreadCount] = useState(0);

  // --- SYSTEM-CHECK-UP & FUNKTIONSKONTROLL-PROTOKOLLE (FÜR JENS & NICO) ---
  const [isCheckupOpen, setIsCheckupOpen] = useState(false);
  const [latestCheckStatus, setLatestCheckStatus] = useState(null);

  // --- KONTO-SICHERHEIT, DEFCON-SPERRWAND, 2FA & 60-MIN.-SUPPORT-FREIGABE (STUFE 6.2d / 6.1b) ---
  const { gateState, mfaPrompt, setMfaPrompt } = useCockpitSecurityGate(session);
  const [isSecurityOpen, setIsSecurityOpen] = useState(false);
  const [hasActiveSupportGrant, setHasActiveSupportGrant] = useState(false);

  // --- STATE FÜR DAS AUSGELAGERTE 3-TAB RECHTS-MODAL ('impressum' | 'datenschutz' | 'haftung' | null) ---
  const [legalModalTab, setLegalModalTab] = useState(null);

  // --- RESPONSIVE STATES FÜR HEADER-BUTTONS (<= 768px) & SPLIT-DOCK (<= 1024px) ---
  const [isMobile, setIsMobile] = useState(false);
  const [isCompactViewport, setIsCompactViewport] = useState(false);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = 'de';
    }
    applyCockpitA11yPreferences();

    const handleResize = () => {
      setIsMobile(window.innerWidth <= 768);
      setIsCompactViewport(window.innerWidth <= 1024);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Prüft für reine Demo-Nutzer (!hasFullAccess), ob ihre E-Mail tatsächlich in demo_access_requests freigegeben ('approved') ist
  useEffect(() => {
    const checkDemoGate = async () => {
      if (!session?.user?.id) return;
      if (isFullAccessSession(session)) {
        setApprovalChecking(false);
        setApprovalDenied(false);
        return;
      }

      setApprovalChecking(true);
      try {
        // Aktive SaaS- & Enterprise-Mandanten (Bronze / Silber / Gold / BYOK) vorab erkennen:
        // Diese durchlaufen weder die Demo-Warteliste noch den Demo-Testbetrieb-Disclaimer
        const { data: quotaCheck } = await supabase
          .from('tenant_quotas')
          .select('tier_id, is_unlimited')
          .eq('user_id', session.user.id)
          .maybeSingle();

        const tierLow = String(quotaCheck?.tier_id || '').trim().toLowerCase();
        const paidByQuota =
          ['bronze', 'silber', 'gold', 'enterprise_byok', 'owner_unlimited'].includes(tierLow) ||
          Boolean(quotaCheck?.is_unlimited);

        let paidByOnboarding = false;
        if (!paidByQuota) {
          const { data: onbCheck } = await supabase
            .from('customer_onboarding')
            .select('lead_status')
            .eq('user_id', session.user.id)
            .maybeSingle();
          if (onbCheck && (onbCheck.lead_status === 'aktiv' || onbCheck.lead_status === 'eingerichtet')) {
            paidByOnboarding = true;
          }
        }

        if (paidByQuota || paidByOnboarding) {
          setIsPaidTenant(true);
          setApprovalDenied(false);
          setDisclaimerRequired(false);
          return;
        }

        setIsPaidTenant(false);

        const { data: isApproved, error } = await supabase.rpc('verify_my_demo_approval');
        if (!error && isApproved === false) {
          setApprovalDenied(true);
          setTimeout(async () => {
            await supabase.auth.signOut();
            window.location.reload();
          }, 3200);
          return;
        }
        setApprovalDenied(false);

        // Prüft zusätzlich, ob der einmalige Erst-Login-Datenschutz-/Haftungsausschluss bereits bestätigt wurde
        const { data: discData, error: discErr } = await supabase.rpc('get_my_demo_disclaimer_status');
        if (!discErr && discData && discData.accepted === false) {
          setDisclaimerRequired(true);
          setDisclaimerChecked(false);
        } else {
          setDisclaimerRequired(false);
        }
      } catch (err) {
        console.warn('Hinweis bei Demo-Freigabeprüfung:', err);
      } finally {
        setApprovalChecking(false);
      }
    };

    checkDemoGate();
  }, [session?.user?.id, session?.user?.email]);

  // Überwacht live den globalen Wartungshinweis aus public.system_settings
  useEffect(() => {
    let isMounted = true;

    const loadMaintenance = async () => {
      try {
        const { data, error } = await supabase
          .from('system_settings')
          .select('maintenance_active, maintenance_message')
          .eq('id', 'global')
          .maybeSingle();

        if (!error && data && isMounted) {
          setMaintenanceActive(Boolean(data.maintenance_active));
          setMaintenanceMessage(
            data.maintenance_message ||
              'Achtung: Aktuell führen wir im Hintergrund System-Updates durch – es kann heute kurzzeitig zu leichten Einschränkungen kommen.'
          );
        }
      } catch (_e) {
        // Stilles Ignorieren
      }
    };

    loadMaintenance();

    const channel = supabase
      .channel('sonar_dashboard_maintenance_watch')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'system_settings' },
        (payload) => {
          if (!isMounted) return;
          const nextRow = payload?.new;
          if (nextRow) {
            setMaintenanceActive(Boolean(nextRow.maintenance_active));
            if (nextRow.maintenance_message) {
              setMaintenanceMessage(nextRow.maintenance_message);
            }
          } else {
            loadMaintenance();
          }
        }
      )
      .subscribe();

    return () => {
      isMounted = false;
      supabase.removeChannel(channel);
    };
  }, []);

  // Setzt eine Body-Klasse für die dezente Hover-Markierung im Desktop-2/3-Modus
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isHelpOpen && !isCompactViewport) {
      document.body.classList.add('sonar-live-help-desktop');
    } else {
      document.body.classList.remove('sonar-live-help-desktop');
    }
    return () => {
      document.body.classList.remove('sonar-live-help-desktop');
    };
  }, [isHelpOpen, isCompactViewport]);

  // --- GLOBALE DATEN-STATES (Source of Truth) ---
  const [akten, setAkten] = useState([]);
  const [mandanten, setMandanten] = useState([]);
  const [gegnerListe, setGegnerListe] = useState([]);
  const [wissenEintraege, setWissenEintraege] = useState([]);

  // --- GLOBALES TOAST-SYSTEM (Dauer auf 7 Sekunden verlängert) ---
  const [toasts, setToasts] = useState([]);

  const showToast = (message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, message, type, fadingOut: false }]);

    const msgStr = String(message || '');
    if (
      isDemoUser &&
      typeof window !== 'undefined' &&
      (msgStr.includes('Demo-Limit erreicht') || msgStr.includes('Demo-Testkontingent'))
    ) {
      window.dispatchEvent(
        new CustomEvent('sonar:open-upgrade-modal', { detail: { mode: 'callback' } })
      );
    } else if (
      isPaidTenant &&
      typeof window !== 'undefined' &&
      (msgStr.includes('KI-Kontingent') || msgStr.includes('War-Room-Kontingent') || msgStr.includes('Scan-Kontingent'))
    ) {
      window.dispatchEvent(
        new CustomEvent('sonar:quota-warning', {
          detail: {
            metric: msgStr.toLowerCase().includes('war-room') ? 'warroom' : 'scans',
            blocked: true,
            message: msgStr
          }
        })
      );
    }

    setTimeout(() => {
      setToasts(prev => prev.map(t => t.id === id ? { ...t, fadingOut: true } : t));
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== id));
      }, 300);
    }, 7000);
  };

  // --- GLOBALE SUCHE (STUFE 5.10: SCHALTER AKTEN / MAILS) & URL FETCH LOGIK ---
  const [suchbegriff, setSuchbegriff] = useState('');
  const [searchScope, setSearchScope] = useState('akten'); // 'akten' | 'mails'
  const [mailQuickResults, setMailQuickResults] = useState([]);
  const [mailQuickTotal, setMailQuickTotal] = useState(0);
  const [mailQuickLoading, setMailQuickLoading] = useState(false);
  const [focusMailId, setFocusMailId] = useState(null);
  const [webFetchLoading, setWebFetchLoading] = useState(false);
  const [globalUrlText, setGlobalUrlText] = useState(null);

  // Stufe 5.10: Debounced Live-Mail-Direktsuche (300 ms, strikt im eigenen Mandanten-Scope)
  useEffect(() => {
    const uid = session?.user?.id;
    const cleanTerm = sanitizeGlobalMailSearch(suchbegriff);

    if (searchScope !== 'mails' || !uid || cleanTerm.length < 2) {
      setMailQuickResults([]);
      setMailQuickTotal(0);
      setMailQuickLoading(false);
      return;
    }

    let cancelled = false;
    setMailQuickLoading(true);

    const timer = setTimeout(async () => {
      try {
        const pattern = `%${cleanTerm}%`;
        const orClauses = [
          `subject.ilike.${pattern}`,
          `from_email.ilike.${pattern}`,
          `from_name.ilike.${pattern}`,
          `to_address.ilike.${pattern}`,
          `body_text.ilike.${pattern}`,
          `unsere_firma.ilike.${pattern}`
        ];
        const lowerKey = cleanTerm.toLowerCase();
        if (/^[a-z0-9_-]{2,}$/.test(lowerKey)) {
          orClauses.push(`labels.cs.{${lowerKey}}`);
        }

        const { data, count, error } = await supabase
          .from('inbound_emails')
          .select('id, subject, from_name, from_email, to_address, received_at, status, labels, unsere_firma', {
            count: 'exact'
          })
          .eq('user_id', uid)
          .eq('mailbox_purpose', 'akten_posteingang')
          .or(orClauses.join(','))
          .order('received_at', { ascending: false })
          .limit(8);

        if (cancelled) return;
        if (error) {
          setMailQuickResults([]);
          setMailQuickTotal(0);
        } else {
          setMailQuickResults(Array.isArray(data) ? data : []);
          setMailQuickTotal(typeof count === 'number' ? count : Array.isArray(data) ? data.length : 0);
        }
      } catch (_err) {
        if (!cancelled) {
          setMailQuickResults([]);
          setMailQuickTotal(0);
        }
      } finally {
        if (!cancelled) {
          setMailQuickLoading(false);
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchScope, suchbegriff, session?.user?.id]);

  // Stufe 5.10: Öffnet eine gefundene Mail oder alle Treffer direkt im Posteingang
  const handleOpenMailFromGlobalSearch = (mailId = null) => {
    setFocusMailId(mailId || null);
    setActiveTab('start');
    setActiveStartPanel('posteingang');
  };

  const handleLiveUrlFetch = async (urlStr) => {
    if (!urlStr.startsWith('http://') && !urlStr.startsWith('https://')) return;
    setWebFetchLoading(true);
    try {
      const response = await fetch(`https://api.allorigins.win/get?url=${encodeURIComponent(urlStr)}`);
      const data = await response.json();
      if (data.contents) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(data.contents, 'text/html');
        const textContent = doc.body.innerText || doc.body.textContent || '';
        const cleanText = textContent.replace(/\s+/g, ' ').trim().substring(0, 3000);

        setGlobalUrlText(`--- LIVE WEBSEITEN-INHALT VON ${urlStr} ---\n\n${cleanText}`);
        setActiveTab('akten');
        showToast(`Inhalte von ${urlStr} erfolgreich aus dem Netz geladen und im Schreibfenster eingefügt.`, 'success');
      }
    } catch (e) {
      console.error("Fehler beim Abrufen der URL:", e);
      showToast("Fehler beim Abrufen der URL aus dem Netz.", 'error');
    }
    setWebFetchLoading(false);
  };

  // --- LOGOUT LOGIK ---
  const handleLogout = async () => {
    await supabase.auth.signOut();
    window.location.reload();
  };

  // --- DEMO-DATEN BEREINIGEN (STRIKT NUR FÜR REINE DEMO-ACCOUNTS) ---
  const handleDemoReset = async () => {
    if (!isDemoUser || !session?.user?.id) return;
    const confirmReset = window.confirm(
      "DEMO-BEREINIGUNG (Datenschutz-Reset):\n\nMöchtest du alle in diesem Test-Account selbst angelegten Akten, Dokumente (.pdf / .md), Firmen und Kontakte jetzt vollständig und unwiderruflich löschen? (Die schreibgeschützten Musterakten sowie deine Support-Mitteilungen bleiben erhalten.)"
    );
    if (!confirmReset) return;

    setResetLoading(true);
    try {
      const uid = session.user.id;

      // 1. Hochgeladene Dateien dieses Demo-Users aus akten_historie ermitteln und im Storage löschen
      const { data: histRows } = await supabase
        .from('akten_historie')
        .select('dokument_url')
        .eq('user_id', uid);

      const filesToRemove = new Set();
      if (histRows && histRows.length > 0) {
        histRows.forEach(row => {
          if (row.dokument_url) {
            row.dokument_url.split(',').forEach(rawUrl => {
              const cleanUrl = rawUrl.trim();
              if (cleanUrl) {
                try {
                  const parts = decodeURIComponent(cleanUrl).split('/');
                  const fName = parts[parts.length - 1];
                  if (fName) {
                    filesToRemove.add(fName);
                    if (fName.toLowerCase().endsWith('.pdf')) {
                      filesToRemove.add(fName.replace(/\.pdf$/i, '.md'));
                    }
                  }
                } catch (err) {}
              }
            });
          }
        });
      }

      if (filesToRemove.size > 0) {
        await supabase.storage.from('dokumente').remove(Array.from(filesToRemove));
      }

      // 2. Alle Tabellen-Einträge dieses Demo-Users löschen (globale Musterakten, Gerichts-Streams & Support-Tickets bleiben unberührt!)
      await supabase.from('akten_historie').delete().eq('user_id', uid);
      await supabase.from('akten').delete().eq('user_id', uid);
      await supabase.from('mandanten').delete().eq('user_id', uid);
      await supabase.from('gegner').delete().eq('user_id', uid);
      await supabase.from('wissensdatenbank').delete().eq('user_id', uid);
      await supabase.from('import_queue').delete().eq('user_id', uid);

      await ladeDaten();
      showToast("Alle eigenen Test-Daten und Dokumente wurden rückstandslos gelöscht.", "success");
    } catch (err) {
      console.error("Fehler beim Demo-Reset:", err);
      showToast("Fehler beim Zurücksetzen der Demo-Daten: " + (err.message || err), "error");
    } finally {
      setResetLoading(false);
    }
  };

  // --- STUFE 6.4b THEME-ENGINE: RUHIGE SONAR-3-FARBEN-ARCHITEKTUR (NAVY/BLAU + ORANGE WARNUNG, ROT NUR GEFAHR) ---
  // Light Mode: Augenschonendes warmes Papier-Weiß (#F4F3EE / #FDFCF9 statt grellem #FFFFFF) angelehnt an sonar-hub.de
  // Dark Mode: Ruhiges Schiefer-Anthrazit (#121722 / #1B2230) ohne Neon-Glühen
  const theme = isDarkMode ? {
    bg: '#121722',
    cardBg: '#1B2230',
    border: '#2D3748',
    textMain: '#E8ECF2',
    textMuted: '#94A3B8',
    accent: '#38BDF8',
    accentHover: '#0EA5E9',
    accentSoft: 'rgba(56, 189, 248, 0.12)',
    tresorAccent: '#38BDF8',
    tresorBg: 'rgba(56, 189, 248, 0.10)',
    complianceAccent: '#F97316',
    complianceBg: 'rgba(249, 115, 22, 0.12)',
    wissenAccent: '#38BDF8',
    wissenBg: 'rgba(56, 189, 248, 0.10)',
    gegnerAccent: '#EF4444',
    gegnerBg: 'rgba(239, 68, 68, 0.12)',
    inputBg: '#141A26',
    inputBorder: '#334155',
    warningBg: 'rgba(239, 68, 68, 0.12)',
    warningBorder: '#EF4444',
    warningText: '#FCA5A5',
    hintBg: 'rgba(249, 115, 22, 0.10)',
    hintBorder: '#F97316',
    hintText: '#FED7AA',
    cardItemBg: '#1E2636'
  } : {
    bg: '#F4F3EE',
    cardBg: '#FDFCF9',
    border: '#D5D9E0',
    textMain: '#0B1329',
    textMuted: '#475569',
    accent: '#0F3D6E',
    accentHover: '#0B2B4E',
    accentSoft: '#EBF4FC',
    tresorAccent: '#0F3D6E',
    tresorBg: '#EBF4FC',
    complianceAccent: '#C2410C',
    complianceBg: '#FFF7ED',
    wissenAccent: '#0F3D6E',
    wissenBg: '#EBF4FC',
    gegnerAccent: '#DC2626',
    gegnerBg: '#FEF2F2',
    inputBg: '#F9F8F4',
    inputBorder: '#CBD5E1',
    warningBg: '#FEF2F2',
    warningBorder: '#DC2626',
    warningText: '#991B1B',
    hintBg: '#FFF7ED',
    hintBorder: '#FDBA74',
    hintText: '#9A3412',
    cardItemBg: '#FDFCF9'
  };

  // Einheitliche ruhige Markenfarbe über alle Reiter (keine wechselnden Regenbogen-Farben mehr)
  const activeColor = theme.accent;

  // Primäre Firma für dezentes Kunden-Branding im Header:
  // Bevorzugt explizit per Logo markierte Firma (Top-Level logo_url ODER compliance_profile.logo_url);
  // ohne Logo nur bei genau 1 echter Nicht-Privat-Firma anzeigen
  const nonPrivateMandanten = (Array.isArray(mandanten) ? mandanten : []).filter((m) => {
    const rf = String(m?.compliance_profile?.rechtsform || '').trim().toLowerCase();
    return rf !== 'privat';
  });
  const primaryMandant =
    nonPrivateMandanten.find((m) => Boolean(resolveMandantLogoUrl(m))) ||
    (Array.isArray(mandanten) ? mandanten : []).find((m) => Boolean(resolveMandantLogoUrl(m))) ||
    (nonPrivateMandanten.length === 1 ? nonPrivateMandanten[0] : null);
  const headerCompanyName = String(primaryMandant?.firmenname || '').trim();
  const headerCompanyLogoUrl = resolveMandantLogoUrl(primaryMandant);
  const headerCompanyInitials = buildCompanyInitials(headerCompanyName);

  const getHeaderActionPillStyle = (isActive) => ({
    background: isActive ? theme.accent : theme.cardBg,
    color: isActive ? (isDarkMode ? '#0B1329' : '#FFFFFF') : theme.textMain,
    border: `1px solid ${isActive ? theme.accent : theme.border}`,
    padding: isMobile ? '7px 11px' : '7px 14px',
    borderRadius: '8px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    gap: isMobile ? '5px' : '7px',
    fontWeight: 700,
    fontSize: '13px',
    lineHeight: 1.2,
    transition: 'background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease'
  });

  const getHeaderDangerPillStyle = (isBusy = false) => ({
    background: theme.cardBg,
    color: theme.gegnerAccent,
    border: `1px solid ${isDarkMode ? 'rgba(239, 68, 68, 0.55)' : '#FCA5A5'}`,
    padding: isMobile ? '7px 11px' : '7px 14px',
    borderRadius: '8px',
    cursor: isBusy ? 'wait' : 'pointer',
    display: 'flex',
    alignItems: 'center',
    gap: isMobile ? '0' : '7px',
    fontWeight: 700,
    fontSize: '13px',
    lineHeight: 1.2,
    transition: 'background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease'
  });

  const getNavTabStyle = (isActive) => ({
    flex: isMobile ? '1 1 calc(50% - 8px)' : '1 1 115px',
    padding: isMobile ? '11px 10px' : '12px 14px',
    fontSize: isMobile ? '12.5px' : '13.5px',
    fontWeight: isActive ? 800 : 700,
    borderRadius: '10px',
    border: isActive ? `2px solid ${theme.accent}` : `1px solid ${theme.border}`,
    cursor: 'pointer',
    background: isActive ? theme.accentSoft : theme.cardBg,
    color: isActive ? (isDarkMode ? '#E8ECF2' : theme.accent) : theme.textMuted,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '6px',
    transition: 'background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease'
  });

  const getAnalyseNavTabStyle = (isActive) => ({
    flex: isMobile ? '1 1 calc(50% - 8px)' : '1 1 115px',
    padding: isMobile ? '11px 10px' : '12px 14px',
    fontSize: isMobile ? '12.5px' : '13.5px',
    fontWeight: 800,
    borderRadius: '10px',
    border: isActive ? `2px solid ${theme.complianceAccent}` : `1.5px solid ${theme.complianceAccent}`,
    cursor: 'pointer',
    background: isActive ? theme.complianceAccent : theme.hintBg,
    color: isActive ? '#FFFFFF' : theme.complianceAccent,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '6px',
    transition: 'background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease'
  });

  const footerLinkStyle = {
    background: 'transparent',
    border: 'none',
    color: theme.accent,
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 700,
    padding: 0,
    textDecoration: 'underline',
    transition: 'color 0.15s ease'
  };

  useEffect(() => {
    const styleId = 'sonar-global-styles';
    let styleTag = document.getElementById(styleId);
    if (!styleTag) {
      styleTag = document.createElement('style');
      styleTag.id = styleId;
      document.head.appendChild(styleTag);
    }
    styleTag.innerHTML = `
      html, body, #root {
        margin: 0 !important;
        padding: 0 !important;
        width: 100% !important;
        min-height: 100vh !important;
        background-color: ${theme.bg} !important;
        color: ${theme.textMain};
        font-family: 'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
        overflow-x: hidden !important;
      }
      * { box-sizing: border-box !important; }
      input::-webkit-calendar-picker-indicator { cursor: pointer; opacity: 0.6; transition: 0.2s; }
      input::-webkit-calendar-picker-indicator:hover { opacity: 1; }
      @keyframes slideInRight { from { opacity: 0; transform: translateX(100%); } to { opacity: 1; transform: translateX(0); } }
      @keyframes fadeOut { from { opacity: 1; transform: translateX(0); } to { opacity: 0; transform: translateX(100%); } }

      .sonar-pill-btn:hover:not(:disabled) {
        background-color: ${theme.accentSoft} !important;
        border-color: ${theme.accent} !important;
        color: ${isDarkMode ? '#E8ECF2' : theme.accent} !important;
      }
      .sonar-pill-btn-active:hover:not(:disabled) {
        background-color: ${theme.accentHover} !important;
        border-color: ${theme.accentHover} !important;
      }
      .sonar-danger-btn:hover:not(:disabled) {
        background-color: ${theme.gegnerAccent} !important;
        border-color: ${theme.gegnerAccent} !important;
        color: #FFFFFF !important;
      }
      .sonar-nav-tab:hover {
        background-color: ${theme.accentSoft} !important;
        border-color: ${theme.accent} !important;
        color: ${isDarkMode ? '#E8ECF2' : theme.accent} !important;
      }
      .sonar-nav-tab-orange:hover {
        background-color: ${theme.complianceAccent} !important;
        border-color: ${theme.complianceAccent} !important;
        color: #FFFFFF !important;
      }

      .sonar-skip-link {
        position: fixed;
        top: -120px;
        left: 16px;
        z-index: 10200;
        background: #0B1329;
        color: #FFFFFF;
        border: 2px solid #38BDF8;
        padding: 10px 16px;
        border-radius: 8px;
        font-size: 13.5px;
        font-weight: 800;
        text-decoration: none;
        box-shadow: 0 10px 25px rgba(11, 19, 41, 0.35);
        transition: top 0.15s ease;
      }
      .sonar-skip-link:focus,
      .sonar-skip-link:focus-visible {
        top: 12px;
      }

      .header-btn {
        padding: 7px 14px !important;
        gap: 7px !important;
      }

      @media (max-width: 850px) {
        .header-btn {
          padding: 7px 11px !important;
          gap: 0 !important;
        }
        .header-btn-text {
          display: none !important;
        }
      }
    `;

    return () => { if (styleTag) document.head.removeChild(styleTag); };
  }, [isDarkMode, theme.bg, theme.textMain, theme.accent, theme.accentHover, theme.accentSoft, theme.gegnerAccent, theme.complianceAccent]);

  const ladeDaten = async () => {
    if (!session?.user?.id) return;
    const uid = session.user.id;
    const isFullUser = isFullAccessSession(session);

    let aktenQuery = supabase
      .from('akten')
      .select('*, akten_historie (*)')
      .order('created_at', { ascending: false });

    // Vollzugänge (Jens & Nico) sowie aktive SaaS-Mandanten laden strikt ihre eigenen echten Akten; reine Demo-Tester sehen zusätzlich die 3 Musterakten
    if (isFullUser || isPaidTenant) {
      aktenQuery = aktenQuery.eq('user_id', uid);
    } else {
      aktenQuery = aktenQuery.or(`user_id.eq.${uid},is_demo_showcase.eq.true`);
    }

    const { data: aktenData, error: aktenError } = await aktenQuery;

    if (!aktenError && aktenData) {
      aktenData.forEach(akte => {
        if (akte.akten_historie) {
          akte.akten_historie.sort((a, b) => new Date(b.datum || b.created_at) - new Date(a.datum || a.created_at));
        }
      });

      const sortedAkten = [...aktenData].sort((a, b) => {
        const aShow = Boolean(a.is_demo_showcase);
        const bShow = Boolean(b.is_demo_showcase);
        if (aShow !== bShow) return aShow ? 1 : -1;
        if (aShow && bShow) {
          return String(a.unser_zeichen || '').localeCompare(String(b.unser_zeichen || ''));
        }
        return new Date(b.created_at) - new Date(a.created_at);
      });

      setAkten(sortedAkten);
    }

    const { data: mandantenData } = await supabase
      .from('mandanten')
      .select('*')
      .eq('user_id', uid)
      .order('firmenname', { ascending: true });
    if (mandantenData) setMandanten(mandantenData);

    const { data: gegnerData } = await supabase
      .from('gegner')
      .select('*')
      .eq('user_id', uid)
      .order('name', { ascending: true });
    if (gegnerData) setGegnerListe(gegnerData);

    // Strikt mandantenisolierter Wissensspeicher (eigene Dokumente + verifizierte globale Gerichts-Streams ohne fremde user_id)
    const { data: wissenData, error: wissenErr } = await supabase
      .from('wissensdatenbank')
      .select('*')
      .or(`user_id.eq.${uid},and(user_id.is.null,firma.eq."Allgemein (Gerichte/Behörden)"),and(user_id.is.null,datei_name.like.RSS_%)`)
      .order('created_at', { ascending: false })
      .limit(1000);

    const filterSafeWissen = (rows) =>
      (rows || []).filter((r) => {
        if (r.user_id && r.user_id === uid) return true;
        if (
          !r.user_id &&
          (r.firma === 'Allgemein (Gerichte/Behörden)' ||
            (r.datei_name && String(r.datei_name).startsWith('RSS_')))
        ) {
          return true;
        }
        return false;
      });

    if (!wissenErr && wissenData) {
      setWissenEintraege(filterSafeWissen(wissenData));
    } else {
      console.warn("Wissensdatenbank Or-Filter Hinweis, lade per Dual-Fallback:", wissenErr);
      const [{ data: ownWissen }, { data: rssWissen }] = await Promise.all([
        supabase.from('wissensdatenbank').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
        supabase.from('wissensdatenbank').select('*').is('user_id', null).like('datei_name', 'RSS_%').order('created_at', { ascending: false }).limit(500)
      ]);
      const mergedMap = new Map();
      (ownWissen || []).forEach(r => mergedMap.set(r.id, r));
      (rssWissen || []).forEach(r => mergedMap.set(r.id, r));
      setWissenEintraege(filterSafeWissen(Array.from(mergedMap.values())));
    }
  };

  // Event-Fallback für externe Mandanten-/Logo-Updates
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleMandantenUpdated = () => {
      ladeDaten();
    };
    window.addEventListener('sonar:mandanten-updated', handleMandantenUpdated);
    return () => window.removeEventListener('sonar:mandanten-updated', handleMandantenUpdated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id, isPaidTenant]);

  // Zentraler Kontingent-Interceptor für alle supabase.functions.invoke('sonar-ai-triage')-Aufrufe
  useEffect(() => {
    if (!supabase?.functions || typeof supabase.functions.invoke !== 'function') return;
    if (supabase.functions.__sonarQuotaHooked) return;

    const origInvoke = supabase.functions.invoke.bind(supabase.functions);
    supabase.functions.__sonarQuotaHooked = true;

    supabase.functions.invoke = async (fnName, invokeOpts) => {
      const res = await origInvoke(fnName, invokeOpts);
      try {
        if (fnName === 'sonar-ai-triage' && res?.data && typeof window !== 'undefined') {
          const d = res.data;
          const reqMode = invokeOpts?.body?.mode || 'ingestion';
          const resolvedMetric =
            reqMode === 'strategy_briefing' || reqMode === 'megalegal_chat'
              ? 'warroom'
              : d.quotaMetric || d.quota_metric || 'scans';

          if (d.quotaBlocked) {
            if (d.isDemoLimit) {
              window.dispatchEvent(
                new CustomEvent('sonar:open-upgrade-modal', { detail: { mode: 'callback' } })
              );
            } else {
              window.dispatchEvent(
                new CustomEvent('sonar:quota-warning', {
                  detail: {
                    metric: resolvedMetric,
                    blocked: true,
                    quota: d.quota || null,
                    message: d.error || d.quota?.message || ''
                  }
                })
              );
            }
            if (!res.error && d.error) {
              return { data: d, error: new Error(d.error) };
            }
          } else if (d.quota && d.quota.warning_level && d.quota.warning_level !== 'none') {
            window.dispatchEvent(
              new CustomEvent('sonar:quota-warning', {
                detail: {
                  metric: resolvedMetric,
                  blocked: false,
                  quota: d.quota
                }
              })
            );
          }
        }
      } catch (_hookErr) {
        // Niemals reguläre Funktionsantworten blockieren
      }
      return res;
    };
  }, []);

  useEffect(() => {
    if (
      !approvalChecking &&
      !approvalDenied &&
      !gateState.checking &&
      (gateState.allowed || gateState.ownerBypass) &&
      !mfaPrompt.required
    ) {
      ladeDaten();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    session?.user?.id,
    approvalChecking,
    approvalDenied,
    isPaidTenant,
    gateState.checking,
    gateState.allowed,
    gateState.ownerBypass,
    mfaPrompt.required
  ]);

  if (approvalChecking || gateState.checking) {
    return (
      <div style={{ minHeight: '100vh', background: theme.bg, color: theme.textMuted, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: 700 }}>
        Prüfe Zugangs- &amp; Sicherheits-Freigabe...
      </div>
    );
  }

  if (!gateState.allowed && !gateState.ownerBypass) {
    return <CockpitLockdownScreen gateState={gateState} onLogout={handleLogout} />;
  }

  if (approvalDenied) {
    return (
      <div style={{ minHeight: '100vh', background: theme.bg, color: theme.textMain, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', textAlign: 'center' }}>
        <div style={{ maxWidth: '460px', background: theme.cardBg, border: `1px solid ${theme.gegnerAccent}`, borderRadius: '14px', padding: '28px' }}>
          <h3 style={{ margin: '0 0 10px 0', color: theme.gegnerAccent }}>Testzugang noch nicht freigeschaltet</h3>
          <p style={{ margin: 0, fontSize: '13.5px', color: theme.textMuted, lineHeight: '1.5' }}>
            Für diese E-Mail-Adresse liegt aktuell keine aktive Freischaltung vor. Sie werden zur Anmeldeseite zurückgeleitet.
          </p>
        </div>
      </div>
    );
  }

  if (mfaPrompt.required && mfaPrompt.factorId) {
    return (
      <CockpitMfaChallengeScreen
        factorId={mfaPrompt.factorId}
        onVerified={() => setMfaPrompt({ required: false, factorId: null })}
        onLogout={handleLogout}
      />
    );
  }

  const handleAcceptDemoDisclaimer = async () => {
    if (!disclaimerChecked || disclaimerSaving) return;
    setDisclaimerSaving(true);
    try {
      const { error } = await supabase.rpc('accept_my_demo_disclaimer');
      if (error) throw new Error(error.message);
      setDisclaimerRequired(false);
    } catch (err) {
      console.error('Fehler beim Speichern der Nutzungsbestätigung:', err);
      alert('Bestätigung konnte nicht gespeichert werden: ' + (err.message || err));
    } finally {
      setDisclaimerSaving(false);
    }
  };

  if (isDemoUser && disclaimerRequired) {
    return (
      <div style={{ minHeight: '100vh', background: theme.bg, color: theme.textMain, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
        <div style={{ maxWidth: '620px', width: '100%', background: theme.cardBg, border: `2px solid ${theme.complianceAccent}`, borderRadius: '16px', padding: isMobile ? '22px 18px' : '32px 30px', boxShadow: '0 16px 40px rgba(11, 19, 41, 0.14)', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: theme.complianceAccent, fontWeight: 900, fontSize: '16px', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
            <Icon name="alert" size={22} />
            <span>Verbindliche Nutzungs-, Datenschutz- &amp; Testbedingungen (Erst-Login)</span>
          </div>

          <div style={{ fontSize: '13.5px', color: theme.textMain, lineHeight: '1.6', display: 'flex', flexDirection: 'column', gap: '10px', background: theme.inputBg, padding: '16px', borderRadius: '10px', border: `1px solid ${theme.border}` }}>
            <div>
              <strong>1. Kein Upload ungeschwärzter Echtdaten Dritter:</strong> Im kostenfreien Test- und Demonstrationsbetrieb dürfen ausschließlich anonymisierte/geschwärzte Musterdokumente oder eigene Testdaten verwendet werden. Das Hochladen fremder personenbezogener Echtdaten, besonderer Kategorien nach Art. 9 DSGVO oder dem Berufs-/Steuergeheimnis (§ 203 StGB, § 30 AO) unterliegender Mandantendaten ohne ausdrückliche Rechtsgrundlage ist untersagt.
            </div>
            <div>
              <strong>2. Technisches Assistenzsystem (Keine Rechts- oder Steuerberatung):</strong> Sämtliche Auswertungen, Strategie-Optionen und Entwürfe sind unverbindliche KI-Textmuster zur internen Vorbereitung (§§ 2, 3 RDG / StBerG) und ersetzen keine Prüfung durch die Geschäftsführung oder einen zugelassenen Berufsträger.
            </div>
            <div>
              <strong>3. Eigenverantwortliche Endkontrolle &amp; Datenschutz-Reset:</strong> Vor jeder Verwendung sind alle Angaben eigenverantwortlich zu prüfen. Über den Button „Demo zurücksetzen“ oben im Cockpit können Sie eigene Testdaten jederzeit rückstandslos löschen.
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', padding: '12px 14px', borderRadius: '10px', background: disclaimerChecked ? theme.accentSoft : theme.hintBg, border: disclaimerChecked ? `1px solid ${theme.accent}` : `1px solid ${theme.hintBorder}`, cursor: 'pointer', fontSize: '13px', fontWeight: 700, lineHeight: '1.5', color: theme.textMain }}>
            <input
              type="checkbox"
              checked={disclaimerChecked}
              onChange={(e) => setDisclaimerChecked(e.target.checked)}
              style={{ marginTop: '3px', width: '18px', height: '18px', accentColor: theme.accent, cursor: 'pointer', flexShrink: 0 }}
            />
            <span>
              Ich habe die obenstehenden Datenschutz-, Geheimhaltungs- und Haftungsbedingungen gelesen, akzeptiere diese verbindlich und bestätige, im Testbetrieb keine ungeschwärzten geschützten Echtdaten Dritter hochzuladen.
            </span>
          </label>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleLogout}
              style={{ background: 'transparent', border: `1px solid ${theme.border}`, color: theme.textMuted, padding: '11px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: 700, fontSize: '13px' }}
            >
              Abbrechen &amp; abmelden
            </button>

            <button
              type="button"
              disabled={!disclaimerChecked || disclaimerSaving}
              onClick={handleAcceptDemoDisclaimer}
              style={{
                background: disclaimerChecked ? theme.accent : theme.border,
                color: disclaimerChecked ? (isDarkMode ? '#0B1329' : '#FFFFFF') : theme.textMuted,
                border: 'none',
                padding: '12px 22px',
                borderRadius: '8px',
                cursor: disclaimerChecked && !disclaimerSaving ? 'pointer' : 'not-allowed',
                fontWeight: 800,
                fontSize: '13.5px',
                flex: isMobile ? '1 1 100%' : '0 0 auto'
              }}
            >
              {disclaimerSaving ? 'Speichere Bestätigung...' : 'Verbindlich bestätigen & Cockpit starten'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const desktopSplitActive = isHelpOpen && !isCompactViewport;

  const handleSkipToWorkspace = (e) => {
    e.preventDefault();
    const targetEl = document.getElementById('cockpit-hauptinhalt');
    if (targetEl) {
      targetEl.focus();
      targetEl.scrollIntoView({ behavior: 'auto' });
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'stretch',
        justifyContent: desktopSplitActive ? 'space-between' : 'center',
        width: '100%',
        minHeight: '100vh',
        position: 'relative',
        backgroundColor: theme.bg
      }}
    >
      {/* --- BARRIEREFREIER DIREKT-SPRUNGLINK ZUM ARBEITSBEREICH (WCAG 2.4.1) --- */}
      <a
        href="#cockpit-hauptinhalt"
        className="sonar-skip-link"
        onClick={handleSkipToWorkspace}
      >
        Direkt zum Arbeitsbereich springen
      </a>

      {/* --- GLOBALER RSS-HEALTH-ALARM --- */}
      <RssFeedHealthAlert
        theme={theme}
        showToast={showToast}
        ladeDaten={ladeDaten}
        mode="popup"
      />

      {/* --- ZENTRALES SUPPORT-, FREIGABE- & TICKET-CENTER --- */}
      <SupportCenterModal
        session={session}
        theme={theme}
        isDarkMode={isDarkMode}
        isOpen={isSupportOpen}
        onClose={() => setIsSupportOpen(false)}
        onUnreadCountChange={setSupportUnreadCount}
        showToast={showToast}
      />

      {/* --- SYSTEM-CHECK-UP & PRÜFPROTOKOLL-ZENTRALE (JENS & NICO) --- */}
      <SystemCheckupModal
        session={session}
        theme={theme}
        isDarkMode={isDarkMode}
        isOpen={isCheckupOpen}
        onClose={() => setIsCheckupOpen(false)}
        onLatestStatusChange={setLatestCheckStatus}
        desktopSplitActive={desktopSplitActive}
        showToast={showToast}
      />

      {/* --- KONTO-SICHERHEIT, 2FA & 60-MIN.-SUPPORT-FREIGABE (STUFE 6.2d / 6.1b) --- */}
      <CockpitSecurityCenterModal
        session={session}
        theme={theme}
        isDarkMode={isDarkMode}
        isOpen={isSecurityOpen}
        onClose={() => setIsSecurityOpen(false)}
        onSupportGrantStateChange={setHasActiveSupportGrant}
        showToast={showToast}
      />

      {/* --- GLOBAL TOAST CONTAINER --- */}
      <div
        role="region"
        aria-label="Systemmeldungen"
        aria-live="polite"
        style={{
          position: 'fixed',
          bottom: '20px',
          right: isMobile ? '12px' : (desktopSplitActive ? 'calc(33.333% + 16px)' : '20px'),
          left: isMobile ? '12px' : 'auto',
          zIndex: 10110,
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          pointerEvents: 'none'
        }}
      >
        {toasts.map(t => (
          <div key={t.id} style={{
            pointerEvents: 'auto',
            background: theme.cardBg,
            color: theme.textMain,
            borderLeft: `5px solid ${t.type === 'success' ? theme.accent : t.type === 'error' ? theme.gegnerAccent : theme.complianceAccent}`,
            padding: '14px 18px',
            borderRadius: '8px',
            boxShadow: isDarkMode ? '0 10px 25px rgba(0,0,0,0.45)' : '0 8px 22px rgba(11,19,41,0.12)',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            minWidth: isMobile ? '0' : '280px',
            maxWidth: isMobile ? '100%' : '450px',
            wordBreak: 'break-word',
            border: `1px solid ${theme.border}`,
            animation: t.fadingOut ? 'fadeOut 0.3s forwards' : 'slideInRight 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275)'
          }}>
            <div style={{ color: t.type === 'success' ? theme.accent : t.type === 'error' ? theme.gegnerAccent : theme.complianceAccent, flexShrink: 0 }}>
              <Icon name={t.type === 'success' ? 'check' : t.type === 'error' ? 'x' : 'alert'} size={20} />
            </div>
            <div style={{ fontSize: '13.5px', whiteSpace: 'pre-wrap', lineHeight: '1.4', textAlign: 'left' }}>{t.message}</div>
          </div>
        ))}
      </div>

      {/* --- AUSGELAGERTES 3-TAB RECHTS-, DATENSCHUTZ- & LIZENZ-MODAL --- */}
      <LegalModal
        legalModalTab={legalModalTab}
        setLegalModalTab={setLegalModalTab}
        theme={theme}
        activeColor={activeColor}
        isDarkMode={isDarkMode}
      />

      {/* --- HAUPT-ARBEITSBEREICH (2/3 BEI AKTIVEM DESKTOP-DOCK, SONST ZENTRIERT BIS 1200PX) --- */}
      <div
        style={{
          flex: desktopSplitActive ? '1 1 66.666%' : '0 1 1200px',
          width: desktopSplitActive ? '66.666%' : '100%',
          maxWidth: desktopSplitActive ? 'none' : '1200px',
          minWidth: 0,
          margin: desktopSplitActive ? '0' : '0 auto',
          padding: 'max(14px, 2vw)',
          display: 'flex',
          flexDirection: 'column',
          minHeight: '100vh'
        }}
      >

        {/* --- HEADER: RUHIGE, EINHEITLICHE SONAR-KOPFZEILE INKL. KUNDEN-LOGO / INITIALEN-BADGE --- */}
        <header
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '18px',
            paddingBottom: '14px',
            borderBottom: `1px solid ${theme.border}`,
            flexWrap: 'wrap',
            gap: '10px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', minWidth: 0 }}>
            <h1 style={{ margin: 0, color: theme.textMain, fontSize: isMobile ? '19px' : '22px', fontWeight: 800, letterSpacing: '0.01em', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="signal" size={23} style={{ color: activeColor }} /> SONAR COCKPIT
            </h1>

            {headerCompanyName && !isMobile && (
              <div
                title={`Aktives Unternehmen: ${headerCompanyName} (Klicken zum Bearbeiten unter MEINE FIRMA)`}
                onClick={() => setActiveTab('tresor')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  paddingLeft: '12px',
                  borderLeft: `1px solid ${theme.border}`,
                  maxWidth: '280px',
                  cursor: 'pointer'
                }}
              >
                {headerCompanyLogoUrl ? (
                  <img
                    src={headerCompanyLogoUrl}
                    alt={`Logo ${headerCompanyName}`}
                    style={{
                      height: '26px',
                      maxWidth: '90px',
                      objectFit: 'contain',
                      borderRadius: '4px'
                    }}
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: '26px',
                      height: '26px',
                      borderRadius: '6px',
                      backgroundColor: theme.accent,
                      color: isDarkMode ? '#0B1329' : '#FFFFFF',
                      fontSize: '11px',
                      fontWeight: 800,
                      letterSpacing: '0.03em',
                      flexShrink: 0
                    }}
                  >
                    {headerCompanyInitials}
                  </span>
                )}
                <span
                  style={{
                    fontSize: '13px',
                    fontWeight: 700,
                    color: theme.textMuted,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                  }}
                >
                  {headerCompanyName}
                </span>
              </div>
            )}
          </div>

          <div role="toolbar" aria-label="Cockpit-Schnellfunktionen" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>

            {/* 1. LIVE-BEDIENHILFE */}
            <button
              type="button"
              data-sonar-help-ignore="true"
              className={isHelpOpen ? 'sonar-pill-btn-active' : 'sonar-pill-btn'}
              aria-pressed={isHelpOpen}
              aria-label={isHelpOpen ? 'Interaktive Live-Bedienhilfe ausschalten' : 'Interaktive Live-Bedienhilfe einschalten'}
              title={isHelpOpen ? 'Interaktive Live-Bedienhilfe ausschalten' : 'Interaktive Live-Bedienhilfe einschalten'}
              onClick={() => setIsHelpOpen(!isHelpOpen)}
              style={getHeaderActionPillStyle(isHelpOpen)}
            >
              <Icon name="bulb" size={17} />
              <span>{isMobile ? (isHelpOpen ? 'Hilfe AN' : 'Hilfe') : (isHelpOpen ? 'Live-Hilfe aktiv' : 'Live-Hilfe')}</span>
            </button>

            {/* 1b. SCANNER SETUP (SCANNEREINRICHTUNG – EXKLUSIV-TOGGLE AUF DER STARTSEITE) */}
            <button
              type="button"
              data-help="header_scanner_setup"
              className={isScannerSetupOpen ? 'sonar-pill-btn-active' : 'sonar-pill-btn'}
              aria-pressed={isScannerSetupOpen}
              aria-label={isScannerSetupOpen ? 'Scanner-Einrichtung zuklappen' : 'Scanner Setup (Scannereinrichtung) öffnen'}
              title={isScannerSetupOpen ? 'Scanner-Einrichtung zuklappen' : 'Scanner Setup (Scannereinrichtung) öffnen'}
              onClick={handleToggleScannerSetup}
              style={{
                ...getHeaderActionPillStyle(isScannerSetupOpen),
                gap: isMobile ? '0' : '7px'
              }}
            >
              <Icon name="folder" size={17} />
              {!isMobile && <span>Scanner Setup</span>}
            </button>

            {/* OPTIONAL FÜR REINE TESTER: DEMO ZURÜCKSETZEN */}
            {isDemoUser && (
              <button
                type="button"
                data-help="header_demo_reset"
                className="sonar-danger-btn"
                aria-label="Alle eigenen Test-Daten und Dokumente dieses Demo-Zugangs löschen"
                title="Alle eigenen Test-Daten und Dokumente dieses Demo-Zugangs löschen"
                disabled={resetLoading}
                onClick={handleDemoReset}
                style={getHeaderDangerPillStyle(resetLoading)}
              >
                <Icon name="trash" size={17} />
                {!isMobile && <span>{resetLoading ? 'Bereinige...' : 'Demo zurücksetzen'}</span>}
              </button>
            )}

            {/* SYSTEM-CHECK-UP & PRÜFPROTOKOLLE (FÜR JENS & NICO) */}
            {hasFullAccess && (
              <button
                type="button"
                data-sonar-help-ignore="true"
                className={isCheckupOpen ? 'sonar-pill-btn-active' : 'sonar-pill-btn'}
                aria-pressed={isCheckupOpen}
                aria-label="System-Check-up und Funktionskontroll-Protokolle öffnen"
                title="7-Säulen System-Check-up & Art.-32-DSGVO-Prüfprotokolle öffnen"
                onClick={() => setIsCheckupOpen(!isCheckupOpen)}
                style={{
                  ...getHeaderActionPillStyle(isCheckupOpen),
                  position: 'relative',
                  gap: isMobile ? '0' : '7px'
                }}
              >
                <Icon name="shield" size={17} />
                {!isMobile && <span>Check-up</span>}
                {latestCheckStatus && (
                  <span
                    aria-hidden="true"
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '999px',
                      background:
                        latestCheckStatus === 'kritisch'
                          ? '#DC2626'
                          : latestCheckStatus === 'warnung'
                          ? '#C2410C'
                          : theme.accent,
                      flexShrink: 0
                    }}
                  />
                )}
              </button>
            )}

            {/* 2. SUPPORT MIT LIVE-BADGE */}
            <button
              type="button"
              data-sonar-help-ignore="true"
              className={isSupportOpen ? 'sonar-pill-btn-active' : 'sonar-pill-btn'}
              aria-pressed={isSupportOpen}
              aria-label={
                supportUnreadCount > 0
                  ? `Support und Mitteilungen (${supportUnreadCount} ungelesen)`
                  : 'Support und Mitteilungen öffnen'
              }
              title={
                supportUnreadCount > 0
                  ? `Support & Mitteilungen (${supportUnreadCount} neu)`
                  : 'Support & Mitteilungen öffnen'
              }
              onClick={() => setIsSupportOpen(!isSupportOpen)}
              style={{
                ...getHeaderActionPillStyle(isSupportOpen),
                position: 'relative',
                gap: isMobile ? '0' : '7px'
              }}
            >
              <Icon name="support" size={17} />
              {!isMobile && <span>Support</span>}
              {supportUnreadCount > 0 && (
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: '-6px',
                    right: '-5px',
                    minWidth: '19px',
                    height: '19px',
                    padding: '0 5px',
                    borderRadius: '999px',
                    background: '#DC2626',
                    color: '#FFFFFF',
                    fontSize: '11px',
                    fontWeight: 800,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    lineHeight: 1
                  }}
                >
                  {supportUnreadCount > 99 ? '99+' : supportUnreadCount}
                </span>
              )}
            </button>

            {/* 2b. KONTO-SICHERHEIT, 2FA & 60-MIN.-SUPPORT-FREIGABE */}
            <button
              type="button"
              data-sonar-help-ignore="true"
              className={isSecurityOpen ? 'sonar-pill-btn-active' : 'sonar-pill-btn'}
              aria-pressed={isSecurityOpen}
              aria-label={
                hasActiveSupportGrant
                  ? 'Konto-Sicherheit öffnen (60-Minuten-Support-Freigabe aktiv)'
                  : 'Konto-Sicherheit, 2FA und Support-Freigabe öffnen'
              }
              title={
                hasActiveSupportGrant
                  ? '60-Min.-Support-Freigabe aktiv – Klicken zum Verwalten oder Schließen'
                  : 'Konto-Sicherheit, 2FA & 60-Min.-Support-Freigabe'
              }
              onClick={() => setIsSecurityOpen(!isSecurityOpen)}
              style={{
                ...getHeaderActionPillStyle(isSecurityOpen),
                position: 'relative',
                gap: isMobile ? '0' : '7px'
              }}
            >
              <Icon name="shield" size={17} />
              {!isMobile && <span>Sicherheit</span>}
              {hasActiveSupportGrant && (
                <span
                  aria-hidden="true"
                  style={{
                    width: '8px',
                    height: '8px',
                    borderRadius: '999px',
                    background: theme.complianceAccent,
                    flexShrink: 0
                  }}
                />
              )}
            </button>

            {/* 3. LIGHT / DARK MODE */}
            <button
              type="button"
              data-help="header_theme_toggle"
              className="sonar-pill-btn"
              aria-pressed={isDarkMode}
              aria-label={isDarkMode ? 'Hellen Papier-Modus (Light Mode) aktivieren' : 'Dunklen Modus (Dark Mode) aktivieren'}
              title={isDarkMode ? 'Light Mode aktivieren' : 'Dark Mode aktivieren'}
              onClick={() => setIsDarkMode(!isDarkMode)}
              style={{
                ...getHeaderActionPillStyle(false),
                gap: isMobile ? '0' : '7px'
              }}
            >
              <Icon name={isDarkMode ? 'sun' : 'moon'} size={17} />
              {!isMobile && <span>{isDarkMode ? 'Light Mode' : 'Dark Mode'}</span>}
            </button>

            {/* 4. ABMELDEN */}
            <button
              type="button"
              className="sonar-danger-btn"
              aria-label="Aus dem Cockpit abmelden"
              title="Abmelden"
              onClick={handleLogout}
              style={getHeaderDangerPillStyle(false)}
            >
              <Icon name="x" size={17} />
              {!isMobile && <span>Abmelden</span>}
            </button>
          </div>
        </header>

        {/* --- OWNER-HINWEIS BEI AKTIVEM DEFCON-LOCKDOWN (ROT/WEISS = AKUTE GEFAHR) --- */}
        {gateState.globalLockdown && gateState.ownerBypass && (
          <div
            role="alert"
            style={{
              marginBottom: '16px',
              padding: '12px 16px',
              borderRadius: '10px',
              background: '#DC2626',
              border: '1px solid #991B1B',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
              fontSize: '13px',
              fontWeight: 700,
              textAlign: 'left'
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="alert" size={18} />
              <span>DEFCON LOCKDOWN AKTIV („Haus ist dicht“): Alle externen Zugänge sind gesperrt – du arbeitest im geschützten Owner-Analyse-Modus.</span>
            </span>
            <a
              href="https://management.sonar-hub.de"
              target="_blank"
              rel="noopener noreferrer"
              style={{
                color: '#DC2626',
                background: '#FFFFFF',
                padding: '5px 11px',
                borderRadius: '6px',
                textDecoration: 'none',
                fontSize: '12px',
                fontWeight: 800
              }}
            >
              In Flügel B entriegeln
            </a>
          </div>
        )}

        {/* --- GLOBALER WARTUNGS- & UPDATE-HINWEIS IM COCKPIT (ORANGE WARNUNG) --- */}
        {maintenanceActive && (
          <div
            style={{
              marginBottom: '16px',
              padding: '12px 16px',
              borderRadius: '10px',
              background: theme.hintBg,
              border: `1px solid ${theme.hintBorder}`,
              color: theme.hintText,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
              fontSize: '13px',
              fontWeight: 700,
              textAlign: 'left'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 280px' }}>
              <Icon name="alert" size={18} style={{ color: theme.complianceAccent, flexShrink: 0 }} />
              <span>{maintenanceMessage}</span>
            </div>
            {hasFullAccess && (
              <button
                type="button"
                onClick={() => setIsSupportOpen(true)}
                style={{
                  background: theme.cardBg,
                  border: `1px solid ${theme.complianceAccent}`,
                  color: theme.complianceAccent,
                  borderRadius: '6px',
                  padding: '4px 10px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                Im Support-Center verwalten
              </button>
            )}
          </div>
        )}

        {/* --- DEMO-CONVERSION-BANNER (AB 5 AKTEN), 10-AKTEN-WEICHE & KOMBI-ONBOARDING (SAAS / ENTERPRISE) --- */}
        <OnboardingConversionModal
          session={session}
          theme={theme}
          isDarkMode={isDarkMode}
          akten={akten}
          mandanten={mandanten}
          ladeDaten={ladeDaten}
          showToast={showToast}
        />

        {/* --- LIVE-KONTINGENTANZEIGE & 4-STUFIGE SAAS-WARNAMPEL (BRONZE / SILBER / GOLD) --- */}
        <QuotaTrafficLightModal
          session={session}
          theme={theme}
          isDarkMode={isDarkMode}
          mandanten={mandanten}
          showToast={showToast}
        />

        {/* --- GEFÜHRTER 6-SCHRITTE-EINRICHTUNGS- & FRISTEN-ASSISTENT FÜR SAAS-MANDANTEN --- */}
        <SaasSetupAssistantBar
          session={session}
          isPaidTenant={isPaidTenant}
          hasFullAccess={hasFullAccess}
          theme={theme}
          isDarkMode={isDarkMode}
          mandanten={mandanten}
          akten={akten}
          setActiveTab={setActiveTab}
          onOpenSupport={() => setIsSupportOpen(true)}
          showToast={showToast}
        />

        {/* --- TAB NAVIGATION (STUFE 6.4b / 4.6: STARTSEITE – AKTEN – MEINE FIRMA – ANALYSE – GEGNER – COMPLIANCE [+ WISSEN NUR FULLACCESS]) --- */}
        <nav
          aria-label="Hauptbereiche im Cockpit"
          data-help="nav_tabs"
          style={{ display: 'flex', flexWrap: 'wrap', gap: isMobile ? '8px' : '12px', marginBottom: '16px', width: '100%' }}
        >
          <button
            type="button"
            className="sonar-nav-tab"
            aria-current={activeTab === 'start' ? 'page' : undefined}
            onClick={() => setActiveTab('start')}
            style={getNavTabStyle(activeTab === 'start')}
          >
            <Icon name="signal" size={20} /> STARTSEITE
          </button>

          <button
            type="button"
            className="sonar-nav-tab"
            aria-current={activeTab === 'akten' ? 'page' : undefined}
            onClick={() => setActiveTab('akten')}
            style={getNavTabStyle(activeTab === 'akten')}
          >
            <Icon name="cabinet" size={20} /> AKTEN
          </button>

          <button
            type="button"
            className="sonar-nav-tab"
            aria-current={activeTab === 'tresor' ? 'page' : undefined}
            onClick={() => setActiveTab('tresor')}
            style={getNavTabStyle(activeTab === 'tresor')}
          >
            <Icon name="building" size={20} /> MEINE FIRMA
          </button>

          <button
            type="button"
            className="sonar-nav-tab-orange"
            aria-current={activeTab === 'analyse' ? 'page' : undefined}
            onClick={() => setActiveTab('analyse')}
            style={getAnalyseNavTabStyle(activeTab === 'analyse')}
          >
            <Icon name="brain" size={20} /> ANALYSE
          </button>

          <button
            type="button"
            className="sonar-nav-tab"
            aria-current={activeTab === 'gegner' ? 'page' : undefined}
            onClick={() => setActiveTab('gegner')}
            style={getNavTabStyle(activeTab === 'gegner')}
          >
            <Icon name="shield" size={20} /> GEGNER
          </button>

          <button
            type="button"
            className="sonar-nav-tab"
            aria-current={activeTab === 'compliance' ? 'page' : undefined}
            onClick={() => setActiveTab('compliance')}
            style={getNavTabStyle(activeTab === 'compliance')}
          >
            <Icon name="alert" size={20} /> COMPLIANCE
          </button>

          {hasFullAccess && (
            <button
              type="button"
              className="sonar-nav-tab"
              aria-current={activeTab === 'wissen' ? 'page' : undefined}
              onClick={() => setActiveTab('wissen')}
              style={getNavTabStyle(activeTab === 'wissen')}
            >
              <Icon name="file" size={20} /> WISSEN
            </button>
          )}
        </nav>

        {/* --- DYNAMISCHE VOLLTEXT-SUCHLEISTE (GLOBAL MIT STUFE 5.10 SCHALTER: AKTEN / MAILS) --- */}
        <div style={{ marginBottom: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div
            role="search"
            data-help="global_search"
            style={{
              background: theme.cardBg,
              borderRadius: '10px',
              padding: '9px 14px',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              flexWrap: isMobile ? 'wrap' : 'nowrap',
              border: `1px solid ${searchScope === 'mails' && suchbegriff.trim() ? theme.accent : theme.border}`
            }}
          >
            {/* Stufe 5.10: Umschalter Akten / Mails */}
            <div
              role="group"
              aria-label="Suchbereich wählen"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                background: theme.inputBg,
                border: `1px solid ${theme.border}`,
                borderRadius: '8px',
                padding: '2px',
                flexShrink: 0
              }}
            >
              <button
                type="button"
                aria-pressed={searchScope === 'akten'}
                onClick={() => {
                  setSearchScope('akten');
                  setFocusMailId(null);
                }}
                style={{
                  background: searchScope === 'akten' ? theme.accent : 'transparent',
                  color: searchScope === 'akten' ? (isDarkMode ? '#0B1329' : '#FFFFFF') : theme.textMuted,
                  border: 'none',
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                Akten
              </button>
              <button
                type="button"
                aria-pressed={searchScope === 'mails'}
                onClick={() => setSearchScope('mails')}
                style={{
                  background: searchScope === 'mails' ? theme.accent : 'transparent',
                  color: searchScope === 'mails' ? (isDarkMode ? '#0B1329' : '#FFFFFF') : theme.textMuted,
                  border: 'none',
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                Mails
              </button>
            </div>

            <Icon name="search" size={19} style={{ color: theme.accent, flexShrink: 0 }} />
            <input
              id="sonar-global-search-input"
              type="search"
              aria-label={
                searchScope === 'mails'
                  ? 'E-Mails direkt durchsuchen (Absender, Empfänger, Betreff, Text, Label)'
                  : 'Übergreifende Volltextsuche oder URL eingeben'
              }
              placeholder={
                searchScope === 'mails'
                  ? 'E-Mails direkt durchsuchen (Absender, Empfänger, Betreff, Text, Label)...'
                  : 'Übergreifende Volltextsuche oder URL eingeben (z.B. https://finanzamt.de...)'
              }
              value={suchbegriff}
              onChange={(e) => {
                const val = e.target.value;
                setSuchbegriff(val);
                if (searchScope === 'akten' && (val.startsWith('http://') || val.startsWith('https://'))) {
                  handleLiveUrlFetch(val);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searchScope === 'mails' && suchbegriff.trim()) {
                  handleOpenMailFromGlobalSearch(null);
                }
              }}
              style={{
                width: '100%',
                minWidth: 0,
                background: 'transparent',
                border: 'none',
                color: theme.textMain,
                fontSize: isMobile ? '14px' : '14.5px',
                outline: 'none'
              }}
            />
            {webFetchLoading && (
              <span role="status" style={{ fontSize: '12px', color: theme.accent, whiteSpace: 'nowrap' }}>
                Lade Webseite...
              </span>
            )}
            {searchScope === 'mails' && mailQuickLoading && (
              <span role="status" style={{ fontSize: '12px', color: theme.accent, whiteSpace: 'nowrap' }}>
                Suche Mails...
              </span>
            )}
            {suchbegriff && (
              <button
                type="button"
                aria-label="Suchbegriff löschen"
                onClick={() => {
                  setSuchbegriff('');
                  setFocusMailId(null);
                }}
                style={{ background: 'transparent', border: 'none', color: theme.textMuted, cursor: 'pointer', flexShrink: 0 }}
              >
                <Icon name="x" size={18} />
              </button>
            )}
          </div>

          {/* STUFE 5.10: LIVE-TREFFERLISTE DER MAIL-DIREKTSUCHE AUS DER HAUPTSUCHE */}
          {searchScope === 'mails' &&
            suchbegriff.trim().length >= 2 &&
            !(activeTab === 'start' && activeStartPanel === 'posteingang') && (
              <div
                style={{
                  background: theme.cardBg,
                  border: `1.5px solid ${theme.accent}`,
                  borderRadius: '10px',
                  padding: '10px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  textAlign: 'left'
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '8px',
                    fontSize: '12px'
                  }}
                >
                  <strong style={{ color: theme.textMain }}>
                    {mailQuickLoading
                      ? `Durchsuche Posteingang nach „${suchbegriff.trim()}“...`
                      : `E-Mail-Treffer für „${suchbegriff.trim()}“: ${mailQuickTotal}`}
                  </strong>
                  <button
                    type="button"
                    onClick={() => handleOpenMailFromGlobalSearch(null)}
                    style={{
                      background: theme.accent,
                      color: isDarkMode ? '#0B1329' : '#FFFFFF',
                      border: 'none',
                      borderRadius: '6px',
                      padding: '4px 10px',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer'
                    }}
                  >
                    Im Posteingang öffnen →
                  </button>
                </div>

                {!mailQuickLoading && mailQuickResults.length === 0 ? (
                  <div style={{ fontSize: '12.5px', color: theme.textMuted }}>
                    Keine E-Mails im Posteingang zu diesem Suchbegriff gefunden.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {mailQuickResults.map((m) => {
                      const dtShort = m.received_at
                        ? new Date(m.received_at).toLocaleDateString('de-DE', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric'
                          })
                        : '-';
                      const statusLabel =
                        m.status === 'junk'
                          ? 'Junk'
                          : m.status === 'uebernommen' || m.status === 'verworfen'
                            ? 'Archiv'
                            : 'Offen';
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => handleOpenMailFromGlobalSearch(m.id)}
                          style={{
                            background: theme.inputBg,
                            color: theme.textMain,
                            border: `1px solid ${theme.border}`,
                            borderRadius: '7px',
                            padding: '8px 10px',
                            textAlign: 'left',
                            cursor: 'pointer',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '10px',
                            flexWrap: 'wrap'
                          }}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: '200px', flex: 1 }}>
                            <strong style={{ fontSize: '13px', color: theme.textMain }}>
                              {m.subject || '(Ohne Betreff)'}
                            </strong>
                            <span style={{ fontSize: '11.5px', color: theme.textMuted }}>
                              Von: {m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email || '-'}
                              {m.unsere_firma ? ` • ${m.unsere_firma}` : ''}
                            </span>
                          </div>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                            <span
                              style={{
                                fontSize: '11px',
                                fontWeight: 800,
                                padding: '2px 7px',
                                borderRadius: '999px',
                                background: theme.cardBg,
                                border: `1px solid ${theme.border}`,
                                color: statusLabel === 'Offen' ? theme.accent : theme.textMuted
                              }}
                            >
                              {statusLabel}
                            </span>
                            <span style={{ fontSize: '11.5px', color: theme.textMuted, fontFamily: 'monospace' }}>
                              {dtShort}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
        </div>

        {/* --- VIEWS ROUTING (STARTSEITE, AKTEN & ANALYSE TEILEN DEN GEMOUNTETEN AKTEN-CONTROLLER FÜR NAHTLOSE ÜBERGABE) --- */}
        <main id="cockpit-hauptinhalt" tabIndex={-1} style={{ flex: '1 0 auto', minWidth: 0, outline: 'none' }}>
          {(activeTab === 'start' || activeTab === 'akten' || activeTab === 'analyse') && (
            <AktenCockpit
              session={session}
              theme={theme}
              akten={akten}
              mandanten={mandanten}
              gegnerListe={gegnerListe}
              ladeDaten={ladeDaten}
              showToast={showToast}
              suchbegriff={searchScope === 'akten' ? suchbegriff : ''}
              mailSearchQuery={searchScope === 'mails' ? suchbegriff : ''}
              onClearMailSearch={() => {
                setSuchbegriff('');
                setFocusMailId(null);
              }}
              focusMailId={focusMailId}
              globalUrlText={globalUrlText}
              setGlobalUrlText={setGlobalUrlText}
              viewMode={activeTab === 'start' ? 'start' : activeTab === 'analyse' ? 'analyse' : 'akten'}
              setActiveTab={setActiveTab}
              activeStartPanel={activeStartPanel}
              setActiveStartPanel={setActiveStartPanel}
            />
          )}

          {/* --- STUFE 4.6: STARTSEITEN-BEREICHE KALENDER & KONTAKTE (EXKLUSIV-TOGGLE MIT POSTEINGANG / FRISTEN / SCHNELLANALYSE) --- */}
          {activeTab === 'start' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '14px' }}>
              {/* 1. KALENDER & GEBURTSTAGE */}
              <section
                aria-label="Kalender und Geburtstage"
                style={{
                  background: theme.cardBg,
                  border: `1px solid ${activeStartPanel === 'kalender' ? theme.accent : theme.border}`,
                  borderRadius: '12px',
                  overflow: 'hidden',
                  transition: 'border-color 0.15s ease'
                }}
              >
                <div
                  onClick={() =>
                    setActiveStartPanel(activeStartPanel === 'kalender' ? null : 'kalender')
                  }
                  style={{
                    padding: '14px 20px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                    cursor: 'pointer',
                    userSelect: 'none'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <Icon name="note" size={20} style={{ color: theme.accent }} />
                    <div style={{ textAlign: 'left' }}>
                      <div style={{ fontSize: '15.5px', fontWeight: 800, color: theme.textMain }}>
                        Kalender &amp; Geburtstage
                      </div>
                      <div style={{ fontSize: '12px', color: theme.textMuted }}>
                        Termine, Fristen, anstehende Geburtstage &amp; Handy-/Outlook-Abo (webcal)
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveStartPanel(activeStartPanel === 'kalender' ? null : 'kalender');
                    }}
                    style={{
                      background: activeStartPanel === 'kalender' ? theme.accent : theme.cardBg,
                      color:
                        activeStartPanel === 'kalender'
                          ? isDarkMode
                            ? '#0B1329'
                            : '#FFFFFF'
                          : theme.accent,
                      border: `1px solid ${theme.accent}`,
                      borderRadius: '8px',
                      padding: '7px 13px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <span>{activeStartPanel === 'kalender' ? 'Zuklappen' : 'Öffnen'}</span>
                    <Icon name={activeStartPanel === 'kalender' ? 'down' : 'right'} size={15} />
                  </button>
                </div>

                {activeStartPanel === 'kalender' && (
                  <div style={{ padding: '0 20px 20px 20px', borderTop: `1px solid ${theme.border}`, paddingTop: '16px' }}>
                    <SonarKalenderPanel
                      session={session}
                      theme={theme}
                      showToast={showToast}
                      suchbegriff={searchScope === 'akten' ? suchbegriff : ''}
                    />
                  </div>
                )}
              </section>

              {/* 2. KONTAKTE / ADRESSBUCH */}
              <section
                aria-label="Kontakte und Adressbuch"
                style={{
                  background: theme.cardBg,
                  border: `1px solid ${activeStartPanel === 'kontakte' ? theme.accent : theme.border}`,
                  borderRadius: '12px',
                  overflow: 'hidden',
                  transition: 'border-color 0.15s ease'
                }}
              >
                <div
                  onClick={() =>
                    setActiveStartPanel(activeStartPanel === 'kontakte' ? null : 'kontakte')
                  }
                  style={{
                    padding: '14px 20px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                    cursor: 'pointer',
                    userSelect: 'none'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <Icon name="book" size={20} style={{ color: theme.accent }} />
                    <div style={{ textAlign: 'left' }}>
                      <div style={{ fontSize: '15.5px', fontWeight: 800, color: theme.textMain }}>
                        Kontakte &amp; Adressbuch
                      </div>
                      <div style={{ fontSize: '12px', color: theme.textMuted }}>
                        Kunden, Partner, CSV-/vCard-Import &amp; DSGVO-Geburtstagsgrüße
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveStartPanel(activeStartPanel === 'kontakte' ? null : 'kontakte');
                    }}
                    style={{
                      background: activeStartPanel === 'kontakte' ? theme.accent : theme.cardBg,
                      color:
                        activeStartPanel === 'kontakte'
                          ? isDarkMode
                            ? '#0B1329'
                            : '#FFFFFF'
                          : theme.accent,
                      border: `1px solid ${theme.accent}`,
                      borderRadius: '8px',
                      padding: '7px 13px',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <span>{activeStartPanel === 'kontakte' ? 'Zuklappen' : 'Öffnen'}</span>
                    <Icon name={activeStartPanel === 'kontakte' ? 'down' : 'right'} size={15} />
                  </button>
                </div>

                {activeStartPanel === 'kontakte' && (
                  <div style={{ padding: '0 20px 20px 20px', borderTop: `1px solid ${theme.border}`, paddingTop: '16px' }}>
                    <SonarAdressbuchPanel
                      session={session}
                      theme={theme}
                      showToast={showToast}
                      suchbegriff={searchScope === 'akten' ? suchbegriff : ''}
                    />
                  </div>
                )}
              </section>
            </div>
          )}

          {activeTab === 'tresor' && (
            <div data-help="tresor_main">
              <FirmenTresor
                session={session}
                theme={theme}
                mandanten={mandanten}
                ladeDaten={ladeDaten}
                showToast={showToast}
                suchbegriff={searchScope === 'akten' ? suchbegriff : ''}
              />
            </div>
          )}

          {activeTab === 'gegner' && (
            <div data-help="gegner_crm_main">
              <GegnerCrm
                session={session}
                theme={theme}
                gegnerListe={gegnerListe}
                ladeDaten={ladeDaten}
                showToast={showToast}
                suchbegriff={searchScope === 'akten' ? suchbegriff : ''}
              />
            </div>
          )}

          {activeTab === 'compliance' && (
            <div data-help="compliance_radar_main">
              <ComplianceRadar
                session={session}
                theme={theme}
                mandanten={mandanten}
                akten={akten}
                ladeDaten={ladeDaten}
                showToast={showToast}
              />
            </div>
          )}

          {activeTab === 'wissen' && (
            <div data-help="wissen_main">
              <Wissensspeicher
                theme={theme}
                wissenEintraege={wissenEintraege}
                mandanten={mandanten}
                gegnerListe={gegnerListe}
                ladeDaten={ladeDaten}
                showToast={showToast}
                suchbegriff={searchScope === 'akten' ? suchbegriff : ''}
              />
            </div>
          )}
        </main>

        {/* --- DURCHGÄNGIGER RECHTS-, VERTRAUENS-, BARRIEREFREIHEITS- & COMPLIANCE-FOOTER --- */}
        <footer
          style={{
            marginTop: '44px',
            paddingTop: '18px',
            paddingBottom: '14px',
            borderTop: `1px solid ${theme.border}`,
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            fontSize: '12px',
            color: theme.textMuted
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '12px',
              alignItems: 'center',
              fontSize: '11.5px',
              color: theme.textMuted
            }}
          >
            <span>Lokaler Privacy-Shield (PII-Maskierung)</span>
            <span aria-hidden="true">•</span>
            <span>Mandantenisolierte RLS-Datenbank &amp; TLS</span>
            <span aria-hidden="true">•</span>
            <span>DSGVO &amp; Art. 50 EU-KI-VO konform</span>
            <span aria-hidden="true">•</span>
            <span>Barrierearm orientiert an WCAG 2.1 AA</span>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px'
            }}
          >
            <div style={{ fontWeight: 700, color: theme.textMain }}>
              {legalOperator.footerCopyrightLine}
            </div>

            <nav aria-label="Rechtliche Informationen, Barrierefreiheit und Wissensdatenbank" style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => setLegalModalTab('impressum')}
                style={footerLinkStyle}
              >
                Impressum (§ 5 DDG)
              </button>

              <button
                type="button"
                onClick={() => setLegalModalTab('datenschutz')}
                style={footerLinkStyle}
              >
                Datenschutz &amp; Cloud-Architektur (DSGVO / KI-VO)
              </button>

              <button
                type="button"
                onClick={() => setLegalModalTab('haftung')}
                style={footerLinkStyle}
              >
                Lizenz-, Haftungs- &amp; RDG/StBerG-Bedingungen
              </button>

              <button
                type="button"
                onClick={() => setLegalModalTab('barrierefreiheit')}
                style={footerLinkStyle}
              >
                Barrierefreiheit (BFSG / WCAG 2.1 AA)
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('wissen');
                  if (typeof window !== 'undefined') {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                }}
                style={footerLinkStyle}
              >
                Wissensdatenbank
              </button>
            </nav>
          </div>
        </footer>

      </div>

      {/* --- RECHTES 1/3 LIVE-INSPEKTOR-DOCK (> 1024px) BZW. SMARTPHONE-POPUP-CONTROLLER (<= 1024px) --- */}
      <InteractiveHelpDock
        isOpen={isHelpOpen}
        onOpen={() => setIsHelpOpen(true)}
        onClose={() => setIsHelpOpen(false)}
        theme={theme}
        isDarkMode={isDarkMode}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isCompactViewport={isCompactViewport}
      />

    </div>
  );
}
