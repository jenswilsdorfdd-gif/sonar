import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Icon from '../Icon';
import { supabase } from '../supabaseClient';

// Schlichte, einfarbige SVG-Line-Icons (passend zu Icon.jsx, ohne bunte System-Emojis)
function ScheduleLineIcon({ name, size = 13 }) {
  const commonProps = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '2',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    style: { flexShrink: 0, display: 'inline-block' }
  };

  switch (name) {
    case 'zap':
      return (
        <svg {...commonProps}>
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        </svg>
      );
    case 'clock':
      return (
        <svg {...commonProps}>
          <circle cx="12" cy="12" r="10" />
          <polyline points="12 6 12 12 16 14" />
        </svg>
      );
    case 'calendar':
      return (
        <svg {...commonProps}>
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...commonProps}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case 'queue':
      return (
        <svg {...commonProps}>
          <path d="M5 22h14" />
          <path d="M5 2h14" />
          <path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22" />
          <path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2" />
        </svg>
      );
    case 'pause':
      return (
        <svg {...commonProps}>
          <rect x="6" y="4" width="4" height="16" rx="1" />
          <rect x="14" y="4" width="4" height="16" rx="1" />
        </svg>
      );
    case 'play':
      return (
        <svg {...commonProps}>
          <polygon points="6 4 20 12 6 20 6 4" />
        </svg>
      );
    case 'edit':
      return (
        <svg {...commonProps}>
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
        </svg>
      );
    case 'x':
      return (
        <svg {...commonProps}>
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      );
    case 'chevronUp':
      return (
        <svg {...commonProps}>
          <polyline points="18 15 12 9 6 15" />
        </svg>
      );
    case 'chevronDown':
      return (
        <svg {...commonProps}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      );
    default:
      return null;
  }
}

