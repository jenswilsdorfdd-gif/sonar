import React, { useState, useEffect } from 'react';
import Icon from './Icon';
import { supabase } from './supabaseClient';
import { extractFilename } from './utils';

function stripUnterakteSuffix(zeichen) {
  return String(zeichen || '')
    .trim()
    .replace(/-[uU]\d{1,4}$/, '');
}

function isUnterakteEntry(akte) {
  if (!akte) return false;
  return Boolean(akte.parent_akte_id) || /-[uU]\d{1,4}$/.test(String(akte.unser_zeichen || '').trim());
}

export default function AktenListe({
  theme,
  isDarkMode,
  btnTextColor,
  inputStyle,
  inlineInputStyle,
  zeigeErledigte,
  setZeigeErledigte,
  gefilterteAkten,
  aufgeklappteAkten,
  toggleAkte,
  fokussierteAkteId,
  fokussierterHistId,
  toggleAkteStatus,
  handleAkteStammdatenEdit,
  loescheAkte,
  druckeAkte,
  onOpenFallakte,
  mergeSourceId,
  setMergeSourceId,
  mergeTargetId,
  setMergeTargetId,
  mergeAkte,
  sortedAktenForDropdown,
  getAkteDropdownText,
  handleInlineEdit,
  ladeVorgangInMaske,
  loescheHistorieEintrag,
  loescheDateiAusHistorie,
  handleNachtragUploadAkte,
  uploadingHistId,
  formatDatum,
  isAktenListeOpen = false,
  setIsAktenListeOpen,
  // Stufe 1.2f: Unterakten (-U01) direkt aus dem Aktions-Menü der Aktenliste anlegen & Vorgänge auslagern
  splitHistorieIntoUnterakte,
  onStartNewUnterakte,
  ladeDaten,
  showToast
}) {
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.11)' : '#EBF4FC';
  const orangeAccent = isDarkMode ? '#F97316' : '#C2410C';
  const orangeSoftBg = isDarkMode ? 'rgba(249, 115, 22, 0.14)' : '#FFF7ED';

  // State für die direkte Vorgangs-Auslagerung in eine Unterakte (-U01) innerhalb einer aufgeklappten Aktenkarte
  const [splitSourceAkteId, setSplitSourceAkteId] = useState(null);
  const [selectedSplitHistIds, setSelectedSplitHistIds] = useState([]);
  const [splitNextZeichen, setSplitNextZeichen] = useState('');
  const [splitThema, setSplitThema] = useState('');
  const [splitAktenzeichen, setSplitAktenzeichen] = useState('');
  const [splitLoading, setSplitLoading] = useState(false);

  // Lädt beim Öffnen des Auslagerungs-Modus für eine Akte live das nächste freie -Uxx-Zeichen
  useEffect(() => {
    let active = true;
    if (!splitSourceAkteId) {
      return () => {
        active = false;
      };
    }

    const targetAkte = (gefilterteAkten || []).find((a) => String(a.id) === String(splitSourceAkteId));
    const fallbackBase = stripUnterakteSuffix(targetAkte?.unser_zeichen) || 'AKTE';
    setSplitNextZeichen(`${fallbackBase}-U01`);
    setSplitAktenzeichen(targetAkte?.aktenzeichen || '');
    setSplitThema('');
    setSelectedSplitHistIds([]);

    supabase
      .rpc('get_next_unterakte_zeichen', { p_parent_akte_id: splitSourceAkteId })
      .then(({ data, error }) => {
        if (!active) return;
        if (!error && data?.next_unser_zeichen) {
          setSplitNextZeichen(data.next_unser_zeichen);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splitSourceAkteId]);

  const handleToggleSplitMode = (akte) => {
    if (!akte || akte.is_demo_showcase) return;
    if (String(splitSourceAkteId) === String(akte.id)) {
      setSplitSourceAkteId(null);
      setSelectedSplitHistIds([]);
      setSplitThema('');
      return;
    }
    if (mergeSourceId === akte.id && typeof setMergeSourceId === 'function') {
      setMergeSourceId(null);
      if (typeof setMergeTargetId === 'function') setMergeTargetId('');
    }
    setSplitSourceAkteId(akte.id);
  };

  const handleToggleHistCheckbox = (hist, akte) => {
    if (!hist?.id) return;
    const key = String(hist.id);
    setSelectedSplitHistIds((prev) => {
      const exists = prev.includes(key);
      const next = exists ? prev.filter((id) => id !== key) : [...prev, key];
      // Wenn noch kein Thema eingetragen ist, den Betreff des ersten gewählten Vorgangs als Vorschlag übernehmen
      if (!exists && next.length === 1 && !String(splitThema || '').trim() && hist.aktion) {
        const cleanedAction = String(hist.aktion)
          .replace(/^\[ENTWURF – NICHT VERSENDET\]\s*/i, '')
          .trim();
        if (cleanedAction && cleanedAction.length >= 4) {
          setSplitThema(cleanedAction.slice(0, 110));
        } else if (akte?.thema) {
          setSplitThema(akte.thema);
        }
      }
      return next;
    });
  };

  const handleExecuteSplit = async (akte) => {
    if (!akte?.id) return;
    if (selectedSplitHistIds.length === 0) {
      if (typeof showToast === 'function') {
        showToast('Bitte hake unten in der Tabelle mindestens einen Vorgang zum Auslagern an.', 'warning');
      }
      return;
    }

    const suffixPart = splitNextZeichen.split('-').pop() || 'U01';
    const finalThema =
      String(splitThema || '').trim() ||
      `${akte.thema || 'Ausgelagerter Teilvorgang'} (${suffixPart})`;

    setSplitLoading(true);
    try {
      let splitRes = null;
      if (typeof splitHistorieIntoUnterakte === 'function') {
        splitRes = await splitHistorieIntoUnterakte({
          sourceAkteId: akte.id,
          historieIds: selectedSplitHistIds,
          themaOverride: finalThema,
          aktenzeichenOverride: splitAktenzeichen,
          writeAuditNote: true
        });
      } else {
        const { data, error } = await supabase.rpc('split_historie_into_unterakte', {
          p_source_akte_id: akte.id,
          p_historie_ids: selectedSplitHistIds,
          p_thema: finalThema,
          p_aktenzeichen: String(splitAktenzeichen || '').trim() || null,
          p_write_audit_note: true
        });
        if (error || !data?.ok) {
          throw new Error(error?.message || 'Auslagerung in Unterakte fehlgeschlagen.');
        }
        splitRes = data;
        if (typeof ladeDaten === 'function') {
          await ladeDaten();
        }
        if (typeof showToast === 'function') {
          showToast(
            `${selectedSplitHistIds.length} Vorgänge in Unterakte [${data.new_unser_zeichen || splitNextZeichen}] ausgelagert!`,
            'success'
          );
        }
      }

      if (splitRes?.ok) {
        setSplitSourceAkteId(null);
        setSelectedSplitHistIds([]);
        setSplitThema('');
        if (splitRes.new_akte_id && !aufgeklappteAkten.includes(splitRes.new_akte_id) && typeof toggleAkte === 'function') {
          toggleAkte(splitRes.new_akte_id);
        }
      }
    } catch (err) {
      if (typeof showToast === 'function') {
        showToast('Auslagerung fehlgeschlagen: ' + (err?.message || err), 'error');
      }
    } finally {
      setSplitLoading(false);
    }
  };

  return (
    <>
      {/* CSS FÜR HOVER-KARTEN IN DER LISTE */}
      <style>{`
        .tooltip-container:hover .tooltip-content { display: block !important; }
      `}</style>

      <div
        onClick={() => typeof setIsAktenListeOpen === 'function' && setIsAktenListeOpen(!isAktenListeOpen)}
        style={{
          background: theme.cardBg,
          border: `1px solid ${theme.border}`,
          borderRadius: '12px',
          padding: '14px 20px',
          marginTop: '6px',
          marginBottom: isAktenListeOpen ? '14px' : '0',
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
        <h2 style={{ margin: '0', color: theme.textMain, display: 'flex', alignItems: 'center', gap: '10px', fontSize: '17px', fontWeight: 800 }}>
          <Icon name="folder" size={20} style={{ color: theme.accent }} />
          <span>Akten-Übersicht ({gefilterteAkten.length})</span>
        </h2>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          {isAktenListeOpen && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setZeigeErledigte(!zeigeErledigte);
              }}
              style={{
                background: zeigeErledigte ? orangeAccent : theme.accent,
                color: zeigeErledigte ? '#FFFFFF' : btnTextColor,
                border: 'none',
                borderRadius: '6px',
                padding: '6px 12px',
                fontSize: '12px',
                cursor: 'pointer',
                fontWeight: 'bold',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Icon name="folder" size={14} /> {zeigeErledigte ? 'Erledigte ausblenden' : 'Erledigte einblenden'}
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (typeof setIsAktenListeOpen === 'function') {
                setIsAktenListeOpen(!isAktenListeOpen);
              }
            }}
            style={{
              background: isAktenListeOpen ? theme.accent : 'transparent',
              color: isAktenListeOpen ? btnTextColor : theme.accent,
              border: `1px solid ${theme.accent}`,
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 'bold',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.2s ease'
            }}
          >
            <span>{isAktenListeOpen ? 'Zuklappen' : 'Anzeigen'}</span>
            <Icon name={isAktenListeOpen ? 'down' : 'right'} size={16} />
          </button>
        </div>
      </div>

      {/* AKTEN-ÜBERSICHT WRAPPER (NUR GEÖFFNET, WENN AKTIV AUFGEKLAPPT) */}
      {isAktenListeOpen && (
      <div style={{ borderRadius: '12px', border: `1px solid ${theme.border}`, overflow: 'hidden', textAlign: 'left', background: theme.cardBg, width: '100%', boxSizing: 'border-box' }}>

        {/* DESKTOP HEADER - EXAKTE 1:1 KOPIE DER ZEILE FÜR PERFEKTE BÜNDIGKEIT */}
        <div className="akten-row-wrapper desktop-only" style={{ background: theme.inputBg, borderBottom: `1px solid ${theme.border}`, color: theme.textMuted, cursor: 'default' }}>

          {/* 1. LINKER RAHMEN: CHEVRON PLATZHALTER (Mit Zwangs-Breite) */}
          <div className="desktop-only" style={{ width: '30px', minWidth: '30px', flexShrink: 0, display: 'flex', justifyContent: 'center', opacity: 0.4 }}>
            <Icon name="right" size={20} />
          </div>

          {/* 2. FELDER CONTAINER GRID */}
          <div style={{ flex: '1 1 100%', minWidth: 0, boxSizing: 'border-box' }}>
            <div className="akten-desktop-grid">

              <div className="akten-field-box desktop-only">
                <div style={{ ...inlineInputStyle, border: 'none', background: 'transparent', padding: '2px', margin: 0, fontSize: '11px', fontWeight: 'bold', textTransform: 'uppercase', color: theme.textMuted, width: '100%', boxSizing: 'border-box' }}>
                  Unser Zeichen
                </div>
              </div>

              <div className="akten-field-box">
                <div style={{ ...inlineInputStyle, border: 'none', background: 'transparent', padding: '2px', margin: 0, fontSize: '11px', fontWeight: 'bold', textTransform: 'uppercase', color: theme.textMuted, width: '100%', boxSizing: 'border-box' }}>
                  Gegner
                </div>
              </div>

              <div className="akten-field-box">
                <div style={{ ...inlineInputStyle, border: 'none', background: 'transparent', padding: '2px', margin: 0, fontSize: '11px', fontWeight: 'bold', textTransform: 'uppercase', color: theme.textMuted, width: '100%', boxSizing: 'border-box' }}>
                  Gegenstand
                </div>
              </div>

              <div className="akten-field-box">
                <div style={{ ...inlineInputStyle, border: 'none', background: 'transparent', padding: '2px', margin: 0, fontSize: '11px', fontWeight: 'bold', textTransform: 'uppercase', color: theme.textMuted, width: '100%', boxSizing: 'border-box' }}>
                  Ansprechpartner
                </div>
              </div>

              <div className="akten-field-box">
                <div style={{ ...inlineInputStyle, border: 'none', background: 'transparent', padding: '2px', margin: 0, fontSize: '11px', fontWeight: 'bold', textTransform: 'uppercase', color: theme.textMuted, width: '100%', boxSizing: 'border-box' }}>
                  Aktenzeichen
                </div>
              </div>

            </div>
          </div>

          {/* 3. RECHTE SPALTE 1: STATUS PLATZHALTER (Mit Zwangs-Breite) */}
          <div className="desktop-only" style={{ width: '80px', minWidth: '80px', flexShrink: 0, textAlign: 'center' }}>
            <div style={{ padding: '4px', fontSize: '11px', fontWeight: 'bold', textTransform: 'uppercase' }}>
              Status
            </div>
          </div>

          {/* 4. RECHTER RAHMEN: SCHLOSS PLATZHALTER (Mit Zwangs-Breite) */}
          <div className="desktop-only" style={{ width: '30px', minWidth: '30px', flexShrink: 0, display: 'flex', justifyContent: 'center', alignItems: 'center', opacity: 0.4 }}>
            <Icon name="lock" size={18} />
          </div>

        </div>

        {/* AKTEN EINTRÄGE */}
        {gefilterteAkten.map((akte) => {
          const isExpanded = aufgeklappteAkten.includes(akte.id);
          const istFokussiert = (fokussierteAkteId === akte.id);
          const istErledigt = akte.status === 'Erledigt';
          const isShowcase = Boolean(akte.is_demo_showcase);
          const isSubakte = isUnterakteEntry(akte);
          const effectiveAkteLocked = Boolean(akte.is_locked || isShowcase);
          const vorgaengeCount = Array.isArray(akte.akten_historie) ? akte.akten_historie.length : 0;
          const isSplitActive = String(splitSourceAkteId) === String(akte.id);
          const selectableHistIds = (akte.akten_historie || [])
            .filter((h) => h?.id && !h.is_locked)
            .map((h) => String(h.id));

          // Farbliche Hervorhebung im 3-Farben-System
          const rowBackground = istFokussiert
            ? softBlueBg
            : istErledigt
              ? orangeSoftBg
              : 'transparent';

          const rowBorderLeft = istFokussiert
            ? `6px solid ${theme.accent}`
            : istErledigt
              ? `6px solid ${orangeAccent}`
              : isSubakte
                ? `6px solid ${primaryBlue}`
                : isShowcase
                  ? `6px solid ${orangeAccent}`
                  : '6px solid transparent';

          return (
            <div
              id={`akte-karte-${akte.id}`}
              key={akte.id}
              style={{
                borderBottom: `1px solid ${istErledigt ? 'rgba(194, 65, 12, 0.32)' : theme.border}`,
                background: rowBackground,
                borderLeft: rowBorderLeft,
                transition: 'all 0.3s ease',
                width: '100%',
                boxSizing: 'border-box'
              }}
            >

              <div className="akten-row-wrapper" onClick={() => toggleAkte(akte.id)}>

                {/* 1. LINKER RAHMEN: DESKTOP CHEVRON (Mit Zwangs-Breite) */}
                <div className="desktop-only" style={{ width: '30px', minWidth: '30px', flexShrink: 0, display: 'flex', justifyContent: 'center', color: istFokussiert ? theme.accent : (istErledigt ? orangeAccent : theme.textMuted) }}>
                  <Icon name={isExpanded ? 'down' : 'right'} size={20} />
                </div>

                {/* 2. MOBILER KOPF */}
                <div className="mobile-only" style={{ width: '100%' }}>
                  <div className="akten-mobile-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <div style={{ width: '24px', color: istFokussiert ? theme.accent : (istErledigt ? orangeAccent : theme.textMuted) }}>
                        <Icon name={isExpanded ? 'down' : 'right'} size={20} />
                      </div>
                      <strong style={{ color: istErledigt ? orangeAccent : theme.accent, fontSize: '14px' }}>
                        {isSubakte ? '↳ ' : ''}[{akte.unser_zeichen || '---'}]
                      </strong>
                      {isSubakte && (
                        <span style={{ background: softBlueBg, border: `1px solid ${accentBlue}`, color: accentBlue, padding: '1px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 'bold', textTransform: 'uppercase' }}>
                          Unterakte
                        </span>
                      )}
                      {isShowcase && (
                        <span style={{ border: `1px solid ${orangeAccent}`, color: orangeAccent, padding: '1px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 'bold', textTransform: 'uppercase' }}>
                          MUSTER
                        </span>
                      )}
                      {istErledigt && (
                        <span style={{ background: orangeAccent, color: '#FFFFFF', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 'bold', textTransform: 'uppercase' }}>
                          ✓ Erledigt
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
                      <select
                        value={akte.status || 'Offen'}
                        disabled={isShowcase}
                        onChange={(e) => { if (!isShowcase && e.target.value !== akte.status) toggleAkteStatus(akte.id, akte.status); }}
                        style={{ background: istErledigt ? orangeAccent : theme.accent, color: istErledigt ? '#FFFFFF' : btnTextColor, border: 'none', padding: '4px 6px', borderRadius: '6px', fontSize: '11px', fontWeight: 'bold', cursor: isShowcase ? 'not-allowed' : 'pointer', opacity: isShowcase ? 0.75 : 1, outline: 'none', textAlign: 'center' }}
                      >
                        <option value="Offen">Offen</option>
                        <option value="Erledigt">Erledigt</option>
                      </select>
                      <button
                        disabled={isShowcase}
                        onClick={() => { if (!isShowcase) handleAkteStammdatenEdit(akte.id, 'is_locked', !akte.is_locked); }}
                        style={{ background: 'transparent', border: 'none', color: effectiveAkteLocked ? theme.warningBorder : theme.textMuted, cursor: isShowcase ? 'not-allowed' : 'pointer', padding: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                        title={isShowcase ? 'Musterakte ist dauerhaft schreibgeschützt' : (effectiveAkteLocked ? 'Akte entsperren' : 'Akte versiegeln (Read-Only)')}
                      >
                        <Icon name={effectiveAkteLocked ? "lock" : "unlock"} size={18} />
                      </button>
                    </div>
                  </div>
                </div>

                {/* 3. FELDER CONTAINER (Mitte - Identisch zum Header) */}
                <div style={{ flex: '1 1 100%', minWidth: 0, boxSizing: 'border-box' }}>
                  <div className="akten-desktop-grid">

                    <div className="akten-field-box desktop-only" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {isSubakte && (
                        <span
                          title="Eigenständige Unterakte (verknüpft mit Stammakte)"
                          style={{ color: accentBlue, fontWeight: 900, fontSize: '13px', flexShrink: 0 }}
                        >
                          ↳
                        </span>
                      )}
                      <input
                        type="text"
                        defaultValue={akte.unser_zeichen || ''}
                        onBlur={(e) => { if (!effectiveAkteLocked && e.target.value !== (akte.unser_zeichen || '')) handleAkteStammdatenEdit(akte.id, 'unser_zeichen', e.target.value); }}
                        onClick={(e) => e.stopPropagation()}
                        placeholder="Unser Zeichen"
                        disabled={effectiveAkteLocked}
                        style={{ ...inlineInputStyle, width: '100%', boxSizing: 'border-box', margin: 0, padding: '2px', border: 'none', background: 'transparent', outline: 'none', color: istErledigt ? orangeAccent : theme.accent, fontSize: '14px', fontWeight: 'bold', cursor: effectiveAkteLocked ? 'not-allowed' : 'text' }}
                      />
                      {isSubakte && (
                        <span style={{ background: softBlueBg, border: `1px solid ${accentBlue}`, color: accentBlue, padding: '1px 5px', borderRadius: '4px', fontSize: '9.5px', fontWeight: 'bold', textTransform: 'uppercase', whiteSpace: 'nowrap', flexShrink: 0 }}>
                          Unterakte
                        </span>
                      )}
                      {isShowcase && (
                        <span style={{ border: `1px solid ${orangeAccent}`, color: orangeAccent, padding: '1px 5px', borderRadius: '4px', fontSize: '9.5px', fontWeight: 'bold', textTransform: 'uppercase', whiteSpace: 'nowrap', flexShrink: 0 }}>
                          MUSTER
                        </span>
                      )}
                      {istErledigt && (
                        <span style={{ background: orangeAccent, color: '#FFFFFF', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 'bold', textTransform: 'uppercase', whiteSpace: 'nowrap', flexShrink: 0 }}>
                          ✓ Erledigt
                        </span>
                      )}
                    </div>

                    {/* GEGNER FELD + HOVER TOOLTIP */}
                    <div className={`akten-field-box ${effectiveAkteLocked ? "tooltip-container" : ""}`} style={{ position: 'relative' }}>
                      <input
                        type="text"
                        defaultValue={akte.gegner_name || ''}
                        onBlur={(e) => { if (!effectiveAkteLocked && e.target.value !== (akte.gegner_name || '')) handleAkteStammdatenEdit(akte.id, 'gegner_name', e.target.value); }}
                        onClick={(e) => e.stopPropagation()}
                        placeholder="Gegner"
                        disabled={effectiveAkteLocked}
                        style={{ ...inlineInputStyle, width: '100%', boxSizing: 'border-box', margin: 0, padding: '2px', border: 'none', background: 'transparent', outline: 'none', color: istErledigt ? orangeAccent : theme.textMain, fontSize: '15px', fontWeight: 'bold', cursor: effectiveAkteLocked ? 'help' : 'text' }}
                      />
                      {effectiveAkteLocked && (
                        <div className="tooltip-content" style={{ display: 'none', position: 'absolute', top: '100%', left: 0, background: theme.cardBg, border: `1px solid ${theme.border}`, padding: '15px', borderRadius: '8px', zIndex: 9999, width: '280px', boxShadow: '0 5px 15px rgba(0,0,0,0.5)', fontSize: '13px', color: theme.textMain, cursor: 'default' }} onClick={(e) => e.stopPropagation()}>
                          <strong style={{ display: 'block', marginBottom: '10px', color: theme.accent, fontSize: '14px' }}>{akte.gegner_name || 'Unbekannt'}</strong>
                          <div style={{ marginBottom: '6px' }}>AP: {akte.gegner_ansprechpartner || '-'}</div>
                          <div style={{ marginBottom: '6px' }}>Tel: {akte.gegner_telefon || '-'}</div>
                          <div>E-Mail: {akte.gegner_email || '-'}</div>
                        </div>
                      )}
                    </div>

                    <div className="akten-field-box">
                      <input
                        type="text"
                        defaultValue={akte.thema || ''}
                        onBlur={(e) => { if (!effectiveAkteLocked && e.target.value !== (akte.thema || '')) handleAkteStammdatenEdit(akte.id, 'thema', e.target.value); }}
                        onClick={(e) => e.stopPropagation()}
                        placeholder="Gegenstand"
                        disabled={effectiveAkteLocked}
                        style={{ ...inlineInputStyle, width: '100%', boxSizing: 'border-box', margin: 0, padding: '2px', border: 'none', background: 'transparent', outline: 'none', color: istErledigt ? orangeAccent : theme.textMain, fontSize: '14px', cursor: effectiveAkteLocked ? 'not-allowed' : 'text' }}
                      />
                    </div>

                    <div className="akten-field-box">
                      <input
                        type="text"
                        defaultValue={akte.gegner_ansprechpartner || ''}
                        onBlur={(e) => { if (!effectiveAkteLocked && e.target.value !== (akte.gegner_ansprechpartner || '')) handleAkteStammdatenEdit(akte.id, 'gegner_ansprechpartner', e.target.value); }}
                        onClick={(e) => e.stopPropagation()}
                        placeholder="Ansprechpartner"
                        disabled={effectiveAkteLocked}
                        style={{ ...inlineInputStyle, width: '100%', boxSizing: 'border-box', margin: 0, padding: '2px', border: 'none', background: 'transparent', outline: 'none', color: theme.textMuted, fontSize: '13px', cursor: effectiveAkteLocked ? 'not-allowed' : 'text' }}
                      />
                    </div>

                    <div className="akten-field-box">
                      <input
                        type="text"
                        defaultValue={akte.aktenzeichen || ''}
                        onBlur={(e) => { if (!effectiveAkteLocked && e.target.value !== (akte.aktenzeichen || '')) handleAkteStammdatenEdit(akte.id, 'aktenzeichen', e.target.value); }}
                        onClick={(e) => e.stopPropagation()}
                        placeholder="Aktenzeichen"
                        disabled={effectiveAkteLocked}
                        style={{ ...inlineInputStyle, width: '100%', boxSizing: 'border-box', margin: 0, padding: '2px', border: 'none', background: 'transparent', outline: 'none', color: theme.textMuted, fontSize: '13px', cursor: effectiveAkteLocked ? 'not-allowed' : 'text' }}
                      />
                    </div>

                  </div>
                </div>

                {/* 4. RECHTE SPALTE 1: STATUS DROPDOWN (Mit Zwangs-Breite) */}
                <div className="desktop-only" style={{ width: '80px', minWidth: '80px', flexShrink: 0, textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                  <select
                    value={akte.status || 'Offen'}
                    disabled={isShowcase}
                    onChange={(e) => { if (!isShowcase && e.target.value !== akte.status) toggleAkteStatus(akte.id, akte.status); }}
                    style={{ background: istErledigt ? orangeAccent : theme.accent, color: istErledigt ? '#FFFFFF' : btnTextColor, border: 'none', padding: '4px', borderRadius: '6px', fontSize: '11px', fontWeight: 'bold', cursor: isShowcase ? 'not-allowed' : 'pointer', opacity: isShowcase ? 0.75 : 1, outline: 'none', width: '100%', textAlign: 'center' }}
                  >
                    <option value="Offen">Offen</option>
                    <option value="Erledigt">Erledigt</option>
                  </select>
                </div>

                {/* 5. RECHTER RAHMEN: SCHLOSS ICON (Mit Zwangs-Breite) */}
                <div className="desktop-only" style={{ width: '30px', minWidth: '30px', flexShrink: 0, display: 'flex', justifyContent: 'center', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
                  <button
                    disabled={isShowcase}
                    onClick={() => { if (!isShowcase) handleAkteStammdatenEdit(akte.id, 'is_locked', !akte.is_locked); }}
                    style={{ background: 'transparent', border: 'none', color: effectiveAkteLocked ? theme.warningBorder : theme.textMuted, cursor: isShowcase ? 'not-allowed' : 'pointer', padding: '0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    title={isShowcase ? 'Musterakte ist dauerhaft schreibgeschützt (Read-Only)' : (effectiveAkteLocked ? 'Akte entsperren' : 'Akte versiegeln (Read-Only)')}
                  >
                    <Icon name={effectiveAkteLocked ? "lock" : "unlock"} size={18} />
                  </button>
                </div>

              </div>

              {/* AUFGEKLAPPTER BEREICH */}
              {isExpanded && (
                <div style={{ background: theme.inputBg, padding: '15px', borderTop: `1px solid ${theme.border}`, width: '100%', boxSizing: 'border-box' }}>

                  {/* AKTIONSMENÜ */}
                  <div className="akten-actions-bar" style={{ background: theme.cardBg, border: `1px solid ${istErledigt ? orangeAccent : (isShowcase ? orangeAccent : theme.border)}` }}>
                    <div style={{ fontSize: '13px', color: isShowcase ? orangeAccent : (istErledigt ? orangeAccent : theme.textMain), fontWeight: 'bold' }}>
                      {isShowcase
                        ? 'Musterakte (Dauerhaft schreibgeschützt – Fallakte & War-Room einsehbar)'
                        : istErledigt
                          ? 'Aktions-Menü (Akte ist als ERLEDIGT archiviert & versiegelt)'
                          : 'Aktions-Menü'}
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%', maxWidth: '980px', justifyContent: 'flex-end' }}>
                      {typeof onOpenFallakte === 'function' && (
                        <button
                          type="button"
                          onClick={() => onOpenFallakte(akte.id)}
                          style={{
                            background: theme.accent,
                            color: btnTextColor,
                            border: 'none',
                            padding: '6px 13px',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '12px',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}
                          title="Durchgängige chronologische Fallakte (Ablaufplan, Bezüge & alle Schreiben) öffnen"
                        >
                          <Icon name="cabinet" size={14} /> Fallakte ({vorgaengeCount})
                        </button>
                      )}

                      {/* STUFE 1.2f: NEUE LEERE UNTERAKTE (-U01) FÜR DIESEN GEGNER STARTEN */}
                      {!isShowcase && typeof onStartNewUnterakte === 'function' && (
                        <button
                          type="button"
                          onClick={() => onStartNewUnterakte(akte)}
                          style={{
                            background: softBlueBg,
                            color: accentBlue,
                            border: `1px solid ${accentBlue}`,
                            padding: '6px 12px',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '12px',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}
                          title="Neuen Sachverhalt bei demselben Kontakt als verknüpfte Unterakte (-U01) mit eigenen Fristen anlegen"
                        >
                          <Icon name="folder" size={14} /> + Unterakte (-Uxx)
                        </button>
                      )}

                      {/* STUFE 1.2f: VORGÄNGE DIREKT AUS DER TABELLE IN UNTERAKTE (-U01) AUSLAGERN */}
                      {!isShowcase && !effectiveAkteLocked && vorgaengeCount >= 2 && (
                        <button
                          type="button"
                          onClick={() => handleToggleSplitMode(akte)}
                          style={{
                            background: isSplitActive
                              ? orangeAccent
                              : vorgaengeCount >= 12
                                ? orangeSoftBg
                                : 'transparent',
                            color: isSplitActive
                              ? '#FFFFFF'
                              : vorgaengeCount >= 12
                                ? orangeAccent
                                : accentBlue,
                            border: `1px solid ${isSplitActive || vorgaengeCount >= 12 ? orangeAccent : accentBlue}`,
                            padding: '6px 12px',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '12px',
                            fontWeight: 800,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}
                          title="Einzelne Vorgänge in der Tabelle unten anhaken und in eine eigene Unterakte (-U01) abspalten"
                        >
                          <Icon name="cabinet" size={14} />
                          <span>
                            {isSplitActive ? 'Auslagerung schließen' : 'Vorgänge in Unterakte (-Uxx) auslagern'}
                          </span>
                        </button>
                      )}

                      {!isShowcase && akte.status === 'Erledigt' && (
                        <button type="button" onClick={() => toggleAkteStatus(akte.id, akte.status)} style={{ background: primaryBlue, color: '#ffffff', border: 'none', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}><Icon name="folder" size={14} /> Akte wiedereröffnen (Reaktivieren)</button>
                      )}
                      {!isShowcase && (
                        <button type="button" onClick={() => loescheAkte(akte.id)} style={{ background: 'transparent', color: theme.warningBorder, border: `1px solid ${theme.warningBorder}`, padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}><Icon name="trash" size={14} /> Akte löschen</button>
                      )}
                      <button type="button" onClick={() => druckeAkte(akte)} style={{ background: 'transparent', color: theme.accent, border: `1px solid ${theme.accent}`, padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}><Icon name="print" size={14} /> Kurz-Auszug drucken</button>

                      {!isShowcase && (
                        mergeSourceId === akte.id ? (
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%' }}>
                            <select value={mergeTargetId} onChange={(e) => setMergeTargetId(e.target.value)} style={{ ...inputStyle, padding: '6px 10px', fontSize: '12px', flex: '1 1 auto' }}>
                              <option value="">-- Ziel-Akte wählen --</option>
                              {sortedAktenForDropdown.filter(a => a.id !== akte.id && !a.is_demo_showcase).map(a => (<option key={a.id} value={a.id}>{getAkteDropdownText(a)}</option>))}
                            </select>
                            <button type="button" onClick={() => mergeAkte(akte.id)} style={{ background: theme.accent, color: btnTextColor, border: 'none', padding: '6px 12px', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}>Merge bestätigen</button>
                            <button type="button" onClick={() => { setMergeSourceId(null); setMergeTargetId(''); }} style={{ background: 'transparent', color: theme.textMain, border: `1px solid ${theme.border}`, padding: '6px 12px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}>Abbrechen</button>
                          </div>
                        ) : (
                          <button type="button" onClick={() => { setSplitSourceAkteId(null); setMergeSourceId(akte.id); }} style={{ background: 'transparent', color: theme.accent, border: `1px dashed ${theme.accent}`, padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}><Icon name="link" size={14} /> In Sammelakte verschieben (Merge)</button>
                        )
                      )}
                    </div>
                  </div>

                  {/* STUFE 1.2f: AUSLAGERUNGS-LEISTE DIREKT ÜBER DER VORGANGSTABELLE */}
                  {isSplitActive && !isShowcase && (
                    <div
                      style={{
                        marginBottom: '12px',
                        padding: '14px 16px',
                        borderRadius: '10px',
                        background: orangeSoftBg,
                        border: `1.5px solid ${orangeAccent}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '12px'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                        <div>
                          <strong style={{ fontSize: '13.5px', color: orangeAccent, display: 'block' }}>
                            Vorgänge aus [{akte.unser_zeichen || 'Akte'}] in neue Unterakte [{splitNextZeichen}] abspalten
                          </strong>
                          <span style={{ fontSize: '12px', color: theme.textMuted }}>
                            Hake unten in der Tabelle die zusammengehörigen Vorgänge (z. B. eines Streitgegenstands oder Veranlagungsjahres) an. Dokumente, Chunks &amp; Fristen ziehen verlustfrei mit um.
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {selectedSplitHistIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSelectedSplitHistIds([])}
                              style={{
                                background: theme.cardBg,
                                color: theme.textMain,
                                border: `1px solid ${theme.border}`,
                                borderRadius: '6px',
                                padding: '5px 10px',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer'
                              }}
                            >
                              Auswahl leeren
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSplitSourceAkteId(null);
                              setSelectedSplitHistIds([]);
                            }}
                            style={{
                              background: theme.cardBg,
                              color: theme.textMuted,
                              border: `1px solid ${theme.border}`,
                              borderRadius: '6px',
                              padding: '5px 10px',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              cursor: 'pointer'
                            }}
                          >
                            ✕ Abbrechen
                          </button>
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: '10px', alignItems: 'end' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: theme.textMuted, marginBottom: '4px' }}>
                            Neues Unterakten-Zeichen
                          </label>
                          <input
                            type="text"
                            value={splitNextZeichen}
                            readOnly
                            style={{ ...inputStyle, padding: '8px 10px', fontSize: '13px', fontWeight: 800, background: theme.cardBg }}
                          />
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: theme.textMuted, marginBottom: '4px' }}>
                            Gegenstand (Thema) der Unterakte*
                          </label>
                          <input
                            type="text"
                            value={splitThema}
                            onChange={(e) => setSplitThema(e.target.value)}
                            placeholder="z.B. Gewerbesteuer-Verspätungszuschlag 2024"
                            style={{ ...inputStyle, padding: '8px 10px', fontSize: '13px', background: theme.cardBg }}
                          />
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: theme.textMuted, marginBottom: '4px' }}>
                            Aktenzeichen Gegenseite (optional)
                          </label>
                          <input
                            type="text"
                            value={splitAktenzeichen}
                            onChange={(e) => setSplitAktenzeichen(e.target.value)}
                            placeholder={akte.aktenzeichen || 'Aktenzeichen / Steuernr.'}
                            style={{ ...inputStyle, padding: '8px 10px', fontSize: '13px', background: theme.cardBg }}
                          />
                        </div>
                        <div>
                          <button
                            type="button"
                            disabled={splitLoading || selectedSplitHistIds.length === 0}
                            onClick={() => handleExecuteSplit(akte)}
                            style={{
                              width: '100%',
                              minHeight: '38px',
                              background: primaryBlue,
                              color: '#FFFFFF',
                              border: 'none',
                              borderRadius: '6px',
                              padding: '8px 14px',
                              fontSize: '12.5px',
                              fontWeight: 800,
                              cursor: splitLoading || selectedSplitHistIds.length === 0 ? 'not-allowed' : 'pointer',
                              opacity: splitLoading || selectedSplitHistIds.length === 0 ? 0.55 : 1
                            }}
                          >
                            {splitLoading
                              ? 'Lagere aus...'
                              : `Ausgewählte (${selectedSplitHistIds.length}/${selectableHistIds.length}) in [${splitNextZeichen}] auslagern`}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* HISTORIEN-VORGÄNGE (DESKTOP: TABELLE / MOBIL: CARDS) */}
                  <div style={{ width: '100%', boxSizing: 'border-box' }}>
                    <table className="hist-desktop-table" style={{ background: theme.cardBg }}>
                      <thead>
                        <tr style={{ background: theme.border, color: theme.textMain }}>
                          {isSplitActive && (
                            <th style={{ padding: '10px 8px', textAlign: 'center', width: '44px' }}>Ausw.</th>
                          )}
                          <th style={{ padding: '10px', textAlign: 'left', width: '110px' }}>Typ</th>
                          <th style={{ padding: '10px', textAlign: 'left', width: '130px' }}>Datum</th>
                          <th style={{ padding: '10px', textAlign: 'left', width: '230px' }}>Aktion</th>
                          <th style={{ padding: '10px', textAlign: 'left', width: '160px' }}>Frist / WV</th>
                          <th style={{ padding: '10px', textAlign: 'left' }}>Dokumente</th>
                          <th style={{ padding: '10px', textAlign: 'center', width: '110px' }}>Aktionen</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(akte.akten_historie || []).map((hist) => {
                          const istHervorgehoben = fokussierterHistId === hist.id;
                          const isHistLocked = Boolean(hist.is_locked || isShowcase);
                          const isCheckedForSplit =
                            isSplitActive && selectedSplitHistIds.includes(String(hist.id));
                          const sichtbareDokumentUrls = hist.dokument_url
                            ? hist.dokument_url
                                .split(',')
                                .map((u) => u.trim())
                                .filter((u) => u !== '' && !u.toLowerCase().split('?')[0].split('#')[0].endsWith('.md'))
                            : [];

                          return (
                            <tr
                              id={`hist-zeile-${hist.id}`}
                              key={hist.id}
                              style={{
                                borderBottom: `1px solid ${theme.border}`,
                                background: isCheckedForSplit
                                  ? softBlueBg
                                  : istHervorgehoben
                                    ? softBlueBg
                                    : 'transparent',
                                transition: 'background 0.3s ease'
                              }}
                            >

                              {/* MOBILER KOPF (NUR MOBIL) */}
                              <td className="mobile-only">
                                <div className="hist-mobile-header-row">
                                  {isSplitActive && (
                                    <input
                                      type="checkbox"
                                      checked={isCheckedForSplit}
                                      disabled={isHistLocked}
                                      onChange={() => handleToggleHistCheckbox(hist, akte)}
                                      style={{ width: '17px', height: '17px', accentColor: primaryBlue, cursor: isHistLocked ? 'not-allowed' : 'pointer', flexShrink: 0 }}
                                      title="Diesen Vorgang für die Unterakte (-Uxx) auswählen"
                                    />
                                  )}
                                  <select
                                    defaultValue={hist.typ || ''}
                                    onChange={(e) => { if (!isHistLocked && e.target.value !== (hist.typ || '')) handleInlineEdit(hist.id, 'typ', e.target.value); }}
                                    className="hist-typ-select"
                                    disabled={isHistLocked}
                                    style={{ width: 'auto', flex: '1 1 auto', cursor: isHistLocked ? 'not-allowed' : 'pointer' }}
                                  >
                                    <option value="Eingang">Eingang</option>
                                    <option value="Ausgang">Ausgang</option>
                                    <option value="Intern">Intern</option>
                                  </select>
                                  <input
                                    type="date"
                                    defaultValue={hist.datum || ''}
                                    onBlur={(e) => { if (!isHistLocked && e.target.value !== (hist.datum || '')) handleInlineEdit(hist.id, 'datum', e.target.value); }}
                                    disabled={isHistLocked}
                                    style={{ ...inlineInputStyle, width: 'auto', flex: '1 1 auto', cursor: isHistLocked ? 'not-allowed' : 'text' }}
                                  />
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <button type="button" onClick={() => ladeVorgangInMaske(akte, hist)} style={{ background: theme.accent, color: btnTextColor, border: 'none', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }}>Laden</button>
                                    <button
                                      type="button"
                                      disabled={isShowcase}
                                      onClick={() => { if (!isShowcase) handleInlineEdit(hist.id, 'is_locked', !isHistLocked); }}
                                      style={{ background: 'transparent', border: 'none', color: isHistLocked ? theme.warningBorder : theme.textMuted, cursor: isShowcase ? 'not-allowed' : 'pointer', padding: '4px' }}
                                      title={isShowcase ? "Muster-Vorgang ist schreibgeschützt" : (isHistLocked ? "Vorgang entsperren" : "Vorgang verschließen")}
                                    >
                                      <Icon name={isHistLocked ? "lock" : "unlock"} size={16} />
                                    </button>
                                    {!isHistLocked && !isShowcase && (
                                      <button type="button" onClick={() => loescheHistorieEintrag(hist.id)} style={{ background: 'transparent', border: 'none', color: theme.warningBorder, cursor: 'pointer', padding: '4px' }}>
                                        <Icon name="trash" size={16} />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </td>

                              {/* DESKTOP AUSWAHL-CHECKBOX FÜR VORGANGS-AUSLAGERUNG IN UNTERAKTE */}
                              {isSplitActive && (
                                <td
                                  style={{ padding: '8px 6px', textAlign: 'center' }}
                                  className="desktop-only"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isCheckedForSplit}
                                    disabled={isHistLocked}
                                    onChange={() => handleToggleHistCheckbox(hist, akte)}
                                    style={{ width: '16px', height: '16px', accentColor: primaryBlue, cursor: isHistLocked ? 'not-allowed' : 'pointer' }}
                                    title={isHistLocked ? 'Versiegelter Vorgang zuerst entsperren' : 'Diesen Vorgang in Unterakte (-Uxx) auslagern'}
                                  />
                                </td>
                              )}

                              {/* DESKTOP SPALTE 1: TYP */}
                              <td style={{ padding: '8px 10px' }} className="desktop-only">
                                <select
                                  defaultValue={hist.typ || ''}
                                  onChange={(e) => { if (!isHistLocked && e.target.value !== (hist.typ || '')) handleInlineEdit(hist.id, 'typ', e.target.value); }}
                                  className="hist-typ-select"
                                  disabled={isHistLocked}
                                  style={{ cursor: isHistLocked ? 'not-allowed' : 'pointer', opacity: isHistLocked ? 0.8 : 1 }}
                                >
                                  <option value="Eingang">Eingang</option>
                                  <option value="Ausgang">Ausgang</option>
                                  <option value="Intern">Intern</option>
                                </select>
                              </td>

                              {/* DESKTOP SPALTE 2: DATUM */}
                              <td style={{ padding: '8px 10px' }} className="desktop-only">
                                <input
                                  type="date"
                                  defaultValue={hist.datum || ''}
                                  onBlur={(e) => { if (!isHistLocked && e.target.value !== (hist.datum || '')) handleInlineEdit(hist.id, 'datum', e.target.value); }}
                                  disabled={isHistLocked}
                                  style={{ ...inlineInputStyle, cursor: isHistLocked ? 'not-allowed' : 'text' }}
                                />
                              </td>

                              {/* AKTION */}
                              <td style={{ padding: '8px 10px' }}>
                                <input
                                  type="text"
                                  defaultValue={hist.aktion || ''}
                                  onBlur={(e) => { if (!isHistLocked && e.target.value !== (hist.aktion || '')) handleInlineEdit(hist.id, 'aktion', e.target.value); }}
                                  disabled={isHistLocked}
                                  style={{ ...inlineInputStyle, cursor: isHistLocked ? 'not-allowed' : 'text' }}
                                  placeholder="Ohne Aktion"
                                />
                              </td>

                              {/* FRIST / WV */}
                              <td style={{ padding: '8px 10px' }}>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <span style={{ fontSize: '11px', color: theme.textMuted, width: '30px' }}>Frist:</span>
                                    <input
                                      type="date"
                                      key={`frist-${hist.frist_extern}`}
                                      defaultValue={hist.frist_extern || ''}
                                      onBlur={(e) => { if (!isHistLocked && e.target.value !== (hist.frist_extern || '')) handleInlineEdit(hist.id, 'frist_extern', e.target.value); }}
                                      disabled={isHistLocked}
                                      style={{ ...inlineInputStyle, padding: '2px', borderBottom: 'none', cursor: isHistLocked ? 'not-allowed' : 'text' }}
                                      title="Frist setzen (löscht automatisch WV)"
                                    />
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    <span style={{ fontSize: '11px', color: theme.warningBorder, fontWeight: 'bold', width: '30px' }}>WV:</span>
                                    <input
                                      type="date"
                                      key={`wv-${hist.wiedervorlage}`}
                                      defaultValue={hist.wiedervorlage || ''}
                                      onBlur={(e) => { if (!isHistLocked && e.target.value !== (hist.wiedervorlage || '')) handleInlineEdit(hist.id, 'wiedervorlage', e.target.value); }}
                                      disabled={isHistLocked}
                                      style={{ ...inlineInputStyle, padding: '2px', borderBottom: 'none', cursor: isHistLocked ? 'not-allowed' : 'text' }}
                                      title="WV setzen (löscht automatisch Frist)"
                                    />
                                  </div>
                                </div>
                              </td>

                              {/* DOKUMENTE (NUR PDF / ECHTE ANHÄNGE ANZEIGEN, .MD-ZWILLINGE AUSBLENDEN) */}
                              <td style={{ padding: '8px 10px' }}>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                                  {sichtbareDokumentUrls.map((url, idx) => {
                                    const fileName = extractFilename(url);
                                    return (
                      <div key={idx} onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex', alignItems: 'stretch', background: theme.border, borderRadius: '6px', overflow: 'hidden', border: `1px solid ${theme.border}` }}>
                                        <a href={url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '4px', padding: '4px 8px', fontSize: '11px', color: theme.textMain, background: 'rgba(0,0,0,0.1)' }} title={fileName}><Icon name="file" size={12} /> {fileName.length > 18 ? fileName.substring(0, 15) + '...' : fileName}</a>
                                        {!isHistLocked && !isShowcase && (
                                          <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); loescheDateiAusHistorie(hist.id, hist.dokument_url, url); }} style={{ background: 'transparent', border: 'none', borderLeft: `1px solid ${theme.border}`, padding: '0 6px', cursor: 'pointer', color: theme.textMuted }} title="Datei löschen">
                                            <Icon name="x" size={12} />
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })}
                                  {isShowcase && sichtbareDokumentUrls.length === 0 && (
                                    <span style={{ fontSize: '11px', color: theme.textMuted }}>Text &amp; War-Room über „Fallakte“ oder „Laden“ einsehbar</span>
                                  )}
                                  {!isHistLocked && !isShowcase && (
                                    uploadingHistId === hist.id ? (
                                      <span style={{ fontSize: '11px', color: theme.accent }}><Icon name="file" size={12} /> Upload...</span>
                                    ) : (
                                      <label style={{ cursor: 'pointer', fontSize: '11px', background: 'transparent', padding: '4px 8px', borderRadius: '4px', border: `1px dashed ${theme.textMuted}`, display: 'inline-block', color: theme.textMuted }} title="Datei nachträglich an diesen Vorgang anhängen">
                                        + Datei<input type="file" style={{ display: 'none' }} onChange={(e) => handleNachtragUploadAkte(hist.id, hist.dokument_url, akte.unsere_firma, akte.gegner_name, e)} />
                                      </label>
                                    )
                                  )}
                                </div>
                              </td>

                              {/* DESKTOP SPALTE 6: AKTIONEN (LADEN & SCHLOSS & LÖSCHEN) */}
                              <td style={{ padding: '8px 10px', textAlign: 'center' }} className="desktop-only">
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>

                                  <button type="button" onClick={() => ladeVorgangInMaske(akte, hist)} style={{ background: theme.accent, color: btnTextColor, border: 'none', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }} title="Diesen Vorgang oben in die Maske laden">Laden</button>

                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                    <button
                                      type="button"
                                      disabled={isShowcase}
                                      onClick={() => { if (!isShowcase) handleInlineEdit(hist.id, 'is_locked', !isHistLocked); }}
                                      style={{ background: 'transparent', border: 'none', color: isHistLocked ? theme.warningBorder : theme.textMuted, cursor: isShowcase ? 'not-allowed' : 'pointer', padding: '2px', display: 'flex', justifyContent: 'center' }}
                                      title={isShowcase ? "Muster-Vorgang ist dauerhaft schreibgeschützt" : (isHistLocked ? "Vorgang entsperren" : "Vorgang verschließen (Read-Only)")}
                                    >
                                      <Icon name={isHistLocked ? "lock" : "unlock"} size={14} />
                                    </button>
                                    {!isHistLocked && !isShowcase && (
                                      <button
                                        type="button"
                                        onClick={() => loescheHistorieEintrag(hist.id)}
                                        style={{ background: 'transparent', border: 'none', color: theme.warningBorder, cursor: 'pointer', padding: '2px', display: 'flex', justifyContent: 'center' }}
                                        title="Vorgang löschen"
                                      >
                                        <Icon name="trash" size={14} />
                                      </button>
                                    )}
                                  </div>

                                </div>
                              </td>

                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                </div>
              )}
            </div>
          );
        })}
      </div>
      )}
    </>
  );
}
