import React, { useState, useEffect, useRef, useCallback } from 'react';
import Icon from './Icon';
import { supabase } from './supabaseClient';
import { isFullAccessSession } from './config/authRoles';
import { checkPrivacyGateForWarRoom } from './utils/privacyMasker';
import { extractFilename } from './utils';
import OutboundSchedulePanel from './outbound/OutboundSchedulePanel';
import RecipientSwitcherPanel from './outbound/RecipientSwitcherPanel';

const MAX_DEMO_AKTEN_LIMIT = 10;
const PAID_SAAS_TIERS = ['bronze', 'silber', 'gold', 'enterprise_byok', 'owner_unlimited'];

function stripUnterakteSuffix(zeichen) {
  return String(zeichen || '')
    .trim()
    .replace(/-[uU]\d{1,4}$/, '');
}

export default function AktenFormular({
  theme,
  btnTextColor,
  inputStyle,
  labelStyle,
  h4StyleAkten,
  quickBtnStyle,
  modus,
  setModus,
  selectedAkteId,
  setSelectedAkteId,
  handleAkteAuswahl,
  sortedAktenForDropdown,
  getAkteDropdownText,
  unserZeichen,
  setUnserZeichen,
  thema,
  setThema,
  aktenzeichen,
  setAktenzeichen,
  gegnerListe,
  handleGegnerAuswahl,
  gegnerName,
  setGegnerName,
  gegnerAnsprechpartner,
  setGegnerAnsprechpartner,
  gegnerTelefon,
  setGegnerTelefon,
  gegnerFax,
  setGegnerFax,
  gegnerEmail,
  setGegnerEmail,
  mandanten,
  handleTresorAuswahl,
  unsereFirma,
  setUnsereFirma,
  unserAnsprechpartner,
  setUnserAnsprechpartner,
  unserEmail,
  setUnserEmail,
  setUnserTelefon,
  unserTelefon,
  typ,
  setTyp,
  datum,
  setDatum,
  aktion,
  setAktion,
  activeAkteObj,
  bezugId,
  setBezugId,
  formatDatum,
  fristExtern,
  setFristExtern,
  handleFristChange,
  wiedervorlage,
  setWiedervorlage,
  handleWVChange,
  setzeWV,
  clearOldFristen,
  setClearOldFristen,
  faxZhd,
  setFaxZhd,
  setShowVersandHistorie,
  handleResendVersand,
  setActiveWarRoomDossier,
  setIsWarRoomOpen,
  onOpenFallakte,
  emailAnhaenge,
  setEmailAnhaenge,
  briefEntwurf,
  setBriefEntwurf,
  versandPdfUrl,
  laedt,
  handleSpeichernCheck,
  gegnerPrompt,
  handleGegnerPromptAccept,
  setGegnerPrompt,
  tresorPrompt,
  handleTresorPromptAccept,
  setTresorPrompt,
  formatRufnummer,
  rawText,
  dateien,
  setDateien,
  showUploadReminder,
  setShowUploadReminder,
  showTriageModal,
  setShowTriageModal,
  triageWvDate,
  setTriageWvDate,
  session,
  ladeDaten,
  showToast,
  // Stufe 1.2f: 3-Wege-Unterakten-Weiche (-U01), parent_akte_id & Vorgangs-Auslagerung
  parentAkteId = null,
  setParentAkteId,
  subakteWeichePrompt = null,
  setSubakteWeichePrompt,
  onApplySubakteWeicheChoice,
  splitHistorieIntoUnterakte
}) {
  const panelStyle = {
    background: theme.cardBg,
    borderRadius: '12px',
    border: `1px solid ${theme.border}`,
    padding: '20px',
    width: '100%',
    wordBreak: 'break-word',
    boxSizing: 'border-box'
  };

  // 3-Farben-System (Papier-Weiß / Schiefer-Dark: Dunkelblau, Hellblau, Webseiten-Orange; Rot nur bei Gefahr/RDG)
  const isDarkMode = theme.bg === '#121722' || theme.bg === '#020617';
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.11)' : '#EBF4FC';
  const softBlueBorder = isDarkMode ? 'rgba(56, 189, 248, 0.42)' : '#BFD9F2';
  const orangeAccent = isDarkMode ? '#F97316' : '#C2410C';
  const orangeSoftBg = isDarkMode ? 'rgba(249, 115, 22, 0.13)' : '#FFF7ED';
  const orangeBorder = isDarkMode ? 'rgba(249, 115, 22, 0.5)' : '#FDBA74';

  // --- DREISTUFIGE BERECHTIGUNGS-WEICHE: VOLLZUGANG (JENS & NICO) + AKTIVE SAAS-/BYOK-MANDANTEN VS. REINER DEMO-MODUS ---
  const isFullAccessUser = isFullAccessSession(session);
  const [isPaidTenant, setIsPaidTenant] = useState(false);

  useEffect(() => {
    let active = true;
    const uid = session?.user?.id || '';
    if (!uid || isFullAccessUser) {
      setIsPaidTenant(false);
      return () => {
        active = false;
      };
    }

    const resolveTenantTier = async () => {
      try {
        const [{ data: quotaRow }, { data: onbRow }, { data: byokRow }] = await Promise.all([
          supabase
            .from('tenant_quotas')
            .select('tier_id, is_unlimited')
            .eq('user_id', uid)
            .maybeSingle(),
          supabase
            .from('customer_onboarding')
            .select('*')
            .eq('user_id', uid)
            .maybeSingle(),
          supabase
            .from('tenant_ai_configs')
            .select('is_active')
            .eq('user_id', uid)
            .eq('is_active', true)
            .maybeSingle()
        ]);

        if (!active) return;

        const tierLow = String(
          quotaRow?.tier_id || onbRow?.selected_tier || onbRow?.tier_id || ''
        )
          .trim()
          .toLowerCase();
        const onbStatus = String(onbRow?.onboarding_status || onbRow?.status || '')
          .trim()
          .toLowerCase();

        const paidDetected =
          PAID_SAAS_TIERS.includes(tierLow) ||
          Boolean(quotaRow?.is_unlimited) ||
          Boolean(byokRow?.is_active) ||
          ['active', 'completed', 'approved_paid', 'live'].includes(onbStatus);

        setIsPaidTenant(paidDetected);
      } catch (_err) {
        // Stilles Fallback für reine Demo-Zugänge
      }
    };

    resolveTenantTier();

    const handleQuotaRefresh = () => {
      resolveTenantTier();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('sonar:quota-updated', handleQuotaRefresh);
    }

    return () => {
      active = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('sonar:quota-updated', handleQuotaRefresh);
      }
    };
  }, [session?.user?.id, isFullAccessUser]);

  const isUnlockedAccount = Boolean(isFullAccessUser || isPaidTenant);
  const isDemoShowcaseLocked = Boolean(activeAkteObj?.is_demo_showcase) && !isFullAccessUser;
  const isDemoMode = !isUnlockedAccount || isDemoShowcaseLocked;

  // --- CLICK-WRAP PFLICHT-BESTÄTIGUNG VOR VERSAND (HUMAN-IN-THE-LOOP: IMMER BEWUSST SETZEN!) ---
  const [isLegalConfirmed, setIsLegalConfirmed] = useState(false);

  // --- STUFE 6.5b: VERSAND AN DRITTE / BETEILIGTE OHNE ÜBERSCHREIBEN DER GEGNER-STAMMDATEN ---
  const [thirdPartyRecipient, setThirdPartyRecipient] = useState(null);
  const isThirdPartyActive = Boolean(thirdPartyRecipient && thirdPartyRecipient.isThirdParty);
  const thirdPartyEmailInputRef = useRef(null);
  const thirdPartyFaxInputRef = useRef(null);

  // --- VERSAND-VERIFIKATION & ABSCHLUSS-SPERRE: VERHINDERT FALSCHE "VERSCHICKT"-MELDUNG & DOPPEL-ABHEFTEN ---
  const [confirmedSentPdfUrl, setConfirmedSentPdfUrl] = useState('');
  const [awaitingVersandPdf, setAwaitingVersandPdf] = useState(false);
  const [versandAbgeschlossen, setVersandAbgeschlossen] = useState(false);
  const [versandKanalLabel, setVersandKanalLabel] = useState('');
  const prevVersandUrlBeforeSendRef = useRef('');
  const lastSentKanalRef = useRef('');

  // --- STUFE 1.2f: AUSLAGERUNGS-PANEL ("VORGÄNGE IN UNTERAKTE AUSLAGERN") FÜR GEWACHSENE SAMMELAKTEN ---
  const [showSplitPanel, setShowSplitPanel] = useState(false);
  const [selectedSplitHistIds, setSelectedSplitHistIds] = useState([]);
  const [splitThema, setSplitThema] = useState('');
  const [splitAktenzeichen, setSplitAktenzeichen] = useState('');
  const [splitNextZeichenPreview, setSplitNextZeichenPreview] = useState('');
  const [splitBusy, setSplitBusy] = useState(false);

  // Setzt Pflicht-Bestätigung, Dritt-Empfänger, Auslagerungs-Panel & Versand-Status beim Wechsel einer Akte oder des Modus konsequent zurück
  useEffect(() => {
    setIsLegalConfirmed(false);
    setThirdPartyRecipient(null);
    setConfirmedSentPdfUrl('');
    setAwaitingVersandPdf(false);
    setVersandAbgeschlossen(false);
    setVersandKanalLabel('');
    setShowSplitPanel(false);
    setSelectedSplitHistIds([]);
    prevVersandUrlBeforeSendRef.current = '';
    lastSentKanalRef.current = '';
  }, [selectedAkteId, modus]);

  // Lädt bei geöffnetem Auslagerungs-Panel das nächste freie -Uxx-Zeichen live über get_next_unterakte_zeichen
  useEffect(() => {
    let active = true;
    if (!showSplitPanel || !activeAkteObj?.id || activeAkteObj.is_demo_showcase) {
      return () => {
        active = false;
      };
    }

    const baseZeichen = stripUnterakteSuffix(activeAkteObj.unser_zeichen) || 'AKTE';
    setSplitNextZeichenPreview(`${baseZeichen}-U01`);
    setSplitAktenzeichen((prev) => prev || activeAkteObj.aktenzeichen || '');

    supabase
      .rpc('get_next_unterakte_zeichen', { p_parent_akte_id: activeAkteObj.id })
      .then(({ data, error }) => {
        if (!active) return;
        if (!error && data?.next_unser_zeichen) {
          setSplitNextZeichenPreview(data.next_unser_zeichen);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [showSplitPanel, activeAkteObj?.id, activeAkteObj?.unser_zeichen, activeAkteObj?.aktenzeichen, activeAkteObj?.is_demo_showcase]);

  // Bestätigt ein Versand-PDF erst dann als "generiert & verschickt", wenn nach realem Klick auf E-Mail/E-Fax eine neue URL zurückkommt
  useEffect(() => {
    if (!versandPdfUrl) {
      setConfirmedSentPdfUrl('');
      if (awaitingVersandPdf && !String(briefEntwurf || '').trim()) {
        setVersandAbgeschlossen(true);
        setVersandKanalLabel(lastSentKanalRef.current || 'E-Mail / E-Fax');
        setAwaitingVersandPdf(false);
      }
      prevVersandUrlBeforeSendRef.current = '';
      return;
    }
    if (awaitingVersandPdf && versandPdfUrl !== prevVersandUrlBeforeSendRef.current) {
      setConfirmedSentPdfUrl(versandPdfUrl);
      setVersandAbgeschlossen(true);
      setVersandKanalLabel(lastSentKanalRef.current || 'E-Mail / E-Fax');
      setAwaitingVersandPdf(false);
    } else if (versandAbgeschlossen && typ !== 'Ausgang' && versandPdfUrl !== confirmedSentPdfUrl) {
      // Neuer Scan geladen -> Abschluss-Sperre wieder aufheben
      setVersandAbgeschlossen(false);
      setVersandKanalLabel('');
    }
  }, [versandPdfUrl, awaitingVersandPdf, briefEntwurf, versandAbgeschlossen, typ, confirmedSentPdfUrl]);

  // Hebt die Versand-Abschluss-Sperre automatisch auf, sobald wieder ein neuer Vorgang/Dateien geladen werden
  useEffect(() => {
    if (versandAbgeschlossen && ((Array.isArray(dateien) && dateien.length > 0) || (Array.isArray(emailAnhaenge) && emailAnhaenge.length > 0))) {
      setVersandAbgeschlossen(false);
      setVersandKanalLabel('');
    }
  }, [dateien, emailAnhaenge, versandAbgeschlossen]);

  const isConfirmedVersandPdf = Boolean(
    versandPdfUrl && confirmedSentPdfUrl && versandPdfUrl === confirmedSentPdfUrl
  );

  // --- STUFE 1.2f: HANDLER FÜR DIE 3-WEGE-STREITGEGENSTANDS- & UNTERAKTEN-WEICHE ---
  const handleSelectWeicheOption = (choiceKey) => {
    if (typeof onApplySubakteWeicheChoice === 'function') {
      onApplySubakteWeicheChoice(choiceKey, subakteWeichePrompt);
      return;
    }
    if (!subakteWeichePrompt) return;

    if (choiceKey === 'unterakte') {
      const rootId = subakteWeichePrompt.rootAkteId || subakteWeichePrompt.targetAkteId || null;
      if (typeof setParentAkteId === 'function') setParentAkteId(rootId);
      setModus('neu');
      if (typeof setSelectedAkteId === 'function') setSelectedAkteId(null);
      setBezugId('');
      if (subakteWeichePrompt.nextUnterakteZeichen) {
        setUnserZeichen(subakteWeichePrompt.nextUnterakteZeichen);
      }
      if (subakteWeichePrompt.suggestedThema) {
        setThema(subakteWeichePrompt.suggestedThema);
      }
      if (subakteWeichePrompt.suggestedAktenzeichen) {
        setAktenzeichen(subakteWeichePrompt.suggestedAktenzeichen);
      }
      setClearOldFristen(false);
      if (typeof setSubakteWeichePrompt === 'function') {
        setSubakteWeichePrompt((prev) => (prev ? { ...prev, activeChoice: 'unterakte' } : null));
      }
      if (typeof showToast === 'function') {
        showToast(
          `Unterakte [${subakteWeichePrompt.nextUnterakteZeichen}] vorbereitet – eigene Fristen & eigener Abschluss aktiv.`,
          'success'
        );
      }
    } else if (choiceKey === 'hauptakte') {
      if (typeof setParentAkteId === 'function') setParentAkteId(null);
      setModus('neu');
      if (typeof setSelectedAkteId === 'function') setSelectedAkteId(null);
      setBezugId('');
      setUnserZeichen('');
      if (subakteWeichePrompt.suggestedThema) {
        setThema(subakteWeichePrompt.suggestedThema);
      }
      setClearOldFristen(true);
      if (typeof setSubakteWeichePrompt === 'function') {
        setSubakteWeichePrompt((prev) => (prev ? { ...prev, activeChoice: 'hauptakte' } : null));
      }
      if (typeof showToast === 'function') {
        showToast('Als komplett eigenständige neue Hauptakte vorbereitet.', 'success');
      }
    } else if (choiceKey === 'bestehend') {
      if (typeof setParentAkteId === 'function') setParentAkteId(null);
      setModus('bestehend');
      if (typeof setSelectedAkteId === 'function') {
        setSelectedAkteId(subakteWeichePrompt.targetAkteId);
      }
      if (subakteWeichePrompt.targetUnserZeichen) {
        setUnserZeichen(subakteWeichePrompt.targetUnserZeichen);
      }
      setBezugId(subakteWeichePrompt.originalMatchedBezugId || '');
      if (subakteWeichePrompt.protectExistingDeadlines) {
        setClearOldFristen(false);
      }
      if (typeof setSubakteWeichePrompt === 'function') {
        setSubakteWeichePrompt((prev) => (prev ? { ...prev, activeChoice: 'bestehend' } : null));
      }
      if (typeof showToast === 'function') {
        showToast(
          `Vorgang verbleibt in Bestandsakte [${subakteWeichePrompt.targetUnserZeichen}]${
            subakteWeichePrompt.protectExistingDeadlines ? ' (bestehende Fristen bleiben geschützt)' : ''
          }.`,
          'success'
        );
      }
    }
  };

  // Startet aus einer geöffneten Bestandsakte heraus per 1-Klick eine neue leere Unterakte (-U01) mit übernommenen Parteidaten
  const handleStartManualSubakteFromActive = async () => {
    if (!activeAkteObj || activeAkteObj.is_demo_showcase) return;
    const rootId = activeAkteObj.parent_akte_id || activeAkteObj.id;
    let nextZeichen = `${stripUnterakteSuffix(activeAkteObj.unser_zeichen) || 'AKTE'}-U01`;

    try {
      const { data, error } = await supabase.rpc('get_next_unterakte_zeichen', {
        p_parent_akte_id: activeAkteObj.id
      });
      if (!error && data?.next_unser_zeichen) {
        nextZeichen = data.next_unser_zeichen;
      }
    } catch (_err) {}

    if (typeof setParentAkteId === 'function') {
      setParentAkteId(rootId);
    }
    setModus('neu');
    if (typeof setSelectedAkteId === 'function') {
      setSelectedAkteId(null);
    }
    setBezugId('');
    setUnserZeichen(nextZeichen);
    setGegnerName(activeAkteObj.gegner_name || gegnerName || '');
    setGegnerAnsprechpartner(activeAkteObj.gegner_ansprechpartner || gegnerAnsprechpartner || '');
    setGegnerTelefon(formatRufnummer(activeAkteObj.gegner_telefon || gegnerTelefon || ''));
    setGegnerEmail(activeAkteObj.gegner_email || gegnerEmail || '');
    setUnsereFirma(activeAkteObj.unsere_firma || unsereFirma || '');
    setUnserAnsprechpartner(activeAkteObj.unser_ansprechpartner || unserAnsprechpartner || '');
    setUnserTelefon(formatRufnummer(activeAkteObj.unser_telefon || unserTelefon || ''));
    setUnserEmail(activeAkteObj.unser_email || unserEmail || '');
    setAktenzeichen(activeAkteObj.aktenzeichen || aktenzeichen || '');
    setThema('');
    setClearOldFristen(false);

    if (typeof showToast === 'function') {
      showToast(
        `Neue Unterakte [${nextZeichen}] vorbereitet – bitte Gegenstand für diesen Teilvorgang eintragen.`,
        'success'
      );
    }
  };

  const toggleSplitHistSelection = (histId) => {
    const key = String(histId);
    setSelectedSplitHistIds((prev) =>
      prev.includes(key) ? prev.filter((id) => id !== key) : [...prev, key]
    );
  };

  const handleExecuteSplitIntoUnterakte = async () => {
    if (!activeAkteObj?.id || typeof splitHistorieIntoUnterakte !== 'function') return;
    if (selectedSplitHistIds.length === 0) {
      if (typeof showToast === 'function') {
        showToast('Bitte wähle mindestens einen Vorgang zum Auslagern aus.', 'warning');
      }
      return;
    }

    const chosenThema =
      String(splitThema || '').trim() ||
      `${activeAkteObj.thema || 'Einzelvorgang'} (${splitNextZeichenPreview.split('-').pop() || 'U01'})`;

    setSplitBusy(true);
    try {
      const res = await splitHistorieIntoUnterakte({
        sourceAkteId: activeAkteObj.id,
        historieIds: selectedSplitHistIds,
        themaOverride: chosenThema,
        aktenzeichenOverride: splitAktenzeichen,
        writeAuditNote: true
      });

      if (res?.ok && res.new_akte_id) {
        setShowSplitPanel(false);
        setSelectedSplitHistIds([]);
        setSplitThema('');
        if (typeof handleAkteAuswahl === 'function') {
          handleAkteAuswahl({ target: { value: String(res.new_akte_id) } });
        } else if (typeof setSelectedAkteId === 'function') {
          setSelectedAkteId(res.new_akte_id);
        }
      }
    } finally {
      setSplitBusy(false);
    }
  };

  // --- STUFE 5.3: SCHEDULED OUTBOUND & WARTESCHLANGEN-KORREKTUR-ZUSTAND ---
  const [editingQueueJob, setEditingQueueJob] = useState(null);
  const [scheduleConfig, setScheduleConfig] = useState({
    sendMode: 'immediate',
    scheduledForIso: null,
    scheduleLabel: '',
    hasHardCollision: false,
    editingQueueJob: null,
    reloadQueue: null
  });

  const handleScheduleConfigChange = useCallback((nextCfg) => {
    if (nextCfg && typeof nextCfg === 'object') {
      setScheduleConfig(nextCfg);
    }
  }, []);

  // Lädt einen angehaltenen Warteschlangen-Auftrag zur Überarbeitung in alle Felder der Schreibmaske
  const handleLoadQueueJobIntoForm = useCallback(
    (job) => {
      if (!job) return;
      setEditingQueueJob(job);

      if (job.akte_id) {
        setModus('bestehend');
        if (typeof handleAkteAuswahl === 'function') {
          handleAkteAuswahl({ target: { value: String(job.akte_id) } });
        }
      } else {
        setModus('neu');
      }

      if (job.bezug_id !== undefined) setBezugId(job.bezug_id || '');
      if (job.unser_zeichen !== undefined) setUnserZeichen(job.unser_zeichen || '');
      if (job.aktenzeichen !== undefined) setAktenzeichen(job.aktenzeichen || '');
      if (job.thema !== undefined && job.thema !== null) setThema(job.thema);

      if (job.unsere_firma !== undefined && job.unsere_firma !== null) {
        setUnsereFirma(job.unsere_firma);
      }
      if (job.unser_ansprechpartner !== undefined && job.unser_ansprechpartner !== null) {
        setUnserAnsprechpartner(job.unser_ansprechpartner);
      }
      if (
        job.unser_telefon !== undefined &&
        job.unser_telefon !== null &&
        typeof setUnserTelefon === 'function'
      ) {
        setUnserTelefon(job.unser_telefon);
      }
      if (job.unser_email !== undefined && job.unser_email !== null) {
        setUnserEmail(job.unser_email);
      }

      // Stufe 6.5b: Falls der Queue-Auftrag an einen Dritten ging, Dritt-Empfänger aktivieren & Akten-Gegner unberührt lassen
      const queuedThirdParty = job?.sender_context?.recipientOverride;
      if (queuedThirdParty && queuedThirdParty.isThirdParty) {
        setThirdPartyRecipient({
          isThirdParty: true,
          id: queuedThirdParty.id || null,
          rolle: queuedThirdParty.rolle || 'Sonstiger Dritter',
          name: queuedThirdParty.name || job.gegner_name || '',
          ansprechpartner: queuedThirdParty.ansprechpartner || job.gegner_ansprechpartner || '',
          email: queuedThirdParty.email || job.gegner_email || '',
          fax: queuedThirdParty.fax || job.gegner_fax || '',
          notiz: queuedThirdParty.notiz || ''
        });
      } else {
        setThirdPartyRecipient(null);
        if (job.gegner_name !== undefined && job.gegner_name !== null) {
          setGegnerName(job.gegner_name);
        }
        if (job.gegner_ansprechpartner !== undefined && job.gegner_ansprechpartner !== null) {
          setGegnerAnsprechpartner(job.gegner_ansprechpartner);
        }
        if (job.gegner_telefon !== undefined && job.gegner_telefon !== null) {
          setGegnerTelefon(job.gegner_telefon);
        }
        if (job.gegner_email !== undefined && job.gegner_email !== null) {
          setGegnerEmail(job.gegner_email);
        }
        if (job.gegner_fax !== undefined && job.gegner_fax !== null) {
          setGegnerFax(job.gegner_fax);
        }
        if (job.fax_zhd !== undefined && job.fax_zhd !== null) {
          setFaxZhd(job.fax_zhd);
        }
      }

      if (job.frist_extern !== undefined) {
        if (typeof handleFristChange === 'function') {
          handleFristChange(job.frist_extern || '');
        } else {
          setFristExtern(job.frist_extern || '');
        }
      }
      if (job.wiedervorlage !== undefined) {
        if (typeof handleWVChange === 'function') {
          handleWVChange(job.wiedervorlage || '');
        } else {
          setWiedervorlage(job.wiedervorlage || '');
        }
      }

      setTyp('Ausgang');
      setAktion(job.subject || '');
      setBriefEntwurf(job.body_text || '');
      setIsLegalConfirmed(false);
    },
    [
      setModus,
      handleAkteAuswahl,
      setBezugId,
      setUnserZeichen,
      setAktenzeichen,
      setThema,
      setUnsereFirma,
      setUnserAnsprechpartner,
      setUnserTelefon,
      setUnserEmail,
      setGegnerName,
      setGegnerAnsprechpartner,
      setGegnerTelefon,
      setGegnerEmail,
      setGegnerFax,
      setFaxZhd,
      handleFristChange,
      setFristExtern,
      handleWVChange,
      setWiedervorlage,
      setTyp,
      setAktion,
      setBriefEntwurf
    ]
  );

  const isScheduledModeActive = Boolean(
    !isDemoMode &&
      scheduleConfig.sendMode &&
      scheduleConfig.sendMode !== 'immediate'
  );

  // --- STATES & REFS FÜR DIE ZWEISTUFIGE DEMO-VERSAND-SICHERHEITSSPERRE ---
  const [demoVersandWarningStep, setDemoVersandWarningStep] = useState(0); // 0 = geschlossen, 1 = Stufe 1, 2 = Stufe 2 (Letzte Warnung)
  const [pendingDemoKanal, setPendingDemoKanal] = useState(null); // 'email' | 'fax'
  const versandEmailInputRef = useRef(null);
  const versandFaxInputRef = useRef(null);

  // Intelligenter CRM-Abgleich für proaktive Selbsthilfe bei fehlender Gegen-E-Mail / Gegen-Faxnummer (Checkliste 1.4e)
  const crmChannelMatch = (() => {
    const targetNameRaw = String(gegnerName || activeAkteObj?.gegner_name || '').trim();
    const targetApRaw = String(gegnerAnsprechpartner || activeAkteObj?.gegner_ansprechpartner || '').trim().toLowerCase();
    if (!targetNameRaw || !Array.isArray(gegnerListe) || gegnerListe.length === 0) {
      return { matchedGegner: null, suggestedEmail: '', suggestedFax: '', suggestedZhd: '' };
    }

    const normTarget = targetNameRaw.toLowerCase();
    const matched =
      gegnerListe.find((g) => String(g?.name || '').trim().toLowerCase() === normTarget) ||
      gegnerListe.find((g) => {
        const gLow = String(g?.name || '').trim().toLowerCase();
        return gLow.length >= 4 && normTarget.length >= 4 && (gLow.includes(normTarget) || normTarget.includes(gLow));
      }) ||
      null;

    if (!matched) {
      return { matchedGegner: null, suggestedEmail: '', suggestedFax: '', suggestedZhd: '' };
    }

    let contacts = [];
    try {
      const parsed = typeof matched.notizen === 'string' ? JSON.parse(matched.notizen) : matched.notizen;
      if (Array.isArray(parsed)) contacts = parsed;
    } catch (_e) {}

    let matchedContact = null;
    if (targetApRaw && targetApRaw !== 'zentrale' && targetApRaw !== 'poststelle') {
      matchedContact =
        contacts.find((c) => {
          const cName = String(c?.name || '').trim().toLowerCase();
          const cAbt = String(c?.abteilung || '').trim().toLowerCase();
          return (
            (cName && (cName.includes(targetApRaw) || targetApRaw.includes(cName))) ||
            (cAbt && (cAbt.includes(targetApRaw) || targetApRaw.includes(cAbt)))
          );
        }) || null;
    }

    const rawSugMail = String(
      matchedContact?.email || matched.email || matched.email_zentrale || ''
    ).trim();
    const rawSugFax = matched.fax ? formatRufnummer(matched.fax) : '';
    const rawSugZhd = String(matchedContact?.name || matchedContact?.abteilung || '').trim();

    return {
      matchedGegner: matched,
      suggestedEmail: rawSugMail,
      suggestedFax: rawSugFax,
      suggestedZhd: rawSugZhd
    };
  })();

  // Blockiert Kopieren / Ausschneiden / Rechtsklick im Entwurfsfeld NUR im reinen Demo-Modus (niemals für aktive SaaS-Mandanten!)
  const handleDemoCopyBlock = (e) => {
    if (isDemoMode) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof showToast === 'function') {
        showToast('Kopieren, Markieren und Ausschneiden ist in der kostenfreien Demo-Ansicht gesperrt.', 'warning');
      }
    }
  };

  // Verhindert nur im reinen Demo-Modus das Markieren von Text im Textarea-Feld
  const handleDemoSelectBlock = (e) => {
    if (isDemoMode && e?.target) {
      try {
        if (e.target.selectionStart !== e.target.selectionEnd) {
          e.target.selectionEnd = e.target.selectionStart;
        }
      } catch (_err) {}
    }
  };

  // Blockiert Tastaturkürzel Strg+C, Strg+X und Strg+A im Textarea nur im reinen Demo-Modus
  const handleDemoKeyDownBlock = (e) => {
    if (isDemoMode && (e.ctrlKey || e.metaKey)) {
      const k = (e.key || '').toLowerCase();
      if (k === 'c' || k === 'x' || k === 'a') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof showToast === 'function') {
          showToast('Tastatur-Kopieren ist in der kostenfreien Demo-Ansicht gesperrt.', 'warning');
        }
      }
    }
  };

  // Führt den eigentlichen Versand bzw. die Warteschlangen-Einreihung aus (MUSTER-Stempel strikt nur im reinen Demo-Modus!)
  const executeActualVersand = (kanalTyp) => {
    if (isDemoMode && briefEntwurf && !briefEntwurf.includes('MUSTER / UNVERBINDLICHE DEMO-ANSICHT')) {
      const stampedText = [
        '==========================================================================',
        '*** MUSTER / UNVERBINDLICHE DEMO-ANSICHT - NICHT ZUM VERSAND GEEIGNET ***',
        'HINWEIS (RDG / StBG): KI-generiertes Textmuster zu Demonstrationszwecken. Keine Rechts- oder Steuerberatung.',
        '==========================================================================\n',
        briefEntwurf.trim(),
        '\n==========================================================================',
        '*** MUSTER / DEMO-VERSION SMARTSONAR - KOPIEREN & VERSENDEN UNTERSAGT ***',
        '=========================================================================='
      ].join('\n');
      setBriefEntwurf(stampedText);
    }
    setDemoVersandWarningStep(0);
    setPendingDemoKanal(null);
    setIsLegalConfirmed(false);

    const kanalText = kanalTyp === 'fax' ? 'E-Fax' : 'E-Mail';
    if (!isScheduledModeActive) {
      lastSentKanalRef.current = kanalText;
      prevVersandUrlBeforeSendRef.current = versandPdfUrl || '';
      setAwaitingVersandPdf(true);
    }

    handleResendVersand(kanalTyp, {
      sendMode: isDemoMode ? 'immediate' : scheduleConfig.sendMode,
      scheduledForIso: isScheduledModeActive ? scheduleConfig.scheduledForIso : null,
      editingQueueJob: editingQueueJob || null,
      recipientOverride: isThirdPartyActive ? thirdPartyRecipient : null,
      onAfterQueueSuccess: () => {
        setEditingQueueJob(null);
        setThirdPartyRecipient(null);
        if (typeof scheduleConfig.reloadQueue === 'function') {
          scheduleConfig.reloadQueue();
        }
      },
      onAfterSendSuccess: () => {
        setThirdPartyRecipient(null);
        setVersandAbgeschlossen(true);
        setVersandKanalLabel(kanalText);
        setAwaitingVersandPdf(false);
      }
    });
  };

  // Fängt Klick auf "E-Mail senden" oder "E-Fax" ab (inkl. Stammdaten-Schranke, Empfänger-/Formatprüfung, Dritt-Empfänger, Frist-Kollisionsschutz & Demo-Warn-Pop-up)
  const handleProtectedVersand = (kanalTyp) => {
    const validMandanten = Array.isArray(mandanten)
      ? mandanten.filter((m) => m && String(m.firmenname || '').trim().length >= 2)
      : [];

    if (validMandanten.length === 0) {
      const msg =
        'STAMMDATEN-SCHRANKE VOR VERSAND:\n\n' +
        'Bitte hinterlege zuerst einmalig deine eigenen Unternehmens-/Absenderdaten im Reiter „WIR“ in der Datenbank, bevor du Schreiben datenschutzkonform per E-Mail oder Fax versendest.';
      window.alert(msg);
      if (typeof showToast === 'function') {
        showToast('Versand gesperrt: Bitte zuerst eigene Stammdaten im Reiter „WIR“ speichern.', 'warning');
      }
      return;
    }

    if (tresorPrompt) {
      if (typeof showToast === 'function') {
        showToast('Bitte bestätige zuerst oben den blauen Tresor-Hinweis (Mandant zuweisen oder neu anlegen), damit die Stammdaten gesichert sind.', 'warning');
      }
      return;
    }

    if (!isLegalConfirmed) {
      if (typeof showToast === 'function') {
        showToast('Bitte bestätigen Sie zuerst die eigenverantwortliche Prüfung des Entwurfs.', 'warning');
      }
      return;
    }

    if (isThirdPartyActive && !String(thirdPartyRecipient?.name || '').trim()) {
      if (typeof showToast === 'function') {
        showToast('Bitte trage zuerst Name / Kanzlei des gewählten Dritten ein (für Briefkopf & Akten-Historie).', 'warning');
      }
      return;
    }

    // Proaktive Prüfung auf vorhandene & formal gültige Ziel-E-Mail / Ziel-Faxnummer (ohne Verlust des Prüf-Häkchens!)
    const targetRecipient = isThirdPartyActive
      ? kanalTyp === 'email'
        ? String(thirdPartyRecipient?.email || '').trim()
        : String(thirdPartyRecipient?.fax || '').trim()
      : kanalTyp === 'email'
        ? String(gegnerEmail || '').trim()
        : String(gegnerFax || '').trim();

    const focusRecipientInput = () => {
      const refEl = isThirdPartyActive
        ? kanalTyp === 'email'
          ? thirdPartyEmailInputRef.current
          : thirdPartyFaxInputRef.current
        : kanalTyp === 'email'
          ? versandEmailInputRef.current
          : versandFaxInputRef.current;
      if (refEl) {
        refEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        refEl.focus();
      }
    };

    if (!targetRecipient) {
      if (typeof showToast === 'function') {
        if (isThirdPartyActive) {
          showToast(
            kanalTyp === 'email'
              ? 'Bitte trage zuerst die E-Mail-Adresse des gewählten Dritten ein!'
              : 'Bitte trage zuerst die Faxnummer des gewählten Dritten ein!',
            'warning'
          );
        } else if (kanalTyp === 'email') {
          const crmHint = crmChannelMatch.suggestedEmail
            ? ` (Tipp: Im CRM ist „${crmChannelMatch.suggestedEmail}“ hinterlegt – per 1-Klick übernehmbar)`
            : '';
          showToast(
            isDemoMode
              ? `Bitte trage zuerst eine Test-E-Mail-Adresse in „Versand-E-Mail (Gegner)“ ein!${crmHint}`
              : `Kein E-Mail-Empfänger eingetragen: Bitte trage zuerst „Versand-E-Mail (Gegner)“ ein${crmHint}.`,
            'warning'
          );
        } else {
          const crmHint = crmChannelMatch.suggestedFax
            ? ` (Tipp: Im CRM ist „${crmChannelMatch.suggestedFax}“ hinterlegt – per 1-Klick übernehmbar)`
            : '';
          showToast(
            isDemoMode
              ? `Bitte trage zuerst eine Test-Faxnummer in „Versand-Faxnummer (Gegner)“ ein!${crmHint}`
              : `Keine Gegen-Faxnummer eingetragen: Bitte trage zuerst „Versand-Faxnummer (Gegner)“ ein${crmHint}.`,
            'warning'
          );
        }
      }
      focusRecipientInput();
      return;
    }

    if (kanalTyp === 'email') {
      const addrList = targetRecipient
        .split(/[,;\s]+/)
        .map((a) => a.trim())
        .filter(Boolean);
      const invalidAddr = addrList.find((a) => !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a));
      if (addrList.length === 0 || invalidAddr) {
        if (typeof showToast === 'function') {
          showToast(
            `Ungültige Empfänger-E-Mail${invalidAddr ? ` („${invalidAddr}“)` : ''}: Bitte Schreibweise vor dem Versand korrigieren.`,
            'warning'
          );
        }
        focusRecipientInput();
        return;
      }

      const loopAddr = addrList.find((a) => a.toLowerCase().endsWith('@in.sonar-hub.de'));
      if (loopAddr) {
        if (typeof showToast === 'function') {
          showToast(
            `Loop-Schutz aktiv: Eigene Eingangs-Postfächer (${loopAddr}) dürfen nicht als Versand-Empfänger eingetragen werden.`,
            'error'
          );
        }
        focusRecipientInput();
        return;
      }
    } else if (kanalTyp === 'fax') {
      const faxDigits = targetRecipient.replace(/\D/g, '');
      if (faxDigits.length < 6) {
        if (typeof showToast === 'function') {
          showToast(
            `Unvollständige Faxnummer („${targetRecipient}“): Bitte Vorwahl und Rufnummer prüfen.`,
            'warning'
          );
        }
        focusRecipientInput();
        return;
      }
    }

    // Stufe 5.3: Zeitsteuerungs- & Fristkollisions-Schranke vor dem Einplanen
    if (isScheduledModeActive) {
      if (!scheduleConfig.scheduledForIso) {
        if (typeof showToast === 'function') {
          showToast('Bitte wähle einen gültigen Versandtermin für die Einplanung aus.', 'warning');
        }
        return;
      }

      if (scheduleConfig.hasHardCollision) {
        const proceedDespiteCollision = window.confirm(
          'AKUTE FRIST-KOLLISIONS-WARNUNG:\n\n' +
            'Der gewählte Versandzeitpunkt liegt am Tag des behördlichen Fristablaufs oder sogar danach!\n\n' +
            'Klicke auf „Abbrechen“, um oben auf „Sofort senden“ umzuschalten (dringend empfohlen), oder auf „OK“, falls du den zeitversetzten Versand dennoch eigenverantwortlich einplanen möchtest.'
        );
        if (!proceedDespiteCollision) {
          return;
        }
      }
    }

    if (!isDemoMode) {
      executeActualVersand(kanalTyp);
      return;
    }

    setPendingDemoKanal(kanalTyp);
    setDemoVersandWarningStep(1);
  };

  // Bricht den Demo-Versand ab, trägt automatisch die Login-E-Mail des Testers ein und entfernt eine evtl. eingetragene Faxnummer
  const handleAbortDemoVersandAndFocusField = () => {
    const testerLoginEmail = session?.user?.email ? String(session.user.email).trim() : '';

    if (isThirdPartyActive) {
      setThirdPartyRecipient((prev) =>
        prev
          ? {
              ...prev,
              email: testerLoginEmail || prev.email,
              fax: ''
            }
          : prev
      );
    } else {
      if (testerLoginEmail) {
        setGegnerEmail(testerLoginEmail);
      }
      if (gegnerFax) {
        setGegnerFax('');
      }
    }

    setDemoVersandWarningStep(0);
    setPendingDemoKanal(null);

    if (typeof showToast === 'function' && testerLoginEmail) {
      showToast(
        `Ihre eigene E-Mail-Adresse (${testerLoginEmail}) wurde automatisch ins Empfängerfeld eingetragen und die Faxnummer entfernt.`,
        'success'
      );
    }

    setTimeout(() => {
      const targetRef = isThirdPartyActive ? thirdPartyEmailInputRef.current : versandEmailInputRef.current;
      if (targetRef) {
        targetRef.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetRef.focus();
      }
    }, 80);
  };

  // Schlichtes Line-Icon für Kalender (exakt passend zur bestehenden Icon-Komponente)
  const renderCalendarIcon = (size = 16) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );

  // --- STATES FÜR DIE ZWEISTUFIGE GEGNER- & ANSPRECHPARTNER-ZUWEISUNG ---
  const [promptTargetGegnerId, setPromptTargetGegnerId] = useState('__NEU__');
  const [promptSelectedApMode, setPromptSelectedApMode] = useState('new');
  const [promptNewAbteilung, setPromptNewAbteilung] = useState('');
  const [promptNewName, setPromptNewName] = useState('');
  const [promptNewTel, setPromptNewTel] = useState('');
  const [promptNewEmail, setPromptNewEmail] = useState('');

  // --- STATES FÜR DAS AUFGABEN-, ZAHLUNGS- & TERMIN-MODUL ---
  const [showTaskPanel, setShowTaskPanel] = useState(false);
  const [taskType, setTaskType] = useState('Zahlung / Überweisung');
  const [taskDate, setTaskDate] = useState('');
  const [taskBetrag, setTaskBetrag] = useState('');
  const [taskEmpfaenger, setTaskEmpfaenger] = useState('');
  const [taskIban, setTaskIban] = useState('');
  const [taskVwz, setTaskVwz] = useState('');
  const [taskNotiz, setTaskNotiz] = useState('');

  // Synchronisiere Standardwerte für das Termin-Panel, wenn es geöffnet wird
  useEffect(() => {
    if (showTaskPanel) {
      if (!taskDate) {
        setTaskDate(wiedervorlage || fristExtern || new Date().toISOString().split('T')[0]);
      }
      if (!taskEmpfaenger && gegnerName) {
        setTaskEmpfaenger(gegnerName);
      }
      if (!taskVwz && aktenzeichen) {
        setTaskVwz(aktenzeichen);
      }
    }
  }, [showTaskPanel, wiedervorlage, fristExtern, gegnerName, aktenzeichen]);

  // Hilfsfunktion: Baut den strukturierten Aufgabentext und übernimmt alles in die Akten-Maske
  const applyTaskToForm = () => {
    const zielDatum = taskDate || wiedervorlage || new Date().toISOString().split('T')[0];
    setTyp('Intern');
    handleWVChange(zielDatum);

    const empf = taskEmpfaenger || gegnerName || 'Gegenseite';
    let neuAktion = '';
    let blockLines = [];

    if (taskType === 'Zahlung / Überweisung') {
      neuAktion = `TERMIN ZAHLUNG: ${taskBetrag ? taskBetrag + ' € ' : ''}an ${empf} (Fällig: ${formatDatum(zielDatum)})`;
      blockLines = [
        `=== INTERNE ZAHLUNGSANWEISUNG / TERMIN ===`,
        `Aufgabe: ${taskType}`,
        `Fälligkeitsdatum (WV): ${formatDatum(zielDatum)}`,
        `Empfänger: ${empf}`,
        `Betrag: ${taskBetrag ? taskBetrag + ' €' : 'siehe Dokument'}`,
        `IBAN: ${taskIban || '-'}`,
        `Verwendungszweck / Kassenzeichen: ${taskVwz || aktenzeichen || '-'}`,
        `Mandant / Zahler: ${unsereFirma || '-'}`,
        taskNotiz ? `Hinweis / Bedingung: ${taskNotiz}` : null,
        `==========================================`
      ].filter(Boolean);
    } else {
      neuAktion = `INTERNER TERMIN (${taskType}): ${taskNotiz || thema || empf} (WV: ${formatDatum(zielDatum)})`;
      blockLines = [
        `=== INTERNER TERMIN / AUFGABE ===`,
        `Aufgabe: ${taskType}`,
        `Termin / Wiedervorlage: ${formatDatum(zielDatum)}`,
        `Bezug / Gegner: ${empf}`,
        `Aktenzeichen: ${aktenzeichen || '-'}`,
        taskNotiz ? `Arbeitsanweisung / Details: ${taskNotiz}` : null,
        `=================================`
      ].filter(Boolean);
    }

    setAktion(neuAktion);
    const blockText = blockLines.join('\n');
    setBriefEntwurf(prev => (prev && prev.trim() !== '' ? `${blockText}\n\n${prev}` : blockText));
    showToast('Termin & Anweisung in Maske (Typ: Intern + WV) übernommen!', 'success');
  };

  // Hilfsfunktion: Öffnet Google Kalender mit vorbefülltem Ganztagestermin
  const pushToGoogleCalendar = () => {
    const zielDatum = taskDate || wiedervorlage || fristExtern || new Date().toISOString().split('T')[0];
    const startObj = new Date(zielDatum);
    if (isNaN(startObj.getTime())) {
      showToast('Bitte wähle zuerst ein gültiges Termin-Datum!', 'warning');
      return;
    }
    const endObj = new Date(startObj);
    endObj.setDate(endObj.getDate() + 1);

    const fmtDate = (d) => d.toISOString().split('T')[0].replace(/-/g, '');
    const datesParam = `${fmtDate(startObj)}/${fmtDate(endObj)}`;

    const zeichenPrefix = unserZeichen ? `[${unserZeichen}] ` : '';
    const empf = taskEmpfaenger || gegnerName || 'Akte';
    const titleStr = taskType === 'Zahlung / Überweisung'
      ? `${zeichenPrefix}ZAHLUNG ${taskBetrag ? taskBetrag + ' € ' : ''}— ${empf}`
      : `${zeichenPrefix}${taskType}: ${empf} (${thema || 'Vorgang'})`;

    const detailsLines = [
      `SONAR AKTEN-TERMIN (${taskType})`,
      `Unser Zeichen: ${unserZeichen || '-'}`,
      `Mandant: ${unsereFirma || '-'}`,
      `Gegner / Behörde: ${empf}`,
      `Gegenstand: ${thema || '-'}`,
      `Aktenzeichen: ${aktenzeichen || '-'}`,
      taskType === 'Zahlung / Überweisung' ? `\n--- ZAHLUNGSDATEN ---\nBetrag: ${taskBetrag ? taskBetrag + ' €' : '-'}\nIBAN: ${taskIban || '-'}\nVerwendungszweck: ${taskVwz || aktenzeichen || '-'}` : null,
      taskNotiz ? `\nNotiz / Bedingung:\n${taskNotiz}` : null,
      briefEntwurf ? `\n--- AKTEN-TEXT / ENTWURF ---\n${briefEntwurf}` : null
    ].filter(Boolean).join('\n');

    const gcalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(titleStr)}&dates=${datesParam}&details=${encodeURIComponent(detailsLines)}`;
    window.open(gcalUrl, '_blank', 'noopener,noreferrer');
  };

  // Hilfsfunktion: Kontakte eines Gegners aus dem JSON-Feld "notizen" lesen
  const getContactsForGegner = (gObj) => {
    if (!gObj) return [];
    try {
      const parsed = typeof gObj.notizen === 'string' ? JSON.parse(gObj.notizen) : gObj.notizen;
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {}
    return [];
  };

  // Initialisierung, sobald ein neuer gegnerPrompt reinkommt
  useEffect(() => {
    if (gegnerPrompt) {
      const firstId = gegnerPrompt.vorschlaege && gegnerPrompt.vorschlaege.length > 0
        ? String(gegnerPrompt.vorschlaege[0].id)
        : '__NEU__';
      setPromptTargetGegnerId(firstId);

      const detectedAP = (gegnerPrompt.obj?.ansprechpartner || '').trim();
      setPromptNewAbteilung('');
      setPromptNewName(detectedAP);
      setPromptNewTel(gegnerPrompt.obj?.telefon || '');
      setPromptNewEmail(gegnerPrompt.obj?.email || '');

      if (firstId !== '__NEU__') {
        const gObj = gegnerListe.find(g => String(g.id) === firstId);
        const contacts = getContactsForGegner(gObj);
        const cleanAP = detectedAP.toLowerCase();

        if (!cleanAP || cleanAP === 'zentrale' || cleanAP === 'poststelle') {
          setPromptSelectedApMode('existing_zentrale');
        } else {
          const foundIdx = contacts.findIndex(c => {
            const cName = (c.name || '').trim().toLowerCase();
            const cAbt = (c.abteilung || '').trim().toLowerCase();
            return (cName && (cName.includes(cleanAP) || cleanAP.includes(cName))) ||
                   (cAbt && (cAbt.includes(cleanAP) || cleanAP.includes(cAbt)));
          });
          if (foundIdx !== -1) {
            setPromptSelectedApMode(`existing_${foundIdx}`);
          } else {
            setPromptSelectedApMode('new');
          }
        }
      } else {
        setPromptSelectedApMode('new');
      }
    }
  }, [gegnerPrompt, gegnerListe]);

  // Wenn der Nutzer im ersten Dropdown die Behörde wechselt, Kontakte neu abgleichen
  const handlePromptGegnerChange = (newId) => {
    setPromptTargetGegnerId(newId);
    if (newId === '__NEU__') {
      setPromptSelectedApMode('new');
      return;
    }
    const gObj = gegnerListe.find(g => String(g.id) === String(newId));
    const contacts = getContactsForGegner(gObj);
    const cleanAP = (gegnerPrompt?.obj?.ansprechpartner || '').trim().toLowerCase();

    if (!cleanAP || cleanAP === 'zentrale' || cleanAP === 'poststelle') {
      setPromptSelectedApMode('existing_zentrale');
    } else {
      const foundIdx = contacts.findIndex(c => {
        const cName = (c.name || '').trim().toLowerCase();
        const cAbt = (c.abteilung || '').trim().toLowerCase();
        return (cName && (cName.includes(cleanAP) || cleanAP.includes(cName))) ||
               (cAbt && (cAbt.includes(cleanAP) || cleanAP.includes(cAbt)));
      });
      if (foundIdx !== -1) {
        setPromptSelectedApMode(`existing_${foundIdx}`);
      } else {
        setPromptSelectedApMode('new');
      }
    }
  };

  const executeGegnerPromptSubmit = () => {
    if (promptTargetGegnerId === '__NEU__') {
      handleGegnerPromptAccept('neu', null, {
        mode: 'new',
        abteilung: promptNewAbteilung,
        name: promptNewName,
        telefon: promptNewTel,
        email: promptNewEmail
      });
    } else {
      if (promptSelectedApMode.startsWith('existing_')) {
        const idxKey = promptSelectedApMode.replace('existing_', '');
        handleGegnerPromptAccept('zuweisen', promptTargetGegnerId, {
          mode: 'existing',
          index: idxKey
        });
      } else {
        handleGegnerPromptAccept('zuweisen', promptTargetGegnerId, {
          mode: 'new',
          abteilung: promptNewAbteilung,
          name: promptNewName,
          telefon: promptNewTel,
          email: promptNewEmail
        });
      }
    }
  };

  // Prüft strikt NUR für reine Demo-Tester (!isUnlockedAccount) das löschsichere 10-Vorgänge-Kontingent
  // Stufe 1.2f Fairness: Unterakten (parentAkteId !== null bzw. -U01) belegen keinen Demo-Hauptakten-Slot!
  const hasSavableContent = Boolean(
    String(thema || '').trim() ||
    String(aktion || '').trim() ||
    String(briefEntwurf || '').trim() ||
    (Array.isArray(dateien) && dateien.length > 0) ||
    (Array.isArray(emailAnhaenge) && emailAnhaenge.length > 0) ||
    (versandPdfUrl && !isConfirmedVersandPdf)
  );
  const isAbheftenBlockedByVersand = Boolean(
    versandAbgeschlossen || (isConfirmedVersandPdf && typ === 'Ausgang')
  );
  const isAbheftenDisabled = Boolean(laedt || isAbheftenBlockedByVersand || !hasSavableContent);

  const isCreatingSubakte = Boolean(
    modus === 'neu' && (parentAkteId || /-[uU]\d{1,4}$/.test(String(unserZeichen || '').trim()))
  );

  const handleProtectedSubmit = async (e) => {
    e.preventDefault();
    if (isAbheftenBlockedByVersand || !hasSavableContent) {
      return;
    }

    if (!isUnlockedAccount && modus === 'neu' && !isCreatingSubakte) {
      try {
        const { count: aktenCount } = await supabase
          .from('akten')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', session.user.id)
          .eq('is_demo_showcase', false)
          .is('parent_akte_id', null);

        const { count: logCount } = await supabase
          .from('demo_usage_log')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', session.user.id);

        const usedTotal = Math.max(aktenCount || 0, logCount || 0);
        if (usedTotal >= MAX_DEMO_AKTEN_LIMIT) {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('sonar:open-upgrade-modal', {
                detail: { source: 'akte_create_demo_limit', used: usedTotal }
              })
            );
          }
          showToast(
            `Demo-Limit erreicht: In der kostenfreien Testversion können maximal ${MAX_DEMO_AKTEN_LIMIT} Hauptakten angelegt werden (Unterakten -U01 zählen fairerweise nicht als zusätzliche Hauptakte).`,
            'error'
          );
          return;
        }

        await supabase.from('demo_usage_log').insert([
          { user_id: session.user.id, action_mode: 'akte_create' }
        ]);
      } catch (quotaErr) {
        console.warn('Fehler beim Prüfen des Demo-Aktenlimits:', quotaErr);
      }
    }

    setShowTaskPanel(false);
    setTaskBetrag('');
    setTaskIban('');
    setTaskVwz('');
    setTaskNotiz('');
    setIsLegalConfirmed(false);
    setEditingQueueJob(null);
    setThirdPartyRecipient(null);
    setConfirmedSentPdfUrl('');
    setAwaitingVersandPdf(false);
    setVersandAbgeschlossen(false);
    setVersandKanalLabel('');
    prevVersandUrlBeforeSendRef.current = '';
    lastSentKanalRef.current = '';

    if (typeof handleSpeichernCheck === 'function') {
      handleSpeichernCheck(e);
    }
  };

  // Aktuell im Gegner-Prompt ausgewählte Behörde + deren gespeicherte Kontakte
  const currentSelectedGegnerObj = gegnerPrompt && promptTargetGegnerId !== '__NEU__'
    ? gegnerListe.find(g => String(g.id) === String(promptTargetGegnerId))
    : null;
  const currentPromptContacts = getContactsForGegner(currentSelectedGegnerObj);

  const demoTargetLabel = isThirdPartyActive
    ? pendingDemoKanal === 'email'
      ? (thirdPartyRecipient?.email || 'Unbekannte E-Mail')
      : (thirdPartyRecipient?.fax || 'Unbekannte Faxnummer')
    : pendingDemoKanal === 'email'
      ? (gegnerEmail || 'Unbekannte E-Mail')
      : (gegnerFax || 'Unbekannte Faxnummer');
  const demoBehoerdenLabel = isThirdPartyActive
    ? `${thirdPartyRecipient?.rolle || 'Dritter'}: ${thirdPartyRecipient?.name || 'Unbekannter Dritter'}`
    : (gegnerName || 'die eingetragene Behörde / Gegenpartei');
  const demoKanalLabel = pendingDemoKanal === 'email' ? 'E-Mail' : 'E-Fax';
  const testerLoginEmailPreview = session?.user?.email ? String(session.user.email).trim() : '';

  const activeVorgaengeCount =
    activeAkteObj && Array.isArray(activeAkteObj.akten_historie)
      ? activeAkteObj.akten_historie.length
      : 0;

  const activeOpenFristenList =
    activeAkteObj &&
    activeAkteObj.status !== 'Erledigt' &&
    Array.isArray(activeAkteObj.akten_historie)
      ? activeAkteObj.akten_historie.filter((h) => Boolean(h?.frist_extern))
      : [];

  const linkedParentAkteObj =
    parentAkteId && Array.isArray(sortedAktenForDropdown)
      ? sortedAktenForDropdown.find((a) => String(a.id) === String(parentAkteId)) || null
      : null;

  const activeRootParentForExisting =
    activeAkteObj?.parent_akte_id && Array.isArray(sortedAktenForDropdown)
      ? sortedAktenForDropdown.find((a) => String(a.id) === String(activeAkteObj.parent_akte_id)) || null
      : null;

  const sortedActiveHistForSplit =
    activeAkteObj && Array.isArray(activeAkteObj.akten_historie)
      ? [...activeAkteObj.akten_historie].sort(
          (a, b) => new Date(b.datum || b.created_at || 0) - new Date(a.datum || a.created_at || 0)
        )
      : [];

  // Geladenen Einzelschritt (bezugId) inkl. seiner verknüpften Dokumente direkt sichtbar machen
  const loadedBezugHistObj =
    bezugId && activeAkteObj && Array.isArray(activeAkteObj.akten_historie)
      ? activeAkteObj.akten_historie.find((h) => String(h.id) === String(bezugId)) || null
      : null;

  const loadedBezugDocUrls = loadedBezugHistObj?.dokument_url
    ? String(loadedBezugHistObj.dokument_url)
        .split(',')
        .map((u) => u.trim())
        .filter((u) => u !== '' && !u.toLowerCase().split('?')[0].split('#')[0].endsWith('.md'))
    : [];

  return (
    <>
      {/* --- ZWEISTUFIGES SICHERHEITS-WARN-MODAL FÜR REINE DEMO-TESTER VOR E-MAIL- / FAX-VERSAND --- */}
      {isDemoMode && demoVersandWarningStep > 0 && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.88)',
            zIndex: 10050,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px'
          }}
        >
          <div
            style={{
              background: theme.cardBg || '#1B2230',
              border: demoVersandWarningStep === 2 ? '3px solid #DC2626' : `2px solid ${orangeAccent}`,
              borderRadius: '14px',
              padding: '28px',
              maxWidth: demoVersandWarningStep === 2 ? '500px' : '620px',
              width: '100%',
              boxShadow: '0 20px 50px rgba(0,0,0,0.75)',
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
              textAlign: 'left'
            }}
          >
            {demoVersandWarningStep === 1 ? (
              <>
                <div
                  style={{
                    background: orangeAccent,
                    color: '#FFFFFF',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    fontWeight: 900,
                    fontSize: '14px',
                    textTransform: 'uppercase',
                    letterSpacing: '0.5px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                >
                  <Icon name="alert" size={20} />
                  ACHTUNG: SIE BEFINDEN SICH IM DEMO- / TESTMODUS!
                </div>

                <div style={{ color: theme.textMain, fontSize: '15px', lineHeight: '1.6' }}>
                  Sie sind im Begriff, dieses Schreiben per <strong>{demoKanalLabel}</strong> abzusenden.
                  <br /><br />
                  Beachten Sie, dass im Empfängerfeld aktuell folgende Adresse hinterlegt ist:
                  <div
                    style={{
                      marginTop: '10px',
                      marginBottom: '10px',
                      padding: '12px 14px',
                      background: 'rgba(220, 38, 38, 0.14)',
                      border: '1px solid #DC2626',
                      borderRadius: '8px',
                      color: theme.textMain,
                      fontWeight: 'bold',
                      fontSize: '14px'
                    }}
                  >
                    Empfänger / Behörde: <span style={{ color: '#DC2626' }}>{demoBehoerdenLabel}</span><br />
                    Ziel-Adresse ({pendingDemoKanal === 'email' ? 'E-Mail' : 'Fax'}): <span style={{ color: orangeAccent, fontFamily: 'monospace', fontSize: '15px' }}>{demoTargetLabel}</span>
                  </div>
                  Da Ihr Entwurf im Demo-Modus deutliche <strong>„MUSTER / DEMO-ANSICHT“</strong>-Aufdrucke enthält, sollte dieses Testschreiben <strong>nicht an echte Behörden, Gerichte oder Finanzämter</strong> versendet werden!
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '6px' }}>
                  <button
                    type="button"
                    onClick={handleAbortDemoVersandAndFocusField}
                    style={{
                      background: primaryBlue,
                      color: '#FFFFFF',
                      border: 'none',
                      padding: '16px 20px',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      fontWeight: 900,
                      fontSize: '15px',
                      textAlign: 'center'
                    }}
                  >
                    {testerLoginEmailPreview
                      ? `Abbrechen & meine Login-E-Mail (${testerLoginEmailPreview}) automatisch eintragen`
                      : 'Abbrechen & im Empfängerfeld meine eigene Test-Adresse eintragen (Empfohlen)'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setDemoVersandWarningStep(2)}
                    style={{
                      background: 'transparent',
                      color: theme.textMuted,
                      border: `1px solid ${theme.border}`,
                      padding: '10px 14px',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      fontWeight: 'bold',
                      fontSize: '12px',
                      textAlign: 'center'
                    }}
                  >
                    Nein, die eingetragene Adresse ({demoTargetLabel}) ist meine Test-Adresse – weiter zum Versand
                  </button>
                </div>
              </>
            ) : (
              <>
                <div
                  style={{
                    background: '#DC2626',
                    color: '#ffffff',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    fontWeight: 900,
                    fontSize: '14px',
                    textTransform: 'uppercase',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                >
                  <Icon name="alert" size={20} />
                  LETZTE BESTÄTIGUNG VOR DEM VERSAND
                </div>

                <div style={{ color: theme.textMain, fontSize: '15px', lineHeight: '1.5' }}>
                  Sind Sie sich sicher, dass Sie dieses Test-Musterschreiben jetzt wirklich an <strong>{demoTargetLabel}</strong> senden wollen?
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '4px' }}>
                  <button
                    type="button"
                    onClick={handleAbortDemoVersandAndFocusField}
                    style={{
                      background: primaryBlue,
                      color: '#FFFFFF',
                      border: 'none',
                      padding: '15px 18px',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      fontWeight: 900,
                      fontSize: '15px',
                      textAlign: 'center'
                    }}
                  >
                    Nein, abbrechen & meine Login-E-Mail eintragen
                  </button>

                  <button
                    type="button"
                    onClick={() => executeActualVersand(pendingDemoKanal)}
                    style={{
                      background: 'transparent',
                      color: theme.textMuted,
                      border: `1px solid ${theme.border}`,
                      padding: '9px 14px',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      fontWeight: 'bold',
                      fontSize: '12px',
                      textAlign: 'center'
                    }}
                  >
                    Ja, jetzt an {demoTargetLabel} senden
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <form onSubmit={handleProtectedSubmit} style={panelStyle}>
        {(!Array.isArray(mandanten) || mandanten.length === 0) && (
          <div
            style={{
              background: orangeSoftBg,
              border: `1.5px solid ${orangeAccent}`,
              color: theme.textMain,
              padding: '14px 16px',
              borderRadius: '8px',
              marginBottom: '20px',
              textAlign: 'left',
              fontSize: '13px',
              lineHeight: '1.55'
            }}
          >
            <strong style={{ color: orangeAccent, display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <Icon name="shield" size={16} /> Datenschutz-Schranke aktiv (Erst-Einrichtung): Stammdaten im Reiter „WIR“ erforderlich
            </strong>
            <span>
              Damit das System deine sensiblen Klardaten (Namen, Anschrift, Steuernummer, IBAN, E-Mail) vor jeder KI-Übergabe automatisch schwärzen und danach wieder zurückübersetzen kann, speichere bitte zuerst im Reiter <strong>„WIR“</strong> dein eigenes Unternehmens- bzw. Mandantenprofil. Erst danach sind KI-Scan, War-Room und Direktversand freigeschaltet.
            </span>
          </div>
        )}

        {/* --- STUFE 1.2f: PROAKTIVE 3-WEGE-STREITGEGENSTANDS- & AKTEN-HYGIENE-WEICHE (-U01) --- */}
        {subakteWeichePrompt && (
          <div
            data-help="akten_hygiene_weiche"
            style={{
              background: orangeSoftBg,
              border: `1.5px solid ${orangeAccent}`,
              borderRadius: '10px',
              padding: '16px 18px',
              marginBottom: '22px',
              textAlign: 'left',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '9px', flexWrap: 'wrap' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '28px',
                    height: '28px',
                    borderRadius: '7px',
                    background: orangeAccent,
                    color: '#FFFFFF',
                    flexShrink: 0
                  }}
                >
                  <Icon name="cabinet" size={16} />
                </span>
                <div>
                  <strong style={{ fontSize: '14px', color: orangeAccent, display: 'block' }}>
                    AKTEN-HYGIENE &amp; FRISTENSCHUTZ – DAUER-KONTAKT [{subakteWeichePrompt.targetUnserZeichen || 'Bestand'}] ERKANNT
                  </strong>
                  <span style={{ fontSize: '12.5px', color: theme.textMuted }}>
                    Empfehlung ohne Zwang: Eigene Unterakte verhindert Endlos-Sammelakten und schützt laufende Fristen anderer Sachverhalte.
                  </span>
                </div>
              </div>

              {typeof setSubakteWeichePrompt === 'function' && (
                <button
                  type="button"
                  onClick={() => setSubakteWeichePrompt(null)}
                  style={{
                    background: theme.cardBg,
                    color: theme.textMuted,
                    border: `1px solid ${theme.border}`,
                    borderRadius: '6px',
                    padding: '4px 10px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                  title="Empfehlungs-Hinweis schließen (aktuelle Auswahl bleibt erhalten)"
                >
                  ✕ Hinweis ausblenden
                </button>
              )}
            </div>

            {/* Erkannte Auslöser (Streitgegenstand, Zeitraum, Az., Umfang >= 12, offene Fremdfristen) */}
            {Array.isArray(subakteWeichePrompt.reasons) && subakteWeichePrompt.reasons.length > 0 && (
              <div
                style={{
                  background: theme.cardBg,
                  border: `1px solid ${orangeBorder}`,
                  borderRadius: '8px',
                  padding: '10px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '5px',
                  fontSize: '12.5px',
                  color: theme.textMain
                }}
              >
                {subakteWeichePrompt.reasons.map((r, idx) => (
                  <div key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', lineHeight: 1.45 }}>
                    <span style={{ color: orangeAccent, fontWeight: 900, flexShrink: 0 }}>•</span>
                    <span>{r}</span>
                  </div>
                ))}
              </div>
            )}

            {/* 3-Wege-Auswahl-Buttons */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
                gap: '10px'
              }}
            >
              {/* WEG 1: ALS UNTERAKTE (-U01) ANLEGEN (EMPFOHLEN) */}
              <button
                type="button"
                onClick={() => handleSelectWeicheOption('unterakte')}
                style={{
                  background:
                    subakteWeichePrompt.activeChoice === 'unterakte' ? orangeAccent : primaryBlue,
                  color: '#FFFFFF',
                  border: `1.5px solid ${
                    subakteWeichePrompt.activeChoice === 'unterakte' ? orangeAccent : primaryBlue
                  }`,
                  borderRadius: '8px',
                  padding: '11px 14px',
                  cursor: 'pointer',
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px'
                }}
              >
                <span style={{ fontSize: '13px', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                  <span>+ Als Unterakte anlegen [{subakteWeichePrompt.nextUnterakteZeichen}]</span>
                  {subakteWeichePrompt.activeChoice === 'unterakte' && <span>✓ Aktiv</span>}
                </span>
                <span style={{ fontSize: '11.5px', opacity: 0.92, lineHeight: 1.35 }}>
                  Empfohlen: Eigene Fristen, eigene schlanke KI-Fallakte &amp; eigener Abschluss – bleibt mit [{subakteWeichePrompt.rootUnserZeichen || subakteWeichePrompt.targetUnserZeichen}] verknüpft.
                </span>
              </button>

              {/* WEG 2: ALS NEUE HAUPTAKTE ANLEGEN */}
              <button
                type="button"
                onClick={() => handleSelectWeicheOption('hauptakte')}
                style={{
                  background:
                    subakteWeichePrompt.activeChoice === 'hauptakte' ? softBlueBg : theme.cardBg,
                  color: accentBlue,
                  border:
                    subakteWeichePrompt.activeChoice === 'hauptakte'
                      ? `2px solid ${accentBlue}`
                      : `1px solid ${accentBlue}`,
                  borderRadius: '8px',
                  padding: '11px 14px',
                  cursor: 'pointer',
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px'
                }}
              >
                <span style={{ fontSize: '13px', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                  <span>+ Als neue Hauptakte anlegen</span>
                  {subakteWeichePrompt.activeChoice === 'hauptakte' && <span>✓ Aktiv</span>}
                </span>
                <span style={{ fontSize: '11.5px', color: theme.textMuted, lineHeight: 1.35 }}>
                  Neue fortlaufende Hauptakten-Nummer ohne Unterakten-Verknüpfung zur bisherigen Stammakte.
                </span>
              </button>

              {/* WEG 3: TROTZDEM IN BESTEHENDE AKTE LEGEN */}
              <button
                type="button"
                onClick={() => handleSelectWeicheOption('bestehend')}
                style={{
                  background:
                    subakteWeichePrompt.activeChoice === 'bestehend' ? softBlueBg : theme.cardBg,
                  color: theme.textMain,
                  border:
                    subakteWeichePrompt.activeChoice === 'bestehend'
                      ? `2px solid ${accentBlue}`
                      : `1px solid ${theme.border}`,
                  borderRadius: '8px',
                  padding: '11px 14px',
                  cursor: 'pointer',
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px'
                }}
              >
                <span style={{ fontSize: '13px', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                  <span>-&gt; Trotzdem in [{subakteWeichePrompt.targetUnserZeichen}] legen</span>
                  {subakteWeichePrompt.activeChoice === 'bestehend' && <span>✓ Aktiv</span>}
                </span>
                <span style={{ fontSize: '11.5px', color: theme.textMuted, lineHeight: 1.35 }}>
                  In bestehende Akte anfügen ({subakteWeichePrompt.vorgaengeCount} Vorgänge); offene Fristen bleiben geschützt.
                </span>
              </button>
            </div>
          </div>
        )}

        {/* --- ZWEISTUFIGES GEGNER- & ANSPRECHPARTNER-ASSIGNMENT UI (3-FARBEN-SYSTEM, 0 EMOJIS) --- */}
        {gegnerPrompt && (
          <div style={{ background: primaryBlue, color: '#fff', padding: '18px 20px', borderRadius: '8px', marginBottom: '25px', textAlign: 'left' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <strong style={{ fontSize: '15px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="alert" size={16} />
                Gegner / Kontakt erkannt: "{gegnerPrompt.obj.name}" {gegnerPrompt.obj.ansprechpartner ? `(Sachbearbeiter: ${gegnerPrompt.obj.ansprechpartner})` : ''}
              </strong>

              {/* STUFE 1: BEHÖRDE IM CRM WÄHLEN ODER NEU ANLEGEN */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: '12px', background: 'rgba(0,0,0,0.18)', padding: '12px', borderRadius: '6px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', textTransform: 'uppercase', marginBottom: '4px', color: 'rgba(255,255,255,0.85)' }}>
                    1. Behörde / Gegner im CRM wählen:
                  </label>
                  <select
                    value={promptTargetGegnerId}
                    onChange={(e) => handlePromptGegnerChange(e.target.value)}
                    style={{ width: '100%', padding: '9px', borderRadius: '4px', border: 'none', color: '#000', fontWeight: 'bold', fontSize: '13px' }}
                  >
                    {gegnerPrompt.vorschlaege && gegnerPrompt.vorschlaege.length > 0 && (
                      <optgroup label="Gefundene Vorschläge im CRM">
                        {gegnerPrompt.vorschlaege.map(v => (
                          <option key={v.id} value={String(v.id)}>{v.name} {v.adresse ? `(${v.adresse})` : ''}</option>
                        ))}
                      </optgroup>
                    )}
                    {gegnerListe.length > 0 && (
                      <optgroup label="Alle gespeicherten Behörden im CRM">
                        {gegnerListe
                          .filter(g => !(gegnerPrompt.vorschlaege || []).some(v => String(v.id) === String(g.id)))
                          .map(g => (
                            <option key={g.id} value={String(g.id)}>{g.name}</option>
                          ))}
                      </optgroup>
                    )}
                    <option value="__NEU__">+ Komplett neue Behörde anlegen: "{gegnerPrompt.obj.name}"</option>
                  </select>
                </div>

                {/* STUFE 2: ANSPRECHPARTNER WÄHLEN ODER NEU HINZUFÜGEN */}
                {promptTargetGegnerId !== '__NEU__' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', textTransform: 'uppercase', marginBottom: '4px', color: 'rgba(255,255,255,0.85)' }}>
                      2. Hinterlegte Ansprechpartner / Abteilungen:
                    </label>
                    <select
                      value={promptSelectedApMode}
                      onChange={(e) => setPromptSelectedApMode(e.target.value)}
                      style={{ width: '100%', padding: '9px', borderRadius: '4px', border: 'none', color: '#000', fontWeight: 'bold', fontSize: '13px' }}
                    >
                      <option value="existing_zentrale">[Zentrale] Allgemein ({currentSelectedGegnerObj?.email || currentSelectedGegnerObj?.fax || 'Hauptkontakt'})</option>
                      {currentPromptContacts.map((c, idx) => {
                        const labelAbt = c.abteilung ? `${c.abteilung}: ` : '';
                        const labelName = c.name || 'Ohne Namen';
                        const labelExtra = c.telefon || c.email ? ` (${[c.telefon, c.email].filter(Boolean).join(', ')})` : '';
                        return (
                          <option key={idx} value={`existing_${idx}`}>
                            {labelAbt}{labelName}{labelExtra}
                          </option>
                        );
                      })}
                      <option value="new">
                        + Neuen Ansprechpartner hinzufügen {gegnerPrompt.obj.ansprechpartner ? `("${gegnerPrompt.obj.ansprechpartner}")` : ''}
                      </option>
                    </select>
                  </div>
                )}
              </div>

              {/* EINGABEFELDER FÜR NEUEN ANSPRECHPARTNER (WENN "NEU" GEWÄHLT ODER NEUE BEHÖRDE) */}
              {(promptTargetGegnerId === '__NEU__' || promptSelectedApMode === 'new') && (
                <div style={{ background: 'rgba(0,0,0,0.25)', padding: '12px', borderRadius: '6px', border: '1px dashed rgba(255,255,255,0.4)' }}>
                  <div style={{ fontSize: '12px', fontWeight: 'bold', marginBottom: '8px', color: '#fff' }}>
                    Kontaktdaten des neuen Ansprechpartners (wird dauerhaft bei dieser Behörde im CRM gespeichert):
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: '8px' }}>
                    <div>
                      <label style={{ fontSize: '10px', textTransform: 'uppercase', display: 'block', marginBottom: '2px' }}>Abteilung</label>
                      <input
                        type="text"
                        value={promptNewAbteilung}
                        onChange={(e) => setPromptNewAbteilung(e.target.value)}
                        placeholder="z.B. Gewerbesteuer"
                        style={{ width: '100%', padding: '7px', borderRadius: '4px', border: 'none', color: '#000', fontSize: '13px', boxSizing: 'border-box' }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '10px', textTransform: 'uppercase', display: 'block', marginBottom: '2px' }}>Name Sachbearbeiter</label>
                      <input
                        type="text"
                        value={promptNewName}
                        onChange={(e) => setPromptNewName(e.target.value)}
                        placeholder="z.B. Frau Stellmach"
                        style={{ width: '100%', padding: '7px', borderRadius: '4px', border: 'none', color: '#000', fontSize: '13px', boxSizing: 'border-box' }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '10px', textTransform: 'uppercase', display: 'block', marginBottom: '2px' }}>Durchwahl / Telefon</label>
                      <input
                        type="text"
                        value={promptNewTel}
                        onChange={(e) => setPromptNewTel(e.target.value)}
                        placeholder="z.B. 0351 488..."
                        style={{ width: '100%', padding: '7px', borderRadius: '4px', border: 'none', color: '#000', fontSize: '13px', boxSizing: 'border-box' }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '10px', textTransform: 'uppercase', display: 'block', marginBottom: '2px' }}>E-Mail</label>
                      <input
                        type="text"
                        spellCheck={false}
                        value={promptNewEmail}
                        onChange={(e) => setPromptNewEmail(e.target.value)}
                        placeholder="z.B. steueramt@..."
                        style={{ width: '100%', padding: '7px', borderRadius: '4px', border: 'none', color: '#000', fontSize: '13px', boxSizing: 'border-box' }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* AKTION-BUTTONS */}
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={executeGegnerPromptSubmit}
                  style={{ background: '#fff', color: primaryBlue, border: 'none', padding: '9px 18px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '13px' }}
                >
                  {promptTargetGegnerId === '__NEU__'
                    ? '+ Als neue Behörde im CRM anlegen & übernehmen'
                    : (promptSelectedApMode === 'new' ? '✓ Kontakt zu Behörde hinzufügen & übernehmen' : '✓ Ausgewählten Kontakt übernehmen')}
                </button>
                <button
                  type="button"
                  onClick={() => setGegnerPrompt(null)}
                  style={{ background: 'transparent', border: '1px solid #fff', color: '#fff', padding: '9px 16px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '13px' }}
                >
                  Ignorieren
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- INTELLIGENTES TRESOR-ASSIGNMENT UI --- */}
        {tresorPrompt && (
          <div style={{ background: softBlueBg, border: `1.5px solid ${accentBlue}`, color: theme.textMain, padding: '18px 20px', borderRadius: '8px', marginBottom: '25px', textAlign: 'left' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <strong style={{ fontSize: '15px', color: accentBlue, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="alert" size={16} />
                {tresorPrompt.typ === 'auswahl' ? `Mandant "${tresorPrompt.obj.unsere_firma}" erkannt. Bitte im Tresor zuweisen:` : `Unbekannter Mandant: "${tresorPrompt.obj.unsere_firma}" neu in den Tresor aufnehmen?`}
              </strong>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '5px' }}>
                {tresorPrompt.typ === 'auswahl' ? (
                  <>
                    <select id="tresor-match-select" style={{ ...inputStyle, padding: '8px', flex: '1 1 200px' }} defaultValue={tresorPrompt.vorschlaege[0]?.id}>
                      {tresorPrompt.vorschlaege.map(v => <option key={v.id} value={v.id}>{v.firmenname}</option>)}
                    </select>
                    <button type="button" onClick={() => handleTresorPromptAccept('zuweisen', document.getElementById('tresor-match-select').value)} style={{ background: primaryBlue, color: '#FFFFFF', border: 'none', padding: '8px 16px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}>Zuweisen</button>
                    <button type="button" onClick={() => handleTresorPromptAccept('neu')} style={{ background: theme.cardBg, color: accentBlue, border: `1px solid ${accentBlue}`, padding: '8px 16px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}>+ Neu anlegen</button>
                  </>
                ) : (
                  <button type="button" onClick={() => handleTresorPromptAccept('neu')} style={{ background: primaryBlue, color: '#FFFFFF', border: 'none', padding: '8px 16px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}>Ja, anlegen</button>
                )}
                <button type="button" onClick={() => setTresorPrompt(null)} style={{ background: 'transparent', border: `1px solid ${theme.border}`, color: theme.textMuted, padding: '8px 16px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}>Ignorieren</button>
              </div>
            </div>
          </div>
        )}

        {/* --- MODUS-WAHL: NEUE AKTE VS. ZU BESTEHENDER AKTE HINZUFÜGEN (+ FALLAKTE, + UNTERAKTE -U01 & AUSLAGERUNG) --- */}
        <div
          data-help="akten_modus_wahl"
          style={{ display: 'flex', gap: '20px', marginBottom: '20px', borderBottom: `1px solid ${theme.border}`, paddingBottom: '20px', textAlign: 'left', flexWrap: 'wrap', alignItems: 'center' }}
        >
          <label style={{ fontWeight: 'bold', cursor: 'pointer', color: modus === 'neu' ? theme.accent : theme.textMuted, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <input
              type="radio"
              checked={modus === 'neu'}
              onChange={() => {
                setModus('neu');
              }}
            />
            <Icon name="folder" size={16} />
            <span>{isCreatingSubakte ? 'Neue Unterakte (-Uxx) anlegen' : 'Neue Akte / Hülle anlegen'}</span>
          </label>
          <label style={{ fontWeight: 'bold', cursor: 'pointer', color: modus === 'bestehend' ? theme.accent : theme.textMuted, display: 'flex', alignItems: 'center', gap: '6px' }}>
            <input
              type="radio"
              checked={modus === 'bestehend'}
              onChange={() => {
                if (typeof setParentAkteId === 'function') setParentAkteId(null);
                setModus('bestehend');
              }}
            />
            <Icon name="folder" size={16} /> Zu bestehender Akte hinzufügen
          </label>
          {modus === 'bestehend' && (
            <div style={{ flex: '1 1 min(100%, 260px)', marginLeft: 'auto', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <select value={selectedAkteId || ''} onChange={handleAkteAuswahl} required style={{ ...inputStyle, padding: '8px', fontSize: '13px', flex: '1 1 200px' }}>
                <option value="">-- Ziel-Akte wählen --</option>
                {sortedAktenForDropdown.map(a => <option key={a.id} value={a.id}>{getAkteDropdownText(a)}</option>)}
              </select>
              {selectedAkteId && typeof onOpenFallakte === 'function' && (
                <button
                  type="button"
                  onClick={() => onOpenFallakte(selectedAkteId)}
                  style={{
                    background: theme.accent,
                    color: btnTextColor,
                    border: 'none',
                    borderRadius: '6px',
                    padding: '8px 14px',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    whiteSpace: 'nowrap'
                  }}
                  title="Komplette chronologische Fallakte dieser Akte öffnen"
                >
                  <Icon name="cabinet" size={15} /> Fallakte öffnen ({activeVorgaengeCount})
                </button>
              )}

              {selectedAkteId && activeAkteObj && !activeAkteObj.is_demo_showcase && (
                <button
                  type="button"
                  onClick={handleStartManualSubakteFromActive}
                  style={{
                    background: theme.cardBg,
                    color: accentBlue,
                    border: `1px solid ${accentBlue}`,
                    borderRadius: '6px',
                    padding: '8px 12px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    whiteSpace: 'nowrap'
                  }}
                  title="Neuen Sachverhalt bei demselben Gegner als verknüpfte Unterakte (-U01) mit eigenen Fristen starten"
                >
                  <Icon name="folder" size={14} /> + Unterakte (-Uxx)
                </button>
              )}

              {selectedAkteId &&
                activeAkteObj &&
                !activeAkteObj.is_demo_showcase &&
                !activeAkteObj.is_locked &&
                activeVorgaengeCount >= 2 &&
                typeof splitHistorieIntoUnterakte === 'function' && (
                  <button
                    type="button"
                    onClick={() => setShowSplitPanel((prev) => !prev)}
                    style={{
                      background: showSplitPanel ? orangeAccent : activeVorgaengeCount >= 12 ? orangeSoftBg : theme.cardBg,
                      color: showSplitPanel ? '#FFFFFF' : activeVorgaengeCount >= 12 ? orangeAccent : theme.textMain,
                      border: `1px solid ${showSplitPanel || activeVorgaengeCount >= 12 ? orangeAccent : theme.border}`,
                      borderRadius: '6px',
                      padding: '8px 12px',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      whiteSpace: 'nowrap'
                    }}
                    title="Ausgewählte Vorgänge dieser Akte (z. B. eigenen Streitgegenstand) in eine neue Unterakte (-U01) auslagern"
                  >
                    <Icon name="cabinet" size={14} />
                    <span>{showSplitPanel ? 'Auslagerung schließen' : 'Vorgänge auslagern'}</span>
                  </button>
                )}
            </div>
          )}
        </div>

        {/* --- STUFE 1.2f: STAMMAKTEN-FAMILIEN-HINWEIS BEI GEÖFFNETER UNTERAKTE --- */}
        {modus === 'bestehend' && activeRootParentForExisting && (
          <div
            style={{
              marginBottom: '18px',
              padding: '9px 14px',
              borderRadius: '8px',
              background: softBlueBg,
              border: `1px solid ${softBlueBorder}`,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
              fontSize: '12.5px',
              color: theme.textMain,
              textAlign: 'left'
            }}
          >
            <span>
              <strong>Unterakte</strong> zu Stammakte{' '}
              <strong>[{activeRootParentForExisting.unser_zeichen || 'Stammakte'}]</strong> ({activeRootParentForExisting.thema || 'Hauptvorgang'}) – Fristen &amp; Abschluss sind eigenständig isoliert; im War-Room bleibt der Querschnitt sichtbar.
            </span>
            {typeof handleAkteAuswahl === 'function' && (
              <button
                type="button"
                onClick={() => handleAkteAuswahl({ target: { value: String(activeRootParentForExisting.id) } })}
                style={{
                  background: theme.cardBg,
                  color: accentBlue,
                  border: `1px solid ${accentBlue}`,
                  borderRadius: '6px',
                  padding: '4px 10px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                Zur Stammakte wechseln
              </button>
            )}
          </div>
        )}

        {/* --- STUFE 1.2f: INLINE-PANEL "VORGÄNGE IN UNTERAKTE AUSLAGERN" FÜR GEWACHSENE SAMMELAKTEN --- */}
        {modus === 'bestehend' && showSplitPanel && activeAkteObj && (
          <div
            style={{
              marginBottom: '22px',
              padding: '16px 18px',
              borderRadius: '10px',
              background: softBlueBg,
              border: `1.5px solid ${accentBlue}`,
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
              textAlign: 'left'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <strong style={{ fontSize: '14px', color: accentBlue, display: 'block' }}>
                  Vorgänge aus [{activeAkteObj.unser_zeichen || 'Akte'}] in neue Unterakte [{splitNextZeichenPreview}] auslagern
                </strong>
                <span style={{ fontSize: '12px', color: theme.textMuted }}>
                  Ausgewählte Historien-Schritte, deren exklusive Akten-Radar-Chunks und geplante Ausgänge ziehen verlustfrei in die neue Unterakte um.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowSplitPanel(false);
                  setSelectedSplitHistIds([]);
                }}
                style={{
                  background: theme.cardBg,
                  color: theme.textMuted,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                ✕ Schließen
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '12px' }}>
              <div>
                <label style={labelStyle}>Neues Unterakten-Zeichen (automatisch)</label>
                <input
                  type="text"
                  value={splitNextZeichenPreview}
                  readOnly
                  style={{ ...inputStyle, padding: '9px 11px', opacity: 0.85, fontWeight: 700 }}
                />
              </div>
              <div>
                <label style={labelStyle}>Gegenstand (Thema) der neuen Unterakte*</label>
                <input
                  type="text"
                  value={splitThema}
                  onChange={(e) => setSplitThema(e.target.value)}
                  placeholder="z.B. Gewerbesteuer-Verspätungszuschlag 2024"
                  style={{ ...inputStyle, padding: '9px 11px' }}
                />
              </div>
              <div>
                <label style={labelStyle}>Aktenzeichen / Geschäftszeichen (optional angepasst)</label>
                <input
                  type="text"
                  value={splitAktenzeichen}
                  onChange={(e) => setSplitAktenzeichen(e.target.value)}
                  placeholder={activeAkteObj.aktenzeichen || 'Aktenzeichen Gegenseite'}
                  style={{ ...inputStyle, padding: '9px 11px' }}
                />
              </div>
            </div>

            <div
              style={{
                maxHeight: '240px',
                overflowY: 'auto',
                background: theme.cardBg,
                border: `1px solid ${theme.border}`,
                borderRadius: '8px',
                padding: '8px 10px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px'
              }}
            >
              {sortedActiveHistForSplit.map((h) => {
                const checked = selectedSplitHistIds.includes(String(h.id));
                return (
                  <label
                    key={h.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      padding: '7px 10px',
                      borderRadius: '6px',
                      background: checked ? softBlueBg : 'transparent',
                      border: checked ? `1px solid ${accentBlue}` : `1px solid ${theme.border}`,
                      cursor: 'pointer',
                      fontSize: '12.5px',
                      color: theme.textMain,
                      flexWrap: 'wrap'
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: '9px', flex: '1 1 280px' }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSplitHistSelection(h.id)}
                        style={{ accentColor: primaryBlue, width: '15px', height: '15px', flexShrink: 0 }}
                      />
                      <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{formatDatum(h.datum)}</span>
                      <span
                        style={{
                          padding: '1px 7px',
                          borderRadius: '4px',
                          background: theme.inputBg,
                          border: `1px solid ${theme.border}`,
                          fontSize: '11px',
                          fontWeight: 700
                        }}
                      >
                        {h.typ || 'Vorgang'}
                      </span>
                      <span style={{ wordBreak: 'break-word' }}>
                        {h.aktion || (h.brief_entwurf ? h.brief_entwurf.slice(0, 70) + '...' : 'Ohne Betreff')}
                      </span>
                    </span>

                    {h.frist_extern && (
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: '999px',
                          background: orangeSoftBg,
                          border: `1px solid ${orangeAccent}`,
                          color: orangeAccent,
                          fontSize: '11px',
                          fontWeight: 800,
                          whiteSpace: 'nowrap'
                        }}
                      >
                        Frist: {formatDatum(h.frist_extern)}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <span style={{ fontSize: '12px', color: theme.textMuted, fontWeight: 600 }}>
                {selectedSplitHistIds.length} von {sortedActiveHistForSplit.length} Vorgängen ausgewählt (Nachweis-Vermerk wird in [{activeAkteObj.unser_zeichen}] protokolliert)
              </span>
              <button
                type="button"
                disabled={splitBusy || selectedSplitHistIds.length === 0}
                onClick={handleExecuteSplitIntoUnterakte}
                style={{
                  background: primaryBlue,
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '7px',
                  padding: '9px 16px',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: splitBusy || selectedSplitHistIds.length === 0 ? 'not-allowed' : 'pointer',
                  opacity: splitBusy || selectedSplitHistIds.length === 0 ? 0.6 : 1
                }}
              >
                {splitBusy
                  ? 'Lagere in Unterakte aus...'
                  : `Ausgewählte Vorgänge (${selectedSplitHistIds.length}) in [${splitNextZeichenPreview}] auslagern`}
              </button>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {modus === 'neu' && (
            <>
              {/* --- STUFE 1.2f: KLARE KENNZEICHNUNG BEI NEUANLAGE EINER VERKNÜPFTEN UNTERAKTE (-U01) --- */}
              {isCreatingSubakte && (
                <div
                  style={{
                    padding: '10px 14px',
                    borderRadius: '8px',
                    background: softBlueBg,
                    border: `1px solid ${accentBlue}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                    textAlign: 'left',
                    fontSize: '12.5px',
                    color: theme.textMain
                  }}
                >
                  <span>
                    <strong>Verknüpfte Unterakte [{unserZeichen || '-U01'}]</strong>
                    {linkedParentAkteObj
                      ? ` zur Stammakte [${linkedParentAkteObj.unser_zeichen}] (${linkedParentAkteObj.thema || 'Hauptakte'})`
                      : ''}{' '}
                    — erhält eigene Fristen, eigene Fallakte &amp; eigenen Erledigt-Status (verbraucht keinen zusätzlichen Demo-Hauptakten-Slot).
                  </span>
                  {typeof setParentAkteId === 'function' && (
                    <button
                      type="button"
                      onClick={() => {
                        setParentAkteId(null);
                        setUnserZeichen('');
                        if (typeof setSubakteWeichePrompt === 'function') {
                          setSubakteWeichePrompt((prev) =>
                            prev ? { ...prev, activeChoice: 'hauptakte' } : null
                          );
                        }
                      }}
                      style={{
                        background: theme.cardBg,
                        color: theme.textMain,
                        border: `1px solid ${theme.border}`,
                        borderRadius: '6px',
                        padding: '4px 10px',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      Stammakten-Verknüpfung lösen (freie Hauptakte)
                    </button>
                  )}
                </div>
              )}

              {/* --- 1. AKTEN-STAMMDATEN --- */}
              <div
                data-help="akten_stammdaten_1"
                style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '20px' }}
              >
                <div style={{ gridColumn: '1 / -1', textAlign: 'left', marginTop: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', borderBottom: `1px solid ${theme.border}`, paddingBottom: '8px', flexWrap: 'wrap', gap: '10px' }}>
                    <h4 style={{ margin: 0, color: theme.textMain }}>
                      {isCreatingSubakte ? '1. Unterakten-Stammdaten (-Uxx)' : '1. Akten-Stammdaten'}
                    </h4>
                  </div>
                </div>
                <div><label style={labelStyle}>Unser Zeichen</label><input type="text" value={unserZeichen} onChange={(e) => setUnserZeichen(e.target.value)} placeholder="z.B. 0001-UBN-Finanzamt" style={inputStyle} /></div>
                <div><label style={labelStyle}>Gegenstand (Thema)*</label><input type="text" value={thema} onChange={(e) => setThema(e.target.value)} required style={inputStyle} /></div>
                <div><label style={labelStyle}>Aktenzeichen (Behörde)</label><input type="text" value={aktenzeichen} onChange={(e) => setAktenzeichen(e.target.value)} style={inputStyle} /></div>
              </div>

              {/* --- 2. GEGENPARTEI / BEHÖRDE --- */}
              <div
                data-help="akten_gegner_2"
                style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '20px' }}
              >
                <div style={{ gridColumn: '1 / -1', textAlign: 'left', marginTop: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: `1px solid ${theme.border}`, paddingBottom: '8px', flexWrap: 'wrap', gap: '10px' }}>
                    <h4 style={{ margin: 0, color: theme.textMain }}>2. Gegenpartei / Behörde</h4>
                    {gegnerListe.length > 0 && (
                      <select onChange={handleGegnerAuswahl} style={{ padding: '6px 10px', borderRadius: '4px', border: `1px solid ${theme.border}`, fontSize: '13px', background: theme.inputBg, color: theme.textMain, flex: '1 1 250px', maxWidth: '350px' }}>
                        <option value="">+ Aus Gegner-CRM laden...</option>
                        {gegnerListe.map(g => {
                          let ansList = [];
                          try { const parsed = typeof g.notizen === 'string' ? JSON.parse(g.notizen) : g.notizen; if (Array.isArray(parsed)) ansList = parsed; } catch (e) {}
                          if (ansList.length > 0) { return ansList.map((ans, idx) => (<option key={`${g.id}-${idx}`} value={`${g.id}|${idx}`}>{g.name} — {ans.abteilung ? `${ans.abteilung}: ` : ''}{ans.name || 'Zentrale'}</option>)); }
                          return <option key={g.id} value={`${g.id}|0`}>{g.name}</option>;
                        })}
                      </select>
                    )}
                  </div>
                </div>
                <div><label style={labelStyle}>Behörde / Gegner*</label><input type="text" value={gegnerName} onChange={(e) => setGegnerName(e.target.value)} required style={inputStyle} /></div>
                <div><label style={labelStyle}>Ansprechpartner</label><input type="text" value={gegnerAnsprechpartner} onChange={(e) => setGegnerAnsprechpartner(e.target.value)} style={inputStyle} /></div>
                <div><label style={labelStyle}>Telefon</label><input type="text" value={gegnerTelefon} onChange={(e) => setGegnerTelefon(e.target.value)} onBlur={(e) => setGegnerTelefon(formatRufnummer(e.target.value))} style={inputStyle} /></div>
                <div><label style={labelStyle}>Faxnummer</label><input type="text" value={gegnerFax} onChange={(e) => setGegnerFax(e.target.value)} onBlur={(e) => setGegnerFax(formatRufnummer(e.target.value))} style={inputStyle} /></div>
                <div style={{ gridColumn: '1 / -1' }}><label style={labelStyle}>E-Mail (mehrere Empfänger mit , oder ; trennbar)</label><input type="text" spellCheck={false} value={gegnerEmail} onChange={(e) => setGegnerEmail(e.target.value)} placeholder="z.B. poststelle@amt.de, sachbearbeiter@amt.de" style={inputStyle} /></div>
              </div>

              {/* --- 3. WIR (MANDANT) --- */}
              <div
                data-help="akten_mandant_3"
                style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '20px' }}
              >
                <div style={{ gridColumn: '1 / -1', textAlign: 'left', marginTop: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: `1px solid ${theme.border}`, paddingBottom: '8px', flexWrap: 'wrap', gap: '10px' }}>
                    <h4 style={{ margin: 0, color: theme.textMain }}>3. Wir (Mandant)</h4>
                    {mandanten.length > 0 && (
                      <select onChange={handleTresorAuswahl} style={{ padding: '6px 10px', borderRadius: '4px', border: `1px solid ${theme.border}`, fontSize: '13px', background: theme.inputBg, color: theme.textMain, flex: '1 1 250px', maxWidth: '350px' }}>
                        <option value="">+ Aus Firmen-Tresor laden...</option>
                        {mandanten.map(m => <option key={m.id} value={m.id}>{m.firmenname}</option>)}
                      </select>
                    )}
                  </div>
                </div>
                <div><label style={labelStyle}>Firma / Person*</label><input type="text" value={unsereFirma} onChange={(e) => setUnsereFirma(e.target.value)} required style={inputStyle} /></div>
                <div><label style={labelStyle}>Ansprechpartner</label><input type="text" value={unserAnsprechpartner} onChange={(e) => setUnserAnsprechpartner(e.target.value)} style={inputStyle} /></div>
                <div><label style={labelStyle}>E-Mail (Mandant)</label><input type="text" spellCheck={false} value={unserEmail} onChange={(e) => setUnserEmail(e.target.value)} style={inputStyle} /></div>
                <div><label style={labelStyle}>Telefon (Mandant)</label><input type="text" value={unserTelefon} onChange={(e) => setUnserTelefon(e.target.value)} onBlur={(e) => setUnserTelefon(formatRufnummer(e.target.value))} style={inputStyle} /></div>
              </div>
            </>
          )}

          {/* --- DOKUMENT-EINTRAG, AKTION & BEZUG --- */}
          <div
            data-help="akten_vorgang_bezug"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '20px' }}
          >
            <div style={{ gridColumn: '1 / -1', textAlign: 'left', marginTop: '6px' }}><h4 style={h4StyleAkten}>Dokument-Eintrag / Arbeitsanweisung</h4></div>
            <div><label style={labelStyle}>Typ*</label><select value={typ} onChange={(e) => setTyp(e.target.value)} style={inputStyle}><option value="Eingang">Eingang</option><option value="Ausgang">Ausgang</option><option value="Intern">Intern</option></select></div>
            <div><label style={labelStyle}>Datum</label><input type="date" value={datum} onChange={(e) => setDatum(e.target.value)} style={inputStyle} /></div>

            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Vorgang / Betreff / Aktion</label>
              <input type="text" value={aktion} onChange={(e) => setAktion(e.target.value)} placeholder="z.B. Rechnung Landesjustizkasse / Überweisung fällig" style={inputStyle} />
            </div>

            {modus === 'bestehend' && activeAkteObj && activeAkteObj.akten_historie && activeAkteObj.akten_historie.length > 0 && (
              <div style={{ gridColumn: '1 / -1', padding: '12px', background: softBlueBg, border: `1px dashed ${accentBlue}`, borderRadius: '8px', textAlign: 'left' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', flexWrap: 'wrap', gap: '6px' }}>
                  <label style={{ ...labelStyle, color: theme.textMain, margin: 0 }}>Ist eine Antwort auf / Geladener Akten-Schritt (Bezug &amp; gezielte Frist-Erledigung):</label>
                  {bezugId && (
                    <span style={{ fontSize: '11px', background: primaryBlue, color: '#ffffff', padding: '2px 8px', borderRadius: '4px', fontWeight: 'bold' }}>
                      ★ Schritt geladen &amp; verknüpft
                    </span>
                  )}
                </div>
                <select value={bezugId} onChange={(e) => setBezugId(e.target.value)} style={{ ...inputStyle, borderColor: accentBlue }}>
                  <option value="">-- Kein direkter Bezug --</option>
                  {activeAkteObj.akten_historie.map(h => {
                    const briefSnippet = h.brief_entwurf ? ` | "${h.brief_entwurf.substring(0, 40).replace(/\n/g, ' ')}..."` : '';
                    const aktionSnippet = h.aktion ? ` | ${h.aktion}` : '';
                    const isSuggested = (String(h.id) === String(bezugId));
                    return (
                      <option key={h.id} value={h.id}>
                        {isSuggested ? '★ ' : ''}{formatDatum(h.datum)} | {h.typ}{briefSnippet}{aktionSnippet}
                      </option>
                    );
                  })}
                </select>

                {/* Direkt-Anzeige der Dokumente des geladenen Schritts */}
                {loadedBezugHistObj && loadedBezugDocUrls.length > 0 && (
                  <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '12px', fontWeight: 'bold', color: theme.textMuted }}>
                      Dokumente dieses Schritts:
                    </span>
                    {loadedBezugDocUrls.map((url, idx) => {
                      const fName = extractFilename(url);
                      return (
                        <a
                          key={idx}
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            background: theme.cardBg,
                            color: theme.accent,
                            border: `1px solid ${theme.accent}`,
                            borderRadius: '6px',
                            padding: '4px 10px',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            textDecoration: 'none'
                          }}
                          title="Originaldokument des geladenen Schritts im neuen Tab öffnen"
                        >
                          <Icon name="file" size={13} />
                          <span>{fName}</span>
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* --- FRIST (BEHÖRDE) VS. WIEDERVORLAGE (INTERN) --- */}
          <div
            data-help="akten_fristen_wv"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '20px' }}
          >
            <div>
              <label style={labelStyle}>Frist (Behörde)</label>
              <input type="date" value={fristExtern} onChange={(e) => handleFristChange(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>WV (Intern)</label>
              <input type="date" value={wiedervorlage} onChange={(e) => handleWVChange(e.target.value)} style={inputStyle} />
              <div style={{ display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                <button type="button" onClick={() => setzeWV(3)} style={quickBtnStyle}>+3T</button>
                <button type="button" onClick={() => setzeWV(7)} style={quickBtnStyle}>+1W</button>
                <button type="button" onClick={() => setzeWV(14)} style={quickBtnStyle}>+2W</button>
                <button type="button" onClick={() => setzeWV(0, 1)} style={quickBtnStyle}>+1M</button>
              </div>
            </div>

            {modus === 'bestehend' && (
              <div
                style={{
                  gridColumn: '1 / -1',
                  marginTop: '2px',
                  padding: '10px 12px',
                  background:
                    activeOpenFristenList.length > 0 && clearOldFristen
                      ? orangeSoftBg
                      : softBlueBg,
                  border: `1px dashed ${
                    activeOpenFristenList.length > 0 && clearOldFristen
                      ? orangeAccent
                      : accentBlue
                  }`,
                  borderRadius: '6px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  textAlign: 'left'
                }}
              >
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px', color: theme.textMain, fontWeight: 'bold' }}>
                  <input
                    type="checkbox"
                    checked={clearOldFristen}
                    onChange={(e) => setClearOldFristen(e.target.checked)}
                    style={{ accentColor: primaryBlue, width: '16px', height: '16px', flexShrink: 0 }}
                  />
                  <span>Alle bisherigen Fristen &amp; Wiedervorlagen dieser Akte pauschal als erledigt markieren</span>
                </label>

                {activeOpenFristenList.length > 0 && !clearOldFristen && (
                  <span style={{ fontSize: '12px', color: accentBlue, paddingLeft: '24px' }}>
                    Fristenschutz aktiv: {activeOpenFristenList.length === 1 ? '1 offene Frist' : `${activeOpenFristenList.length} offene Fristen`} in dieser Akte {bezugId ? '(nur die direkt verknüpfte Bezugs-Frist wird erledigt)' : 'bleiben unberührt erhalten'}.
                  </span>
                )}

                {activeOpenFristenList.length > 0 && clearOldFristen && (
                  <span style={{ fontSize: '12px', color: orangeAccent, fontWeight: 700, paddingLeft: '24px' }}>
                    Hinweis: Beim Speichern {activeOpenFristenList.length === 1 ? `wird die laufende Frist (${formatDatum(activeOpenFristenList[0].frist_extern)})` : `werden alle ${activeOpenFristenList.length} laufenden Fristen dieser Akte`} gelöscht. Bei abweichendem Sachverhalt Haken entfernen oder als Unterakte (-U01) ablegen.
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* --- VERSAND-COCKPIT & SCHREIBFENSTER --- */}
        <div style={{ background: theme.inputBg, padding: '20px', border: `1px solid ${theme.border}`, borderRadius: '8px', marginTop: '25px', textAlign: 'left' }}>

          {/* --- EMPFÄNGER-ROUTING (GEGNER VS. DRITTE STUFE 6.5b + E-MAIL, FAX & Z. HD. INKL. CRM-AUTOFILL) --- */}
          <div
            data-help="akten_versand_adressen"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '15px', marginBottom: '20px', padding: '15px', background: theme.cardBg, borderRadius: '8px', border: `1px dashed ${theme.border}` }}
          >
            {/* STUFE 6.5b: UMSCHALTER GEGNER VS. DRITTE / BETEILIGTE */}
            <RecipientSwitcherPanel
              theme={theme}
              btnTextColor={btnTextColor}
              inputStyle={inputStyle}
              labelStyle={labelStyle}
              modus={modus}
              selectedAkteId={selectedAkteId}
              activeAkteObj={activeAkteObj}
              gegnerName={gegnerName}
              formatRufnummer={formatRufnummer}
              isDemoMode={isDemoMode}
              thirdPartyRecipient={thirdPartyRecipient}
              setThirdPartyRecipient={setThirdPartyRecipient}
              ladeDaten={ladeDaten}
              showToast={showToast}
              emailInputRef={thirdPartyEmailInputRef}
              faxInputRef={thirdPartyFaxInputRef}
            />

            {!isThirdPartyActive && (
              <>
                {(() => {
                  const hasEmail = Boolean((gegnerEmail || '').trim());
                  const hasFax = Boolean((gegnerFax || '').trim());
                  // Warnung nur anzeigen, wenn wirklich ein aktiver Textentwurf vorliegt (nicht nach geleertem Formular nach erfolgreichem Versand)
                  const alreadySent = Boolean(versandAbgeschlossen || (isConfirmedVersandPdf && typ === 'Ausgang'));
                  const hasActiveDraft =
                    !alreadySent && ((briefEntwurf || '').trim().length >= 15 || isLegalConfirmed);
                  const canFillEmailFromCrm = !hasEmail && Boolean(crmChannelMatch.suggestedEmail);
                  const canFillFaxFromCrm = !hasFax && Boolean(crmChannelMatch.suggestedFax);

                  if (!hasEmail && !hasFax && hasActiveDraft) {
                    return (
                      <div
                        style={{
                          gridColumn: '1 / -1',
                          padding: '10px 12px',
                          borderRadius: '6px',
                          background: orangeSoftBg,
                          border: `1px solid ${orangeAccent}`,
                          color: theme.textMain,
                          fontSize: '12.5px',
                          lineHeight: '1.5',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: '10px'
                        }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                          <Icon name="alert" size={15} style={{ color: orangeAccent, flexShrink: 0 }} />
                          <span>
                            <strong>Kein digitaler Empfängerkanal eingetragen:</strong> Für Direktversand per E-Mail oder Cloud-Fax bitte unten E-Mail oder Faxnummer der Gegenseite ergänzen <em>(für Post-/Portalversand genügt unten „+ In Akte abheften“)</em>.
                          </span>
                        </span>

                        {(canFillEmailFromCrm || canFillFaxFromCrm) && (
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            {canFillEmailFromCrm && (
                              <button
                                type="button"
                                onClick={() => {
                                  setGegnerEmail(crmChannelMatch.suggestedEmail);
                                  if (typeof showToast === 'function') {
                                    showToast(`CRM-E-Mail übernommen: ${crmChannelMatch.suggestedEmail}`, 'success');
                                  }
                                }}
                                style={{
                                  background: orangeAccent,
                                  color: '#FFFFFF',
                                  border: 'none',
                                  borderRadius: '999px',
                                  padding: '4px 11px',
                                  fontSize: '11.5px',
                                  fontWeight: 800,
                                  cursor: 'pointer'
                                }}
                              >
                                + E-Mail aus CRM übernehmen ({crmChannelMatch.suggestedEmail})
                              </button>
                            )}
                            {canFillFaxFromCrm && (
                              <button
                                type="button"
                                onClick={() => {
                                  setGegnerFax(crmChannelMatch.suggestedFax);
                                  if (!faxZhd && crmChannelMatch.suggestedZhd) {
                                    setFaxZhd(crmChannelMatch.suggestedZhd);
                                  }
                                  if (typeof showToast === 'function') {
                                    showToast(`CRM-Faxnummer übernommen: ${crmChannelMatch.suggestedFax}`, 'success');
                                  }
                                }}
                                style={{
                                  background: theme.accent,
                                  color: btnTextColor,
                                  border: 'none',
                                  borderRadius: '999px',
                                  padding: '4px 11px',
                                  fontSize: '11.5px',
                                  fontWeight: 800,
                                  cursor: 'pointer'
                                }}
                              >
                                + Fax aus CRM übernehmen ({crmChannelMatch.suggestedFax})
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  }

                  if (!alreadySent && (hasEmail || hasFax) && (canFillEmailFromCrm || canFillFaxFromCrm)) {
                    return (
                      <div
                        style={{
                          gridColumn: '1 / -1',
                          padding: '8px 12px',
                          borderRadius: '6px',
                          background: softBlueBg,
                          border: `1px dashed ${theme.accent}`,
                          color: theme.textMain,
                          fontSize: '12px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: '8px'
                        }}
                      >
                        <span>
                          <strong>CRM-Ergänzung verfügbar</strong> für „{crmChannelMatch.matchedGegner?.name || gegnerName}“:
                        </span>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {canFillEmailFromCrm && (
                            <button
                              type="button"
                              onClick={() => {
                                setGegnerEmail(crmChannelMatch.suggestedEmail);
                                if (typeof showToast === 'function') {
                                  showToast(`CRM-E-Mail ergänzt: ${crmChannelMatch.suggestedEmail}`, 'success');
                                }
                              }}
                              style={quickBtnStyle}
                            >
                              + E-Mail ergänzen ({crmChannelMatch.suggestedEmail})
                            </button>
                          )}
                          {canFillFaxFromCrm && (
                            <button
                              type="button"
                              onClick={() => {
                                setGegnerFax(crmChannelMatch.suggestedFax);
                                if (!faxZhd && crmChannelMatch.suggestedZhd) {
                                  setFaxZhd(crmChannelMatch.suggestedZhd);
                                }
                                if (typeof showToast === 'function') {
                                  showToast(`CRM-Faxnummer ergänzt: ${crmChannelMatch.suggestedFax}`, 'success');
                                }
                              }}
                              style={quickBtnStyle}
                            >
                              + Faxnummer ergänzen ({crmChannelMatch.suggestedFax})
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  }

                  return null;
                })()}

                <div>
                  <label style={{ ...labelStyle, color: theme.textMain }}>Versand-E-Mail (Gegner – mehrere mit , oder ; trennen)</label>
                  <input
                    ref={versandEmailInputRef}
                    type="text"
                    spellCheck={false}
                    value={gegnerEmail}
                    onChange={(e) => setGegnerEmail(e.target.value)}
                    placeholder="z.B. poststelle@..., sb@... (Komma oder Semikolon)"
                    style={{ ...inputStyle, padding: '8px' }}
                  />
                </div>
                <div>
                  <label style={{ ...labelStyle, color: theme.textMain }}>Versand-Faxnummer (Gegner)</label>
                  <input
                    ref={versandFaxInputRef}
                    type="text"
                    value={gegnerFax}
                    onChange={(e) => setGegnerFax(e.target.value)}
                    onBlur={(e) => setGegnerFax(formatRufnummer(e.target.value))}
                    placeholder="z.B. 0351 123456"
                    style={{ ...inputStyle, padding: '8px' }}
                  />
                </div>
                <div>
                  <label style={{ ...labelStyle, color: theme.textMain }}>z. Hd. (Fax-Deckblatt)</label>
                  <input type="text" value={faxZhd} onChange={(e) => setFaxZhd(e.target.value)} placeholder="z.B. Frau Klemmer" style={{ ...inputStyle, padding: '8px' }} title="Dieser Name wird exklusiv für den Fax-Versand genutzt und überschreibt nicht das CRM." />
                </div>
              </>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', flexWrap: 'wrap', gap: '10px' }}>
            <label style={{ ...labelStyle, color: theme.accent, margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}><Icon name="file" size={16} /> Textentwurf / Schreiben verfassen / Arbeitsanweisung &amp; Notizen</label>

            {/* --- STUFE 5.3: VERSANDZEIT-STEUERUNG, FRIST-KOLLISIONSSCHUTZ & LIVE-WARTESCHLANGE --- */}
            <OutboundSchedulePanel
              session={session}
              theme={theme}
              btnTextColor={btnTextColor}
              inputStyle={inputStyle}
              isDemoMode={isDemoMode}
              unsereFirma={unsereFirma || activeAkteObj?.unsere_firma || ''}
              selectedAkteId={modus === 'bestehend' ? selectedAkteId : null}
              fristExtern={fristExtern}
              showToast={showToast}
              ladeDaten={ladeDaten}
              editingQueueJob={editingQueueJob}
              onClearEditingQueueJob={() => setEditingQueueJob(null)}
              onLoadJobIntoForm={handleLoadQueueJobIntoForm}
              onScheduleConfigChange={handleScheduleConfigChange}
            />

            {/* --- VERPFLICHTENDE CLICK-WRAP-CHECKBOX UNMITTELBAR VOR DEN VERSAND-BUTTONS --- */}
            <div
              data-help="akten_clickwrap_confirm"
              style={{
                width: '100%',
                padding: '12px 14px',
                borderRadius: '8px',
                background: isLegalConfirmed ? softBlueBg : orangeSoftBg,
                border: `1px solid ${isLegalConfirmed ? accentBlue : orangeAccent}`,
                marginBottom: '6px',
                transition: 'all 0.2s ease'
              }}
            >
              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  cursor: 'pointer',
                  fontSize: '12.5px',
                  lineHeight: '1.5',
                  color: theme.textMain,
                  fontWeight: 'bold'
                }}
              >
                <input
                  type="checkbox"
                  checked={isLegalConfirmed}
                  onChange={(e) => setIsLegalConfirmed(e.target.checked)}
                  style={{
                    marginTop: '3px',
                    width: '18px',
                    height: '18px',
                    accentColor: primaryBlue,
                    cursor: 'pointer',
                    flexShrink: 0
                  }}
                />
                <span>
                  Pflicht-Bestätigung vor Versand (Human-in-the-Loop): Ich bestätige als vertretungsberechtigter Erklärender, dass ich den durch das KI-System unverbindlich vorbereiteten Schriftsatzentwurf, sämtliche darin genannten Fakten, Anträge und Fristen sowie die Empfängeradresse eigenverantwortlich geprüft habe und dieses Schreiben hiermit als meine eigene rechtsverbindliche Erklärung absende (§ 2 Lizenz- &amp; Haftungsbedingungen).
                </span>
              </label>
            </div>

            {/* --- DIE 5 AKTIONS- & VERSAND-BUTTONS (JEDER MIT EIGENEM LIVE-HILFE-ANKER) --- */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: '12px', width: '100%' }}>
              <div data-help="akten_btn_versandhistorie" style={{ width: '100%' }}>
                <button type="button" onClick={() => setShowVersandHistorie(true)} style={{ width: '100%', background: theme.accent, color: btnTextColor, border: 'none', borderRadius: '6px', padding: '12px 14px', minHeight: '44px', fontSize: '13px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }} title="Sendeliste und Nachweise einsehen"><Icon name="folder" size={16} /> Versandhistorie</button>
              </div>

              <div data-help="akten_btn_email_send" style={{ width: '100%' }}>
                <button
                  type="button"
                  disabled={!isLegalConfirmed}
                  onClick={() => handleProtectedVersand('email')}
                  className={!isLegalConfirmed ? 'opacity-50 cursor-not-allowed' : ''}
                  style={{
                    width: '100%',
                    background: isThirdPartyActive ? primaryBlue : theme.accent,
                    color: isThirdPartyActive ? '#ffffff' : btnTextColor,
                    border: 'none',
                    borderRadius: '6px',
                    padding: '12px 14px',
                    minHeight: '44px',
                    fontSize: '13px',
                    cursor: isLegalConfirmed ? 'pointer' : 'not-allowed',
                    opacity: isLegalConfirmed ? 1 : 0.5,
                    fontWeight: 'bold',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px'
                  }}
                  title={
                    !isLegalConfirmed
                      ? 'Bitte bestätigen Sie zuerst die eigenverantwortliche Prüfung des Entwurfs.'
                      : isScheduledModeActive && scheduleConfig.scheduleLabel
                        ? `E-Mail zeitgesteuert einplanen für ${scheduleConfig.scheduleLabel}`
                        : isThirdPartyActive
                          ? `Schreiben per E-Mail an Dritten (${thirdPartyRecipient?.name || 'Beteiligter'}) versenden`
                          : 'Schreiben per E-Mail versenden'
                  }
                >
                  <Icon name="send" size={16} />
                  <span>
                    {isScheduledModeActive
                      ? isThirdPartyActive
                        ? 'E-Mail (Dritte) einplanen'
                        : 'E-Mail einplanen'
                      : isThirdPartyActive
                        ? 'E-Mail an Dritte senden'
                        : 'E-Mail senden'}
                  </span>
                </button>
              </div>

              <div data-help="akten_btn_fax_send" style={{ width: '100%' }}>
                <button
                  type="button"
                  disabled={!isLegalConfirmed}
                  onClick={() => handleProtectedVersand('fax')}
                  className={!isLegalConfirmed ? 'opacity-50 cursor-not-allowed' : ''}
                  style={{
                    width: '100%',
                    background: isThirdPartyActive ? primaryBlue : theme.accent,
                    color: isThirdPartyActive ? '#ffffff' : btnTextColor,
                    border: 'none',
                    borderRadius: '6px',
                    padding: '12px 14px',
                    minHeight: '44px',
                    fontSize: '13px',
                    cursor: isLegalConfirmed ? 'pointer' : 'not-allowed',
                    opacity: isLegalConfirmed ? 1 : 0.5,
                    fontWeight: 'bold',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px'
                  }}
                  title={
                    !isLegalConfirmed
                      ? 'Bitte bestätigen Sie zuerst die eigenverantwortliche Prüfung des Entwurfs.'
                      : isScheduledModeActive && scheduleConfig.scheduleLabel
                        ? `Cloud-Fax zeitgesteuert einplanen für ${scheduleConfig.scheduleLabel}`
                        : isThirdPartyActive
                          ? `Schreiben per E-Fax an Dritten (${thirdPartyRecipient?.name || 'Beteiligter'}) versenden`
                          : 'Schreiben per E-Fax versenden'
                  }
                >
                  <Icon name="phone" size={16} />
                  <span>
                    {isScheduledModeActive
                      ? isThirdPartyActive
                        ? 'E-Fax (Dritte) einplanen'
                        : 'E-Fax einplanen'
                      : isThirdPartyActive
                        ? 'E-Fax an Dritte'
                        : 'E-Fax'}
                  </span>
                </button>
              </div>

              <div data-help="akten_btn_termin_zahlung" style={{ width: '100%' }}>
                <button
                  type="button"
                  onClick={() => setShowTaskPanel(!showTaskPanel)}
                  style={{ width: '100%', background: theme.accent, color: btnTextColor, border: 'none', borderRadius: '6px', padding: '12px 14px', minHeight: '44px', fontSize: '13px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  title="Internen Termin, Zahlungsziel oder Aufgabe inkl. Google Kalender Push anlegen"
                >
                  {renderCalendarIcon(16)} Termin / Zahlung
                </button>
              </div>

              <div data-help="akten_btn_warroom" style={{ width: '100%' }}>
                <button type="button" onClick={() => {
                  if (tresorPrompt || gegnerPrompt) {
                    const promptMsg =
                      'DATENSCHUTZ-SCHRANKE (Offene Stammdaten-Zuweisung):\n\n' +
                      'Bitte bestätige zuerst oben im Formular die erkannten Stammdaten (Mandant im Tresor bzw. Behörde/Gegner im CRM speichern), damit alle relevanten Daten für die KI-Schwärzung in der Datenbank gesichert sind.';
                    window.alert(promptMsg);
                    if (typeof showToast === 'function') {
                      showToast('Bitte zuerst oben die erkannten Tresor-/CRM-Stammdaten speichern, bevor der War-Room startet.', 'warning');
                    }
                    return;
                  }

                  const effectiveFirma = unsereFirma || activeAkteObj?.unsere_firma || '';
                  const effectiveGegner = gegnerName || activeAkteObj?.gegner_name || '';

                  const warRoomGate = checkPrivacyGateForWarRoom({
                    mandanten,
                    unsereFirma: effectiveFirma,
                    gegnerName: effectiveGegner,
                    activeAkteObj
                  });

                  if (!warRoomGate.allowed) {
                    window.alert(warRoomGate.reason);
                    if (typeof showToast === 'function') {
                      showToast('War-Room gesperrt: Bitte zuerst Stammdaten in „WIR“ / Formular sichern (für datenschutzkonforme KI-Schwärzung).', 'warning');
                    }
                    return;
                  }

                  const matchedOwnMandant = (Array.isArray(mandanten) ? mandanten : []).find((m) => {
                    const mRaw = String(m?.firmenname || '').trim();
                    const effLow = String(effectiveFirma || '').trim().toLowerCase();
                    if (!mRaw || !effLow) return false;
                    const mLow = mRaw.toLowerCase();
                    if (mLow === effLow || mLow.includes(effLow) || effLow.includes(mLow)) return true;
                    const isBam = (s) => /\bbam\b/i.test(s) || (/market/i.test(s) && /(brand|brenn)/i.test(s));
                    return isBam(mRaw) && isBam(effLow);
                  });

                  setActiveWarRoomDossier({
                    akte_id: modus === 'bestehend' ? selectedAkteId : null,
                    parent_akte_id: modus === 'neu' ? parentAkteId : activeAkteObj?.parent_akte_id || null,
                    is_demo_showcase: Boolean(activeAkteObj?.is_demo_showcase),
                    unser_zeichen: unserZeichen || activeAkteObj?.unser_zeichen || '',
                    unsere_firma: effectiveFirma,
                    unser_ansprechpartner: unserAnsprechpartner || activeAkteObj?.unser_ansprechpartner || '',
                    unser_email: unserEmail || '',
                    unser_telefon: unserTelefon || '',
                    unser_fax: matchedOwnMandant?.fax || '',
                    aktenzeichen: aktenzeichen || activeAkteObj?.aktenzeichen || '',
                    kontakt: effectiveGegner,
                    ansprechpartner: gegnerAnsprechpartner || activeAkteObj?.gegner_ansprechpartner || '',
                    gegner_telefon: gegnerTelefon || activeAkteObj?.gegner_telefon || '',
                    gegner_fax: gegnerFax || '',
                    gegner_email: gegnerEmail || activeAkteObj?.gegner_email || '',
                    thema: thema || activeAkteObj?.thema || '',
                    frist_extern: fristExtern,
                    brief_entwurf: briefEntwurf || "Kein Volltext hinterlegt. Bitte auf Basis der Fallakte & Metadaten analysieren.",
                    raw_text: rawText || briefEntwurf || "Kein Volltext hinterlegt.",
                    mandanten_snapshot: mandanten,
                    gegner_snapshot: gegnerListe
                  });
                  if (typeof showToast === 'function') {
                    showToast(
                      'Deine eingescannten Dokumente sind im Akteneingang gesichert und werden zusammen mit der vollständigen Fallakte in den War-Room übernommen.',
                      'success'
                    );
                  }
                  setIsWarRoomOpen(true);
                }} style={{ width: '100%', background: orangeAccent, color: '#fff', border: 'none', borderRadius: '6px', padding: '12px 14px', minHeight: '44px', fontSize: '13px', cursor: 'pointer', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }} title="Deine eingescannten Dokumente sind im Akteneingang gesichert und werden zusammen mit der vollständigen Fallakte datenschutzkonform (lokal geschwärzt) in den War-Room übernommen">
                  <Icon name="brain" size={16} /> In War-Room senden
                </button>
              </div>
            </div>

            {/* VERTRAUENSBILDENDER DATENSICHERHEITS-HINWEIS FÜR DIE WAR-ROOM-ÜBERGABE */}
            <div
              style={{
                width: '100%',
                marginTop: '2px',
                padding: '8px 12px',
                borderRadius: '6px',
                background: softBlueBg,
                border: `1px solid ${theme.border}`,
                color: theme.textMuted,
                fontSize: '12px',
                lineHeight: '1.45',
                display: 'flex',
                alignItems: 'center',
                gap: '8px'
              }}
            >
              <Icon name="shield" size={14} style={{ color: theme.accent, flexShrink: 0 }} />
              <span>
                <strong style={{ color: theme.textMain }}>Sicherheits-Hinweis War-Room:</strong> Deine eingescannten Dokumente sind im Akteneingang gesichert und werden zusammen mit der vollständigen Fallakte verlustfrei in den War-Room übernommen.
              </span>
            </div>
          </div>

          {/* --- AUFKLAPPBARES AUFGABEN-, ZAHLUNGS- & TERMIN-MODUL --- */}
          {showTaskPanel && (
            <div
              data-help="akten_btn_termin_zahlung"
              style={{ marginBottom: '18px', padding: '16px', background: theme.cardBg, border: `1px solid ${theme.accent}`, borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '12px' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: `1px dashed ${theme.border}`, paddingBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                <strong style={{ color: theme.accent, fontSize: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {renderCalendarIcon(16)} Interne Aufgabe / Zahlung / Termin planen (Wiedervorlage &amp; Google Kalender)
                </strong>
                <button type="button" onClick={() => setShowTaskPanel(false)} style={{ background: 'transparent', border: 'none', color: theme.textMuted, cursor: 'pointer', fontSize: '13px', fontWeight: 'bold' }}>✕ Schließen</button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '12px' }}>
                <div>
                  <label style={labelStyle}>Aufgaben-Typ</label>
                  <select value={taskType} onChange={(e) => setTaskType(e.target.value)} style={{ ...inputStyle, padding: '8px' }}>
                    <option value="Zahlung / Überweisung">Zahlung / Überweisung</option>
                    <option value="Wiedervorlage / Abwarten">Wiedervorlage / Schreiben abwarten</option>
                    <option value="Telefonat / Rückruf">Telefonat / Rückruf</option>
                    <option value="Interne Prüfung / Aufgabe">Interne Prüfung / Aufgabe</option>
                  </select>
                </div>

                <div>
                  <label style={labelStyle}>Fälligkeit / Termin (WV)</label>
                  <input type="date" value={taskDate} onChange={(e) => setTaskDate(e.target.value)} style={{ ...inputStyle, padding: '8px' }} />
                  <div style={{ display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                    <button type="button" onClick={() => { const d = new Date(); d.setDate(d.getDate() + 3); setTaskDate(d.toISOString().split('T')[0]); }} style={quickBtnStyle}>+3T</button>
                    <button type="button" onClick={() => { const d = new Date(); d.setDate(d.getDate() + 7); setTaskDate(d.toISOString().split('T')[0]); }} style={quickBtnStyle}>+1W</button>
                    <button type="button" onClick={() => { const d = new Date(); d.setDate(d.getDate() + 14); setTaskDate(d.toISOString().split('T')[0]); }} style={quickBtnStyle}>+2W</button>
                    <button type="button" onClick={() => { const d = new Date(); d.setMonth(d.getMonth() + 1); setTaskDate(d.toISOString().split('T')[0]); }} style={quickBtnStyle}>+1M</button>
                  </div>
                </div>

                {taskType === 'Zahlung / Überweisung' && (
                  <>
                    <div>
                      <label style={labelStyle}>Betrag (in €)</label>
                      <input type="text" value={taskBetrag} onChange={(e) => setTaskBetrag(e.target.value)} placeholder="z.B. 142,50" style={{ ...inputStyle, padding: '8px' }} />
                    </div>
                    <div>
                      <label style={labelStyle}>Zahlungsempfänger</label>
                      <input type="text" value={taskEmpfaenger} onChange={(e) => setTaskEmpfaenger(e.target.value)} placeholder="z.B. Landesjustizkasse" style={{ ...inputStyle, padding: '8px' }} />
                    </div>
                    <div>
                      <label style={labelStyle}>IBAN Empfänger</label>
                      <input type="text" value={taskIban} onChange={(e) => setTaskIban(e.target.value)} placeholder="DE..." style={{ ...inputStyle, padding: '8px', fontFamily: 'monospace' }} />
                    </div>
                    <div>
                      <label style={labelStyle}>Zeichen Gegner</label>
                      <input type="text" value={taskVwz} onChange={(e) => setTaskVwz(e.target.value)} placeholder="Kassenzeichen / AZ" style={{ ...inputStyle, padding: '8px' }} />
                    </div>
                  </>
                )}

                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Hinweis / Bedingung (z.B. "Abwarten ob Bescheid kommt, sonst überweisen")</label>
                  <input type="text" value={taskNotiz} onChange={(e) => setTaskNotiz(e.target.value)} placeholder="Optionale Arbeitsanweisung für diesen Termin..." style={{ ...inputStyle, padding: '8px' }} />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={applyTaskToForm}
                  style={{ background: theme.accent, color: btnTextColor, border: 'none', padding: '10px 16px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '13px', flex: '1 1 220px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                >
                  <Icon name="check" size={16} /> In Maske &amp; Wiedervorlage übernehmen (Typ: Intern)
                </button>
                <button
                  type="button"
                  onClick={pushToGoogleCalendar}
                  style={{ background: 'transparent', color: theme.accent, border: `1px solid ${theme.accent}`, padding: '10px 16px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '13px', flex: '1 1 220px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                >
                  {renderCalendarIcon(16)} Direkt im Google Kalender öffnen
                </button>
              </div>
            </div>
          )}

          {/* --- VERSAND-DATEIANHÄNGE --- */}
          <div
            data-help="akten_versand_anhaenge"
            style={{ marginBottom: '15px', padding: '12px', background: theme.cardBg, border: `1px dashed ${theme.border}`, borderRadius: '6px' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <label style={{ ...labelStyle, margin: 0, color: theme.textMain, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Icon name="paperclip" size={14} /> Versand-Dateianhänge ({emailAnhaenge.length})
              </label>
              <label style={{ background: theme.accent, color: btnTextColor, border: 'none', padding: '8px 14px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <Icon name="paperclip" size={14} /> Datei(en) anhängen
                <input
                  id="email-anhaenge-upload"
                  type="file"
                  multiple
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const files = Array.from(e.target.files);
                    setEmailAnhaenge(prev => [...prev, ...files]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            {emailAnhaenge.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }}>
                {emailAnhaenge.map((f, idx) => (
                  <div key={idx} style={{ display: 'flex', alignItems: 'center', background: theme.inputBg, border: `1px solid ${theme.border}`, borderRadius: '4px', padding: '4px 8px', fontSize: '12px', color: theme.textMain }}>
                    <span style={{ marginRight: '6px', display: 'flex', alignItems: 'center', gap: '4px' }}><Icon name="paperclip" size={12} /> {f.name}</span>
                    <button
                      type="button"
                      onClick={() => setEmailAnhaenge(prev => prev.filter((_, i) => i !== idx))}
                      style={{ background: 'transparent', border: 'none', color: theme.warningBorder, cursor: 'pointer', padding: '0 2px', fontWeight: 'bold' }}
                      title="Anhang entfernen"
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ROTER RDG- & StBG-WARNHINWEIS ÜBER DEM TEXTENTWURF-FELD (Weiße Schrift auf Rot – für Hell & Dunkel identisch) */}
          <div style={{ marginBottom: '10px', padding: '10px 14px', borderRadius: '6px', backgroundColor: '#DC2626', border: '1px solid #991B1B', fontSize: '12px', color: '#ffffff', fontWeight: 'bold', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <span>
              WICHTIGER HINWEIS (RDG / StBG): KI-generierte Entwürfe sind technische Textmuster zur internen Vorbereitung und stellen KEINE Rechts- oder Steuerberatung dar. Vor Versand eigenverantwortlich prüfen!
            </span>
            {isDemoMode && (
              <span style={{ background: '#0F3D6E', color: '#FFFFFF', padding: '3px 8px', borderRadius: '4px', fontWeight: 'bold', fontSize: '11px', whiteSpace: 'nowrap' }}>
                DEMO-KOPIERSCHUTZ &amp; MUSTER-BRANDING AKTIV
              </span>
            )}
          </div>

          {/* TEXTAREA MIT DIAGONALEM MUSTER-WASSERZEICHEN & HARTEM KOPIER-/MARKIER-SCHUTZ NUR FÜR REINE DEMO-TESTER */}
          <div
            data-help="akten_textentwurf_box"
            onCopy={handleDemoCopyBlock}
            onCut={handleDemoCopyBlock}
            onContextMenu={handleDemoCopyBlock}
            style={{ position: 'relative', width: '100%', userSelect: !isDemoMode ? 'text' : 'none', WebkitUserSelect: !isDemoMode ? 'text' : 'none' }}
          >
            {isDemoMode && (
              <div
                style={{
                  pointerEvents: 'none',
                  userSelect: 'none',
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                  zIndex: 2,
                  opacity: 0.16
                }}
              >
                <div
                  style={{
                    transform: 'rotate(-12deg)',
                    border: '4px solid #DC2626',
                    color: '#DC2626',
                    fontWeight: 900,
                    fontSize: '26px',
                    padding: '10px 24px',
                    textTransform: 'uppercase',
                    letterSpacing: '2px',
                    textAlign: 'center'
                  }}
                >
                  MUSTER • DEMO-ANSICHT • KEINE RECHTSBERATUNG
                </div>
              </div>
            )}
            <textarea
              value={briefEntwurf}
              onChange={(e) => {
                if (versandAbgeschlossen && e.target.value.trim() !== '') {
                  setVersandAbgeschlossen(false);
                  setVersandKanalLabel('');
                }
                setBriefEntwurf(e.target.value);
              }}
              onCopy={handleDemoCopyBlock}
              onCut={handleDemoCopyBlock}
              onContextMenu={handleDemoCopyBlock}
              onDragStart={handleDemoCopyBlock}
              onSelect={handleDemoSelectBlock}
              onKeyDown={handleDemoKeyDownBlock}
              placeholder="Trage hier deinen Brief- oder E-Mail-Text, Arbeitsanweisungen oder Notizen ein..."
              style={{
                ...inputStyle,
                minHeight: '180px',
                fontFamily: 'monospace',
                background: 'transparent',
                position: 'relative',
                zIndex: 1,
                userSelect: !isDemoMode ? 'text' : 'none',
                WebkitUserSelect: !isDemoMode ? 'text' : 'none'
              }}
            />
          </div>

          {isAbheftenBlockedByVersand && (
            <div style={{ marginTop: '15px', padding: '12px 14px', background: softBlueBg, border: `1px solid ${accentBlue}`, color: accentBlue, borderRadius: '6px', fontSize: '13px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="check" size={16} />
              <span>
                Versand{versandKanalLabel ? ` (${versandKanalLabel})` : ''} erfolgreich durchgeführt &amp; ordnungsgemäß in der Akte abgeheftet. Dieser Vorgang ist abgeschlossen – ein erneutes Abheften ist nicht erforderlich.
              </span>
            </div>
          )}
          {versandPdfUrl && !isConfirmedVersandPdf && !versandAbgeschlossen && typ !== 'Ausgang' && (
            <div style={{ marginTop: '15px', padding: '10px', background: softBlueBg, border: `1px dashed ${accentBlue}`, color: accentBlue, borderRadius: '6px', fontSize: '13px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="check" size={16} /> Scan-PDF erfolgreich verknüpft! Bereit zum Abheften.
            </div>
          )}
        </div>

        {/* --- ABSCHLUSS-BUTTON: IN AKTE ABHEFTEN (NACH VERSAND ODER BEI LEERER MASKE AUSGEGRAUT & GESPERRT) --- */}
        <div data-help="akten_manuell_upload_save" style={{ marginTop: '25px', width: '100%' }}>
          <button
            type="submit"
            disabled={isAbheftenDisabled}
            style={{
              padding: '15px',
              background: isAbheftenDisabled && !laedt ? theme.border : theme.accent,
              color: isAbheftenDisabled && !laedt ? theme.textMuted : btnTextColor,
              border: 'none',
              borderRadius: '8px',
              cursor: laedt ? 'wait' : isAbheftenDisabled ? 'not-allowed' : 'pointer',
              fontWeight: 'bold',
              width: '100%',
              fontSize: '16px',
              opacity: laedt ? 0.75 : isAbheftenDisabled ? 0.55 : 1
            }}
            title={
              isAbheftenBlockedByVersand
                ? 'Der Versand wurde bereits automatisch in der Akte abgeheftet. Erst bei einem neuen Vorgang wieder aktiv.'
                : !hasSavableContent
                  ? 'Erst ein Dokument, einen Scan oder Text laden, um in die Akte abzuheften.'
                  : 'Vorgang manuell in der Akte abheften'
            }
          >
            {laedt
              ? 'Speichere Eintrag & Fallakte...'
              : isAbheftenBlockedByVersand
                ? '✓ Versand bereits in der Akte abgeheftet (Vorgang abgeschlossen)'
                : !hasSavableContent
                  ? '+ In Akte abheften (erst neuen Vorgang laden)'
                  : isCreatingSubakte
                    ? `+ Unterakte [${unserZeichen || '-Uxx'}] anlegen & abheften`
                    : '+ In Akte abheften'}
          </button>
        </div>
      </form>
    </>
  );
}
