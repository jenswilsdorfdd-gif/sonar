// src/SupportCenterModal.jsx
// SCHLANKES ORGAN-SUPPORT-CENTER (REINE BENUTZER-ANSICHT FÜR ALLE NUTZER IM SONAR_COCKPIT)
// - Stufe 6.6d (Gehirn-vs.-Organe): Vollständige Entkopplung von Admin-Funktionen & internen System-Alarmen.
//   Zugangs-Freischaltungen liegen in Flügel A (SaasControlCenter), Ticket-Leitstand, System-Alarme &
//   Wartungsschalter liegen in Flügel B (SupportControlPanel / TechControlRoom) des SONAR_MANAGERCOCKPIT.
// - Jeder Nutzer (inkl. Jens & Nico) sieht im SONAR_COCKPIT ausschließlich eigene echte Support-Tickets,
//   die zentral gepflegte Support-Nummer/Erreichbarkeit und kann Störungen (SLA P1–P4) melden.

import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import { getActiveLegalOperator } from './config/sonarLegalConfig';

const DEFAULT_SUPPORT_SETTINGS = {
  support_phone: '+49 176 81559491',
  support_hours: 'Mo–Fr, 09:00–17:00 Uhr',
  support_email: 'support@sonar-hub.de',
  support_notice: ''
};

const SLA_OPTIONS = [
  { value: 'P3', label: 'Normal (P3 · Reaktionsziel 24h) – Allgemeine Frage oder Hinweis' },
  { value: 'P2', label: 'Hoch (P2 · Reaktionsziel 8h) – Wichtige Funktion eingeschränkt' },
  { value: 'P1', label: 'Kritisch (P1 · Reaktionsziel 2h) – Ausfall oder akute Fristgefahr' },
  { value: 'P4', label: 'Niedrig (P4 · Reaktionsziel 48h) – Wunsch oder Rückmeldung' }
];

const SLA_BADGE_LABELS = {
  P1: 'P1 Kritisch (2h)',
  P2: 'P2 Hoch (8h)',
  P3: 'P3 Normal (24h)',
  P4: 'P4 Niedrig (48h)'
};

// Filtert interne System-Check-up- & Technik-Alarme aus der normalen Benutzer-Ansicht im Cockpit aus
// (diese gehören exklusiv in Flügel B des SONAR_MANAGERCOCKPIT)
function isInternalSystemTicket(t) {
  if (!t) return false;
  const subj = String(t.subject || '').toUpperCase();
  const type = String(t.ticket_type || '').toLowerCase();
  return (
    subj.includes('[SYSTEM-CHECK-UP ALARM]') ||
    subj.includes('[SONAR-TECH]') ||
    subj.includes('REPARATURBEDARF (CHK-') ||
    type.includes('system') ||
    type.includes('tech_alert')
  );
}

