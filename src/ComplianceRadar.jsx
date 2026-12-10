import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import BeschlussGenerator from './BeschlussGenerator';
import {
  RECHTSFORMEN,
  WZ_BRANCHEN_KATALOG,
  HEADCOUNT_THRESHOLDS,
  RECURRING_COMPLIANCE_DEADLINES,
  calculateKSchGFTE,
  findMatchingBranches,
  resolveDynamicComplianceDeadline
} from './config/sonarComplianceRules';

const DEFAULT_PROFILE = {
  rechtsform: 'GmbH',
  compliance_disabled: false,
  wz_code: '70.22.0',
  wz_label: '70.22.0 – Unternehmensberatung, Management, Agentur & Verwaltung',
  wirtschafts_id: '',
  transparenzregister_nr: '',
  ihk_hwk_nr: '',
  lucid_nr: '',
  headcount_total: 0,
  headcount_parttime_20: 0,
  headcount_parttime_30: 0,
  headcount_fulltime: 0,
  has_tax_advisor: true,
  tax_advisor_name: '',
  tax_advisor_contact: '',
  tax_advisor_phone: '',
  tax_advisor_email: '',
  tax_advisor_address: '',
  tax_advisor_prepares_annual: true,
  uses_external_creatives: false,
  ships_physical_goods: false,
  is_hazardous_branch: false,
  befreit_181_bgb: false,
  additional_banks: [],
  last_pulse_check_at: null
};