// Formatiert ein Date-Objekt für <input type="datetime-local" /> in lokaler Browserzeit
function toLocalDateTimeInput(dateObj) {
  const d = dateObj instanceof Date && !isNaN(dateObj.getTime()) ? dateObj : new Date(Date.now() + 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Berechnet lokal (als sofortiger 0-ms-Fallback vor der DB-RPC) das nächste Versandfenster
function computeNextWindowFallback(w1 = '08:00', w2 = '16:30', weekdaysOnly = true) {
  const slots = [w1, w2]
    .map((s) => String(s || '').trim())
    .filter((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s))
    .sort();
  const activeSlots = slots.length > 0 ? Array.from(new Set(slots)) : ['08:00'];
  const thresholdMs = Date.now() + 90 * 1000;

  for (let offset = 0; offset <= 10; offset++) {
    const day = new Date();
    day.setDate(day.getDate() + offset);
    const dow = day.getDay(); // 0 = So, 6 = Sa
    if (weekdaysOnly && (dow === 0 || dow === 6)) continue;

    for (const slot of activeSlots) {
      const [hh, mm] = slot.split(':').map(Number);
      const cand = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hh, mm, 0, 0);
      if (cand.getTime() >= thresholdMs) {
        return cand.toISOString();
      }
    }
  }
  return new Date(Date.now() + 3600 * 1000).toISOString();
}

export function formatBerlinDateTime(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleString('de-DE', {
    timeZone: 'Europe/Berlin',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function getBerlinDateIso(isoStr) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date(isoStr));
  } catch (_e) {
    return String(isoStr || '').slice(0, 10);
  }
}

export default function OutboundSchedulePanel({
  session,
  theme,
  btnTextColor,
  inputStyle,
  isDemoMode,
  unsereFirma,
  selectedAkteId,
  fristExtern,
  showToast,
  ladeDaten,
  editingQueueJob,
  onClearEditingQueueJob,
  onLoadJobIntoForm,
  onScheduleConfigChange
}) {
  const userId = session?.user?.id || null;

  const [sendMode, setSendMode] = useState('immediate'); // 'immediate' | 'next_window' | 'custom'
  const [customLocalDt, setCustomLocalDt] = useState(() => {
    const d = new Date(Date.now() + 2 * 3600 * 1000);
    d.setMinutes(0, 0, 0);
    return toLocalDateTimeInput(d);
  });

  const [allSettings, setAllSettings] = useState([]);
  const [nextWindowIso, setNextWindowIso] = useState(() => computeNextWindowFallback());
  const [queueItems, setQueueItems] = useState([]);
  const [showQueueList, setShowQueueList] = useState(false);
  const [showWindowEditor, setShowWindowEditor] = useState(false);
  const [busyJobId, setBusyJobId] = useState(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Formular-Felder für den Versandfenster-Editor
  const [editScopeFirma, setEditScopeFirma] = useState(false);
  const [win1Draft, setWin1Draft] = useState('08:00');
  const [win2Draft, setWin2Draft] = useState('16:30');
  const [weekdaysDraft, setWeekdaysDraft] = useState(true);
  const [warnHoursDraft, setWarnHoursDraft] = useState(48);

  // Im Demo-Modus konsequent auf Sofort-Vorschau halten
  useEffect(() => {
    if (isDemoMode && sendMode !== 'immediate') {
      setSendMode('immediate');
    }
  }, [isDemoMode, sendMode]);

  // Lädt Mandanten-Versandfenster & offene Queue-Aufträge
  const loadOutboundData = useCallback(async () => {
    if (!userId) return;

    const [settingsRes, queueRes] = await Promise.all([
      supabase
        .from('outbound_schedule_settings')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: true }),
      supabase
        .from('outbound_queue')
        .select('*')
        .eq('user_id', userId)
        .in('status', ['scheduled', 'paused', 'processing', 'failed', 'quota_blocked'])
        .order('scheduled_for', { ascending: true })
        .limit(40)
    ]);

    if (!settingsRes.error && Array.isArray(settingsRes.data)) {
      setAllSettings(settingsRes.data);
    }
    if (!queueRes.error && Array.isArray(queueRes.data)) {
      setQueueItems(queueRes.data);
    }
  }, [userId]);

  useEffect(() => {
    loadOutboundData();
  }, [loadOutboundData]);

  // Echtzeit-Kanal für Statuswechsel in public.outbound_queue
  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`outbound_queue_cockpit_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'outbound_queue',
          filter: `user_id=eq.${userId}`
        },
        (payload) => {
          loadOutboundData();
          if (
            payload.eventType === 'UPDATE' &&
            payload.new?.status === 'sent' &&
            payload.old?.status !== 'sent'
          ) {
            if (typeof showToast === 'function') {
              showToast(
                `Geplanter Versand ausgeführt: „${payload.new.subject || 'Schreiben'}“`,
                'success'
              );
            }
            if (typeof ladeDaten === 'function') {
              ladeDaten();
            }
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, loadOutboundData, showToast, ladeDaten]);

  // Passendes Versandfenster für die aktuell gewählte Mandanten-Firma auflösen
  const activeSetting = useMemo(() => {
    const cleanFirma = String(unsereFirma || '').trim().toLowerCase();
    const firmaHit = cleanFirma
      ? allSettings.find(
          (s) => s.unsere_firma && String(s.unsere_firma).trim().toLowerCase() === cleanFirma
        )
      : null;
    const globalHit = allSettings.find((s) => !s.unsere_firma) || null;
    const picked = firmaHit || globalHit;

    return {
      id: picked?.id || null,
      isFirmaSpecific: Boolean(firmaHit),
      window_1_time: picked?.window_1_time || '08:00',
      window_2_time: picked?.window_2_time ?? '16:30',
      weekdays_only: picked ? Boolean(picked.weekdays_only) : true,
      warn_hours_before_deadline: Number(picked?.warn_hours_before_deadline || 48)
    };
  }, [allSettings, unsereFirma]);

  // Nächsten Slot über Supabase-RPC in Europe/Berlin berechnen
  useEffect(() => {
    let active = true;
    const w1 = activeSetting.window_1_time || '08:00';
    const w2 = activeSetting.window_2_time || null;
    const wk = activeSetting.weekdays_only;

    setNextWindowIso(computeNextWindowFallback(w1, w2 || '', wk));

    supabase
      .rpc('compute_next_outbound_slot', {
        p_window_1: w1,
        p_window_2: w2,
        p_weekdays_only: wk,
        p_tz: 'Europe/Berlin'
      })
      .then(({ data, error }) => {
        if (active && !error && data) {
          setNextWindowIso(data);
        }
      });

    return () => {
      active = false;
    };
  }, [activeSetting.window_1_time, activeSetting.window_2_time, activeSetting.weekdays_only]);

  // Effektiven geplanten Versandzeitpunkt ermitteln
  const effectiveScheduledIso = useMemo(() => {
    if (sendMode === 'immediate') return null;
    if (sendMode === 'next_window') return nextWindowIso;
    if (!customLocalDt) return null;
    const parsed = new Date(customLocalDt);
    return isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }, [sendMode, nextWindowIso, customLocalDt]);

  // Automatische Fristen-Kollisionsprüfung gegen behördliche Frist (fristExtern)
  const deadlineWarning = useMemo(() => {
    if (sendMode === 'immediate' || !effectiveScheduledIso || !fristExtern) return null;

    const schedMs = Date.parse(effectiveScheduledIso);
    if (isNaN(schedMs)) return null;

    const schedBerlinDate = getBerlinDateIso(effectiveScheduledIso);
    const deadlineEndMs = new Date(`${fristExtern}T23:59:59`).getTime();
    const hoursBuffer = (deadlineEndMs - schedMs) / (1000 * 3600);
    const fristDe = new Date(`${fristExtern}T12:00:00`).toLocaleDateString('de-DE');
    const schedDe = formatBerlinDateTime(effectiveScheduledIso);

    if (schedBerlinDate > fristExtern) {
      return {
        severity: 'critical',
        title: 'AKUTE FRISTVERÄUMNIS-GEFAHR (Versand liegt NACH Fristablauf!)',
        text: `Die behördliche Frist endet bereits am ${fristDe}, der gewählte Versandtermin liegt aber erst am ${schedDe}. Bitte unbedingt sofort absenden!`
      };
    }

    if (schedBerlinDate === fristExtern) {
      return {
        severity: 'critical',
        title: 'FRIST-KOLLISION AM FRISTTAG',
        text: `Die behördliche Frist läuft heute/am ${fristDe} ab. Ein verzögerter Versand am selben Tag (${schedDe}) gefährdet die rechtzeitige Zustellung!`
      };
    }

    if (hoursBuffer <= activeSetting.warn_hours_before_deadline) {
      return {
        severity: 'warning',
        title: 'Hinweis: Knappe Behördenfrist',
        text: `Zwischen geplantem Versand (${schedDe}) und Fristablauf (${fristDe}) liegen nur noch ca. ${Math.max(1, Math.round(hoursBuffer))} Stunden.`
      };
    }

    return null;
  }, [sendMode, effectiveScheduledIso, fristExtern, activeSetting.warn_hours_before_deadline]);

  // Meldet die aktuelle Zeitsteuerungs-Konfiguration an AktenFormular
  useEffect(() => {
    if (typeof onScheduleConfigChange === 'function') {
      onScheduleConfigChange({
        sendMode: isDemoMode ? 'immediate' : sendMode,
        scheduledForIso: isDemoMode ? null : effectiveScheduledIso,
        scheduleLabel: effectiveScheduledIso ? formatBerlinDateTime(effectiveScheduledIso) : '',
        hasHardCollision: deadlineWarning?.severity === 'critical',
        editingQueueJob: editingQueueJob || null,
        reloadQueue: loadOutboundData
      });
    }
  }, [
    isDemoMode,
    sendMode,
    effectiveScheduledIso,
    deadlineWarning,
    editingQueueJob,
    loadOutboundData,
    onScheduleConfigChange
  ]);

  // Editor-Werte vorbelegen, wenn er aufgeklappt wird
  const handleToggleWindowEditor = () => {
    if (!showWindowEditor) {
      setEditScopeFirma(Boolean(unsereFirma && activeSetting.isFirmaSpecific));
      setWin1Draft(activeSetting.window_1_time || '08:00');
      setWin2Draft(activeSetting.window_2_time || '');
      setWeekdaysDraft(activeSetting.weekdays_only);
      setWarnHoursDraft(activeSetting.warn_hours_before_deadline || 48);
    }
    setShowWindowEditor((prev) => !prev);
  };

  const handleSaveWindowSettings = async () => {
    if (!userId || savingSettings) return;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(win1Draft)) {
      showToast('Bitte für Fenster 1 eine gültige Uhrzeit im Format HH:MM wählen.', 'warning');
      return;
    }
    if (win2Draft && !/^([01]\d|2[0-3]):[0-5]\d$/.test(win2Draft)) {
      showToast('Bitte für Fenster 2 eine gültige Uhrzeit wählen oder leer lassen.', 'warning');
      return;
    }

    const targetFirma = editScopeFirma && unsereFirma ? String(unsereFirma).trim() : null;
    const existingRow = allSettings.find((s) => {
      const sFirma = s.unsere_firma ? String(s.unsere_firma).trim().toLowerCase() : '';
      const tFirma = targetFirma ? targetFirma.toLowerCase() : '';
      return sFirma === tFirma;
    });

    setSavingSettings(true);
    try {
      const payload = {
        user_id: userId,
        unsere_firma: targetFirma,
        window_1_time: win1Draft,
        window_2_time: win2Draft || null,
        weekdays_only: Boolean(weekdaysDraft),
        warn_hours_before_deadline: Math.min(Math.max(Number(warnHoursDraft) || 48, 1), 336)
      };

      const { error } = existingRow?.id
        ? await supabase
            .from('outbound_schedule_settings')
            .update(payload)
            .eq('id', existingRow.id)
            .eq('user_id', userId)
        : await supabase.from('outbound_schedule_settings').insert([payload]);

      if (error) throw error;

      await loadOutboundData();
      setShowWindowEditor(false);
      showToast(
        targetFirma
          ? `Versandfenster für „${targetFirma}“ gespeichert.`
          : 'Standard-Versandfenster gespeichert.',
        'success'
      );
    } catch (err) {
      showToast('Versandfenster konnte nicht gespeichert werden: ' + (err.message || err), 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  // Queue-Aktionen: Anhalten, Fortsetzen, In Maske korrigieren, Sofort senden, Stornieren
  const handleQueueAction = async (job, action) => {
    if (!userId || !job?.id || busyJobId) return;

    if (action === 'cancel') {
      const ok = window.confirm(
        `Geplanten ${job.channel === 'fax' ? 'Fax' : 'E-Mail'}-Auftrag „${job.subject}“ wirklich stornieren?`
      );
      if (!ok) return;
    }

    setBusyJobId(job.id);
    try {
      const rpcAction = action === 'edit' ? 'pause' : action;
      const { data: updatedJob, error } = await supabase.rpc('set_outbound_queue_status', {
        p_queue_id: job.id,
        p_action: rpcAction
      });

      if (error) throw error;

      if (action === 'send_now') {
        showToast('Übermittle Auftrag jetzt sofort...', 'info');
        const { error: workerErr } = await supabase.functions.invoke('sonar-outbound-worker', {
          body: { queueId: job.id }
        });
        if (workerErr) {
          showToast(
            'Sofortversand in Warteschlange vorgemerkt (wird im nächsten Takt ausgeführt).',
            'info'
          );
        } else {
          showToast('Auftrag wurde sofort versendet!', 'success');
          if (typeof ladeDaten === 'function') ladeDaten();
        }
      } else if (action === 'edit') {
        if (typeof onLoadJobIntoForm === 'function') {
          onLoadJobIntoForm(updatedJob || { ...job, status: 'paused' });
        }
        setSendMode(job.schedule_mode === 'custom' ? 'custom' : 'next_window');
        if (job.scheduled_for) {
          setCustomLocalDt(toLocalDateTimeInput(new Date(job.scheduled_for)));
        }
        showToast(
          'Versandauftrag angehalten & zur Korrektur in die Schreibmaske geladen!',
          'success'
        );
      } else if (action === 'pause') {
        showToast('Versandauftrag angehalten (pausiert).', 'info');
      } else if (action === 'resume') {
        showToast('Versandauftrag wieder scharfgeschaltet.', 'success');
      } else if (action === 'cancel') {
        if (job.historie_id) {
          await supabase
            .from('akten_historie')
            .update({ aktion: `[STORNIERT] Geplanter Versand abgebrochen: ${job.subject}` })
            .eq('id', job.historie_id);
          if (typeof ladeDaten === 'function') ladeDaten();
        }
        if (editingQueueJob?.id === job.id && typeof onClearEditingQueueJob === 'function') {
          onClearEditingQueueJob();
        }
        showToast('Geplanter Versand storniert.', 'success');
      }

      await loadOutboundData();
    } catch (err) {
      showToast('Aktion fehlgeschlagen: ' + (err.message || err), 'error');
    } finally {
      setBusyJobId(null);
    }
  };

  if (!userId) return null;

  const activeAkteJobsCount = selectedAkteId
    ? queueItems.filter((q) => String(q.akte_id || '') === String(selectedAkteId)).length
    : 0;

  const windowSummaryText = `${activeSetting.weekdays_only ? 'Werktags' : 'Täglich'} ${
    activeSetting.window_1_time
  }${activeSetting.window_2_time ? ` & ${activeSetting.window_2_time}` : ''} Uhr`;

  return (
    <div
      data-help="akten_scheduled_outbound"
      style={{
        width: '100%',
        padding: '12px 14px',
        borderRadius: '8px',
        background: theme.cardBg,
        border:
          sendMode !== 'immediate'
            ? `1.5px solid ${theme.accent}`
            : `1px solid ${theme.border}`,
        marginBottom: '12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        boxSizing: 'border-box'
      }}
    >
      {/* BANNER BEI AKTIVER KORREKTUR EINES ANGEHALTENEN QUEUE-AUFTRAGS */}
      {editingQueueJob && (
        <div
          style={{
            padding: '9px 12px',
            borderRadius: '6px',
            background: 'rgba(14, 165, 233, 0.14)',
            border: `1px solid ${theme.accent}`,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
            fontSize: '12px',
            color: theme.textMain
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <ScheduleLineIcon name="pause" size={13} />
            <strong>Korrektur-Modus aktiv:</strong> Auftrag „{editingQueueJob.subject}“ ist aktuell angehalten. Beim erneuten Senden/Einplanen wird der bisherige Warteschlangen-Eintrag sauber ersetzt.
          </span>
          <button
            type="button"
            onClick={onClearEditingQueueJob}
            style={{
              background: 'transparent',
              color: theme.textMuted,
              border: `1px solid ${theme.border}`,
              borderRadius: '5px',
              padding: '3px 9px',
              fontSize: '11.5px',
              fontWeight: 'bold',
              cursor: 'pointer'
            }}
          >
            Korrektur-Modus verlassen
          </button>
        </div>
      )}

      {/* KOPFZEILE: MODUS-WAHL + FENSTER-KONFIGURATION + WARTESCHLANGEN-BUTTON */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <strong style={{ fontSize: '12.5px', color: theme.textMain }}>
            Versandzeitpunkt (E-Mail &amp; Fax):
          </strong>

          <button
            type="button"
            onClick={() => setSendMode('immediate')}
            style={{
              background: sendMode === 'immediate' ? theme.accent : 'transparent',
              color: sendMode === 'immediate' ? btnTextColor : theme.textMuted,
              border: `1px solid ${sendMode === 'immediate' ? theme.accent : theme.border}`,
              borderRadius: '999px',
              padding: '5px 12px',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <ScheduleLineIcon name="zap" size={13} />
            <span>Sofort senden</span>
          </button>

          <button
            type="button"
            disabled={isDemoMode}
            onClick={() => setSendMode('next_window')}
            style={{
              background: sendMode === 'next_window' ? theme.accent : 'transparent',
              color: sendMode === 'next_window' ? btnTextColor : theme.textMuted,
              border: `1px solid ${sendMode === 'next_window' ? theme.accent : theme.border}`,
              borderRadius: '999px',
              padding: '5px 12px',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: isDemoMode ? 'not-allowed' : 'pointer',
              opacity: isDemoMode ? 0.5 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
            title={
              isDemoMode
                ? 'Zeitgesteuerter Versand ist ab Tarif Bronze freigeschaltet'
                : `Nächstes festes Versandfenster (${windowSummaryText})`
            }
          >
            <ScheduleLineIcon name="clock" size={13} />
            <span>Versandfenster ({formatBerlinDateTime(nextWindowIso)})</span>
          </button>

          <button
            type="button"
            disabled={isDemoMode}
            onClick={() => setSendMode('custom')}
            style={{
              background: sendMode === 'custom' ? theme.accent : 'transparent',
              color: sendMode === 'custom' ? btnTextColor : theme.textMuted,
              border: `1px solid ${sendMode === 'custom' ? theme.accent : theme.border}`,
              borderRadius: '999px',
              padding: '5px 12px',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: isDemoMode ? 'not-allowed' : 'pointer',
              opacity: isDemoMode ? 0.5 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
            title={
              isDemoMode
                ? 'Wunschtermin-Versand ist ab Tarif Bronze freigeschaltet'
                : 'Individuelles Datum und Uhrzeit für den Versand festlegen'
            }
          >
            <ScheduleLineIcon name="calendar" size={13} />
            <span>Wunschtermin</span>
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {!isDemoMode && (
            <button
              type="button"
              onClick={handleToggleWindowEditor}
              style={{
                background: 'transparent',
                color: showWindowEditor ? theme.accent : theme.textMuted,
                border: `1px dashed ${showWindowEditor ? theme.accent : theme.border}`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
              title="Feste Mandanten-Versandfenster (z. B. 08:00 & 16:30 Uhr) einstellen"
            >
              <ScheduleLineIcon name="settings" size={13} />
              <span>Fenster ({windowSummaryText})</span>
            </button>
          )}

          {(queueItems.length > 0 || showQueueList) && (
            <button
              type="button"
              onClick={() => setShowQueueList((prev) => !prev)}
              style={{
                background:
                  activeAkteJobsCount > 0 ? 'rgba(245, 158, 11, 0.16)' : theme.inputBg,
                color: activeAkteJobsCount > 0 ? '#fbbf24' : theme.textMain,
                border: `1px solid ${activeAkteJobsCount > 0 ? '#f59e0b' : theme.border}`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <ScheduleLineIcon name="queue" size={13} />
              <span>Warteschlange ({queueItems.length})</span>
              <ScheduleLineIcon name={showQueueList ? 'chevronUp' : 'chevronDown'} size={13} />
            </button>
          )}
        </div>
      </div>

      {/* DATUM-/UHRZEIT-FELD BEI INDIVIDUELLEM WUNSCHTERMIN */}
      {sendMode === 'custom' && !isDemoMode && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            paddingTop: '4px'
          }}
        >
          <label style={{ fontSize: '12px', fontWeight: 'bold', color: theme.textMain }}>
            Gewünschter Versandtermin:
          </label>
          <input
            type="datetime-local"
            value={customLocalDt}
            min={toLocalDateTimeInput(new Date(Date.now() + 60 * 1000))}
            onChange={(e) => setCustomLocalDt(e.target.value)}
            style={{
              ...inputStyle,
              width: 'auto',
              minWidth: '215px',
              padding: '6px 10px',
              fontSize: '12.5px'
            }}
          />
          <span style={{ fontSize: '11.5px', color: theme.textMuted }}>
            Bis zum Versandzeitpunkt jederzeit in der Warteschlange anhaltbar &amp; korrigierbar.
          </span>
        </div>
      )}

      {/* AUTOMATISCHE FRIST-KOLLISIONS-WARNUNG */}
      {deadlineWarning && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '6px',
            background:
              deadlineWarning.severity === 'critical'
                ? 'rgba(220, 38, 38, 0.16)'
                : 'rgba(245, 158, 11, 0.14)',
            border:
              deadlineWarning.severity === 'critical'
                ? '1.5px solid #dc2626'
                : '1px solid #f59e0b',
            color: theme.textMain,
            fontSize: '12.5px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', flex: '1 1 280px' }}>
            <Icon
              name="alert"
              size={16}
              style={{
                color: deadlineWarning.severity === 'critical' ? '#ef4444' : '#f59e0b',
                marginTop: '2px',
                flexShrink: 0
              }}
            />
            <div>
              <strong
                style={{
                  color: deadlineWarning.severity === 'critical' ? '#f87171' : '#fbbf24',
                  display: 'block'
                }}
              >
                {deadlineWarning.title}
              </strong>
              <span>{deadlineWarning.text}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSendMode('immediate')}
            style={{
              background: deadlineWarning.severity === 'critical' ? '#dc2626' : '#f59e0b',
              color: deadlineWarning.severity === 'critical' ? '#ffffff' : '#000000',
              border: 'none',
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 900,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <ScheduleLineIcon name="zap" size={13} />
            <span>Auf „Sofort senden“ umschalten</span>
          </button>
        </div>
      )}

      {/* EINKLAPPBARER EDITOR FÜR MANDANTEN-VERSANDFENSTER */}
      {showWindowEditor && !isDemoMode && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: '6px',
            background: theme.inputBg,
            border: `1px dashed ${theme.accent}`,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '10px',
            fontSize: '12px'
          }}
        >
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: theme.textMain }}>
            <span>Fenster 1:</span>
            <input
              type="time"
              value={win1Draft}
              onChange={(e) => setWin1Draft(e.target.value)}
              style={{ ...inputStyle, width: 'auto', padding: '4px 8px', fontSize: '12px' }}
            />
          </label>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: theme.textMain }}>
            <span>Fenster 2 (optional):</span>
            <input
              type="time"
              value={win2Draft}
              onChange={(e) => setWin2Draft(e.target.value)}
              style={{ ...inputStyle, width: 'auto', padding: '4px 8px', fontSize: '12px' }}
            />
          </label>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', color: theme.textMain }}>
            <input
              type="checkbox"
              checked={weekdaysDraft}
              onChange={(e) => setWeekdaysDraft(e.target.checked)}
            />
            <span>Nur werktags (Mo–Fr)</span>
          </label>

          {unsereFirma && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', color: theme.textMain }}>
              <input
                type="checkbox"
                checked={editScopeFirma}
                onChange={(e) => setEditScopeFirma(e.target.checked)}
              />
              <span>Speziell für „{unsereFirma}“</span>
            </label>
          )}

          <button
            type="button"
            disabled={savingSettings}
            onClick={handleSaveWindowSettings}
            style={{
              background: theme.accent,
              color: btnTextColor,
              border: 'none',
              borderRadius: '6px',
              padding: '5px 12px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer'
            }}
          >
            {savingSettings ? 'Speichere...' : 'Fenster speichern'}
          </button>
        </div>
      )}

      {/* AUFKLAPPBARE LIVE-VERSAND-WARTESCHLANGE (ANHALTEN / KORRIGIEREN / SOFORT SENDEN / STORNO) */}
      {showQueueList && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            paddingTop: '8px',
            borderTop: `1px solid ${theme.border}`
          }}
        >
          {queueItems.length === 0 ? (
            <div style={{ fontSize: '12px', color: theme.textMuted, padding: '6px 0' }}>
              Aktuell keine geplanten oder angehaltenen Aufträge in der Warteschlange.
            </div>
          ) : (
            queueItems.map((q) => {
              const isBusy = busyJobId === q.id;
              const isPaused = q.status === 'paused';
              const isFailed = q.status === 'failed' || q.status === 'quota_blocked';
              const isProcessing = q.status === 'processing';

              return (
                <div
                  key={q.id}
                  style={{
                    background: theme.inputBg,
                    border: `1px solid ${
                      isFailed ? '#ef4444' : isPaused ? '#f59e0b' : theme.border
                    }`,
                    borderRadius: '6px',
                    padding: '9px 11px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '8px',
                    fontSize: '12px'
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 240px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          padding: '1px 7px',
                          borderRadius: '4px',
                          fontWeight: 800,
                          fontSize: '10.5px',
                          background:
                            q.channel === 'fax'
                              ? 'rgba(139, 92, 246, 0.18)'
                              : 'rgba(14, 165, 233, 0.18)',
                          color: theme.textMain
                        }}
                      >
                        {q.channel === 'fax' ? 'CLOUD-FAX' : 'E-MAIL'}
                      </span>
                      <strong style={{ color: theme.accent }}>
                        {formatBerlinDateTime(q.scheduled_for)}
                      </strong>
                      {isPaused && (
                        <span style={{ color: '#fbbf24', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          • <ScheduleLineIcon name="pause" size={11} /> Angehalten
                        </span>
                      )}
                      {isProcessing && (
                        <span style={{ color: '#10b981', fontWeight: 'bold' }}>• Sende gerade...</span>
                      )}
                      {isFailed && (
                        <span style={{ color: '#f87171', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          • <Icon name="alert" size={12} /> {q.status === 'quota_blocked' ? 'Kontingent erschöpft' : 'Fehler'}
                        </span>
                      )}
                    </div>

                    <div style={{ fontWeight: 700, color: theme.textMain }}>{q.subject}</div>
                    <div style={{ color: theme.textMuted, fontSize: '11.5px' }}>
                      An: {q.gegner_name ? `${q.gegner_name} (${q.recipient_address})` : q.recipient_address}
                      {q.unsere_firma ? ` • Mandant: ${q.unsere_firma}` : ''}
                    </div>
                    {q.last_error && (
                      <div style={{ color: '#f87171', fontSize: '11px' }}>{q.last_error}</div>
                    )}
                  </div>

                  {!isProcessing && (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {q.status === 'scheduled' ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleQueueAction(q, 'pause')}
                          style={{
                            background: 'transparent',
                            color: '#fbbf24',
                            border: '1px solid #f59e0b',
                            borderRadius: '5px',
                            padding: '5px 9px',
                            fontSize: '11.5px',
                            fontWeight: 'bold',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px'
                          }}
                        >
                          <ScheduleLineIcon name="pause" size={12} />
                          <span>Anhalten</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleQueueAction(q, 'resume')}
                          style={{
                            background: 'transparent',
                            color: '#10b981',
                            border: '1px solid #10b981',
                            borderRadius: '5px',
                            padding: '5px 9px',
                            fontSize: '11.5px',
                            fontWeight: 'bold',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px'
                          }}
                        >
                          <ScheduleLineIcon name="play" size={12} />
                          <span>Fortsetzen</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleQueueAction(q, 'edit')}
                        style={{
                          background: 'transparent',
                          color: theme.accent,
                          border: `1px solid ${theme.accent}`,
                          borderRadius: '5px',
                          padding: '5px 9px',
                          fontSize: '11.5px',
                          fontWeight: 'bold',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px'
                        }}
                        title="Hält den Auftrag sofort an und lädt Text & Empfänger zur Überarbeitung in die Maske"
                      >
                        <ScheduleLineIcon name="edit" size={12} />
                        <span>Korrigieren</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleQueueAction(q, 'send_now')}
                        style={{
                          background: theme.accent,
                          color: btnTextColor,
                          border: 'none',
                          borderRadius: '5px',
                          padding: '5px 9px',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px'
                        }}
                      >
                        <ScheduleLineIcon name="zap" size={12} />
                        <span>Sofort senden</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleQueueAction(q, 'cancel')}
                        style={{
                          background: 'transparent',
                          color: '#f87171',
                          border: '1px solid rgba(239, 68, 68, 0.5)',
                          borderRadius: '5px',
                          padding: '5px 9px',
                          fontSize: '11.5px',
                          fontWeight: 'bold',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px'
                        }}
                      >
                        <ScheduleLineIcon name="x" size={12} />
                        <span>Storno</span>
                      </button>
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