export default function SupportCenterModal({
  session,
  theme,
  isDarkMode,
  isOpen,
  onClose,
  onUnreadCountChange,
  showToast
}) {
  const userId = session?.user?.id || null;
  const userEmail = (session?.user?.email || '').trim().toLowerCase();
  const op = getActiveLegalOperator();

  // Zentrale Support-Konfiguration aus dem SONAR_MANAGERCOCKPIT (Single Source of Truth)
  const [supportSettings, setSupportSettings] = useState(DEFAULT_SUPPORT_SETTINGS);

  // Eigene Tickets dieses Benutzers
  const [tickets, setTickets] = useState([]);
  const [selectedTicketId, setSelectedTicketId] = useState(null);

  // Formular-States: Neues Ticket / Störungsmeldung
  const [showNewTicketForm, setShowNewTicketForm] = useState(false);
  const [newTicketType, setNewTicketType] = useState('support'); // 'support' | 'sales_upgrade'
  const [newSlaClass, setNewSlaClass] = useState('P3'); // 'P1' | 'P2' | 'P3' | 'P4'
  const [newSubject, setNewSubject] = useState('');
  const [newName, setNewName] = useState('');
  const [newFirma, setNewFirma] = useState('');
  const [newMessage, setNewMessage] = useState('');

  // Antwort-Feld im offenen Ticket-Thread
  const [replyText, setReplyText] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const formatTs = (iso) => {
    if (!iso) return '-';
    return new Date(iso).toLocaleString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const isOwnTicket = useCallback(
    (t) => {
      if (!t || isInternalSystemTicket(t)) return false;
      if (userId && t.user_id === userId) return true;
      if (userEmail && String(t.user_email || '').trim().toLowerCase() === userEmail) return true;
      return false;
    },
    [userId, userEmail]
  );

  // --- NUR EIGENE BENUTZER-TICKETS & ZENTRALE SUPPORT-DATEN LADEN ---
  const loadSupportData = useCallback(async () => {
    if (!userId) return;

    try {
      const [tickRes, sysRes] = await Promise.all([
        supabase
          .from('support_tickets')
          .select('*')
          .eq('user_id', userId)
          .order('updated_at', { ascending: false })
          .limit(50),
        supabase.rpc('get_support_system_settings')
      ]);

      if (!sysRes.error && sysRes.data && typeof sysRes.data === 'object') {
        setSupportSettings({
          support_phone: sysRes.data.support_phone || DEFAULT_SUPPORT_SETTINGS.support_phone,
          support_hours: sysRes.data.support_hours || DEFAULT_SUPPORT_SETTINGS.support_hours,
          support_email: sysRes.data.support_email || DEFAULT_SUPPORT_SETTINGS.support_email,
          support_notice: sysRes.data.support_notice || ''
        });
      }

      const rawList = !tickRes.error && Array.isArray(tickRes.data) ? tickRes.data : [];
      const ownList = rawList.filter(isOwnTicket);
      setTickets(ownList);

      const unreadUserCount = ownList.filter((t) => Boolean(t.unread_by_user)).length;
      if (typeof onUnreadCountChange === 'function') {
        onUnreadCountChange(unreadUserCount);
      }
    } catch (err) {
      console.warn('Support-Center Datenabruf Hinweis:', err);
    }
  }, [userId, isOwnTicket, onUnreadCountChange]);

  // --- ECHTZEIT-LISTENER AUSSCHLIESSLICH FÜR ANTWORTEN AUF EIGENE BENUTZER-TICKETS ---
  useEffect(() => {
    if (!userId) return;
    loadSupportData();

    const channel = supabase
      .channel(`sonar_support_user_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'support_tickets',
          filter: `user_id=eq.${userId}`
        },
        (payload) => {
          loadSupportData();

          if (
            payload.eventType === 'UPDATE' &&
            payload.new?.unread_by_user === true &&
            payload.old?.unread_by_user !== true &&
            isOwnTicket(payload.new)
          ) {
            if (typeof showToast === 'function') {
              showToast(
                `Neue Antwort vom SONAR Support zu „${payload.new.subject}“ eingegangen.`,
                'success'
              );
            }
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, isOwnTicket, loadSupportData, showToast]);

  useEffect(() => {
    if (isOpen) {
      loadSupportData();
    }
  }, [isOpen, loadSupportData]);

  // --- EIGENES TICKET ÖFFNEN & ALS GELESEN MARKIEREN ---
  const handleSelectTicket = async (ticket) => {
    if (!ticket) return;
    setSelectedTicketId(ticket.id);
    setShowNewTicketForm(false);

    if (ticket.unread_by_user) {
      setTickets((prev) =>
        prev.map((t) => (t.id === ticket.id ? { ...t, unread_by_user: false } : t))
      );
      await supabase
        .from('support_tickets')
        .update({ unread_by_user: false })
        .eq('id', ticket.id)
        .eq('user_id', userId);
      loadSupportData();
    }
  };

  // --- NEUE STÖRUNG / SUPPORT-ANFRAGE INS MANAGERCOCKPIT SENDEN ---
  const handleCreateTicket = async (e) => {
    e.preventDefault();
    if (!newSubject.trim() || !newMessage.trim() || busyAction) return;

    setBusyAction(true);
    try {
      const nowIso = new Date().toISOString();
      const chosenSla = ['P1', 'P2', 'P3', 'P4'].includes(newSlaClass) ? newSlaClass : 'P3';
      const firstMsg = {
        id: 'msg_' + Date.now(),
        sender: 'user',
        sender_name: newName.trim() || userEmail,
        text: newMessage.trim(),
        created_at: nowIso
      };

      const { data: inserted, error } = await supabase
        .from('support_tickets')
        .insert([
          {
            user_id: userId,
            user_email: userEmail,
            user_name: newName.trim() || null,
            user_firma: newFirma.trim() || null,
            organ: 'cockpit',
            sla_class: chosenSla,
            ticket_type: newTicketType,
            subject: newSubject.trim(),
            status: 'open',
            messages: [firstMsg],
            unread_by_owner: true,
            unread_by_user: false,
            created_at: nowIso,
            updated_at: nowIso
          }
        ])
        .select('*')
        .single();

      if (error) throw new Error(error.message);

      // Optionale E-Mail-Info an das HQ (kein Blocker)
      try {
        await supabase.functions.invoke('sonar-send-email', {
          body: {
            to: op.adminNotifyEmail || op.contactEmail,
            subject: `[SONAR Support ${chosenSla} · COCKPIT] ${newSubject.trim()} (${userEmail})`,
            text: `Neues Ticket im SONAR Cockpit (zentral im Managercockpit Flügel B sichtbar):\n\nOrgan: SONAR COCKPIT\nDringlichkeit / SLA: ${SLA_BADGE_LABELS[chosenSla] || chosenSla}\nVon: ${newName.trim() || '-'} (${userEmail})\nFirma: ${newFirma.trim() || '-'}\nKategorie: ${newTicketType === 'sales_upgrade' ? 'Vollversion / Einrichtung (Sales)' : 'Technischer Support / Störung'}\nBetreff: ${newSubject.trim()}\n\nNachricht:\n${newMessage.trim()}`,
            isOwnerAccount: false,
            isFullAccessAccount: true,
            userLoginEmail: op.contactEmail,
            unsereFirma: op.supportMailSignOffCompany,
            skipPdfAttachment: true,
            skipOwnerCc: true
          }
        });
      } catch (_mailIgnore) {
        // Kein Blocker für den Benutzer
      }

      setNewSubject('');
      setNewMessage('');
      setNewSlaClass('P3');
      setShowNewTicketForm(false);
      await loadSupportData();
      if (inserted?.id) setSelectedTicketId(inserted.id);

      if (typeof showToast === 'function') {
        showToast('Ihre Support-Anfrage wurde übermittelt. Wir melden uns gemäß SLA hier & per E-Mail!', 'success');
      }
    } catch (err) {
      if (typeof showToast === 'function') {
        showToast('Fehler beim Senden des Tickets: ' + (err.message || err), 'error');
      }
    } finally {
      setBusyAction(false);
    }
  };

  // --- RÜCKFRAGE / ERGÄNZUNG IM EIGENEN TICKET SENDEN ---
  const handleSendReply = async (e) => {
    e.preventDefault();
    const activeTicket = tickets.find((t) => t.id === selectedTicketId);
    if (!activeTicket || !replyText.trim() || busyAction) return;

    setBusyAction(true);
    try {
      const nowIso = new Date().toISOString();
      const cleanReply = replyText.trim();
      const existingMsgs = Array.isArray(activeTicket.messages) ? activeTicket.messages : [];

      const newMsg = {
        id: 'msg_' + Date.now(),
        sender: 'user',
        sender_name: activeTicket.user_name || userEmail,
        text: cleanReply,
        created_at: nowIso
      };

      const { error: updErr } = await supabase
        .from('support_tickets')
        .update({
          messages: [...existingMsgs, newMsg],
          status: 'open',
          unread_by_owner: true,
          unread_by_user: false,
          updated_at: nowIso
        })
        .eq('id', activeTicket.id)
        .eq('user_id', userId);

      if (updErr) throw new Error(updErr.message);

      setReplyText('');
      await loadSupportData();
      if (typeof showToast === 'function') {
        showToast('Nachricht erfolgreich an den SONAR Support gesendet.', 'success');
      }
    } catch (err) {
      if (typeof showToast === 'function') {
        showToast('Fehler beim Senden der Nachricht: ' + (err.message || err), 'error');
      }
    } finally {
      setBusyAction(false);
    }
  };

  if (!isOpen) return null;

  const activeTicket = tickets.find((t) => t.id === selectedTicketId) || null;
  const telHref = `tel:${String(supportSettings.support_phone || '').replace(/[^+\d]/g, '')}`;

  const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: '8px',
    border: `1px solid ${theme.inputBorder}`,
    background: theme.inputBg,
    color: theme.textMain,
    fontSize: '13px',
    outline: 'none',
    boxSizing: 'border-box'
  };

  const getStatusBadge = (status) => {
    if (status === 'closed' || status === 'resolved') {
      return { label: 'Erledigt', color: theme.textMuted, border: theme.border };
    }
    if (status === 'answered' || status === 'waiting_customer') {
      return { label: 'Beantwortet', color: '#0F3D6E', border: '#0F3D6E' };
    }
    if (status === 'in_progress') {
      return { label: 'In Bearbeitung', color: '#0F3D6E', border: '#0F3D6E' };
    }
    return { label: 'Offen', color: '#C2410C', border: '#C2410C' };
  };

  const getTypeLabel = (type) => {
    if (type === 'sales_upgrade') return 'Vollversion / Einrichtung';
    if (type === 'access_request') return 'Zugangs-Freigabe';
    return 'Technischer Support';
  };

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.82)',
        zIndex: 10070,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '14px'
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: theme.cardBg,
          border: `1px solid ${theme.border}`,
          borderRadius: '14px',
          maxWidth: '860px',
          width: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 22px 55px rgba(0,0,0,0.75)',
          textAlign: 'left'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* MODAL HEADER */}
        <div
          style={{
            padding: '16px 22px',
            background: theme.inputBg,
            borderBottom: `1px solid ${theme.border}`,
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <Icon name="mail" size={20} style={{ color: theme.accent }} />
              <strong style={{ color: theme.textMain, fontSize: '16px' }}>
                SONAR Support &amp; Störungsmeldung
              </strong>
            </div>

            <button
              type="button"
              onClick={onClose}
              style={{
                background: 'transparent',
                border: `1px solid ${theme.border}`,
                color: theme.textMuted,
                borderRadius: '6px',
                padding: '5px 11px',
                cursor: 'pointer',
                fontWeight: 'bold',
                fontSize: '14px'
              }}
            >
              ✕
            </button>
          </div>

          {/* ZENTRALE SUPPORT-KONTAKTLEISTE (LIVE AUS SONAR_MANAGERCOCKPIT) */}
          <div
            style={{
              padding: '10px 14px',
              borderRadius: '9px',
              background: theme.cardBg,
              border: `1px solid ${theme.border}`,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px',
              fontSize: '12.5px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', color: theme.textMain }}>
              <span>
                <strong style={{ color: theme.accent }}>Support-Telefon:</strong>{' '}
                <a href={telHref} style={{ color: theme.textMain, fontWeight: 700, textDecoration: 'underline' }}>
                  {supportSettings.support_phone}
                </a>
              </span>
              <span style={{ color: theme.textMuted }}>
                ({supportSettings.support_hours})
              </span>
              <span>
                <strong style={{ color: theme.accent }}>E-Mail:</strong>{' '}
                <a
                  href={`mailto:${supportSettings.support_email}`}
                  style={{ color: theme.textMain, fontWeight: 600, textDecoration: 'underline' }}
                >
                  {supportSettings.support_email}
                </a>
              </span>
            </div>
          </div>

          {supportSettings.support_notice && (
            <div
              role="status"
              style={{
                padding: '9px 13px',
                borderRadius: '8px',
                background: isDarkMode ? 'rgba(194, 65, 12, 0.16)' : '#FFF7ED',
                border: '1px solid #C2410C',
                color: isDarkMode ? '#FDBA74' : '#C2410C',
                fontSize: '12.5px',
                fontWeight: 600
              }}
            >
              Hinweis vom SONAR Support: {supportSettings.support_notice}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <span style={{ fontSize: '12.5px', color: theme.textMuted }}>
              Direkter Draht zum SONAR Support – Antworten erscheinen live hier und gehen zusätzlich an <strong>{userEmail}</strong>.
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedTicketId(null);
                setShowNewTicketForm(true);
              }}
              style={{
                background: theme.accent,
                color: isDarkMode ? '#020617' : '#ffffff',
                border: 'none',
                borderRadius: '8px',
                padding: '8px 14px',
                fontSize: '12.5px',
                fontWeight: 'bold',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Icon name="send" size={14} />
              <span>Neue Störung / Anfrage melden</span>
            </button>
          </div>
        </div>

        {/* MODAL BODY */}
        <div
          style={{
            padding: '20px 22px',
            overflowY: 'auto',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: '14px'
          }}
        >
          {(showNewTicketForm || tickets.length === 0) && !activeTicket && (
            <form
              onSubmit={handleCreateTicket}
              style={{
                background: theme.inputBg,
                border: `1px solid ${theme.border}`,
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ color: theme.accent, fontSize: '14px' }}>
                  Neue Störung oder Support-Anfrage melden
                </strong>
                {tickets.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowNewTicketForm(false)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: theme.textMuted,
                      cursor: 'pointer',
                      fontSize: '12px',
                      textDecoration: 'underline'
                    }}
                  >
                    Abbrechen
                  </button>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: theme.textMuted, marginBottom: '5px', textTransform: 'uppercase' }}>
                    Anliegen / Kategorie
                  </label>
                  <select
                    value={newTicketType}
                    onChange={(e) => setNewTicketType(e.target.value)}
                    style={inputStyle}
                  >
                    <option value="support">Technischer Support / Störungsmeldung</option>
                    <option value="sales_upgrade">Vollversion / Erweiterung / Angebot anfragen</option>
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: theme.textMuted, marginBottom: '5px', textTransform: 'uppercase' }}>
                    Dringlichkeit / SLA-Klasse
                  </label>
                  <select
                    value={newSlaClass}
                    onChange={(e) => setNewSlaClass(e.target.value)}
                    style={inputStyle}
                  >
                    {SLA_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: theme.textMuted, marginBottom: '5px', textTransform: 'uppercase' }}>
                    Ihr Name (optional)
                  </label>
                  <input
                    type="text"
                    placeholder="z. B. Max Mustermann"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: theme.textMuted, marginBottom: '5px', textTransform: 'uppercase' }}>
                    Firma / Kanzlei (optional)
                  </label>
                  <input
                    type="text"
                    placeholder="z. B. Muster GmbH"
                    value={newFirma}
                    onChange={(e) => setNewFirma(e.target.value)}
                    style={inputStyle}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: theme.textMuted, marginBottom: '5px', textTransform: 'uppercase' }}>
                  Betreff*
                </label>
                <input
                  type="text"
                  required
                  placeholder="Kurze Zusammenfassung Ihres Anliegens oder der Störung..."
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: theme.textMuted, marginBottom: '5px', textTransform: 'uppercase' }}>
                  Ihre Nachricht*
                </label>
                <textarea
                  required
                  rows={4}
                  placeholder="Beschreiben Sie kurz Ihre Frage, den Fehler oder Ihren Wunsch..."
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  style={{ ...inputStyle, resize: 'vertical' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="submit"
                  disabled={busyAction}
                  style={{
                    background: theme.accent,
                    color: isDarkMode ? '#020617' : '#ffffff',
                    border: 'none',
                    borderRadius: '8px',
                    padding: '10px 18px',
                    fontWeight: 'bold',
                    fontSize: '13px',
                    cursor: busyAction ? 'wait' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                >
                  <Icon name="send" size={15} />
                  <span>{busyAction ? 'Übermittle...' : 'Ticket jetzt absenden'}</span>
                </button>
              </div>
            </form>
          )}

          {activeTicket ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setSelectedTicketId(null)}
                  style={{
                    background: 'transparent',
                    border: `1px solid ${theme.border}`,
                    color: theme.textMain,
                    borderRadius: '8px',
                    padding: '6px 12px',
                    fontSize: '12px',
                    fontWeight: 'bold',
                    cursor: 'pointer'
                  }}
                >
                  ← Zurück zu meinen Tickets
                </button>
              </div>

              <div
                style={{
                  padding: '14px 16px',
                  borderRadius: '10px',
                  background: theme.inputBg,
                  border: `1px solid ${theme.border}`
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
                  <span
                    style={{
                      fontSize: '10.5px',
                      fontWeight: 'bold',
                      textTransform: 'uppercase',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      border: `1px solid ${getStatusBadge(activeTicket.status).border}`,
                      color: getStatusBadge(activeTicket.status).color
                    }}
                  >
                    {getStatusBadge(activeTicket.status).label}
                  </span>
                  {activeTicket.sla_class && (
                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 'bold',
                        padding: '2px 8px',
                        borderRadius: '4px',
                        border: `1px solid ${activeTicket.sla_class === 'P1' || activeTicket.sla_class === 'P2' ? '#C2410C' : theme.border}`,
                        color: activeTicket.sla_class === 'P1' || activeTicket.sla_class === 'P2' ? '#C2410C' : theme.textMuted
                      }}
                    >
                      {SLA_BADGE_LABELS[activeTicket.sla_class] || activeTicket.sla_class}
                    </span>
                  )}
                  <span style={{ fontSize: '11.5px', color: theme.accent, fontWeight: 'bold' }}>
                    {getTypeLabel(activeTicket.ticket_type)}
                  </span>
                </div>
                <strong style={{ fontSize: '15px', color: theme.textMain, display: 'block' }}>
                  {activeTicket.subject}
                </strong>
                <div style={{ fontSize: '12px', color: theme.textMuted, marginTop: '4px' }}>
                  Erstellt am {formatTs(activeTicket.created_at)}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {(Array.isArray(activeTicket.messages) ? activeTicket.messages : []).map((msg, idx) => {
                  const fromSupport = msg.sender === 'admin' || msg.sender === 'owner' || msg.sender === 'hq';
                  return (
                    <div
                      key={msg.id || idx}
                      style={{
                        alignSelf: fromSupport ? 'flex-start' : 'flex-end',
                        maxWidth: '88%',
                        width: 'fit-content',
                        minWidth: '220px',
                        padding: '12px 15px',
                        borderRadius: '10px',
                        background: fromSupport ? 'rgba(15, 61, 110, 0.10)' : theme.inputBg,
                        border: `1px solid ${fromSupport ? '#0F3D6E' : theme.border}`
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '11px', marginBottom: '5px', color: fromSupport ? theme.accent : theme.textMuted, fontWeight: 'bold' }}>
                        <span>{fromSupport ? op.supportSenderName : (msg.sender_name || userEmail)}</span>
                        <span>{formatTs(msg.created_at)}</span>
                      </div>
                      <div style={{ fontSize: '13.5px', color: theme.textMain, whiteSpace: 'pre-wrap', lineHeight: '1.5' }}>
                        {msg.text}
                      </div>
                    </div>
                  );
                })}
              </div>

              {activeTicket.status !== 'closed' && activeTicket.status !== 'resolved' && (
                <form
                  onSubmit={handleSendReply}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    paddingTop: '10px',
                    borderTop: `1px solid ${theme.border}`
                  }}
                >
                  <textarea
                    required
                    rows={3}
                    placeholder="Weitere Rückfrage oder Ergänzung hinzufügen..."
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    style={{ ...inputStyle, resize: 'vertical' }}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="submit"
                      disabled={busyAction}
                      style={{
                        background: '#0F3D6E',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '10px 18px',
                        fontWeight: 800,
                        fontSize: '13px',
                        cursor: busyAction ? 'wait' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '8px'
                      }}
                    >
                      <Icon name="send" size={15} />
                      <span>{busyAction ? 'Sende...' : 'Antwort absenden'}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            tickets.length > 0 && !showNewTicketForm && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {tickets.map((tItem) => {
                  const isUnread = Boolean(tItem.unread_by_user);
                  const statusInfo = getStatusBadge(tItem.status);
                  const msgList = Array.isArray(tItem.messages) ? tItem.messages : [];
                  const lastMsg = msgList.length > 0 ? msgList[msgList.length - 1] : null;
                  const lastFromSupport =
                    lastMsg && (lastMsg.sender === 'admin' || lastMsg.sender === 'owner' || lastMsg.sender === 'hq');

                  return (
                    <div
                      key={tItem.id}
                      onClick={() => handleSelectTicket(tItem)}
                      style={{
                        padding: '13px 16px',
                        borderRadius: '10px',
                        background: theme.inputBg,
                        border: isUnread ? '2px solid #C2410C' : `1px solid ${theme.border}`,
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '10px'
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 280px', minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          {isUnread && (
                            <span
                              style={{
                                background: '#C2410C',
                                color: '#ffffff',
                                fontSize: '10px',
                                fontWeight: 900,
                                padding: '2px 7px',
                                borderRadius: '999px',
                                textTransform: 'uppercase'
                              }}
                            >
                              Neue Antwort
                            </span>
                          )}
                          <span
                            style={{
                              fontSize: '10px',
                              fontWeight: 'bold',
                              textTransform: 'uppercase',
                              padding: '2px 7px',
                              borderRadius: '4px',
                              border: `1px solid ${statusInfo.border}`,
                              color: statusInfo.color
                            }}
                          >
                            {statusInfo.label}
                          </span>
                          {tItem.sla_class && (
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: 'bold',
                                padding: '2px 7px',
                                borderRadius: '4px',
                                border: `1px solid ${tItem.sla_class === 'P1' || tItem.sla_class === 'P2' ? '#C2410C' : theme.border}`,
                                color: tItem.sla_class === 'P1' || tItem.sla_class === 'P2' ? '#C2410C' : theme.textMuted
                              }}
                            >
                              {tItem.sla_class}
                            </span>
                          )}
                          <span style={{ fontSize: '11px', color: theme.accent, fontWeight: 'bold' }}>
                            {getTypeLabel(tItem.ticket_type)}
                          </span>
                        </div>

                        <strong style={{ fontSize: '14px', color: theme.textMain }}>
                          {tItem.subject}
                        </strong>

                        {lastMsg && (
                          <div
                            style={{
                              fontSize: '12.5px',
                              color: theme.textMuted,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              maxWidth: '620px'
                            }}
                          >
                            {lastFromSupport ? `${op.supportSenderName}: ` : 'Ihre Nachricht: '}
                            {lastMsg.text}
                          </div>
                        )}
                      </div>

                      <div style={{ fontSize: '11.5px', color: theme.textMuted, whiteSpace: 'nowrap' }}>
                        {formatTs(tItem.updated_at)} →
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
