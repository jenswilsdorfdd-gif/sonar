// src/outbound/RecipientSwitcherPanel.jsx
// STUFE 6.5b: VERSAND AN DRITTE / BETEILIGTE (Z. B. ANWALT, STEUERBERATER, GERICHT)
// Ermöglicht gezielten E-Mail-/Fax-Versand innerhalb derselben Akte, ohne die Gegner-Stammdaten zu überschreiben.
// Speichert wiederkehrende Beteiligte direkt in public.akten.beteiligte (JSONB-Array, erbt Akten-RLS).

import React, { useState } from 'react';
import Icon from '../Icon';
import { supabase } from '../supabaseClient';

const BETEILIGTEN_ROLLEN = [
  'Rechtsanwalt',
  'Steuerberater',
  'Gericht',
  'Notar / Gutachter',
  'Bank / Versicherung',
  'Mitgesellschafter / Intern',
  'Sonstiger Dritter'
];

const createEmptyThirdParty = () => ({
  isThirdParty: true,
  id: null,
  rolle: 'Rechtsanwalt',
  name: '',
  ansprechpartner: '',
  email: '',
  fax: '',
  notiz: ''
});

export default function RecipientSwitcherPanel({
  theme,
  btnTextColor,
  inputStyle,
  labelStyle,
  modus,
  selectedAkteId,
  activeAkteObj,
  gegnerName,
  formatRufnummer,
  isDemoMode,
  thirdPartyRecipient,
  setThirdPartyRecipient,
  ladeDaten,
  showToast,
  emailInputRef,
  faxInputRef
}) {
  const [savingBeteiligter, setSavingBeteiligter] = useState(false);

  const isThirdPartyActive = Boolean(thirdPartyRecipient && thirdPartyRecipient.isThirdParty);

  const savedBeteiligte = Array.isArray(activeAkteObj?.beteiligte)
    ? activeAkteObj.beteiligte.filter((b) => b && typeof b === 'object')
    : [];

  const canPersistToAkte = Boolean(
    modus === 'bestehend' &&
      selectedAkteId &&
      activeAkteObj?.id &&
      !activeAkteObj?.is_demo_showcase &&
      !isDemoMode
  );

  const handleSwitchToGegner = () => {
    setThirdPartyRecipient(null);
  };

  const handleSwitchToThirdParty = () => {
    if (isThirdPartyActive) return;
    if (savedBeteiligte.length > 0) {
      const first = savedBeteiligte[0];
      setThirdPartyRecipient({
        isThirdParty: true,
        id: first.id || null,
        rolle: first.rolle || 'Rechtsanwalt',
        name: first.name || '',
        ansprechpartner: first.ansprechpartner || '',
        email: first.email || '',
        fax: first.fax || '',
        notiz: first.notiz || ''
      });
    } else {
      setThirdPartyRecipient(createEmptyThirdParty());
    }
  };

  const handleSelectSavedChip = (entry) => {
    setThirdPartyRecipient({
      isThirdParty: true,
      id: entry.id || null,
      rolle: entry.rolle || 'Sonstiger Dritter',
      name: entry.name || '',
      ansprechpartner: entry.ansprechpartner || '',
      email: entry.email || '',
      fax: entry.fax || '',
      notiz: entry.notiz || ''
    });
  };

  const handleStartNewThirdParty = () => {
    setThirdPartyRecipient(createEmptyThirdParty());
  };

  const updateField = (field, value) => {
    setThirdPartyRecipient((prev) => ({
      ...(prev && prev.isThirdParty ? prev : createEmptyThirdParty()),
      [field]: value
    }));
  };

  // Speichert oder aktualisiert den aktuellen Dritten dauerhaft in public.akten.beteiligte
  const handleSaveBeteiligterToAkte = async () => {
    if (!canPersistToAkte || !thirdPartyRecipient) return;

    const cleanName = String(thirdPartyRecipient.name || '').trim();
    const cleanEmail = String(thirdPartyRecipient.email || '').trim();
    const cleanFax = String(thirdPartyRecipient.fax || '').trim();

    if (!cleanName) {
      if (typeof showToast === 'function') {
        showToast('Bitte mindestens einen Namen (z. B. Kanzlei oder Steuerberater) eintragen.', 'warning');
      }
      return;
    }
    if (!cleanEmail && !cleanFax) {
      if (typeof showToast === 'function') {
        showToast('Bitte mindestens eine E-Mail-Adresse oder Faxnummer für den Beteiligten eintragen.', 'warning');
      }
      return;
    }

    setSavingBeteiligter(true);
    try {
      const entryId =
        thirdPartyRecipient.id ||
        `bt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      const normalizedEntry = {
        id: entryId,
        rolle: String(thirdPartyRecipient.rolle || 'Sonstiger Dritter').trim(),
        name: cleanName,
        ansprechpartner: String(thirdPartyRecipient.ansprechpartner || '').trim(),
        email: cleanEmail,
        fax: cleanFax ? formatRufnummer(cleanFax) : '',
        notiz: String(thirdPartyRecipient.notiz || '').trim(),
        updated_at: new Date().toISOString()
      };

      const existsIdx = savedBeteiligte.findIndex((b) => String(b.id) === String(entryId));
      const nextList =
        existsIdx >= 0
          ? savedBeteiligte.map((b, idx) => (idx === existsIdx ? normalizedEntry : b))
          : [...savedBeteiligte, normalizedEntry];

      const { error } = await supabase
        .from('akten')
        .update({ beteiligte: nextList })
        .eq('id', activeAkteObj.id);

      if (error) {
        throw new Error(error.message);
      }

      setThirdPartyRecipient({
        isThirdParty: true,
        ...normalizedEntry
      });

      if (typeof ladeDaten === 'function') {
        ladeDaten();
      }
      if (typeof showToast === 'function') {
        showToast(
          existsIdx >= 0
            ? `Beteiligter „${cleanName}“ in Akte aktualisiert.`
            : `Beteiligter „${cleanName}“ dauerhaft in dieser Akte gespeichert.`,
          'success'
        );
      }
    } catch (err) {
      if (typeof showToast === 'function') {
        showToast('Fehler beim Speichern des Beteiligten: ' + err.message, 'error');
      }
    } finally {
      setSavingBeteiligter(false);
    }
  };

  // Entfernt einen gespeicherten Beteiligten aus public.akten.beteiligte
  const handleDeleteSavedChip = async (e, entry) => {
    e.stopPropagation();
    if (!canPersistToAkte || !entry?.id) return;
    if (
      !window.confirm(
        `Beteiligten „${entry.name || 'Unbenannt'}“ (${entry.rolle || 'Dritter'}) aus dieser Akte entfernen?`
      )
    ) {
      return;
    }

    setSavingBeteiligter(true);
    try {
      const nextList = savedBeteiligte.filter((b) => String(b.id) !== String(entry.id));
      const { error } = await supabase
        .from('akten')
        .update({ beteiligte: nextList })
        .eq('id', activeAkteObj.id);

      if (error) {
        throw new Error(error.message);
      }

      if (thirdPartyRecipient?.id && String(thirdPartyRecipient.id) === String(entry.id)) {
        setThirdPartyRecipient(createEmptyThirdParty());
      }

      if (typeof ladeDaten === 'function') {
        ladeDaten();
      }
      if (typeof showToast === 'function') {
        showToast(`Beteiligter „${entry.name || 'Dritter'}“ entfernt.`, 'success');
      }
    } catch (err) {
      if (typeof showToast === 'function') {
        showToast('Fehler beim Entfernen: ' + err.message, 'error');
      }
    } finally {
      setSavingBeteiligter(false);
    }
  };

  return (
    <div
      data-help="akten_versand_dritte_weiche"
      style={{
        gridColumn: '1 / -1',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        paddingBottom: isThirdPartyActive ? '4px' : '10px',
        borderBottom: isThirdPartyActive ? 'none' : `1px dashed ${theme.border}`
      }}
    >
      {/* UMSCHALTER: GEGNER (STANDARD) VS. DRITTE / BETEILIGTE */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span
            style={{
              fontSize: '11.5px',
              fontWeight: 800,
              textTransform: 'uppercase',
              letterSpacing: '0.4px',
              color: theme.textMuted
            }}
          >
            Empfänger für diesen Ausgang:
          </span>

          <button
            type="button"
            onClick={handleSwitchToGegner}
            style={{
              padding: '6px 12px',
              borderRadius: '999px',
              border: !isThirdPartyActive ? `1.5px solid ${theme.accent}` : `1px solid ${theme.border}`,
              background: !isThirdPartyActive ? theme.accent : 'transparent',
              color: !isThirdPartyActive ? btnTextColor : theme.textMain,
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Icon name="user" size={13} />
            <span>Gegner / Behörde{gegnerName ? ` (${gegnerName.slice(0, 26)}${gegnerName.length > 26 ? '…' : ''})` : ''}</span>
          </button>

          <button
            type="button"
            onClick={handleSwitchToThirdParty}
            style={{
              padding: '6px 12px',
              borderRadius: '999px',
              border: isThirdPartyActive ? '1.5px solid #0ea5e9' : `1px solid ${theme.border}`,
              background: isThirdPartyActive ? '#0ea5e9' : 'transparent',
              color: isThirdPartyActive ? '#ffffff' : theme.textMain,
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Icon name="mail" size={13} />
            <span>
              An Dritte / Beteiligte{savedBeteiligte.length > 0 ? ` (${savedBeteiligte.length})` : ''}
            </span>
          </button>
        </div>

        {isThirdPartyActive && (
          <span
            style={{
              fontSize: '11.5px',
              fontWeight: 700,
              color: '#10b981',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px'
            }}
          >
            <Icon name="shield" size={13} />
            Gegner-Stammdaten bleiben unverändert
          </span>
        )}
      </div>

      {/* DRITTE / BETEILIGTE PANEL (AKTIV) */}
      {isThirdPartyActive && (
        <div
          style={{
            padding: '14px',
            borderRadius: '8px',
            background: 'rgba(14, 165, 233, 0.08)',
            border: '1.5px solid #0ea5e9',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
        >
          {/* GESPEICHERTE BETEILIGTE CHIPS */}
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: theme.textMuted }}>
              Gespeicherte Beteiligte dieser Akte:
            </span>

            {savedBeteiligte.length === 0 ? (
              <span style={{ fontSize: '11.5px', color: theme.textMuted, fontStyle: 'italic' }}>
                Noch keine hinterlegt – unten eintragen &amp; optional speichern.
              </span>
            ) : (
              savedBeteiligte.map((entry) => {
                const isSelected =
                  thirdPartyRecipient?.id && String(thirdPartyRecipient.id) === String(entry.id);
                return (
                  <div
                    key={entry.id || `${entry.name}-${entry.email}`}
                    onClick={() => handleSelectSavedChip(entry)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '5px 10px',
                      borderRadius: '999px',
                      cursor: 'pointer',
                      fontSize: '12px',
                      fontWeight: 700,
                      background: isSelected ? '#0ea5e9' : theme.cardBg,
                      color: isSelected ? '#ffffff' : theme.textMain,
                      border: `1px solid ${isSelected ? '#0ea5e9' : theme.border}`
                    }}
                    title={`${entry.rolle || 'Dritter'}: ${entry.name}${entry.email ? ` | ${entry.email}` : ''}${entry.fax ? ` | Fax: ${entry.fax}` : ''}`}
                  >
                    <span>
                      <strong>{entry.rolle || 'Dritter'}:</strong> {entry.name}
                    </span>
                    {canPersistToAkte && entry.id && (
                      <button
                        type="button"
                        onClick={(e) => handleDeleteSavedChip(e, entry)}
                        disabled={savingBeteiligter}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: isSelected ? '#ffffff' : theme.textMuted,
                          cursor: 'pointer',
                          padding: '0 2px',
                          display: 'inline-flex',
                          alignItems: 'center'
                        }}
                        title="Diesen Beteiligten aus der Akte entfernen"
                      >
                        <Icon name="x" size={12} />
                      </button>
                    )}
                  </div>
                );
              })
            )}

            <button
              type="button"
              onClick={handleStartNewThirdParty}
              style={{
                padding: '4px 10px',
                borderRadius: '999px',
                border: `1px dashed ${theme.accent}`,
                background: 'transparent',
                color: theme.accent,
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: 'pointer'
              }}
            >
              + Neuer Dritter / Ad-hoc
            </button>
          </div>

          {/* EINGABEFELDER FÜR DEN AKTIVEN DRITTEN */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))',
              gap: '12px'
            }}
          >
            <div>
              <label style={{ ...labelStyle, color: theme.textMain }}>Rolle (Dritter)</label>
              <select
                value={thirdPartyRecipient.rolle || 'Rechtsanwalt'}
                onChange={(e) => updateField('rolle', e.target.value)}
                style={{ ...inputStyle, padding: '8px' }}
              >
                {BETEILIGTEN_ROLLEN.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ ...labelStyle, color: theme.textMain }}>Name / Kanzlei / Empfänger*</label>
              <input
                type="text"
                value={thirdPartyRecipient.name || ''}
                onChange={(e) => updateField('name', e.target.value)}
                placeholder="z.B. Kanzlei Dr. Müller / StB Schmidt"
                style={{ ...inputStyle, padding: '8px' }}
              />
            </div>

            <div>
              <label style={{ ...labelStyle, color: theme.textMain }}>Ansprechpartner / z. Hd.</label>
              <input
                type="text"
                value={thirdPartyRecipient.ansprechpartner || ''}
                onChange={(e) => updateField('ansprechpartner', e.target.value)}
                placeholder="z.B. RA Dr. Müller"
                style={{ ...inputStyle, padding: '8px' }}
              />
            </div>

            <div>
              <label style={{ ...labelStyle, color: theme.textMain }}>Versand-E-Mail (Dritter)</label>
              <input
                ref={emailInputRef}
                type="text"
                spellCheck={false}
                value={thirdPartyRecipient.email || ''}
                onChange={(e) => updateField('email', e.target.value)}
                placeholder="z.B. kanzlei@beispiel.de"
                style={{ ...inputStyle, padding: '8px' }}
              />
            </div>

            <div>
              <label style={{ ...labelStyle, color: theme.textMain }}>Versand-Faxnummer (Dritter)</label>
              <input
                ref={faxInputRef}
                type="text"
                value={thirdPartyRecipient.fax || ''}
                onChange={(e) => updateField('fax', e.target.value)}
                onBlur={(e) => updateField('fax', formatRufnummer(e.target.value))}
                placeholder="z.B. 0351 987654"
                style={{ ...inputStyle, padding: '8px' }}
              />
            </div>

            <div>
              <label style={{ ...labelStyle, color: theme.textMain }}>Notiz / Fremd-AZ (optional)</label>
              <input
                type="text"
                value={thirdPartyRecipient.notiz || ''}
                onChange={(e) => updateField('notiz', e.target.value)}
                placeholder="z.B. Mandats-Nr. oder Hinweis"
                style={{ ...inputStyle, padding: '8px' }}
              />
            </div>
          </div>

          {/* SPEICHER-AKTION FÜR DIE AKTE */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px',
              paddingTop: '4px'
            }}
          >
            <span style={{ fontSize: '11.5px', color: theme.textMuted }}>
              {canPersistToAkte
                ? 'Tipp: Du kannst diesen Dritten einmalig (Ad-hoc) anschreiben oder dauerhaft in dieser Akte speichern.'
                : 'Hinweis: Im Modus „Neue Akte“ oder Demo erfolgt dieser Versand als Ad-hoc-Empfänger; nach Anlage der Akte sind Beteiligte dauerhaft speicherbar.'}
            </span>

            {canPersistToAkte && (
              <button
                type="button"
                disabled={savingBeteiligter}
                onClick={handleSaveBeteiligterToAkte}
                style={{
                  background: '#0ea5e9',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '8px 14px',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: savingBeteiligter ? 'wait' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Icon name="check" size={14} />
                <span>
                  {savingBeteiligter
                    ? 'Speichere...'
                    : thirdPartyRecipient.id
                      ? 'Änderungen an Beteiligtem speichern'
                      : 'In dieser Akte als Beteiligten speichern'}
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
