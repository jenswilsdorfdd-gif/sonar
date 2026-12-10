import React, { useState } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import {
  HEADCOUNT_THRESHOLDS,
  RECURRING_COMPLIANCE_DEADLINES,
  calculateKSchGFTE,
  resolveDynamicComplianceDeadline
} from './config/sonarComplianceRules';

export default function AktenAlarme({
  theme,
  isDarkMode,
  btnTextColor,
  akten,
  mandanten,
  isAlarmsOpen,
  setIsAlarmsOpen,
  openMenuId,
  setOpenMenuId,
  handleAlarmKlick,
  ladeVorgangInMaske,
  handleInlineEdit,
  handleTerminVerschieben,
  handleNachhaken,
  formatDatum,
  ladeDaten,
  showToast
}) {
  const [creatingComplianceKey, setCreatingComplianceKey] = useState(null);

  const panelStyle = {
    background: theme.cardBg,
    borderRadius: '12px',
    border: `1px solid ${theme.border}`,
    padding: '20px',
    width: '100%',
    wordBreak: 'break-word',
    boxSizing: 'border-box'
  };
  const complianceColor = theme?.complianceAccent || '#C2410C';

  const berechneTageBis = (datumStr) => {
    if (!datumStr) return null;
    let rawDate = String(datumStr).trim();
    if (rawDate.length === 8 && rawDate.endsWith('206')) {
      rawDate = rawDate.replace('206', '2026');
    }
    const heute = new Date();
    heute.setHours(0, 0, 0, 0);
    const frist = new Date(rawDate);
    if (frist.getFullYear() < 2000) {
      frist.setFullYear(2026);
    }
    frist.setHours(0, 0, 0, 0);
    return Math.ceil((frist - heute) / (1000 * 60 * 60 * 24));
  };

  const fristenWarnungen = [];
  akten.filter(a => a.status !== 'Erledigt').forEach(akte => {
    if (akte.akten_historie && akte.akten_historie.length > 0) {
      const relevanteEintraege = akte.akten_historie.filter(h => h.wiedervorlage || h.frist_extern);

      relevanteEintraege.forEach(dokument => {
        let zielDatum = null;
        let isWV = false;
        let sollAlarmMachen = false;

        if (dokument.wiedervorlage) {
          const wvTage = berechneTageBis(dokument.wiedervorlage);
          if (wvTage !== null && wvTage <= 0) {
            zielDatum = dokument.wiedervorlage;
            isWV = true;
            sollAlarmMachen = true;
          }
        }

        if (!sollAlarmMachen && dokument.frist_extern) {
          const fristTage = berechneTageBis(dokument.frist_extern);
          if (fristTage !== null && fristTage <= 7) {
            zielDatum = dokument.frist_extern;
            isWV = false;
            sollAlarmMachen = true;
          }
        }

        if (sollAlarmMachen && zielDatum) {
          const tage = berechneTageBis(zielDatum);
          let alarmStufe = '1. ERINNERUNG';
          if (tage <= 4 && tage > 2) alarmStufe = '2. ERINNERUNG';
          if (tage <= 2) alarmStufe = 'ALARM';

          fristenWarnungen.push({
            ...dokument,
            akte_id: akte.id,
            akte_thema: akte.thema,
            akte_gegner: akte.gegner_name,
            tageUebrig: tage,
            alarmStufe,
            isWiedervorlage: isWV,
            aktivesDatum: zielDatum,
            unser_zeichen: akte.unser_zeichen,
            ganze_akte: akte
          });
        }
      });
    }
  });
  fristenWarnungen.sort((a, b) => a.tageUebrig - b.tageUebrig);

  const ustRadar = [];
  const heuteDate = new Date();
  const actYear = heuteDate.getFullYear();
  const actMonth = heuteDate.getMonth();
  mandanten.forEach(m => {
    const cpCheck = (m && typeof m.compliance_profile === 'object' && m.compliance_profile !== null) ? m.compliance_profile : {};
    if (cpCheck.rechtsform === 'Privat' || cpCheck.compliance_disabled) return;
    if (m.ust_intervall === 'Jährlich' || !m.ust_intervall) return;
    let nextFristDate = null;
    let bezeichnung = '';
    if (m.ust_intervall === 'Monatlich') {
      const shift = m.dauerfrist ? 2 : 1;
      let targetMonth = actMonth + shift;
      let targetYear = actYear;
      if (targetMonth > 11) {
        targetMonth -= 12;
        targetYear++;
      }
      nextFristDate = new Date(targetYear, targetMonth, 10);
      bezeichnung = `USt (Monat ${targetMonth === 0 ? 12 : targetMonth})`;
      if (heuteDate.getDate() <= 10) {
        let currentShift = m.dauerfrist ? 1 : 0;
        let checkM = actMonth + currentShift;
        let checkY = actYear;
        if (checkM > 11) {
          checkM -= 12;
          checkY++;
        }
        nextFristDate = new Date(checkY, checkM, 10);
        bezeichnung = `USt-Voranmeldung`;
      }
    } else if (m.ust_intervall === 'Vierteljährlich') {
      const fälligkeitsMonate = m.dauerfrist ? [4, 7, 10, 1] : [3, 6, 9, 0];
      let foundFrist = null;
      for (let i = 0; i < 4; i++) {
        let testMonth = fälligkeitsMonate[i];
        let testYear = actYear;
        if (m.dauerfrist && testMonth === 1) testYear++;
        if (!m.dauerfrist && testMonth === 0) testYear++;
        let testDate = new Date(testYear, testMonth, 10);
        if (testDate >= heuteDate || (testDate.getMonth() === actMonth && heuteDate.getDate() <= 10)) {
          foundFrist = testDate;
          bezeichnung = `USt-Voranmeldung (Quartal ${i + 1})`;
          break;
        }
      }
      nextFristDate = foundFrist;
    }
    if (nextFristDate) {
      const tage = berechneTageBis(nextFristDate.toISOString().split('T')[0]);
      if (tage !== null && tage <= 7) {
        ustRadar.push({
          firma: m.firmenname,
          bezeichnung: bezeichnung,
          datum: nextFristDate.toISOString().split('T')[0],
          tageUebrig: tage
        });
      }
    }
  });
  ustRadar.sort((a, b) => a.tageUebrig - b.tageUebrig);

  // --- SONAR COMPLIANCE RADAR: UNTERJÄHRIGE GESETZLICHE FRISTEN (<= 30 TAGE) & KRITISCHE SCHWELLENWERTE ---
  const complianceAlarme = [];
  const todayMidnight = new Date();
  todayMidnight.setHours(0, 0, 0, 0);

  mandanten.forEach(m => {
    const cp = (m && typeof m.compliance_profile === 'object' && m.compliance_profile !== null)
      ? m.compliance_profile
      : {};
    const rechtsform = cp.rechtsform || 'GmbH';
    if (rechtsform === 'Privat' || cp.compliance_disabled) return;

    const headcountTotal = Number(cp.headcount_total || 0);
    const richtwertKschg = calculateKSchGFTE(cp.headcount_parttime_20, cp.headcount_parttime_30, cp.headcount_fulltime);

    const safeProfileForDeadline = {
      ...cp,
      has_tax_advisor: cp.has_tax_advisor !== undefined ? Boolean(cp.has_tax_advisor) : true,
      tax_advisor_prepares_annual: cp.tax_advisor_prepares_annual !== undefined ? Boolean(cp.tax_advisor_prepares_annual) : true
    };

    RECURRING_COMPLIANCE_DEADLINES.forEach(dl => {
      if (dl.cycle === 'MONTHLY') return;
      if (dl.appliesTo && !dl.appliesTo.includes(rechtsform)) return;
      if (headcountTotal < Number(dl.minHeadcount || 0)) return;
      if (dl.id === 'ticker_ksk_meldung' && !cp.uses_external_creatives) return;
      if (dl.id === 'ticker_lucid_verpackg' && !cp.ships_physical_goods) return;

      const resolved = resolveDynamicComplianceDeadline(dl, safeProfileForDeadline, todayMidnight);
      const isoStr = resolved.isoDate;
      const tage = resolved.daysLeft;

      if (tage !== null && tage <= 30) {
        const akteThema = `Compliance-Pflicht: ${resolved.title}`;
        const legacyThema = `Compliance-Pflicht: ${dl.title}`;
        const alreadyExists = akten.some(
          a =>
            a.unsere_firma === m.firmenname &&
            (a.thema === akteThema || a.thema === legacyThema) &&
            (a.status !== 'Erledigt' ||
              (a.akten_historie || []).some(h => h.wiedervorlage === isoStr || h.frist_extern === isoStr))
        );
        if (!alreadyExists) {
          complianceAlarme.push({
            key: `dl_${m.id}_${dl.id}_${isoStr}`,
            firma: m.firmenname,
            ansprechpartner: m.ansprechpartner || null,
            title: resolved.title,
            legalBasis: resolved.legalBasis,
            warningText: resolved.warningText,
            datum: isoStr,
            tageUebrig: tage
          });
        }
      }
    });

    if (richtwertKschg > 10.0) {
      const kschgRule = HEADCOUNT_THRESHOLDS.find(t => t.metric === 'fte_kschg');
      if (kschgRule) {
        const akteThema = `Compliance-Pflicht: ${kschgRule.title}`;
        const alreadyExists = akten.some(
          a => a.status !== 'Erledigt' && a.thema === akteThema && a.unsere_firma === m.firmenname
        );
        if (!alreadyExists) {
          complianceAlarme.push({
            key: `th_${m.id}_kschg`,
            firma: m.firmenname,
            title: `${kschgRule.title} (Aktueller Vollzeit-Richtwert: ${richtwertKschg.toFixed(2)})`,
            legalBasis: kschgRule.legalBasis,
            warningText: kschgRule.obligations.join('\n• '),
            datum: new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0],
            tageUebrig: 7
          });
        }
      }
    }
  });

  // 1-Klick-Erstellung einer Wiedervorlage-Akte direkt aus der Alarmbox
  const handleCreateComplianceWiedervorlageFromAlarm = async (item) => {
    if (!item || creatingComplianceKey) return;
    setCreatingComplianceKey(item.key);
    try {
      const { data: authData } = await supabase.auth.getUser();
      const uid = authData?.user?.id;
      if (!uid) throw new Error('Nicht angemeldet.');

      const akteThema = `Compliance-Pflicht: ${item.title}`;
      const kuerzel = String(item.firma || 'COMP').replace(/[^a-zA-Z0-9]/g, '').substring(0, 4).toUpperCase();
      const unserZeichen = `COMP-${kuerzel}-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 900))}`;

      const { data: newAkte, error: akteErr } = await supabase
        .from('akten')
        .insert([{
          user_id: uid,
          unser_zeichen: unserZeichen,
          unsere_firma: item.firma,
          unser_ansprechpartner: item.ansprechpartner || null,
          gegner_name: 'Interne Organ-Compliance / Behördenfrist',
          aktenzeichen: item.legalBasis,
          thema: akteThema,
          status: 'Offen'
        }])
        .select()
        .single();

      if (akteErr || !newAkte) throw new Error(akteErr?.message || 'Fehler beim Anlegen der Akte.');

      const { error: histErr } = await supabase.from('akten_historie').insert([{
        user_id: uid,
        akte_id: newAkte.id,
        datum: new Date().toISOString().split('T')[0],
        typ: 'Intern',
        kanal: 'Compliance-Radar',
        aktion: item.title,
        frist_extern: null,
        wiedervorlage: item.datum,
        brief_entwurf: `GESETZLICHE GRUNDLAGE: ${item.legalBasis}\n\nPFLICHT- & FRISTHINWEIS:\n${item.warningText}`
      }]);

      if (histErr) throw new Error(histErr.message);

      if (typeof ladeDaten === 'function') await ladeDaten();
      if (typeof showToast === 'function') {
        showToast(`Compliance-Wiedervorlage [${unserZeichen}] für ${item.firma} angelegt.`, 'success');
      }
    } catch (err) {
      console.error('Compliance-Wiedervorlage Fehler:', err);
      if (typeof showToast === 'function') {
        showToast('Fehler: ' + (err.message || err), 'error');
      }
    } finally {
      setCreatingComplianceKey(null);
    }
  };

  if (fristenWarnungen.length === 0 && ustRadar.length === 0 && complianceAlarme.length === 0) {
    return null;
  }

  const totalAlarmCount = fristenWarnungen.length + ustRadar.length + complianceAlarme.length;

  const verfristungsCount =
    fristenWarnungen.filter((w) => w.tageUebrig <= 0).length +
    ustRadar.filter((r) => r.tageUebrig <= 0).length +
    complianceAlarme.filter((c) => c.tageUebrig <= 0).length;

  const hasAcuteVerfristung = verfristungsCount > 0;
  const hasDueToday =
    fristenWarnungen.some((w) => w.tageUebrig === 0) ||
    ustRadar.some((r) => r.tageUebrig === 0) ||
    complianceAlarme.some((c) => c.tageUebrig === 0);

  return (
    <>
      <style>{`
        .alarm-row-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
        }
        .alarm-title-wrap {
          min-width: 0;
          flex: 1 1 auto;
          display: flex;
          align-items: center;
          gap: 7px;
        }
        .alarm-title-text {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .alarm-right-controls {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-shrink: 0;
          position: relative;
        }
        .alarm-badge-slot {
          width: 190px;
          display: flex;
          justify-content: flex-end;
          flex-shrink: 0;
        }
        .alarm-row-bottom {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
        }
        .alarm-sub-left {
          min-width: 0;
          flex: 1 1 auto;
          display: flex;
          align-items: center;
          gap: 6px;
          overflow: hidden;
        }
        .alarm-sub-text {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .alarm-sub-right {
          flex-shrink: 0;
          white-space: nowrap;
          text-align: right;
        }
        @media (max-width: 820px) {
          .alarm-row-top {
            flex-direction: column !important;
            align-items: stretch !important;
            gap: 8px !important;
          }
          .alarm-right-controls {
            flex-wrap: wrap !important;
            justify-content: flex-start !important;
          }
          .alarm-badge-slot {
            width: auto !important;
            justify-content: flex-start !important;
          }
          .alarm-row-bottom {
            flex-direction: column !important;
            align-items: flex-start !important;
            gap: 4px !important;
          }
          .alarm-sub-right {
            text-align: left !important;
          }
        }
      `}</style>

      {/* Ruhiger klassischer Container – Rot nur gezielt als Badge bei Verfristung */}
      <div
        style={{
          ...panelStyle,
          background: theme.cardBg,
          border: `1px solid ${theme.border}`,
          padding: isAlarmsOpen ? '16px 20px 20px 20px' : '14px 20px',
          transition: 'all 0.2s ease'
        }}
      >
        <div
          onClick={() => setIsAlarmsOpen(!isAlarmsOpen)}
          style={{
            background: 'transparent',
            color: theme.textMain,
            padding: '0',
            margin: isAlarmsOpen ? '0 0 15px 0' : '0',
            textAlign: 'left',
            fontSize: '15.5px',
            fontWeight: 800,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            cursor: 'pointer',
            userSelect: 'none'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <Icon name="alert" size={19} style={{ color: hasAcuteVerfristung ? '#DC2626' : theme.accent }} />
            <span>
              Dringende Alarme, Compliance-Radar &amp; Fällige Wiedervorlagen ({totalAlarmCount})
            </span>
            {hasAcuteVerfristung && (
              <span
                style={{
                  backgroundColor: '#DC2626',
                  color: '#FFFFFF',
                  padding: '3px 10px',
                  borderRadius: '6px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  textTransform: 'uppercase',
                  letterSpacing: '0.4px',
                  whiteSpace: 'nowrap'
                }}
              >
                {hasDueToday
                  ? `Heute fällig / Verfristung (${verfristungsCount})`
                  : `${verfristungsCount} überfällig / fällig`}
              </span>
            )}
          </div>
          <div style={{ color: theme.textMuted, display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700 }}>
            <span>{isAlarmsOpen ? 'Zuklappen' : 'Anzeigen'}</span>
            <Icon name={isAlarmsOpen ? 'down' : 'right'} size={18} />
          </div>
        </div>

        {isAlarmsOpen && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', textAlign: 'left' }}>
            {fristenWarnungen.map(w => {
              const isOverdue = w.tageUebrig < 0;
              const isDueToday = w.tageUebrig === 0;
              const isCritical = isOverdue || isDueToday;
              const fullTitleTooltip = `[${w.unser_zeichen || '---'}] ${w.akte_gegner || ''}`;
              const fullSubTooltip = `${w.akte_thema || ''}${w.aktion ? ` → ${w.aktion}` : ''}`;

              return (
                <div
                  key={`warn-${w.id}`}
                  onClick={() => handleAlarmKlick(w.akte_id)}
                  style={{
                    background: theme.inputBg,
                    padding: '12px 16px',
                    borderRadius: '8px',
                    border: `1px solid ${theme.border}`,
                    cursor: 'pointer',
                    transition: 'border-color 0.15s ease',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '7px'
                  }}
                  title="Klicken, um diese Akte zu öffnen!"
                >
                  {/* ZEILE 1: Links einzeiliger Akten-Titel | Rechts schnurgerade Spalte (Badge + Buttons) */}
                  <div className="alarm-row-top">
                    <div className="alarm-title-wrap" title={fullTitleTooltip}>
                      <Icon name="folder" size={14} style={{ color: theme.accent, flexShrink: 0 }} />
                      <strong className="alarm-title-text" style={{ color: theme.textMain, fontSize: '14px' }}>
                        [{w.unser_zeichen || '---'}] {w.akte_gegner}
                      </strong>
                    </div>

                    <div className="alarm-right-controls" onClick={(e) => e.stopPropagation()}>
                      <div className="alarm-badge-slot">
                        {isCritical && (
                          <span
                            style={{
                              backgroundColor: '#DC2626',
                              color: '#FFFFFF',
                              padding: '3px 9px',
                              borderRadius: '5px',
                              fontSize: '11px',
                              fontWeight: 800,
                              textTransform: 'uppercase',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {isDueToday ? 'Heute fällig' : `Verfristet / Überfällig (${Math.abs(w.tageUebrig)} T.)`}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => ladeVorgangInMaske(w.ganze_akte, w)}
                        style={{
                          background: theme.accent,
                          color: btnTextColor,
                          border: `1px solid ${theme.accent}`,
                          padding: '6px 12px',
                          borderRadius: '6px',
                          cursor: 'pointer',
                          fontSize: '12px',
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          whiteSpace: 'nowrap'
                        }}
                        title="Diesen Vorgang oben in die Maske laden"
                      >
                        <Icon name="folder" size={12} /> In Maske laden
                      </button>

                      <button
                        type="button"
                        onClick={() => setOpenMenuId(openMenuId === w.id ? null : w.id)}
                        style={{
                          background: theme.cardBg,
                          color: theme.textMain,
                          border: `1px solid ${theme.border}`,
                          padding: '6px 11px',
                          borderRadius: '6px',
                          cursor: 'pointer',
                          fontSize: '12px',
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        <Icon name="settings" size={12} /> Aktionen {openMenuId === w.id ? '▲' : '▼'}
                      </button>

                      {openMenuId === w.id && (
                        <div
                          style={{
                            position: 'absolute',
                            top: '100%',
                            right: 0,
                            marginTop: '5px',
                            background: theme.cardBg,
                            border: `1px solid ${theme.border}`,
                            borderRadius: '8px',
                            padding: '8px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '6px',
                            zIndex: 50,
                            minWidth: '180px',
                            boxShadow: isDarkMode ? '0 4px 12px rgba(0,0,0,0.45)' : '0 6px 16px rgba(11,19,41,0.12)'
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (w.isWiedervorlage) handleInlineEdit(w.id, 'wiedervorlage', null);
                              else handleInlineEdit(w.id, 'frist_extern', null);
                              setOpenMenuId(null);
                            }}
                            style={{
                              background: theme.accent,
                              color: btnTextColor,
                              border: 'none',
                              padding: '8px',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '12px',
                              fontWeight: 700,
                              textAlign: 'left',
                              width: '100%'
                            }}
                          >
                            Erledigt
                          </button>

                          <div style={{ display: 'flex', gap: '6px', width: '100%', boxSizing: 'border-box' }}>
                            <button
                              type="button"
                              title="+3 Tage verschieben"
                              onClick={() => handleTerminVerschieben(w, 3)}
                              style={{
                                flex: 1,
                                background: theme.inputBg,
                                color: theme.textMain,
                                border: `1px solid ${theme.border}`,
                                padding: '6px 0',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                fontSize: '12px',
                                fontWeight: 700,
                                textAlign: 'center',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              +3
                            </button>
                            <button
                              type="button"
                              title="+7 Tage verschieben"
                              onClick={() => handleTerminVerschieben(w, 7)}
                              style={{
                                flex: 1,
                                background: theme.inputBg,
                                color: theme.textMain,
                                border: `1px solid ${theme.border}`,
                                padding: '6px 0',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                fontSize: '12px',
                                fontWeight: 700,
                                textAlign: 'center',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              +7
                            </button>
                            <button
                              type="button"
                              title="+14 Tage verschieben"
                              onClick={() => handleTerminVerschieben(w, 14)}
                              style={{
                                flex: 1,
                                background: theme.inputBg,
                                color: theme.textMain,
                                border: `1px solid ${theme.border}`,
                                padding: '6px 0',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                fontSize: '12px',
                                fontWeight: 700,
                                textAlign: 'center',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              +14
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleNachhaken(w.akte_id)}
                            style={{
                              background: theme.cardBg,
                              color: theme.accent,
                              border: `1px solid ${theme.accent}`,
                              padding: '8px',
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '12px',
                              fontWeight: 700,
                              textAlign: 'left',
                              width: '100%',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px'
                            }}
                          >
                            <Icon name="send" size={12} /> Nachhaken
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* ZEILE 2: Links sauber eingekürzter Kurztitel (1 Zeile) | Rechts IMMER bündig Wiedervorlage / Frist */}
                  <div className="alarm-row-bottom" style={{ fontSize: '12.5px', color: theme.textMuted }}>
                    <div className="alarm-sub-left" title={fullSubTooltip}>
                      <Icon name="file" size={12} style={{ color: theme.textMuted, flexShrink: 0 }} />
                      <span className="alarm-sub-text" style={{ color: theme.textMain, fontWeight: 500 }}>
                        {w.akte_thema || 'Vorgang ohne Thema'}
                      </span>
                    </div>

                    <div className="alarm-sub-right">
                      <span>
                        {w.isWiedervorlage ? 'Wiedervorlage' : 'Frist'}:{' '}
                        <strong style={{ color: theme.textMain }}>{formatDatum(w.aktivesDatum)}</strong>
                      </span>{' '}
                      <span style={{ fontSize: '12px', fontWeight: 700, color: isCritical ? '#DC2626' : theme.textMain }}>
                        {isOverdue ? `(Überfällig: ${Math.abs(w.tageUebrig)} Tage)` : isDueToday ? '(Heute fällig)' : `(Noch ${w.tageUebrig} Tage)`}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {ustRadar.map((r, i) => (
              <div
                key={`ust-${i}`}
                style={{
                  background: theme.inputBg,
                  padding: '12px 16px',
                  borderRadius: '8px',
                  border: `1px solid ${theme.border}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <strong style={{ color: theme.textMain, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <Icon name="folder" size={14} style={{ color: theme.accent }} /> {r.firma}
                  </strong>
                  <span style={{ color: theme.textMuted }}>—</span>
                  <span style={{ color: theme.textMain }}>{r.bezeichnung}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '13px', color: theme.textMuted }}>Fällig am {formatDatum(r.datum)}</span>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: r.tageUebrig <= 0 ? '#DC2626' : theme.textMain }}>
                    {r.tageUebrig < 0 ? `(Überfällig: ${Math.abs(r.tageUebrig)} Tage)` : r.tageUebrig === 0 ? '(Heute fällig)' : `(Noch ${r.tageUebrig} Tage)`}
                  </span>
                </div>
              </div>
            ))}

            {complianceAlarme.map((c) => (
              <div
                key={c.key}
                style={{
                  background: theme.inputBg,
                  padding: '12px 16px',
                  borderRadius: '8px',
                  border: `1px solid ${theme.border}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px'
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', flex: '1 1 320px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <strong style={{ color: theme.textMain, fontSize: '13.5px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Icon name="alert" size={14} style={{ color: complianceColor }} /> [{c.firma}] {c.title}
                    </strong>
                    <span style={{ fontSize: '11.5px', color: theme.textMuted }}>({c.legalBasis})</span>
                  </div>
                  <div style={{ fontSize: '12px', color: theme.textMuted }}>{c.warningText}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: c.tageUebrig <= 0 ? '#DC2626' : complianceColor }}>
                    Frist: {formatDatum(c.datum)} ({c.tageUebrig <= 0 ? 'Fällig' : `Noch ${c.tageUebrig} Tage`})
                  </span>
                  <button
                    type="button"
                    disabled={creatingComplianceKey === c.key}
                    onClick={() => handleCreateComplianceWiedervorlageFromAlarm(c)}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '6px',
                      border: `1px solid ${theme.border}`,
                      background: theme.cardBg,
                      color: theme.textMain,
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px'
                    }}
                  >
                    {creatingComplianceKey === c.key ? 'Lege an...' : '+ Als Wiedervorlage-Akte'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
