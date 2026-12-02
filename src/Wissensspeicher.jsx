import React, { useState, useEffect, useRef } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import { syncToGithub } from './utils';
import RssFeedHealthAlert from './RssFeedHealthAlert';
import { PRIMARY_OWNER_USER_ID, isFullAccessIdentity } from './config/authRoles';

// --- PDF.js Import für die clientseitige Extraktion ---
import * as pdfjsLib from 'pdfjs-dist';
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.mjs`;

export default function Wissensspeicher({ theme, wissenEintraege, mandanten, gegnerListe, ladeDaten, showToast, suchbegriff }) {
  const [laedt, setLaedt] = useState(false);
  const [bulkDateien, setBulkDateien] = useState([]);
  const [bulkFirma, setBulkFirma] = useState('');
  const [bulkStatus, setBulkStatus] = useState(null);
  const [wissenFirmaFilter, setWissenFirmaFilter] = useState('');
  const [wissenGegnerFilter, setWissenGegnerFilter] = useState('');
  const [wissenAnzeigeModus, setWissenAnzeigeModus] = useState('md');
  const [visibleLimit, setVisibleLimit] = useState(50);

  // Kompakte Startansicht: Upload-Maske & Indizierte Dokumente standardmäßig eingeklappt
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isDocsListOpen, setIsDocsListOpen] = useState(false);

  useEffect(() => {
    if (suchbegriff && suchbegriff.trim() !== '') {
      setIsDocsListOpen(true);
    }
  }, [suchbegriff]);

  // --- GERICHTS-STREAM SYNC STATES & VOLLZUGANGS-/OWNER-CHECK ---
  const [currentUserId, setCurrentUserId] = useState(null);
  const [hasFullAccessUser, setHasFullAccessUser] = useState(false);
  const [isPrimaryOwnerUser, setIsPrimaryOwnerUser] = useState(false);
  const [rssLaedt, setRssLaedt] = useState(false);
  const [selectedGericht, setSelectedGericht] = useState('');
  const [repairLaedt, setRepairLaedt] = useState(false);
  const [repairStatusText, setRepairStatusText] = useState('');

  // --- RESPONSIVE STATE FÜR MOBILE / KOMPAKTE CARD-ANSICHT (INKL. 4:3, SPLIT-VIEW & DEVTOOLS) ---
  const [isMobile, setIsMobile] = useState(false);
  const rootContainerRef = useRef(null);

  useEffect(() => {
    const evaluateCompactLayout = () => {
      const winWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;
      const boxWidth = rootContainerRef.current ? rootContainerRef.current.getBoundingClientRect().width : winWidth;
      setIsMobile(winWidth <= 980 || boxWidth <= 760);
    };

    evaluateCompactLayout();
    window.addEventListener('resize', evaluateCompactLayout);

    let observer = null;
    if (typeof ResizeObserver !== 'undefined' && rootContainerRef.current) {
      observer = new ResizeObserver(() => evaluateCompactLayout());
      observer.observe(rootContainerRef.current);
    }

    return () => {
      window.removeEventListener('resize', evaluateCompactLayout);
      if (observer) observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const checkUser = async () => {
      try {
        const { data } = await supabase.auth.getUser();
        const uid = data?.user?.id || '';
        const uMail = data?.user?.email || '';
        setCurrentUserId(uid || null);
        setIsPrimaryOwnerUser(uid === PRIMARY_OWNER_USER_ID);
        setHasFullAccessUser(isFullAccessIdentity(uid, uMail));
      } catch (_e) {
        setIsPrimaryOwnerUser(false);
        setHasFullAccessUser(false);
      }
    };
    checkUser();
  }, []);

  useEffect(() => {
    setVisibleLimit(50);
  }, [suchbegriff, wissenFirmaFilter, wissenGegnerFilter, wissenAnzeigeModus]);

  const inputStyle = { width: '100%', padding: '12px', boxSizing: 'border-box', border: `1px solid ${theme.inputBorder}`, borderRadius: '6px', fontSize: '14px', backgroundColor: theme.inputBg, color: theme.textMain, outline: 'none' };
  const labelStyle = { display: 'block', textAlign: 'left', fontSize: '12px', fontWeight: 'bold', color: theme.textMuted, marginBottom: '6px', textTransform: 'uppercase' };
  const panelStyle = { background: theme.cardBg, borderRadius: '12px', border: `1px solid ${theme.border}`, padding: '20px', width: '100%', wordBreak: 'break-word', boxSizing: 'border-box' };

  const getWissenToggleBtnStyle = (isOpen) => ({
    background: isOpen ? theme.wissenAccent : 'transparent',
    color: isOpen ? '#ffffff' : theme.wissenAccent,
    border: `1px solid ${theme.wissenAccent}`,
    borderRadius: '6px',
    padding: '6px 12px',
    fontSize: '12px',
    fontWeight: 'bold',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    transition: 'all 0.2s ease'
  });

  // --- GERICHTS-STREAMS LIVE ABRUFEN (FÜR VOLLZUGÄNGE AKTIV) ---
  const starteGerichtsStreamSync = async () => {
    if (!hasFullAccessUser || rssLaedt) return;
    setRssLaedt(true);
    try {
      const { data, error } = await supabase.functions.invoke('rss-knowledge-scraper', {
        body: selectedGericht ? { gericht: selectedGericht } : {}
      });

      if (error) {
        throw new Error(error.message || 'Fehler beim Abruf der Gerichts-Streams.');
      }

      if (data?.error) {
        throw new Error(data.error);
      }

      await ladeDaten();
      showToast(`${data?.message || 'Gerichts-Streams erfolgreich synchronisiert.'}`, 'success');
    } catch (err) {
      console.error('RSS-Scraper Fehler:', err);
      showToast('Fehler beim Gerichts-Stream-Abruf: ' + (err.message || err), 'error');
    } finally {
      setRssLaedt(false);
    }
  };

  // --- 1-KLICK-WIEDERHERSTELLUNG ALLER BISHERIGEN SCHREIBEN, FAXE & E-MAILS AUS AKTEN_HISTORIE ALS ECHTE .MD-DATEIEN ---
  const starteHistorieMdWiederherstellung = async (mitGithubSync = false) => {
    if (!isPrimaryOwnerUser || repairLaedt) return;
    setRepairLaedt(true);
    setRepairStatusText('Lade Akten & Historie zur Prüfung...');

    try {
      const { data: authData } = await supabase.auth.getUser();
      const uid = authData?.user?.id;
      if (!uid) throw new Error('Keine aktive Benutzersitzung gefunden.');

      // 1. Aktuelle Wissensdatenbank-MDs laden
      const { data: existingWissen, error: wErr } = await supabase
        .from('wissensdatenbank')
        .select('id, user_id, datei_name, inhalt_text, dokument_url');
      if (wErr) throw new Error(wErr.message);

      const allMdRows = (existingWissen || []).filter(
        (w) => w.datei_name && String(w.datei_name).toLowerCase().endsWith('.md')
      );

      // 2. Eigene Akten inkl. kompletter akten_historie abrufen
      const { data: alleAkten, error: aErr } = await supabase
        .from('akten')
        .select('*, akten_historie (*)')
        .eq('user_id', uid);
      if (aErr) throw new Error(aErr.message);

      let restoredCount = 0;
      let updatedStorageLinks = 0;

      for (const akte of alleAkten || []) {
        if (akte.is_demo_showcase) continue;
        const histList = Array.isArray(akte.akten_historie) ? akte.akten_historie : [];

        for (const h of histList) {
          const textBody = String(h.brief_entwurf || '').trim();
          const firstDocUrl = h.dokument_url ? String(h.dokument_url).split(',')[0].trim() : '';
          if (!textBody && !firstDocUrl) continue;

          const shortHistId = String(h.id || '').slice(0, 8);
          const datumStr = h.datum ? String(h.datum).slice(0, 10) : 'Hist';
          const typPrefix = h.typ || 'Dokument';
          const safeZeichen = String(akte.unser_zeichen || 'Akte')
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .slice(0, 24);
          const deterministicMdName = `${typPrefix}_${datumStr}_${safeZeichen}_${shortHistId}.md`;

          const expectedTwinUrl = firstDocUrl
            ? firstDocUrl.replace(/\.pdf(\?.*)?$/i, '.md')
            : '';
          const snippet40 = textBody.length >= 40 ? textBody.slice(0, 40) : '';

          const matchedExisting = allMdRows.find((w) => {
            const wName = String(w.datei_name || '');
            if (wName.startsWith('Fallakte_') || wName.startsWith('RSS_')) return false;
            if (shortHistId && wName.endsWith(`_${shortHistId}.md`)) return true;
            if (expectedTwinUrl && w.dokument_url && String(w.dokument_url).split('#')[0] === expectedTwinUrl) return true;
            if (snippet40 && String(w.inhalt_text || '').includes(snippet40)) return true;
            return false;
          });

          const firmaName = akte.unsere_firma || 'Allgemein';
          const mdFullContent =
            `${typPrefix}-Dokument (${h.kanal || 'Akten-Historie'})\n` +
            `Datum: ${datumStr}\n` +
            `Unser Zeichen: ${akte.unser_zeichen || '-'} | Aktenzeichen Gegner: ${akte.aktenzeichen || '-'}\n` +
            `Mandant / Firma: ${firmaName}\n` +
            `Empfänger / Gegner: ${akte.gegner_name || 'Unbekannt'}\n` +
            `Vorgang: ${h.aktion || '-'}\n` +
            `Gegenstand: ${akte.thema || 'Ohne Gegenstand'}` +
            `${firstDocUrl ? `\nOriginal-Dokument: ${firstDocUrl}` : ''}\n\n` +
            `--- SCHRIFTSTÜCK VOLLTEXT ---\n` +
            `${textBody || h.aktion || '(Siehe verknüpftes Original-Dokument)'}`;

          // Falls noch gar kein MD-Eintrag existiert -> im Storage ablegen + in wissensdatenbank eintragen
          if (!matchedExisting) {
            setRepairStatusText(`Stelle wieder her: ${deterministicMdName}...`);
            const mdBlob = new Blob([mdFullContent], { type: 'text/markdown;charset=utf-8' });
            const storageKey = `rekonstruiert_${deterministicMdName}`;
            const { error: upErr } = await supabase.storage
              .from('dokumente')
              .upload(storageKey, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });

            let mdPublicUrl = firstDocUrl || null;
            if (!upErr) {
              const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(storageKey);
              if (linkData?.publicUrl) mdPublicUrl = linkData.publicUrl;
            }

            const { error: insErr } = await supabase.from('wissensdatenbank').insert([
              {
                user_id: uid,
                datei_name: deterministicMdName,
                firma: firmaName,
                inhalt_text: mdFullContent.substring(0, 8000),
                dokument_url: mdPublicUrl
              }
            ]);

            if (!insErr) {
              restoredCount++;
              allMdRows.push({
                user_id: uid,
                datei_name: deterministicMdName,
                inhalt_text: mdFullContent.substring(0, 8000),
                dokument_url: mdPublicUrl
              });
              if (mitGithubSync) {
                await syncToGithub(deterministicMdName, mdFullContent, firstDocUrl || mdPublicUrl, 'repair_md_sync', showToast);
              }
            }
          } else if (
            // Falls per SQL bereits in der DB angelegt, aber dokument_url zeigt noch auf .pdf oder ist leer -> echte .md-Datei im Storage erzeugen & Link aktualisieren
            !matchedExisting.dokument_url ||
            String(matchedExisting.dokument_url).toLowerCase().endsWith('.pdf')
          ) {
            const targetFileName = matchedExisting.datei_name || deterministicMdName;
            setRepairStatusText(`Erzeuge Storage-MD für: ${targetFileName}...`);
            const mdBlob = new Blob([mdFullContent], { type: 'text/markdown;charset=utf-8' });
            const storageKey = `rekonstruiert_${targetFileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
            const { error: upErr } = await supabase.storage
              .from('dokumente')
              .upload(storageKey, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });

            if (!upErr) {
              const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(storageKey);
              if (linkData?.publicUrl && matchedExisting.id) {
                await supabase
                  .from('wissensdatenbank')
                  .update({ user_id: uid, dokument_url: linkData.publicUrl })
                  .eq('id', matchedExisting.id);
                updatedStorageLinks++;
                if (mitGithubSync) {
                  await syncToGithub(targetFileName, mdFullContent, firstDocUrl || linkData.publicUrl, 'repair_md_sync', showToast);
                }
              }
            }
          }
        }
      }

      await ladeDaten();
      showToast(
        `MD-Wiederherstellung abgeschlossen: ${restoredCount} fehlende Schreiben/Faxe/Mails neu indiziert, ${updatedStorageLinks} Storage-Links aktualisiert!`,
        'success'
      );
    } catch (err) {
      console.error('Fehler bei MD-Wiederherstellung:', err);
      showToast('Fehler bei MD-Wiederherstellung: ' + (err.message || err), 'error');
    } finally {
      setRepairLaedt(false);
      setRepairStatusText('');
    }
  };

  const extractTextFromPDF = async (file) => {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    let fullText = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const pageText = textContent.items.map(item => item.str).join(' ');
      fullText += `--- Seite ${i} ---\n${pageText}\n\n`;
    }
    return fullText;
  };

  const oeffneTextVorschau = async (eintrag) => {
    let textContent = eintrag?.inhalt_text || 'Kein Textinhalt hinterlegt.';
    try {
      if (eintrag?.dokument_url && String(eintrag.dokument_url).includes('/storage/v1/object/public/dokumente/')) {
        const res = await fetch(eintrag.dokument_url);
        if (res.ok) {
          const fullTxt = await res.text();
          if (fullTxt && fullTxt.trim().length > 0) textContent = fullTxt;
        }
      } else if (eintrag?.datei_name) {
        const { data, error } = await supabase.storage.from('dokumente').download(eintrag.datei_name);
        if (!error && data) {
          const fullTxt = await data.text();
          if (fullTxt && fullTxt.trim().length > 0) textContent = fullTxt;
        }
      }
    } catch (e) {
      console.warn('Volltext aus Storage konnte nicht geladen werden, zeige DB-Vorschau:', e);
    }

    const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  };

  const StarteBulkImport = async (e) => {
    e.preventDefault();
    if (!bulkDateien || bulkDateien.length === 0) {
      showToast("Bitte wähle zuerst mindestens eine Datei aus!", 'warning');
      return;
    }

    setLaedt(true);
    const { data: liveAuth } = await supabase.auth.getUser();
    const effectiveUid = currentUserId || liveAuth?.user?.id;
    if (!effectiveUid) {
      setLaedt(false);
      showToast('Keine gültige Benutzersitzung – Upload abgebrochen.', 'error');
      return;
    }

    const gesamt = bulkDateien.length;
    let currentStep = 0;
    const timestamp = Date.now();

    const mdFiles = bulkDateien.filter(f => f.name.toLowerCase().endsWith('.md'));
    const nonMdFiles = bulkDateien.filter(f => !f.name.toLowerCase().endsWith('.md'));

    for (const file of mdFiles) {
      currentStep++;
      setBulkStatus({ fortschritt: currentStep, gesamt: gesamt, text: `Importiere (MD): ${file.name}...` });

      try {
        const originalBaseName = file.name.substring(0, file.name.lastIndexOf('.'));
        const safeName = originalBaseName.replace(/[^a-zA-Z0-9.-]/g, '_');
        const mdInhalt = await file.text();
        const finalDbText = mdInhalt.substring(0, 8000);
        const newFileName = `${safeName}.md`;
        const storagePath = `wissen_${timestamp}_${newFileName}`;

        let mdPublicUrl = null;
        const mdBlob = new Blob([mdInhalt], { type: 'text/markdown;charset=utf-8' });
        const { error: mdUploadError } = await supabase.storage
          .from('dokumente')
          .upload(storagePath, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });

        if (!mdUploadError) {
          const { data: mdLinkData } = supabase.storage.from('dokumente').getPublicUrl(storagePath);
          mdPublicUrl = mdLinkData?.publicUrl || null;
        }

        await supabase.from('wissensdatenbank').insert([{
          user_id: effectiveUid,
          datei_name: newFileName,
          firma: bulkFirma || 'Allgemein',
          inhalt_text: finalDbText,
          dokument_url: mdPublicUrl
        }]);

        // GitHub-Sync strikt nur für den primären System-Owner (Jens)
        if (isPrimaryOwnerUser) {
          await syncToGithub(newFileName, mdInhalt, null, 'wissen_bulk_md', showToast);
        }
      } catch (err) {
        console.error("Import-Fehler bei MD File:", file.name, err);
      }
    }

    for (const file of nonMdFiles) {
      currentStep++;
      setBulkStatus({ fortschritt: currentStep, gesamt: gesamt, text: `Verarbeite (PDF/Sonstiges): ${file.name}...` });

      try {
        const isPdf = file.name.toLowerCase().endsWith('.pdf');
        const originalBaseName = file.name.substring(0, file.name.lastIndexOf('.'));
        let finalBaseName = originalBaseName.replace(/[^a-zA-Z0-9.-]/g, '_');

        let extrahierterText = '';
        let needsMdGeneration = false;

        if (isPdf) {
          const hasMatchingMd = mdFiles.some(md => md.name.substring(0, md.name.lastIndexOf('.')).replace(/[^a-zA-Z0-9.-]/g, '_') === finalBaseName);
          if (!hasMatchingMd) {
            setBulkStatus({ fortschritt: currentStep, gesamt: gesamt, text: `Lese lokales PDF aus: ${file.name}...` });
            try {
              extrahierterText = await extractTextFromPDF(file);
              if (extrahierterText.trim().length > 50) {
                needsMdGeneration = true;
              }
            } catch (pdfErr) {
              console.error("Fehler bei lokaler PDF Extraktion:", pdfErr);
            }
          }
        }

        const fileExtension = file.name.substring(file.name.lastIndexOf('.'));
        const newFileName = `${finalBaseName}${fileExtension}`;
        const storagePath = `wissen_${timestamp}_${newFileName}`;

        const { error: uploadError } = await supabase.storage.from('dokumente').upload(storagePath, file, { upsert: true });

        if (!uploadError) {
          const { data: linkData } = supabase.storage.from('dokumente').getPublicUrl(storagePath);
          const pubUrl = linkData.publicUrl;

          await supabase.from('wissensdatenbank').insert([{
            user_id: effectiveUid,
            datei_name: newFileName,
            firma: bulkFirma || 'Allgemein',
            inhalt_text: needsMdGeneration ? extrahierterText.substring(0, 8000) : `Dokument: ${newFileName}`,
            dokument_url: pubUrl
          }]);

          if (needsMdGeneration) {
            const mdFileName = `${finalBaseName}.md`;
            const mdStoragePath = `wissen_${timestamp}_${mdFileName}`;
            const mdContent = `Upload via Wissensspeicher.\nOriginal-PDF: ${pubUrl}\n\n${extrahierterText}`;

            let twinMdUrl = pubUrl;
            const mdBlob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8' });
            const { error: mdUpErr } = await supabase.storage
              .from('dokumente')
              .upload(mdStoragePath, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });

            if (!mdUpErr) {
              const { data: mdPubData } = supabase.storage.from('dokumente').getPublicUrl(mdStoragePath);
              if (mdPubData?.publicUrl) twinMdUrl = mdPubData.publicUrl;
            }

            await supabase.from('wissensdatenbank').insert([{
              user_id: effectiveUid,
              datei_name: mdFileName,
              firma: bulkFirma || 'Allgemein',
              inhalt_text: extrahierterText.substring(0, 8000),
              dokument_url: twinMdUrl
            }]);

            if (isPrimaryOwnerUser) {
              await syncToGithub(mdFileName, mdContent, pubUrl, 'wissen_bulk_pdf', showToast);
            }
          } else if (isPrimaryOwnerUser) {
            await syncToGithub(`${finalBaseName}.md`, `Dokument: ${newFileName}`, pubUrl, 'wissen_bulk_pdf', showToast);
          }
        }
      } catch (err) {
        console.error("Import-Fehler bei File:", file.name, err);
      }
    }

    setBulkStatus(null);
    setBulkDateien([]);
    setLaedt(false);
    setTimeout(() => { ladeDaten(); }, 300);
    if (document.getElementById('bulk-file-input')) document.getElementById('bulk-file-input').value = '';
    showToast(`Upload abgeschlossen! Dateien wurden in den Supabase-Wissensspeicher geladen.`, 'success');
  };

  const isGlobalCourtEntry = (eintrag) => {
    if (!eintrag) return false;
    return (
      eintrag.firma === 'Allgemein (Gerichte/Behörden)' ||
      (eintrag.datei_name && String(eintrag.datei_name).startsWith('RSS_'))
    );
  };

  const darfEintragLoeschen = (eintrag) => {
    if (!eintrag) return false;
    if (isPrimaryOwnerUser) return true;
    return Boolean(currentUserId && eintrag.user_id === currentUserId && !isGlobalCourtEntry(eintrag));
  };

  const loescheWissenEintrag = async (eintrag) => {
    if (!eintrag || !eintrag.id) return;

    if (!darfEintragLoeschen(eintrag)) {
      showToast("Nur eigene Dokumente können gelöscht werden.", "warning");
      return;
    }

    const isMd = eintrag.datei_name && eintrag.datei_name.toLowerCase().endsWith('.md');
    if (!window.confirm(`Diesen ${isMd ? 'MD' : 'PDF'}-Eintrag dauerhaft aus dem Wissensspeicher entfernen?`)) return;

    if (eintrag.dokument_url && String(eintrag.dokument_url).includes('/storage/v1/object/public/dokumente/')) {
      try {
        const parts = decodeURIComponent(eintrag.dokument_url).split('/');
        const storageFileName = parts[parts.length - 1];
        if (storageFileName) {
          await supabase.storage.from('dokumente').remove([storageFileName]);
        }
      } catch (e) {
        console.warn("Hinweis beim Entfernen der Storage-Datei:", e);
      }
    }

    let delQuery = supabase.from('wissensdatenbank').delete().eq('id', eintrag.id);
    if (!isPrimaryOwnerUser) {
      delQuery = delQuery.eq('user_id', currentUserId);
    }
    await delQuery;

    showToast(`${isMd ? 'MD' : 'PDF'}-Eintrag gelöscht.`, 'success');
    ladeDaten();
  };

  const basisGefilterteWissenEintraege = wissenEintraege.filter(w => {
    const matchSuche = !suchbegriff.trim() ||
      (w.datei_name || '').toLowerCase().includes(suchbegriff.toLowerCase()) ||
      (w.firma || '').toLowerCase().includes(suchbegriff.toLowerCase()) ||
      (w.inhalt_text || '').toLowerCase().includes(suchbegriff.toLowerCase());
    const matchFirma = !wissenFirmaFilter || w.firma === wissenFirmaFilter;
    const matchGegner = !wissenGegnerFilter || (w.inhalt_text || '').toLowerCase().includes(wissenGegnerFilter.toLowerCase());
    return matchSuche && matchFirma && matchGegner;
  });

  const gefilterteMdEintraege = basisGefilterteWissenEintraege.filter(
    w => w.datei_name && w.datei_name.toLowerCase().endsWith('.md')
  );

  const gefiltertePdfEintraege = basisGefilterteWissenEintraege.filter(
    w => !(w.datei_name && w.datei_name.toLowerCase().endsWith('.md'))
  );

  const aktiveListe = wissenAnzeigeModus === 'md' ? gefilterteMdEintraege : gefiltertePdfEintraege;
  const sichtbareListe = aktiveListe.slice(0, visibleLimit);

  return (
    <div ref={rootContainerRef} style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}>
      <h2 style={{ margin: '0 0 18px 0', color: theme.textMain, textAlign: 'left', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '20px' }}>
        <Icon name="brain" size={24} style={{ color: theme.wissenAccent }} />
        <span>{isPrimaryOwnerUser ? 'Wissensspeicher, Quellen-Monitor & Dokumente' : 'Wissensspeicher & Dokumente'}</span>
      </h2>

      {/* --- NUR FÜR PRIMÄREN SYSTEM-OWNER: RSS-QUELLEN-MONITOR & GERICHTS-STREAM-SCRAPER --- */}
      {isPrimaryOwnerUser && (
        <>
          <div data-help="wissen_rss_monitor" style={{ width: '100%' }}>
            <RssFeedHealthAlert
              theme={theme}
              showToast={showToast}
              ladeDaten={ladeDaten}
              mode="monitor"
            />
          </div>

          <div
            data-help="wissen_court_sync"
            style={{ ...panelStyle, marginBottom: '20px', border: `1px solid ${theme.wissenAccent}`, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '15px' }}
          >
            <div style={{ textAlign: 'left', flex: '1 1 min(100%, 300px)' }}>
              <div style={{ fontWeight: 'bold', fontSize: '15px', color: theme.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="book" size={18} style={{ color: theme.wissenAccent, flexShrink: 0 }} />
                <span>Höchstrichterliche Gerichts- &amp; Behörden-Streams (Owner-Pflege)</span>
              </div>
              <div style={{ fontSize: '12px', color: theme.textMuted, marginTop: '4px' }}>
                Synchronisiert globale Gerichts- und Behörden-Feeds direkt in die Wissensdatenbank.
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', width: isMobile ? '100%' : 'auto' }}>
              <select
                value={selectedGericht}
                onChange={(e) => setSelectedGericht(e.target.value)}
                disabled={rssLaedt}
                style={{ ...inputStyle, width: isMobile ? '100%' : 'auto', minWidth: isMobile ? '0' : '210px', padding: '10px 12px', fontSize: '13px' }}
              >
                <option value="">Alle Quellen / Gerichte (Komplett)</option>
                <option value="BVerfG">Bundesverfassungsgericht (BVerfG)</option>
                <option value="BFH">Bundesfinanzhof (BFH)</option>
                <option value="BGH">Bundesgerichtshof (BGH)</option>
                <option value="BVerwG">Bundesverwaltungsgericht (BVerwG)</option>
                <option value="BSG">Bundessozialgericht (BSG)</option>
                <option value="BAG">Bundesarbeitsgericht (BAG)</option>
                <option value="EuGH">Europäischer Gerichtshof (EuGH)</option>
                <option value="EGMR">Menschenrechtsgerichtshof (EGMR)</option>
                <option value="BMF-Steuern">BMF Steuern</option>
                <option value="BaFin">BaFin Aufsicht</option>
              </select>

              <button
                type="button"
                disabled={rssLaedt}
                onClick={starteGerichtsStreamSync}
                style={{
                  width: isMobile ? '100%' : 'auto',
                  padding: '10px 16px',
                  background: theme.wissenAccent,
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: rssLaedt ? 'wait' : 'pointer',
                  fontWeight: 'bold',
                  fontSize: '13px',
                  whiteSpace: 'nowrap'
                }}
              >
                {rssLaedt ? 'Scrape Gerichts-Feeds...' : 'Gerichts-Streams jetzt aktualisieren'}
              </button>
            </div>
          </div>

          <div
            style={{
              ...panelStyle,
              marginBottom: '20px',
              padding: '14px 20px',
              border: `1px dashed ${theme.wissenAccent}`,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px'
            }}
          >
            <div style={{ textAlign: 'left', flex: '1 1 min(100%, 280px)' }}>
              <div style={{ fontWeight: 'bold', fontSize: '14px', color: theme.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="archive" size={17} style={{ color: theme.wissenAccent, flexShrink: 0 }} />
                <span>MD-Zwillinge für gesendete E-Mails, Faxe &amp; Schreiben wiederherstellen (Owner-Wartung)</span>
              </div>
              <div style={{ fontSize: '12px', color: theme.textMuted, marginTop: '3px' }}>
                {repairLaedt
                  ? repairStatusText
                  : 'Prüft alle bisherigen Akten-Vorgänge duplikatsicher und legt fehlende Einzel-MDs im Storage & Wissensspeicher nach.'}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: isMobile ? '100%' : 'auto' }}>
              <button
                type="button"
                disabled={repairLaedt}
                onClick={() => starteHistorieMdWiederherstellung(false)}
                style={{
                  width: isMobile ? '100%' : 'auto',
                  padding: '9px 14px',
                  background: theme.wissenAccent,
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: repairLaedt ? 'wait' : 'pointer',
                  fontWeight: 'bold',
                  fontSize: '12.5px',
                  whiteSpace: 'nowrap'
                }}
              >
                {repairLaedt ? 'Prüfe & stelle wieder her...' : 'Fehlende MDs jetzt wiederherstellen'}
              </button>

              <button
                type="button"
                disabled={repairLaedt}
                onClick={() => starteHistorieMdWiederherstellung(true)}
                style={{
                  width: isMobile ? '100%' : 'auto',
                  padding: '9px 14px',
                  background: 'transparent',
                  color: theme.wissenAccent,
                  border: `1px solid ${theme.wissenAccent}`,
                  borderRadius: '6px',
                  cursor: repairLaedt ? 'wait' : 'pointer',
                  fontWeight: 'bold',
                  fontSize: '12.5px',
                  whiteSpace: 'nowrap'
                }}
                title="Stellt fehlende MDs wieder her und synchronisiert sie zusätzlich nach GitHub/Drive"
              >
                + Inkl. GitHub-Backup
              </button>
            </div>
          </div>
        </>
      )}

      {/* --- 1. DOKUMENTEN-UPLOAD (MIT OPTIONALER FIRMEN-ZUORDNUNG, STANDARDMÄSSIG EINGEKLAPPT) --- */}
      <div
        onClick={() => setIsUploadOpen(!isUploadOpen)}
        style={{
          background: theme.cardBg,
          border: `1px solid ${isUploadOpen ? theme.wissenAccent : theme.border}`,
          borderRadius: '12px',
          padding: '14px 20px',
          marginBottom: isUploadOpen ? '12px' : '16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          cursor: 'pointer',
          userSelect: 'none',
          transition: 'all 0.2s ease'
        }}
      >
        <h3 style={{ margin: 0, color: theme.textMain, textAlign: 'left', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '16px', fontWeight: 800 }}>
          <Icon name="paperclip" size={18} style={{ color: theme.wissenAccent }} />
          <span>Dokumente hochladen (.md / .pdf)</span>
        </h3>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsUploadOpen(!isUploadOpen);
          }}
          style={getWissenToggleBtnStyle(isUploadOpen)}
        >
          <span>{isUploadOpen ? 'Zuklappen' : '+ Upload öffnen'}</span>
          <Icon name={isUploadOpen ? 'down' : 'right'} size={16} />
        </button>
      </div>

      {isUploadOpen && (
      <form
        data-help="wissen_bulk_upload"
        onSubmit={StarteBulkImport}
        style={{ ...panelStyle, marginBottom: '24px', border: `1px solid ${theme.wissenAccent}` }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '20px', textAlign: 'left' }}>
          <div>
            <label style={labelStyle}>Firma / Zuordnung (Optional)</label>
            <select value={bulkFirma} onChange={(e) => setBulkFirma(e.target.value)} style={inputStyle}>
              <option value="">-- Allgemein / Firmenübergreifend --</option>
              {mandanten.map(m => <option key={m.id} value={m.firmenname}>{m.firmenname}</option>)}
            </select>
          </div>

          <div style={{ gridColumn: '1 / -1' }}>
            <label style={labelStyle}>Dokumente wählen (.md und .pdf Dateien markieren)*</label>
            <input
              id="bulk-file-input"
              type="file"
              multiple
              onChange={(e) => setBulkDateien(Array.from(e.target.files))}
              style={{ ...inputStyle, border: `2px dashed ${theme.wissenAccent}`, padding: '15px', cursor: 'pointer' }}
            />
            {bulkDateien.length > 0 && (
              <div style={{ marginTop: '10px', fontSize: '13px', color: theme.wissenAccent, fontWeight: 'bold' }}>
                {bulkDateien.length} Datei(en) ausgewählt und bereit zum Import!
              </div>
            )}
          </div>
        </div>

        {bulkStatus && (
          <div style={{ marginTop: '20px', padding: '12px', background: theme.wissenBg, border: `1px solid ${theme.wissenAccent}`, borderRadius: '6px', color: theme.textMain, fontSize: '13px', textAlign: 'left' }}>
            <strong>Import läuft:</strong> {bulkStatus.text} ({bulkStatus.fortschritt} von {bulkStatus.gesamt})
          </div>
        )}

        <button
          disabled={laedt}
          type="submit"
          style={{ padding: '14px', background: theme.wissenAccent, color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '15px', width: '100%', marginTop: '20px' }}>
          {laedt ? 'Importiere...' : `+ ${bulkDateien.length > 0 ? bulkDateien.length : ''} Datei(en) in den Speicher laden`}
        </button>
      </form>
      )}

      {/* --- 2. INDIZIERTE DOKUMENTE (MD & PDF DATENBANK, STANDARDMÄSSIG EINGEKLAPPT) --- */}
      <div data-help="wissen_filter_list" style={{ width: '100%' }}>
        <div
          onClick={() => setIsDocsListOpen(!isDocsListOpen)}
          style={{
            background: theme.cardBg,
            border: `1px solid ${isDocsListOpen ? theme.wissenAccent : theme.border}`,
            borderRadius: '12px',
            padding: '14px 20px',
            marginBottom: isDocsListOpen ? '14px' : '0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            cursor: 'pointer',
            userSelect: 'none',
            transition: 'all 0.2s ease'
          }}
        >
          <h3 style={{ margin: '0', color: theme.textMain, textAlign: 'left', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '16px', fontWeight: 800 }}>
            <Icon name="book" size={18} style={{ color: theme.wissenAccent }} />
            <span>Indizierte Dokumente ({aktiveListe.length})</span>
          </h3>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            {isDocsListOpen && (
              <>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setWissenAnzeigeModus('md'); }}
                  style={{
                    background: wissenAnzeigeModus === 'md' ? theme.wissenAccent : 'transparent',
                    color: wissenAnzeigeModus === 'md' ? '#fff' : theme.textMain,
                    border: `1px solid ${theme.wissenAccent}`,
                    padding: '6px 14px',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    fontWeight: 'bold',
                    fontSize: '12px'
                  }}>
                  MD Datenbank ({gefilterteMdEintraege.length})
                </button>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setWissenAnzeigeModus('pdf'); }}
                  style={{
                    background: wissenAnzeigeModus === 'pdf' ? theme.wissenAccent : 'transparent',
                    color: wissenAnzeigeModus === 'pdf' ? '#fff' : theme.textMain,
                    border: `1px solid ${theme.wissenAccent}`,
                    padding: '6px 14px',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    fontWeight: 'bold',
                    fontSize: '12px'
                  }}>
                  PDF Datenbank ({gefiltertePdfEintraege.length})
                </button>
              </>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsDocsListOpen(!isDocsListOpen);
              }}
              style={getWissenToggleBtnStyle(isDocsListOpen)}
            >
              <span>{isDocsListOpen ? 'Zuklappen' : 'Anzeigen'}</span>
              <Icon name={isDocsListOpen ? 'down' : 'right'} size={16} />
            </button>
          </div>
        </div>

        {isDocsListOpen && (
        <>
        <div style={{ display: 'flex', gap: '10px', marginBottom: '20px', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 min(100%, 150px)' }}>
            <select
              value={wissenFirmaFilter}
              onChange={(e) => setWissenFirmaFilter(e.target.value)}
              style={{ ...inputStyle, padding: '10px', fontSize: '13px' }}
            >
              <option value="">Alle Quellen &amp; Firmen</option>
              {isPrimaryOwnerUser && (
                <option value="Allgemein (Gerichte/Behörden)">Allgemein (Gerichte/Behörden - RSS)</option>
              )}
              <option value="Allgemein">Allgemein (Ohne Firma)</option>
              {mandanten.map(m => <option key={m.id} value={m.firmenname}>{m.firmenname}</option>)}
            </select>
          </div>
          <div style={{ flex: '1 1 min(100%, 150px)' }}>
            <select
              value={wissenGegnerFilter}
              onChange={(e) => setWissenGegnerFilter(e.target.value)}
              style={{ ...inputStyle, padding: '10px', fontSize: '13px' }}
            >
              <option value="">Alle Gegenparteien / Stellen</option>
              {gegnerListe.map(g => <option key={g.id} value={g.name}>{g.name}</option>)}
            </select>
          </div>
        </div>

        <div style={{ borderRadius: '8px', border: `1px solid ${theme.border}`, background: theme.cardBg, overflow: 'hidden' }}>

          {!isMobile ? (
            <div style={{ width: '100%', maxWidth: '100%', overflowX: 'hidden', boxSizing: 'border-box' }}>
              <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', fontSize: '13px', textAlign: 'left' }}>
                <colgroup>
                  <col style={{ width: 'calc(100% - 290px)' }} />
                  <col style={{ width: '200px' }} />
                  <col style={{ width: '90px' }} />
                </colgroup>
                <thead>
                  <tr style={{ background: theme.border, color: theme.textMain }}>
                    <th style={{ padding: '12px 14px' }}>Dokument / Datei</th>
                    <th style={{ padding: '12px 12px' }}>Zugeordnete Firma</th>
                    <th style={{ padding: '12px 10px', textAlign: 'center', whiteSpace: 'nowrap' }}>Aktion</th>
                  </tr>
                </thead>
                <tbody>
                  {sichtbareListe.length > 0 ? (
                    sichtbareListe.map(w => {
                      const darfLoeschen = darfEintragLoeschen(w);
                      return (
                        <tr key={w.id} style={{ borderBottom: `1px solid ${theme.border}`, transition: 'background 0.2s' }}>
                          <td style={{ padding: '12px 14px', minWidth: 0, overflow: 'hidden', verticalAlign: 'top' }}>
                            {w.dokument_url ? (
                              <a
                                href={w.dokument_url}
                                target="_blank"
                                rel="noreferrer"
                                title={w.datei_name}
                                style={{
                                  color: theme.wissenAccent,
                                  textDecoration: 'none',
                                  fontWeight: 'bold',
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  gap: '6px',
                                  maxWidth: '100%'
                                }}
                              >
                                <span style={{ flexShrink: 0, marginTop: '2px', display: 'inline-flex' }}>
                                  <Icon name="file" size={14} />
                                </span>
                                <span style={{ minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word', lineHeight: '1.35' }}>
                                  {w.datei_name}
                                </span>
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => oeffneTextVorschau(w)}
                                title="Kompletten Volltext im neuen Tab anzeigen"
                                style={{
                                  background: 'transparent',
                                  border: 'none',
                                  padding: 0,
                                  cursor: 'pointer',
                                  fontWeight: 'bold',
                                  color: theme.wissenAccent,
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  gap: '6px',
                                  fontSize: '13px',
                                  textAlign: 'left',
                                  maxWidth: '100%'
                                }}
                              >
                                <span style={{ flexShrink: 0, marginTop: '2px', display: 'inline-flex' }}>
                                  <Icon name="file" size={14} />
                                </span>
                                <span style={{ minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word', lineHeight: '1.35' }}>
                                  {w.datei_name}
                                </span>
                              </button>
                            )}
                            {w.inhalt_text && (
                              <div style={{ fontSize: '11px', color: theme.textMuted, marginTop: '4px', overflowWrap: 'anywhere', wordBreak: 'break-word', lineHeight: '1.4' }}>
                                {w.inhalt_text.length > 110 ? w.inhalt_text.substring(0, 110) + '...' : w.inhalt_text}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '12px 12px', color: theme.textMain, verticalAlign: 'top', overflowWrap: 'break-word', wordBreak: 'break-word' }}>
                            {w.firma || 'Allgemein'}
                          </td>
                          <td style={{ padding: '12px 10px', textAlign: 'center', verticalAlign: 'middle', whiteSpace: 'nowrap' }}>
                            {darfLoeschen ? (
                              <button onClick={() => loescheWissenEintrag(w)} style={{ background: 'transparent', border: 'none', color: theme.warningBorder, cursor: 'pointer', padding: '4px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }} title="Eintrag löschen">
                                <Icon name="trash" size={16} />
                              </button>
                            ) : (
                              <span style={{ fontSize: '11px', color: theme.textMuted }} title="Globale Rechtsprechung (Schreibgeschützt)">Geschützt</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan="3" style={{ padding: '20px', textAlign: 'center', color: theme.textMuted }}>
                        {wissenAnzeigeModus === 'md'
                          ? 'Keine MD-Dokumente im Wissensspeicher gefunden.'
                          : 'Keine PDF-Dokumente für diese Filterung gefunden.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {sichtbareListe.length > 0 ? (
                sichtbareListe.map(w => {
                  const darfLoeschen = darfEintragLoeschen(w);
                  return (
                    <div key={w.id} style={{ padding: '15px', borderBottom: `1px solid ${theme.border}`, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {w.dokument_url ? (
                        <a href={w.dokument_url} target="_blank" rel="noreferrer" title={w.datei_name} style={{ color: theme.wissenAccent, textDecoration: 'none', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px', maxWidth: '100%' }}>
                          <div style={{ flexShrink: 0, display: 'flex' }}><Icon name="file" size={14} /></div>
                          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'block', width: '100%' }}>
                            {w.datei_name}
                          </span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => oeffneTextVorschau(w)}
                          title={w.datei_name}
                          style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 'bold', color: theme.wissenAccent, display: 'flex', alignItems: 'center', gap: '6px', maxWidth: '100%', fontSize: '13px', textAlign: 'left' }}
                        >
                          <div style={{ flexShrink: 0, display: 'flex' }}><Icon name="file" size={14} /></div>
                          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'block', width: '100%' }}>
                            {w.datei_name}
                          </span>
                        </button>
                      )}

                      {w.inhalt_text && (
                        <div style={{ fontSize: '11px', color: theme.textMuted, lineHeight: '1.4' }}>
                          {w.inhalt_text.length > 110 ? w.inhalt_text.substring(0, 110) + '...' : w.inhalt_text}
                        </div>
                      )}

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                        <span style={{ fontSize: '12px', color: theme.textMain, fontWeight: '500' }}>{w.firma || 'Allgemein'}</span>
                        {darfLoeschen ? (
                          <button onClick={() => loescheWissenEintrag(w)} style={{ background: 'transparent', border: 'none', color: theme.warningBorder, cursor: 'pointer', padding: '4px' }} title="Eintrag löschen">
                            <Icon name="trash" size={16} />
                          </button>
                        ) : (
                          <span style={{ fontSize: '11px', color: theme.textMuted }} title="Globale Rechtsprechung (Schreibgeschützt)">Geschützt</span>
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div style={{ padding: '20px', textAlign: 'center', color: theme.textMuted }}>
                  {wissenAnzeigeModus === 'md'
                    ? 'Keine MD-Dokumente im Wissensspeicher gefunden.'
                    : 'Keine PDF-Dokumente für diese Filterung gefunden.'}
                </div>
              )}
            </div>
          )}

          {aktiveListe.length > visibleLimit && (
            <div style={{ padding: '14px', textAlign: 'center', borderTop: `1px solid ${theme.border}` }}>
              <button
                type="button"
                onClick={() => setVisibleLimit(prev => prev + 50)}
                style={{
                  background: 'transparent',
                  border: `1px solid ${theme.wissenAccent}`,
                  color: theme.wissenAccent,
                  padding: '8px 18px',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                  fontSize: '13px'
                }}
              >
                Weitere Einträge anzeigen ({sichtbareListe.length} von {aktiveListe.length})
              </button>
            </div>
          )}
        </div>
        </>
        )}
      </div>
    </div>
  );
}
