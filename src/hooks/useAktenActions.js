// src/hooks/useAktenActions.js
// KAPSELT SPEICHERN (TWIN-STORAGE + AUTO-FALLAKTE + UNTERAKTEN parent_akte_id STUFE 1.2f), RESEND-VERSAND (E-MAIL/FAX + SCHEDULED OUTBOUND STUFE 5.3 + DRITT-EMPFÄNGER STUFE 6.5b), ADMIN-SCHLOSS-LOGIK, DUPLIKAT-SCHUTZ, MERGE, VORGANGS-AUSLAGERUNG (-U01) & NACHTRAGS-UPLOADS
// Saubere Isolierung zwischen primärem Owner (Jens) und Partner-Vollzugang (Nico).

import { supabase } from '../supabaseClient';
import { syncToGithub } from '../utils';
import {
  formatDatum,
  sanitizeOwnContactName,
  formatRufnummer,
  fuzzyMatch,
  cleanZeichenString,
  parseAktenNummer,
  extractTextFromPDF,
  fileToBase64
} from '../utils/aktenHelpers';
import {
  buildFallakteMarkdown,
  getFallakteStorageFilename
} from '../utils/fallakteBuilder';

// Modulweite In-Flight-Sperre gegen parallele Doppel-Syncs derselben Akte im SONAR AKTEN-RADAR
const activeAktenRadarSyncs = new Set();
const pendingAktenRadarResyncs = new Set();

function isUnterakteZeichenPattern(zeichen) {
  return /-[uU]\d{1,4}$/.test(String(zeichen || '').trim());
}

