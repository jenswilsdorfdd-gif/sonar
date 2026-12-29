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

function isUnterakteRecord(akte) {
  if (!akte) return false;
  return Boolean(akte.parent_akte_id) || /-[uU]\d{1,4}$/.test(String(akte.unser_zeichen || '').trim());
}

export default function AktenCockpit({
  session,
  theme,
  akten,
  mandanten,
  gegnerListe,
  ladeDaten,
  showToast,
  suchbegriff,
  mailSearchQuery = '',
  onClearMailSearch,
  focusMailId = null,
  globalUrlText,
  setGlobalUrlText,
  viewMode = 'akten',
  setActiveTab,
  activeStartPanel = null,
  setActiveStartPanel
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

  // Stufe 1.2f: Unterakten-Verknüpfung (parent_akte_id) & 3-Wege-Streitgegenstands-Weiche (-U01)
  const [parentAkteId, setParentAkteId] = useState(null);
  const [subakteWeichePrompt, setSubakteWeichePrompt] = useState(null);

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
  const [isAktenListeOpen, setIsAktenListeOpen] = useState(true);

  // --- STUFE 6.5a: EXKLUSIV-TOGGLE FÜR STARTSEITE ('scanner' | 'posteingang' | 'fristen' | 'schnellanalyse' | null) ---
  const [localStartPanel, setLocalStartPanel] = useState(null);
  const effectiveStartPanel =
    typeof setActiveStartPanel === 'function' ? activeStartPanel : localStartPanel;
  const setStartPanel = (nextVal) => {
    if (typeof setActiveStartPanel === 'function' ) {
      setActiveStartPanel(nextVal);
    } else {
      setLocalStartPanel(nextVal);
    }
  };
  const toggleStartPanel = (panelKey) => {
    setStartPanel((prev) => (prev === panelKey ? null : panelKey));
  };
  const [inboundBadgeCounts, setInboundBadgeCounts] = useState({ openTotal: 0, unreadNeu: 0 });

  const [isWarRoomOpen, setIsWarRoomOpen] = useState(false);
  const [activeWarRoomDossier, setActiveWarRoomDossier] = useState(null);
  const [fallakteModalAkteId, setFallakteModalAkteId] = useState(null);
  const [duplikatNummerFilter, setDuplikatNummerFilter] = useState(null);

  // --- KOMPAKT-STARTANSICHT: EINGABEMASKE STANDARDMÄSSIG ZUGEKLAPPT & JSON-BOX NUR FÜR OWNER AUF ABRUF ---
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [showOwnerJsonBox, setShowOwnerJsonBox] = useState(false);

  const [quickFile, setQuickFile] = useState(null);
  const [quickLoading, setQuickLoading] = useState(false);
  const [quickStatus, setQuickStatus] = useState('');
  const [quickResult, setQuickResult] = useState(null);
  const [quickCreatingAkte, setQuickCreatingAkte] = useState(false);
  const [analyseDirectFile, setAnalyseDirectFile] = useState(null);
  const [analyseDirectLoading, setAnalyseDirectLoading] = useState(false);
  const [analyseDirectStatus, setAnalyseDirectStatus] = useState('');

  // Prüft vor dem Anlegen einer Akte zuverlässig, ob bereits eine passende Bestandsakte existiert (AZ, unser Zeichen oder Gegner+Firma)
  const findMatchingExistingAkte = (parsedObj) => {
    if (!parsedObj || !Array.isArray(akten) || akten.length === 0) return null;
    const realAkten = akten.filter((a) => !a?.is_demo_showcase);
    if (realAkten.length === 0) return null;

    const norm = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, '');
    const normWords = (v) =>
      String(v || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9äöüß\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const pUnserZeichen = norm(parsedObj.unser_zeichen);
    const pAz = norm(parsedObj.aktenzeichen);
    const pKontakt = normWords(parsedObj.kontakt || parsedObj.gegner_name);
    const pFirma = normWords(parsedObj.unsere_firma);

    // 1. Treffer über exaktes eigenes Aktenzeichen
    if (pUnserZeichen.length >= 4) {
      const hit = realAkten.find((a) => norm(a.unser_zeichen) === pUnserZeichen);
      if (hit) return hit;
    }

    // 2. Treffer über externes Aktenzeichen / Geschäftszeichen der Gegenseite
    if (pAz.length >= 4) {
      const hit =
        realAkten.find((a) => norm(a.aktenzeichen) === pAz) ||
        realAkten.find((a) => {
          const aAz = norm(a.aktenzeichen);
          return aAz.length >= 4 && (aAz.includes(pAz) || pAz.includes(aAz));
        });
      if (hit) return hit;
    }

    // 3. Treffer über bestehenden Gegner/Absender (offene Akten bevorzugt) + optional passende eigene Firma
    if (pKontakt.length >= 5) {
      const contactTokens = pKontakt
        .split(' ')
        .filter((w) => w.length >= 4 && !['gmbh', 'haftungsbeschränkt', 'rechtsanwälte', 'kanzlei', 'stadt', 'amt'].includes(w));

      const openFirst = [...realAkten].sort((a, b) => {
        const aOpen = a.status !== 'Erledigt' ? 0 : 1;
        const bOpen = b.status !== 'Erledigt' ? 0 : 1;
        if (aOpen !== bOpen) return aOpen - bOpen;
        return new Date(b.created_at || 0) - new Date(a.created_at || 0);
      });

      const hit = openFirst.find((a) => {
        const aKontakt = normWords(a.gegner_name);
        if (!aKontakt || aKontakt.length < 4) return false;
        const kontaktMatches =
          aKontakt === pKontakt ||
          aKontakt.includes(pKontakt) ||
          pKontakt.includes(aKontakt) ||
          (contactTokens.length > 0 && contactTokens.some((t) => aKontakt.includes(t)));
        if (!kontaktMatches) return false;

        if (pFirma.length >= 3 && a.unsere_firma) {
          const aFirma = normWords(a.unsere_firma);
          if (aFirma && !(aFirma.includes(pFirma) || pFirma.includes(aFirma))) {
            return false;
          }
        }
        return true;
      });
      if (hit) return hit;
    }

    return null;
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

      const matchedAkte = findMatchingExistingAkte(parsed);
      const akteActionLabel = matchedAkte
        ? `Zu Akte [${matchedAkte.unser_zeichen || 'Bestand'}] hinzufügen & Tiefenprüfung`
        : 'Neue Akte anlegen & Tiefenprüfung';

      const recommendation = isUrgent
        ? {
            level: 'urgent',
            headline: matchedAkte
              ? `WAS TUN? Sofort handeln – zu Akte [${matchedAkte.unser_zeichen || 'Bestand'}] zuordnen & direkt prüfen`
              : 'WAS TUN? Sofort handeln – neue Akte anlegen & direkt in die Tiefenprüfung geben',
            text: hasFrist
              ? `Frist erkannt (${formatDatum(parsed.frist_extern)}). Klicken Sie unten auf „${akteActionLabel}“ – die 4 Handlungswege starten sofort ohne weitere Rückfrage.`
              : `Förmliches oder risikorelevantes Schreiben erkannt. Klicken Sie unten auf „${akteActionLabel}“ für eine sofortige Ausarbeitung.`
          }
        : isRoutine
          ? {
              level: 'routine',
              headline: matchedAkte
                ? `WAS TUN? Routine-Schreiben – einfach zu Akte [${matchedAkte.unser_zeichen || 'Bestand'}] ablegen`
                : 'WAS TUN? Routine-Schreiben – einfach ablegen',
              text: 'Kein Handlungs- oder Fristdruck erkannt. Einfach sauber wegsortieren.'
            }
          : {
              level: 'check',
              headline: matchedAkte
                ? `WAS TUN? Zu Akte [${matchedAkte.unser_zeichen || 'Bestand'}] mit Wiedervorlage ablegen oder prüfen`
                : 'WAS TUN? Auf Wiedervorlage legen oder gezielt prüfen',
              text: 'Enthält prüfenswerte Punkte ohne akute Frist. Mit Wiedervorlage sichern oder bei Bedarf direkt in die Tiefenprüfung geben.'
            };

      setQuickResult({
        fileName: fName,
        fileObj: quickFile,
        parsed,
        rawText: fullRawText,
        matchedAkte,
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

  // Ordnet das Dokument vor einer Tiefenprüfung automatisch einer erkannten Bestandsakte zu ODER legt eine neue Akte an
  // (inkl. Storage-Upload + .md-Zwilling fürs Akten-Radar) und öffnet direkt die 4-Stationen-Analyse mit sauberer akte_id
  const createAkteAndOpenDeepAnalysis = async ({ parsed, rawTextVal, fileObj, fileNameVal, existingAkte = null }) => {
    if (!session?.user?.id) {
      showToast('Bitte zuerst anmelden.', 'error');
      return;
    }

    const uid = session.user.id;
    const defaultMandant =
      (Array.isArray(mandanten) && mandanten.length > 0
        ? mandanten.find((m) => String(m?.compliance_profile?.rechtsform || '').toLowerCase() !== 'privat') || mandanten[0]
        : null);

    const matchedExisting = existingAkte || findMatchingExistingAkte(parsed);

    const firmaName = String(
      matchedExisting?.unsere_firma || parsed?.unsere_firma || defaultMandant?.firmenname || 'Meine Firma'
    ).trim();
    const kontaktName = String(
      matchedExisting?.gegner_name || parsed?.kontakt || parsed?.gegner_name || 'Unbekannter Absender'
    ).trim();
    const themaVal = String(parsed?.thema || matchedExisting?.thema || fileNameVal || 'Dokumentenprüfung').trim();
    const azVal = String(parsed?.aktenzeichen || matchedExisting?.aktenzeichen || '').trim();
    const fristVal = normalizeDateForInput(parsed?.frist_extern || '');

    // Datei (falls vorhanden) + .md-Volltext-Zwilling direkt in Storage hochladen
    let uploadedDocUrl = null;
    if (fileObj) {
      try {
        const safeName = String(fileObj.name || 'dokument.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
        const storagePath = `quick_${Date.now()}_${safeName}`;
        const { error: upErr } = await supabase.storage.from('dokumente').upload(storagePath, fileObj, { upsert: true });
        if (!upErr) {
          const { data: pub } = supabase.storage.from('dokumente').getPublicUrl(storagePath);
          if (pub?.publicUrl) uploadedDocUrl = pub.publicUrl;

          // Parallel den .md-Zwilling ablegen, damit SONAR AKTEN-RADAR sofort seitenindexieren kann
          const cleanRaw = String(rawTextVal || '').trim();
          if (cleanRaw.length >= 25 && /\.pdf$/i.test(storagePath)) {
            const mdPath = storagePath.replace(/\.pdf$/i, '.md');
            const mdBlob = new Blob([cleanRaw], { type: 'text/markdown;charset=utf-8' });
            await supabase.storage.from('dokumente').upload(mdPath, mdBlob, { upsert: true }).catch(() => {});
          }
        }
      } catch (_upEx) {}
    }

    let targetAkteId = matchedExisting?.id || null;
    let zeichenVal = String(matchedExisting?.unser_zeichen || parsed?.unser_zeichen || '').trim();

    if (!targetAkteId) {
      // Neues Aktenzeichen generieren, falls nicht vorhanden
      if (!zeichenVal) {
        const isBamFirma =
          /\bbam\b/i.test(firmaName) || (/market/i.test(firmaName) && /(brand|brenn)/i.test(firmaName));
        const mPrefix = (isBamFirma ? 'BAM' : generateMandantPrefix(firmaName, isPrimaryOwner)).toUpperCase();
        const gPrefix = kontaktName.split(' ')[0].replace(/[^a-zA-ZäöüÄÖÜß0-9]/g, '') || 'Kontakt';
        let maxNum = 0;
        (akten || []).forEach((a) => {
          if (a.is_demo_showcase) return;
          const n = parseAktenNummer(a.unser_zeichen);
          if (n !== null && n > maxNum) maxNum = n;
        });
        zeichenVal = `${String(maxNum + 1).padStart(4, '0')}-${mPrefix}-${gPrefix}`;
      }

      const { data: insertedAkte, error: akteErr } = await supabase
        .from('akten')
        .insert([
          {
            user_id: uid,
            unser_zeichen: zeichenVal,
            unsere_firma: firmaName,
            unser_ansprechpartner: defaultMandant?.ansprechpartner || null,
            gegner_name: kontaktName,
            gegner_ansprechpartner: parsed?.ansprechpartner || null,
            gegner_email: parsed?.gegner_email || null,
            aktenzeichen: azVal || null,
            thema: themaVal,
            status: 'Offen'
          }
        ])
        .select()
        .single();

      if (akteErr || !insertedAkte) {
        throw new Error(akteErr?.message || 'Akte konnte vor der Analyse nicht angelegt werden.');
      }
      targetAkteId = insertedAkte.id;
    } else {
      // Bei neuem Eingang zu einer Bestandsakte: Status wieder auf Offen setzen und alten Chat-Cache für die frische Analyse leeren
      await supabase
        .from('akten')
        .update({ status: 'Offen', war_room_chat: null })
        .eq('id', targetAkteId);
    }

    const histPayload = {
      user_id: uid,
      akte_id: targetAkteId,
      datum: normalizeDateForInput(parsed?.datum || '') || new Date().toISOString().split('T')[0],
      typ: 'Eingang',
      kanal: 'Upload / Schnell-Analyse',
      aktion: parsed?.aktion || 'Tiefenprüfung gestartet',
      frist_extern: fristVal || null,
      wiedervorlage: fristVal ? null : new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0],
      brief_entwurf: parsed?.brief_entwurf || String(rawTextVal || '').slice(0, 6000),
      dokument_url: uploadedDocUrl
    };

    const { error: histErr } = await supabase.from('akten_historie').insert([histPayload]);
    if (histErr) {
      console.warn('Hinweis bei automatischem Historie-Eintrag:', histErr);
    }

    if (typeof ladeDaten === 'function') {
      await ladeDaten();
    }

    showToast(
      matchedExisting
        ? `Dokument zu Akte [${zeichenVal}] hinzugefügt – starte 4-Stationen-Analyse...`
        : `Neue Akte [${zeichenVal}] angelegt – starte 4-Stationen-Analyse...`,
      'success'
    );

    setActiveWarRoomDossier({
      akte_id: targetAkteId,
      parent_akte_id: matchedExisting?.parent_akte_id || null,
      auto_start_analysis: true,
      is_demo_showcase: false,
      unser_zeichen: zeichenVal,
      unsere_firma: firmaName,
      unser_ansprechpartner: matchedExisting?.unser_ansprechpartner || defaultMandant?.ansprechpartner || '',
      unser_fax: defaultMandant?.fax || '',
      aktenzeichen: azVal,
      kontakt: kontaktName,
      ansprechpartner: parsed?.ansprechpartner || matchedExisting?.gegner_ansprechpartner || '',
      gegner_fax: parsed?.gegner_fax || '',
      gegner_email: parsed?.gegner_email || matchedExisting?.gegner_email || '',
      thema: themaVal,
      frist_extern: fristVal,
      brief_entwurf: parsed?.brief_entwurf || String(rawTextVal || '').slice(0, 6000),
      raw_text: String(rawTextVal || ''),
      mandanten_snapshot: Array.isArray(mandanten) ? mandanten : [],
      gegner_snapshot: Array.isArray(gegnerListe) ? gegnerListe : []
    });
    setIsWarRoomOpen(true);
  };

  // Direkter Dokumenten-Start im Reiter ANALYSE (legt automatisch die Akte an & öffnet sofort die Tiefenprüfung)
  const handleDirectAnalyseUploadAndStart = async () => {
    if (!analyseDirectFile || analyseDirectLoading) return;
    const gateCheck = checkPrivacyGateForScanner(mandanten);
    if (!gateCheck.allowed) {
      window.alert(gateCheck.reason);
      showToast('Bitte hinterlege zuerst deine eigenen Stammdaten unter „MEINE FIRMA“.', 'warning');
      return;
    }

    setAnalyseDirectLoading(true);
    setAnalyseDirectStatus('1/3 Lese Dokument lokal aus...');
    try {
      const fName = String(analyseDirectFile.name || 'dokument.pdf');
      const isPdf = fName.toLowerCase().endsWith('.pdf') || String(analyseDirectFile.type || '').includes('pdf');
      let extractedText = '';
      let pdfBase64 = null;

      if (isPdf) {
        try {
          extractedText = (await extractTextFromPDF(analyseDirectFile)) || '';
        } catch (_pdfErr) {}
        const cleanLen = extractedText.replace(/--- Seite \d+ ---/g, '').trim().length;
        if (cleanLen < 50) {
          const allowVision = window.confirm(
            'DATENSCHUTZ-HINWEIS (Bild-PDF erkannt):\n\n' +
              `Die Datei „${fName}“ enthält keine digitale Textschicht. Soll für die Tiefenanalyse die Cloud-Texterkennung (OCR) genutzt werden?`
          );
          if (!allowVision) {
            setAnalyseDirectLoading(false);
            setAnalyseDirectStatus('');
            return;
          }
          pdfBase64 = await fileToBase64(analyseDirectFile);
        }
      } else {
        extractedText = await analyseDirectFile.text();
      }

      const privacySession = createPrivacySession({ mandanten, gegnerListe });
      const maskedExcerpt = privacySession.maskText(extractedText.substring(0, 14000));
      const textForAi = `${PRIVACY_TOKEN_AI_INSTRUCTION}\n${maskedExcerpt}`;

      setAnalyseDirectStatus('2/3 Erfasse Stammdaten & lege Akte automatisch an...');
      const { data: triageRes, error: triageErr } = await supabase.functions.invoke('sonar-ai-triage', {
        body: {
          mode: 'ingestion',
          text: textForAi,
          pdf_base64: pdfBase64 || undefined
        }
      });
      if (triageErr) throw new Error(triageErr.message || 'Dokument-Auslesung fehlgeschlagen');

      const rawReply = triageRes?.reply || triageRes;
      let parsed = null;
      if (typeof rawReply === 'object' && rawReply !== null) {
        parsed = rawReply;
      } else {
        const match = String(rawReply || '').match(/\{[\s\S]*\}/);
        if (match) parsed = JSON.parse(match[0]);
      }
      if (!parsed || typeof parsed !== 'object') {
        parsed = { thema: fName };
      }
      parsed = privacySession.unmaskDeep(parsed);
      const ocrText = parsed.extracted_ocr_text || '';
      const fullRawText = ocrText && !extractedText.trim() ? ocrText : extractedText;

      setAnalyseDirectStatus('3/3 Akte anlegen & 4-Stationen-Analyse öffnen...');
      await createAkteAndOpenDeepAnalysis({
        parsed,
        rawTextVal: fullRawText,
        fileObj: analyseDirectFile,
        fileNameVal: fName
      });
      setAnalyseDirectFile(null);
    } catch (err) {
      showToast('Fehler beim Start der Tiefenanalyse: ' + (err?.message || err), 'error');
    } finally {
      setAnalyseDirectLoading(false);
      setAnalyseDirectStatus('');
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
    parentAkteId ||
    subakteWeichePrompt ||
    unserZeichen.trim() ||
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

  // Automatische Aktenzeichen-Generierung für neue Hauptakten (überschreibt NIEMALS ein aktives -U01-Unterakten-Zeichen)
  useEffect(() => {
    if (modus === 'neu' && !parentAkteId && unsereFirma && gegnerName) {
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
        if (/-[uU]\d{1,4}$/.test(String(prev || '').trim())) {
          return prev;
        }
        if (!prev || prev === autoGenRef.current) {
          autoGenRef.current = newZeichen;
          return newZeichen;
        }
        return prev;
      });
    }
  }, [unsereFirma, gegnerName, modus, parentAkteId, akten, isPrimaryOwner]);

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
    setGegnerPrompt,
    setParentAkteId,
    setSubakteWeichePrompt,
    setClearOldFristen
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
    splitHistorieIntoUnterakte,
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
    autoGenRef,
    parentAkteId,
    setParentAkteId,
    setSubakteWeichePrompt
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
    setParentAkteId(null);
    setSubakteWeichePrompt(null);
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
    setClearOldFristen(true);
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

  // Garantiert vor dem Öffnen des War-Rooms aus dem Formular, dass ein noch ungespeicherter Scan/Eingang
  // (auch bei gewählter Unterakte -U01!) zuerst verlustfrei im Akteneingang (DB + Storage + Fallakte) gesichert wird.
  const pendingFormWarRoomDossierRef = useRef(null);

  const handlePrepareWarRoomDossierFromForm = (dossierObj) => {
    pendingFormWarRoomDossierRef.current = dossierObj;
    setActiveWarRoomDossier(dossierObj);
  };

  const handleOpenWarRoomFromForm = async (shouldOpen) => {
    if (!shouldOpen) {
      setIsWarRoomOpen(false);
      return;
    }

    const baseDossier = pendingFormWarRoomDossierRef.current || activeWarRoomDossier;
    const hasUnsavedIncomingScan = Boolean(
      typ === 'Eingang' &&
      !bezugId &&
      (
        (Array.isArray(dateien) && dateien.length > 0) ||
        Boolean(versandPdfUrl) ||
        ((modus === 'neu' || !selectedAkteId) && Boolean(thema.trim() || briefEntwurf.trim() || rawText.trim()))
      )
    );

    if (hasUnsavedIncomingScan && typeof speichereEintragLogik === 'function') {
      try {
        const saved = await speichereEintragLogik({
          overrideTyp: 'Eingang',
          preventWarRoom: true,
          deferReset: true
        });

        if (!saved || !saved.akteId) {
          setLaedt(false);
          return;
        }

        setModus('bestehend');
        setSelectedAkteId(saved.akteId);
        setParentAkteId(null);
        setSubakteWeichePrompt(null);
        if (saved.historieId) {
          setBezugId(saved.historieId);
        }
        // Gesicherten Eingangs-Scan aus den Zwischen-States entfernen, damit er später nie fälschlich als Ausgangs-PDF auftaucht
        setDateien([]);
        setVersandPdfUrl('');

        if (typeof ladeDaten === 'function') {
          await ladeDaten();
        }
        setLaedt(false);

        if (baseDossier && typeof baseDossier === 'object') {
          const enrichedDossier = {
            ...baseDossier,
            akte_id: saved.akteId,
            unser_zeichen: unserZeichen || baseDossier.unser_zeichen || ''
          };
          pendingFormWarRoomDossierRef.current = enrichedDossier;
          setActiveWarRoomDossier(enrichedDossier);
        }
      } catch (saveBeforeWarRoomErr) {
        console.error('Fehler beim automatischen Sichern des Akteneingangs vor War-Room:', saveBeforeWarRoomErr);
        setLaedt(false);
        showToast(
          'Eingang konnte vor dem War-Room-Start nicht automatisch gesichert werden: ' +
            (saveBeforeWarRoomErr?.message || saveBeforeWarRoomErr),
          'error'
        );
        return;
      }
    }

    setIsWarRoomOpen(true);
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
      parent_akte_id: targetAkte.parent_akte_id || null,
      auto_start_analysis: false,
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

  // Doppelte Alt-Aktennummern ermitteln (Unterakten -U01 teilen sich regulär die Stammnummer und gelten NICHT als Alt-Duplikat!)
  const aktenNummernGruppen = {};
  akten.forEach((a) => {
    if (a.is_demo_showcase || isUnterakteRecord(a)) return;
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
      // Innerhalb derselben Stammnummer (z. B. 0002): Stammakte zuerst, danach -U01, -U02 ...
      const aSub = isUnterakteRecord(a) ? 1 : 0;
      const bSub = isUnterakteRecord(b) ? 1 : 0;
      if (aSub !== bSub) return aSub - bSub;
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
        if (akte.is_demo_showcase || isUnterakteRecord(akte)) return false;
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
    `${isUnterakteRecord(akte) ? '↳ ' : ''}${akte.unser_zeichen ? `[${akte.unser_zeichen}]` : '[---]'} ${
      akte.gegner_name || 'Unbekannter Kontakt'
    } | ${akte.thema || 'Ohne Gegenstand'}`;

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

  // Strikt kontextbezogener Zwillings-Hinweis (Checkliste 1.4c – ignoriert reguläre -U01-Unterakten):
  const activeFormDuplikatEntry = (() => {
    if (
      !isFormOpen ||
      modus !== 'bestehend' ||
      !activeAkteObj ||
      activeAkteObj.is_demo_showcase ||
      isUnterakteRecord(activeAkteObj)
    ) {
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
          STUFE 6.5a: CLEANES START-MENÜ MIT EXKLUSIV-TOGGLE ('start')
          Struktur: Top-Menü (inkl. Scanner Setup) → Modul-Menü → Overall-Suche →
          Start-Menü (Posteingang – Fristen – Schnellanalyse).
          Erst nach Klick erscheint der jeweilige Bereich (und nur der).
          Beim Zuklappen wird er komplett ausgeblendet; Hintergrund-Listener
          (LocalScannerBridge & InboundPosteingang) bleiben per display:none gemountet.
         ======================================================================== */}
      <div
        style={{
          display: isStartView ? 'flex' : 'none',
          flexDirection: 'column',
          gap: '16px',
          minWidth: 0
        }}
      >
        {/* --- 4. START-MENÜ: POSTEINGANG – FRISTEN – SCHNELLANALYSE (EXKLUSIV-TOGGLE) --- */}
        <section
          aria-label="Start-Menü"
          data-help="start_tagesuebersicht"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '12px',
            width: '100%'
          }}
        >
          {/* BUTTON 1: POSTEINGANG */}
          <button
            type="button"
            aria-expanded={effectiveStartPanel === 'posteingang'}
            onClick={() => toggleStartPanel('posteingang')}
            style={{
              background: effectiveStartPanel === 'posteingang' ? theme.accentSoft : theme.cardBg,
              color: effectiveStartPanel === 'posteingang' ? (isDarkMode ? '#E8ECF2' : theme.accent) : theme.textMain,
              border: effectiveStartPanel === 'posteingang' ? `2px solid ${theme.accent}` : `1px solid ${theme.border}`,
              borderRadius: '12px',
              padding: '15px 18px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              fontSize: '14.5px',
              fontWeight: 800,
              textAlign: 'left',
              transition: 'background-color 0.15s ease, border-color 0.15s ease'
            }}
            title="E-Mail-Posteingang ein- oder ausblenden"
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ color: theme.accent, flexShrink: 0 }}
              >
                <rect x="2" y="4" width="20" height="16" rx="2" />
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
              </svg>
              <span>Posteingang</span>
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              {inboundBadgeCounts.openTotal > 0 && (
                <span
                  style={{
                    background: inboundBadgeCounts.unreadNeu > 0 ? theme.accent : theme.inputBg,
                    color: inboundBadgeCounts.unreadNeu > 0 ? btnTextColor : theme.textMuted,
                    border: inboundBadgeCounts.unreadNeu > 0 ? 'none' : `1px solid ${theme.border}`,
                    borderRadius: '999px',
                    padding: '2px 9px',
                    fontSize: '11.5px',
                    fontWeight: 800
                  }}
                >
                  {inboundBadgeCounts.openTotal}
                </span>
              )}
              <span style={{ fontSize: '11px', color: theme.textMuted }}>
                {effectiveStartPanel === 'posteingang' ? '▲' : '▼'}
              </span>
            </span>
          </button>

          {/* BUTTON 2: FRISTEN */}
          <button
            type="button"
            aria-expanded={effectiveStartPanel === 'fristen'}
            onClick={() => toggleStartPanel('fristen')}
            style={{
              background: effectiveStartPanel === 'fristen' ? theme.accentSoft : theme.cardBg,
              color: effectiveStartPanel === 'fristen' ? (isDarkMode ? '#E8ECF2' : theme.accent) : theme.textMain,
              border: effectiveStartPanel === 'fristen' ? `2px solid ${theme.accent}` : `1px solid ${theme.border}`,
              borderRadius: '12px',
              padding: '15px 18px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              fontSize: '14.5px',
              fontWeight: 800,
              textAlign: 'left',
              transition: 'background-color 0.15s ease, border-color 0.15s ease'
            }}
            title="Fristen, Wiedervorlagen & Compliance-Alarme ein- oder ausblenden"
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
              <Icon
                name="alert"
                size={19}
                style={{
                  color: alarmHeaderStats.acute > 0 ? '#DC2626' : theme.accent,
                  flexShrink: 0
                }}
              />
              <span>Fristen</span>
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              {alarmHeaderStats.total > 0 && (
                <span
                  style={{
                    background: alarmHeaderStats.acute > 0 ? '#DC2626' : theme.hintBg,
                    color: alarmHeaderStats.acute > 0 ? '#FFFFFF' : theme.complianceAccent,
                    border: alarmHeaderStats.acute > 0 ? 'none' : `1px solid ${theme.complianceAccent}`,
                    borderRadius: '999px',
                    padding: '2px 9px',
                    fontSize: '11.5px',
                    fontWeight: 800
                  }}
                >
                  {alarmHeaderStats.acute > 0
                    ? `${alarmHeaderStats.total} (${alarmHeaderStats.acute} akut)`
                    : alarmHeaderStats.total}
                </span>
              )}
              <span style={{ fontSize: '11px', color: theme.textMuted }}>
                {effectiveStartPanel === 'fristen' ? '▲' : '▼'}
              </span>
            </span>
          </button>

          {/* BUTTON 3: SCHNELLANALYSE */}
          <button
            type="button"
            aria-expanded={effectiveStartPanel === 'schnellanalyse'}
            onClick={() => toggleStartPanel('schnellanalyse')}
            style={{
              background: effectiveStartPanel === 'schnellanalyse' ? orangeAccent : orangeSoftBg,
              color: effectiveStartPanel === 'schnellanalyse' ? '#FFFFFF' : orangeAccent,
              border: `1.5px solid ${orangeAccent}`,
              borderRadius: '12px',
              padding: '15px 18px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              fontSize: '14.5px',
              fontWeight: 800,
              textAlign: 'left',
              transition: 'background-color 0.15s ease, border-color 0.15s ease'
            }}
            title="Schnellanalyse & Dokumenten-Upload ein- oder ausblenden"
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
              <Icon name="brain" size={19} style={{ flexShrink: 0 }} />
              <span>Schnellanalyse</span>
            </span>
            <span style={{ fontSize: '11px', opacity: 0.9 }}>
              {effectiveStartPanel === 'schnellanalyse' ? '▲' : '▼'}
            </span>
          </button>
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

        {/* --- EXKLUSIV-BEREICH 1: SCANNER SETUP (ÜBER TOP-MENÜ „SCANNER SETUP“ GESTEUERT; BLEIBT GEMOUNTET) --- */}
        <div
          data-help="akten_scanner_setup"
          style={{
            ...panelStyle,
            margin: 0,
            padding: '16px 20px',
            display: effectiveStartPanel === 'scanner' ? 'flex' : 'none',
            flexDirection: 'column',
            gap: '12px',
            border: `1.5px solid ${theme.accent}`
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Icon name="folder" size={17} style={{ color: theme.accent }} />
              <strong style={{ fontSize: '14px', color: theme.textMain }}>
                Scanner Setup (Scannereinrichtung &amp; Ordner-Überwachung)
              </strong>
            </div>
            <button
              type="button"
              onClick={() => setStartPanel(null)}
              style={{
                background: 'transparent',
                color: theme.textMain,
                border: `1px solid ${theme.border}`,
                borderRadius: '6px',
                padding: '5px 11px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer'
              }}
            >
              Zuklappen ▲
            </button>
          </div>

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
        </div>

        {/* --- EXKLUSIV-BEREICH 2: POSTEINGANG (BLEIBT PER DISPLAY:NONE FÜR ECHTZEIT-ZÄHLER GEMOUNTET) --- */}
        <div
          style={{
            display: effectiveStartPanel === 'posteingang' ? 'flex' : 'none',
            flexDirection: 'column',
            width: '100%'
          }}
        >
          <InboundPosteingang
            session={session}
            theme={theme}
            btnTextColor={btnTextColor}
            mandanten={mandanten}
            gegnerListe={gegnerListe}
            showToast={showToast}
            activeInboundEmailId={activeInboundEmailId}
            onImportInboundPayload={handleImportInboundPayload}
            externalIsOpen={effectiveStartPanel === 'posteingang'}
            onRequestClose={() => setStartPanel(null)}
            onCountsChange={setInboundBadgeCounts}
            externalSearchQuery={mailSearchQuery}
            onClearExternalSearch={onClearMailSearch}
            focusMailId={focusMailId}
          />
        </div>

        {/* --- EXKLUSIV-BEREICH 3: FRISTEN (ERSCHEINT NUR BEI AKTIVEM FRISTEN-BUTTON) --- */}
        {effectiveStartPanel === 'fristen' && (
          <div ref={alarmsWrapperRef} data-help="akten_alarme_panel" style={{ width: '100%' }}>
            <AktenAlarme
              theme={theme}
              isDarkMode={isDarkMode}
              btnTextColor={btnTextColor}
              akten={akten}
              mandanten={mandanten}
              isAlarmsOpen={true}
              setIsAlarmsOpen={(val) => {
                const next = typeof val === 'function' ? val(true) : val;
                if (!next) setStartPanel(null);
              }}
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
        )}

        {/* --- EXKLUSIV-BEREICH 4: SCHNELLANALYSE & DOKUMENTEN-UPLOAD --- */}
        {effectiveStartPanel === 'schnellanalyse' && (
          <div
            data-help="akten_web_scanner"
            style={{
              ...panelStyle,
              margin: 0,
              padding: '16px 20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
              border: `1.5px solid ${orangeAccent}`
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="brain" size={17} style={{ color: orangeAccent }} />
                <strong style={{ fontSize: '14px', color: theme.textMain }}>
                  Schnellanalyse &amp; Dokumenten-Upload
                </strong>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {hasFullAccess && (
                  <button
                    type="button"
                    onClick={() => setShowOwnerJsonBox((prev) => !prev)}
                    style={{
                      background: 'transparent',
                      color: theme.textMuted,
                      border: `1px dashed ${theme.border}`,
                      borderRadius: '6px',
                      padding: '5px 10px',
                      fontSize: '11.5px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                    title="Externen JSON-Import ein-/ausblenden (exklusiv für Vollzugänge)"
                  >
                    {showOwnerJsonBox ? 'JSON-Import schließen' : 'JSON-Import'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStartPanel(null)}
                  style={{
                    background: 'transparent',
                    color: theme.textMain,
                    border: `1px solid ${theme.border}`,
                    borderRadius: '6px',
                    padding: '5px 11px',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer'
                  }}
                >
                  Zuklappen ▲
                </button>
              </div>
            </div>

          {/* --- STUFE 6.4b: SCHNELL-ANALYSE DIREKT AUF DER STARTSEITE (ORANGES KI-HIGHLIGHT) --- */}
          <div
            style={{
              marginTop: '6px',
              padding: '16px 18px',
              borderRadius: '10px',
              background: orangeSoftBg,
              border: `2px solid ${orangeAccent}`,
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              textAlign: 'left',
              boxShadow: isDarkMode
                ? '0 6px 20px rgba(0, 0, 0, 0.25)'
                : '0 4px 14px rgba(194, 65, 12, 0.08)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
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
                  <Icon name="brain" size={16} />
                </span>
                <strong style={{ fontSize: '14px', color: orangeAccent, letterSpacing: '0.02em' }}>
                  SCHNELL-ANALYSE – SOFORT-EINSCHÄTZUNG
                </strong>
              </div>
              <span style={{ fontSize: '12px', color: theme.textMuted, fontWeight: 600 }}>
                Datei auswählen → sofort sehen: ablegen, prüfen oder Akte anlegen &amp; Tiefenprüfung starten
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <input
                type="file"
                accept=".pdf,.txt,.md"
                disabled={quickLoading || quickCreatingAkte}
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setQuickFile(f);
                  setQuickResult(null);
                }}
                style={{
                  ...inputStyle,
                  backgroundColor: theme.cardBg,
                  border: `1px dashed ${orangeAccent}`,
                  flex: '1 1 260px',
                  padding: '8px 10px',
                  fontSize: '12.5px',
                  cursor: 'pointer'
                }}
              />
              <button
                type="button"
                disabled={!quickFile || quickLoading || quickCreatingAkte}
                onClick={handleRunQuickAnalysis}
                style={{
                  background: orangeAccent,
                  color: '#FFFFFF',
                  border: `1px solid ${orangeAccent}`,
                  borderRadius: '8px',
                  padding: '10px 16px',
                  minWidth: '240px',
                  fontSize: '12.5px',
                  fontWeight: 800,
                  cursor: !quickFile || quickLoading || quickCreatingAkte ? 'not-allowed' : 'pointer',
                  opacity: !quickFile || quickLoading || quickCreatingAkte ? 0.72 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '7px',
                  whiteSpace: 'nowrap'
                }}
              >
                <Icon name="brain" size={14} />
                <span>{quickLoading ? 'Analysiere...' : 'Schnell-Analyse starten'}</span>
              </button>
            </div>

            {quickLoading && quickStatus && (
              <div style={{ fontSize: '12px', fontWeight: 700, color: orangeAccent }}>
                {quickStatus}
              </div>
            )}

            {quickResult && (
              <div
                style={{
                  borderRadius: '10px',
                  background: theme.cardBg,
                  border: `1px solid ${theme.border}`,
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px'
                }}
              >
                {/* 1. ERKANNTE DOKUMENT- & AKTENDATEN OBEN */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <strong style={{ fontSize: '14px', color: theme.textMain }}>
                    {quickResult.parsed.thema || quickResult.fileName}
                  </strong>

                  {quickResult.parsed.brief_entwurf && (
                    <div
                      style={{
                        fontSize: '12.5px',
                        color: theme.textMain,
                        lineHeight: 1.5,
                        padding: '9px 12px',
                        borderRadius: '8px',
                        background: theme.inputBg,
                        border: `1px solid ${theme.border}`
                      }}
                    >
                      <strong style={{ color: theme.textMuted, fontSize: '11px', textTransform: 'uppercase', display: 'block', marginBottom: '3px' }}>
                        Worum geht es?
                      </strong>
                      {quickResult.parsed.brief_entwurf}
                    </div>
                  )}

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                      gap: '10px',
                      fontSize: '12px',
                      padding: '10px 12px',
                      borderRadius: '8px',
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
                      <strong style={{ color: theme.textMain, wordBreak: 'break-word' }}>{quickResult.parsed.aktenzeichen || '—'}</strong>
                    </div>
                    <div>
                      <span style={{ color: theme.textMuted }}>Frist:</span>{' '}
                      <strong style={{ color: quickResult.parsed.frist_extern ? orangeAccent : theme.textMain }}>
                        {quickResult.parsed.frist_extern ? formatDatum(quickResult.parsed.frist_extern) : 'Keine erkannt'}
                      </strong>
                    </div>
                    <div>
                      <span style={{ color: theme.textMuted }}>Nächster Schritt:</span>{' '}
                      <strong style={{ color: theme.textMain }}>{quickResult.parsed.aktion || 'Prüfen'}</strong>
                    </div>
                  </div>
                </div>

                {/* 2. ERGEBNIS & EMPFEHLUNG DIREKT ÜBER DEN BUTTONS (OHNE ROT!) */}
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: '8px',
                    background: softBlueBg,
                    border: `1px solid ${accentBlue}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <Icon name="brain" size={16} style={{ color: accentBlue, flexShrink: 0 }} />
                    <strong style={{ fontSize: '13.5px', color: accentBlue }}>
                      {quickResult.recommendation.headline}
                    </strong>
                  </div>
                  <div style={{ fontSize: '12.5px', color: theme.textMain, lineHeight: 1.5 }}>
                    {quickResult.recommendation.text}
                  </div>
                </div>

                {/* 3. VIER EINHEITLICH GROSSE AKTIONS-BUTTONS IN EINER LINIE */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                    gap: '10px'
                  }}
                >
                  <button
                    type="button"
                    disabled={quickCreatingAkte}
                    onClick={async () => {
                      setQuickCreatingAkte(true);
                      try {
                        await createAkteAndOpenDeepAnalysis({
                          parsed: quickResult.parsed,
                          rawTextVal: quickResult.rawText,
                          fileObj: quickResult.fileObj,
                          fileNameVal: quickResult.fileName,
                          existingAkte: quickResult.matchedAkte || null
                        });
                      } catch (err) {
                        showToast('Fehler beim Übernehmen in die Akte: ' + (err?.message || err), 'error');
                      } finally {
                        setQuickCreatingAkte(false);
                      }
                    }}
                    style={{
                      width: '100%',
                      minHeight: '42px',
                      background: orangeAccent,
                      color: '#FFFFFF',
                      border: `1px solid ${orangeAccent}`,
                      borderRadius: '8px',
                      padding: '9px 12px',
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: quickCreatingAkte ? 'wait' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      textAlign: 'center'
                    }}
                  >
                    <Icon name="brain" size={14} style={{ flexShrink: 0 }} />
                    <span>
                      {quickCreatingAkte
                        ? quickResult.matchedAkte
                          ? 'Ordne Akte zu...'
                          : 'Lege Akte an...'
                        : quickResult.matchedAkte
                          ? `Zu Akte [${quickResult.matchedAkte.unser_zeichen || 'Bestand'}] & Tiefenprüfung`
                          : 'Neue Akte anlegen & Tiefenprüfung'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={quickCreatingAkte}
                    onClick={() => {
                      const wvIn7Days = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
                      setIsFormOpen(true);
                      goToAktenTab();
                      handleJsonImport({
                        target: {
                          value: JSON.stringify({
                            ...quickResult.parsed,
                            wiedervorlage: quickResult.parsed.frist_extern ? '' : wvIn7Days,
                            raw_text: quickResult.rawText
                          })
                        }
                      });
                      if (quickResult.fileObj) setDateien([quickResult.fileObj]);
                    }}
                    style={{
                      width: '100%',
                      minHeight: '42px',
                      background: primaryBlue,
                      color: '#FFFFFF',
                      border: `1px solid ${primaryBlue}`,
                      borderRadius: '8px',
                      padding: '9px 12px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      textAlign: 'center'
                    }}
                  >
                    {quickResult.matchedAkte
                      ? `Zu Akte [${quickResult.matchedAkte.unser_zeichen || 'Bestand'}] (Wiedervorlage)`
                      : 'Neue Akte anlegen (Wiedervorlage)'}
                  </button>

                  <button
                    type="button"
                    disabled={quickCreatingAkte}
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
                      width: '100%',
                      minHeight: '42px',
                      background: theme.cardBg,
                      color: accentBlue,
                      border: `1px solid ${accentBlue}`,
                      borderRadius: '8px',
                      padding: '9px 12px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      textAlign: 'center'
                    }}
                  >
                    {quickResult.matchedAkte
                      ? `Zu Akte [${quickResult.matchedAkte.unser_zeichen || 'Bestand'}] ablegen`
                      : 'Als neue Akte ablegen / öffnen'}
                  </button>

                  <button
                    type="button"
                    disabled={quickCreatingAkte}
                    onClick={() => {
                      setQuickResult(null);
                      setQuickFile(null);
                    }}
                    style={{
                      width: '100%',
                      minHeight: '42px',
                      background: theme.cardBg,
                      color: theme.textMain,
                      border: `1px solid ${theme.border}`,
                      borderRadius: '8px',
                      padding: '9px 12px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px',
                      textAlign: 'center'
                    }}
                  >
                    <Icon name="x" size={13} style={{ flexShrink: 0 }} />
                    <span>Schließen</span>
                  </button>
                </div>
              </div>
            )}
          </div>

            {/* DIREKTER DOKUMENTEN-UPLOAD IN DIE AKTEN-MASKE (PDF / MD) */}
            <div
              style={{
                paddingTop: '12px',
                borderTop: `1px dashed ${theme.border}`,
                display: 'flex',
                flexDirection: 'column',
                gap: '10px'
              }}
            >
              <label style={{ ...labelStyle, color: theme.accent, display: 'flex', alignItems: 'center', gap: '8px', margin: 0, fontSize: '12.5px' }}>
                <Icon name="file" size={15} /> ODER DIREKT IN AKTEN-MASKE ERFASSEN (PDF / MD)
              </label>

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
        )}
      </div>

      {/* ========================================================================
          STUFE 6.4b: LOGISCHER ANALYSE-ARBEITSRAUM ('analyse')
          Kein „Freier Analyseraum“ und keine doppelte Aktenliste:
          Entweder neues Dokument direkt hier hochladen (legt Akte automatisch an & startet Tiefenprüfung)
          oder gezielt einen konkreten Vorgang aus der Aktenverwaltung in die Analyse schicken.
         ======================================================================== */}
      {isAnalyseView && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', minWidth: 0 }}>
          <section
            style={{
              ...panelStyle,
              border: `1.5px solid ${orangeAccent}`,
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
              textAlign: 'left'
            }}
          >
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
                    background: orangeAccent,
                    color: '#FFFFFF',
                    flexShrink: 0
                  }}
                >
                  <Icon name="brain" size={18} />
                </span>
                <div>
                  <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: orangeAccent }}>
                    4-Stationen-Fallanalyse
                  </h2>
                  <div style={{ fontSize: '12.5px', color: theme.textMuted, marginTop: '2px' }}>
                    Tiefenprüfung, Risiko-Bewertung, Handlungsoptionen &amp; geprüfter Schriftsatz-Entwurf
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

            {/* WEG 1: NEUES DOKUMENT SOFORT IN DIE TIEFENPRÜFUNG SCHICKEN (LEGT AKTE AUTOMATISCH AN) */}
            <div
              style={{
                padding: '18px 20px',
                borderRadius: '10px',
                background: orangeSoftBg,
                border: `1px solid ${orangeBorder}`,
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}
            >
              <div>
                <strong style={{ fontSize: '14px', color: orangeAccent }}>
                  Neues Dokument direkt in die Tiefenprüfung geben
                </strong>
                <div style={{ fontSize: '12.5px', color: theme.textMuted, marginTop: '3px' }}>
                  Lade hier ein Schreiben (PDF, TXT oder MD) hoch. SONAR legt automatisch die zugehörige Akte an und öffnet sofort die 4-Stationen-Analyse.
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <input
                  type="file"
                  accept=".pdf,.txt,.md"
                  disabled={analyseDirectLoading}
                  onChange={(e) => setAnalyseDirectFile(e.target.files?.[0] || null)}
                  style={{
                    ...inputStyle,
                    backgroundColor: theme.cardBg,
                    border: `1px dashed ${orangeAccent}`,
                    flex: '1 1 280px',
                    padding: '9px 11px',
                    fontSize: '13px',
                    cursor: 'pointer'
                  }}
                />
                <button
                  type="button"
                  disabled={!analyseDirectFile || analyseDirectLoading}
                  onClick={handleDirectAnalyseUploadAndStart}
                  style={{
                    background: orangeAccent,
                    color: '#FFFFFF',
                    border: `1px solid ${orangeAccent}`,
                    borderRadius: '8px',
                    padding: '10px 18px',
                    width: '290px',
                    minWidth: '290px',
                    fontSize: '13px',
                    fontWeight: 800,
                    cursor: !analyseDirectFile || analyseDirectLoading ? 'not-allowed' : 'pointer',
                    opacity: !analyseDirectFile || analyseDirectLoading ? 0.72 : 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px',
                    whiteSpace: 'nowrap',
                    boxSizing: 'border-box'
                  }}
                >
                  <Icon name="brain" size={15} />
                  <span>
                    {analyseDirectLoading
                      ? 'Akte wird angelegt & geprüft...'
                      : 'Akte zuordnen / anlegen & Tiefenprüfung starten'}
                  </span>
                </button>
              </div>

              {analyseDirectLoading && analyseDirectStatus && (
                <div style={{ fontSize: '12px', fontWeight: 700, color: orangeAccent }}>
                  {analyseDirectStatus}
                </div>
              )}
            </div>

            {/* WEG 2: BESTEHENDEN VORGANG AUS EINER AKTE PRÜFEN */}
            <div
              style={{
                padding: '16px 18px',
                borderRadius: '10px',
                background: theme.inputBg,
                border: `1px solid ${theme.border}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px'
              }}
            >
              <div style={{ flex: '1 1 320px' }}>
                <strong style={{ fontSize: '13.5px', color: theme.textMain }}>
                  Bestehenden Vorgang aus einer Akte analysieren
                </strong>
                <div style={{ fontSize: '12.5px', color: theme.textMuted, marginTop: '3px' }}>
                  Öffne in der Aktenverwaltung den gewünschten Vorgang und starte dort direkt die 4-Stationen-Analyse mit der vollständigen Fallakte.
                </div>
              </div>
              <button
                type="button"
                onClick={goToAktenTab}
                style={{
                  background: primaryBlue,
                  color: '#FFFFFF',
                  border: `1px solid ${primaryBlue}`,
                  borderRadius: '8px',
                  padding: '10px 18px',
                  width: '290px',
                  minWidth: '290px',
                  fontSize: '13px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '7px',
                  whiteSpace: 'nowrap',
                  boxSizing: 'border-box'
                }}
              >
                <Icon name="cabinet" size={14} />
                <span>Zur Aktenverwaltung ({offeneAktenCount} offen) →</span>
              </button>
            </div>
          </section>
        </div>
      )}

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
                    setStartPanel('fristen');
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
                onClick={() => {
                  setStartPanel('schnellanalyse');
                  goToStartTab();
                }}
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
                <span>Eingang &amp; Schnellanalyse</span>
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
                    : modus === 'neu' && (parentAkteId || /-[uU]\d{1,4}$/.test(String(unserZeichen || '').trim()))
                      ? `Neue Unterakte anlegen: [${unserZeichen || '-U01'}] ${gegnerName || ''}`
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
                setSelectedAkteId={setSelectedAkteId}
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
                setActiveWarRoomDossier={handlePrepareWarRoomDossierFromForm}
                setIsWarRoomOpen={handleOpenWarRoomFromForm}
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
                parentAkteId={parentAkteId}
                setParentAkteId={setParentAkteId}
                subakteWeichePrompt={subakteWeichePrompt}
                setSubakteWeichePrompt={setSubakteWeichePrompt}
                splitHistorieIntoUnterakte={splitHistorieIntoUnterakte}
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
          // Alte Eingangs-Scan-PDF / Roh-Uploads konsequent leeren, damit im Ausgang kein falsches Versand-PDF hängt
          setVersandPdfUrl('');
          setDateien([]);
          setParentAkteId(null);
          setSubakteWeichePrompt(null);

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
