import React, { useState, useEffect, useCallback } from 'react';
import Icon from './Icon';
import { supabase } from './supabaseClient';
import { syncToGithub } from './utils';
import {
  cleanSlugForFilename,
  extractTextFromPDF,
  fileToBase64
} from './utils/aktenHelpers';
import {
  checkPrivacyGateForScanner,
  createPrivacySession,
  PRIVACY_TOKEN_AI_INSTRUCTION
} from './utils/privacyMasker';
import { PRIMARY_OWNER_USER_ID } from './config/authRoles';

export default function InboundPosteingang({
  session,
  theme,
  btnTextColor,
  mandanten,
  gegnerListe,
  showToast,
  activeInboundEmailId,
  onImportInboundPayload
}) {
  const [mailboxes, setMailboxes] = useState([]);
  const [emails, setEmails] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const [showArchiv, setShowArchiv] = useState(false);
  const [expandedPreviewId, setExpandedPreviewId] = useState(null);
  const [processingId, setProcessingId] = useState(null);
  const [processingStatus, setProcessingStatus] = useState('');
  const [showAddressesModal, setShowAddressesModal] = useState(false);

  const userId = session?.user?.id || null;

  const renderMailIcon = (size = 16) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
    >
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
  );

  const loadInboundData = useCallback(async () => {
    if (!userId) return;

    const [{ data: mbRows }, { data: mailRows }] = await Promise.all([
      supabase
        .from('inbound_mailboxes')
        .select('*')
        .eq('user_id', userId)
        .eq('mailbox_purpose', 'akten_posteingang')
        .eq('is_active', true)
        .order('created_at', { ascending: true }),
      supabase
        .from('inbound_emails')
        .select('*')
        .eq('user_id', userId)
        .eq('mailbox_purpose', 'akten_posteingang')
        .order('received_at', { ascending: false })
        .limit(80)
    ]);

    if (Array.isArray(mbRows)) setMailboxes(mbRows);
    if (Array.isArray(mailRows)) setEmails(mailRows);
  }, [userId]);

  useEffect(() => {
    loadInboundData();
  }, [loadInboundData]);

  // Echtzeit-Synchronisation für eingehende E-Mails & Status-Updates
  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`inbound_emails_cockpit_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'inbound_emails',
          filter: `user_id=eq.${userId}`
        },
        (payload) => {
          const rec = payload.new || payload.old;
          if (rec?.mailbox_purpose && rec.mailbox_purpose !== 'akten_posteingang') return;

          if (payload.eventType === 'INSERT' && payload.new) {
            setEmails((prev) => {
              if (prev.some((e) => e.id === payload.new.id)) return prev;
              return [payload.new, ...prev];
            });
            if (typeof showToast === 'function') {
              showToast(
                `Neue E-Mail im Posteingang: "${payload.new.subject || '(Ohne Betreff)'}"`,
                'success'
              );
            }
          } else {
            loadInboundData();
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, loadInboundData, showToast]);

  const offeneEmails = emails.filter((e) => e.status === 'neu' || e.status === 'in_pruefung');
  const archivEmails = emails.filter((e) => e.status === 'uebernommen' || e.status === 'verworfen');
  const sichtbareListe = showArchiv ? archivEmails : offeneEmails;

  // Lädt einen gespeicherten Anhang aus dem Bucket "dokumente" als echtes Browser-File-Objekt
  const downloadAttachmentAsFile = async (att) => {
    let blob = null;
    if (att?.storage_path) {
      const { data, error } = await supabase.storage.from('dokumente').download(att.storage_path);
      if (!error && data) blob = data;
    }
    if (!blob && att?.url) {
      const res = await fetch(att.url);
      if (res.ok) blob = await res.blob();
    }
    if (!blob) return null;
    const fname = att.filename || att.safe_filename || 'anhang.pdf';
    const mime = att.content_type || blob.type || 'application/octet-stream';
    return new File([blob], fname, { type: mime });
  };

  // Status-Update (Verwerfen / Manuell abhaken / Wiederherstellen)
  const handleStatusChange = async (emailRow, nextStatus) => {
    const { error } = await supabase
      .from('inbound_emails')
      .update({
        status: nextStatus,
        processed_at: nextStatus === 'uebernommen' || nextStatus === 'verworfen' ? new Date().toISOString() : null
      })
      .eq('id', emailRow.id)
      .eq('user_id', userId);

    if (error) {
      showToast('Status konnte nicht aktualisiert werden: ' + error.message, 'error');
      return;
    }

    setEmails((prev) =>
      prev.map((item) => (item.id === emailRow.id ? { ...item, status: nextStatus } : item))
    );

    if (nextStatus === 'verworfen') {
      showToast('E-Mail in den Papierkorb / Verworfene verschoben.', 'success');
    } else if (nextStatus === 'uebernommen') {
      showToast('E-Mail als erledigt / übernommen markiert.', 'success');
    } else if (nextStatus === 'neu') {
      showToast('E-Mail wieder in den offenen Posteingang gelegt.', 'success');
    }
  };

  // Option B: Schnelle Direkt-Übernahme in die Akten-Maske OHNE KI-Aufruf (0 Tokens)
  const handleDirectTransferWithoutAi = async (emailRow) => {
    const attachments = Array.isArray(emailRow.attachments) ? emailRow.attachments : [];
    const primaryPdf = attachments.find((a) => String(a.filename || '').toLowerCase().endsWith('.pdf'));

    const extraFiles = [];
    for (const att of attachments) {
      if (primaryPdf && att === primaryPdf) continue;
      try {
        const f = await downloadAttachmentAsFile(att);
        if (f) extraFiles.push(f);
      } catch (_e) {}
    }

    const receivedDate = emailRow.received_at
      ? new Date(emailRow.received_at).toISOString().split('T')[0]
      : new Date().toISOString().split('T')[0];

    const senderEmail = emailRow.reply_to_email || emailRow.from_email || '';
    const senderName = emailRow.from_name || senderEmail || 'E-Mail-Absender';

    const directPayload = {
      typ: 'Eingang',
      kanal: 'E-Mail',
      datum: receivedDate,
      thema: emailRow.subject || 'E-Mail-Eingang',
      aktion: `E-Mail-Eingang prüfen: ${emailRow.subject || ''}`.trim(),
      kontakt: senderName,
      gegner_email: senderEmail,
      unsere_firma: emailRow.unsere_firma || '',
      brief_entwurf: emailRow.body_text || '',
      raw_text: emailRow.body_text || '',
      pdf_url: primaryPdf?.url || undefined
    };

    await supabase
      .from('inbound_emails')
      .update({ status: 'in_pruefung' })
      .eq('id', emailRow.id)
      .eq('user_id', userId);

    setEmails((prev) =>
      prev.map((item) => (item.id === emailRow.id ? { ...item, status: 'in_pruefung' } : item))
    );

    if (typeof onImportInboundPayload === 'function') {
      onImportInboundPayload(directPayload, emailRow, extraFiles);
    }
    showToast('E-Mail ohne KI direkt in die Akten-Maske geladen.', 'success');
  };

  // Option A (Hauptweg): 1-Klick-Prüfung mit lokaler Browser-Schwärzung (privacyMasker) + KI-Triage
  const handleAiExamineAndLoad = async (emailRow) => {
    // 1. Stammdaten-Pflichtschranke prüfen
    const gateCheck = checkPrivacyGateForScanner(mandanten);
    if (!gateCheck.allowed) {
      window.alert(gateCheck.reason);
      showToast(
        'KI-Prüfung gesperrt: Bitte speichere zuerst deine eigenen Stammdaten im Reiter „WIR“.',
        'warning'
      );
      return;
    }

    setProcessingId(emailRow.id);
    setProcessingStatus('1/3 Lese E-Mail & Anhänge lokal im Browser aus...');

    try {
      const attachments = Array.isArray(emailRow.attachments) ? emailRow.attachments : [];
      let attachmentTextBlocks = [];
      let pdfBase64ForVision = null;
      let primaryPdfUrl = null;
      const extraFilesForForm = [];

      // Anhänge auswerten (PDFs / Textdateien lokal extrahieren)
      for (let i = 0; i < attachments.length; i++) {
        const att = attachments[i];
        const fnameLower = String(att?.filename || '').toLowerCase();
        const isPdf = fnameLower.endsWith('.pdf') || String(att?.content_type || '').includes('pdf');
        const isText = fnameLower.endsWith('.md') || fnameLower.endsWith('.txt');

        if (isPdf && !primaryPdfUrl && att?.url) {
          primaryPdfUrl = att.url;
        }

        const fileObj = await downloadAttachmentAsFile(att);
        if (!fileObj) continue;

        // Alle weiteren Anhänge (außer dem bereits per URL verknüpften Haupt-PDF) für das Abheften vormerken
        if (!(isPdf && att?.url === primaryPdfUrl)) {
          extraFilesForForm.push(fileObj);
        }

        if (isPdf && i < 3) {
          let pdfTxt = '';
          try {
            pdfTxt = await extractTextFromPDF(fileObj);
          } catch (pdfErr) {
            console.warn('PDF.js Hinweis bei E-Mail-Anhang:', pdfErr);
          }

          const cleanCheck = (pdfTxt || '').replace(/--- Seite \d+ ---/g, '').trim();
          if (cleanCheck.length >= 50) {
            attachmentTextBlocks.push(`=== PDF-ANHANG (${att.filename}) ===\n${pdfTxt}`);
          } else if (!pdfBase64ForVision) {
            const allowVision = window.confirm(
              'DATENSCHUTZ-HINWEIS (Gescanntes Bild-PDF im E-Mail-Anhang erkannt):\n\n' +
                `Der Anhang „${att.filename}“ enthält keine digitale Textschicht, sondern nur Bildseiten. ` +
                'Bei reinen Bild-PDFs ist eine lokale Vorab-Schwärzung im Browser technisch noch nicht möglich.\n\n' +
                'Soll für diesen Bild-Anhang dennoch die Cloud-Vision-Texterkennung (OCR) genutzt werden?'
            );
            if (allowVision) {
              pdfBase64ForVision = await fileToBase64(fileObj);
            }
          }
        } else if (isText && i < 3) {
          const t = await fileObj.text();
          if (t && t.trim()) {
            attachmentTextBlocks.push(`=== TEXT-ANHANG (${att.filename}) ===\n${t}`);
          }
        }
      }

      const receivedDateIso = emailRow.received_at
        ? new Date(emailRow.received_at).toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0];

      const fullUnmaskedDocument = [
        '=== EINGEHENDE E-MAIL ===',
        `Empfangen am: ${receivedDateIso}`,
        `An Postfach: ${emailRow.to_address || ''}${emailRow.unsere_firma ? ` (Mandant/Firma: ${emailRow.unsere_firma})` : ''}`,
        emailRow.abteilung_oder_nutzer ? `Zuständig / Abteilung: ${emailRow.abteilung_oder_nutzer}` : null,
        `Von Absender: ${emailRow.from_name ? `${emailRow.from_name} <${emailRow.from_email}>` : emailRow.from_email}`,
        emailRow.reply_to_email ? `Antwort-Adresse (Reply-To): ${emailRow.reply_to_email}` : null,
        `Betreff: ${emailRow.subject || '(Ohne Betreff)'}`,
        '',
        '--- NACHRICHTENTEXT ---',
        emailRow.body_text || '(Kein Nachrichtentext – siehe Anhang)',
        attachmentTextBlocks.length > 0 ? '\n' + attachmentTextBlocks.join('\n\n') : null
      ]
        .filter(Boolean)
        .join('\n');

      // 2. Lokale Schwärzung aller Stammdaten (WIR + GEGNER + Auto-IBAN/E-Mail/USt-ID)
      const privacySession = createPrivacySession({
        mandanten,
        gegnerListe
      });

      const maskedExcerpt = privacySession.maskText(fullUnmaskedDocument.substring(0, 14000));
      const textForAi = `${PRIVACY_TOKEN_AI_INSTRUCTION}\n${maskedExcerpt}`;
      const maskedCount = privacySession.getMaskedCount();

      setProcessingStatus(
        maskedCount > 0
          ? `2/3 ${maskedCount} Stammdaten-Merkmale lokal geschwärzt – KI-Triage läuft...`
          : '2/3 Sende E-Mail zur forensischen KI-Triage...'
      );

      const { data: triageRes, error: triageErr } = await supabase.functions.invoke('sonar-ai-triage', {
        body: {
          mode: 'ingestion',
          text: textForAi,
          pdf_base64: pdfBase64ForVision || undefined
        }
      });

      if (triageErr) {
        throw new Error(triageErr.message || 'Fehler beim Aufruf von sonar-ai-triage');
      }

      const rawReply = triageRes?.reply || triageRes;
      let parsedData = null;

      if (typeof rawReply === 'object' && rawReply !== null) {
        parsedData = rawReply;
      } else {
        const strReply = String(rawReply || '').trim();
        const jsonMatch = strReply.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          parsedData = JSON.parse(jsonMatch[0]);
        }
      }

      if (!parsedData || typeof parsedData !== 'object') {
        throw new Error('KI-Triage hat kein gültiges JSON zurückgegeben.');
      }

      // 3. Lokale Rückübersetzung aller Platzhalter in die echten Klardaten
      parsedData = privacySession.unmaskDeep(parsedData);

      const ocrFallback = parsedData.extracted_ocr_text || '';
      delete parsedData.extracted_ocr_text;

      const finalFullText =
        ocrFallback && attachmentTextBlocks.length === 0
          ? `${fullUnmaskedDocument}\n\n=== OCR-VOLLTEXT ANHANG ===\n${ocrFallback}`
          : fullUnmaskedDocument;

      parsedData.raw_text = finalFullText;
      parsedData.typ = parsedData.typ || 'Eingang';
      parsedData.kanal = 'E-Mail';
      parsedData.datum = parsedData.datum || receivedDateIso;

      // Sichere E-Mail-Metadaten als Fallback setzen, falls die KI sie leer gelassen hat
      if (!parsedData.thema && emailRow.subject) parsedData.thema = emailRow.subject;
      if (!parsedData.gegner_email) {
        parsedData.gegner_email = emailRow.reply_to_email || emailRow.from_email || '';
      }
      if (!parsedData.kontakt && (emailRow.from_name || emailRow.from_email)) {
        parsedData.kontakt = emailRow.from_name || emailRow.from_email;
      }
      if (!parsedData.unsere_firma && emailRow.unsere_firma) {
        parsedData.unsere_firma = emailRow.unsere_firma;
      }
      if (!parsedData.brief_entwurf) {
        parsedData.brief_entwurf = emailRow.body_text || finalFullText.substring(0, 4000);
      }

      // MD-Zwilling im Bucket "dokumente" anlegen (analog Web-Scanner)
      const rawBase = parsedData.clean_filename_base || parsedData.filename || parsedData.dateiname || emailRow.subject || '';
      delete parsedData.clean_filename_base;
      delete parsedData.filename;
      delete parsedData.dateiname;

      const todayCompact = receivedDateIso.replace(/-/g, '');
      const cleanedSlug = cleanSlugForFilename(rawBase);
      const baseName = cleanedSlug || `${todayCompact}-email-${Date.now().toString().slice(-4)}`;
      const finalMdName = `${baseName}.md`;

      setProcessingStatus(`3/3 Speichere .md-Zwilling (${finalMdName}) & öffne Akten-Maske...`);

      const mdBlob = new Blob([finalFullText], { type: 'text/markdown;charset=utf-8' });
      await supabase.storage
        .from('dokumente')
        .upload(finalMdName, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });

      if (userId === PRIMARY_OWNER_USER_ID) {
        await syncToGithub(finalMdName, finalFullText, primaryPdfUrl, 'inbound_email', showToast);
      }

      if (primaryPdfUrl) {
        parsedData.pdf_url = primaryPdfUrl;
      }

      await supabase
        .from('inbound_emails')
        .update({ status: 'in_pruefung' })
        .eq('id', emailRow.id)
        .eq('user_id', userId);

      setEmails((prev) =>
        prev.map((item) => (item.id === emailRow.id ? { ...item, status: 'in_pruefung' } : item))
      );

      if (typeof onImportInboundPayload === 'function') {
        onImportInboundPayload(parsedData, emailRow, extraFilesForForm);
      }

      showToast(
        `E-Mail datenschutzkonform geprüft & in Akten-Maske geladen!\nBitte prüfen und unten mit „+ In Akte abheften“ speichern.`,
        'success'
      );
    } catch (err) {
      console.error('Inbound KI-Prüfung Fehler:', err);
      showToast('Fehler bei der E-Mail-Prüfung: ' + (err.message || err), 'error');
    } finally {
      setProcessingId(null);
      setProcessingStatus('');
    }
  };

  const copyAddressToClipboard = async (addr) => {
    try {
      await navigator.clipboard.writeText(addr);
      showToast(`Empfangsadresse kopiert: ${addr}`, 'success');
    } catch (_e) {
      showToast(addr, 'info');
    }
  };

  // Wenn weder Postfächer noch E-Mails für diesen Account existieren (z. B. reiner Demo-Account ohne eigenes Inbound), dezent ausblenden
  if (mailboxes.length === 0 && emails.length === 0) {
    return null;
  }

  const hasNewUnread = offeneEmails.some((e) => e.status === 'neu');

  return (
    <div
      data-help="akten_inbound_posteingang"
      style={{
        background: theme.cardBg,
        borderRadius: '12px',
        border: hasNewUnread ? `1.5px solid ${theme.accent}` : `1px solid ${theme.border}`,
        padding: '14px 20px',
        width: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px'
      }}
    >
      {/* KOPFZEILE */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px'
        }}
      >
        <div
          onClick={() => setIsOpen((prev) => !prev)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            cursor: 'pointer',
            flexWrap: 'wrap'
          }}
        >
          <span style={{ color: theme.accent, display: 'inline-flex', alignItems: 'center' }}>
            {renderMailIcon(17)}
          </span>
          <strong style={{ fontSize: '13.5px', color: theme.textMain, letterSpacing: '0.3px' }}>
            E-MAIL-POSTEINGANG ({offeneEmails.length} offen)
          </strong>

          {offeneEmails.length > 0 && (
            <span
              style={{
                background: hasNewUnread ? theme.accent : 'rgba(245, 158, 11, 0.2)',
                color: hasNewUnread ? btnTextColor : '#fbbf24',
                border: hasNewUnread ? 'none' : '1px solid #f59e0b',
                borderRadius: '999px',
                padding: '2px 10px',
                fontSize: '11.5px',
                fontWeight: 800
              }}
            >
              {hasNewUnread
                ? `${offeneEmails.filter((e) => e.status === 'neu').length} NEU ZUR PRÜFUNG`
                : 'In Bearbeitung'}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {mailboxes.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAddressesModal((prev) => !prev)}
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
              title="Eigene Weiterleitungs-Adressen (*@in.sonar-hub.de) anzeigen & kopieren"
            >
              {showAddressesModal ? 'Empfangsadressen schließen' : `Empfangsadressen (${mailboxes.length})`}
            </button>
          )}

          <button
            type="button"
            onClick={() => loadInboundData()}
            style={{
              background: 'transparent',
              color: theme.textMuted,
              border: `1px solid ${theme.border}`,
              borderRadius: '6px',
              padding: '5px 10px',
              fontSize: '11.5px',
              fontWeight: 'bold',
              cursor: 'pointer'
            }}
            title="Posteingang manuell aktualisieren"
          >
            ↻ Aktualisieren
          </button>

          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            style={{
              background: isOpen ? 'transparent' : theme.accent,
              color: isOpen ? theme.textMain : btnTextColor,
              border: `1px solid ${isOpen ? theme.border : theme.accent}`,
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer'
            }}
          >
            {isOpen ? 'Zuklappen ▲' : `Posteingang öffnen (${offeneEmails.length}) ▼`}
          </button>
        </div>
      </div>

      {/* EINKLAPPBARE INFO-BOX MIT DEN AKTIVEN WEITERLEITUNGS-ADRESSEN */}
      {showAddressesModal && mailboxes.length > 0 && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: '8px',
            background: theme.inputBg,
            border: `1px dashed ${theme.accent}`,
            textAlign: 'left',
            fontSize: '12.5px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}
        >
          <div style={{ fontWeight: 'bold', color: theme.textMain }}>
            Deine aktiven SONAR-Annahmeadressen (für automatische Kopie-Weiterleitung oder manuelles Weiterleiten):
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {mailboxes.map((mb) => (
              <button
                key={mb.id}
                type="button"
                onClick={() => copyAddressToClipboard(mb.inbound_address)}
                style={{
                  background: theme.cardBg,
                  color: theme.textMain,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '6px',
                  padding: '6px 10px',
                  fontSize: '12px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px'
                }}
                title="Klicken zum Kopieren"
              >
                <span style={{ fontFamily: 'monospace', fontWeight: 'bold', color: theme.accent }}>
                  {mb.inbound_address}
                </span>
                <span style={{ color: theme.textMuted }}>
                  → {mb.unsere_firma || 'Mandant'}
                  {mb.abteilung_oder_nutzer ? ` (${mb.abteilung_oder_nutzer})` : ''}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* AUFGEKLAPPTE POSTEINGANGS-LISTE */}
      {isOpen && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '4px' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
              borderBottom: `1px solid ${theme.border}`,
              paddingBottom: '8px'
            }}
          >
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setShowArchiv(false)}
                style={{
                  background: !showArchiv ? theme.accent : 'transparent',
                  color: !showArchiv ? btnTextColor : theme.textMuted,
                  border: `1px solid ${!showArchiv ? theme.accent : theme.border}`,
                  borderRadius: '6px',
                  padding: '5px 11px',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                Offen zur Prüfung ({offeneEmails.length})
              </button>
              <button
                type="button"
                onClick={() => setShowArchiv(true)}
                style={{
                  background: showArchiv ? theme.accent : 'transparent',
                  color: showArchiv ? btnTextColor : theme.textMuted,
                  border: `1px solid ${showArchiv ? theme.accent : theme.border}`,
                  borderRadius: '6px',
                  padding: '5px 11px',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                Übernommen / Verworfen ({archivEmails.length})
              </button>
            </div>

            {processingId && (
              <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#f59e0b' }}>
                ⏳ {processingStatus}
              </span>
            )}
          </div>

          {sichtbareListe.length === 0 ? (
            <div
              style={{
                padding: '16px',
                textAlign: 'center',
                color: theme.textMuted,
                fontSize: '13px',
                background: theme.inputBg,
                borderRadius: '8px'
              }}
            >
              {showArchiv
                ? 'Noch keine übernommenen oder verworfenen E-Mails vorhanden.'
                : 'Aktuell keine offenen E-Mails im Posteingang.'}
            </div>
          ) : (
            sichtbareListe.map((mail) => {
              const attachments = Array.isArray(mail.attachments) ? mail.attachments : [];
              const isExpanded = expandedPreviewId === mail.id;
              const isCurrentlyLoaded = activeInboundEmailId === mail.id;
              const isThisProcessing = processingId === mail.id;
              const dtStr = mail.received_at
                ? new Date(mail.received_at).toLocaleString('de-DE', {
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit'
                  })
                : '-';

              return (
                <div
                  key={mail.id}
                  style={{
                    background: theme.inputBg,
                    border: isCurrentlyLoaded
                      ? '1.5px solid #10b981'
                      : mail.status === 'neu'
                        ? `1px solid ${theme.accent}`
                        : `1px solid ${theme.border}`,
                    borderRadius: '8px',
                    padding: '12px 14px',
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px'
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: '10px',
                      flexWrap: 'wrap'
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '220px', flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '11.5px', color: theme.textMuted, fontFamily: 'monospace' }}>
                          {dtStr}
                        </span>
                        {mail.unsere_firma && (
                          <span
                            style={{
                              background: 'rgba(14, 165, 233, 0.14)',
                              color: theme.accent,
                              border: `1px solid ${theme.accent}`,
                              borderRadius: '4px',
                              padding: '1px 7px',
                              fontSize: '11px',
                              fontWeight: 'bold'
                            }}
                          >
                            {mail.unsere_firma}
                            {mail.abteilung_oder_nutzer ? ` • ${mail.abteilung_oder_nutzer}` : ''}
                          </span>
                        )}
                        {mail.status === 'in_pruefung' && (
                          <span
                            style={{
                              background: 'rgba(245, 158, 11, 0.16)',
                              color: '#fbbf24',
                              border: '1px solid #f59e0b',
                              borderRadius: '4px',
                              padding: '1px 7px',
                              fontSize: '11px',
                              fontWeight: 'bold'
                            }}
                          >
                            In Maske geladen
                          </span>
                        )}
                        {mail.status === 'uebernommen' && (
                          <span
                            style={{
                              background: 'rgba(16, 185, 129, 0.16)',
                              color: '#10b981',
                              border: '1px solid #10b981',
                              borderRadius: '4px',
                              padding: '1px 7px',
                              fontSize: '11px',
                              fontWeight: 'bold'
                            }}
                          >
                            ✓ In Akte übernommen
                          </span>
                        )}
                        {mail.status === 'verworfen' && (
                          <span
                            style={{
                              background: 'rgba(239, 68, 68, 0.14)',
                              color: '#f87171',
                              border: '1px solid #ef4444',
                              borderRadius: '4px',
                              padding: '1px 7px',
                              fontSize: '11px',
                              fontWeight: 'bold'
                            }}
                          >
                            Verworfen
                          </span>
                        )}
                      </div>

                      <div style={{ fontSize: '14px', fontWeight: 800, color: theme.textMain }}>
                        {mail.subject || '(Ohne Betreff)'}
                      </div>

                      <div style={{ fontSize: '12.5px', color: theme.textMuted }}>
                        Von:{' '}
                        <strong style={{ color: theme.textMain }}>
                          {mail.from_name ? `${mail.from_name} <${mail.from_email}>` : mail.from_email}
                        </strong>
                        {' • '}An: <span style={{ fontFamily: 'monospace' }}>{mail.to_address}</span>
                      </div>

                      {/* ANHÄNGE ALS KLICKBARE CHIPS */}
                      {attachments.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
                          {attachments.map((att, idx) => (
                            <a
                              key={idx}
                              href={att.url || '#'}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                background: theme.cardBg,
                                color: theme.accent,
                                border: `1px solid ${theme.border}`,
                                borderRadius: '4px',
                                padding: '3px 8px',
                                fontSize: '11.5px',
                                fontWeight: 'bold',
                                textDecoration: 'none'
                              }}
                              title="Anhang im neuen Tab ansehen"
                            >
                              <Icon name="paperclip" size={12} />
                              <span>{att.filename || `Anhang ${idx + 1}`}</span>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* AKTIONS-BUTTONS RECHTS (STÜCK FÜR STÜCK) */}
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <button
                        type="button"
                        onClick={() => setExpandedPreviewId(isExpanded ? null : mail.id)}
                        style={{
                          background: 'transparent',
                          color: theme.textMain,
                          border: `1px solid ${theme.border}`,
                          borderRadius: '6px',
                          padding: '7px 10px',
                          fontSize: '12px',
                          fontWeight: 'bold',
                          cursor: 'pointer'
                        }}
                      >
                        {isExpanded ? 'Vorschau schließen' : 'Vorschau'}
                      </button>

                      {!showArchiv ? (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(processingId)}
                            onClick={() => handleAiExamineAndLoad(mail)}
                            style={{
                              background: theme.accent,
                              color: btnTextColor,
                              border: 'none',
                              borderRadius: '6px',
                              padding: '7px 12px',
                              fontSize: '12px',
                              fontWeight: 800,
                              cursor: processingId ? 'wait' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              opacity: processingId && !isThisProcessing ? 0.6 : 1
                            }}
                            title="Schwärzt sensible Stammdaten lokal im Browser, prüft E-Mail & PDF-Anhänge per KI und füllt die Akten-Maske aus"
                          >
                            <Icon name="brain" size={14} />
                            <span>
                              {isThisProcessing ? 'Prüft...' : 'Jetzt prüfen & in Maske laden'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(processingId)}
                            onClick={() => handleDirectTransferWithoutAi(mail)}
                            style={{
                              background: 'transparent',
                              color: theme.accent,
                              border: `1px solid ${theme.accent}`,
                              borderRadius: '6px',
                              padding: '7px 10px',
                              fontSize: '12px',
                              fontWeight: 'bold',
                              cursor: 'pointer'
                            }}
                            title="Ohne KI-Aufruf direkt 1:1 in die Akten-Maske übernehmen"
                          >
                            Ohne KI laden
                          </button>

                          {mail.status === 'in_pruefung' && (
                            <button
                              type="button"
                              onClick={() => handleStatusChange(mail, 'uebernommen')}
                              style={{
                                background: '#10b981',
                                color: '#000',
                                border: 'none',
                                borderRadius: '6px',
                                padding: '7px 10px',
                                fontSize: '12px',
                                fontWeight: 800,
                                cursor: 'pointer'
                              }}
                              title="Manuell als erledigt/übernommen abhaken"
                            >
                              ✓ Erledigt
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={Boolean(processingId)}
                            onClick={() => handleStatusChange(mail, 'verworfen')}
                            style={{
                              background: 'transparent',
                              color: '#f87171',
                              border: '1px solid rgba(239, 68, 68, 0.5)',
                              borderRadius: '6px',
                              padding: '7px 10px',
                              fontSize: '12px',
                              fontWeight: 'bold',
                              cursor: 'pointer'
                            }}
                            title="Werbung / Unwichtiges ohne KI-Kosten verwerfen"
                          >
                            Verwerfen
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(mail, 'neu')}
                          style={{
                            background: 'transparent',
                            color: theme.accent,
                            border: `1px solid ${theme.accent}`,
                            borderRadius: '6px',
                            padding: '7px 12px',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            cursor: 'pointer'
                          }}
                        >
                          ↩ Zurück in Posteingang
                        </button>
                      )}
                    </div>
                  </div>

                  {/* AUFKLAPPBARE TEXT-VORSCHAU */}
                  {isExpanded && (
                    <div
                      style={{
                        marginTop: '6px',
                        padding: '10px 12px',
                        borderRadius: '6px',
                        background: theme.cardBg,
                        border: `1px dashed ${theme.border}`,
                        fontSize: '12.5px',
                        color: theme.textMain,
                        whiteSpace: 'pre-wrap',
                        maxHeight: '240px',
                        overflowY: 'auto',
                        fontFamily: 'monospace'
                      }}
                    >
                      {mail.body_text && mail.body_text.trim()
                        ? mail.body_text
                        : '(Kein reiner Textinhalt – bitte oben den PDF-Anhang anklicken oder per KI auslesen lassen.)'}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