export function useAktenActions({
  session,
  OWNER_USER_ID,
  isOwnerAccount, // true NUR für Jens Wilsdorf (für private Signatur, Kürzel & GitHub-Backup)
  hasFullAccess,  // true für Jens UND Partner-Vollzugang Nico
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
  // Stufe 1.2f: Optionale Props für Unterakten-Verknüpfung (parent_akte_id) & 3-Wege-Weiche
  parentAkteId = null,
  setParentAkteId,
  setSubakteWeichePrompt
}) {
  const effectiveFullAccess = Boolean(hasFullAccess || isOwnerAccount);

  // Prüft für den primären Owner zuverlässig, ob es sich um BAM (Brand & Market GmbH i.L.) handelt
  const isOwnerBamEntity = (firmaStr = '', emailStr = '', zeichenStr = '') => {
    if (!isOwnerAccount) return false;
    const f = String(firmaStr || '').trim().toLowerCase();
    const e = String(emailStr || '').trim().toLowerCase();
    const z = String(zeichenStr || '').trim().toLowerCase();
    return (
      /\bbam\b/i.test(f) ||
      (f.includes('market') && (f.includes('brand') || f.includes('brenn'))) ||
      e === 'bamgmbhdd@gmail.com' ||
      e === 'bam@in.sonar-hub.de' ||
      z.includes('-bam-') ||
      z.startsWith('bam-')
    );
  };

  // Hilfsfunktion: Schreibt Einträge garantiert mit user_id in die wissensdatenbank und loggt etwaige RLS-/DB-Fehler sichtbar
  const insertWissensdatenbankSafe = async (entryObj) => {
    const uid = session?.user?.id || null;
    const payloadRow = {
      ...(uid ? { user_id: uid } : {}),
      ...entryObj
    };
    const { error } = await supabase.from('wissensdatenbank').insert([payloadRow]);
    if (error) {
      console.error('Fehler beim Speichern in wissensdatenbank:', error.message, payloadRow.datei_name);
    }
    return !error;
  };

  // Passwortprüfung über die aktive Supabase-Session für Vollzugangs-Accounts (jeder prüft sein eigenes Passwort für seine eigenen Akten)
  const checkAdminAuth = async (
    promptText = 'Sicherheit: Bitte Ihr Login-Passwort eingeben, um die Akten-Sperre aufzuheben.'
  ) => {
    const userEmail = String(session?.user?.email || '').trim();
    const currentUid = String(session?.user?.id || '').trim();
    if (!effectiveFullAccess || !userEmail || !currentUid) {
      showToast('Nur Vollzugangs-Administratoren können versiegelte Akten oder Sperren öffnen.', 'error');
      return false;
    }

    const pw = window.prompt(promptText);
    if (pw === null) return false;
    if (!pw.trim()) {
      showToast('Bitte ein Passwort eingeben.', 'error');
      return false;
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email: userEmail,
      password: pw.trim()
    });

    if (error || !data?.user || data.user.id !== currentUid) {
      showToast('Passwort inkorrekt! Aktion blockiert.', 'error');
      return false;
    }

    return true;
  };

  // --- SONAR AKTEN-RADAR (STUFE 1.2c TEIL 2): NICHT-BLOCKIERENDE HINTERGRUND-CHUNKING-&-EMBEDDING-SYNC ---
  // Zerlegt alle .md-Zwillinge & Schreiben einer Akte resumable in public.akte_document_chunks (SHA-256-dedupliziert).
  const syncAktenRadarInBackground = (targetAkteId, options = {}) => {
    if (!targetAkteId || !session?.user?.id) return;

    const akteKey = String(targetAkteId);
    const localAkte = akten.find((a) => String(a.id) === akteKey);
    if (localAkte?.is_demo_showcase) return;

    if (activeAktenRadarSyncs.has(akteKey)) {
      pendingAktenRadarResyncs.add(akteKey);
      return;
    }

    activeAktenRadarSyncs.add(akteKey);

    (async () => {
      try {
        let startDocIndex = 0;
        let hasMore = true;
        let rounds = 0;
        let totalEmbedded = 0;
        let totalSkipped = 0;
        const maxRounds = 12; // Sicherheitsdeckel (> 1.100 Chunks / > 450 Seiten pro Lauf)

        while (hasMore && rounds < maxRounds) {
          rounds++;
          const { data, error } = await supabase.functions.invoke('sonar-akten-radar-ingest', {
            body: {
              action: 'sync_akte_from_storage',
              akte_id: akteKey,
              start_doc_index: startDocIndex,
              max_chunks_per_run: 96,
              force_reindex: Boolean(options?.forceReindex)
            }
          });

          if (error || !data?.ok) {
            console.warn(
              'SONAR AKTEN-RADAR Hintergrund-Index Hinweis:',
              error?.message || data?.error || 'Unbekannte Antwort'
            );
            break;
          }

          totalEmbedded += Number(data.chunks_embedded || 0);
          totalSkipped += Number(data.chunks_skipped_unchanged || 0);
          hasMore = Boolean(data.has_more);
          startDocIndex =
            typeof data.next_doc_index === 'number' ? data.next_doc_index : startDocIndex + 1;
        }

        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('sonar:akten-radar-synced', {
              detail: {
                akteId: akteKey,
                chunksEmbedded: totalEmbedded,
                chunksSkipped: totalSkipped,
                rounds
              }
            })
          );
        }
      } catch (radarErr) {
        console.warn('SONAR AKTEN-RADAR Hintergrund-Index Ausnahme:', radarErr);
      } finally {
        activeAktenRadarSyncs.delete(akteKey);
        if (pendingAktenRadarResyncs.has(akteKey)) {
          pendingAktenRadarResyncs.delete(akteKey);
          syncAktenRadarInBackground(akteKey);
        }
      }
    })();
  };

  // --- AUTOMATISCHER & MANUELLER FALLAKTEN-GENERATOR (STORAGE + WISSENSDATENBANK + OPTIONAL GITHUB FÜR OWNER) ---
  const syncFallakteById = async (targetAkteId) => {
    if (!targetAkteId || !session?.user?.id) return null;
    try {
      const { data: freshAkte, error: fetchErr } = await supabase
        .from('akten')
        .select('*, akten_historie (*)')
        .eq('id', targetAkteId)
        .single();

      if (fetchErr || !freshAkte || freshAkte.is_demo_showcase) return null;

      const baseFallakteName = getFallakteStorageFilename(freshAkte);
      // Für Nicht-Primary-Owner wird ein kurzer User-Präfix im Storage-Key genutzt, damit im Bucket niemals Namenskollisionen bei "0001-..." entstehen
      const storageObjectKey = isOwnerAccount
        ? baseFallakteName
        : `u_${String(session.user.id).slice(0, 8)}_${baseFallakteName}`;

      const mdContent = buildFallakteMarkdown(freshAkte, freshAkte.akten_historie || [], {
        includeFullTexts: true
      });

      const mdBlob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8' });
      const { error: upErr } = await supabase.storage
        .from('dokumente')
        .upload(storageObjectKey, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });

      let pubUrl = null;
      if (!upErr) {
        const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(storageObjectKey);
        pubUrl = linkData?.publicUrl || null;
      }

      const firmaLabel = freshAkte.unsere_firma || 'Allgemein';
      const previewDbText = mdContent.substring(0, 7500);

      const { data: existingRows } = await supabase
        .from('wissensdatenbank')
        .select('id')
        .eq('user_id', session.user.id)
        .eq('datei_name', baseFallakteName)
        .limit(1);

      if (Array.isArray(existingRows) && existingRows.length > 0) {
        await supabase
          .from('wissensdatenbank')
          .update({
            firma: firmaLabel,
            kategorie: 'Fallakte',
            inhalt_text: previewDbText,
            dokument_url: pubUrl
          })
          .eq('id', existingRows[0].id);
      } else {
        await supabase.from('wissensdatenbank').insert([
          {
            user_id: session.user.id,
            datei_name: baseFallakteName,
            firma: firmaLabel,
            kategorie: 'Fallakte',
            inhalt_text: previewDbText,
            dokument_url: pubUrl
          }
        ]);
      }

      if (isOwnerAccount) {
        await syncToGithub(baseFallakteName, mdContent, pubUrl, 'fallakte_sync', showToast);
      }
      return pubUrl;
    } catch (err) {
      console.warn('Hintergrund-Sync der Fallakte Hinweis:', err);
      return null;
    }
  };

  const syncFallakteDocument = async (akteOrId) => {
    const id = typeof akteOrId === 'string' ? akteOrId : akteOrId?.id;
    if (!id) return null;
    return await syncFallakteById(id);
  };

  // --- STUFE 1.2f: AUSLAGERUNG AUSGEWÄHLTER VORGÄNGE EINER GROSS-/SAMMELAKTE IN EINE NEUE UNTERAKTE (-U01) ---
  const splitHistorieIntoUnterakte = async ({
    sourceAkteId,
    historieIds = [],
    themaOverride = '',
    aktenzeichenOverride = '',
    writeAuditNote = true
  } = {}) => {
    if (!sourceAkteId || !Array.isArray(historieIds) || historieIds.length === 0) {
      showToast('Bitte wähle mindestens einen Vorgang zum Auslagern in eine Unterakte aus.', 'warning');
      return null;
    }

    setLaedt(true);
    try {
      const { data: splitRes, error: splitErr } = await supabase.rpc('split_historie_into_unterakte', {
        p_source_akte_id: sourceAkteId,
        p_historie_ids: historieIds,
        p_thema: String(themaOverride || '').trim() || null,
        p_aktenzeichen: String(aktenzeichenOverride || '').trim() || null,
        p_write_audit_note: Boolean(writeAuditNote)
      });

      if (splitErr || !splitRes?.ok) {
        throw new Error(splitErr?.message || 'Auslagerung in Unterakte fehlgeschlagen.');
      }

      const newSubAkteId = splitRes.new_akte_id;
      const newSubZeichen = splitRes.new_unser_zeichen || 'Unterakte';
      const movedCnt = Number(splitRes.moved_historie_count || historieIds.length);

      // Beide Fallakten-Dossiers (Quellakte + neue Unterakte) sowie Akten-Radar-Index aktualisieren
      await Promise.all([
        syncFallakteById(sourceAkteId),
        newSubAkteId ? syncFallakteById(newSubAkteId) : Promise.resolve(null)
      ]);

      if (newSubAkteId) {
        syncAktenRadarInBackground(newSubAkteId);
      }

      await ladeDaten();

      showToast(
        `${movedCnt} ${movedCnt === 1 ? 'Vorgang' : 'Vorgänge'} in neue Unterakte [${newSubZeichen}] ausgelagert!`,
        'success'
      );

      return splitRes;
    } catch (err) {
      console.error('Fehler bei splitHistorieIntoUnterakte:', err);
      showToast('Auslagerung fehlgeschlagen: ' + (err?.message || err), 'error');
      return null;
    } finally {
      setLaedt(false);
    }
  };

  // --- NAVIGATION & MASKEN-LADEN ---
  const handleAkteAuswahl = (e) => {
    const val = e.target.value;
    setSelectedAkteId(val);
    setBezugId('');
    if (typeof setParentAkteId === 'function') {
      setParentAkteId(null);
    }
    if (typeof setSubakteWeichePrompt === 'function') {
      setSubakteWeichePrompt(null);
    }
    if (val) {
      const a = akten.find((x) => x.id === val);
      if (a) {
        setUnserZeichen(a.unser_zeichen || '');
        setGegnerName(a.gegner_name || '');
        setGegnerAnsprechpartner(a.gegner_ansprechpartner || '');
        setFaxZhd(a.gegner_ansprechpartner || '');
        setGegnerTelefon(formatRufnummer(a.gegner_telefon || ''));
        setGegnerEmail(a.gegner_email || '');
        setUnsereFirma(a.unsere_firma || '');
        setUnserAnsprechpartner(
          sanitizeOwnContactName(a.unser_ansprechpartner, a.gegner_ansprechpartner, a.gegner_name)
        );
        setUnserTelefon(formatRufnummer(a.unser_telefon || ''));
        setUnserEmail(a.unser_email || '');
        setThema(a.thema || '');
        setAktenzeichen(a.aktenzeichen || '');

        if (a.gegner_name) {
          const crmGegner = gegnerListe.find((g) => fuzzyMatch(g.name, a.gegner_name));
          if (crmGegner) {
            setGegnerFax(formatRufnummer(crmGegner.fax || ''));
            if (!a.gegner_email) setGegnerEmail(crmGegner.email || crmGegner.email_zentrale || '');
          } else {
            setGegnerFax('');
          }
        }
      }
    }
  };

  const springeZuAkteAusgang = (akteId, histId) => {
    setShowVersandHistorie(false);

    const zielAkte = akten.find((a) => a.id === akteId);
    if (zielAkte && zielAkte.status === 'Erledigt' && !zeigeErledigte) {
      setZeigeErledigte(true);
    }

    if (!aufgeklappteAkten.includes(akteId)) {
      setAufgeklappteAkten((prev) => [...prev, akteId]);
    }

    setFokussierteAkteId(akteId);
    setFokussierterHistId(histId);

    setTimeout(() => {
      const histElement = document.getElementById(`hist-zeile-${histId}`);
      if (histElement) {
        histElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        const aktenElement = document.getElementById(`akte-karte-${akteId}`);
        if (aktenElement) {
          aktenElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }, 250);

    setTimeout(() => {
      setFokussierterHistId(null);
    }, 3500);
  };

  const ladeVorgangInMaske = (akte, hist) => {
    setSelectedAkteId(akte.id);
    setModus('bestehend');
    setBezugId(hist.id);
    if (typeof setParentAkteId === 'function') {
      setParentAkteId(null);
    }
    if (typeof setSubakteWeichePrompt === 'function') {
      setSubakteWeichePrompt(null);
    }

    setUnserZeichen(akte.unser_zeichen || '');
    setGegnerName(akte.gegner_name || '');
    setGegnerAnsprechpartner(akte.gegner_ansprechpartner || '');
    setFaxZhd(akte.gegner_ansprechpartner || '');
    setGegnerTelefon(formatRufnummer(akte.gegner_telefon || ''));
    setGegnerEmail(akte.gegner_email || '');
    setUnsereFirma(akte.unsere_firma || '');
    setUnserAnsprechpartner(
      sanitizeOwnContactName(akte.unser_ansprechpartner, akte.gegner_ansprechpartner, akte.gegner_name)
    );
    setUnserTelefon(formatRufnummer(akte.unser_telefon || ''));
    setUnserEmail(akte.unser_email || '');
    setThema(akte.thema || '');
    setAktenzeichen(akte.aktenzeichen || '');

    if (akte.gegner_name) {
      const crmGegner = gegnerListe.find((g) => fuzzyMatch(g.name, akte.gegner_name));
      if (crmGegner) {
        setGegnerFax(formatRufnummer(crmGegner.fax || ''));
        if (!akte.gegner_email) setGegnerEmail(crmGegner.email || crmGegner.email_zentrale || '');
      } else {
        setGegnerFax('');
      }
    }

    setTyp(hist.typ || 'Intern');
    setDatum(hist.datum ? new Date(hist.datum).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
    setAktion(hist.aktion || '');
    setKanal(hist.kanal || '');
    setFristExtern(hist.frist_extern || '');
    setWiedervorlage(hist.wiedervorlage || '');
    setBriefEntwurf(hist.brief_entwurf || '');
    setRawText(hist.brief_entwurf || '');
    setVersandPdfUrl('');
    setTresorPrompt(null);
    setGegnerPrompt(null);
    setDateien([]);
    setEmailAnhaenge([]);

    // Falls der geladene Schritt keinen direkten brief_entwurf hat, Text automatisch aus dem .md-Zwilling nachladen
    if ((!hist.brief_entwurf || !String(hist.brief_entwurf).trim()) && hist.dokument_url) {
      const urls = String(hist.dokument_url).split(',').map((u) => u.trim()).filter(Boolean);
      const mdDirect = urls.find((u) => u.toLowerCase().split('?')[0].endsWith('.md'));
      const pdfDirect = urls.find((u) => u.toLowerCase().split('?')[0].endsWith('.pdf'));
      const twinCandidate = mdDirect || (pdfDirect ? pdfDirect.replace(/\.[^/.]+(\?.*)?$/, '.md') : null);
      if (twinCandidate) {
        fetch(twinCandidate)
          .then((r) => (r.ok ? r.text() : ''))
          .then((txt) => {
            if (txt && txt.trim()) {
              setBriefEntwurf(txt.trim());
              setRawText(txt.trim());
            }
          })
          .catch(() => {});
      }
    }

    setOpenMenuId(null);
    showToast(`Vorgang "${hist.aktion || hist.typ}" in Maske geladen! Bezug gesetzt.`, 'success');
  };

  const handleNachhaken = (akteId) => {
    const akte = akten.find((a) => a.id === akteId);
    if (!akte) return;

    const safeOwnAp = sanitizeOwnContactName(akte.unser_ansprechpartner, akte.gegner_ansprechpartner, akte.gegner_name);

    setSelectedAkteId(akteId);
    setModus('bestehend');
    setBezugId('');
    if (typeof setParentAkteId === 'function') {
      setParentAkteId(null);
    }
    if (typeof setSubakteWeichePrompt === 'function') {
      setSubakteWeichePrompt(null);
    }
    setUnserZeichen(akte.unser_zeichen || '');
    setGegnerName(akte.gegner_name || '');
    setGegnerAnsprechpartner(akte.gegner_ansprechpartner || '');
    setFaxZhd(akte.gegner_ansprechpartner || '');
    setGegnerTelefon(formatRufnummer(akte.gegner_telefon || ''));
    setGegnerEmail(akte.gegner_email || '');
    setUnsereFirma(akte.unsere_firma || '');
    setUnserAnsprechpartner(safeOwnAp);
    setUnserTelefon(formatRufnummer(akte.unser_telefon || ''));
    setUnserEmail(akte.unser_email || '');
    setThema(akte.thema || '');
    setAktenzeichen(akte.aktenzeichen || '');
    setTyp('Ausgang');

    if (akte.gegner_name) {
      const crmGegner = gegnerListe.find((g) => fuzzyMatch(g.name, akte.gegner_name));
      if (crmGegner) {
        setGegnerFax(formatRufnummer(crmGegner.fax || ''));
        if (!akte.gegner_email) setGegnerEmail(crmGegner.email || crmGegner.email_zentrale || '');
      } else {
        setGegnerFax('');
      }
    }

    const matchedAkteMandant =
      mandanten.find((m) => fuzzyMatch(m.firmenname, akte.unsere_firma)) || mandanten[0] || null;
    const defaultSenderName = isOwnerAccount
      ? 'Jens Wilsdorf'
      : sanitizeOwnContactName(
          matchedAkteMandant?.ansprechpartner,
          akte.gegner_ansprechpartner,
          akte.gegner_name
        ) ||
        akte.unsere_firma ||
        matchedAkteMandant?.firmenname ||
        'Geschäftsführung';
    const template = `Sehr geehrte Damen und Herren,\n\nbezugnehmend auf unsere bisherige Korrespondenz in der obigen Angelegenheit bitten wir höflich um einen kurzen Sachstandsbericht, da wir bislang noch keine Rückmeldung erhalten haben.\n\nSollten Ihnen noch Unterlagen zur Bearbeitung fehlen, lassen Sie es uns bitte wissen.\n\nMit freundlichen Grüßen\n\n${safeOwnAp || defaultSenderName}`;
    setBriefEntwurf(template);

    setOpenMenuId(null);
    showToast('Akte geladen & Follow-Up Vorlage eingefügt!', 'success');
  };

  const handleTresorAuswahl = (e) => {
    const mId = e.target.value;
    if (!mId) return;
    const m = mandanten.find((x) => x.id === mId);
    if (m) {
      const rawMail = String(m.email || '').trim();
      const isBamRow = isOwnerBamEntity(m.firmenname, rawMail, '');
      const resolvedMail =
        isBamRow &&
        (!rawMail ||
          rawMail.toLowerCase() === 'jenswilsdorfdd@gmail.com' ||
          rawMail.toLowerCase().endsWith('@in.sonar-hub.de'))
          ? 'bamgmbhdd@gmail.com'
          : rawMail;

      setUnsereFirma(m.firmenname || '');
      setUnserAnsprechpartner(m.ansprechpartner || '');
      setUnserTelefon(formatRufnummer(m.telefon || ''));
      setUnserEmail(resolvedMail);
    }
  };

  const handleGegnerAuswahl = (e) => {
    const val = e.target.value;
    if (!val) return;
    const [gId, ansIdx] = val.split('|');
    const g = gegnerListe.find((x) => x.id === gId);
    if (g) {
      setGegnerName(g.name || '');
      setGegnerFax(formatRufnummer(g.fax || ''));
      let ansprechpartnerObj = null;
      let ansList = [];
      try {
        const parsed = typeof g.notizen === 'string' ? JSON.parse(g.notizen) : g.notizen;
        if (Array.isArray(parsed)) ansList = parsed;
      } catch (_e) {}
      if (ansList.length > 0 && ansList[ansIdx]) ansprechpartnerObj = ansList[ansIdx];

      if (ansprechpartnerObj) {
        setGegnerAnsprechpartner(ansprechpartnerObj.name || g.ansprechpartner || '');
        setFaxZhd(ansprechpartnerObj.name || g.ansprechpartner || '');
        setGegnerTelefon(formatRufnummer(ansprechpartnerObj.telefon || g.telefon || ''));
        setGegnerEmail(ansprechpartnerObj.email || g.email || g.email_zentrale || '');
      } else {
        setGegnerAnsprechpartner(g.ansprechpartner || '');
        setFaxZhd(g.ansprechpartner || '');
        setGegnerTelefon(formatRufnummer(g.telefon || ''));
        setGegnerEmail(g.email || g.email_zentrale || '');
      }
    }
  };

  const handleAlarmKlick = (akteId) => {
    setFokussierteAkteId(akteId);
    if (!aufgeklappteAkten.includes(akteId)) {
      setAufgeklappteAkten((prev) => [...prev, akteId]);
    }
    setTimeout(() => {
      const el = document.getElementById(`akte-karte-${akteId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 150);
  };

  const toggleAkte = (id) => {
    if (aufgeklappteAkten.includes(id)) setAufgeklappteAkten(aufgeklappteAkten.filter((aId) => aId !== id));
    else setAufgeklappteAkten([...aufgeklappteAkten, id]);
  };

  // --- INLINE-EDITS, FRISTEN, SCHLOSS-LOGIK & DUPLIKAT-SCHUTZ ---
  const handleInlineEdit = async (histId, feld, wert) => {
    if (feld === 'is_locked' && wert === false) {
      const ok = await checkAdminAuth('Sicherheit: Vorgang entsperren? Bitte Ihr Passwort eingeben.');
      if (!ok) return;
    }

    const dbWert = typeof wert === 'boolean' ? wert : wert !== '' ? wert : null;
    const updates = { [feld]: dbWert };

    if (feld === 'frist_extern' && wert) updates.wiedervorlage = null;
    if (feld === 'wiedervorlage' && wert) updates.frist_extern = null;

    const { data: updatedRows, error } = await supabase
      .from('akten_historie')
      .update(updates)
      .eq('id', histId)
      .select('akte_id');

    if (!error) {
      const targetAkteId = updatedRows?.[0]?.akte_id || null;
      if (targetAkteId) {
        syncFallakteById(targetAkteId);
      }
      ladeDaten();
    } else {
      showToast('Fehler beim Speichern: ' + error.message, 'error');
    }
  };

  const handleTerminVerschieben = async (item, tagePlus) => {
    const basisDatumStr = item.aktivesDatum || item.wiedervorlage || item.frist_extern;
    const basis = basisDatumStr ? new Date(basisDatumStr) : new Date();
    const neuDate = new Date(basis);
    neuDate.setDate(neuDate.getDate() + tagePlus);
    const neuIso = neuDate.toISOString().split('T')[0];

    if (!item.isWiedervorlage && (item.frist_extern || !item.wiedervorlage)) {
      const fristDatum = item.frist_extern
        ? new Date(item.frist_extern).toLocaleDateString('de-DE')
        : formatDatum(item.aktivesDatum);
      const text =
        `ACHTUNG: Es handelt sich um eine behördliche Frist (Fälligkeit: ${fristDatum})!\n\n` +
        `Lass diese Frist keinesfalls kommentarlos verstreichen. Nutze die Möglichkeit im War-Room, ` +
        `die Behörde fristwahrend um eine Fristverlängerung zu bitten oder die Aussetzung der Vollziehung zu beantragen.\n\n` +
        `Möchtest du die Frist dennoch eigenverantwortlich um +${tagePlus} Tage (auf den ${formatDatum(neuIso)}) verschieben?`;

      if (!window.confirm(text)) return;
      await handleInlineEdit(item.id, 'frist_extern', neuIso);
      showToast(
        `Behördliche Frist um +${tagePlus} Tage verschoben (${formatDatum(neuIso)})! Bitte rechtzeitig Schreiben senden.`,
        'warning'
      );
    } else {
      const wvDatum = item.wiedervorlage
        ? new Date(item.wiedervorlage).toLocaleDateString('de-DE')
        : formatDatum(item.aktivesDatum);
      const text = `Interne Wiedervorlage (Fällig: ${wvDatum}) um +${tagePlus} Tage auf den ${formatDatum(neuIso)} verschieben?`;
      if (!window.confirm(text)) return;
      await handleInlineEdit(item.id, 'wiedervorlage', neuIso);
      showToast(`Wiedervorlage um +${tagePlus} Tage verschoben (${formatDatum(neuIso)}).`, 'success');
    }

    setOpenMenuId(null);
  };

  const reopenErledigteAkte = async (akteId) => {
    const bestaetigung = window.confirm(
      "Diese Akte ist als 'Erledigt' archiviert & versiegelt. Wollen Sie die Akte wirklich wieder öffnen und alle Vorgänge entsperren?"
    );
    if (!bestaetigung) return;

    const ok = await checkAdminAuth('Sicherheit: Bitte Ihr Passwort eingeben, um die Akte wieder zu öffnen.');
    if (!ok) return;

    const { error } = await supabase.from('akten').update({ status: 'Offen', is_locked: false }).eq('id', akteId);
    if (!error) {
      await supabase.from('akten_historie').update({ is_locked: false }).eq('akte_id', akteId);
      await supabase.from('akten_historie').insert([
        {
          akte_id: akteId,
          user_id: session.user.id,
          typ: 'Intern',
          datum: new Date().toISOString().split('T')[0],
          aktion: 'Akte wiedereröffnet & entsperrt.'
        }
      ]);
      await syncFallakteById(akteId);
      ladeDaten();
      showToast('Akte wurde wieder geöffnet und alle Vorgänge entsperrt.', 'success');
    } else {
      showToast('Fehler beim Wiederöffnen der Akte: ' + error.message, 'error');
    }
  };

  const toggleAkteStatus = async (akteId, currentStatus) => {
    const neuerStatus = currentStatus === 'Erledigt' ? 'Offen' : 'Erledigt';

    if (neuerStatus === 'Offen') {
      await reopenErledigteAkte(akteId);
    } else {
      const bestaetigung = window.confirm(
        "Akte auf 'Erledigt' setzen? Die Akte und alle Vorgänge werden dadurch versiegelt. Einsicht und Downloads bleiben weiterhin möglich, aber eine Wiedereröffnung zur Bearbeitung erfordert Ihre Passwort-Bestätigung. Fortfahren?"
      );
      if (!bestaetigung) return;

      const { error } = await supabase
        .from('akten')
        .update({ status: neuerStatus, is_locked: true })
        .eq('id', akteId);
      if (!error) {
        await supabase.from('akten_historie').update({ is_locked: true }).eq('akte_id', akteId);

        const d = new Date();
        d.setFullYear(d.getFullYear() + 10);
        const wvDatum = d.toISOString().split('T')[0];
        await supabase.from('akten_historie').insert([
          {
            akte_id: akteId,
            user_id: session.user.id,
            typ: 'Intern',
            datum: new Date().toISOString().split('T')[0],
            aktion: 'Akte geschlossen. Automatische Wiedervorlage zur Löschung (Ablauf Aufbewahrungsfrist).',
            wiedervorlage: wvDatum,
            is_locked: true
          }
        ]);
        await syncFallakteById(akteId);
        ladeDaten();
        showToast('Akte und alle Vorgänge versiegelt und geschlossen.', 'success');
      } else {
        showToast('Fehler beim Ändern des Akten-Status: ' + error.message, 'error');
      }
    }
  };

  const handleAkteStammdatenEdit = async (akteId, feld, wert) => {
    const aktuelleAkte = akten.find((a) => a.id === akteId);

    if (feld === 'is_locked') {
      if (wert === false) {
        if (aktuelleAkte?.status === 'Erledigt') {
          await reopenErledigteAkte(akteId);
          return;
        }
        const ok = await checkAdminAuth(
          'Sicherheit: Wollen Sie die Sperre dieser Akte öffnen? Bitte Passwort eingeben.'
        );
        if (!ok) return;
      } else if (wert === true && aktuelleAkte?.status !== 'Erledigt') {
        const alsErledigtSchliessen = window.confirm(
          "Akte versiegeln und direkt auf 'Erledigt' setzen? (OK = Auf 'Erledigt' setzen & versiegeln, Abbrechen = Vorgang abbrechen)"
        );
        if (!alsErledigtSchliessen) return;
        await toggleAkteStatus(akteId, aktuelleAkte?.status || 'Offen');
        return;
      }
    }

    if (feld === 'unser_zeichen' && wert && String(wert).trim() !== '') {
      const trimmedZeichen = String(wert).trim();
      const isSubakteTarget =
        Boolean(aktuelleAkte?.parent_akte_id) || isUnterakteZeichenPattern(trimmedZeichen);
      const candidateNum = parseAktenNummer(trimmedZeichen);
      const konfligierendeAkte = akten.find((a) => {
        if (a.id === akteId || a.is_demo_showcase) return false;
        if (cleanZeichenString(a.unser_zeichen) === cleanZeichenString(trimmedZeichen)) return true;
        // Unterakten (-U01) teilen sich regulär die 4-stellige Stammakten-Nummer mit ihrer Familie
        const isOtherSubakte =
          Boolean(a.parent_akte_id) || isUnterakteZeichenPattern(a.unser_zeichen);
        if (
          !isSubakteTarget &&
          !isOtherSubakte &&
          candidateNum !== null &&
          parseAktenNummer(a.unser_zeichen) === candidateNum
        ) {
          return true;
        }
        return false;
      });

      if (konfligierendeAkte) {
        showToast(
          `Speichern blockiert: Die Aktennummer / das Zeichen kollidiert mit der bestehenden Akte [${konfligierendeAkte.unser_zeichen}] (${konfligierendeAkte.gegner_name || 'Unbekannt'}).`,
          'error'
        );
        ladeDaten();
        return;
      }
    }

    const dbWert = typeof wert === 'boolean' ? wert : wert !== '' ? wert : null;
    const { error } = await supabase.from('akten').update({ [feld]: dbWert }).eq('id', akteId);
    if (!error) {
      syncFallakteById(akteId);
      ladeDaten();
    } else {
      showToast('Fehler beim Speichern: ' + error.message, 'error');
    }
  };

  // --- LÖSCHEN, MERGE & NACHTRAGS-UPLOAD ---
  const loescheAkte = async (id) => {
    if (!window.confirm('Ganze Akte löschen?')) return;
    const zielAkte = akten.find((a) => a.id === id);
    await supabase.from('akten').delete().eq('id', id);

    if (zielAkte && !zielAkte.is_demo_showcase) {
      try {
        const baseName = getFallakteStorageFilename(zielAkte);
        const storageKey = isOwnerAccount ? baseName : `u_${String(session.user.id).slice(0, 8)}_${baseName}`;
        await supabase.storage.from('dokumente').remove([storageKey]);
        await supabase
          .from('wissensdatenbank')
          .delete()
          .eq('user_id', session.user.id)
          .eq('datei_name', baseName);
      } catch (_e) {}
    }

    ladeDaten();
    showToast('Akte komplett gelöscht.', 'success');
  };

  const loescheHistorieEintrag = async (histId) => {
    if (!window.confirm('Diesen gesamten Eintrag inkl. aller darin verknüpften Dateien aus der Akte löschen?')) return;
    const { data: oldRow } = await supabase.from('akten_historie').select('akte_id').eq('id', histId).single();
    await supabase.from('akten_historie').delete().eq('id', histId);
    if (oldRow?.akte_id) {
      syncFallakteById(oldRow.akte_id);
    }
    ladeDaten();
    showToast('Eintrag komplett gelöscht!', 'success');
  };

  const loescheDateiAusHistorie = async (histId, aktuelleUrls, urlZumLoeschen) => {
    if (!window.confirm('Diese Datei wirklich aus dem Akten-Eintrag entfernen?')) return;
    const urlArray = aktuelleUrls.split(',');
    const neueUrls = urlArray.filter((url) => url !== urlZumLoeschen);
    const neuerUrlString = neueUrls.length > 0 ? neueUrls.join(',') : null;

    const { data: updatedRows, error: dbError } = await supabase
      .from('akten_historie')
      .update({ dokument_url: neuerUrlString })
      .eq('id', histId)
      .select('akte_id');

    if (!dbError) {
      try {
        const parts = decodeURIComponent(urlZumLoeschen).split('/');
        const fileName = parts[parts.length - 1];
        await supabase.storage.from('dokumente').remove([fileName]);
      } catch (_e) {}
      if (updatedRows?.[0]?.akte_id) {
        syncFallakteById(updatedRows[0].akte_id);
      }
      ladeDaten();
      showToast('Datei erfolgreich entfernt!', 'success');
    } else {
      showToast('Fehler beim Entfernen der Datei: ' + dbError.message, 'error');
    }
  };

  const mergeAkte = async (sourceId) => {
    if (!mergeTargetId) {
      showToast('Bitte wähle zuerst eine Ziel-Akte aus!', 'warning');
      return;
    }
    if (sourceId === mergeTargetId) {
      showToast('Quell- und Ziel-Akte dürfen nicht identisch sein!', 'warning');
      return;
    }

    if (
      !window.confirm(
        'Möchtest du alle Inhalte (Historie & Dokumente) aus dieser Akte in die gewählte Ziel-Akte verschieben? Diese Akte bleibt danach als leere Hülle bestehen.'
      )
    ) {
      return;
    }

    const { error: moveErr } = await supabase
      .from('akten_historie')
      .update({ akte_id: mergeTargetId })
      .eq('akte_id', sourceId);
    if (moveErr) {
      showToast('Fehler beim Verschieben der Inhalte: ' + moveErr.message, 'error');
      return;
    }

    const sourceAkte = akten.find((a) => a.id === sourceId);
    await supabase.from('akten_historie').insert([
      {
        akte_id: mergeTargetId,
        user_id: session.user.id,
        typ: 'Intern',
        datum: new Date().toISOString().split('T')[0],
        aktion: `Akte zusammengeführt: Inhalte aus "${sourceAkte?.thema || 'Unbekannt'}" (${sourceAkte?.unser_zeichen || 'Kein Zeichen'}) wurden integriert.`
      }
    ]);

    await syncFallakteById(mergeTargetId);
    await syncFallakteById(sourceId);
    syncAktenRadarInBackground(mergeTargetId);

    setMergeSourceId(null);
    setMergeTargetId('');
    ladeDaten();
    showToast('Akteninhalte erfolgreich übertragen & Fallakte aktualisiert!', 'success');
  };

  const handleNachtragUploadAkte = async (histId, currentUrls, akteFirma, akteGegner, e) => {
    const file = e.target.files[0];
    if (!file) return;
    setUploadingHistId(histId);
    const isMd = file.name.toLowerCase().endsWith('.md');
    const isPdf = file.name.toLowerCase().endsWith('.pdf');
    const sichererDateiname = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
    const dateiName = `h_${Date.now()}_${sichererDateiname}`;

    if (isMd) {
      const mdInhalt = await file.text();
      const baseInfo = `Nachträglich an Akte angehängt. Gegner: ${akteGegner || 'Unbekannt'}`;
      const mdBlob = new Blob([mdInhalt], { type: 'text/markdown;charset=utf-8' });
      const { error: upErr } = await supabase.storage
        .from('dokumente')
        .upload(dateiName, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });
      let mdPubUrl = null;
      if (!upErr) {
        const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(dateiName);
        mdPubUrl = linkData?.publicUrl || null;
      }
      await insertWissensdatenbankSafe({
        datei_name: file.name,
        firma: akteFirma || 'Allgemein',
        inhalt_text: `${baseInfo}\n\n${mdInhalt}`.substring(0, 8000),
        dokument_url: mdPubUrl
      });
      if (isOwnerAccount) {
        await syncToGithub(file.name, mdInhalt, null, null, showToast);
      }
      ladeDaten();
      showToast('MD-Dokument im Wissensspeicher hinterlegt!', 'success');
    } else {
      const { error: uploadError } = await supabase.storage.from('dokumente').upload(dateiName, file, { upsert: true });
      if (!uploadError) {
        const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(dateiName);
        const newUrl = linkData.publicUrl;
        const updatedUrls = currentUrls ? `${currentUrls},${newUrl}` : newUrl;
        const { data: updatedHist } = await supabase
          .from('akten_historie')
          .update({ dokument_url: updatedUrls })
          .eq('id', histId)
          .select('akte_id');

        let extrahierterText = '';
        if (isPdf) {
          try {
            extrahierterText = await extractTextFromPDF(file);
          } catch (_err) {}
        }
        const infoTxt =
          extrahierterText && extrahierterText.trim().length > 50
            ? `Nachträglich an Akte angehängt. Gegner: ${akteGegner || 'Unbekannt'}\n\n${extrahierterText.substring(0, 3000)}`
            : `Nachträglich an Akte angehängt. Gegner: ${akteGegner || 'Unbekannt'}`;

        await insertWissensdatenbankSafe({
          datei_name: file.name,
          firma: akteFirma || 'Allgemein',
          inhalt_text: infoTxt,
          dokument_url: newUrl
        });

        if (isPdf && extrahierterText && extrahierterText.trim().length > 50) {
          const twinName = dateiName.replace(/\.[^/.]+$/, '') + '.md';
          const mdDisplayName = file.name.replace(/\.[^/.]+$/, '') + '.md';
          const twinBlob = new Blob([extrahierterText], { type: 'text/markdown;charset=utf-8' });
          const { error: twinErr } = await supabase.storage
            .from('dokumente')
            .upload(twinName, twinBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });
          let twinPubUrl = newUrl;
          if (!twinErr) {
            const { data: twinLink } = supabase.storage.from('dokumente').getPublicUrl(twinName);
            if (twinLink?.publicUrl) twinPubUrl = twinLink.publicUrl;
          }
          await insertWissensdatenbankSafe({
            datei_name: mdDisplayName,
            firma: akteFirma || 'Allgemein',
            inhalt_text: infoTxt,
            dokument_url: twinPubUrl
          });
          if (isOwnerAccount) {
            await syncToGithub(mdDisplayName, extrahierterText, newUrl, 'nachtrag_upload', showToast);
          }
        } else if (isOwnerAccount) {
          await syncToGithub(file.name.replace(/\.[^/.]+$/, '') + '.md', infoTxt, newUrl, 'nachtrag_upload', showToast);
        }

        if (updatedHist?.[0]?.akte_id) {
          syncFallakteById(updatedHist[0].akte_id);
          syncAktenRadarInBackground(updatedHist[0].akte_id);
        }

        ladeDaten();
        showToast('Dokument erfolgreich angehängt & Fallakte aktualisiert!', 'success');
      } else {
        showToast('Fehler beim Upload: ' + uploadError.message, 'error');
      }
    }
    setUploadingHistId(null);
    e.target.value = '';
  };

  // Setzt die Eingabemaske nach erfolgreichem Speichern / Einplanen vollständig zurück
  const resetFormMaskeComplete = () => {
    setUnserZeichen('');
    setAktenzeichen('');
    setGegnerName('');
    setGegnerAnsprechpartner('');
    setGegnerTelefon('');
    setGegnerFax('');
    setGegnerEmail('');
    setUnsereFirma('');
    setUnserAnsprechpartner('');
    setUnserTelefon('');
    setUnserEmail('');
    setThema('');
    setAktion('');
    setKanal('');
    setFristExtern('');
    setWiedervorlage('');
    setDateien([]);
    setEmailAnhaenge([]);
    setBriefEntwurf('');
    setJsonImport('');
    setRawText('');
    setTresorPrompt(null);
    setGegnerPrompt(null);
    setFaxZhd('');
    setBezugId('');
    setClearOldFristen(true);
    setVersandPdfUrl(null);
    if (typeof setParentAkteId === 'function') {
      setParentAkteId(null);
    }
    if (typeof setSubakteWeichePrompt === 'function') {
      setSubakteWeichePrompt(null);
    }
    autoGenRef.current = '';
    if (document.getElementById('datei-upload-manuell')) {
      document.getElementById('datei-upload-manuell').value = '';
    }
    if (document.getElementById('email-anhaenge-upload')) {
      document.getElementById('email-anhaenge-upload').value = '';
    }
  };

  // --- SPEICHERN (TWIN-STORAGE + DUPLIKAT-SPERRE + UNTERAKTEN parent_akte_id + AUTO-FALLAKTE) & RESEND-VERSAND ---
  const speichereEintragLogik = async (autoSaveOverrides = null) => {
    setShowUploadReminder(false);
    setLaedt(true);

    const alleUrls = [];
    const uploadedAttachmentsMeta = [];

    if (Array.isArray(autoSaveOverrides?.extraExistingUrls)) {
      for (const existingUrl of autoSaveOverrides.extraExistingUrls) {
        if (existingUrl && !alleUrls.includes(existingUrl)) {
          alleUrls.push(existingUrl);
        }
      }
    }

    const zuSpeicherndeDateien = [...dateien, ...emailAnhaenge];
    const zugewieseneFirma =
      unsereFirma || (tresorPrompt && tresorPrompt.typ === 'neu' ? tresorPrompt.obj.unsere_firma : 'Allgemein');

    const activeVersandPdfUrl =
      autoSaveOverrides && autoSaveOverrides.overridePdfUrl !== undefined
        ? autoSaveOverrides.overridePdfUrl
        : versandPdfUrl;
    const activeTyp =
      autoSaveOverrides && autoSaveOverrides.overrideTyp !== undefined ? autoSaveOverrides.overrideTyp : typ;
    const activeAktionEarly =
      autoSaveOverrides && autoSaveOverrides.overrideAktion !== undefined ? autoSaveOverrides.overrideAktion : aktion;
    const activeKanalEarly =
      autoSaveOverrides && autoSaveOverrides.overrideKanal !== undefined ? autoSaveOverrides.overrideKanal : kanal;
    const overrideRecipientLabel = autoSaveOverrides?.overrideRecipientLabel || null;

    // 1. Mitgelieferte Dateien & E-Mail-/Fax-Anhänge im Storage + Wissensspeicher + GitHub sichern
    if (zuSpeicherndeDateien && zuSpeicherndeDateien.length > 0) {
      for (const f of zuSpeicherndeDateien) {
        const isMd = f.name.toLowerCase().endsWith('.md');
        const isPdf = f.name.toLowerCase().endsWith('.pdf');
        const herkunftLabel =
          activeTyp === 'Ausgang'
            ? `Anhang zu ${activeKanalEarly || 'Ausgangsschreiben'}`
            : 'Upload via Akten-Cockpit';
        const recipientInfoLine = overrideRecipientLabel
          ? `Empfänger (Dritter): ${overrideRecipientLabel} | Akten-Gegner: ${gegnerName || 'Unbekannt'}`
          : `Gegner: ${gegnerName || 'Unbekannt'}`;

        if (isMd) {
          const fileInhalt = await f.text();
          const baseInfo = `${herkunftLabel}. Akte: ${unserZeichen || 'Neu'} | ${recipientInfoLine} | Gegenstand: ${thema || 'Ohne Gegenstand'}`;
          const finalDbText = `${baseInfo}\n\n${fileInhalt}`.substring(0, 8000);
          const sichererDateiname = f.name.replace(/[^a-zA-Z0-9.-]/g, '_');
          const dateiName = `${Date.now()}_${sichererDateiname}`;
          const mdBlob = new Blob([fileInhalt], { type: 'text/markdown;charset=utf-8' });
          const { error: upErr } = await supabase.storage
            .from('dokumente')
            .upload(dateiName, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });

          let mdPubUrl = null;
          if (!upErr) {
            const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(dateiName);
            mdPubUrl = linkData?.publicUrl || null;
            if (mdPubUrl && !alleUrls.includes(mdPubUrl)) alleUrls.push(mdPubUrl);
          }

          await insertWissensdatenbankSafe({
            datei_name: f.name,
            firma: zugewieseneFirma,
            inhalt_text: finalDbText,
            dokument_url: mdPubUrl
          });
          if (isOwnerAccount) {
            await syncToGithub(f.name, fileInhalt, mdPubUrl, 'akten_md_upload', showToast);
          }
        } else {
          const sichererDateiname = f.name.replace(/[^a-zA-Z0-9.-]/g, '_');
          const dateiName = `${Date.now()}_${sichererDateiname}`;
          const { error: uploadError } = await supabase.storage
            .from('dokumente')
            .upload(dateiName, f, { upsert: true });
          if (!uploadError) {
            const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(dateiName);
            const pdfPubUrl = linkData.publicUrl;
            if (pdfPubUrl && !alleUrls.includes(pdfPubUrl)) {
              alleUrls.push(pdfPubUrl);
            }
            uploadedAttachmentsMeta.push({
              filename: f.name,
              storage_path: dateiName,
              public_url: pdfPubUrl,
              content_type: f.type || 'application/octet-stream',
              size: typeof f.size === 'number' ? f.size : 0
            });

            const hatMdGegenstueck = zuSpeicherndeDateien.some(
              (d) => d.name.toLowerCase() === f.name.toLowerCase().replace('.pdf', '.md')
            );
            let extrahierterText = '';
            let finalDbText = `${herkunftLabel}. Akte: ${unserZeichen || 'Neu'} | ${recipientInfoLine} | Gegenstand: ${thema || 'Ohne Gegenstand'}`;

            if (isPdf && !hatMdGegenstueck) {
              showToast(`Lese digitalen Text aus PDF (${f.name}) aus...`, 'success');
              try {
                extrahierterText = await extractTextFromPDF(f);
              } catch (err) {
                console.error('Fehler bei PDF-Extraktion:', err);
              }
            }

            // Bei Eingängen ohne PDF-Textlayer darf OCR-rawText/briefEntwurf als Fallback dienen;
            // bei Ausgangs-Anhängen mischen wir nicht das Anschreiben in den Anhang!
            const textFuerWissen =
              extrahierterText && extrahierterText.trim().length > 50
                ? extrahierterText
                : activeTyp !== 'Ausgang'
                ? rawText || briefEntwurf || ''
                : '';

            if (textFuerWissen) {
              finalDbText = `${herkunftLabel} (Text-Extraktion). Akte: ${unserZeichen || 'Neu'} | ${recipientInfoLine} | Gegenstand: ${thema || 'Ohne Gegenstand'}\n\n${textFuerWissen}`.substring(
                0,
                8000
              );
            }

            await insertWissensdatenbankSafe({
              datei_name: f.name,
              firma: zugewieseneFirma,
              inhalt_text: finalDbText,
              dokument_url: pdfPubUrl
            });

            if (isPdf && !hatMdGegenstueck && textFuerWissen.trim().length > 0) {
              const storageMdName = dateiName.replace(/\.[^/.]+$/, '') + '.md';
              const mdFileName = f.name.replace(/\.[^/.]+$/, '') + '.md';
              const mdInhalt = `${finalDbText}\n\nOriginal-PDF: ${pdfPubUrl}\n\n${textFuerWissen}`;
              const mdBlob = new Blob([mdInhalt], { type: 'text/markdown;charset=utf-8' });
              const { error: twinUpErr } = await supabase.storage
                .from('dokumente')
                .upload(storageMdName, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });

              let mdPubUrl = pdfPubUrl;
              if (!twinUpErr) {
                const { data: twinLinkData } = supabase.storage.from('dokumente').getPublicUrl(storageMdName);
                if (twinLinkData?.publicUrl) mdPubUrl = twinLinkData.publicUrl;
              }

              await insertWissensdatenbankSafe({
                datei_name: mdFileName,
                firma: zugewieseneFirma,
                inhalt_text: finalDbText,
                dokument_url: mdPubUrl
              });
              if (isOwnerAccount) {
                await syncToGithub(mdFileName, mdInhalt, pdfPubUrl, 'anhang_pdf_twin', showToast);
              }
            }
          }
        }
      }
    }

    // 2. Versendetes Hauptschreiben (E-Mail / E-Fax) bzw. Entwurf garantiert als PDF + Einzel-MD sichern
    if (activeVersandPdfUrl) {
      // Hauptschreiben-PDF an erste Position der Akten-Historie setzen (vor eventuellen Anhängen)
      const withoutDup = alleUrls.filter((u) => u !== activeVersandPdfUrl);
      alleUrls.length = 0;
      alleUrls.push(activeVersandPdfUrl, ...withoutDup);

      const urlParts = decodeURIComponent(activeVersandPdfUrl).split('/');
      const rawStoragePdfName = urlParts[urlParts.length - 1].split('?')[0];
      const fallbackPrefix = activeTyp === 'Ausgang' ? 'Ausgang' : activeTyp === 'Eingang' ? 'Eingang' : 'Dokument';
      const fallbackBase = `${fallbackPrefix}_${new Date().toISOString().split('T')[0]}_${(thema || 'Schreiben')
        .replace(/[^a-zA-Z0-9]/g, '_')
        .substring(0, 30)}`;

      const finalPdfDbName =
        rawStoragePdfName && rawStoragePdfName.toLowerCase().endsWith('.pdf')
          ? rawStoragePdfName
          : `${fallbackBase}.pdf`;
      const finalMdDbName = finalPdfDbName.replace(/\.[^/.]+$/, '') + '.md';

      const volltextQuelle =
        activeTyp === 'Ausgang'
          ? briefEntwurf || rawText || ''
          : rawText && rawText.trim().length > 0
          ? rawText
          : briefEntwurf || '';

      const metaRecipientBlock = overrideRecipientLabel
        ? `Empfänger (Dritter): ${overrideRecipientLabel}\nAkten-Gegner: ${gegnerName || 'Unbekannt'}`
        : `Empfänger / Gegner: ${gegnerName || 'Unbekannt'}`;

      const metaHeader =
        `${activeTyp}-Dokument (${activeKanalEarly || 'Direktversand'})\n` +
        `Datum: ${datum || new Date().toISOString().split('T')[0]}\n` +
        `Unser Zeichen: ${unserZeichen || 'Neu'} | Aktenzeichen Gegner: ${aktenzeichen || '-'}\n` +
        `Mandant / Firma: ${zugewieseneFirma}\n` +
        `${metaRecipientBlock}` +
        `${activeAktionEarly ? `\nVorgang: ${activeAktionEarly}` : ''}` +
        `\nGegenstand: ${thema || 'Ohne Gegenstand'}`;

      const briefTxt = `${metaHeader}\n\n${volltextQuelle}`.substring(0, 8000);

      await insertWissensdatenbankSafe({
        datei_name: finalPdfDbName,
        firma: zugewieseneFirma,
        inhalt_text: briefTxt,
        dokument_url: activeVersandPdfUrl
      });

      const mdInhalt = `${metaHeader}\nOriginal-PDF: ${activeVersandPdfUrl}\n\n--- SCHRIFTSTÜCK VOLLTEXT ---\n${volltextQuelle}`;
      if (isOwnerAccount) {
        await syncToGithub(finalMdDbName, mdInhalt, activeVersandPdfUrl, 'versand_twin_md', showToast);
      }

      let twinMdPublicUrl = activeVersandPdfUrl.replace(/\.pdf(\?.*)?$/i, '.md');
      try {
        const twinFileName = rawStoragePdfName
          ? rawStoragePdfName.replace(/\.[^/.]+$/, '') + '.md'
          : finalMdDbName;
        const twinBlob = new Blob([mdInhalt], { type: 'text/markdown;charset=utf-8' });
        const { error: twinErr } = await supabase.storage
          .from('dokumente')
          .upload(twinFileName, twinBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });
        if (!twinErr) {
          const { data: mdLinkData } = supabase.storage.from('dokumente').getPublicUrl(twinFileName);
          if (mdLinkData?.publicUrl) twinMdPublicUrl = mdLinkData.publicUrl;
        }
      } catch (e) {
        console.error('Twin Upload für PDF fehlgeschlagen', e);
      }

      await insertWissensdatenbankSafe({
        datei_name: finalMdDbName,
        firma: zugewieseneFirma,
        inhalt_text: briefTxt,
        dokument_url: twinMdPublicUrl
      });
    } else if (
      briefEntwurf &&
      briefEntwurf.trim() !== '' &&
      !autoSaveOverrides?.skipDraftTwinBecauseQueued
    ) {
      const prefix = activeTyp === 'Eingang' ? 'Eingang' : activeTyp === 'Ausgang' ? 'Ausgang' : 'Entwurf';
      const fileName = `${prefix}_${Date.now()}_${(thema || 'Schreiben').replace(/[^a-zA-Z0-9]/g, '_').substring(0, 30)}.md`;

      let fileContent =
        `${prefix}-Dokument${activeKanalEarly ? ` (${activeKanalEarly})` : ''}\n` +
        `Datum: ${datum || new Date().toISOString().split('T')[0]}\n` +
        `Unser Zeichen: ${unserZeichen || 'Neu'} | Aktenzeichen Gegner: ${aktenzeichen || '-'}\n` +
        `Mandant / Firma: ${zugewieseneFirma}\n` +
        (overrideRecipientLabel
          ? `Empfänger (Dritter): ${overrideRecipientLabel}\nAkten-Gegner: ${gegnerName || 'Unbekannt'}\n`
          : `Gegner: ${gegnerName || 'Unbekannt'}\n`) +
        `Gegenstand: ${thema || 'Ohne Gegenstand'}\n\n` +
        `Zusammenfassung / Text:\n${briefEntwurf}`;
      if (rawText) {
        fileContent += `\n\n--- ORIGINAL VOLLTEXT (OCR) ---\n${rawText}`;
      }

      if (isOwnerAccount) {
        await syncToGithub(fileName, fileContent, null, 'entwurf_md', showToast);
      }

      const entBlob = new Blob([fileContent], { type: 'text/markdown;charset=utf-8' });
      const { error: entError } = await supabase.storage
        .from('dokumente')
        .upload(fileName, entBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });
      let entPubUrl = null;
      if (!entError) {
        const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(fileName);
        entPubUrl = linkData?.publicUrl || null;
      }

      // Falls keine andere Datei-URL vorliegt (oder bei unversendetem Ausgang mit Anhängen), MD-Link direkt am Historieneintrag verknüpfen
      if (entPubUrl && (alleUrls.length === 0 || activeTyp === 'Ausgang') && !alleUrls.includes(entPubUrl)) {
        if (activeTyp === 'Ausgang') {
          alleUrls.unshift(entPubUrl);
        } else {
          alleUrls.push(entPubUrl);
        }
      }

      // Auch dann in wissensdatenbank sichern, wenn zusätzlich Anhänge hochgeladen wurden (vorheriger Bug behoben!)
      if (activeTyp === 'Ausgang' || zuSpeicherndeDateien.length === 0) {
        await insertWissensdatenbankSafe({
          datei_name: fileName,
          firma: zugewieseneFirma,
          inhalt_text: fileContent.substring(0, 8000),
          dokument_url: entPubUrl
        });
      }
    }

    const dokumentUrl = alleUrls.length > 0 ? alleUrls.join(',') : null;
    let aktuelleAkteId = selectedAkteId;
    const cleanedOwnApForDb = sanitizeOwnContactName(unserAnsprechpartner, gegnerAnsprechpartner, gegnerName) || null;

    const effectiveParentAkteId =
      autoSaveOverrides && autoSaveOverrides.overrideParentAkteId !== undefined
        ? autoSaveOverrides.overrideParentAkteId
        : parentAkteId;

    if (modus === 'neu') {
      let finalesUnserZeichen = unserZeichen ? String(unserZeichen).trim() : '';
      let resolvedParentAkteId = effectiveParentAkteId || null;

      // Falls eine Unterakte (-U01) angelegt wird und noch kein Zeichen gesetzt ist, serverseitig nächstes -Uxx-Zeichen holen
      if (resolvedParentAkteId && !finalesUnserZeichen) {
        try {
          const { data: nextSubInfo } = await supabase.rpc('get_next_unterakte_zeichen', {
            p_parent_akte_id: resolvedParentAkteId
          });
          if (nextSubInfo?.next_unser_zeichen) {
            finalesUnserZeichen = nextSubInfo.next_unser_zeichen;
            setUnserZeichen(finalesUnserZeichen);
          }
          if (nextSubInfo?.root_akte_id) {
            resolvedParentAkteId = nextSubInfo.root_akte_id;
          }
        } catch (_nextSubErr) {}
      }

      const isSubakteCreation =
        Boolean(resolvedParentAkteId) || isUnterakteZeichenPattern(finalesUnserZeichen);

      // Falls der Nutzer manuell ein -U01-Zeichen ohne gesetzte parentAkteId eingetragen hat, Stammakte lokal auflösen
      if (!resolvedParentAkteId && isSubakteCreation && finalesUnserZeichen) {
        const strippedBase = finalesUnserZeichen.replace(/-[uU]\d{1,4}$/, '').trim().toLowerCase();
        const localRoot = akten.find(
          (a) =>
            !a.is_demo_showcase &&
            !a.parent_akte_id &&
            String(a.unser_zeichen || '').trim().toLowerCase() === strippedBase
        );
        if (localRoot?.id) {
          resolvedParentAkteId = localRoot.id;
        }
      }

      if (finalesUnserZeichen) {
        if (isSubakteCreation) {
          // Bei Unterakten (-U01) ist die gleiche 4-stellige Stammnummer gewollt; geprüft wird nur auf exakte Zeichen-Kollision!
          const exactSubDup = akten.find(
            (a) =>
              !a.is_demo_showcase &&
              cleanZeichenString(a.unser_zeichen) === cleanZeichenString(finalesUnserZeichen)
          );
          if (exactSubDup && resolvedParentAkteId) {
            try {
              const { data: freshSubInfo } = await supabase.rpc('get_next_unterakte_zeichen', {
                p_parent_akte_id: resolvedParentAkteId
              });
              if (freshSubInfo?.next_unser_zeichen) {
                finalesUnserZeichen = freshSubInfo.next_unser_zeichen;
                setUnserZeichen(finalesUnserZeichen);
              }
            } catch (_subDupErr) {}
          } else if (exactSubDup) {
            setLaedt(false);
            showToast(
              `Das Unterakten-Zeichen [${finalesUnserZeichen}] existiert bereits. Bitte nächste Nummer (z. B. -U02) wählen.`,
              'warning'
            );
            return null;
          }
        } else {
          const gepruefteNummer = parseAktenNummer(finalesUnserZeichen);
          const duplikatAkte = akten.find((a) => {
            if (a.is_demo_showcase) return false;
            if (cleanZeichenString(a.unser_zeichen) === cleanZeichenString(finalesUnserZeichen)) return true;
            const isExistingSubakte =
              Boolean(a.parent_akte_id) || isUnterakteZeichenPattern(a.unser_zeichen);
            if (
              !isExistingSubakte &&
              gepruefteNummer !== null &&
              parseAktenNummer(a.unser_zeichen) === gepruefteNummer
            ) {
              return true;
            }
            return false;
          });

          if (duplikatAkte) {
            let maxFreieNum = 0;
            akten.forEach((a) => {
              if (a.is_demo_showcase) return;
              const n = parseAktenNummer(a.unser_zeichen);
              if (n !== null && n > maxFreieNum) maxFreieNum = n;
            });
            const naechsteFreieStr = String(maxFreieNum + 1).padStart(4, '0');
            const vorgeschlagenesZeichen = finalesUnserZeichen.match(/^\d+-/)
              ? finalesUnserZeichen.replace(/^\d+-/, `${naechsteFreieStr}-`)
              : `${naechsteFreieStr}-${finalesUnserZeichen}`;

            const autoKorrekturOk = window.confirm(
              `ACHTUNG – Doppelte Aktennummer verhindert!\n\n` +
                `Die Nummer aus "${finalesUnserZeichen}" ist bereits bei der Akte [${duplikatAkte.unser_zeichen}] (${duplikatAkte.gegner_name || 'Unbekannt'}) vergeben.\n\n` +
                `Soll diese neue Akte stattdessen automatisch mit der nächsten freien Nummer "${vorgeschlagenesZeichen}" angelegt werden?`
            );

            if (!autoKorrekturOk) {
              setLaedt(false);
              showToast('Speichern abgebrochen – bitte ein freies Aktenzeichen wählen.', 'warning');
              return null;
            }
            finalesUnserZeichen = vorgeschlagenesZeichen;
            setUnserZeichen(vorgeschlagenesZeichen);
          }
        }
      }

      const parentRootObj = resolvedParentAkteId
        ? akten.find((a) => String(a.id) === String(resolvedParentAkteId))
        : null;

      const { data: neueAkte, error: aktenError } = await supabase
        .from('akten')
        .insert([
          {
            user_id: session.user.id,
            parent_akte_id: resolvedParentAkteId,
            unser_zeichen: finalesUnserZeichen || null,
            aktenzeichen: aktenzeichen || null,
            gegner_name: gegnerName || null,
            gegner_ansprechpartner: gegnerAnsprechpartner || null,
            gegner_telefon: gegnerTelefon || null,
            gegner_email: gegnerEmail || null,
            unsere_firma: unsereFirma || null,
            unser_ansprechpartner: cleanedOwnApForDb,
            unser_telefon: unserTelefon || null,
            unser_email: unserEmail || null,
            thema: thema || null,
            status: 'Offen',
            ...(Array.isArray(parentRootObj?.beteiligte) && parentRootObj.beteiligte.length > 0
              ? { beteiligte: parentRootObj.beteiligte }
              : {})
          }
        ])
        .select();
      if (aktenError) {
        showToast('Fehler Akte: ' + aktenError.message, 'error');
        setLaedt(false);
        return null;
      }
      aktuelleAkteId = neueAkte[0].id;
    } else if (clearOldFristen && aktuelleAkteId) {
      await supabase
        .from('akten_historie')
        .update({ frist_extern: null, wiedervorlage: null })
        .eq('akte_id', aktuelleAkteId);
    }

    const rawActiveAktion =
      autoSaveOverrides && autoSaveOverrides.overrideAktion !== undefined ? autoSaveOverrides.overrideAktion : aktion;
    const activeKanal =
      autoSaveOverrides && autoSaveOverrides.overrideKanal !== undefined ? autoSaveOverrides.overrideKanal : kanal;
    const activeWv =
      autoSaveOverrides && autoSaveOverrides.overrideWv !== undefined ? autoSaveOverrides.overrideWv : wiedervorlage;

    const isManualPhysicalOutbound = /(post|brief|einschreiben|bote|kurier|persönlich)/i.test(String(activeKanal || ''));
    const isUnsentDigitalOutbound =
      activeTyp === 'Ausgang' &&
      !activeVersandPdfUrl &&
      !autoSaveOverrides?.skipDraftTwinBecauseQueued &&
      !autoSaveOverrides?.overrideAktion &&
      !isManualPhysicalOutbound;

    const activeAktion =
      isUnsentDigitalOutbound && !String(rawActiveAktion || '').startsWith('[ENTWURF – NICHT VERSENDET]')
        ? `[ENTWURF – NICHT VERSENDET] ${rawActiveAktion || 'Ausgangsschreiben (noch nicht versendet)'}`
        : rawActiveAktion;

    const { data: insertedHistRows, error: histError } = await supabase
      .from('akten_historie')
      .insert([
        {
          akte_id: aktuelleAkteId,
          user_id: session.user.id,
          typ: activeTyp,
          datum: datum || null,
          aktion: activeAktion || null,
          kanal: activeKanal || null,
          frist_extern: fristExtern || null,
          wiedervorlage: activeWv || null,
          dokument_url: dokumentUrl,
          brief_entwurf: briefEntwurf || null,
          bezug_id: modus === 'neu' ? null : bezugId || null
        }
      ])
      .select('id');
    const neueHistorieId = insertedHistRows?.[0]?.id || null;

    if (!histError) {
      if (modus !== 'neu' && bezugId) {
        await supabase.from('akten_historie').update({ frist_extern: null, wiedervorlage: null }).eq('id', bezugId);
      }

      if (aktuelleAkteId) {
        syncFallakteById(aktuelleAkteId);
        syncAktenRadarInBackground(aktuelleAkteId);
      }

      const preventWarRoom = autoSaveOverrides && autoSaveOverrides.preventWarRoom;

      if (activeTyp === 'Eingang' && !preventWarRoom) {
        setActiveWarRoomDossier({
          akte_id: aktuelleAkteId,
          unsere_firma: unsereFirma || (tresorPrompt && tresorPrompt.typ === 'neu' ? tresorPrompt.obj.unsere_firma : ''),
          unser_ansprechpartner: cleanedOwnApForDb || '',
          aktenzeichen: aktenzeichen,
          kontakt: gegnerName,
          thema: thema,
          frist_extern: fristExtern,
          brief_entwurf: briefEntwurf,
          raw_text: rawText || briefEntwurf
        });
        setIsWarRoomOpen(true);
      }

      if (autoSaveOverrides?.deferReset) {
        return {
          akteId: aktuelleAkteId,
          historieId: neueHistorieId,
          uploadedAttachmentsMeta,
          dokumentUrl,
          finalizeReset: resetFormMaskeComplete
        };
      }

      resetFormMaskeComplete();
      ladeDaten();
      showToast('Akteneintrag & Fallakte erfolgreich gespeichert!', 'success');
      setLaedt(false);
      return {
        akteId: aktuelleAkteId,
        historieId: neueHistorieId,
        uploadedAttachmentsMeta,
        dokumentUrl
      };
    } else {
      showToast('Fehler beim Speichern der Historie: ' + histError.message, 'error');
      setLaedt(false);
      return null;
    }
  };

  const proceedToSaveOrTriage = () => {
    setShowUploadReminder(false);
    if (typ === 'Eingang') {
      setShowTriageModal(true);
    } else {
      speichereEintragLogik();
    }
  };

  const handleSpeichernCheck = (e) => {
    e.preventDefault();
    const isManualPhysicalOutbound = /(post|brief|einschreiben|bote|kurier|persönlich)/i.test(String(kanal || ''));
    if (typ === 'Ausgang' && !versandPdfUrl && !isManualPhysicalOutbound) {
      const saveDraftAnyway = window.confirm(
        'ACHTUNG: Dieser Ausgang wurde noch NICHT per E-Mail oder Fax versendet!\n\n' +
          'Wenn du das Schreiben jetzt wirklich verschicken willst, klicke auf „Abbrechen“ und nutze stattdessen den E-Mail- oder Fax-Versand-Button (dadurch wird automatisch das Schreiben.pdf erzeugt und gespeichert).\n\n' +
          'Soll der Vorgang wirklich nur als unversendeter [ENTWURF – NICHT VERSENDET] gespeichert werden?'
      );
      if (!saveDraftAnyway) {
        showToast('Speichern abgebrochen – bitte den E-Mail- oder Fax-Versand-Button zum Senden nutzen.', 'warning');
        return;
      }
    }
    if (dateien.length === 0 && emailAnhaenge.length === 0 && !versandPdfUrl) {
      setShowUploadReminder(true);
    } else {
      proceedToSaveOrTriage();
    }
  };

  // --- SOFORTIGER RESEND-/FAX-VERSAND ODER ZEITGESTEUERTE EINREIHUNG IN OUTBOUND_QUEUE (STUFE 5.3 + 6.5b DRITT-EMPFÄNGER) ---
  const handleResendVersand = async (versandArt, scheduleOptions = null) => {
    if (!briefEntwurf || briefEntwurf.trim() === '') {
      showToast('Bitte gib zuerst einen Text im Schreibfenster ein!', 'warning');
      return;
    }

    // Stufe 6.5b: Optionaler Dritt-Empfänger (Anwalt, Steuerberater, Gericht etc.) ohne Überschreiben der Gegner-Stammdaten
    const thirdParty =
      scheduleOptions?.recipientOverride && scheduleOptions.recipientOverride.isThirdParty
        ? scheduleOptions.recipientOverride
        : null;
    const isThirdPartySend = Boolean(thirdParty);

    const effectiveRecipientName = isThirdPartySend
      ? String(thirdParty.name || '').trim() || 'Dritter'
      : gegnerName;
    const effectiveRecipientRole = isThirdPartySend
      ? String(thirdParty.rolle || 'Dritter').trim()
      : '';
    const effectiveRecipientAp = isThirdPartySend
      ? String(thirdParty.ansprechpartner || '').trim()
      : faxZhd || gegnerAnsprechpartner;
    const effectiveRecipientEmail = isThirdPartySend
      ? String(thirdParty.email || '').trim()
      : gegnerEmail;
    const effectiveRecipientFaxRaw = isThirdPartySend
      ? String(thirdParty.fax || '').trim()
      : gegnerFax;
    const thirdPartyTag = isThirdPartySend
      ? `[An Dritte: ${effectiveRecipientRole} – ${effectiveRecipientName}] `
      : '';
    const thirdPartyMetaLabel = isThirdPartySend
      ? `${effectiveRecipientRole}: ${effectiveRecipientName}${effectiveRecipientAp ? ` (${effectiveRecipientAp})` : ''}`
      : null;

    if (!effectiveRecipientEmail && versandArt === 'email') {
      showToast(
        isThirdPartySend
          ? 'Bitte trage zuerst eine E-Mail-Adresse des gewählten Dritten ein!'
          : 'Bitte trage zuerst eine E-Mail-Adresse der Gegenseite / Behörde ein!',
        'warning'
      );
      return;
    }
    if (!effectiveRecipientFaxRaw && versandArt === 'fax') {
      showToast(
        isThirdPartySend
          ? 'Bitte trage zuerst eine Faxnummer des gewählten Dritten ein!'
          : 'Bitte trage zuerst eine Faxnummer der Gegenseite ein!',
        'warning'
      );
      return;
    }

    const isScheduledSend = Boolean(
      scheduleOptions &&
        scheduleOptions.sendMode &&
        scheduleOptions.sendMode !== 'immediate' &&
        scheduleOptions.scheduledForIso
    );

    let targetScheduledIso = scheduleOptions?.scheduledForIso || null;
    if (isScheduledSend) {
      const parsedTs = Date.parse(targetScheduledIso);
      if (isNaN(parsedTs)) {
        showToast('Bitte wähle einen gültigen Versandzeitpunkt aus.', 'warning');
        return;
      }
      if (scheduleOptions.sendMode === 'custom' && parsedTs < Date.now() + 30 * 1000) {
        showToast(
          'Der gewählte Wunschtermin liegt in der Vergangenheit. Bitte zukünftige Uhrzeit wählen oder „Sofort senden“ nutzen.',
          'warning'
        );
        return;
      }
      if (parsedTs <= Date.now()) {
        targetScheduledIso = new Date(Date.now() + 60 * 1000).toISOString();
      }
    }

    const editingQueueJob = scheduleOptions?.editingQueueJob || null;

    setLaedt(true);
    try {
      const formattedFax = formatRufnummer(effectiveRecipientFaxRaw);
      const rawFax = formattedFax ? formattedFax.replace(/[^0-9+]/g, '') : '';
      const targetAddress = versandArt === 'email' ? effectiveRecipientEmail : `${rawFax}@simple-fax.de`;
      const betreff = `Unser Zeichen: ${unserZeichen || 'Neu'} / AZ: ${aktenzeichen || 'Neu'} — ${thema || 'Schreiben'}`;

      const safeUnserAnsprechpartner = sanitizeOwnContactName(
        unserAnsprechpartner,
        effectiveRecipientAp || gegnerAnsprechpartner,
        effectiveRecipientName || gegnerName
      );

      const firmaSearch = (unsereFirma || '').toLowerCase().trim();
      const isBamQuery = isOwnerBamEntity(unsereFirma, unserEmail, unserZeichen);

      const matchedMandant =
        mandanten.find((m) => {
          if (fuzzyMatch(m.firmenname, unsereFirma)) return true;
          if (isOwnerAccount && m.firmenname) {
            const mLow = m.firmenname.toLowerCase();
            if (
              (firmaSearch === 'wus' || firmaSearch === 'w&s' || firmaSearch === 'wosfi') &&
              mLow.includes('wilsdorf') &&
              mLow.includes('sommer')
            ) {
              return true;
            }
            if (firmaSearch === 'sbs' && mLow.includes('smartbizz')) return true;
            if (
              isBamQuery &&
              (/\bbam\b/i.test(mLow) || (mLow.includes('market') && (mLow.includes('brand') || mLow.includes('brenn'))))
            ) {
              return true;
            }
            if (firmaSearch === 'jw' && mLow.includes('jens wilsdorf')) return true;
          }
          return false;
        }) || (mandanten.length === 1 && !unsereFirma ? mandanten[0] : null);

      const isBamActive =
        isBamQuery ||
        Boolean(matchedMandant && isOwnerBamEntity(matchedMandant.firmenname, matchedMandant.email, unserZeichen));

      // Dynamische Mandanten-Unterschrift mit harter Schutzsperre für Jens' persönliche Signatur
      const rawCandidateSig = String(matchedMandant?.signatur_url || SIGNATUR_URL || '').trim();
      const effectiveSignatureUrl =
        !isOwnerAccount && rawCandidateSig.toLowerCase().includes('jw-signum')
          ? null
          : rawCandidateSig || null;

      const userLoginEmail = session?.user?.email ? String(session.user.email).trim() : '';
      const rawProfilOrFormMail = String(unserEmail || matchedMandant?.email || '').trim();
      let resolvedMandantEmail = rawProfilOrFormMail || null;

      if (isBamActive) {
        if (
          !rawProfilOrFormMail ||
          rawProfilOrFormMail.toLowerCase() === 'jenswilsdorfdd@gmail.com' ||
          rawProfilOrFormMail.toLowerCase().endsWith('@in.sonar-hub.de')
        ) {
          resolvedMandantEmail = 'bamgmbhdd@gmail.com';
        }
      } else if (resolvedMandantEmail && resolvedMandantEmail.toLowerCase().endsWith('@in.sonar-hub.de')) {
        resolvedMandantEmail = userLoginEmail || null;
      }

      const mandantProfil = matchedMandant
        ? {
            ...matchedMandant,
            email: resolvedMandantEmail || matchedMandant.email || unserEmail || null,
            signatur_url: effectiveSignatureUrl,
            ansprechpartner:
              sanitizeOwnContactName(
                matchedMandant.ansprechpartner,
                effectiveRecipientAp || gegnerAnsprechpartner,
                effectiveRecipientName || gegnerName
              ) ||
              safeUnserAnsprechpartner ||
              null
          }
        : resolvedMandantEmail || safeUnserAnsprechpartner || effectiveSignatureUrl
        ? {
            firmenname: unsereFirma || null,
            email: resolvedMandantEmail || null,
            signatur_url: effectiveSignatureUrl,
            ansprechpartner: safeUnserAnsprechpartner || null
          }
        : null;

      const cleanTextForPdf = String(briefEntwurf || '')
        .replace(/🔴/g, '***')
        .replace(/\*\*(.*?)\*\*/g, '$1');

      const defaultFirmaName = isOwnerAccount
        ? isBamActive
          ? 'Brand & Market GmbH i.L.'
          : 'Jens Wilsdorf'
        : matchedMandant?.firmenname || safeUnserAnsprechpartner || 'Mandant';

      const resolvedSenderFirma = unsereFirma || matchedMandant?.firmenname || defaultFirmaName;

      const alleAnhangDateien = [...emailAnhaenge, ...dateien].filter(
        (f) => f && f.name && !f.name.toLowerCase().endsWith('.md')
      );

      const serializedThirdPartyContext = isThirdPartySend
        ? {
            isThirdParty: true,
            id: thirdParty.id || null,
            rolle: effectiveRecipientRole,
            name: effectiveRecipientName,
            ansprechpartner: effectiveRecipientAp,
            email: effectiveRecipientEmail,
            fax: formattedFax || rawFax || '',
            notiz: String(thirdParty.notiz || '').trim()
          }
        : null;

      // =======================================================================
      // STUFE 5.3 – PFAD A: ZEITGESTEUERTE EINREIHUNG IN PUBLIC.OUTBOUND_QUEUE
      // =======================================================================
      if (isScheduledSend) {
        const schedDisplayDe = new Date(targetScheduledIso).toLocaleString('de-DE', {
          timeZone: 'Europe/Berlin',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        });

        const plannedAktion =
          versandArt === 'fax'
            ? `⏳ ${thirdPartyTag}Cloud-Fax eingeplant für ${schedDisplayDe} Uhr an ${formattedFax || rawFax} (bis Versand anhaltbar)`
            : `⏳ ${thirdPartyTag}E-Mail eingeplant für ${schedDisplayDe} Uhr an ${targetAddress} (bis Versand anhaltbar)`;

        const plannedKanal =
          versandArt === 'fax' ? 'Cloud-Fax (Zeitgesteuert)' : 'E-Mail (Zeitgesteuert)';

        const carriedMeta = Array.isArray(editingQueueJob?.attachments_meta)
          ? editingQueueJob.attachments_meta
          : [];
        const carriedUrls = carriedMeta.map((m) => m?.public_url).filter(Boolean);

        const isInPlaceQueueUpdate = Boolean(
          editingQueueJob?.id &&
            editingQueueJob?.historie_id &&
            modus === 'bestehend' &&
            selectedAkteId &&
            String(selectedAkteId) === String(editingQueueJob.akte_id || '')
        );

        // Fall A1: Direkte Aktualisierung eines bestehenden, angehaltenen Queue-Auftrags in derselben Akte
        if (isInPlaceQueueUpdate) {
          const newUploadedMeta = [];
          for (const f of alleAnhangDateien) {
            const safeName = `${Date.now()}_${f.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`;
            const { error: upErr } = await supabase.storage
              .from('dokumente')
              .upload(safeName, f, { upsert: true });
            if (!upErr) {
              const { data: pubData } = supabase.storage.from('dokumente').getPublicUrl(safeName);
              const pubUrl = pubData?.publicUrl || null;
              newUploadedMeta.push({
                filename: f.name,
                storage_path: safeName,
                public_url: pubUrl,
                content_type: f.type || 'application/octet-stream',
                size: typeof f.size === 'number' ? f.size : 0
              });
            }
          }

          const mergedMeta = [...carriedMeta, ...newUploadedMeta];
          const mergedDocUrls = Array.from(
            new Set(mergedMeta.map((m) => m?.public_url).filter(Boolean))
          );

          const histUpdatePayload = {
            typ: 'Ausgang',
            datum: datum || new Date().toISOString().split('T')[0],
            aktion: plannedAktion,
            kanal: plannedKanal,
            frist_extern: fristExtern || null,
            wiedervorlage: wiedervorlage || null,
            brief_entwurf: briefEntwurf || null
          };
          if (mergedDocUrls.length > 0) {
            histUpdatePayload.dokument_url = mergedDocUrls.join(',');
          }

          await supabase
            .from('akten_historie')
            .update(histUpdatePayload)
            .eq('id', editingQueueJob.historie_id);

          const { error: qUpdErr } = await supabase
            .from('outbound_queue')
            .update({
              channel: versandArt === 'fax' ? 'fax' : 'email',
              schedule_mode: scheduleOptions.sendMode === 'custom' ? 'custom' : 'next_window',
              status: 'scheduled',
              paused_at: null,
              scheduled_for: targetScheduledIso,
              unser_zeichen: unserZeichen || null,
              aktenzeichen: aktenzeichen || null,
              thema: thema || null,
              unsere_firma: resolvedSenderFirma || null,
              unser_ansprechpartner: safeUnserAnsprechpartner || null,
              unser_telefon: unserTelefon || null,
              unser_email: resolvedMandantEmail || unserEmail || null,
              gegner_name: effectiveRecipientName || null,
              gegner_ansprechpartner: effectiveRecipientAp || null,
              gegner_telefon: isThirdPartySend ? null : gegnerTelefon || null,
              gegner_email: effectiveRecipientEmail || null,
              gegner_fax: formattedFax || rawFax || null,
              fax_zhd: effectiveRecipientAp || null,
              recipient_address: versandArt === 'fax' ? formattedFax || rawFax : targetAddress,
              subject: betreff,
              body_text: cleanTextForPdf,
              frist_extern: fristExtern || null,
              wiedervorlage: wiedervorlage || null,
              sender_context: {
                mandantProfil,
                mandantCopyEmail: resolvedMandantEmail,
                signatureUrl: effectiveSignatureUrl,
                isOwnerAccount: Boolean(isOwnerAccount),
                isFullAccessAccount: Boolean(effectiveFullAccess),
                recipientOverride: serializedThirdPartyContext
              },
              attachments_meta: mergedMeta,
              legal_confirmed_at: new Date().toISOString(),
              attempt_count: 0,
              last_error: null
            })
            .eq('id', editingQueueJob.id)
            .eq('user_id', session.user.id);

          if (qUpdErr) {
            throw new Error('Aktualisierung des geplanten Versandauftrags fehlgeschlagen: ' + qUpdErr.message);
          }

          if (selectedAkteId) {
            syncFallakteById(selectedAkteId);
            syncAktenRadarInBackground(selectedAkteId);
          }

          resetFormMaskeComplete();
          ladeDaten();
          if (typeof scheduleOptions.onAfterQueueSuccess === 'function') {
            scheduleOptions.onAfterQueueSuccess();
          }
          if (typeof scheduleOptions.onAfterSendSuccess === 'function') {
            scheduleOptions.onAfterSendSuccess();
          }
          showToast(
            `Korrigierter Auftrag für ${schedDisplayDe} Uhr wieder eingeplant!`,
            'success'
          );
          setLaedt(false);
          return;
        }

        // Fall A2: Neue Einplanung (legt Akte/Historien-Vormerkung an & reiht verlustsicher in outbound_queue ein)
        const savedPlan = await speichereEintragLogik({
          overrideTyp: 'Ausgang',
          overrideAktion: plannedAktion,
          overrideKanal: plannedKanal,
          overrideRecipientLabel: thirdPartyMetaLabel,
          extraExistingUrls: carriedUrls,
          skipDraftTwinBecauseQueued: true,
          deferReset: true,
          preventWarRoom: true
        });

        if (!savedPlan) {
          setLaedt(false);
          return;
        }

        const mergedMeta = [...carriedMeta, ...(savedPlan.uploadedAttachmentsMeta || [])];

        const { error: queueInsErr } = await supabase.from('outbound_queue').insert([
          {
            user_id: session.user.id,
            akte_id: savedPlan.akteId ? String(savedPlan.akteId) : null,
            historie_id: savedPlan.historieId ? String(savedPlan.historieId) : null,
            bezug_id: modus === 'neu' ? null : bezugId ? String(bezugId) : null,
            channel: versandArt === 'fax' ? 'fax' : 'email',
            schedule_mode: scheduleOptions.sendMode === 'custom' ? 'custom' : 'next_window',
            status: 'scheduled',
            scheduled_for: targetScheduledIso,
            unser_zeichen: unserZeichen || null,
            aktenzeichen: aktenzeichen || null,
            thema: thema || null,
            unsere_firma: resolvedSenderFirma || null,
            unser_ansprechpartner: safeUnserAnsprechpartner || null,
            unser_telefon: unserTelefon || null,
            unser_email: resolvedMandantEmail || unserEmail || null,
            gegner_name: effectiveRecipientName || null,
            gegner_ansprechpartner: effectiveRecipientAp || null,
            gegner_telefon: isThirdPartySend ? null : gegnerTelefon || null,
            gegner_email: effectiveRecipientEmail || null,
            gegner_fax: formattedFax || rawFax || null,
            fax_zhd: effectiveRecipientAp || null,
            recipient_address: versandArt === 'fax' ? formattedFax || rawFax : targetAddress,
            subject: betreff,
            body_text: cleanTextForPdf,
            frist_extern: fristExtern || null,
            wiedervorlage: wiedervorlage || null,
            sender_context: {
              mandantProfil,
              mandantCopyEmail: resolvedMandantEmail,
              signatureUrl: effectiveSignatureUrl,
              isOwnerAccount: Boolean(isOwnerAccount),
              isFullAccessAccount: Boolean(effectiveFullAccess),
              recipientOverride: serializedThirdPartyContext
            },
            attachments_meta: mergedMeta,
            legal_confirmed_at: new Date().toISOString()
          }
        ]);

        if (queueInsErr) {
          if (savedPlan.historieId) {
            await supabase.from('akten_historie').delete().eq('id', savedPlan.historieId);
          }
          throw new Error('Einreihen in Versand-Warteschlange fehlgeschlagen: ' + queueInsErr.message);
        }

        // Falls ein alter Queue-Job aus einer anderen Akte ersetzt wurde, diesen sauber stornieren
        if (editingQueueJob?.id) {
          try {
            await supabase.rpc('set_outbound_queue_status', {
              p_queue_id: editingQueueJob.id,
              p_action: 'cancel'
            });
            if (editingQueueJob.historie_id && editingQueueJob.historie_id !== savedPlan.historieId) {
              await supabase.from('akten_historie').delete().eq('id', editingQueueJob.historie_id);
            }
          } catch (_cleanupErr) {}
        }

        savedPlan.finalizeReset();
        ladeDaten();
        if (typeof scheduleOptions.onAfterQueueSuccess === 'function') {
          scheduleOptions.onAfterQueueSuccess();
        }
        if (typeof scheduleOptions.onAfterSendSuccess === 'function') {
          scheduleOptions.onAfterSendSuccess();
        }
        showToast(
          `${versandArt === 'fax' ? 'Cloud-Fax' : 'E-Mail'} für ${schedDisplayDe} Uhr eingeplant & in Akte vermerkt!`,
          'success'
        );
        setLaedt(false);
        return;
      }

      // =======================================================================
      // PFAD B: REGULÄRER SOFORTVERSAND (E-MAIL / CLOUD-FAX)
      // =======================================================================
      const extraAttachments = [];
      const carriedImmediateUrls = [];

      // Falls aus einem angehaltenen Queue-Auftrag auf "Sofort senden" gewechselt wurde: vorhandene Storage-Anhänge mitnehmen!
      if (Array.isArray(editingQueueJob?.attachments_meta) && editingQueueJob.attachments_meta.length > 0) {
        for (const storedAtt of editingQueueJob.attachments_meta) {
          try {
            let blob = null;
            if (storedAtt?.storage_path) {
              const { data: dlData, error: dlErr } = await supabase.storage
                .from('dokumente')
                .download(storedAtt.storage_path);
              if (!dlErr && dlData) blob = dlData;
            }
            if (!blob && storedAtt?.public_url) {
              const resp = await fetch(storedAtt.public_url);
              if (resp.ok) blob = await resp.blob();
            }
            if (blob) {
              const fileWrap = new File([blob], storedAtt.filename || 'Anlage.pdf', {
                type: storedAtt.content_type || blob.type || 'application/octet-stream'
              });
              const b64 = await fileToBase64(fileWrap);
              extraAttachments.push({ filename: fileWrap.name, content: b64 });
            }
            if (storedAtt?.public_url) {
              carriedImmediateUrls.push(storedAtt.public_url);
            }
          } catch (carryErr) {
            console.warn('Hinweis beim Übernehmen gespeicherter Queue-Anhänge:', carryErr);
          }
        }
      }

      if (alleAnhangDateien.length > 0) {
        showToast(
          versandArt === 'email' ? 'Verarbeite Dateien für E-Mail-Anhang...' : 'Verarbeite Dateien für Fax-Anhang...',
          'success'
        );
        for (const f of alleAnhangDateien) {
          try {
            const b64 = await fileToBase64(f);
            extraAttachments.push({ filename: f.name, content: b64 });
          } catch (err) {
            console.error('Fehler beim Konvertieren der Datei', f.name, err);
          }
        }
      }

      // --- AKTIVES SESSION-JWT VORAB AUFLÖSEN (FÜR CLOUD-FAX & SAAS-TARIFPRÜFUNG IN SEND-EMAIL) ---
      let resData = null;
      let userAccessToken = session?.access_token || '';
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        if (sessionData?.session?.access_token) {
          userAccessToken = sessionData.session.access_token;
        }
      } catch (_sessErr) {}

      // --- KANAL-WEICHE: CLOUD-FAX (sonar-send-fax) VS. E-MAIL (sonar-send-email) ---
      if (versandArt === 'fax') {
        if (!userAccessToken) {
          throw new Error('Keine aktive Benutzersitzung gefunden. Bitte kurz neu anmelden.');
        }

        const faxResponse = await fetch('https://loyzfkxkuyypgteskxkm.supabase.co/functions/v1/sonar-send-fax', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${userAccessToken}`
          },
          body: JSON.stringify({
            gegnerFax: formattedFax || rawFax,
            to: targetAddress,
            subject: betreff,
            text: cleanTextForPdf,
            unsereFirma: resolvedSenderFirma,
            mandantProfil: mandantProfil,
            mandantCopyEmail: resolvedMandantEmail,
            gegnerName: effectiveRecipientName,
            gegnerAnsprechpartner: effectiveRecipientAp,
            unserZeichen: unserZeichen || null,
            akteId: modus !== 'neu' && selectedAkteId ? selectedAkteId : null,
            signatureUrl: effectiveSignatureUrl,
            extraAttachments: extraAttachments.length > 0 ? extraAttachments : undefined
          })
        });

        resData = await faxResponse.json();
        if (!faxResponse.ok) {
          throw new Error(resData.error || resData.message || JSON.stringify(resData));
        }

        // Kontingent-Schranke (100% Entscheidung nötig oder 150% Hard-Stop): Kein Auto-Save als Ausgang, Warnampel öffnen
        if (resData.quotaBlocked) {
          const neededPages = resData.pageCountNeeded || 1;
          const quotaMsg =
            resData.quota?.message ||
            `Fax-Seitenkontingent für diesen Auftrag (${neededPages} S.) erreicht. Bitte Kulanzpuffer oder Zusatzpaket wählen.`;
          showToast(quotaMsg, 'warning');
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('sonar:quota-warning', {
                detail: {
                  metric: 'fax_pages',
                  blocked: true,
                  pageCountNeeded: neededPages,
                  letterPageCount: resData.letterPageCount,
                  attachmentPageCount: resData.attachmentPageCount,
                  quota: resData.quota || null
                }
              })
            );
          }
          setLaedt(false);
          return;
        }

        // Sanfte Frühwarnung (80% / 100% mit aktivem Puffer / 125%) im Hintergrund an Warnampel melden
        if (
          resData.quota &&
          resData.quota.warning_level &&
          resData.quota.warning_level !== 'none' &&
          typeof window !== 'undefined'
        ) {
          window.dispatchEvent(
            new CustomEvent('sonar:quota-warning', {
              detail: {
                metric: 'fax_pages',
                blocked: false,
                quota: resData.quota
              }
            })
          );
        }
      } else {
        const emailResponse = await fetch('https://loyzfkxkuyypgteskxkm.supabase.co/functions/v1/sonar-send-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${userAccessToken || supabase.supabaseKey}`
          },
          body: JSON.stringify({
            to: targetAddress,
            subject: betreff,
            text: cleanTextForPdf,
            versandArt: 'email',
            isOwnerAccount: isOwnerAccount,           // true NUR für Jens (blaue Signatur & W&S/SBS/BAM-Footer)
            isFullAccessAccount: effectiveFullAccess, // true für Jens & Nico (echter Versand ohne Demo-Musterstempel)
            userLoginEmail: userLoginEmail,
            mandantCopyEmail: resolvedMandantEmail,   // Kopie/BCC-Empfänger der jeweiligen Mandanten-Firma (WuS / SBS / BAM / Mandant)
            signatureUrl: effectiveSignatureUrl,
            unsereFirma: resolvedSenderFirma,
            mandantProfil: mandantProfil,
            gegnerName: effectiveRecipientName,
            gegnerAnsprechpartner: effectiveRecipientAp,
            gegnerFax: rawFax,
            extraAttachments: extraAttachments.length > 0 ? extraAttachments : undefined
          })
        });

        resData = await emailResponse.json();
        if (!emailResponse.ok) {
          throw new Error(resData.error || resData.message || JSON.stringify(resData));
        }
      }

      if (resData.pdfUrl) {
        setVersandPdfUrl(resData.pdfUrl);
      }

      let successAktion = '';
      let successKanal = '';
      let toastMessage = '';
      let toastType = 'success';

      if (!resData.pdfUrl && !resData.simulated) {
        showToast(
          'Hinweis: Versand wurde ausgelöst, aber es wurde keine Schreiben.pdf-URL zurückgeliefert. Bitte Versandbeleg/Postfach prüfen!',
          'warning'
        );
      }

      if (resData.queued || resData.buffered_fallback) {
        const retryInfo = resData.scheduled_for
          ? new Date(resData.scheduled_for).toLocaleTimeString('de-DE', {
              timeZone: 'Europe/Berlin',
              hour: '2-digit',
              minute: '2-digit'
            })
          : 'in 5 Min.';
        successAktion = `${thirdPartyTag}Gepuffert (Auto-Retry aktiv ab ${retryInfo} Uhr) für ${targetAddress}`;
        successKanal = versandArt === 'fax' ? 'Cloud-Fax (Gepuffert)' : 'E-Mail (Gepuffert)';
        toastMessage = resData.warning || `Versand wegen Gateway-Störung gepuffert (Auto-Retry ab ${retryInfo} Uhr).`;
        toastType = 'warning';
      } else if (versandArt === 'fax') {
        if (resData.simulated) {
          successAktion = `${thirdPartyTag}Demo-Fax-Vorschau (${resData.pageCount || 1} S.) erstellt für ${formattedFax || rawFax}`;
          successKanal = 'Cloud-Fax (Demo-Simulation)';
          toastMessage = resData.message || 'Demo-Fax-Vorschau erstellt! Auto-Save wird ausgeführt...';
        } else {
          const tagSuffix = resData.faxTrackingTag ? ` [${resData.faxTrackingTag}]` : '';
          const pagesSuffix = resData.pageCount ? ` (${resData.pageCount} S.)` : '';
          successAktion = `${thirdPartyTag}Cloud-Fax${tagSuffix}${pagesSuffix} versendet an ${formattedFax || rawFax} (Sendebericht folgt automatisch)`;
          successKanal = 'Cloud-Fax (Simple-Fax)';
          toastMessage = `Cloud-Fax${tagSuffix}${pagesSuffix} an Simple-Fax übergeben! Auto-Save wird ausgeführt...`;
        }
      } else {
        successAktion = `${thirdPartyTag}E-Mail versendet an ${targetAddress}`;
        successKanal = 'E-Mail (Resend)';
        toastMessage = isThirdPartySend
          ? `E-Mail an ${effectiveRecipientRole} (${effectiveRecipientName}) erfolgreich versendet! Auto-Save wird ausgeführt...`
          : 'E-Mail erfolgreich versendet! Auto-Save wird ausgeführt...';
      }

      setAktion(successAktion);
      setKanal(successKanal);
      setTyp('Ausgang');
      showToast(toastMessage, toastType);

      const savedRefs = await speichereEintragLogik({
        overridePdfUrl: resData.pdfUrl || null,
        overrideAktion: successAktion,
        overrideKanal: successKanal,
        overrideTyp: 'Ausgang',
        overrideRecipientLabel: thirdPartyMetaLabel,
        extraExistingUrls: carriedImmediateUrls
      });

      if (typeof scheduleOptions?.onAfterSendSuccess === 'function') {
        scheduleOptions.onAfterSendSuccess();
      }

      // Falls zuvor ein angehaltener Queue-Auftrag in Korrektur war, diesen nach erfolgreichem Sofortversand sauber bereinigen
      if (editingQueueJob?.id) {
        try {
          await supabase.rpc('set_outbound_queue_status', {
            p_queue_id: editingQueueJob.id,
            p_action: 'cancel'
          });
          if (editingQueueJob.historie_id && editingQueueJob.historie_id !== savedRefs?.historieId) {
            await supabase.from('akten_historie').delete().eq('id', editingQueueJob.historie_id);
            if (savedRefs?.akteId) {
              syncFallakteById(savedRefs.akteId);
            }
            ladeDaten();
          }
          if (typeof scheduleOptions?.onAfterQueueSuccess === 'function') {
            scheduleOptions.onAfterQueueSuccess();
          }
        } catch (_cleanImmediateErr) {}
      }

      // Fax-Job nach dem Auto-Save mit der erzeugten Akten- und Historien-ID verknüpfen (für den automatischen PDF-Sendebericht)
      if (versandArt === 'fax' && resData.faxJobId && savedRefs?.historieId) {
        try {
          await fetch('https://loyzfkxkuyypgteskxkm.supabase.co/functions/v1/sonar-send-fax', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${userAccessToken}`
            },
            body: JSON.stringify({
              action: 'link_historie',
              faxJobId: resData.faxJobId,
              akteId: savedRefs.akteId || null,
              historieId: savedRefs.historieId
            })
          });

          // Falls Simple-Fax den Sendebericht bereits während des Auto-Saves geliefert hat, Historie sofort nachziehen
          const { data: currentFaxJob } = await supabase
            .from('fax_jobs')
            .select('status, outbound_pdf_url')
            .eq('id', resData.faxJobId)
            .maybeSingle();

          if (currentFaxJob && (currentFaxJob.status === 'delivered' || currentFaxJob.status === 'failed')) {
            const histPatch = {};
            if (currentFaxJob.outbound_pdf_url) {
              const { data: existingHistRow } = await supabase
                .from('akten_historie')
                .select('dokument_url')
                .eq('id', savedRefs.historieId)
                .maybeSingle();
              const prevParts = String(existingHistRow?.dokument_url || '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              if (prevParts.length > 1 && resData.pdfUrl) {
                histPatch.dokument_url = prevParts
                  .map((u) => (u === resData.pdfUrl ? currentFaxJob.outbound_pdf_url : u))
                  .join(',');
              } else {
                histPatch.dokument_url = currentFaxJob.outbound_pdf_url;
              }
            }

            if (currentFaxJob.status === 'delivered') {
              histPatch.aktion = `${successAktion.replace(' (Sendebericht folgt automatisch)', '')} [✓ Sendebericht OK]`;
            } else {
              histPatch.aktion = `⚠️ FAX-FEHLER (NICHT ZUGESTELLT): ${successAktion}`;
            }

            await supabase.from('akten_historie').update(histPatch).eq('id', savedRefs.historieId);
            if (savedRefs.akteId) {
              syncFallakteById(savedRefs.akteId);
              syncAktenRadarInBackground(savedRefs.akteId);
            }
            ladeDaten();
          }
        } catch (linkErr) {
          console.warn('Hinweis bei Fax-Historien-Verknüpfung:', linkErr);
        }
      }
    } catch (e) {
      console.error('Versandfehler:', e);
      showToast((versandArt === 'fax' ? 'Cloud-Fax Fehler: ' : 'Rückmeldung Versand: ') + e.message, 'error');
      setLaedt(false);
    }
  };

  return {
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
    syncFallakteDocument,
    syncAktenRadarInBackground
  };
}
