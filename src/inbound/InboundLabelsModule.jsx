import React, { useState, useMemo } from 'react';
import Icon from '../Icon';

export const INBOUND_FILTER_ALL = '__all__';
export const INBOUND_FILTER_UNLABELED = '__unlabeled__';

// 7 feste, unlöschbare Standard-Labels im ruhigen SONAR-3-Farben-System (Blau/Schiefer = Standard, Orange = Hinweis/Rechnung, Rot = Behörde/Frist)
// Stufe 6.5a: Labels markieren ausnahmslos nur noch (keine automatische Buchung/Verschiebung/Löschung).
export const STANDARD_INBOUND_LABELS = [
  {
    key: 'ablage',
    name: 'Ablage',
    color: '#64748B',
    isSystem: true,
    description:
      'Markiert die E-Mail als reine Ablage / Dokumentation. Verschiebt, löscht oder bucht nichts automatisch (0 KI-Scans).'
  },
  {
    key: 'rechnung',
    name: 'Rechnung',
    color: '#C2410C',
    isSystem: true,
    description:
      'Markiert die E-Mail als Rechnung. Löst keine automatische Buchung oder Archivierung aus – Übergabe an Finanzen erfolgt erst per Klick auf „→ Rechnung“ (0 KI-Scans).'
  },
  {
    key: 'behoerde_frist',
    name: 'Behörde / Frist',
    color: '#DC2626',
    isSystem: true,
    description:
      'Markiert frist- oder behördenrelevante Post. Besonderheit: E-Mails mit diesem Label bleiben auch nach einer Aufgaben- oder Rechnungs-Übergabe im offenen Posteingang (0 KI-Scans).'
  },
  {
    key: 'vertrag',
    name: 'Vertrag',
    color: '#0F3D6E',
    isSystem: true,
    description:
      'Markiert Vertragsunterlagen und Nachträge zur schnellen Filterung. Verschiebt, löscht oder bucht nichts automatisch (0 KI-Scans).'
  },
  {
    key: 'steuer',
    name: 'Steuer',
    color: '#1E4F8A',
    isSystem: true,
    description:
      'Markiert steuer- und finanzamtsrelevante Vorgänge zur schnellen Filterung. Verschiebt, löscht oder bucht nichts automatisch (0 KI-Scans).'
  },
  {
    key: 'technik',
    name: 'Technik',
    color: '#0284C7',
    isSystem: true,
    description:
      'Markiert IT-, Technik- oder System-Meldungen zur schnellen Filterung. Verschiebt, löscht oder bucht nichts automatisch (0 KI-Scans).'
  },
  {
    key: 'info',
    name: 'Info',
    color: '#475569',
    isSystem: true,
    description:
      'Markiert allgemeine Informationen und Hinweise zur schnellen Filterung. Verschiebt, löscht oder bucht nichts automatisch (0 KI-Scans).'
  }
];

// Liefert einheitliche, selbsterklärende Hover-Tooltips für Filterleiste, Chips & Picker (Stufe 6.5a)
export function getInboundLabelTooltip(lbl, mode = 'toggle', isActive = false) {
  const name = String(lbl?.name || lbl?.key || 'Label').trim();
  const baseDesc =
    lbl?.description ||
    (lbl?.unsere_firma
      ? `Eigenes Mandanten-Label (${lbl.unsere_firma}): Markiert die E-Mail nur zur Filterung. Verschiebt, löscht oder bucht nichts automatisch (0 KI-Scans).`
      : 'Eigenes Label: Markiert die E-Mail nur zur Filterung. Verschiebt, löscht oder bucht nichts automatisch (0 KI-Scans).');

  if (mode === 'filter') {
    return `Filter „${name}“: ${baseDesc}`;
  }
  if (mode === 'chip') {
    return `${name}: ${baseDesc}`;
  }
  return isActive
    ? `Label „${name}“ entfernen – ${baseDesc}`
    : `Label „${name}“ setzen – ${baseDesc}`;
}

// Ruhige SONAR-Farbpalette für eigene Labels (kein Jahrmarkt-Regenbogen)
export const CUSTOM_LABEL_PALETTE = [
  '#0F3D6E',
  '#1E4F8A',
  '#0284C7',
  '#475569',
  '#64748B',
  '#C2410C',
  '#DC2626'
];

