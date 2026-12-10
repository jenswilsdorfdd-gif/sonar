import React, { useState, useEffect, useRef } from 'react';
import Icon from './Icon';
import {
  formatDatum,
  formatRufnummer,
  normalizeDateForInput,
  parseAktenNummer,
  generateMandantPrefix,
  druckeAkte,
  extractTextFromPDF,
  fileToBase64
} from './utils/aktenHelpers';
import {
  checkPrivacyGateForScanner,
  createPrivacySession,
  PRIVACY_TOKEN_AI_INSTRUCTION
} from './utils/privacyMasker';
import { useAktenScannerImport } from './hooks/useAktenScannerImport';
import { useAktenActions } from './hooks/useAktenActions';
import { isPrimaryOwnerSession, isFullAccessSession, PRIMARY_OWNER_USER_ID } from './config/authRoles';
import {
  HEADCOUNT_THRESHOLDS,
  RECURRING_COMPLIANCE_DEADLINES,
  calculateKSchGFTE,
  resolveDynamicComplianceDeadline
} from './config/sonarComplianceRules';
import MegaLegalModal from './MegaLegalModal';
import FallakteModal from './FallakteModal';
import AktenAlarme from './AktenAlarme';
import AktenListe from './AktenListe';
import AktenFormular from './AktenFormular';
import AktenModals from './AktenModals';
import InboundPosteingang from './InboundPosteingang';
import LocalScannerBridge from './LocalScannerBridge';
import { supabase } from './supabaseClient';