export default function ComplianceRadar({
  session,
  theme,
  mandanten,
  akten,
  ladeDaten,
  showToast
}) {
  const [selectedMandantId, setSelectedMandantId] = useState('');
  const [pulseModalMandant, setPulseModalMandant] = useState(null);
  const [pulseForm, setPulseForm] = useState(DEFAULT_PROFILE);
  const [wzSearchTerm, setWzSearchTerm] = useState('');
  const [savingPulse, setSavingPulse] = useState(false);
  const [creatingWiedervorlageId, setCreatingWiedervorlageId] = useState(null);

  // Sektionen 1 bis 4 starten standardmäßig eingeklappt; der obere Radar & Boardroom-Kopf bleibt offen
  const [openSections, setOpenSections] = useState({
    sec1: false,
    sec2: false,
    sec3: false,
    sec4: false
  });

  const toggleSection = (key) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Stufe 6.4b: Striktes SONAR-3-Farben-System (Standard = Blau, Hinweis = Webseiten-Orange, Gefahr = Rot)
  const isDarkMode = theme?.bg === '#121722' || theme?.bg === '#020617';
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.12)' : '#EBF4FC';
  const orangeAccent = isDarkMode ? '#F97316' : '#C2410C';
  const orangeSoftBg = isDarkMode ? 'rgba(249, 115, 22, 0.14)' : '#FFF7ED';
  const orangeBorder = isDarkMode ? 'rgba(249, 115, 22, 0.55)' : '#FDBA74';
  const dangerRed = isDarkMode ? '#EF4444' : '#DC2626';
  const dangerBorder = isDarkMode ? 'rgba(239, 68, 68, 0.55)' : '#FCA5A5';

  const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    boxSizing: 'border-box',
    border: `1px solid ${theme.inputBorder}`,
    borderRadius: '8px',
    fontSize: '13.5px',
    backgroundColor: theme.inputBg,
    color: theme.textMain,
    outline: 'none'
  };

  const labelStyle = {
    display: 'block',
    textAlign: 'left',
    fontSize: '11.5px',
    fontWeight: 700,
    color: theme.textMuted,
    marginBottom: '6px',
    textTransform: 'uppercase'
  };

  const panelStyle = {
    background: theme.cardBg,
    borderRadius: '12px',
    border: `1px solid ${theme.border}`,
    padding: '20px',
    width: '100%',
    boxSizing: 'border-box',
    textAlign: 'left'
  };

  const getSectionToggleBtnStyle = (isOpen) => ({
    background: isOpen ? primaryBlue : theme.cardBg,
    color: isOpen ? '#FFFFFF' : accentBlue,
    border: `1px solid ${isOpen ? primaryBlue : accentBlue}`,
    borderRadius: '8px',
    padding: '6px 12px',
    fontSize: '12px',
    fontWeight: 700,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    transition: 'all 0.15s ease'
  });

  const outlineBlueBtnStyle = {
    background: theme.cardBg,
    border: `1px solid ${accentBlue}`,
    color: accentBlue,
    padding: '8px 14px',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 700,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    textAlign: 'center',
    boxSizing: 'border-box'
  };

  const outlineOrangeBtnStyle = {
    background: orangeSoftBg,
    border: `1px solid ${orangeBorder}`,
    color: orangeAccent,
    padding: '8px 14px',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 800,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    textAlign: 'center',
    boxSizing: 'border-box'
  };

  const outlineDangerBtnStyle = {
    background: theme.cardBg,
    border: `1px solid ${dangerBorder}`,
    color: dangerRed,
    padding: '8px 14px',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 800,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    textAlign: 'center',
    boxSizing: 'border-box'
  };

  const getSafeProfile = (m) => {
    const raw = m && typeof m.compliance_profile === 'object' && m.compliance_profile !== null
      ? m.compliance_profile
      : {};
    const rf = raw.rechtsform || 'GmbH';
    return {
      ...DEFAULT_PROFILE,
      ...raw,
      rechtsform: rf,
      compliance_disabled: rf === 'Privat' ? Boolean(raw.compliance_disabled ?? true) : Boolean(raw.compliance_disabled),
      wz_code: raw.wz_code || (rf === 'Privat' ? '00.00.0' : '70.22.0'),
      wz_label: raw.wz_label || '',
      headcount_total: Number(raw.headcount_total || 0),
      headcount_parttime_20: Number(raw.headcount_parttime_20 || 0),
      headcount_parttime_30: Number(raw.headcount_parttime_30 || 0),
      headcount_fulltime: Number(raw.headcount_fulltime || 0),
      has_tax_advisor: raw.has_tax_advisor !== undefined ? Boolean(raw.has_tax_advisor) : true,
      tax_advisor_name: raw.tax_advisor_name ? String(raw.tax_advisor_name).trim() : '',
      tax_advisor_contact: raw.tax_advisor_contact ? String(raw.tax_advisor_contact).trim() : '',
      tax_advisor_phone: raw.tax_advisor_phone ? String(raw.tax_advisor_phone).trim() : '',
      tax_advisor_email: raw.tax_advisor_email ? String(raw.tax_advisor_email).trim() : '',
      tax_advisor_address: raw.tax_advisor_address ? String(raw.tax_advisor_address).trim() : '',
      tax_advisor_prepares_annual: raw.tax_advisor_prepares_annual !== undefined ? Boolean(raw.tax_advisor_prepares_annual) : true,
      uses_external_creatives: Boolean(raw.uses_external_creatives),
      ships_physical_goods: Boolean(raw.ships_physical_goods),
      is_hazardous_branch: Boolean(raw.is_hazardous_branch),
      befreit_181_bgb: Boolean(raw.befreit_181_bgb),
      additional_banks: Array.isArray(raw.additional_banks) ? raw.additional_banks : [],
      last_pulse_check_at: raw.last_pulse_check_at || null
    };
  };

  // Wählt beim Laden den ersten gewerblichen Mandanten (oder den ersten Eintrag überhaupt), OHNE ein Popup automatisch zu öffnen!
  useEffect(() => {
    if (mandanten && mandanten.length > 0) {
      if (!selectedMandantId || !mandanten.some((m) => String(m.id) === String(selectedMandantId))) {
        const firstActiveMandant =
          mandanten.find((m) => {
            const cp = getSafeProfile(m);
            return !cp.compliance_disabled && cp.rechtsform !== 'Privat';
          }) || mandanten[0];
        setSelectedMandantId(firstActiveMandant.id);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mandanten]);

  const activeMandant = mandanten.find((m) => String(m.id) === String(selectedMandantId)) || mandanten[0] || null;
  const activeProfile = getSafeProfile(activeMandant);
  const activeKSchGRichtwert = calculateKSchGFTE(
    activeProfile.headcount_parttime_20,
    activeProfile.headcount_parttime_30,
    activeProfile.headcount_fulltime
  );

  const activeBranchObj =
    WZ_BRANCHEN_KATALOG.find((b) => b.code === activeProfile.wz_code) || WZ_BRANCHEN_KATALOG[1];

  // Prüft, ob die 90 Tage seit dem letzten Puls-Check abgelaufen sind (nur für dezente Hinweis-Anzeige, kein Auto-Popup)
  const isPulseCheckDue = (() => {
    if (!activeMandant || activeProfile.compliance_disabled || activeProfile.rechtsform === 'Privat') return false;
    if (!activeProfile.last_pulse_check_at) return true;
    const lastMs = new Date(activeProfile.last_pulse_check_at).getTime();
    const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
    return isNaN(lastMs) || Date.now() - lastMs > ninetyDaysMs;
  })();

  const handleSavePulseCheck = async (e) => {
    e?.preventDefault();
    if (!pulseModalMandant) return;
    setSavingPulse(true);

    try {
      const sumParts =
        Number(pulseForm.headcount_parttime_20 || 0) +
        Number(pulseForm.headcount_parttime_30 || 0) +
        Number(pulseForm.headcount_fulltime || 0);
      const effectiveTotal = Math.max(Number(pulseForm.headcount_total || 0), sumParts);
      const matchedBranch = WZ_BRANCHEN_KATALOG.find((b) => b.code === pulseForm.wz_code);

      const updatedProfile = {
        ...getSafeProfile(pulseModalMandant),
        ...pulseForm,
        compliance_disabled: pulseForm.rechtsform === 'Privat' ? true : Boolean(pulseForm.compliance_disabled),
        wz_code: pulseForm.wz_code || '70.22.0',
        wz_label: matchedBranch ? matchedBranch.label : pulseForm.wz_code,
        headcount_total: effectiveTotal,
        headcount_parttime_20: Number(pulseForm.headcount_parttime_20 || 0),
        headcount_parttime_30: Number(pulseForm.headcount_parttime_30 || 0),
        headcount_fulltime: Number(pulseForm.headcount_fulltime || 0),
        has_tax_advisor: Boolean(pulseForm.has_tax_advisor),
        tax_advisor_name: pulseForm.has_tax_advisor ? String(pulseForm.tax_advisor_name || '').trim() : '',
        tax_advisor_prepares_annual: Boolean(pulseForm.has_tax_advisor && pulseForm.tax_advisor_prepares_annual),
        last_pulse_check_at: new Date().toISOString()
      };

      const { error } = await supabase
        .from('mandanten')
        .update({ compliance_profile: updatedProfile })
        .eq('id', pulseModalMandant.id);

      if (error) throw new Error(error.message);

      setPulseModalMandant(null);
      await ladeDaten();
      showToast(`Compliance-Parameter für ${pulseModalMandant.firmenname} gespeichert.`, 'success');
    } catch (err) {
      showToast('Fehler beim Speichern: ' + (err.message || err), 'error');
    } finally {
      setSavingPulse(false);
    }
  };

  const [showFutureDeadlinesOver90d, setShowFutureDeadlinesOver90d] = useState(false);

  const handleCreateComplianceWiedervorlage = async (itemTitle, legalBasis, warningText, targetDateIso) => {
    if (!activeMandant || !session?.user?.id) {
      showToast('Bitte wähle zuerst einen Mandanten aus.', 'warning');
      return;
    }

    const lockKey = `${activeMandant.id}_${itemTitle}`;
    setCreatingWiedervorlageId(lockKey);

    try {
      const uid = session.user.id;
      const wvDate = targetDateIso || new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
      const akteThema = `Compliance-Pflicht: ${itemTitle}`;

      const existingOpenAkte = (akten || []).find(
        (a) =>
          a.status !== 'Erledigt' &&
          a.thema === akteThema &&
          a.unsere_firma === activeMandant.firmenname
      );

      if (existingOpenAkte) {
        showToast('Für diese Compliance-Pflicht existiert bereits eine offene Wiedervorlage-Akte.', 'warning');
        setCreatingWiedervorlageId(null);
        return;
      }

      const kuerzel = String(activeMandant.firmenname || 'COMP')
        .replace(/[^a-zA-Z0-9]/g, '')
        .substring(0, 4)
        .toUpperCase();
      const unserZeichen = `COMP-${kuerzel}-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 900))}`;

      const { data: insertedAkte, error: akteErr } = await supabase
        .from('akten')
        .insert([
          {
            user_id: uid,
            unser_zeichen: unserZeichen,
            unsere_firma: activeMandant.firmenname,
            unser_ansprechpartner: activeMandant.ansprechpartner || null,
            gegner_name: 'Interne Organ-Compliance / Behördenfrist',
            aktenzeichen: legalBasis,
            thema: akteThema,
            status: 'Offen'
          }
        ])
        .select()
        .single();

      if (akteErr || !insertedAkte) {
        throw new Error(akteErr?.message || 'Akte konnte nicht erstellt werden.');
      }

      const { error: histErr } = await supabase.from('akten_historie').insert([
        {
          user_id: uid,
          akte_id: insertedAkte.id,
          datum: new Date().toISOString().split('T')[0],
          typ: 'Intern',
          kanal: 'Compliance-Radar',
          aktion: itemTitle,
          wiedervorlage: wvDate,
          brief_entwurf: `GESETZLICHE GRUNDLAGE: ${legalBasis}\n\nHAFTUNGS- & PFLICHTHINWEIS:\n${warningText}`
        }
      ]);

      if (histErr) throw new Error(histErr.message);

      await ladeDaten();
      showToast(`Als Wiedervorlage-Akte [${unserZeichen}] für ${activeMandant.firmenname} angelegt.`, 'success');
    } catch (err) {
      console.error('Fehler beim Anlegen der Compliance-Wiedervorlage:', err);
      showToast('Fehler: ' + (err.message || err), 'error');
    } finally {
      setCreatingWiedervorlageId(null);
    }
  };

  const allResolvedDeadlines = RECURRING_COMPLIANCE_DEADLINES.filter((d) => {
    if (d.appliesTo && !d.appliesTo.includes(activeProfile.rechtsform)) return false;
    if (Number(activeProfile.headcount_total || 0) < Number(d.minHeadcount || 0)) return false;
    if (d.id === 'ticker_ksk_meldung' && !activeProfile.uses_external_creatives) return false;
    if (d.id === 'ticker_lucid_verpackg' && !activeProfile.ships_physical_goods) return false;
    return true;
  })
    .map((d) => resolveDynamicComplianceDeadline(d, activeProfile, new Date()))
    .filter((dl) => {
      if (!activeMandant) return true;
      const akteThema = `Compliance-Pflicht: ${dl.title}`;
      const alreadyHandled = (akten || []).some(
        (a) =>
          a.unsere_firma === activeMandant.firmenname &&
          a.thema === akteThema &&
          (a.status !== 'Erledigt' ||
            (a.akten_historie || []).some((h) => h.wiedervorlage === dl.isoDate || h.frist_extern === dl.isoDate))
      );
      return !alreadyHandled;
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);

  const applicableDeadlines = showFutureDeadlinesOver90d
    ? allResolvedDeadlines
    : allResolvedDeadlines.filter((dl) => dl.daysLeft <= Number(dl.maxLeadDays || 90));
  const hiddenLaterCount = Math.max(0, allResolvedDeadlines.length - applicableDeadlines.length);

  const pulseRichtwert = calculateKSchGFTE(
    pulseForm.headcount_parttime_20,
    pulseForm.headcount_parttime_30,
    pulseForm.headcount_fulltime
  );
  const filteredModalBranches = findMatchingBranches(wzSearchTerm);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* --- MANUELL ÖFFENBARES MODAL FÜR MITARBEITER-, BRANCHEN- & 90-TAGE-PULS-ANPASSUNG --- */}
      {pulseModalMandant && (
        <div
          data-sonar-modal-root="true"
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(11, 19, 41, 0.68)',
            zIndex: 10050,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
            style={{
              background: theme.cardBg,
              border: `1.5px solid ${accentBlue}`,
              borderRadius: '14px',
              maxWidth: '680px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '22px',
              boxShadow: isDarkMode ? '0 24px 60px rgba(0,0,0,0.55)' : '0 20px 50px rgba(11,19,41,0.22)',
              textAlign: 'left',
              boxSizing: 'border-box'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '16px' }}>
              <div>
                <div
                  style={{
                    display: 'inline-block',
                    padding: '3px 10px',
                    borderRadius: '6px',
                    background: softBlueBg,
                    border: `1px solid ${accentBlue}`,
                    color: accentBlue,
                    fontSize: '11px',
                    fontWeight: 800,
                    textTransform: 'uppercase',
                    marginBottom: '8px'
                  }}
                >
                  90-Tage-Quartals-Compliance-Puls &amp; Parameter
                </div>
                <h3 style={{ margin: 0, color: theme.textMain, fontSize: '18px', fontWeight: 800 }}>
                  Compliance-Check für „{pulseModalMandant.firmenname}“
                </h3>
                <p style={{ margin: '4px 0 0 0', fontSize: '12.5px', color: theme.textMuted }}>
                  Stimmen Rechtsform, Branche und Mitarbeiterzahlen noch (Aktuell: {pulseForm.headcount_total} Mitarbeiter / Vollzeit-Richtwert: {pulseRichtwert.toFixed(2)})?
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPulseModalMandant(null)}
                style={{
                  background: theme.cardBg,
                  border: `1px solid ${theme.border}`,
                  color: theme.textMain,
                  borderRadius: '8px',
                  padding: '6px 10px',
                  cursor: 'pointer',
                  fontWeight: 700,
                  flexShrink: 0
                }}
              >
                <Icon name="x" size={16} />
              </button>
            </div>

            <form onSubmit={handleSavePulseCheck} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* SCHALTER FÜR PRIVAT / COMPLIANCE ABWÄHLEN */}
              <div
                style={{
                  padding: '12px',
                  borderRadius: '8px',
                  background: theme.inputBg,
                  border: `1px solid ${theme.border}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px'
                }}
              >
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: theme.textMain, fontWeight: 700, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    style={{ accentColor: primaryBlue }}
                    checked={pulseForm.compliance_disabled || pulseForm.rechtsform === 'Privat'}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setPulseForm((p) => ({
                        ...p,
                        compliance_disabled: checked
                      }));
                    }}
                  />
                  <span>Compliance-Überwachung für diesen Mandanten deaktivieren (z. B. für Privat)</span>
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '12px' }}>
                <div>
                  <label style={labelStyle}>Rechtsform</label>
                  <select
                    value={pulseForm.rechtsform}
                    onChange={(e) => {
                      const rf = e.target.value;
                      setPulseForm((p) => ({
                        ...p,
                        rechtsform: rf,
                        compliance_disabled: rf === 'Privat' ? true : p.compliance_disabled,
                        wz_code: rf === 'Privat' ? '00.00.0' : p.wz_code
                      }));
                    }}
                    style={inputStyle}
                  >
                    {RECHTSFORMEN.map((rf) => (
                      <option key={rf.id} value={rf.id}>
                        {rf.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={labelStyle}>Branche per Stichwort suchen</label>
                  <input
                    type="text"
                    value={wzSearchTerm}
                    onChange={(e) => {
                      const q = e.target.value;
                      setWzSearchTerm(q);
                      const matches = findMatchingBranches(q);
                      if (matches.length > 0) {
                        setPulseForm((p) => ({ ...p, wz_code: matches[0].code }));
                      }
                    }}
                    placeholder="z. B. Handwerk, Elektro, IT, Bau..."
                    style={inputStyle}
                  />
                </div>

                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Amtliche Branchenkennzahl (WZ 2008)</label>
                  <select
                    value={pulseForm.wz_code}
                    onChange={(e) => setPulseForm((p) => ({ ...p, wz_code: e.target.value }))}
                    style={inputStyle}
                  >
                    {filteredModalBranches.map((b) => (
                      <option key={b.code} value={b.code}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>

                {!pulseForm.compliance_disabled && pulseForm.rechtsform !== 'Privat' && (
                  <>
                    <div>
                      <label style={labelStyle}>Teilzeit bis 20 Std. (Faktor 0,5)</label>
                      <input
                        type="number"
                        min="0"
                        value={pulseForm.headcount_parttime_20}
                        onChange={(e) => {
                          const val = Math.max(0, parseInt(e.target.value || '0', 10));
                          setPulseForm((p) => ({
                            ...p,
                            headcount_parttime_20: val,
                            headcount_total: Math.max(
                              Number(p.headcount_total || 0),
                              val + Number(p.headcount_parttime_30 || 0) + Number(p.headcount_fulltime || 0)
                            )
                          }));
                        }}
                        style={inputStyle}
                      />
                    </div>

                    <div>
                      <label style={labelStyle}>Teilzeit bis 30 Std. (Faktor 0,75)</label>
                      <input
                        type="number"
                        min="0"
                        value={pulseForm.headcount_parttime_30}
                        onChange={(e) => {
                          const val = Math.max(0, parseInt(e.target.value || '0', 10));
                          setPulseForm((p) => ({
                            ...p,
                            headcount_parttime_30: val,
                            headcount_total: Math.max(
                              Number(p.headcount_total || 0),
                              Number(p.headcount_parttime_20 || 0) + val + Number(p.headcount_fulltime || 0)
                            )
                          }));
                        }}
                        style={inputStyle}
                      />
                    </div>

                    <div>
                      <label style={labelStyle}>Vollzeit über 30 Std. (Faktor 1,0)</label>
                      <input
                        type="number"
                        min="0"
                        value={pulseForm.headcount_fulltime}
                        onChange={(e) => {
                          const val = Math.max(0, parseInt(e.target.value || '0', 10));
                          setPulseForm((p) => ({
                            ...p,
                            headcount_fulltime: val,
                            headcount_total: Math.max(
                              Number(p.headcount_total || 0),
                              Number(p.headcount_parttime_20 || 0) + Number(p.headcount_parttime_30 || 0) + val
                            )
                          }));
                        }}
                        style={inputStyle}
                      />
                    </div>

                    <div>
                      <label style={labelStyle}>Gesamtkopfzahl (inkl. Minijobs)</label>
                      <input
                        type="number"
                        min="0"
                        value={pulseForm.headcount_total}
                        onChange={(e) =>
                          setPulseForm((p) => ({
                            ...p,
                            headcount_total: Math.max(0, parseInt(e.target.value || '0', 10))
                          }))
                        }
                        style={inputStyle}
                      />
                    </div>

                    <div style={{ gridColumn: '1 / -1' }}>
                      <label style={labelStyle}>Vollzeit-Richtwert nach Kündigungsschutzgesetz (§ 23 KSchG)</label>
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          fontWeight: 800,
                          fontSize: '12.5px',
                          backgroundColor: pulseRichtwert > 10 ? orangeSoftBg : softBlueBg,
                          border: `1px solid ${pulseRichtwert > 10 ? orangeBorder : accentBlue}`,
                          color: pulseRichtwert > 10 ? orangeAccent : accentBlue
                        }}
                      >
                        {pulseRichtwert.toFixed(2)} von max. 10,00 ({pulseRichtwert > 10 ? 'Kündigungsschutzgesetz aktiv' : 'Kleinbetrieb bis 10,00'})
                      </div>
                    </div>

                    <div style={{ gridColumn: '1 / -1', padding: '12px', borderRadius: '8px', background: theme.inputBg, border: `1px solid ${theme.border}`, display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                        <strong style={{ fontSize: '12.5px', color: theme.textMain }}>
                          Steuerberater-Mitwirkung (ELSTER-Abfrage für § 149 AO / § 325 HGB)
                        </strong>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 700, color: accentBlue, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            style={{ accentColor: primaryBlue }}
                            checked={Boolean(pulseForm.has_tax_advisor)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setPulseForm((p) => ({
                                ...p,
                                has_tax_advisor: checked,
                                tax_advisor_prepares_annual: checked ? true : false
                              }));
                            }}
                          />
                          <span>Steuerberater vorhanden</span>
                        </label>
                      </div>

                      {pulseForm.has_tax_advisor && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '10px', alignItems: 'center' }}>
                          <input
                            type="text"
                            value={pulseForm.tax_advisor_name || ''}
                            onChange={(e) => setPulseForm((p) => ({ ...p, tax_advisor_name: e.target.value }))}
                            placeholder="Name der Steuerkanzlei (optional)"
                            style={inputStyle}
                          />
                          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 700, color: theme.textMain, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              style={{ accentColor: primaryBlue }}
                              checked={Boolean(pulseForm.tax_advisor_prepares_annual)}
                              onChange={(e) => setPulseForm((p) => ({ ...p, tax_advisor_prepares_annual: e.target.checked }))}
                            />
                            <span>Erstellt auch die Jahresabschlüsse (Frist übernächstes Jahr)</span>
                          </label>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: '8px' }}>
                <button
                  type="button"
                  onClick={() => setPulseModalMandant(null)}
                  style={{
                    padding: '10px 16px',
                    borderRadius: '8px',
                    border: `1px solid ${theme.border}`,
                    background: theme.cardBg,
                    color: theme.textMain,
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  disabled={savingPulse}
                  style={{
                    padding: '10px 18px',
                    borderRadius: '8px',
                    border: `1px solid ${primaryBlue}`,
                    background: primaryBlue,
                    color: '#FFFFFF',
                    fontWeight: 800,
                    cursor: savingPulse ? 'wait' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                >
                  <Icon name="check" size={16} />
                  <span>{savingPulse ? 'Speichere...' : 'Parameter für 90 Tage bestätigen'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --- KOPFBEREICH, MANDANTEN-AUSWAHL & 90-TAGE-PULS-CHECK --- */}
      <div
        data-help="compliance_header_puls"
        style={{ ...panelStyle, border: `1px solid ${theme.border}` }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <h2 style={{ margin: 0, color: theme.textMain, fontSize: '19px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Icon name="alert" size={22} style={{ color: accentBlue }} />
              <span>SONAR COMPLIANCE RADAR &amp; BOARDROOM</span>
            </h2>
            <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: theme.textMuted }}>
              Organhaftungs-Prävention, Branchen- &amp; Betriebssicherheitspflichten, Mitarbeiter-Schwellenwerte und Beschluss-Generator
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', width: '100%', maxWidth: 'fit-content' }}>
            <select
              value={activeMandant?.id || ''}
              onChange={(e) => setSelectedMandantId(e.target.value)}
              style={{ ...inputStyle, width: 'auto', minWidth: 'min(100%, 240px)', flex: '1 1 220px', fontWeight: 700 }}
            >
              {mandanten.map((m) => {
                const cp = getSafeProfile(m);
                return (
                  <option key={m.id} value={m.id}>
                    {m.firmenname} ({cp.rechtsform}{cp.compliance_disabled || cp.rechtsform === 'Privat' ? ' – Compliance aus' : ` • ${cp.headcount_total} MA`})
                  </option>
                );
              })}
            </select>

            {activeMandant && (
              <button
                type="button"
                onClick={() => {
                  setPulseModalMandant(activeMandant);
                  setPulseForm(activeProfile);
                }}
                style={isPulseCheckDue ? outlineOrangeBtnStyle : outlineBlueBtnStyle}
              >
                <Icon name="settings" size={14} />
                <span>
                  {isPulseCheckDue
                    ? 'Mitarbeiter & Puls-Check anpassen (90-Tage-Check fällig)'
                    : 'Mitarbeiter & Puls-Check anpassen'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* WENN PRIVAT ODER COMPLIANCE DEAKTIVIERT IST */}
        {activeMandant && (activeProfile.compliance_disabled || activeProfile.rechtsform === 'Privat') ? (
          <div
            style={{
              marginTop: '16px',
              padding: '16px',
              borderRadius: '8px',
              background: theme.inputBg,
              border: `1px solid ${theme.border}`,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px'
            }}
          >
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: theme.textMain }}>
                Compliance-Überwachung ist für „{activeMandant.firmenname}“ ({activeProfile.rechtsform}) deaktiviert.
              </div>
              <div style={{ fontSize: '12px', color: theme.textMuted, marginTop: '4px' }}>
                Für private Einträge werden keine gewerblichen Behördenfristen oder Arbeitgeber-Schwellenwerte ausgelöst.
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setPulseModalMandant(activeMandant);
                setPulseForm(activeProfile);
              }}
              style={outlineBlueBtnStyle}
            >
              Einstellungen ändern
            </button>
          </div>
        ) : (
          activeMandant && (
            <div
              style={{
                marginTop: '16px',
                paddingTop: '14px',
                borderTop: `1px solid ${theme.border}`,
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
                gap: '12px'
              }}
            >
              <div style={{ padding: '12px 14px', borderRadius: '8px', background: theme.inputBg, border: `1px solid ${theme.border}` }}>
                <div style={{ fontSize: '11px', color: theme.textMuted, textTransform: 'uppercase', fontWeight: 700 }}>
                  Rechtsform &amp; Branche (WZ 2008)
                </div>
                <div style={{ fontSize: '14px', fontWeight: 700, color: theme.textMain, marginTop: '4px' }}>
                  {activeProfile.rechtsform} | WZ {activeProfile.wz_code}
                </div>
              </div>

              <div style={{ padding: '12px 14px', borderRadius: '8px', background: theme.inputBg, border: `1px solid ${theme.border}` }}>
                <div style={{ fontSize: '11px', color: theme.textMuted, textTransform: 'uppercase', fontWeight: 700 }}>
                  Beschäftigte (Kopfzahl)
                </div>
                <div style={{ fontSize: '14px', fontWeight: 700, color: theme.textMain, marginTop: '4px' }}>
                  {activeProfile.headcount_total} Mitarbeiter (inkl. Minijobs)
                </div>
              </div>

              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  background: activeKSchGRichtwert > 10 ? orangeSoftBg : theme.inputBg,
                  border: `1px solid ${activeKSchGRichtwert > 10 ? orangeBorder : theme.border}`
                }}
              >
                <div style={{ fontSize: '11px', color: theme.textMuted, textTransform: 'uppercase', fontWeight: 700 }}>
                  Vollzeit-Richtwert (§ 23 KSchG)
                </div>
                <div
                  style={{
                    fontSize: '14px',
                    fontWeight: 700,
                    color: activeKSchGRichtwert > 10 ? orangeAccent : accentBlue,
                    marginTop: '4px'
                  }}
                >
                  {activeKSchGRichtwert.toFixed(2)} / 10,00 ({activeKSchGRichtwert > 10 ? 'KSchG aktiv' : 'Kleinbetrieb'})
                </div>
              </div>

              <div style={{ padding: '12px 14px', borderRadius: '8px', background: theme.inputBg, border: `1px solid ${theme.border}` }}>
                <div style={{ fontSize: '11px', color: theme.textMuted, textTransform: 'uppercase', fontWeight: 700 }}>
                  Steuerberater &amp; Jahresabschluss
                </div>
                <div style={{ fontSize: '13.5px', fontWeight: 700, color: activeProfile.has_tax_advisor ? accentBlue : orangeAccent, marginTop: '4px' }}>
                  {activeProfile.has_tax_advisor
                    ? `${activeProfile.tax_advisor_name || 'Steuerberater aktiv'}${activeProfile.tax_advisor_prepares_annual ? ' • Frist übernächstes Jahr' : ' • Ohne JA'}`
                    : 'Ohne StB (Eigenfrist)'}
                </div>
              </div>

              <div style={{ padding: '12px 14px', borderRadius: '8px', background: theme.inputBg, border: `1px solid ${theme.border}` }}>
                <div style={{ fontSize: '11px', color: theme.textMuted, textTransform: 'uppercase', fontWeight: 700 }}>
                  Letzter 90-Tage-Puls-Check
                </div>
                <div style={{ fontSize: '14px', fontWeight: 700, color: isPulseCheckDue ? orangeAccent : theme.textMain, marginTop: '4px' }}>
                  {activeProfile.last_pulse_check_at
                    ? new Date(activeProfile.last_pulse_check_at).toLocaleDateString('de-DE')
                    : 'Noch nicht bestätigt'}
                </div>
              </div>
            </div>
          )
        )}
      </div>

      {/* HAUPTINHALTE NUR WENN COMPLIANCE NICHT DEAKTIVIERT IST */}
      {activeMandant && !activeProfile.compliance_disabled && activeProfile.rechtsform !== 'Privat' && (
        <>
          {/* --- SEKTION 1: BRANCHENSPEZIFISCHE BETRIEBS- & PRÜFPFLICHTEN --- */}
          {activeBranchObj && activeBranchObj.specificObligations && activeBranchObj.specificObligations.length > 0 && (
            <div data-help="compliance_branchen_1" style={{ ...panelStyle, border: `1px solid ${openSections.sec1 ? accentBlue : theme.border}`, padding: openSections.sec1 ? '20px' : '14px 20px' }}>
              <div
                onClick={() => toggleSection('sec1')}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px',
                  cursor: 'pointer',
                  userSelect: 'none'
                }}
              >
                <h3 style={{ margin: 0, color: theme.textMain, fontSize: '16px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Icon name="shield" size={18} style={{ color: accentBlue }} />
                  <span>1. Branchen- &amp; Betriebssicherheits-Pflichten ({activeBranchObj.specificObligations.length})</span>
                </h3>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSection('sec1');
                  }}
                  style={getSectionToggleBtnStyle(openSections.sec1)}
                >
                  <span>{openSections.sec1 ? 'Zuklappen' : 'Anzeigen'}</span>
                  <Icon name={openSections.sec1 ? 'down' : 'right'} size={15} />
                </button>
              </div>

              {openSections.sec1 && (
                <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                    <p style={{ margin: 0, fontSize: '12px', color: theme.textMuted }}>
                      {activeBranchObj.label} • BG: {activeBranchObj.bgName} | {activeBranchObj.isSchwarzArbG ? 'Branche unterliegt § 2a SchwarzArbG' : 'Reguläre Gewerbeaufsicht'}
                    </p>

                    <button
                      type="button"
                      disabled={creatingWiedervorlageId === `${activeMandant.id}_Branchenpflichten (${activeBranchObj.code})`}
                      onClick={() =>
                        handleCreateComplianceWiedervorlage(
                          `Branchenpflichten (${activeBranchObj.code})`,
                          '§ 14 BetrSichV, DGUV Vorschrift 3, ArbSchG',
                          activeBranchObj.specificObligations.join('\n• '),
                          null
                        )
                      }
                      style={outlineBlueBtnStyle}
                    >
                      + Branchen-Prüfliste als Wiedervorlage-Akte anlegen
                    </button>
                  </div>

                  <div style={{ padding: '14px 16px', borderRadius: '8px', background: theme.inputBg, border: `1px solid ${theme.border}` }}>
                    <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', color: theme.textMain, lineHeight: '1.6' }}>
                      {activeBranchObj.specificObligations.map((ob, idx) => (
                        <li key={idx} style={{ marginBottom: '6px' }}>
                          {ob}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* --- SEKTION 2: MITARBEITER-SCHWELLENWERT-MATRIX --- */}
          <div data-help="compliance_schwellen_2" style={{ ...panelStyle, border: `1px solid ${openSections.sec2 ? accentBlue : theme.border}`, padding: openSections.sec2 ? '20px' : '14px 20px' }}>
            <div
              onClick={() => toggleSection('sec2')}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '10px',
                cursor: 'pointer',
                userSelect: 'none'
              }}
            >
              <h3 style={{ margin: 0, color: theme.textMain, fontSize: '16px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="alert" size={18} style={{ color: accentBlue }} />
                <span>2. Gesetzliche Mitarbeiter-Schwellenwerte ({HEADCOUNT_THRESHOLDS.length})</span>
              </h3>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSection('sec2');
                }}
                style={getSectionToggleBtnStyle(openSections.sec2)}
              >
                <span>{openSections.sec2 ? 'Zuklappen' : 'Anzeigen'}</span>
                <Icon name={openSections.sec2 ? 'down' : 'right'} size={15} />
              </button>
            </div>

            {openSections.sec2 && (
              <div style={{ marginTop: '14px' }}>
                <p style={{ margin: '0 0 16px 0', fontSize: '12px', color: theme.textMuted }}>
                  Zeigt alle gesetzlichen Schwellenwerte von 1 bis 50+ Mitarbeitern für „{activeMandant.firmenname}“.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {HEADCOUNT_THRESHOLDS.map((th, idx) => {
                    const currentVal = th.metric === 'fte_kschg' ? activeKSchGRichtwert : Number(activeProfile.headcount_total || 0);
                    const isTriggered = currentVal >= th.threshold;

                    return (
                      <div
                        key={idx}
                        style={{
                          padding: '14px 16px',
                          borderRadius: '8px',
                          border: `1px solid ${isTriggered ? orangeBorder : theme.border}`,
                          borderLeft: `4px solid ${isTriggered ? orangeAccent : theme.border}`,
                          background: theme.inputBg,
                          opacity: isTriggered ? 1 : 0.8
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span
                              style={{
                                padding: '2px 8px',
                                borderRadius: '5px',
                                fontSize: '10.5px',
                                fontWeight: 800,
                                textTransform: 'uppercase',
                                background: isTriggered ? orangeSoftBg : 'transparent',
                                border: `1px solid ${isTriggered ? orangeBorder : theme.border}`,
                                color: isTriggered ? orangeAccent : theme.textMuted
                              }}
                            >
                              {isTriggered ? 'Schwelle erreicht / aktiv' : `Ab Schwelle ${th.threshold}`}
                            </span>
                            <strong style={{ fontSize: '14px', color: theme.textMain }}>{th.title}</strong>
                          </div>

                          {isTriggered && (
                            <button
                              type="button"
                              disabled={creatingWiedervorlageId === `${activeMandant.id}_${th.title}`}
                              onClick={() =>
                                handleCreateComplianceWiedervorlage(
                                  th.title,
                                  th.legalBasis,
                                  th.obligations.join('\n• '),
                                  null
                                )
                              }
                              style={outlineBlueBtnStyle}
                            >
                              + Als Wiedervorlage-Akte anlegen
                            </button>
                          )}
                        </div>

                        <div style={{ fontSize: '11.5px', color: theme.textMuted, marginBottom: '8px' }}>
                          Rechtsgrundlagen: <strong>{th.legalBasis}</strong>
                        </div>

                        <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '12.5px', color: theme.textMain, lineHeight: '1.5' }}>
                          {th.obligations.map((ob, oIdx) => (
                            <li key={oIdx} style={{ marginBottom: '4px' }}>
                              {ob}
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* --- SEKTION 3: UNTERJÄHRIGER BEHÖRDEN-, ABGABEN- & FRISTEN-TICKER --- */}
          <div data-help="compliance_ticker_3" style={{ ...panelStyle, border: `1px solid ${openSections.sec3 ? accentBlue : theme.border}`, padding: openSections.sec3 ? '20px' : '14px 20px' }}>
            <div
              onClick={() => toggleSection('sec3')}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '10px',
                cursor: 'pointer',
                userSelect: 'none'
              }}
            >
              <h3 style={{ margin: 0, color: theme.textMain, fontSize: '16px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="folder" size={18} style={{ color: accentBlue }} />
                <span>3. Unterjähriger Behörden-, Abgaben- &amp; Fristen-Ticker ({applicableDeadlines.length})</span>
              </h3>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSection('sec3');
                }}
                style={getSectionToggleBtnStyle(openSections.sec3)}
              >
                <span>{openSections.sec3 ? 'Zuklappen' : 'Anzeigen'}</span>
                <Icon name={openSections.sec3 ? 'down' : 'right'} size={15} />
              </button>
            </div>

            {openSections.sec3 && (
              <div style={{ marginTop: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
                  <p style={{ margin: 0, fontSize: '12px', color: theme.textMuted }}>
                    Zeigt aktuell anstehende Fristen im 3-Monats-Vorlauf (max. 90 Tage vor Abgabe) für „{activeMandant.firmenname}“.
                  </p>
                  {(hiddenLaterCount > 0 || showFutureDeadlinesOver90d) && (
                    <button
                      type="button"
                      onClick={() => setShowFutureDeadlinesOver90d(!showFutureDeadlinesOver90d)}
                      style={outlineBlueBtnStyle}
                    >
                      {showFutureDeadlinesOver90d
                        ? 'Nur 3-Monats-Vorlauf (<= 90 Tage) anzeigen'
                        : `Auch spätere Jahresfristen anzeigen (+${hiddenLaterCount})`}
                    </button>
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '12px' }}>
                  {applicableDeadlines.map((dl) => {
                    const isOverdue = dl.daysLeft <= 0;
                    const isNotice = !isOverdue && dl.daysLeft <= 30;
                    const lockKey = `${activeMandant.id}_${dl.title}`;
                    const leftBarColor = isOverdue ? dangerRed : isNotice ? orangeAccent : accentBlue;
                    const badgeColor = isOverdue ? dangerRed : isNotice ? orangeAccent : accentBlue;
                    const badgeBorder = isOverdue ? dangerBorder : isNotice ? orangeBorder : theme.border;
                    const badgeBg = isOverdue ? (isDarkMode ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2') : isNotice ? orangeSoftBg : softBlueBg;

                    return (
                      <div
                        key={dl.id}
                        style={{
                          padding: '14px 16px',
                          borderRadius: '8px',
                          border: `1px solid ${theme.border}`,
                          borderLeft: `4px solid ${leftBarColor}`,
                          background: theme.inputBg,
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          gap: '10px'
                        }}
                      >
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' }}>
                            <span
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 800,
                                padding: '2px 8px',
                                borderRadius: '5px',
                                background: badgeBg,
                                border: `1px solid ${badgeBorder}`,
                                color: badgeColor
                              }}
                            >
                              {dl.cycle === 'MONTHLY' ? 'MONATLICH' : `JÄHRLICH (${dl.formattedDate})`} • {isOverdue ? 'FÄLLIG / ÜBERFÄLLIG' : `NOCH ${dl.daysLeft} TAGE`}
                            </span>
                            <span style={{ fontSize: '11.5px', fontWeight: 700, color: theme.textMuted }}>
                              Frist: {dl.formattedDate}
                            </span>
                          </div>

                          <div style={{ fontSize: '14px', fontWeight: 800, color: theme.textMain, marginBottom: '4px' }}>
                            {dl.title}
                          </div>
                          <div style={{ fontSize: '11.5px', color: theme.textMuted, marginBottom: '6px' }}>
                            Rechtsnorm: {dl.legalBasis} {dl.dueRule ? `| Regel: ${dl.dueRule}` : ''}
                          </div>
                          <div style={{ fontSize: '12px', color: theme.textMain, lineHeight: '1.45' }}>
                            {dl.warningText}
                          </div>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
                          <button
                            type="button"
                            disabled={creatingWiedervorlageId === lockKey}
                            onClick={() =>
                              handleCreateComplianceWiedervorlage(
                                dl.title,
                                dl.legalBasis,
                                dl.warningText,
                                dl.isoDate
                              )
                            }
                            style={isOverdue ? outlineDangerBtnStyle : outlineBlueBtnStyle}
                          >
                            {creatingWiedervorlageId === lockKey
                              ? 'Lege Akte an...'
                              : '+ Als Wiedervorlage-Akte übernehmen'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* --- SEKTION 4: 1-KLICK-BOARDROOM & BESCHLUSS-GENERATOR --- */}
          <div data-help="compliance_boardroom_4" style={{ ...panelStyle, border: `1px solid ${openSections.sec4 ? accentBlue : theme.border}`, padding: openSections.sec4 ? '20px' : '14px 20px', width: '100%' }}>
            <div
              onClick={() => toggleSection('sec4')}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '10px',
                cursor: 'pointer',
                userSelect: 'none'
              }}
            >
              <h3 style={{ margin: 0, color: theme.textMain, fontSize: '16px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Icon name="cabinet" size={18} style={{ color: accentBlue }} />
                <span>4. 1-Klick-Boardroom, Einladungs- &amp; Beschluss-Generator</span>
              </h3>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSection('sec4');
                }}
                style={getSectionToggleBtnStyle(openSections.sec4)}
              >
                <span>{openSections.sec4 ? 'Zuklappen' : 'Anzeigen'}</span>
                <Icon name={openSections.sec4 ? 'down' : 'right'} size={15} />
              </button>
            </div>

            {openSections.sec4 && (
              <div style={{ marginTop: '14px' }}>
                <BeschlussGenerator
                  theme={theme}
                  mandanten={mandanten}
                  selectedMandantId={activeMandant.id}
                  setSelectedMandantId={setSelectedMandantId}
                  ladeDaten={ladeDaten}
                  showToast={showToast}
                />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
