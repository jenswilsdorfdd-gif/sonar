import React from 'react';
import Icon from './Icon';
import { extractFilename } from './utils';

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
  setIsAktenListeOpen
}) {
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
                background: zeigeErledigte ? '#f59e0b' : theme.accent,
                color: zeigeErledigte ? '#000000' : btnTextColor,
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
          const effectiveAkteLocked = Boolean(akte.is_locked || isShowcase);
          const vorgaengeCount = Array.isArray(akte.akten_historie) ? akte.akten_historie.length : 0;

          // Farbliche Hervorhebung für erledigte Akten (solange nicht reaktiviert)
          const rowBackground = istFokussiert
            ? (isDarkMode ? 'rgba(0, 229, 255, 0.12)' : '#e0f2fe')
            : istErledigt
              ? (isDarkMode ? 'rgba(245, 158, 11, 0.12)' : '#fef3c7')
              : 'transparent';

          const rowBorderLeft = istFokussiert
            ? `6px solid ${theme.accent}`
            : istErledigt
              ? '6px solid #f59e0b'
              : isShowcase
                ? `6px solid ${theme.wissenAccent || '#a855f7'}`
                : '6px solid transparent';

          return (
            <div
              id={`akte-karte-${akte.id}`}
              key={akte.id}
              style={{
                borderBottom: `1px solid ${istErledigt ? 'rgba(245, 158, 11, 0.35)' : theme.border}`,
                background: rowBackground,
                borderLeft: rowBorderLeft,
                transition: 'all 0.3s ease',
                width: '100%',
                boxSizing: 'border-box'
              }}
            >

              <div className="akten-row-wrapper" onClick={() => toggleAkte(akte.id)}>

                {/* 1. LINKER RAHMEN: DESKTOP CHEVRON (Mit Zwangs-Breite) */}
                <div className="desktop-only" style={{ width: '30px', minWidth: '30px', flexShrink: 0, display: 'flex', justifyContent: 'center', color: istFokussiert ? theme.accent : (istErledigt ? '#f59e0b' : theme.textMuted) }}>
                  <Icon name={isExpanded ? 'down' : 'right'} size={20} />
                </div>

                {/* 2. MOBILER KOPF */}
                <div className="mobile-only" style={{ width: '100%' }}>
                  <div className="akten-mobile-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <div style={{ width: '24px', color: istFokussiert ? theme.accent : (istErledigt ? '#f59e0b' : theme.textMuted) }}>
                        <Icon name={isExpanded ? 'down' : 'right'} size={20} />
                      </div>
                      <strong style={{ color: istErledigt ? '#f59e0b' : theme.accent, fontSize: '14px' }}>
                        [{akte.unser_zeichen || '---'}]
                      </strong>
                      {isShowcase && (
                        <span style={{ border: `1px solid ${theme.wissenAccent || '#a855f7'}`, color: theme.wissenAccent || '#a855f7', padding: '1px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 'bold', textTransform: 'uppercase' }}>
                          MUSTER
                        </span>
                      )}
                      {istErledigt && (
                        <span style={{ background: '#f59e0b', color: '#000000', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 'bold', textTransform: 'uppercase' }}>
                          ✓ Erledigt
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
                      <select
                        value={akte.status || 'Offen'}
                        disabled={isShowcase}
                        onChange={(e) => { if (!isShowcase && e.target.value !== akte.status) toggleAkteStatus(akte.id, akte.status); }}
                        style={{ background: istErledigt ? '#f59e0b' : theme.accent, color: istErledigt ? '#000000' : btnTextColor, border: 'none', padding: '4px 6px', borderRadius: '6px', fontSize: '11px', fontWeight: 'bold', cursor: isShowcase ? 'not-allowed' : 'pointer', opacity: isShowcase ? 0.75 : 1, outline: 'none', textAlign: 'center' }}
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
                      <input
                        type="text"
                        defaultValue={akte.unser_zeichen || ''}
                        onBlur={(e) => { if (!effectiveAkteLocked && e.target.value !== (akte.unser_zeichen || '')) handleAkteStammdatenEdit(akte.id, 'unser_zeichen', e.target.value); }}
                        onClick={(e) => e.stopPropagation()}
                        placeholder="Unser Zeichen"
                        disabled={effectiveAkteLocked}
                        style={{ ...inlineInputStyle, width: '100%', boxSizing: 'border-box', margin: 0, padding: '2px', border: 'none', background: 'transparent', outline: 'none', color: istErledigt ? '#f59e0b' : theme.accent, fontSize: '14px', fontWeight: 'bold', cursor: effectiveAkteLocked ? 'not-allowed' : 'text' }}
                      />
                      {isShowcase && (
                        <span style={{ border: `1px solid ${theme.wissenAccent || '#a855f7'}`, color: theme.wissenAccent || '#a855f7', padding: '1px 5px', borderRadius: '4px', fontSize: '9.5px', fontWeight: 'bold', textTransform: 'uppercase', whiteSpace: 'nowrap', flexShrink: 0 }}>
                          MUSTER
                        </span>
                      )}
                      {istErledigt && (
                        <span style={{ background: '#f59e0b', color: '#000000', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', fontWeight: 'bold', textTransform: 'uppercase', whiteSpace: 'nowrap', flexShrink: 0 }}>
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
                        style={{ ...inlineInputStyle, width: '100%', boxSizing: 'border-box', margin: 0, padding: '2px', border: 'none', background: 'transparent', outline: 'none', color: istErledigt ? (isDarkMode ? '#fde68a' : '#92400e') : theme.textMain, fontSize: '15px', fontWeight: 'bold', cursor: effectiveAkteLocked ? 'help' : 'text' }}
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
                        style={{ ...inlineInputStyle, width: '100%', boxSizing: 'border-box', margin: 0, padding: '2px', border: 'none', background: 'transparent', outline: 'none', color: istErledigt ? (isDarkMode ? '#fcd34d' : '#b45309') : theme.textMain, fontSize: '14px', cursor: effectiveAkteLocked ? 'not-allowed' : 'text' }}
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
                    style={{ background: istErledigt ? '#f59e0b' : theme.accent, color: istErledigt ? '#000000' : btnTextColor, border: 'none', padding: '4px', borderRadius: '6px', fontSize: '11px', fontWeight: 'bold', cursor: isShowcase ? 'not-allowed' : 'pointer', opacity: isShowcase ? 0.75 : 1, outline: 'none', width: '100%', textAlign: 'center' }}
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
                  <div className="akten-actions-bar" style={{ background: theme.cardBg, border: `1px solid ${istErledigt ? '#f59e0b' : (isShowcase ? (theme.wissenAccent || '#a855f7') : theme.border)}` }}>
                    <div style={{ fontSize: '13px', color: isShowcase ? (theme.wissenAccent || '#a855f7') : (istErledigt ? '#f59e0b' : theme.textMain), fontWeight: 'bold' }}>
                      {isShowcase
                        ? 'Musterakte (Dauerhaft schreibgeschützt – Fallakte & War-Room einsehbar)'
                        : istErledigt
                          ? 'Aktions-Menü (Akte ist als ERLEDIGT archiviert & versiegelt)'
                          : 'Aktions-Menü'}
                    </div>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%', maxWidth: '760px', justifyContent: 'flex-end' }}>
                      {typeof onOpenFallakte === 'function' && (
                        <button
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

                      {!isShowcase && akte.status === 'Erledigt' && (
                        <button onClick={() => toggleAkteStatus(akte.id, akte.status)} style={{ background: '#10b981', color: '#ffffff', border: 'none', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}><Icon name="folder" size={14} /> Akte wiedereröffnen (Reaktivieren)</button>
                      )}
                      {!isShowcase && (
                        <button onClick={() => loescheAkte(akte.id)} style={{ background: 'transparent', color: theme.warningBorder, border: `1px solid ${theme.warningBorder}`, padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}><Icon name="trash" size={14} /> Akte löschen</button>
                      )}
                      <button onClick={() => druckeAkte(akte)} style={{ background: 'transparent', color: theme.accent, border: `1px solid ${theme.accent}`, padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}><Icon name="print" size={14} /> Kurz-Auszug drucken</button>

                      {!isShowcase && (
                        mergeSourceId === akte.id ? (
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%' }}>
                            <select value={mergeTargetId} onChange={(e) => setMergeTargetId(e.target.value)} style={{ ...inputStyle, padding: '6px 10px', fontSize: '12px', flex: '1 1 auto' }}>
                              <option value="">-- Ziel-Akte wählen --</option>
                              {sortedAktenForDropdown.filter(a => a.id !== akte.id && !a.is_demo_showcase).map(a => (<option key={a.id} value={a.id}>{getAkteDropdownText(a)}</option>))}
                            </select>
                            <button onClick={() => mergeAkte(akte.id)} style={{ background: theme.accent, color: btnTextColor, border: 'none', padding: '6px 12px', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold', fontSize: '12px' }}>Merge bestätigen</button>
                            <button onClick={() => { setMergeSourceId(null); setMergeTargetId(''); }} style={{ background: 'transparent', color: theme.textMain, border: `1px solid ${theme.border}`, padding: '6px 12px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}>Abbrechen</button>
                          </div>
                        ) : (
                          <button onClick={() => setMergeSourceId(akte.id)} style={{ background: 'transparent', color: theme.accent, border: `1px dashed ${theme.accent}`, padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}><Icon name="link" size={14} /> In Sammelakte verschieben (Merge)</button>
                        )
                      )}
                    </div>
                  </div>

                  {/* HISTORIEN-VORGÄNGE (DESKTOP: TABELLE / MOBIL: CARDS) */}
                  <div style={{ width: '100%', boxSizing: 'border-box' }}>
                    <table className="hist-desktop-table" style={{ background: theme.cardBg }}>
                      <thead>
                        <tr style={{ background: theme.border, color: theme.textMain }}>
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
                          const sichtbareDokumentUrls = hist.dokument_url
                            ? hist.dokument_url
                                .split(',')
                                .map((u) => u.trim())
                                .filter((u) => u !== '' && !u.toLowerCase().split('?')[0].split('#')[0].endsWith('.md'))
                            : [];

                          return (
                            <tr id={`hist-zeile-${hist.id}`} key={hist.id} style={{ borderBottom: `1px solid ${theme.border}`, background: istHervorgehoben ? (isDarkMode ? 'rgba(0, 229, 255, 0.15)' : '#e0f2fe') : 'transparent', transition: 'background 0.5s ease' }}>

                              {/* MOBILER KOPF (NUR MOBIL) */}
                              <td className="mobile-only">
                                <div className="hist-mobile-header-row">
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
                                    <button onClick={() => ladeVorgangInMaske(akte, hist)} style={{ background: theme.accent, color: btnTextColor, border: 'none', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }}>Laden</button>
                                    <button
                                      disabled={isShowcase}
                                      onClick={() => { if (!isShowcase) handleInlineEdit(hist.id, 'is_locked', !isHistLocked); }}
                                      style={{ background: 'transparent', border: 'none', color: isHistLocked ? theme.warningBorder : theme.textMuted, cursor: isShowcase ? 'not-allowed' : 'pointer', padding: '4px' }}
                                      title={isShowcase ? "Muster-Vorgang ist schreibgeschützt" : (isHistLocked ? "Vorgang entsperren" : "Vorgang verschließen")}
                                    >
                                      <Icon name={isHistLocked ? "lock" : "unlock"} size={16} />
                                    </button>
                                    {!isHistLocked && !isShowcase && (
                                      <button onClick={() => loescheHistorieEintrag(hist.id)} style={{ background: 'transparent', border: 'none', color: theme.warningBorder, cursor: 'pointer', padding: '4px' }}>
                                        <Icon name="trash" size={16} />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </td>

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
                                          <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); loescheDateiAusHistorie(hist.id, hist.dokument_url, url); }} style={{ background: 'transparent', border: 'none', borderLeft: `1px solid ${theme.border}`, padding: '0 6px', cursor: 'pointer', color: theme.textMuted }} title="Datei löschen">
                                            <Icon name="x" size={12} />
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })}
                                  {isShowcase && sichtbareDokumentUrls.length === 0 && (
                                    <span style={{ fontSize: '11px', color: theme.textMuted }}>Text & War-Room über „Fallakte“ oder „Laden“ einsehbar</span>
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

                                  <button onClick={() => ladeVorgangInMaske(akte, hist)} style={{ background: theme.accent, color: btnTextColor, border: 'none', padding: '4px 8px', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', fontWeight: 'bold' }} title="Diesen Vorgang oben in die Maske laden">Laden</button>

                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                    <button
                                      disabled={isShowcase}
                                      onClick={() => { if (!isShowcase) handleInlineEdit(hist.id, 'is_locked', !isHistLocked); }}
                                      style={{ background: 'transparent', border: 'none', color: isHistLocked ? theme.warningBorder : theme.textMuted, cursor: isShowcase ? 'not-allowed' : 'pointer', padding: '2px', display: 'flex', justifyContent: 'center' }}
                                      title={isShowcase ? "Muster-Vorgang ist dauerhaft schreibgeschützt" : (isHistLocked ? "Vorgang entsperren" : "Vorgang verschließen (Read-Only)")}
                                    >
                                      <Icon name={isHistLocked ? "lock" : "unlock"} size={14} />
                                    </button>
                                    {!isHistLocked && !isShowcase && (
                                      <button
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