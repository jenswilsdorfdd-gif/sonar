import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';

export default function GegnerCrm({ session, theme, gegnerListe, ladeDaten, showToast, suchbegriff }) {
  const [laedt, setLaedt] = useState(false);
  const [editGegnerId, setEditGegnerId] = useState(null);
  const [expandedId, setExpandedId] = useState(null);

  // Kompakte Startansicht: Formular & Bestandsliste standardmäßig eingeklappt
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isListOpen, setIsListOpen] = useState(false);

  useEffect(() => {
    if (suchbegriff && suchbegriff.trim() !== '') {
      setIsListOpen(true);
    }
  }, [suchbegriff]);

  const [g_name, setG_name] = useState('');
  const [g_adresse, setG_adresse] = useState('');
  const [g_fax, setG_fax] = useState('');
  const [g_email, setG_email] = useState('');
  const [g_ansprechpartnerListe, setG_ansprechpartnerListe] = useState([{ abteilung: '', name: '', telefon: '', email: '' }]);

  // Stufe 6.4b: Erkennung für den ruhigen Dark Mode (#121722) sowie Legacy-Fallback (#020617)
  const isDarkMode = theme.bg === '#121722' || theme.bg === '#020617';

  // Striktes SONAR-Farbsystem: Alles in ruhigem SONAR-Blau (Rot ausschließlich für den Lösch-Button)
  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.10)' : '#EBF4FC';
  const dangerRed = isDarkMode ? '#EF4444' : '#DC2626';
  const dangerBorder = isDarkMode ? 'rgba(239, 68, 68, 0.55)' : '#FCA5A5';

  const inputStyle = {
    width: '100%',
    padding: '11px 12px',
    boxSizing: 'border-box',
    border: `1px solid ${theme.inputBorder}`,
    borderRadius: '8px',
    fontSize: '14px',
    backgroundColor: theme.inputBg,
    color: theme.textMain,
    outline: 'none'
  };
  const labelStyle = {
    display: 'block',
    textAlign: 'left',
    fontSize: '12px',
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
    wordBreak: 'break-word',
    boxSizing: 'border-box'
  };

  const contactGrid = 'minmax(240px, 3fr) minmax(180px, 2fr) minmax(220px, 2.5fr) 50px';

  const gefilterteGegner = gegnerListe.filter((g) => {
    if (!suchbegriff || !suchbegriff.trim()) return true;
    const s = suchbegriff.toLowerCase();
    const gName = (g.name || '').toLowerCase();
    const adr = (g.adresse || '').toLowerCase();
    const mail = (g.email || g.email_zentrale || '').toLowerCase();

    let notizenStr = '';
    if (typeof g.notizen === 'string') {
      notizenStr = g.notizen.toLowerCase();
    } else if (g.notizen) {
      notizenStr = JSON.stringify(g.notizen).toLowerCase();
    }

    return gName.includes(s) || adr.includes(s) || mail.includes(s) || notizenStr.includes(s);
  });

  const speichereGegner = async (e) => {
    e.preventDefault();
    setLaedt(true);
    const payload = {
      user_id: session.user.id,
      name: g_name,
      adresse: g_adresse,
      fax: g_fax,
      email: g_email,
      notizen: JSON.stringify(g_ansprechpartnerListe)
    };

    if (editGegnerId) {
      await supabase.from('gegner').update(payload).eq('id', editGegnerId);
      showToast('Kontaktdaten aktualisiert!', 'success');
    } else {
      await supabase.from('gegner').insert([payload]);
      showToast('Neuer Kontakt gespeichert!', 'success');
    }
    resetGegnerForm(true);
    ladeDaten();
    setLaedt(false);
  };

  const resetGegnerForm = (closeForm = true) => {
    if (closeForm) setIsFormOpen(false);
    setEditGegnerId(null);
    setG_name('');
    setG_adresse('');
    setG_fax('');
    setG_email('');
    setG_ansprechpartnerListe([{ abteilung: '', name: '', telefon: '', email: '' }]);
  };

  const loescheGegner = async (id) => {
    if (!window.confirm('Diesen Kontakt komplett aus dem Verzeichnis löschen?')) return;
    await supabase.from('gegner').delete().eq('id', id);
    ladeDaten();
    showToast('Kontakt gelöscht.', 'success');
  };

  const ladeInFormularGegner = (g) => {
    setIsFormOpen(true);
    setEditGegnerId(g.id);
    setG_name(g.name || '');
    setG_adresse(g.adresse || '');
    setG_fax(g.fax || '');
    setG_email(g.email || g.email_zentrale || '');

    try {
      const parsed = typeof g.notizen === 'string' ? JSON.parse(g.notizen) : g.notizen;
      if (Array.isArray(parsed) && parsed.length > 0) {
        setG_ansprechpartnerListe(parsed);
      } else {
        setG_ansprechpartnerListe([{ abteilung: g.abteilung || '', name: g.ansprechpartner || '', telefon: g.telefon || '', email: g.email || '' }]);
      }
    } catch (_e) {
      setG_ansprechpartnerListe([{ abteilung: g.abteilung || '', name: g.ansprechpartner || '', telefon: g.telefon || '', email: g.email || '' }]);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const addAnsprechpartnerRow = () => {
    setG_ansprechpartnerListe([...g_ansprechpartnerListe, { abteilung: '', name: '', telefon: '', email: '' }]);
  };

  const removeAnsprechpartnerRow = (index) => {
    const list = [...g_ansprechpartnerListe];
    list.splice(index, 1);
    setG_ansprechpartnerListe(list.length > 0 ? list : [{ abteilung: '', name: '', telefon: '', email: '' }]);
  };

  const updateAnsprechpartnerRow = (index, field, value) => {
    const list = [...g_ansprechpartnerListe];
    list[index][field] = value;
    setG_ansprechpartnerListe(list);
  };

  const formatContactName = (abteilung, name) => {
    const a = (abteilung || '').trim();
    const n = (name || '').trim();
    if (a && n) return `${a} — ${n}`;
    if (a) return a;
    if (n) return n;
    return 'Zentrale / Allgemein';
  };

  return (
    <div>
      <style>{`
        .crm-desktop-only {
          display: initial;
        }
        .crm-mobile-only {
          display: none !important;
        }

        .crm-desktop-header {
          display: grid;
          grid-template-columns: ${contactGrid};
          gap: 15px;
          padding: 14px 20px;
          font-weight: 700;
          font-size: 12px;
          text-transform: uppercase;
          text-align: left;
          align-items: center;
        }
        .crm-main-row {
          display: grid;
          grid-template-columns: ${contactGrid};
          gap: 15px;
          align-items: center;
          width: 100%;
          padding: 14px 20px;
          cursor: pointer;
          box-sizing: border-box;
        }
        .crm-contact-row {
          display: grid;
          grid-template-columns: ${contactGrid};
          gap: 15px;
          align-items: center;
          padding: 11px 20px;
          box-sizing: border-box;
        }

        @media (max-width: 768px) {
          .crm-desktop-only {
            display: none !important;
          }
          .crm-mobile-only {
            display: flex !important;
          }

          .crm-desktop-header {
            display: none !important;
          }
          .crm-main-row {
            display: flex !important;
            flex-direction: column !important;
            align-items: stretch !important;
            padding: 14px !important;
            gap: 8px !important;
          }
          .crm-mobile-top {
            display: flex !important;
            justify-content: space-between !important;
            align-items: center !important;
            width: 100% !important;
          }
          .crm-contact-row {
            display: flex !important;
            flex-direction: column !important;
            align-items: stretch !important;
            padding: 12px 14px !important;
            gap: 6px !important;
          }
          .crm-delete-btn {
            width: 100% !important;
            justify-content: center !important;
            min-height: 42px !important;
          }
        }
      `}</style>

      {/* --- KLICKBARE KOPFLEISTE: NEUER KONTAKT / BEHÖRDE (RUHIGES SONAR-BLAU) --- */}
      <div
        onClick={() => {
          if (isFormOpen) {
            resetGegnerForm(true);
          } else {
            setIsFormOpen(true);
          }
        }}
        style={{
          background: theme.cardBg,
          border: `1px solid ${isFormOpen ? accentBlue : theme.border}`,
          borderRadius: '12px',
          padding: '14px 20px',
          marginBottom: isFormOpen ? '14px' : '16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          cursor: 'pointer',
          userSelect: 'none',
          transition: 'border-color 0.15s ease'
        }}
      >
        <h2 style={{ margin: 0, color: theme.textMain, textAlign: 'left', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '16.5px', fontWeight: 800 }}>
          <Icon name="shield" size={20} style={{ color: accentBlue }} />
          <span>
            {editGegnerId
              ? `Kontakt bearbeiten${g_name ? `: ${g_name}` : ''}`
              : 'Neuen Kontakt / Behörde anlegen'}
          </span>
        </h2>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (isFormOpen) {
              resetGegnerForm(true);
            } else {
              setIsFormOpen(true);
            }
          }}
          style={{
            background: isFormOpen ? primaryBlue : theme.cardBg,
            color: isFormOpen ? '#FFFFFF' : accentBlue,
            border: `1px solid ${isFormOpen ? primaryBlue : accentBlue}`,
            borderRadius: '8px',
            padding: '7px 13px',
            fontSize: '12.5px',
            fontWeight: 700,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            transition: 'all 0.15s ease'
          }}
        >
          <span>{isFormOpen ? 'Zuklappen' : '+ Neu anlegen / Öffnen'}</span>
          <Icon name={isFormOpen ? 'down' : 'right'} size={15} />
        </button>
      </div>

      {isFormOpen && (
        <form onSubmit={speichereGegner} style={{ ...panelStyle, marginBottom: '20px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', textAlign: 'left' }}>

            {/* 1. HAUPTDATEN DES KONTAKTS / DER BEHÖRDE */}
            <div
              data-help="gegner_hauptdaten_1"
              style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: '15px' }}
            >
              <div style={{ gridColumn: '1 / -1' }}>
                <h4 style={{ margin: 0, color: accentBlue, display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: 800 }}>
                  <Icon name="building" size={16} /> 1. Hauptdaten (Kontakt / Behörde / Geschäftspartner)
                </h4>
              </div>
              <div>
                <label style={labelStyle}>Name (Firma / Behörde / Kontakt)*</label>
                <input required value={g_name} onChange={(e) => setG_name(e.target.value)} placeholder="z. B. Finanzamt Dresden-Süd" style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Zentrale Postadresse</label>
                <input value={g_adresse} onChange={(e) => setG_adresse(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Zentrale Faxnummer</label>
                <input value={g_fax} onChange={(e) => setG_fax(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Zentrale E-Mail</label>
                <input type="email" value={g_email} onChange={(e) => setG_email(e.target.value)} placeholder="z. B. poststelle@fa-dresden.de" style={inputStyle} />
              </div>
            </div>

            {/* 2. ABTEILUNGEN & ANSPRECHPARTNER */}
            <div data-help="gegner_abteilungen_2" style={{ marginTop: '4px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '10px' }}>
                <h4 style={{ margin: 0, color: theme.textMain, display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: 800 }}>
                  <Icon name="users" size={16} style={{ color: accentBlue }} /> 2. Abteilungen &amp; Ansprechpartner
                </h4>
                <button
                  type="button"
                  onClick={addAnsprechpartnerRow}
                  style={{
                    background: primaryBlue,
                    color: '#FFFFFF',
                    border: `1px solid ${primaryBlue}`,
                    padding: '7px 13px',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    fontSize: '12px',
                    fontWeight: 700
                  }}
                >
                  + Ansprechpartner / Abteilung hinzufügen
                </button>
              </div>

              {g_ansprechpartnerListe.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    background: theme.inputBg,
                    padding: '12px',
                    borderRadius: '8px',
                    border: `1px solid ${theme.border}`,
                    marginBottom: '10px',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '10px',
                    alignItems: 'end'
                  }}
                >
                  <div style={{ flex: '1 1 min(100%, 140px)' }}>
                    <label style={labelStyle}>Abteilung</label>
                    <input value={item.abteilung} onChange={(e) => updateAnsprechpartnerRow(idx, 'abteilung', e.target.value)} placeholder="z. B. Gewerbesteuer" style={{ ...inputStyle, padding: '8px 10px' }} />
                  </div>
                  <div style={{ flex: '1 1 min(100%, 140px)' }}>
                    <label style={labelStyle}>Name Bearbeiter</label>
                    <input value={item.name} onChange={(e) => updateAnsprechpartnerRow(idx, 'name', e.target.value)} placeholder="z. B. Herr Müller" style={{ ...inputStyle, padding: '8px 10px' }} />
                  </div>
                  <div style={{ flex: '1 1 min(100%, 140px)' }}>
                    <label style={labelStyle}>Durchwahl / Tel</label>
                    <input value={item.telefon} onChange={(e) => updateAnsprechpartnerRow(idx, 'telefon', e.target.value)} placeholder="z. B. 0351/12345" style={{ ...inputStyle, padding: '8px 10px' }} />
                  </div>
                  <div style={{ flex: '1 1 min(100%, 160px)' }}>
                    <label style={labelStyle}>E-Mail</label>
                    <input value={item.email} onChange={(e) => updateAnsprechpartnerRow(idx, 'email', e.target.value)} placeholder="z. B. mueller@fa.de" style={{ ...inputStyle, padding: '8px 10px' }} />
                  </div>
                  <div>
                    {g_ansprechpartnerListe.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeAnsprechpartnerRow(idx)}
                        style={{ background: 'transparent', border: 'none', color: dangerRed, cursor: 'pointer', padding: '8px', width: '100%' }}
                        title="Zeile entfernen"
                      >
                        <Icon name="x" size={18} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '10px', marginTop: '20px', flexWrap: 'wrap' }}>
            <button
              type="submit"
              disabled={laedt}
              style={{
                padding: '12px 18px',
                background: primaryBlue,
                color: '#FFFFFF',
                border: `1px solid ${primaryBlue}`,
                borderRadius: '8px',
                cursor: laedt ? 'wait' : 'pointer',
                fontWeight: 800,
                fontSize: '14px',
                flex: '1 1 auto',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px'
              }}
            >
              {laedt ? 'Speichere...' : (editGegnerId ? <><Icon name="check" size={16} /> Änderungen speichern</> : '+ Kontakt speichern')}
            </button>
            <button
              type="button"
              onClick={() => {
                resetGegnerForm(true);
                setExpandedId(null);
              }}
              style={{
                padding: '12px 18px',
                background: theme.cardBg,
                color: theme.textMain,
                border: `1px solid ${theme.border}`,
                borderRadius: '8px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '14px',
                flex: '1 1 auto'
              }}
            >
              {editGegnerId ? 'Abbrechen & schließen' : 'Eingabemaske schließen'}
            </button>
          </div>
        </form>
      )}

      {/* --- KLICKBARE KOPFLEISTE: GESPEICHERTE KONTAKTE & BEHÖRDEN --- */}
      <div
        onClick={() => setIsListOpen(!isListOpen)}
        style={{
          background: theme.cardBg,
          border: `1px solid ${isListOpen ? accentBlue : theme.border}`,
          borderRadius: '12px',
          padding: '14px 20px',
          marginBottom: isListOpen ? '14px' : '0',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          cursor: 'pointer',
          userSelect: 'none',
          transition: 'border-color 0.15s ease'
        }}
      >
        <h3 style={{ margin: 0, color: theme.textMain, textAlign: 'left', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '16.5px', fontWeight: 800 }}>
          <Icon name="shield" size={20} style={{ color: accentBlue }} />
          <span>Gespeicherte Kontakte &amp; Behörden ({gefilterteGegner.length})</span>
        </h3>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsListOpen(!isListOpen);
          }}
          style={{
            background: isListOpen ? primaryBlue : theme.cardBg,
            color: isListOpen ? '#FFFFFF' : accentBlue,
            border: `1px solid ${isListOpen ? primaryBlue : accentBlue}`,
            borderRadius: '8px',
            padding: '7px 13px',
            fontSize: '12.5px',
            fontWeight: 700,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            transition: 'all 0.15s ease'
          }}
        >
          <span>{isListOpen ? 'Zuklappen' : 'Anzeigen'}</span>
          <Icon name={isListOpen ? 'down' : 'right'} size={15} />
        </button>
      </div>

      {/* GESPEICHERTE KONTAKTE */}
      {isListOpen && (
        <div
          data-help="gegner_liste_overview"
          style={{ borderRadius: '12px', border: `1px solid ${theme.border}`, overflow: 'hidden', background: theme.cardBg, width: '100%', boxSizing: 'border-box' }}
        >
          <div style={{ width: '100%' }}>

            {/* DESKTOP HEADER */}
            <div className="crm-desktop-header" style={{ background: theme.inputBg, borderBottom: `1px solid ${theme.border}`, color: theme.textMuted }}>
              <div>Kontakt / Behörde</div>
              <div>Telefon / Fax</div>
              <div>E-Mail</div>
              <div style={{ textAlign: 'center' }}>Aktion</div>
            </div>

            {/* ITEM ROWS */}
            {gefilterteGegner.map((g) => {
              const isExpanded = expandedId === g.id;
              const isActive = editGegnerId === g.id;
              let ansList = [];

              try {
                const parsed = typeof g.notizen === 'string' ? JSON.parse(g.notizen) : g.notizen;
                if (Array.isArray(parsed)) ansList = parsed;
              } catch (_e) {}

              return (
                <div
                  key={g.id}
                  style={{
                    borderBottom: `1px solid ${theme.border}`,
                    borderLeft: (isExpanded || isActive) ? `4px solid ${accentBlue}` : '4px solid transparent',
                    background: (isExpanded || isActive) ? softBlueBg : theme.cardBg,
                    transition: 'background-color 0.15s ease, border-color 0.15s ease',
                    margin: 0,
                    textAlign: 'left',
                    width: '100%',
                    boxSizing: 'border-box'
                  }}
                >
                  {/* HAUPTZEILE */}
                  <div
                    className="crm-main-row"
                    onClick={() => { ladeInFormularGegner(g); setExpandedId(isExpanded ? null : g.id); }}
                  >
                    {/* SPALTE 1 DESKTOP: REINER NAME */}
                    <div className="crm-desktop-only" style={{ overflow: 'hidden' }}>
                      <strong style={{ color: accentBlue, fontSize: '14px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'block' }}>
                        {g.name}
                      </strong>
                    </div>

                    {/* MOBILER KOPF (NAME + PFEIL RECHTS) */}
                    <div className="crm-mobile-only crm-mobile-top">
                      <strong style={{ color: accentBlue, fontSize: '14px' }}>{g.name}</strong>
                      <div style={{ color: (isExpanded || isActive) ? accentBlue : theme.textMuted, paddingLeft: '8px' }}>
                        <Icon name={isExpanded ? 'down' : 'right'} size={20} />
                      </div>
                    </div>

                    {/* SPALTE 2: TELEFON / FAX */}
                    <span style={{ fontSize: '13px', color: theme.textMain, display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      <Icon name="phone" size={14} style={{ color: theme.textMuted, flexShrink: 0 }} /> {g.fax || g.telefon || '-'}
                    </span>

                    {/* SPALTE 3: E-MAIL */}
                    <span style={{ fontSize: '13px', color: theme.textMain, display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      <Icon name="mail" size={14} style={{ color: theme.textMuted, flexShrink: 0 }} /> {g.email || g.email_zentrale || '-'}
                    </span>

                    {/* SPALTE 4 DESKTOP: AKTION / CHEVRON GANZ RECHTS */}
                    <div className="crm-desktop-only" style={{ color: (isExpanded || isActive) ? accentBlue : theme.textMuted, textAlign: 'center' }}>
                      <Icon name={isExpanded ? 'down' : 'right'} size={20} />
                    </div>
                  </div>

                  {/* AUFGEKLAPPTE KONTAKTLISTE */}
                  {isExpanded && (
                    <div style={{ cursor: 'default', background: theme.cardBg, width: '100%', boxSizing: 'border-box' }} onClick={(e) => e.stopPropagation()}>

                      {g.adresse && (
                        <div style={{ padding: '9px 20px', fontSize: '12.5px', color: theme.textMain, display: 'flex', alignItems: 'center', gap: '6px', borderTop: `1px dashed ${theme.border}`, background: theme.inputBg }}>
                          <Icon name="map" size={13} style={{ color: accentBlue, flexShrink: 0 }} /> {g.adresse}
                        </div>
                      )}

                      <div style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
                        {ansList.length > 0 ? (
                          ansList.map((ans, idx) => (
                            <div
                              key={idx}
                              className="crm-contact-row"
                              style={{
                                borderTop: `1px solid ${theme.border}`,
                                background: theme.cardBg
                              }}
                            >
                              <span style={{ fontSize: '13px', color: theme.textMain, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {formatContactName(ans.abteilung, ans.name)}
                              </span>
                              <span style={{ fontSize: '12.5px', color: theme.textMain, display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                <Icon name="phone" size={12} style={{ color: theme.textMuted, flexShrink: 0 }} /> {ans.telefon || '-'}
                              </span>
                              <span style={{ fontSize: '12.5px', color: theme.textMain, display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                <Icon name="mail" size={12} style={{ color: theme.textMuted, flexShrink: 0 }} /> {ans.email || '-'}
                              </span>
                              <div className="crm-desktop-only"></div>
                            </div>
                          ))
                        ) : (
                          <div style={{ padding: '12px 20px', fontSize: '12.5px', color: theme.textMuted, borderTop: `1px solid ${theme.border}` }}>
                            Keine weiteren Ansprechpartner hinterlegt.
                          </div>
                        )}
                      </div>

                      <div style={{ padding: '12px 20px 16px 20px', textAlign: 'right', borderTop: `1px dashed ${theme.border}` }}>
                        <button
                          type="button"
                          className="crm-delete-btn"
                          onClick={() => loescheGegner(g.id)}
                          style={{
                            background: theme.cardBg,
                            border: `1px solid ${dangerBorder}`,
                            color: dangerRed,
                            padding: '8px 14px',
                            borderRadius: '8px',
                            cursor: 'pointer',
                            fontSize: '12px',
                            fontWeight: 700,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}
                        >
                          <Icon name="trash" size={14} /> Kontakt löschen
                        </button>
                      </div>

                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