export default function AktenCockpit({
  session,
  theme,
  akten,
  mandanten,
  gegnerListe,
  ladeDaten,
  showToast,
  suchbegriff,
  globalUrlText,
  setGlobalUrlText,
  viewMode = 'akten',
  setActiveTab
}) {
  const OWNER_USER_ID = PRIMARY_OWNER_USER_ID;
  const isPrimaryOwner = isPrimaryOwnerSession(session);
  const hasFullAccess = isFullAccessSession(session);
  const isStartView = viewMode === 'start';
  const isAnalyseView = viewMode === 'analyse';
  const isAktenView = viewMode === 'akten';

  const goToAktenTab = () => {
    if (typeof setActiveTab === 'function') {
      setActiveTab('akten');
    }
  };

  const goToStartTab = () => {
    if (typeof setActiveTab === 'function') {
      setActiveTab('start');
    }
  };

  const goToAnalyseTab = () => {
    if (typeof setActiveTab === 'function') {
      setActiveTab('analyse');
    }
  };

  // PERSÖNLICHE STANDARD-SIGNATUR STRIKT EXKLUSIV FÜR JENS WILSDORF (NIEMALS FÜR NICO ODER DRITTE!)
  const OWNER_DEFAULT_SIGNATUR_URL =
    'https://loyzfkxkuyypgteskxkm.supabase.co/storage/v1/object/public/dokumente/jw-signum-lang-blau.png';

  const [laedt, setLaedt] = useState(false);
  const [webScanLaedt, setWebScanLaedt] = useState(false);
  const [webScanStatus, setWebScanStatus] = useState('');
  const [selectedAkteId, setSelectedAkteId] = useState(null);

  const [modus, setModus] = useState('neu');
  const [jsonImport, setJsonImport] = useState('');

  const [unserZeichen, setUnserZeichen] = useState('');
  const [gegnerName, setGegnerName] = useState('');
  const [gegnerAnsprechpartner, setGegnerAnsprechpartner] = useState('');
  const [gegnerTelefon, setGegnerTelefon] = useState('');
  const [gegnerFax, setGegnerFax] = useState('');
  const [gegnerEmail, setGegnerEmail] = useState('');
  const [aktenzeichen, setAktenzeichen] = useState('');

  const [unsereFirma, setUnsereFirma] = useState('');
  const [unserAnsprechpartner, setUnserAnsprechpartner] = useState('');
  const [unserTelefon, setUnserTelefon] = useState('');
  const [unserEmail, setUnserEmail] = useState('');
  const [thema, setThema] = useState('');

  const [typ, setTyp] = useState('Eingang');
  const [datum, setDatum] = useState(new Date().toISOString().split('T')[0]);
  const [fristExtern, setFristExtern] = useState('');
  const [wiedervorlage, setWiedervorlage] = useState('');
  const [aktion, setAktion] = useState('');
  const [kanal, setKanal] = useState('');
  const [bezugId, setBezugId] = useState('');

  const [clearOldFristen, setClearOldFristen] = useState(true);

  const [dateien, setDateien] = useState([]);
  const [briefEntwurf, setBriefEntwurf] = useState('');
  const [rawText, setRawText] = useState('');
  const [emailAnhaenge, setEmailAnhaenge] = useState([]);
  const [versandPdfUrl, setVersandPdfUrl] = useState('');
  const [tresorPrompt, setTresorPrompt] = useState(null);

  const [gegnerPrompt, setGegnerPrompt] = useState(null);
  const [faxZhd, setFaxZhd] = useState('');

  const [showUploadReminder, setShowUploadReminder] = useState(false);
  const [showTriageModal, setShowTriageModal] = useState(false);
  const [triageWvDate, setTriageWvDate] = useState('');

  const [showVersandHistorie, setShowVersandHistorie] = useState(false);
  const [expandedVersandId, setExpandedVersandId] = useState(null);
  const [zeigeErledigte, setZeigeErledigte] = useState(false);

  const [aufgeklappteAkten, setAufgeklappteAkten] = useState([]);
  const [mergeSourceId, setMergeSourceId] = useState(null);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [uploadingHistId, setUploadingHistId] = useState(null);
  const [fokussierteAkteId, setFokussierteAkteId] = useState(null);
  const [fokussierterHistId, setFokussierterHistId] = useState(null);

  const [openMenuId, setOpenMenuId] = useState(null);
  // Stufe 6.4a: Auf der Tages-Startseite sind auflaufende Fristen direkt sichtbar; in der entschlackten Aktenverwaltung ist die Aktenliste direkt geöffnet
  const [isAlarmsOpen, setIsAlarmsOpen] = useState(true);
  const [isAktenListeOpen, setIsAktenListeOpen] = useState(true);

  const [isWarRoomOpen, setIsWarRoomOpen] = useState(false);
  const [activeWarRoomDossier, setActiveWarRoomDossier] = useState(null);
  const [fallakteModalAkteId, setFallakteModalAkteId] = useState(null);
  const [duplikatNummerFilter, setDuplikatNummerFilter] = useState(null);

  // --- KOMPAKT-STARTANSICHT: EINGABEMASKE STANDARDMÄSSIG ZUGEKLAPPT & JSON-BOX NUR FÜR OWNER AUF ABRUF ---
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [showOwnerJsonBox, setShowOwnerJsonBox] = useState(false);

  // --- STUFE 6.4b: SCANNER-ERSTEINRICHTUNG AUSBLENDEN + SCHNELL-ANALYSE DIREKT AUF DER STARTSEITE ---
  const scannerSetupStorageKey = `sonar_scanner_setup_done_${session?.user?.id || 'anon'}`;
  const [scannerSetupDone, setScannerSetupDone] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(`sonar_scanner_setup_done_${session?.user?.id || 'anon'}`) === '1';
    } catch {
      return false;
    }
  });
  const [showScannerSetupBox, setShowScannerSetupBox] = useState(false);

  const [quickFile, setQuickFile] = useState(null);
  const [quickLoading, setQuickLoading] = useState(false);
  const [quickStatus, setQuickStatus] = useState('');
  const [quickResult, setQuickResult] = useState(null);
  const [analyseSelectedAkteId, setAnalyseSelectedAkteId] = useState('');
  const quickAnalysisRef = useRef(null);

  const handleMarkScannerSetupDone = (doneFlag) => {
    setScannerSetupDone(doneFlag);
    setShowScannerSetupBox(!doneFlag);
    try {
      if (doneFlag) {
        window.localStorage.setItem(scannerSetupStorageKey, '1');
      } else {
        window.localStorage.removeItem(scannerSetupStorageKey);
      }
    } catch {}
  };

  // Schnell-Analyse direkt auf der Startseite (ohne Zwangssprung nach AKTEN)
  const handleRunQuickAnalysis = async () => {
    if (!quickFile || quickLoading) return;
    const gateCheck = checkPrivacyGateForScanner(mandanten);
    if (!gateCheck.allowed) {
      window.alert(gateCheck.reason);
      showToast('Bitte hinterlege zuerst deine eigenen Stammdaten unter „MEINE FIRMA“.', 'warning');
      return;
    }

    setQuickLoading(true);
    setQuickResult(null);
    setQuickStatus('1/3 Lese Dokument lokal im Browser aus...');

    try {
      const fName = String(quickFile.name || 'dokument.pdf');
      const isPdf = fName.toLowerCase().endsWith('.pdf') || String(quickFile.type || '').includes('pdf');
      let extractedText = '';
      let pdfBase64 = null;

      if (isPdf) {
        try {
          extractedText = (await extractTextFromPDF(quickFile)) || '';
        } catch (pdfErr) {
          console.warn('Schnell-Analyse PDF.js Hinweis:', pdfErr);
        }
        const cleanLen = extractedText.replace(/--- Seite \d+ ---/g, '').trim().length;
        if (cleanLen < 50) {
          const allowVision = window.confirm(
            'DATENSCHUTZ-HINWEIS (Bild-PDF erkannt):\n\n' +
              `Die Datei „${fName}“ enthält keine digitale Textschicht. Soll für die Schnell-Analyse die Cloud-Texterkennung (OCR) genutzt werden?`
          );
          if (!allowVision) {
            setQuickLoading(false);
            setQuickStatus('');
            return;
          }
          pdfBase64 = await fileToBase64(quickFile);
        }
      } else {
        extractedText = await quickFile.text();
      }

      const privacySession = createPrivacySession({ mandanten, gegnerListe });
      const maskedExcerpt = privacySession.maskText(extractedText.substring(0, 14000));
      const textForAi = `${PRIVACY_TOKEN_AI_INSTRUCTION}\n${maskedExcerpt}`;

      setQuickStatus('2/3 KI-Schnell-Analyse läuft (Stammdaten lokal geschwärzt)...');
      const { data: triageRes, error: triageErr } = await supabase.functions.invoke('sonar-ai-triage', {
        body: {
          mode: 'ingestion',
          text: textForAi,
          pdf_base64: pdfBase64 || undefined
        }
      });

      if (triageErr) throw new Error(triageErr.message || 'Schnell-Analyse fehlgeschlagen');

      const rawReply = triageRes?.reply || triageRes;
      let parsed = null;
      if (typeof rawReply === 'object' && rawReply !== null) {
        parsed = rawReply;
      } else {
        const match = String(rawReply || '').match(/\{[\s\S]*\}/);
        if (match) parsed = JSON.parse(match[0]);
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Die KI-Schnell-Analyse hat kein verwertbares Ergebnis geliefert.');
      }

      parsed = privacySession.unmaskDeep(parsed);
      const ocrText = parsed.extracted_ocr_text || '';
      const fullRawText = ocrText && !extractedText.trim() ? ocrText : extractedText;

      const hasFrist = Boolean(parsed.frist_extern);
      const themaLow = String(parsed.thema || parsed.aktion || '').toLowerCase();
      const isUrgent =
        hasFrist ||
        /mahnung|vollstreckung|pfändung|anhörung|bußgeld|zwangsgeld|bescheid|widerspruch|frist|inkasso|klage|kündigung/.test(
          themaLow
        );
      const isRoutine =
        !isUrgent && /rechnung|quittung|bestätigung|information|werbung|newsletter|kontoauszug/.test(themaLow);

      const recommendation = isUrgent
        ? {
            level: 'urgent',
            badge: 'Prüfen / Aktiv werden',
            text: hasFrist
              ? `Frist erkannt (${formatDatum(parsed.frist_extern)}). Empfehlung: In Akte übernehmen oder direkt durch die große 4-Stationen-Analyse prüfen lassen.`
              : 'Kritisches / förmliches Schreiben erkannt. Empfehlung: Genau prüfen und bei Bedarf direkt in die 4-Stationen-Analyse geben.'
          }
        : isRoutine
          ? {
              level: 'routine',
              badge: 'Eher Routine / Prüfen & abheften',
              text: 'Sieht nach einem regulären Vorgang ohne akute Eskalations-Signale aus. Kurz sachlich prüfen und bei Bedarf einfach abheften.'
            }
          : {
              level: 'check',
              badge: 'Kurz prüfen',
              text: 'Schreiben enthält prüfenswerte Punkte. Entscheide per Klick, ob es in eine Akte soll oder direkt in die tiefe Analyse geht.'
            };

      setQuickResult({
        fileName: fName,
        fileObj: quickFile,
        parsed,
        rawText: fullRawText,
        recommendation
      });
      setQuickStatus('');
    } catch (err) {
      console.error('Schnell-Analyse Fehler:', err);
      showToast('Schnell-Analyse Fehler: ' + (err?.message || err), 'error');
      setQuickStatus('');
    } finally {
      setQuickLoading(false);
    }
  };
  const [activeInboundEmailId, setActiveInboundEmailId] = useState(null);
  const pendingInboundSaveRef = useRef(null);
  const formWrapperRef = useRef(null);
  const alarmsWrapperRef = useRef(null);
  const prevLaedtRef = useRef(false);
  const prevHasPayloadRef = useRef(false);

  const autoGenRef = useRef('');

  const inputStyle = {
    width: '100%',
    padding: '12px',
    boxSizing: 'border-box',
    border: `1px solid ${theme.inputBorder}`,
    borderRadius: '6px',
    fontSize: '14px',
    backgroundColor: theme.inputBg,
    color: theme.textMain,
    outline: 'none'
  };
  const labelStyle = {
    display: 'block',
    textAlign: 'left',
    fontSize: '12px',
    fontWeight: 'bold',
    color: theme.textMuted,
    marginBottom: '6px',
    textTransform: 'uppercase'
  };
  const h4StyleAkten = {
    margin: '0',
    color: theme.textMain,
    borderBottom: `1px solid ${theme.border}`,
    paddingBottom: '8px',
    fontSize: '16px',
    fontWeight: '600'
  };
  const panelStyle = {
    background: theme.cardBg,
    borderRadius: '12px',
    border: `1px solid ${theme.border}`,
    padding: '20px',
    width: '100%',
    wordBreak: 'break-word',
    boxSizing: 'border-box'
  };
  const quickBtnStyle = {
    background: theme.border,
    color: theme.textMain,
    border: 'none',
    borderRadius: '4px',
    padding: '4px 10px',
    fontSize: '12px',
    cursor: 'pointer',
    fontWeight: 'bold'
  };
  const inlineInputStyle = {
    background: 'transparent',
    border: '1px dashed transparent',
    color: theme.textMain,
    width: '100%',
    fontSize: '13px',
    padding: '4px',
    outline: 'none',
    cursor: 'text',
    borderBottom: `1px dashed ${theme.border}`,
    boxSizing: 'border-box'
  };

  // Stufe 6.4b: Erkennung für den neuen ruhigen Dark Mode (#121722) sowie Legacy-Fallback (#020617)
  const isDarkMode = theme.bg === '#121722' || theme.bg === '#020617';
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.11)' : '#EBF4FC';
  const orangeAccent = isDarkMode ? '#F97316' : '#C2410C';
  const orangeSoftBg = isDarkMode ? 'rgba(249, 115, 22, 0.14)' : '#FFF7ED';
  const orangeBorder = isDarkMode ? 'rgba(249, 115, 22, 0.55)' : '#FDBA74';
  const btnTextColor = isDarkMode ? '#0B1329' : '#FFFFFF';

  const handleFristChange = (val) => {
    setFristExtern(val);
    if (val) setWiedervorlage('');
  };

  const handleWVChange = (val) => {
    setWiedervorlage(val);
    if (val) setFristExtern('');
  };

  const setzeWV = (tage, monate = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + tage);
    if (monate > 0) d.setMonth(d.getMonth() + monate);
    handleWVChange(d.toISOString().split('T')[0]);
  };

  useEffect(() => {
    if (globalUrlText) {
      setBriefEntwurf(globalUrlText);
      setIsFormOpen(true);
      goToAktenTab();
      setGlobalUrlText(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [globalUrlText, setGlobalUrlText]);

  // Öffnet die Akten-Maske automatisch, sobald Daten per KI-Scanner, Python-Import-Queue, Klick in der Liste, Alarm oder Prüf-Center geladen werden
  const hasActiveFormPayload = Boolean(
    (modus === 'bestehend' && selectedAkteId) ||
    thema.trim() ||
    briefEntwurf.trim() ||
    rawText.trim() ||
    gegnerName.trim() ||
    versandPdfUrl ||
    tresorPrompt ||
    gegnerPrompt ||
    emailAnhaenge.length > 0
  );

  useEffect(() => {
    if (hasActiveFormPayload) {
      setIsFormOpen(true);
      // Nur beim Übergang false -> true (frisch geladenes Dokument / Import) automatisch von START nach AKTEN wechseln
      if (!prevHasPayloadRef.current && isStartView) {
        goToAktenTab();
      }
    }
    prevHasPayloadRef.current = hasActiveFormPayload;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasActiveFormPayload, isStartView]);

  // Schließt die Akten-Maske nach erfolgreichem Abheften automatisch wieder & hakt übernommene Inbound-Mail ab
  useEffect(() => {
    if (prevLaedtRef.current && !laedt && !hasActiveFormPayload && !showTriageModal && !showUploadReminder) {
      if (pendingInboundSaveRef.current && session?.user?.id) {
        const finishedMailId = pendingInboundSaveRef.current;
        pendingInboundSaveRef.current = null;
        setActiveInboundEmailId(null);
        supabase
          .from('inbound_emails')
          .update({
            status: 'uebernommen',
            processed_at: new Date().toISOString()
          })
          .eq('id', finishedMailId)
          .eq('user_id', session.user.id)
          .then(() => {});
      }
      setIsFormOpen(false);
      setShowOwnerJsonBox(false);
    }
    prevLaedtRef.current = laedt;
  }, [laedt, hasActiveFormPayload, showTriageModal, showUploadReminder, session?.user?.id]);

  // Öffnet die Akten-Übersicht automatisch, wenn oben ein Suchbegriff eingegeben oder eine Akte gezielt fokussiert wird
  useEffect(() => {
    if ((suchbegriff && suchbegriff.trim() !== '') || fokussierteAkteId || duplikatNummerFilter) {
      setIsAktenListeOpen(true);
    }
  }, [suchbegriff, fokussierteAkteId, duplikatNummerFilter]);

  // Dynamische Mandanten-Signatur-Auflösung (Nico, Jens & SaaS-Mandanten; mit harter Sperre für Jens' persönliche Signatur)
  const SIGNATUR_URL = (() => {
    const activeAkteForSig =
      modus === 'bestehend' && selectedAkteId
        ? (akten || []).find((a) => a.id === selectedAkteId) || null
        : null;

    const targetFirmaRaw = String(unsereFirma || activeAkteForSig?.unsere_firma || '').trim();
    const normFirma = targetFirmaRaw.toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
    const isBamTarget =
      /\bbam\b/i.test(targetFirmaRaw) ||
      (/market/i.test(targetFirmaRaw) && /(brand|brenn)/i.test(targetFirmaRaw));

    const list = Array.isArray(mandanten) ? mandanten : [];
    let matchedMandant = null;

    if (targetFirmaRaw && list.length > 0) {
      matchedMandant =
        list.find((m) => String(m?.firmenname || '').trim().toLowerCase() === targetFirmaRaw.toLowerCase()) ||
        list.find((m) => {
          const mRaw = String(m?.firmenname || '').trim();
          const mNorm = mRaw.toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
          if (mNorm && normFirma && (mNorm.includes(normFirma) || normFirma.includes(mNorm))) {
            return true;
          }
          if (isBamTarget && (/\bbam\b/i.test(mRaw) || (/market/i.test(mRaw) && /(brand|brenn)/i.test(mRaw)))) {
            return true;
          }
          return false;
        }) ||
        null;
    } else if (!targetFirmaRaw && list.length === 1) {
      matchedMandant = list[0];
    }

    const customSig = String(matchedMandant?.signatur_url || '').trim();
    if (customSig) {
      if (!isPrimaryOwner && customSig.toLowerCase().includes('jw-signum')) {
        return null;
      }
      return customSig;
    }

    return isPrimaryOwner ? OWNER_DEFAULT_SIGNATUR_URL : null;
  })();

  useEffect(() => {
    if (modus === 'neu' && unsereFirma && gegnerName) {
      const isBamFirma =
        /\bbam\b/i.test(unsereFirma) ||
        (/market/i.test(unsereFirma) && /(brand|brenn)/i.test(unsereFirma));
      const mPrefix = (isBamFirma ? 'BAM' : generateMandantPrefix(unsereFirma, isPrimaryOwner)).toUpperCase();
      let gPrefix = gegnerName.trim().split(' ')[0].replace(/[^a-zA-ZäöüÄÖÜß0-9]/g, '');
      if (!gPrefix) gPrefix = 'Gegner';

      let maxGlobalNum = 0;
      akten.forEach((a) => {
        if (a.is_demo_showcase) return;
        const num = parseAktenNummer(a.unser_zeichen);
        if (num !== null && num > maxGlobalNum) maxGlobalNum = num;
      });

      const nextNum = String(maxGlobalNum + 1).padStart(4, '0');
      const newZeichen = `${nextNum}-${mPrefix}-${gPrefix}`;

      setUnserZeichen((prev) => {
        if (!prev || prev === autoGenRef.current) {
          autoGenRef.current = newZeichen;
          return newZeichen;
        }
        return prev;
      });
    }
  }, [unsereFirma, gegnerName, modus, akten, isPrimaryOwner]);

  const {
    handleWebScannerIngest,
    handleJsonImport,
    handleTresorPromptAccept,
    handleGegnerPromptAccept
  } = useAktenScannerImport({
    session,
    akten,
    mandanten,
    gegnerListe,
    ladeDaten,
    showToast,
    dateien,
    setDateien,
    setLaedt,
    setWebScanLaedt,
    setWebScanStatus,
    setJsonImport,
    setModus,
    setSelectedAkteId,
    setBezugId,
    setUnserZeichen,
    setAktenzeichen,
    setThema,
    gegnerName,
    setGegnerName,
    gegnerAnsprechpartner,
    setGegnerAnsprechpartner,
    setGegnerTelefon,
    gegnerFax,
    setGegnerFax,
    setGegnerEmail,
    setFaxZhd,
    setUnsereFirma,
    setUnserAnsprechpartner,
    unserTelefon,
    setUnserTelefon,
    unserEmail,
    setUnserEmail,
    setTyp,
    setDatum,
    setAktion,
    setKanal,
    setFristExtern,
    setWiedervorlage,
    handleFristChange,
    handleWVChange,
    setBriefEntwurf,
    setRawText,
    setVersandPdfUrl,
    tresorPrompt,
    setTresorPrompt,
    gegnerPrompt,
    setGegnerPrompt
  });

  const {
    handleAkteAuswahl,
    springeZuAkteAusgang,
    ladeVorgangInMaske,
    handleNachhaken,
    handleTresorAuswahl,
    handleGegnerAuswahl,
    handleAlarmKlick,
    toggleAkte,
    handleInlineEdit,
    handleTerminVerschieben,
    toggleAkteStatus,
    handleAkteStammdatenEdit,
    loescheAkte,
    loescheHistorieEintrag,
    loescheDateiAusHistorie,
    mergeAkte,
    handleNachtragUploadAkte,
    speichereEintragLogik,
    proceedToSaveOrTriage,
    handleSpeichernCheck,
    handleResendVersand,
    syncFallakteDocument
  } = useAktenActions({
    session,
    OWNER_USER_ID,
    isOwnerAccount: isPrimaryOwner,
    hasFullAccess: hasFullAccess,
    SIGNATUR_URL,
    akten,
    mandanten,
    gegnerListe,
    ladeDaten,
    showToast,
    modus,
    setModus,
    selectedAkteId,
    setSelectedAkteId,
    bezugId,
    setBezugId,
    unserZeichen,
    setUnserZeichen,
    aktenzeichen,
    setAktenzeichen,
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
    faxZhd,
    setFaxZhd,
    unsereFirma,
    setUnsereFirma,
    unserAnsprechpartner,
    setUnserAnsprechpartner,
    unserTelefon,
    setUnserTelefon,
    unserEmail,
    setUnserEmail,
    thema,
    setThema,
    typ,
    setTyp,
    datum,
    setDatum,
    fristExtern,
    setFristExtern,
    wiedervorlage,
    setWiedervorlage,
    aktion,
    setAktion,
    kanal,
    setKanal,
    clearOldFristen,
    setClearOldFristen,
    dateien,
    setDateien,
    emailAnhaenge,
    setEmailAnhaenge,
    briefEntwurf,
    setBriefEntwurf,
    rawText,
    setRawText,
    versandPdfUrl,
    setVersandPdfUrl,
    tresorPrompt,
    setTresorPrompt,
    setGegnerPrompt,
    setJsonImport,
    setLaedt,
    setShowUploadReminder,
    setShowTriageModal,
    setShowVersandHistorie,
    zeigeErledigte,
    setZeigeErledigte,
    aufgeklappteAkten,
    setAufgeklappteAkten,
    mergeTargetId,
    setMergeTargetId,
    setMergeSourceId,
    setUploadingHistId,
    setFokussierteAkteId,
    setFokussierterHistId,
    setOpenMenuId,
    setActiveWarRoomDossier,
    setIsWarRoomOpen,
    autoGenRef
  });

  // Stellt sicher, dass Klicks auf "Laden", "Nachhaken" oder aus der Fallakte in AKTEN wechseln, das Formular öffnen & nach oben scrollen
  const openMaskeWithVorgang = (...args) => {
    setFallakteModalAkteId(null);
    setIsFormOpen(true);
    goToAktenTab();
    ladeVorgangInMaske(...args);
    setTimeout(() => {
      formWrapperRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 110);
  };

  const openMaskeWithNachhaken = (...args) => {
    setFallakteModalAkteId(null);
    setIsFormOpen(true);
    goToAktenTab();
    handleNachhaken(...args);
    setTimeout(() => {
      formWrapperRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 110);
  };

  const openMaskeWithAlarm = (...args) => {
    setIsAktenListeOpen(true);
    goToAktenTab();
    handleAlarmKlick(...args);
  };

  const handleSpringeZuAkteAusgang = (...args) => {
    setIsAktenListeOpen(true);
    goToAktenTab();
    springeZuAkteAusgang(...args);
  };

  // Klappt die Eingabemaske zu und leert eventuelle Zwischenstände
  const handleCloseFormMaske = () => {
    setIsFormOpen(false);
    setSelectedAkteId(null);
    setModus('neu');
    setBezugId('');
    setUnserZeichen('');
    setAktenzeichen('');
    setThema('');
    setGegnerName('');
    setGegnerAnsprechpartner('');
    setGegnerTelefon('');
    setGegnerFax('');
    setGegnerEmail('');
    setFaxZhd('');
    setUnsereFirma('');
    setUnserAnsprechpartner('');
    setUnserTelefon('');
    setUnserEmail('');
    setFristExtern('');
    setWiedervorlage('');
    setAktion('');
    setBriefEntwurf('');
    setRawText('');
    setVersandPdfUrl('');
    setDateien([]);
    setEmailAnhaenge([]);
    setTresorPrompt(null);
    setGegnerPrompt(null);
    setActiveInboundEmailId(null);
    pendingInboundSaveRef.current = null;
  };

  // Übernimmt eine geprüfte E-Mail aus dem Inbound-Posteingang samt Bestandsakten-Abgleich & Anhängen in die Maske & wechselt zu AKTEN
  const handleImportInboundPayload = (parsedPayload, emailRow, extraFiles = []) => {
    if (!parsedPayload) return;
    setIsFormOpen(true);
    goToAktenTab();
    if (emailRow?.id) {
      setActiveInboundEmailId(emailRow.id);
      pendingInboundSaveRef.current = emailRow.id;
    }
    handleJsonImport({ target: { value: JSON.stringify(parsedPayload) } });
    if (Array.isArray(extraFiles) && extraFiles.length > 0) {
      setDateien(extraFiles);
    }
    setTimeout(() => {
      formWrapperRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 110);
  };

  // Öffnet die 4-Stationen-Analyse direkt aus einer bestehenden Akte / Fallakte heraus (inkl. Mandanten-Fax & Snapshots)
  const openWarRoomFromAkte = (targetAkte) => {
    if (!targetAkte) return;
    const histSorted = [...(targetAkte.akten_historie || [])].sort(
      (a, b) => new Date(b.datum || b.created_at || 0) - new Date(a.datum || a.created_at || 0)
    );
    const latestHist = histSorted[0] || null;
    const activeFristEntry = (targetAkte.akten_historie || []).find((h) => h.frist_extern);

    let crmFax = '';
    if (targetAkte.gegner_name) {
      const crmMatch = gegnerListe.find((g) => g.name && g.name.toLowerCase() === targetAkte.gegner_name.toLowerCase());
      if (crmMatch?.fax) crmFax = crmMatch.fax;
    }

    let ownMandantFax = '';
    if (targetAkte.unsere_firma && Array.isArray(mandanten)) {
      const targetFirmaLow = String(targetAkte.unsere_firma).trim().toLowerCase();
      const isBamTarget =
        /\bbam\b/i.test(targetFirmaLow) ||
        (/market/i.test(targetFirmaLow) && /(brand|brenn)/i.test(targetFirmaLow));
      const matchedMandant = mandanten.find((m) => {
        const mRaw = String(m?.firmenname || '').trim();
        const mLow = mRaw.toLowerCase();
        if (!mLow) return false;
        if (mLow === targetFirmaLow || mLow.includes(targetFirmaLow) || targetFirmaLow.includes(mLow)) {
          return true;
        }
        if (isBamTarget && (/\bbam\b/i.test(mRaw) || (/market/i.test(mRaw) && /(brand|brenn)/i.test(mRaw)))) {
          return true;
        }
        return false;
      });
      if (matchedMandant?.fax) {
        ownMandantFax = matchedMandant.fax;
      }
    }

    setActiveWarRoomDossier({
      akte_id: targetAkte.id,
      is_demo_showcase: Boolean(targetAkte.is_demo_showcase),
      unser_zeichen: targetAkte.unser_zeichen || '',
      unsere_firma: targetAkte.unsere_firma || '',
      unser_ansprechpartner: targetAkte.unser_ansprechpartner || '',
      unser_fax: ownMandantFax,
      aktenzeichen: targetAkte.aktenzeichen || '',
      kontakt: targetAkte.gegner_name || '',
      ansprechpartner: targetAkte.gegner_ansprechpartner || '',
      gegner_fax: crmFax,
      gegner_email: targetAkte.gegner_email || '',
      thema: targetAkte.thema || '',
      frist_extern: activeFristEntry?.frist_extern || '',
      brief_entwurf: latestHist?.brief_entwurf || 'Siehe vollständige Akten-Historie & Fallakte.',
      raw_text: latestHist?.brief_entwurf || '',
      mandanten_snapshot: Array.isArray(mandanten) ? mandanten : [],
      gegner_snapshot: Array.isArray(gegnerListe) ? gegnerListe : []
    });
    setIsWarRoomOpen(true);
  };

  // Doppelte Alt-Aktennummern ermitteln (ohne Umhängen) + Filter & Sortierung
  const aktenNummernGruppen = {};
  akten.forEach((a) => {
    if (a.is_demo_showcase) return;
    const num = parseAktenNummer(a.unser_zeichen);
    if (num !== null) {
      const paddedKey = String(num).padStart(4, '0');
      if (!aktenNummernGruppen[paddedKey]) aktenNummernGruppen[paddedKey] = [];
      aktenNummernGruppen[paddedKey].push(a);
    }
  });
  const doppelteNummernListe = Object.entries(aktenNummernGruppen)
    .filter(([, list]) => list.length > 1)
    .sort((a, b) => Number(a[0]) - Number(b[0]));

  const sortByAktenNummerDesc = (a, b) => {
    const numA = parseAktenNummer(a.unser_zeichen);
    const numB = parseAktenNummer(b.unser_zeichen);
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numB - numA;
      return (a.unser_zeichen || '').localeCompare(b.unser_zeichen || '', 'de', { numeric: true, sensitivity: 'base' });
    }
    if (numA !== null && numB === null) return -1;
    if (numA === null && numB !== null) return 1;
    return (a.unser_zeichen || '').localeCompare(b.unser_zeichen || '', 'de', { numeric: true, sensitivity: 'base' });
  };

  const offeneAktenListe = akten.filter((a) => a.status !== 'Erledigt').sort(sortByAktenNummerDesc);
  const offeneAktenCount = offeneAktenListe.length;

  const gefilterteAkten = akten
    .filter((akte) => {
      if (duplikatNummerFilter) {
        if (akte.is_demo_showcase) return false;
        const num = parseAktenNummer(akte.unser_zeichen);
        return num !== null && String(num).padStart(4, '0') === duplikatNummerFilter;
      }
      if (!zeigeErledigte && akte.status === 'Erledigt') return false;
      if (!suchbegriff.trim()) return true;
      const s = suchbegriff.toLowerCase();
      const uZ = (akte.unser_zeichen || '').toLowerCase();
      const gName = (akte.gegner_name || '').toLowerCase();
      const gAns = (akte.gegner_ansprechpartner || '').toLowerCase();
      const az = (akte.aktenzeichen || '').toLowerCase();
      const uFirma = (akte.unsere_firma || '').toLowerCase();
      const th = (akte.thema || '').toLowerCase();
      const histMatch = akte.akten_historie?.some(
        (h) => (h.aktion || '').toLowerCase().includes(s) || (h.brief_entwurf || '').toLowerCase().includes(s)
      );
      return (
        uZ.includes(s) ||
        gName.includes(s) ||
        gAns.includes(s) ||
        az.includes(s) ||
        uFirma.includes(s) ||
        th.includes(s) ||
        histMatch
      );
    })
    .sort(sortByAktenNummerDesc);

  const sortedAktenForDropdown = [...akten].sort(sortByAktenNummerDesc);

  const getAkteDropdownText = (akte) =>
    `${akte.unser_zeichen ? `[${akte.unser_zeichen}]` : '[---]'} ${akte.gegner_name || 'Unbekannter Kontakt'} | ${akte.thema || 'Ohne Gegenstand'}`;

  const alleAusgaenge = [];
  akten.forEach((a) => {
    if (a.akten_historie && a.akten_historie.length > 0) {
      a.akten_historie
        .filter((h) => h.typ === 'Ausgang')
        .forEach((h) => {
          alleAusgaenge.push({
            ...h,
            akte_id: a.id,
            unser_zeichen: a.unser_zeichen,
            aktenzeichen: a.aktenzeichen,
            gegner_name: a.gegner_name,
            gegner_ansprechpartner: a.gegner_ansprechpartner,
            unsere_firma: a.unsere_firma,
            thema: a.thema
          });
        });
    }
  });
  alleAusgaenge.sort((a, b) => new Date(b.datum || b.created_at || 0) - new Date(a.datum || a.created_at || 0));

  const anzeigeAusgaenge =
    modus === 'bestehend' && selectedAkteId
      ? alleAusgaenge.filter((a) => a.akte_id === selectedAkteId)
      : alleAusgaenge;

  const activeAkteObj = modus === 'bestehend' && selectedAkteId ? akten.find((a) => a.id === selectedAkteId) : null;
  const fallakteModalObj = fallakteModalAkteId ? akten.find((a) => a.id === fallakteModalAkteId) || null : null;

  // Strikt kontextbezogener Zwillings-Hinweis (Checkliste 1.4c):
  const activeFormDuplikatEntry = (() => {
    if (!isFormOpen || modus !== 'bestehend' || !activeAkteObj || activeAkteObj.is_demo_showcase) {
      return null;
    }
    const activeNum = parseAktenNummer(activeAkteObj.unser_zeichen);
    if (activeNum === null) return null;
    const padded = String(activeNum).padStart(4, '0');
    const found = doppelteNummernListe.find(([numStr]) => numStr === padded);
    if (!found) return null;
    const schwesterAkten = found[1].filter((g) => g.id !== activeAkteObj.id);
    return schwesterAkten.length > 0 ? { numStr: padded, alle: found[1], schwestern: schwesterAkten } : null;
  })();

  const sichtbareAktenIds = new Set(gefilterteAkten.map((a) => a.id));
  const listeRelevanteDuplikatNummern = doppelteNummernListe.filter(([numStr, gruppe]) => {
    if (duplikatNummerFilter === numStr) return true;
    if (!isAktenListeOpen) return false;
    return gruppe.some((g) => sichtbareAktenIds.has(g.id) && aufgeklappteAkten.includes(g.id));
  });

  // Kompakte Alarm-Zählung für die Tages-Startseite und den "Dringende Termine"-Hinweis in AKTEN
  const alarmHeaderStats = (() => {
    const berechneTageBis = (datumStr) => {
      if (!datumStr) return null;
      let rawDate = String(datumStr).trim();
      if (rawDate.length === 8 && rawDate.endsWith('206')) {
        rawDate = rawDate.replace('206', '2026');
      }
      const heute = new Date();
      heute.setHours(0, 0, 0, 0);
      const frist = new Date(rawDate);
      if (frist.getFullYear() < 2000) frist.setFullYear(2026);
      frist.setHours(0, 0, 0, 0);
      return Math.ceil((frist - heute) / (1000 * 60 * 60 * 24));
    };

    let total = 0;
    let acute = 0;

    akten
      .filter((a) => a.status !== 'Erledigt')
      .forEach((akte) => {
        (akte.akten_historie || []).forEach((dok) => {
          if (!dok.wiedervorlage && !dok.frist_extern) return;
          let zielDatum = null;
          let sollAlarm = false;
          if (dok.wiedervorlage) {
            const wvTage = berechneTageBis(dok.wiedervorlage);
            if (wvTage !== null && wvTage <= 0) {
              zielDatum = dok.wiedervorlage;
              sollAlarm = true;
            }
          }
          if (!sollAlarm && dok.frist_extern) {
            const fTage = berechneTageBis(dok.frist_extern);
            if (fTage !== null && fTage <= 7) {
              zielDatum = dok.frist_extern;
              sollAlarm = true;
            }
          }
          if (sollAlarm && zielDatum) {
            const t = berechneTageBis(zielDatum);
            total += 1;
            if (t !== null && t <= 0) acute += 1;
          }
        });
      });

    const heuteDate = new Date();
    const actYear = heuteDate.getFullYear();
    const actMonth = heuteDate.getMonth();
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);

    mandanten.forEach((m) => {
      const cp = m && typeof m.compliance_profile === 'object' && m.compliance_profile !== null ? m.compliance_profile : {};
      const rechtsform = cp.rechtsform || 'GmbH';
      if (rechtsform === 'Privat' || cp.compliance_disabled) return;

      if (m.ust_intervall && m.ust_intervall !== 'Jährlich') {
        let nextFristDate = null;
        if (m.ust_intervall === 'Monatlich') {
          const shift = m.dauerfrist ? 2 : 1;
          let targetMonth = actMonth + shift;
          let targetYear = actYear;
          if (targetMonth > 11) {
            targetMonth -= 12;
            targetYear++;
          }
          nextFristDate = new Date(targetYear, targetMonth, 10);
          if (heuteDate.getDate() <= 10) {
            const currentShift = m.dauerfrist ? 1 : 0;
            let checkM = actMonth + currentShift;
            let checkY = actYear;
            if (checkM > 11) {
              checkM -= 12;
              checkY++;
            }
            nextFristDate = new Date(checkY, checkM, 10);
          }
        } else if (m.ust_intervall === 'Vierteljährlich') {
          const monate = m.dauerfrist ? [4, 7, 10, 1] : [3, 6, 9, 0];
          for (let i = 0; i < 4; i++) {
            const testMonth = monate[i];
            let testYear = actYear;
            if (m.dauerfrist && testMonth === 1) testYear++;
            if (!m.dauerfrist && testMonth === 0) testYear++;
            const testDate = new Date(testYear, testMonth, 10);
            if (testDate >= heuteDate || (testDate.getMonth() === actMonth && heuteDate.getDate() <= 10)) {
              nextFristDate = testDate;
              break;
            }
          }
        }
        if (nextFristDate) {
          const tage = berechneTageBis(nextFristDate.toISOString().split('T')[0]);
          if (tage !== null && tage <= 7) {
            total += 1;
            if (tage <= 0) acute += 1;
          }
        }
      }

      const headcountTotal = Number(cp.headcount_total || 0);
      const richtwertKschg = calculateKSchGFTE(cp.headcount_parttime_20, cp.headcount_parttime_30, cp.headcount_fulltime);

      const safeProfileForDeadline = {
        ...cp,
        has_tax_advisor: cp.has_tax_advisor !== undefined ? Boolean(cp.has_tax_advisor) : true,
        tax_advisor_prepares_annual: cp.tax_advisor_prepares_annual !== undefined ? Boolean(cp.tax_advisor_prepares_annual) : true
      };

      RECURRING_COMPLIANCE_DEADLINES.forEach((dl) => {
        if (dl.cycle === 'MONTHLY') return;
        if (dl.appliesTo && !dl.appliesTo.includes(rechtsform)) return;
        if (headcountTotal < Number(dl.minHeadcount || 0)) return;
        if (dl.id === 'ticker_ksk_meldung' && !cp.uses_external_creatives) return;
        if (dl.id === 'ticker_lucid_verpackg' && !cp.ships_physical_goods) return;

        const resolved = resolveDynamicComplianceDeadline(dl, safeProfileForDeadline, todayMidnight);
        const isoStr = resolved.isoDate;
        const tage = resolved.daysLeft;
        if (tage !== null && tage <= 30) {
          const akteThema = `Compliance-Pflicht: ${resolved.title}`;
          const legacyThema = `Compliance-Pflicht: ${dl.title}`;
          const alreadyExists = akten.some(
            (a) =>
              a.unsere_firma === m.firmenname &&
              (a.thema === akteThema || a.thema === legacyThema) &&
              (a.status !== 'Erledigt' ||
                (a.akten_historie || []).some((h) => h.wiedervorlage === isoStr || h.frist_extern === isoStr))
          );
          if (!alreadyExists) {
            total += 1;
            if (tage <= 0) acute += 1;
          }
        }
      });

      if (richtwertKschg > 10.0) {
        const kschgRule = HEADCOUNT_THRESHOLDS.find((t) => t.metric === 'fte_kschg');
        if (kschgRule) {
          const akteThema = `Compliance-Pflicht: ${kschgRule.title}`;
          const alreadyExists = akten.some(
            (a) => a.status !== 'Erledigt' && a.thema === akteThema && a.unsere_firma === m.firmenname
          );
          if (!alreadyExists) {
            total += 1;
          }
        }
      }
    });

    return { total, acute };
  })();

  const todayFormatted = new Intl.DateTimeFormat('de-DE', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).format(new Date());

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', minWidth: 0 }}>
      <AktenModals
        theme={theme}
        isDarkMode={isDarkMode}
        btnTextColor={btnTextColor}
        inputStyle={inputStyle}
        quickBtnStyle={quickBtnStyle}
        showTriageModal={showTriageModal}
        setShowTriageModal={setShowTriageModal}
        triageWvDate={triageWvDate}
        setTriageWvDate={setTriageWvDate}
        aktion={aktion}
        speichereEintragLogik={speichereEintragLogik}
        showUploadReminder={showUploadReminder}
        setShowUploadReminder={setShowUploadReminder}
        proceedToSaveOrTriage={proceedToSaveOrTriage}
        showVersandHistorie={showVersandHistorie}
        setShowVersandHistorie={setShowVersandHistorie}
        modus={modus}
        selectedAkteId={selectedAkteId}
        activeAkteObj={activeAkteObj}
        anzeigeAusgaenge={anzeigeAusgaenge}
        expandedVersandId={expandedVersandId}
        setExpandedVersandId={setExpandedVersandId}
        springeZuAkteAusgang={handleSpringeZuAkteAusgang}
      />

      <FallakteModal
        isOpen={Boolean(fallakteModalObj)}
        onClose={() => setFallakteModalAkteId(null)}
        akte={fallakteModalObj}
        theme={theme}
        isDarkMode={isDarkMode}
        isOwnerAccount={hasFullAccess}
        onLoadVorgangInMaske={openMaskeWithVorgang}
        onOpenWarRoom={openWarRoomFromAkte}
        onSyncFallakte={syncFallakteDocument}
        showToast={showToast}
      />

      {/* ========================================================================
          STUFE 6.4a/6.4b: VORGESCHALTETE TAGES-STARTSEITE ('start')
          Bleibt per display:none gemountet, damit der aktive Scanner-Ordner-Watcher
          (LocalScannerBridge) beim Wechsel nach AKTEN/ANALYSE niemals seine Verbindung verliert.
         ======================================================================== */}
      <div
        style={{
          display: isStartView ? 'flex' : 'none',
          flexDirection: 'column',
          gap: '20px',
          minWidth: 0
        }}
      >
        {/* --- KOMPAKTE TAGES-KOPFZEILE --- */}
        <section
          aria-label="Tages-Startseite Übersicht"
          data-help="start_tagesuebersicht"
          style={{
            ...panelStyle,
            padding: '18px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '14px',
            border: `1px solid ${theme.border}`
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', textAlign: 'left', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <Icon name="signal" size={18} style={{ color: theme.accent, flexShrink: 0 }} />
              <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: theme.textMain }}>
                Tages-Startseite &amp; Dokumenten-Eingang
              </h2>
              <span style={{ fontSize: '12px', color: theme.textMuted, fontWeight: 600 }}>
                {todayFormatted}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  setIsAlarmsOpen(true);
                  setTimeout(() => {
                    alarmsWrapperRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }, 60);
                }}
                style={{
                  background: alarmHeaderStats.acute > 0 ? '#DC2626' : theme.inputBg,
                  color: alarmHeaderStats.acute > 0 ? '#FFFFFF' : (alarmHeaderStats.total > 0 ? theme.complianceAccent : theme.textMuted),
                  border: `1px solid ${alarmHeaderStats.acute > 0 ? '#DC2626' : (alarmHeaderStats.total > 0 ? theme.complianceAccent : theme.border)}`,
                  borderRadius: '999px',
                  padding: '5px 12px',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Icon name="alert" size={13} />
                <span>
                  {alarmHeaderStats.total === 0
                    ? 'Keine fälligen Fristen'
                    : alarmHeaderStats.acute > 0
                      ? `${alarmHeaderStats.total} Fristen/Alarme (${alarmHeaderStats.acute} akut)`
                      : `${alarmHeaderStats.total} anstehende Fristen/Alarme`}
                </span>
              </button>

              <button
                type="button"
                onClick={goToAktenTab}
                style={{
                  background: theme.inputBg,
                  color: theme.textMain,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '999px',
                  padding: '5px 12px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Icon name="cabinet" size={13} style={{ color: theme.accent }} />
                <span>{offeneAktenCount} offene Akten</span>
              </button>

              {hasActiveFormPayload && (
                <button
                  type="button"
                  onClick={() => {
                    setIsFormOpen(true);
                    goToAktenTab();
                  }}
                  style={{
                    background: theme.accentSoft || theme.inputBg,
                    color: theme.accent,
                    border: `1px solid ${theme.accent}`,
                    borderRadius: '999px',
                    padding: '5px 12px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px'
                  }}
                >
                  <Icon name="folder" size={13} />
                  <span>Vorgang in AKTEN weiterbearbeiten →</span>
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => {
                setIsFormOpen(true);
                goToAktenTab();
              }}
              style={{
                background: theme.accent,
                color: btnTextColor,
                border: `1px solid ${theme.accent}`,
                borderRadius: '8px',
                padding: '9px 14px',
                fontSize: '13px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Icon name="folder" size={15} />
              <span>{hasActiveFormPayload ? 'Vorgang weiterbearbeiten' : '+ Neuer Vorgang'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                quickAnalysisRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              style={{
                background: softBlueBg,
                color: accentBlue,
                border: `1px solid ${accentBlue}`,
                borderRadius: '8px',
                padding: '9px 14px',
                fontSize: '13px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Icon name="brain" size={15} style={{ color: accentBlue }} />
              <span>Schnell-Analyse</span>
            </button>

            <button
              type="button"
              onClick={goToAktenTab}
              style={{
                background: theme.cardBg,
                color: theme.textMain,
                border: `1px solid ${theme.border}`,
                borderRadius: '8px',
                padding: '9px 14px',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Icon name="cabinet" size={15} style={{ color: theme.accent }} />
              <span>Zur Aktenverwaltung →</span>
            </button>
          </div>
        </section>

        {/* --- SUCH-HINWEIS AUF DER STARTSEITE, WENN OBEN EIN SUCHBEGRIFF AKTIV IST --- */}
        {suchbegriff && suchbegriff.trim() !== '' && (
          <div
            style={{
              padding: '11px 16px',
              borderRadius: '10px',
              background: theme.accentSoft || theme.hintBg,
              border: `1px solid ${theme.accent}`,
              color: theme.textMain,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px',
              fontSize: '13px'
            }}
          >
            <span>
              Aktive Suche: <strong>„{suchbegriff}“</strong> — <strong>{gefilterteAkten.length}</strong> Treffer in der Aktenverwaltung.
            </span>
            <button
              type="button"
              onClick={() => {
                setIsAktenListeOpen(true);
                goToAktenTab();
              }}
              style={{
                background: theme.accent,
                color: btnTextColor,
                border: 'none',
                borderRadius: '6px',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer'
              }}
            >
              Treffer in AKTEN anzeigen →
            </button>
          </div>
        )}

        {/* --- MANDANTENFÄHIGER E-MAIL-POSTEINGANG (STÜCK-FÜR-STÜCK-PRÜFUNG MIT LOKALER KI-SCHWÄRZUNG) --- */}
        <InboundPosteingang
          session={session}
          theme={theme}
          btnTextColor={btnTextColor}
          mandanten={mandanten}
          gegnerListe={gegnerListe}
          showToast={showToast}
          activeInboundEmailId={activeInboundEmailId}
          onImportInboundPayload={handleImportInboundPayload}
        />

        {/* --- KOMPAKTE DOKUMENTEN-ERFASSUNGSLEISTE & SCANNER-HEIMAT (SAAS-CLEAN OHNE JSON-BOX FÜR TESTER/MANDANTEN) --- */}
        <div
          data-help="akten_web_scanner"
          style={{
            ...panelStyle,
            margin: 0,
            padding: '16px 20px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            border: `1px solid ${theme.border}`
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <label style={{ ...labelStyle, color: theme.accent, display: 'flex', alignItems: 'center', gap: '8px', margin: 0, fontSize: '13px' }}>
              <Icon name="file" size={16} /> DOKUMENT HOCHLADEN &amp; AUTOMATISCH ERFASSEN (PDF / MD)
            </label>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setShowScannerSetupBox((prev) => !prev)}
                style={{
                  background: showScannerSetupBox ? theme.inputBg : 'transparent',
                  color: scannerSetupDone ? theme.accent : theme.textMuted,
                  border: `1px dashed ${scannerSetupDone || showScannerSetupBox ? theme.accent : theme.border}`,
                  borderRadius: '6px',
                  padding: '6px 10px',
                  fontSize: '11.5px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px'
                }}
                title="Lokale Scanner-Anbindung einrichten oder verwalten"
              >
                <Icon name={scannerSetupDone ? 'check' : 'folder'} size={13} />
                <span>
                  {showScannerSetupBox
                    ? 'Scanner-Setup schließen'
                    : scannerSetupDone
                      ? 'Scanner eingerichtet'
                      : 'Scanner einrichten'}
                </span>
              </button>

              {hasFullAccess && (
                <button
                  type="button"
                  onClick={() => setShowOwnerJsonBox((prev) => !prev)}
                  style={{
                    background: 'transparent',
                    color: theme.textMuted,
                    border: `1px dashed ${theme.border}`,
                    borderRadius: '6px',
                    padding: '6px 10px',
                    fontSize: '11.5px',
                    fontWeight: 'bold',
                    cursor: 'pointer'
                  }}
                  title="Externen JSON-Import ein-/ausblenden (exklusiv für Vollzugänge)"
                >
                  {showOwnerJsonBox ? 'JSON-Import schließen' : 'JSON-Import'}
                </button>
              )}
            </div>
          </div>

          <input
            id="datei-upload-manuell"
            type="file"
            multiple
            disabled={webScanLaedt}
            onChange={(e) => {
              const chosen = Array.from(e.target.files || []);
              setDateien(chosen);
            }}
            style={{ ...inputStyle, border: `1px dashed ${theme.accent}`, cursor: 'pointer', padding: '10px', fontSize: '13px', transition: 'border-color 0.2s ease' }}
          />

          {dateien.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <span style={{ fontSize: '13px', color: theme.accent, fontWeight: 'bold' }}>
                <Icon name="folder" size={12} /> {dateien.length} Datei(en) gewählt ({dateien.map((d) => d.name).join(', ')})
              </span>
              <button
                type="button"
                disabled={webScanLaedt}
                onClick={async () => {
                  setIsFormOpen(true);
                  await handleWebScannerIngest(dateien);
                  goToAktenTab();
                }}
                style={{
                  background: theme.accent,
                  color: btnTextColor,
                  border: 'none',
                  borderRadius: '6px',
                  padding: '10px 14px',
                  fontSize: '13px',
                  fontWeight: 'bold',
                  cursor: webScanLaedt ? 'wait' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px'
                }}
              >
                <Icon name="brain" size={16} />
                <span>{webScanLaedt ? webScanStatus : 'Dokument per KI auslesen & Akte öffnen'}</span>
              </button>
            </div>
          )}

          {webScanLaedt && dateien.length === 0 && (
            <span style={{ fontSize: '12px', color: theme.accent, fontWeight: 'bold' }}>
              {webScanStatus}
            </span>
          )}

          {/* --- 1-KNOPF LOKALER SCAN-ORDNER-WATCHER (BLEIBT GEMOUNTET, NACH ERSTEINRICHTUNG PER BUTTON AUFKLAPPBAR) --- */}
          <div style={{ display: !scannerSetupDone || showScannerSetupBox ? 'flex' : 'none', flexDirection: 'column', gap: '8px' }}>
            <LocalScannerBridge
              theme={theme}
              btnTextColor={btnTextColor}
              isBusy={webScanLaedt || laedt}
              hasActiveFormPayload={hasActiveFormPayload}
              hasFullAccess={hasFullAccess}
              onDetectedFile={async (pdfFile) => {
                setIsFormOpen(true);
                await handleWebScannerIngest([pdfFile]);
                goToAktenTab();
              }}
              showToast={showToast}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => handleMarkScannerSetupDone(!scannerSetupDone)}
                style={{
                  background: 'transparent',
                  color: theme.textMuted,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px'
                }}
              >
                <Icon name="check" size={12} style={{ color: theme.accent }} />
                <span>
                  {scannerSetupDone
                    ? 'Scanner-Box wieder ausblenden'
                    : 'Scanner-Ersteinrichtung abgeschlossen (ausblenden)'}
                </span>
              </button>
            </div>
          </div>

          {/* --- STUFE 6.4b: SCHNELL-ANALYSE DIREKT AUF DER STARTSEITE (ZENTRALES KI-HIGHLIGHT) --- */}
          <div
            ref={quickAnalysisRef}
            style={{
              marginTop: '6px',
              padding: '16px 18px',
              borderRadius: '10px',
              background: softBlueBg,
              border: `2px solid ${accentBlue}`,
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              textAlign: 'left',
              boxShadow: isDarkMode
                ? '0 6px 20px rgba(0, 0, 0, 0.25)'
                : '0 4px 14px rgba(15, 61, 110, 0.08)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '28px',
                    height: '28px',
                    borderRadius: '7px',
                    background: primaryBlue,
                    color: '#FFFFFF',
                    flexShrink: 0
                  }}
                >
                  <Icon name="brain" size={16} />
                </span>
                <strong style={{ fontSize: '14px', color: accentBlue, letterSpacing: '0.02em' }}>
                  SCHNELL-ANALYSE (SOFORT-EINSCHÄTZUNG)
                </strong>
                <span
                  style={{
                    background: orangeSoftBg,
                    color: orangeAccent,
                    border: `1px solid ${orangeBorder}`,
                    borderRadius: '999px',
                    padding: '2px 9px',
                    fontSize: '10.5px',
                    fontWeight: 800,
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em'
                  }}
                >
                  KI-Highlight
                </span>
              </div>
              <span style={{ fontSize: '12px', color: theme.textMuted, fontWeight: 600 }}>
                Datei auswählen → sofort sehen: abheften, prüfen oder große 4-Stationen-Analyse starten
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <input
                type="file"
                accept=".pdf,.txt,.md"
                disabled={quickLoading}
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setQuickFile(f);
                  setQuickResult(null);
                }}
                style={{
                  ...inputStyle,
                  flex: '1 1 260px',
                  padding: '8px 10px',
                  fontSize: '12.5px',
                  cursor: 'pointer'
                }}
              />
              <button
                type="button"
                disabled={!quickFile || quickLoading}
                onClick={handleRunQuickAnalysis}
                style={{
                  background: quickFile ? primaryBlue : theme.border,
                  color: quickFile ? '#FFFFFF' : theme.textMuted,
                  border: `1px solid ${quickFile ? primaryBlue : theme.border}`,
                  borderRadius: '8px',
                  padding: '9px 16px',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: !quickFile || quickLoading ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  whiteSpace: 'nowrap'
                }}
              >
                <Icon name="brain" size={14} />
                <span>{quickLoading ? 'Analysiere...' : 'Schnell-Analyse starten'}</span>
              </button>
            </div>

            {quickLoading && quickStatus && (
              <div style={{ fontSize: '12px', fontWeight: 700, color: theme.accent }}>
                {quickStatus}
              </div>
            )}

            {quickResult && (
              <div
                style={{
                  padding: '14px 16px',
                  borderRadius: '8px',
                  background: theme.cardBg,
                  border: `1px solid ${quickResult.recommendation.level === 'urgent' ? '#DC2626' : theme.accent}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        background:
                          quickResult.recommendation.level === 'urgent'
                            ? '#DC2626'
                            : quickResult.recommendation.level === 'check'
                              ? theme.complianceAccent
                              : theme.accent,
                        color: '#FFFFFF',
                        padding: '3px 10px',
                        borderRadius: '6px',
                        fontSize: '11.5px',
                        fontWeight: 800
                      }}
                    >
                      {quickResult.recommendation.badge}
                    </span>
                    <strong style={{ fontSize: '13.5px', color: theme.textMain }}>
                      {quickResult.parsed.thema || quickResult.fileName}
                    </strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickResult(null);
                      setQuickFile(null);
                    }}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: theme.textMuted,
                      cursor: 'pointer',
                      fontSize: '12px',
                      fontWeight: 700
                    }}
                  >
                    ✕ Schließen
                  </button>
                </div>

                <div style={{ fontSize: '12.5px', color: theme.textMain, lineHeight: 1.5 }}>
                  {quickResult.recommendation.text}
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: '8px',
                    fontSize: '12px',
                    padding: '10px 12px',
                    borderRadius: '6px',
                    background: theme.inputBg,
                    border: `1px solid ${theme.border}`
                  }}
                >
                  <div>
                    <span style={{ color: theme.textMuted }}>Absender / Kontakt:</span>{' '}
                    <strong style={{ color: theme.textMain }}>{quickResult.parsed.kontakt || quickResult.parsed.gegner_name || '—'}</strong>
                  </div>
                  <div>
                    <span style={{ color: theme.textMuted }}>Aktenzeichen:</span>{' '}
                    <strong style={{ color: theme.textMain }}>{quickResult.parsed.aktenzeichen || '—'}</strong>
                  </div>
                  <div>
                    <span style={{ color: theme.textMuted }}>Frist:</span>{' '}
                    <strong style={{ color: quickResult.parsed.frist_extern ? '#DC2626' : theme.textMain }}>
                      {quickResult.parsed.frist_extern ? formatDatum(quickResult.parsed.frist_extern) : 'Keine erkannt'}
                    </strong>
                  </div>
                  <div>
                    <span style={{ color: theme.textMuted }}>Empfohlene Aktion:</span>{' '}
                    <strong style={{ color: theme.textMain }}>{quickResult.parsed.aktion || 'Prüfen'}</strong>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setIsFormOpen(true);
                      goToAktenTab();
                      handleJsonImport({
                        target: {
                          value: JSON.stringify({
                            ...quickResult.parsed,
                            raw_text: quickResult.rawText
                          })
                        }
                      });
                      if (quickResult.fileObj) setDateien([quickResult.fileObj]);
                    }}
                    style={{
                      background: theme.accent,
                      color: btnTextColor,
                      border: 'none',
                      borderRadius: '6px',
                      padding: '7px 12px',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer'
                    }}
                  >
                    In Akte übernehmen
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveWarRoomDossier({
                        akte_id: null,
                        is_demo_showcase: false,
                        unser_zeichen: quickResult.parsed.unser_zeichen || '',
                        unsere_firma: quickResult.parsed.unsere_firma || '',
                        unser_ansprechpartner: '',
                        unser_fax: '',
                        aktenzeichen: quickResult.parsed.aktenzeichen || '',
                        kontakt: quickResult.parsed.kontakt || quickResult.parsed.gegner_name || '',
                        ansprechpartner: quickResult.parsed.ansprechpartner || '',
                        gegner_fax: quickResult.parsed.gegner_fax || '',
                        gegner_email: quickResult.parsed.gegner_email || '',
                        thema: quickResult.parsed.thema || quickResult.fileName,
                        frist_extern: quickResult.parsed.frist_extern || '',
                        brief_entwurf: quickResult.parsed.brief_entwurf || quickResult.rawText.slice(0, 6000),
                        raw_text: quickResult.rawText,
                        mandanten_snapshot: Array.isArray(mandanten) ? mandanten : [],
                        gegner_snapshot: Array.isArray(gegnerListe) ? gegnerListe : []
                      });
                      setIsWarRoomOpen(true);
                    }}
                    style={{
                      background: theme.cardBg,
                      color: theme.accent,
                      border: `1px solid ${theme.accent}`,
                      borderRadius: '6px',
                      padding: '7px 12px',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer'
                    }}
                  >
                    Durch große 4-Stationen-Analyse laufen lassen
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Einklappbares JSON-Feld exklusiv für Vollzugänge (Jens & Nico) */}
          {hasFullAccess && showOwnerJsonBox && (
            <div
              data-help="akten_magic_import"
              style={{
                marginTop: '4px',
                padding: '12px',
                borderRadius: '8px',
                background: theme.inputBg,
                border: `1px dashed ${theme.accent}`
              }}
            >
              <label style={{ ...labelStyle, color: theme.accent, fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Icon name="folder" size={15} /> DIREKTER JSON-IMPORT (EXKLUSIV FÜR VOLLZUGÄNGE)
              </label>
              <textarea
                id="magic-import"
                value={jsonImport}
                onChange={(e) => {
                  setIsFormOpen(true);
                  handleJsonImport(e);
                  goToAktenTab();
                }}
                placeholder={
                  isPrimaryOwner
                    ? '{"typ": "Eingang", "unser_zeichen": "0001-SBS-Finanzamt", "thema": "..."}'
                    : '{"typ": "Eingang", "unser_zeichen": "0001-UB-Finanzamt", "thema": "..."}'
                }
                style={{
                  ...inputStyle,
                  border: `1px solid ${theme.accent}`,
                  color: theme.textMain,
                  height: '80px',
                  fontFamily: 'monospace',
                  fontSize: '13px'
                }}
              />
            </div>
          )}
        </div>

        {/* --- FRISTEN-, WIEDERVORLAGE- & UST-RADAR (HEIMAT AUF DER TAGES-STARTSEITE) --- */}
        <div ref={alarmsWrapperRef} data-help="akten_alarme_panel" style={{ width: '100%' }}>
          <AktenAlarme
            theme={theme}
            isDarkMode={isDarkMode}
            btnTextColor={btnTextColor}
            akten={akten}
            mandanten={mandanten}
            isAlarmsOpen={isAlarmsOpen}
            setIsAlarmsOpen={setIsAlarmsOpen}
            openMenuId={openMenuId}
            setOpenMenuId={setOpenMenuId}
            handleAlarmKlick={openMaskeWithAlarm}
            ladeVorgangInMaske={openMaskeWithVorgang}
            handleInlineEdit={handleInlineEdit}
            handleTerminVerschieben={handleTerminVerschieben}
            handleNachhaken={openMaskeWithNachhaken}
            formatDatum={formatDatum}
            ladeDaten={ladeDaten}
            showToast={showToast}
          />
        </div>
      </div>

      {/* ========================================================================
          STUFE 6.4b: FOKUSSIERTER ANALYSE-ARBEITSRAUM ('analyse')
          Kein Akten-Listen-Wirrwarr – sauberer, leerer Arbeitsraum mit fester Akten-Auswahl oben
          und direktem Einstieg in die 4-Stationen-Fallanalyse.
         ======================================================================== */}
      {isAnalyseView && (() => {
        const chosenAnalyseAkte =
          (akten || []).find((a) => String(a.id) === String(analyseSelectedAkteId)) || null;
        const chosenAnalyseFrist =
          (chosenAnalyseAkte?.akten_historie || []).find((h) => h.frist_extern)?.frist_extern || '';
        const chosenAnalyseHistCount = (chosenAnalyseAkte?.akten_historie || []).length;

        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', minWidth: 0 }}>
            <section
              style={{
                ...panelStyle,
                display: 'flex',
                flexDirection: 'column',
                gap: '18px',
                textAlign: 'left'
              }}
            >
              {/* Kopfzeile Analyse-Raum */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', paddingBottom: '12px', borderBottom: `1px solid ${theme.border}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: '32px',
                      height: '32px',
                      borderRadius: '8px',
                      background: primaryBlue,
                      color: '#FFFFFF',
                      flexShrink: 0
                    }}
                  >
                    <Icon name="brain" size={18} />
                  </span>
                  <div>
                    <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: theme.textMain }}>
                      4-Stationen-Fallanalyse
                    </h2>
                    <div style={{ fontSize: '12px', color: theme.textMuted, marginTop: '2px' }}>
                      Wähle eine Akte oder starte eine freie Dokumenten-Prüfung im Analyse-Raum.
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={goToStartTab}
                  style={{
                    background: theme.cardBg,
                    color: theme.textMain,
                    border: `1px solid ${theme.border}`,
                    borderRadius: '8px',
                    padding: '7px 12px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  ← Zur Startseite
                </button>
              </div>

              {/* Feste Auswahlzeile: Akte wählen + immer rechts derselbe klare Start-Button */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  flexWrap: 'wrap',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  background: theme.inputBg,
                  border: `1px solid ${theme.border}`
                }}
              >
                <select
                  aria-label="Akte für die 4-Stationen-Fallanalyse auswählen"
                  value={analyseSelectedAkteId}
                  onChange={(e) => setAnalyseSelectedAkteId(e.target.value)}
                  style={{
                    ...inputStyle,
                    flex: '1 1 320px',
                    padding: '10px 12px',
                    fontSize: '13.5px',
                    fontWeight: 600,
                    backgroundColor: theme.cardBg
                  }}
                >
                  <option value="">-- Akte aus Bestand wählen ({offeneAktenCount} offen) --</option>
                  {sortedAktenForDropdown.map((a) => (
                    <option key={a.id} value={a.id}>
                      {getAkteDropdownText(a)}{a.status === 'Erledigt' ? ' [Erledigt]' : ''}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={!chosenAnalyseAkte}
                  onClick={() => {
                    if (chosenAnalyseAkte) openWarRoomFromAkte(chosenAnalyseAkte);
                  }}
                  style={{
                    background: chosenAnalyseAkte ? primaryBlue : theme.border,
                    color: chosenAnalyseAkte ? '#FFFFFF' : theme.textMuted,
                    border: `1px solid ${chosenAnalyseAkte ? primaryBlue : theme.border}`,
                    borderRadius: '8px',
                    padding: '10px 18px',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: chosenAnalyseAkte ? 'pointer' : 'not-allowed',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <Icon name="brain" size={15} />
                  <span>Analyse starten</span>
                </button>
              </div>

              {/* Arbeitsfläche: Entweder gewählte Fall-Vorschau oder ruhiger leerer Analyse-Raum */}
              {chosenAnalyseAkte ? (
                <div
                  style={{
                    padding: '18px 20px',
                    borderRadius: '10px',
                    background: softBlueBg,
                    border: `1.5px solid ${accentBlue}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                    <strong style={{ fontSize: '15px', color: accentBlue }}>
                      {chosenAnalyseAkte.unser_zeichen ? `[${chosenAnalyseAkte.unser_zeichen}] ` : ''}
                      {chosenAnalyseAkte.gegner_name || 'Kontakt'}
                    </strong>
                    <span style={{ fontSize: '12px', fontWeight: 700, color: theme.textMuted }}>
                      {chosenAnalyseHistCount} Vorgänge in der Fallakte
                    </span>
                  </div>

                  <div style={{ fontSize: '13.5px', color: theme.textMain, fontWeight: 600 }}>
                    {chosenAnalyseAkte.thema || 'Ohne Gegenstand'}
                  </div>

                  <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '12.5px', color: theme.textMuted }}>
                    {chosenAnalyseAkte.unsere_firma && (
                      <span>Firma: <strong style={{ color: theme.textMain }}>{chosenAnalyseAkte.unsere_firma}</strong></span>
                    )}
                    {chosenAnalyseAkte.aktenzeichen && (
                      <span>Aktenzeichen: <strong style={{ color: theme.textMain }}>{chosenAnalyseAkte.aktenzeichen}</strong></span>
                    )}
                    {chosenAnalyseFrist && (
                      <span>Frist: <strong style={{ color: '#DC2626' }}>{formatDatum(chosenAnalyseFrist)}</strong></span>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '4px' }}>
                    <button
                      type="button"
                      onClick={() => openWarRoomFromAkte(chosenAnalyseAkte)}
                      style={{
                        background: primaryBlue,
                        color: '#FFFFFF',
                        border: `1px solid ${primaryBlue}`,
                        borderRadius: '8px',
                        padding: '10px 18px',
                        fontSize: '13px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '7px'
                      }}
                    >
                      <Icon name="brain" size={15} />
                      <span>4-Stationen-Analyse jetzt öffnen</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFallakteModalAkteId(chosenAnalyseAkte.id)}
                      style={{
                        background: theme.cardBg,
                        color: theme.textMain,
                        border: `1px solid ${theme.border}`,
                        borderRadius: '8px',
                        padding: '10px 14px',
                        fontSize: '12.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                    >
                      <Icon name="file" size={14} style={{ color: accentBlue }} />
                      <span>Fallakte ansehen</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    padding: '32px 24px',
                    borderRadius: '10px',
                    background: theme.inputBg,
                    border: `1px dashed ${theme.border}`,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    gap: '10px',
                    minHeight: '220px'
                  }}
                >
                  <div
                    style={{
                      width: '44px',
                      height: '44px',
                      borderRadius: '10px',
                      background: softBlueBg,
                      color: accentBlue,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Icon name="brain" size={22} />
                  </div>
                  <strong style={{ fontSize: '15px', color: theme.textMain }}>
                    Analyse-Raum bereit
                  </strong>
                  <p style={{ margin: 0, maxWidth: '480px', fontSize: '13px', color: theme.textMuted, lineHeight: 1.55 }}>
                    Wähle oben eine bestehende Akte aus dem Dropdown, um die 4-Stationen-Fallanalyse (Prüfung, Risiken, Strategie &amp; Entwurf) zu starten – oder öffne direkt einen freien Analysevorgang.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveWarRoomDossier({
                        akte_id: null,
                        is_demo_showcase: false,
                        unser_zeichen: '',
                        unsere_firma: '',
                        unser_ansprechpartner: '',
                        unser_fax: '',
                        aktenzeichen: '',
                        kontakt: '',
                        ansprechpartner: '',
                        gegner_fax: '',
                        gegner_email: '',
                        thema: 'Freie Fallanalyse',
                        frist_extern: '',
                        brief_entwurf: '',
                        raw_text: '',
                        mandanten_snapshot: Array.isArray(mandanten) ? mandanten : [],
                        gegner_snapshot: Array.isArray(gegnerListe) ? gegnerListe : []
                      });
                      setIsWarRoomOpen(true);
                    }}
                    style={{
                      marginTop: '6px',
                      background: theme.cardBg,
                      color: accentBlue,
                      border: `1px solid ${accentBlue}`,
                      borderRadius: '8px',
                      padding: '8px 16px',
                      fontSize: '12.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px'
                    }}
                  >
                    <Icon name="brain" size={14} />
                    <span>Freien Analyse-Raum öffnen</span>
                  </button>
                </div>
              )}
            </section>
          </div>
        );
      })()}

      {/* ========================================================================
          STUFE 6.4a: ENTSCHLACKTE REINE AKTENVERWALTUNG ('akten')
          Ohne Posteingang, ohne Upload-/Scanner-Ballast und ohne Alarm-Block obendrüber.
         ======================================================================== */}
      {isAktenView && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', minWidth: 0 }}>
          {/* --- KOMPAKTE AKTENVERWALTUNGS-KOPFZEILE --- */}
          <div
            data-help="akten_verwaltung_header"
            style={{
              ...panelStyle,
              padding: '14px 18px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <Icon name="cabinet" size={18} style={{ color: theme.accent, flexShrink: 0 }} />
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: theme.textMain }}>
                Aktenverwaltung &amp; Fallbearbeitung
              </h2>
              <span style={{ fontSize: '12px', color: theme.textMuted, fontWeight: 600 }}>
                ({offeneAktenCount} offen)
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {alarmHeaderStats.total > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setIsAlarmsOpen(true);
                    goToStartTab();
                  }}
                  title="Zu den fälligen Fristen & Alarmen auf der Startseite wechseln"
                  style={{
                    background: alarmHeaderStats.acute > 0 ? '#DC2626' : theme.cardBg,
                    color: alarmHeaderStats.acute > 0 ? '#FFFFFF' : theme.complianceAccent,
                    border: alarmHeaderStats.acute > 0 ? '1px solid #DC2626' : `1px solid ${theme.complianceAccent}`,
                    borderRadius: '999px',
                    padding: '5px 11px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px'
                  }}
                >
                  <Icon name="alert" size={13} />
                  <span>
                    {alarmHeaderStats.acute > 0
                      ? `Dringende Termine (${alarmHeaderStats.total})`
                      : `Fristen (${alarmHeaderStats.total})`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={goToStartTab}
                style={{
                  background: theme.cardBg,
                  color: theme.textMain,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '8px',
                  padding: '7px 12px',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Icon name="file" size={14} style={{ color: theme.accent }} />
                <span>Eingang &amp; Scanner</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isFormOpen) {
                    handleCloseFormMaske();
                  } else {
                    setIsFormOpen(true);
                  }
                }}
                style={{
                  background: isFormOpen ? theme.cardBg : theme.accent,
                  color: isFormOpen ? theme.textMain : btnTextColor,
                  border: `1px solid ${isFormOpen ? theme.border : theme.accent}`,
                  borderRadius: '8px',
                  padding: '7px 13px',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Icon name={isFormOpen ? 'x' : 'folder'} size={14} />
                <span>
                  {isFormOpen
                    ? 'Akten-Maske schließen'
                    : hasActiveFormPayload
                      ? 'Vorgang weiterbearbeiten'
                      : '+ Vorgang / Akte manuell öffnen'}
                </span>
              </button>
            </div>
          </div>

          {/* --- AKTEN-ERFASSUNGS- & VERSANDFORMULAR --- */}
          {isFormOpen && (
            <div ref={formWrapperRef} style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px', flexWrap: 'wrap', gap: '8px' }}>
                <span style={{ fontSize: '12px', fontWeight: 800, color: theme.accent, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                  {modus === 'bestehend' && activeAkteObj
                    ? `Aktive Akten-Bearbeitung: [${activeAkteObj.unser_zeichen || '---'}] ${activeAkteObj.gegner_name || ''}`
                    : 'Akten- & Vorgangsbearbeitung geöffnet'}
                </span>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={handleCloseFormMaske}
                    style={{
                      background: theme.cardBg,
                      color: theme.textMuted,
                      border: `1px solid ${theme.border}`,
                      borderRadius: '6px',
                      padding: '4px 10px',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    ✕ Eingabemaske zuklappen
                  </button>
                </div>
              </div>

              {activeFormDuplikatEntry && (
                <div
                  style={{
                    padding: '9px 14px',
                    borderRadius: '8px',
                    background: theme.hintBg,
                    border: `1px solid ${theme.hintBorder}`,
                    color: theme.textMain,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px',
                    textAlign: 'left',
                    fontSize: '12.5px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <Icon name="alert" size={15} style={{ color: theme.complianceAccent, flexShrink: 0 }} />
                    <span>
                      <strong>Historische Doppel-Nummer #{activeFormDuplikatEntry.numStr}:</strong> Parallel existiert{' '}
                      {activeFormDuplikatEntry.schwestern
                        .map((s) => `[${s.unser_zeichen || '---'}] (${s.gegner_name || 'Kontakt'})`)
                        .join(', ')}{' '}
                      – bitte auf Firmenkürzel &amp; Kontakt achten.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const isAlreadyFiltered = duplikatNummerFilter === activeFormDuplikatEntry.numStr;
                      setDuplikatNummerFilter(isAlreadyFiltered ? null : activeFormDuplikatEntry.numStr);
                      setIsAktenListeOpen(true);
                    }}
                    style={{
                      background:
                        duplikatNummerFilter === activeFormDuplikatEntry.numStr ? theme.complianceAccent : theme.cardBg,
                      color:
                        duplikatNummerFilter === activeFormDuplikatEntry.numStr ? '#FFFFFF' : theme.textMain,
                      border: `1px solid ${theme.hintBorder}`,
                      borderRadius: '999px',
                      padding: '3px 10px',
                      fontSize: '11.5px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    {duplikatNummerFilter === activeFormDuplikatEntry.numStr
                      ? `✕ Filter #${activeFormDuplikatEntry.numStr} aufheben`
                      : `#${activeFormDuplikatEntry.numStr} (${activeFormDuplikatEntry.alle.length}x) in Liste vergleichen`}
                  </button>
                </div>
              )}

              <AktenFormular
                theme={theme}
                btnTextColor={btnTextColor}
                inputStyle={inputStyle}
                labelStyle={labelStyle}
                h4StyleAkten={h4StyleAkten}
                quickBtnStyle={quickBtnStyle}
                modus={modus}
                setModus={setModus}
                selectedAkteId={selectedAkteId}
                handleAkteAuswahl={handleAkteAuswahl}
                sortedAktenForDropdown={sortedAktenForDropdown}
                getAkteDropdownText={getAkteDropdownText}
                unserZeichen={unserZeichen}
                setUnserZeichen={setUnserZeichen}
                thema={thema}
                setThema={setThema}
                aktenzeichen={aktenzeichen}
                setAktenzeichen={setAktenzeichen}
                gegnerListe={gegnerListe}
                handleGegnerAuswahl={handleGegnerAuswahl}
                gegnerName={gegnerName}
                setGegnerName={setGegnerName}
                gegnerAnsprechpartner={gegnerAnsprechpartner}
                setGegnerAnsprechpartner={setGegnerAnsprechpartner}
                gegnerTelefon={gegnerTelefon}
                setGegnerTelefon={setGegnerTelefon}
                gegnerFax={gegnerFax}
                setGegnerFax={setGegnerFax}
                gegnerEmail={gegnerEmail}
                setGegnerEmail={setGegnerEmail}
                mandanten={mandanten}
                handleTresorAuswahl={handleTresorAuswahl}
                unsereFirma={unsereFirma}
                setUnsereFirma={setUnsereFirma}
                unserAnsprechpartner={unserAnsprechpartner}
                setUnserAnsprechpartner={setUnserAnsprechpartner}
                unserEmail={unserEmail}
                setUnserEmail={setUnserEmail}
                unserTelefon={unserTelefon}
                setUnserTelefon={setUnserTelefon}
                typ={typ}
                setTyp={setTyp}
                datum={datum}
                setDatum={setDatum}
                aktion={aktion}
                setAktion={setAktion}
                activeAkteObj={activeAkteObj}
                bezugId={bezugId}
                setBezugId={setBezugId}
                formatDatum={formatDatum}
                fristExtern={fristExtern}
                setFristExtern={setFristExtern}
                handleFristChange={handleFristChange}
                wiedervorlage={wiedervorlage}
                setWiedervorlage={setWiedervorlage}
                handleWVChange={handleWVChange}
                setzeWV={setzeWV}
                clearOldFristen={clearOldFristen}
                setClearOldFristen={setClearOldFristen}
                faxZhd={faxZhd}
                setFaxZhd={setFaxZhd}
                setShowVersandHistorie={setShowVersandHistorie}
                handleResendVersand={handleResendVersand}
                setActiveWarRoomDossier={setActiveWarRoomDossier}
                setIsWarRoomOpen={setIsWarRoomOpen}
                onOpenFallakte={(akteId) => setFallakteModalAkteId(akteId)}
                emailAnhaenge={emailAnhaenge}
                setEmailAnhaenge={setEmailAnhaenge}
                briefEntwurf={briefEntwurf}
                setBriefEntwurf={setBriefEntwurf}
                versandPdfUrl={versandPdfUrl}
                laedt={laedt}
                handleSpeichernCheck={handleSpeichernCheck}
                gegnerPrompt={gegnerPrompt}
                handleGegnerPromptAccept={handleGegnerPromptAccept}
                setGegnerPrompt={setGegnerPrompt}
                tresorPrompt={tresorPrompt}
                handleTresorPromptAccept={handleTresorPromptAccept}
                setTresorPrompt={setTresorPrompt}
                formatRufnummer={formatRufnummer}
                rawText={rawText}
                dateien={dateien}
                setDateien={setDateien}
                showUploadReminder={showUploadReminder}
                setShowUploadReminder={setShowUploadReminder}
                showTriageModal={showTriageModal}
                setShowTriageModal={setShowTriageModal}
                triageWvDate={triageWvDate}
                setTriageWvDate={setTriageWvDate}
                session={session}
                ladeDaten={ladeDaten}
                showToast={showToast}
              />
            </div>
          )}

          {/* --- AKTEN-ÜBERSICHT & SHOWCASE-MUSTERAKTEN --- */}
          <div data-help="akten_liste_overview" style={{ width: '100%' }}>
            {(isAktenListeOpen || Boolean(duplikatNummerFilter)) && listeRelevanteDuplikatNummern.length > 0 && (
              <div
                style={{
                  marginTop: '8px',
                  marginBottom: '-12px',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  background: theme.hintBg,
                  border: `1px solid ${theme.hintBorder}`,
                  color: theme.textMain,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '10px',
                  textAlign: 'left',
                  fontSize: '12.5px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <Icon name="alert" size={15} style={{ color: theme.complianceAccent, flexShrink: 0 }} />
                  <span>
                    <strong>Hinweis zu dieser Führungsnummer:</strong> Für diese Alt-Nummer existiert ein zweiter Vorgang – bitte auf Firmenkürzel &amp; Kontakt achten:
                  </span>
                  {listeRelevanteDuplikatNummern.map(([numStr, gruppe]) => {
                    const isSelected = duplikatNummerFilter === numStr;
                    return (
                      <button
                        key={numStr}
                        type="button"
                        onClick={() => setDuplikatNummerFilter(isSelected ? null : numStr)}
                        title={gruppe.map((g) => `${g.unser_zeichen} (${g.gegner_name || '-'})`).join(' | ')}
                        style={{
                          background: isSelected ? theme.complianceAccent : theme.cardBg,
                          color: isSelected ? '#FFFFFF' : theme.textMain,
                          border: `1px solid ${theme.hintBorder}`,
                          borderRadius: '999px',
                          padding: '3px 10px',
                          fontSize: '12px',
                          fontWeight: 'bold',
                          cursor: 'pointer'
                        }}
                      >
                        #{numStr} ({gruppe.length}x)
                      </button>
                    );
                  })}
                </div>

                {duplikatNummerFilter && (
                  <button
                    type="button"
                    onClick={() => setDuplikatNummerFilter(null)}
                    style={{
                      background: theme.cardBg,
                      color: theme.textMain,
                      border: `1px solid ${theme.border}`,
                      borderRadius: '6px',
                      padding: '4px 10px',
                      fontSize: '12px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    ✕ Filter #{duplikatNummerFilter} aufheben
                  </button>
                )}
              </div>
            )}

            <AktenListe
              theme={theme}
              isDarkMode={isDarkMode}
              btnTextColor={btnTextColor}
              inputStyle={inputStyle}
              inlineInputStyle={inlineInputStyle}
              zeigeErledigte={zeigeErledigte}
              setZeigeErledigte={setZeigeErledigte}
              gefilterteAkten={gefilterteAkten}
              aufgeklappteAkten={aufgeklappteAkten}
              toggleAkte={toggleAkte}
              fokussierteAkteId={fokussierteAkteId}
              fokussierterHistId={fokussierterHistId}
              toggleAkteStatus={toggleAkteStatus}
              handleAkteStammdatenEdit={handleAkteStammdatenEdit}
              loescheAkte={loescheAkte}
              druckeAkte={druckeAkte}
              onOpenFallakte={(akteId) => setFallakteModalAkteId(akteId)}
              mergeSourceId={mergeSourceId}
              setMergeSourceId={setMergeSourceId}
              mergeTargetId={mergeTargetId}
              setMergeTargetId={setMergeTargetId}
              mergeAkte={mergeAkte}
              sortedAktenForDropdown={sortedAktenForDropdown}
              getAkteDropdownText={getAkteDropdownText}
              handleInlineEdit={handleInlineEdit}
              ladeVorgangInMaske={openMaskeWithVorgang}
              loescheHistorieEintrag={loescheHistorieEintrag}
              loescheDateiAusHistorie={loescheDateiAusHistorie}
              handleNachtragUploadAkte={handleNachtragUploadAkte}
              uploadingHistId={uploadingHistId}
              formatDatum={formatDatum}
              isAktenListeOpen={isAktenListeOpen}
              setIsAktenListeOpen={setIsAktenListeOpen}
            />
          </div>
        </div>
      )}

      <MegaLegalModal
        isOpen={isWarRoomOpen}
        onClose={() => setIsWarRoomOpen(false)}
        dossier={activeWarRoomDossier}
        theme={theme}
        onApplySchriftsatz={(ausgangsJson) => {
          setIsFormOpen(true);
          goToAktenTab();
          if (activeWarRoomDossier && activeWarRoomDossier.akte_id) {
            setModus('bestehend');
            setSelectedAkteId(activeWarRoomDossier.akte_id);
          }

          if (ausgangsJson.brief_entwurf) setBriefEntwurf(ausgangsJson.brief_entwurf);

          const isInvalid = (val) =>
            !val ||
            val.toLowerCase().includes('erforderlich') ||
            val.toLowerCase().includes('bescheid') ||
            val.toLowerCase().includes('unbekannt');

          if (ausgangsJson.thema && !isInvalid(ausgangsJson.thema) && !thema) setThema(ausgangsJson.thema);
          if (ausgangsJson.aktenzeichen && !isInvalid(ausgangsJson.aktenzeichen) && !aktenzeichen) {
            setAktenzeichen(ausgangsJson.aktenzeichen);
          }

          if (ausgangsJson.ansprechpartner && !isInvalid(ausgangsJson.ansprechpartner)) {
            setGegnerAnsprechpartner(ausgangsJson.ansprechpartner);
            setFaxZhd(ausgangsJson.ansprechpartner);
          }
          if (ausgangsJson.gegner_fax && !isInvalid(ausgangsJson.gegner_fax)) {
            setGegnerFax(formatRufnummer(ausgangsJson.gegner_fax));
          }
          if (ausgangsJson.gegner_email && !isInvalid(ausgangsJson.gegner_email)) {
            setGegnerEmail(ausgangsJson.gegner_email);
          }

          setTyp(ausgangsJson.typ || 'Ausgang');

          if (ausgangsJson.aktion) setAktion(ausgangsJson.aktion);

          const parsedWv = normalizeDateForInput(
            ausgangsJson.wiedervorlage || ausgangsJson.wv_intern || ausgangsJson.frist_extern || ''
          );
          if (parsedWv) {
            handleWVChange(parsedWv);
          }

          showToast('Entwurf übernommen! Akten-Maske geöffnet.', 'success');
        }}
      />
    </div>
  );
}
