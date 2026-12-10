import React, { useState, useEffect } from 'react';
import Icon from '../Icon';

const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

// Formatiert den nächsten geplanten Zustellzeitpunkt in Berliner Zeit
export function formatQuietDeliverTime(isoStr) {
  if (!isoStr) return 'zum nächsten Zeitfenster';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return 'zum nächsten Zeitfenster';
  return d.toLocaleString('de-DE', {
    timeZone: 'Europe/Berlin',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

// Prüft, ob eine E-Mail aktuell noch im Ruhe-Puffer zurückgehalten wird
export function isEmailHeldByQuietHours(emailRow, refMs = Date.now()) {
  if (!emailRow?.deliver_at) return false;
  if (emailRow.status !== 'neu' && emailRow.status !== 'in_pruefung') return false;
  const ts = Date.parse(emailRow.deliver_at);
  return !isNaN(ts) && ts > refMs;
}

// Prüft, ob mindestens ein aktives Postfach feste Zustellfenster oder Ruhezeiten nutzt
export function hasAnyQuietModeConfigured(mailboxes = []) {
  return (Array.isArray(mailboxes) ? mailboxes : []).some(
    (mb) => mb?.delivery_mode && mb.delivery_mode !== 'realtime'
  );
}

// Erzeugt eine kompakte Kurzbeschreibung der aktiven Empfangsregel eines Postfachs
export function summarizeMailboxSchedule(mb) {
  const mode = mb?.delivery_mode || 'realtime';
  if (mode === 'batched_windows') {
    const w1 = mb?.delivery_window_1 || '08:30';
    const w2 = mb?.delivery_window_2 ? ` & ${mb.delivery_window_2}` : '';
    const wk = mb?.weekend_quiet !== false ? ' (Mo–Fr)' : ' (tägl.)';
    return `Gebündelt ${w1}${w2} Uhr${wk}`;
  }
  if (mode === 'quiet_hours') {
    const qs = mb?.quiet_start_time || '18:00';
    const qe = mb?.quiet_end_time || '08:00';
    const wk = mb?.weekend_quiet !== false ? ' + Sa/So' : '';
    return `Ruhe ${qs}–${qe} Uhr${wk}`;
  }
  return '24/7 Echtzeit';
}

// Dezentes Ruhe-Banner, sobald E-Mails verlustfrei im Hintergrund gepuffert sind (inkl. 1-Klick-Übersteuerung)
export function InboundHeldBufferBanner({
  theme,
  btnTextColor,
  heldCount,
  nextDeliverAt,
  isReleasing,
  onReleaseNow
}) {
  if (!heldCount || heldCount <= 0) return null;

  return (
    <div
      style={{
        padding: '9px 13px',
        borderRadius: '8px',
        background: theme.inputBg,
        border: `1px dashed ${theme.border}`,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '10px',
        fontSize: '12px',
        color: theme.textMuted
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <Icon name="moon" size={14} style={{ color: theme.accent, flexShrink: 0 }} />
        <span>
          <strong style={{ color: theme.textMain }}>
            {heldCount === 1
              ? '1 eingehende E-Mail im Ruhe-Puffer'
              : `${heldCount} eingehende E-Mails im Ruhe-Puffer`}
          </strong>{' '}
          • Planmäßige Zustellung: {formatQuietDeliverTime(nextDeliverAt)} Uhr
        </span>
      </div>

      <button
        type="button"
        disabled={isReleasing}
        onClick={() => onReleaseNow(null)}
        style={{
          background: theme.accent,
          color: btnTextColor,
          border: 'none',
          borderRadius: '6px',
          padding: '5px 11px',
          fontSize: '11.5px',
          fontWeight: 800,
          cursor: isReleasing ? 'wait' : 'pointer',
          opacity: isReleasing ? 0.7 : 1,
          whiteSpace: 'nowrap'
        }}
        title="Übersteuert die Ruhezeit einmalig und legt alle gepufferten E-Mails sofort in den offenen Posteingang"
      >
        {isReleasing ? 'Rufe ab...' : 'Jetzt außerplanmäßig abrufen'}
      </button>
    </div>
  );
}

// Einklappbares Einstellungs-Panel für Zustellfenster & Feierabend-/Wochenend-Ruhe pro Postfach
export function InboundQuietHoursSettingsPanel({
  theme,
  btnTextColor,
  mailboxes,
  heldCount,
  nextDeliverAt,
  isReleasing,
  onReleaseNow,
  onSaveSettings,
  showToast
}) {
  const safeMailboxes = Array.isArray(mailboxes) ? mailboxes : [];
  const [selectedMbId, setSelectedMbId] = useState(safeMailboxes[0]?.id || '');
  const [deliveryMode, setDeliveryMode] = useState('realtime');
  const [window1, setWindow1] = useState('08:30');
  const [window2, setWindow2] = useState('14:00');
  const [quietStart, setQuietStart] = useState('18:00');
  const [quietEnd, setQuietEnd] = useState('08:00');
  const [weekendQuiet, setWeekendQuiet] = useState(true);
  const [applyToAll, setApplyToAll] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Synchronisiert die Formularwerte, sobald ein Postfach ausgewählt oder neu geladen wird
  useEffect(() => {
    if (safeMailboxes.length === 0) return;
    const exists = safeMailboxes.some((m) => m.id === selectedMbId);
    const activeId = exists ? selectedMbId : safeMailboxes[0].id;
    if (activeId !== selectedMbId) {
      setSelectedMbId(activeId);
    }

    const mb = safeMailboxes.find((m) => m.id === activeId);
    if (mb) {
      setDeliveryMode(mb.delivery_mode || 'realtime');
      setWindow1(mb.delivery_window_1 || '08:30');
      setWindow2(mb.delivery_window_2 ?? '');
      setQuietStart(mb.quiet_start_time || '18:00');
      setQuietEnd(mb.quiet_end_time || '08:00');
      setWeekendQuiet(mb.weekend_quiet !== false);
    }
  }, [safeMailboxes, selectedMbId]);

  if (safeMailboxes.length === 0) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSaving) return;

    if (deliveryMode === 'batched_windows') {
      if (!TIME_HHMM_REGEX.test(window1)) {
        showToast('Bitte für Zustellfenster 1 eine gültige Uhrzeit (HH:MM) wählen.', 'warning');
        return;
      }
      if (window2 && !TIME_HHMM_REGEX.test(window2)) {
        showToast('Bitte für Zustellfenster 2 eine gültige Uhrzeit wählen oder leer lassen.', 'warning');
        return;
      }
    }

    if (deliveryMode === 'quiet_hours') {
      if (!TIME_HHMM_REGEX.test(quietStart) || !TIME_HHMM_REGEX.test(quietEnd)) {
        showToast('Bitte für Ruhebeginn und Ruheende gültige Uhrzeiten wählen.', 'warning');
        return;
      }
      if (quietStart === quietEnd) {
        showToast('Ruhebeginn und Ruheende dürfen nicht identisch sein.', 'warning');
        return;
      }
    }

    setIsSaving(true);
    try {
      await onSaveSettings({
        mailboxId: selectedMbId,
        deliveryMode,
        window1: window1 || '08:30',
        window2: window2 ? window2 : null,
        quietStart: quietStart || '18:00',
        quietEnd: quietEnd || '08:00',
        weekendQuiet: Boolean(weekendQuiet),
        applyToAll: Boolean(applyToAll)
      });
    } finally {
      setIsSaving(false);
    }
  };

  const fieldStyle = {
    background: theme.cardBg,
    color: theme.textMain,
    border: `1px solid ${theme.border}`,
    borderRadius: '6px',
    padding: '6px 10px',
    fontSize: '12px'
  };

  return (
    <div
      style={{
        padding: '12px 14px',
        borderRadius: '8px',
        background: theme.inputBg,
        border: `1px solid ${theme.accent}`,
        textAlign: 'left',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        fontSize: '12px'
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '8px'
        }}
      >
        <div>
          <strong style={{ color: theme.textMain, fontSize: '12.5px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <Icon name="moon" size={14} style={{ color: theme.accent, flexShrink: 0 }} />
            <span>Steuerbare Empfangszeiten &amp; Gebündelter Posteingang (24/7 Verlustschutz)</span>
          </strong>
          <div style={{ color: theme.textMuted, marginTop: '2px' }}>
            E-Mails &amp; Anhänge laufen rund um die Uhr sicher in Supabase ein. Kritische Fax-/Versandwarnungen werden immer sofort durchgestellt.
          </div>
        </div>

        {heldCount > 0 && (
          <button
            type="button"
            disabled={isReleasing}
            onClick={() => onReleaseNow(null)}
            style={{
              background: theme.accent,
              color: btnTextColor,
              border: 'none',
              borderRadius: '6px',
              padding: '6px 11px',
              fontSize: '11.5px',
              fontWeight: 800,
              cursor: isReleasing ? 'wait' : 'pointer'
            }}
          >
            Jetzt außerplanmäßig abrufen ({heldCount})
          </button>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
      >
        {/* ZEILE 1: POSTFACH-AUSWAHL & EMPFANGSMODUS */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: theme.textMain }}>
            <span style={{ fontWeight: 'bold' }}>Postfach:</span>
            <select
              value={selectedMbId}
              disabled={applyToAll}
              onChange={(e) => setSelectedMbId(e.target.value)}
              style={{ ...fieldStyle, minWidth: '240px', opacity: applyToAll ? 0.65 : 1 }}
            >
              {safeMailboxes.map((mb) => (
                <option key={mb.id} value={mb.id}>
                  {mb.inbound_address} → {mb.unsere_firma || 'Mandant'} ({summarizeMailboxSchedule(mb)})
                </option>
              ))}
            </select>
          </label>

          {safeMailboxes.length > 1 && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                cursor: 'pointer',
                color: theme.textMain
              }}
            >
              <input
                type="checkbox"
                checked={applyToAll}
                onChange={(e) => setApplyToAll(e.target.checked)}
              />
              <span>Für alle {safeMailboxes.length} Postfächer übernehmen</span>
            </label>
          )}
        </div>

        {/* ZEILE 2: MODUS-SCHALTER */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {[
            { id: 'realtime', icon: 'signal', label: '24/7 Echtzeit-Zustellung' },
            { id: 'batched_windows', icon: 'file', label: 'Feste Zustellfenster (z. B. 08:30 & 14:00)' },
            { id: 'quiet_hours', icon: 'moon', label: 'Feierabend- & Wochenend-Ruhe' }
          ].map((opt) => {
            const active = deliveryMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDeliveryMode(opt.id)}
                style={{
                  background: active ? theme.accent : theme.cardBg,
                  color: active ? btnTextColor : theme.textMain,
                  border: `1px solid ${active ? theme.accent : theme.border}`,
                  borderRadius: '999px',
                  padding: '5px 12px',
                  fontSize: '11.5px',
                  fontWeight: active ? 800 : 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Icon name={opt.icon} size={12} />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* ZEILE 3: ZEITFELDER JE NACH GEWÄHLTEM MODUS */}
        {deliveryMode === 'batched_windows' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: theme.textMain }}>
              <span>Zustellfenster 1:</span>
              <input
                type="time"
                value={window1}
                onChange={(e) => setWindow1(e.target.value)}
                style={fieldStyle}
              />
            </label>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: theme.textMain }}>
              <span>Zustellfenster 2 (optional):</span>
              <input
                type="time"
                value={window2}
                onChange={(e) => setWindow2(e.target.value)}
                style={fieldStyle}
              />
              {window2 && (
                <button
                  type="button"
                  onClick={() => setWindow2('')}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: theme.textMuted,
                    cursor: 'pointer',
                    fontSize: '11px'
                  }}
                  title="Zweites Fenster deaktivieren (nur 1× täglich zustellen)"
                >
                  ✕ nur 1×
                </button>
              )}
            </label>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', color: theme.textMain }}>
              <input
                type="checkbox"
                checked={weekendQuiet}
                onChange={(e) => setWeekendQuiet(e.target.checked)}
              />
              <span>Wochenend-Ruhe (Sa/So erst am Montag zustellen)</span>
            </label>
          </div>
        )}

        {deliveryMode === 'quiet_hours' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: theme.textMain }}>
              <span>Ruhe ab (Feierabend):</span>
              <input
                type="time"
                value={quietStart}
                onChange={(e) => setQuietStart(e.target.value)}
                style={fieldStyle}
              />
            </label>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: theme.textMain }}>
              <span>Zustellung ab Morgen:</span>
              <input
                type="time"
                value={quietEnd}
                onChange={(e) => setQuietEnd(e.target.value)}
                style={fieldStyle}
              />
            </label>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', color: theme.textMain }}>
              <input
                type="checkbox"
                checked={weekendQuiet}
                onChange={(e) => setWeekendQuiet(e.target.checked)}
              />
              <span>Samstag &amp; Sonntag durchgängig Ruhe</span>
            </label>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <span style={{ fontSize: '11.5px', color: theme.textMuted }}>
            {heldCount > 0
              ? `Aktuell ${heldCount} E-Mail(s) gepuffert bis ${formatQuietDeliverTime(nextDeliverAt)} Uhr.`
              : 'Aktuell liegen keine zurückgehaltenen E-Mails im Ruhe-Puffer.'}
          </span>

          <button
            type="submit"
            disabled={isSaving}
            style={{
              background: theme.accent,
              color: btnTextColor,
              border: 'none',
              borderRadius: '6px',
              padding: '6px 14px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: isSaving ? 'wait' : 'pointer'
            }}
          >
            {isSaving ? 'Speichere...' : 'Empfangszeiten speichern'}
          </button>
        </div>
      </form>
    </div>
  );
}