// Wandelt #RRGGBB sicher in eine dezente Hintergrundfarbe für helle & dunkle Themes um
export function hexToSoftRgba(hex, alpha = 0.12) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `rgba(15, 61, 110, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Erzeugt einen kollisionssicheren technischen Schlüssel für neue Mandanten-Labels
export function generateCustomLabelKey() {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return `custom_${rand.toLowerCase()}`;
}

// Vereint die 7 Standard-Labels mit den nutzereigenen Labels aus public.inbound_custom_labels
export function buildMergedLabelCatalog(customLabels = []) {
  const customMapped = (Array.isArray(customLabels) ? customLabels : []).map((row) => ({
    id: row.id,
    key: String(row.label_key || '').trim().toLowerCase(),
    name: String(row.name || '').trim() || 'Label',
    color: /^#[0-9A-Fa-f]{6}$/.test(String(row.color || '')) ? row.color : '#0F3D6E',
    unsere_firma: row.unsere_firma ? String(row.unsere_firma).trim() : null,
    isSystem: false
  }));
  return [...STANDARD_INBOUND_LABELS, ...customMapped];
}

// Extrahiert alle verfügbaren Mandanten-/Firmennamen aus dem Reiter MEINE FIRMA und den aktiven Postfächern
export function extractMandantNameOptions(mandanten = [], mailboxes = []) {
  const set = new Set();
  for (const m of Array.isArray(mandanten) ? mandanten : []) {
    const candidate = String(
      m?.firma || m?.firmenname || m?.name || m?.unsere_firma || m?.bezeichnung || ''
    ).trim();
    if (candidate) set.add(candidate);
  }
  for (const mb of Array.isArray(mailboxes) ? mailboxes : []) {
    const candidate = String(mb?.unsere_firma || '').trim();
    if (candidate) set.add(candidate);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'de'));
}

// Klickbare Schnellfilter-Leiste + einklappbare Verwaltung für eigene Mandanten-Labels
export function InboundLabelFilterBar({
  theme,
  btnTextColor,
  showArchiv,
  activeLabelFilter,
  onSelectLabelFilter,
  unfilteredTabTotal,
  labelCounts,
  customLabels,
  mandanten,
  mailboxes,
  onSaveCustomLabel,
  onDeleteCustomLabel
}) {
  const [showManager, setShowManager] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [draftName, setDraftName] = useState('');
  const [draftColor, setDraftColor] = useState(CUSTOM_LABEL_PALETTE[0]);
  const [draftFirma, setDraftFirma] = useState('');
  const [isSavingLabel, setIsSavingLabel] = useState(false);

  const isDarkMode = theme?.bg === '#121722' || theme?.bg === '#020617';
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.14)' : '#EBF4FC';
  const dangerRed = isDarkMode ? '#EF4444' : '#DC2626';

  const catalog = useMemo(() => buildMergedLabelCatalog(customLabels), [customLabels]);
  const mandantOptions = useMemo(
    () => extractMandantNameOptions(mandanten, mailboxes),
    [mandanten, mailboxes]
  );

  const countMap = showArchiv
    ? labelCounts?.archiv_by_label || {}
    : labelCounts?.open_by_label || {};
  const unlabeledCount = showArchiv
    ? Number(labelCounts?.archiv_unlabeled || 0)
    : Number(labelCounts?.open_unlabeled || 0);

  const resetForm = () => {
    setEditingId(null);
    setDraftName('');
    setDraftColor(CUSTOM_LABEL_PALETTE[0]);
    setDraftFirma('');
  };

  const startEditLabel = (lbl) => {
    setEditingId(lbl.id);
    setDraftName(lbl.name || '');
    setDraftColor(lbl.color || CUSTOM_LABEL_PALETTE[0]);
    setDraftFirma(lbl.unsere_firma || '');
    setShowManager(true);
  };

  const handleSubmitCustomLabel = async (e) => {
    e.preventDefault();
    const cleanName = draftName.trim();
    if (!cleanName || isSavingLabel) return;

    const validColor = /^#[0-9A-Fa-f]{6}$/.test(draftColor)
      ? draftColor
      : CUSTOM_LABEL_PALETTE[0];

    setIsSavingLabel(true);
    try {
      const ok = await onSaveCustomLabel({
        id: editingId || null,
        name: cleanName.slice(0, 48),
        color: validColor,
        unsere_firma: draftFirma.trim() || null
      });
      if (ok !== false) {
        resetForm();
      }
    } finally {
      setIsSavingLabel(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {/* SCHNELLFILTER-LEISTE (RUHIG & EINHEITLICH OHNE BUNTE LICHTERKETTE) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '6px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
          <span
            style={{
              fontSize: '11.5px',
              fontWeight: 700,
              color: theme.textMuted,
              marginRight: '2px'
            }}
          >
            Labels:
          </span>

          {/* Filter: Alle */}
          <button
            type="button"
            onClick={() => onSelectLabelFilter(INBOUND_FILTER_ALL)}
            title="Alle E-Mails dieser Ansicht anzeigen (ohne Label-Filter)"
            style={{
              background:
                activeLabelFilter === INBOUND_FILTER_ALL ? primaryBlue : theme.cardBg,
              color:
                activeLabelFilter === INBOUND_FILTER_ALL ? '#FFFFFF' : theme.textMain,
              border: `1px solid ${
                activeLabelFilter === INBOUND_FILTER_ALL ? primaryBlue : theme.border
              }`,
              borderRadius: '999px',
              padding: '3px 10px',
              fontSize: '11.5px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            Alle ({unfilteredTabTotal})
          </button>

          {/* Filter: Ohne Label */}
          <button
            type="button"
            onClick={() => onSelectLabelFilter(INBOUND_FILTER_UNLABELED)}
            title="Nur E-Mails anzeigen, denen noch kein Label zugewiesen wurde (0 KI-Scans)"
            style={{
              background:
                activeLabelFilter === INBOUND_FILTER_UNLABELED
                  ? softBlueBg
                  : theme.cardBg,
              color:
                activeLabelFilter === INBOUND_FILTER_UNLABELED
                  ? accentBlue
                  : theme.textMuted,
              border: `1px dashed ${
                activeLabelFilter === INBOUND_FILTER_UNLABELED
                  ? accentBlue
                  : theme.border
              }`,
              borderRadius: '999px',
              padding: '3px 10px',
              fontSize: '11.5px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            Ohne Label ({unlabeledCount})
          </button>

          {/* 7 Standard-Labels + eigene Mandanten-Labels */}
          {catalog.map((lbl) => {
            const cnt = Number(countMap[lbl.key] || 0);
            const isSelected = activeLabelFilter === lbl.key;
            return (
              <button
                key={lbl.key}
                type="button"
                onClick={() =>
                  onSelectLabelFilter(isSelected ? INBOUND_FILTER_ALL : lbl.key)
                }
                style={{
                  background: isSelected ? softBlueBg : theme.cardBg,
                  color: isSelected ? accentBlue : theme.textMain,
                  border: `1px solid ${isSelected ? accentBlue : theme.border}`,
                  borderRadius: '999px',
                  padding: '3px 10px',
                  fontSize: '11.5px',
                  fontWeight: isSelected ? 800 : 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
                title={getInboundLabelTooltip(lbl, 'filter', isSelected)}
              >
                <span
                  style={{
                    width: '7px',
                    height: '7px',
                    borderRadius: '50%',
                    background: lbl.color,
                    flexShrink: 0
                  }}
                />
                <span>
                  {lbl.name}
                  {lbl.unsere_firma ? ` [${lbl.unsere_firma}]` : ''}
                </span>
                <span style={{ color: theme.textMuted, fontWeight: 700 }}>({cnt})</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            if (showManager) resetForm();
            setShowManager((prev) => !prev);
          }}
          style={{
            background: showManager ? softBlueBg : theme.cardBg,
            color: showManager ? accentBlue : theme.textMuted,
            border: `1px solid ${showManager ? accentBlue : theme.border}`,
            borderRadius: '6px',
            padding: '4px 10px',
            fontSize: '11.5px',
            fontWeight: 700,
            cursor: 'pointer'
          }}
          title="Eigene Ordner-Labels je Mandant anlegen oder bearbeiten (0 KI-Scans)"
        >
          {showManager ? 'Label-Editor schließen ▲' : '+ Eigene Labels'}
        </button>
      </div>

      {/* EINKLAPPBARER EDITOR FÜR FREI WÄHLBARE MANDANTEN-LABELS */}
      {showManager && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: '8px',
            background: theme.inputBg,
            border: `1px solid ${theme.border}`,
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            textAlign: 'left'
          }}
        >
          <div style={{ fontSize: '12px', color: theme.textMuted }}>
            <strong style={{ color: theme.textMain }}>
              Eigene Postfach-Labels verwalten (0 KI-Scans Verbrauch):
            </strong>{' '}
            Die 7 Standard-Labels (Ablage, Rechnung, Behörde / Frist, Vertrag, Steuer, Technik, Info) sind fest integriert; hier kannst du eigene Ordner-Tags anlegen.
          </div>

          <form
            onSubmit={handleSubmitCustomLabel}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: '8px'
            }}
          >
            <input
              type="text"
              maxLength={48}
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              placeholder="Label-Name (z. B. Personal, Bank, Rückruf)..."
              style={{
                background: theme.cardBg,
                color: theme.textMain,
                border: `1px solid ${theme.border}`,
                borderRadius: '6px',
                padding: '6px 10px',
                fontSize: '12px',
                minWidth: '210px',
                flex: '1 1 210px'
              }}
            />

            <select
              value={draftFirma}
              onChange={(e) => setDraftFirma(e.target.value)}
              style={{
                background: theme.cardBg,
                color: theme.textMain,
                border: `1px solid ${theme.border}`,
                borderRadius: '6px',
                padding: '6px 10px',
                fontSize: '12px',
                minWidth: '185px'
              }}
              title="Optional auf eine bestimmte eigene Firma beschränken"
            >
              <option value="">Alle eigenen Firmen (MEINE FIRMA)</option>
              {mandantOptions.map((firma) => (
                <option key={firma} value={firma}>
                  Nur: {firma}
                </option>
              ))}
            </select>

            {/* Ruhige SONAR-Farbauswahl */}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              {CUSTOM_LABEL_PALETTE.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setDraftColor(hex)}
                  style={{
                    width: '19px',
                    height: '19px',
                    borderRadius: '50%',
                    background: hex,
                    border:
                      draftColor.toLowerCase() === hex.toLowerCase()
                        ? `2.5px solid ${theme.textMain}`
                        : `1px solid ${theme.border}`,
                    cursor: 'pointer',
                    padding: 0
                  }}
                  title={`Farbe ${hex}`}
                />
              ))}
            </div>

            <button
              type="submit"
              disabled={!draftName.trim() || isSavingLabel}
              style={{
                background: primaryBlue,
                color: '#FFFFFF',
                border: `1px solid ${primaryBlue}`,
                borderRadius: '6px',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: !draftName.trim() || isSavingLabel ? 'not-allowed' : 'pointer',
                opacity: !draftName.trim() || isSavingLabel ? 0.6 : 1
              }}
            >
              {isSavingLabel
                ? 'Speichere...'
                : editingId
                  ? 'Änderung speichern'
                  : '+ Label erstellen'}
            </button>

            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                style={{
                  background: theme.cardBg,
                  color: theme.textMain,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '6px',
                  padding: '6px 10px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Abbrechen
              </button>
            )}
          </form>

          {/* Bestehende eigene Labels auflisten (Umbenennen / Umfärben / Löschen) */}
          {Array.isArray(customLabels) && customLabels.length > 0 && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '6px',
                paddingTop: '6px',
                borderTop: `1px dashed ${theme.border}`
              }}
            >
              {customLabels.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    background: theme.cardBg,
                    border: `1px solid ${theme.border}`,
                    borderRadius: '6px',
                    padding: '4px 8px',
                    fontSize: '11.5px'
                  }}
                >
                  <span
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      background: item.color || '#0F3D6E'
                    }}
                  />
                  <strong style={{ color: theme.textMain }}>{item.name}</strong>
                  {item.unsere_firma && (
                    <span style={{ color: theme.textMuted }}>({item.unsere_firma})</span>
                  )}
                  <button
                    type="button"
                    onClick={() => startEditLabel(item)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: accentBlue,
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      padding: '0 3px',
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                    title="Label bearbeiten"
                  >
                    <Icon name="settings" size={11} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCustomLabel(item)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: dangerRed,
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      padding: '0 3px',
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                    title="Eigenes Label löschen"
                  >
                    <Icon name="x" size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Kompakte Label-Chips + 1-Klick-Zuweisungsmenü innerhalb jeder einzelnen E-Mail-Zeile
export function InboundEmailLabelRow({
  mail,
  theme,
  customLabels,
  isPickerOpen,
  onTogglePicker,
  onToggleEmailLabel
}) {
  const isDarkMode = theme?.bg === '#121722' || theme?.bg === '#020617';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.14)' : '#EBF4FC';

  const catalog = useMemo(() => buildMergedLabelCatalog(customLabels), [customLabels]);
  const assignedKeys = Array.isArray(mail?.labels) ? mail.labels : [];
  const mailFirma = String(mail?.unsere_firma || '').trim().toLowerCase();

  // Zeigt für diese Mail die 7 Standard-Labels + globale eigene Labels + passende Mandanten-Labels zuerst
  const selectableLabels = useMemo(() => {
    return catalog.filter((lbl) => {
      if (lbl.isSystem || !lbl.unsere_firma) return true;
      if (!mailFirma) return true;
      return lbl.unsere_firma.toLowerCase() === mailFirma || assignedKeys.includes(lbl.key);
    });
  }, [catalog, mailFirma, assignedKeys]);

  const resolveLabelMeta = (key) => {
    const found = catalog.find((l) => l.key === key);
    if (found) return found;
    return { key, name: key, color: '#64748B', isSystem: false };
  };

  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px',
        marginTop: '3px',
        position: 'relative'
      }}
    >
      {assignedKeys.map((key) => {
        const meta = resolveLabelMeta(key);
        return (
          <span
            key={key}
            title={getInboundLabelTooltip(meta, 'chip', true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              background: theme.cardBg,
              color: theme.textMain,
              border: `1px solid ${theme.border}`,
              borderRadius: '999px',
              padding: '2px 8px',
              fontSize: '11px',
              fontWeight: 700
            }}
          >
            <span
              style={{
                width: '7px',
                height: '7px',
                borderRadius: '50%',
                background: meta.color,
                flexShrink: 0
              }}
            />
            <span>{meta.name}</span>
            <button
              type="button"
              onClick={() => onToggleEmailLabel(mail, key, false)}
              style={{
                background: 'transparent',
                border: 'none',
                color: theme.textMuted,
                cursor: 'pointer',
                padding: '0 0 0 2px',
                display: 'inline-flex',
                alignItems: 'center'
              }}
              title={`Label „${meta.name}“ entfernen`}
            >
              <Icon name="x" size={10} />
            </button>
          </span>
        );
      })}

      <button
        type="button"
        onClick={() => onTogglePicker(isPickerOpen ? null : mail.id)}
        style={{
          background: isPickerOpen ? softBlueBg : theme.cardBg,
          color: isPickerOpen ? accentBlue : theme.textMuted,
          border: `1px dashed ${isPickerOpen ? accentBlue : theme.border}`,
          borderRadius: '999px',
          padding: '2px 8px',
          fontSize: '11px',
          fontWeight: 700,
          cursor: 'pointer'
        }}
        title="Postfach-Label vergeben oder entfernen – Labels markieren nur und lösen keine automatische Verschiebung, Löschung oder Buchung aus (0 KI-Scans)"
      >
        {isPickerOpen ? 'Labels schließen' : '+ Label'}
      </button>

      {isPickerOpen && (
        <div
          style={{
            width: '100%',
            marginTop: '4px',
            padding: '8px 10px',
            borderRadius: '8px',
            background: theme.cardBg,
            border: `1px solid ${accentBlue}`,
            display: 'flex',
            flexWrap: 'wrap',
            gap: '6px'
          }}
        >
          {selectableLabels.map((lbl) => {
            const active = assignedKeys.includes(lbl.key);
            return (
              <button
                key={lbl.key}
                type="button"
                onClick={() => onToggleEmailLabel(mail, lbl.key, !active)}
                title={getInboundLabelTooltip(lbl, 'toggle', active)}
                style={{
                  background: active ? softBlueBg : theme.inputBg,
                  color: active ? accentBlue : theme.textMain,
                  border: `1px solid ${active ? accentBlue : theme.border}`,
                  borderRadius: '999px',
                  padding: '3px 9px',
                  fontSize: '11.5px',
                  fontWeight: active ? 800 : 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px'
                }}
              >
                <span
                  style={{
                    width: '7px',
                    height: '7px',
                    borderRadius: '50%',
                    background: lbl.color,
                    flexShrink: 0
                  }}
                />
                <span>{lbl.name}</span>
                {active && <Icon name="check" size={11} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
