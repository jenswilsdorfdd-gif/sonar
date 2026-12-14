// src/LegalModal.jsx
// AUSGELAGERTES 4-TAB RECHTS-, DATENSCHUTZ-, LIZENZ- & BARRIEREFREIHEITS-MODAL (SONAR COCKPIT)
// Stand: 14.12.2026 | Abgeglichen mit SONAR Rechtspaket v1.0 (B2B-SaaS-AGB, AVV, Subprocessors, Datenschutz, Impressum/BFSG)
// - Zieht sämtliche Anbieter-, Impressums-, Gerichtsstands-, Aufsichtsbehörden- & Schutzrechtsangaben dynamisch aus src/config/sonarLegalConfig.js
// - Enthält abmahnsichere technische Architektur- & Vertrauens-Siegel (§ 5 UWG konform)
// - Erfüllt WCAG 2.1 AA / BITV 2.0 / BFSG-Standards (Dialog-Semantik, ARIA-Tabs, ESC-Schließen, Fokus- & Ruhemodus-Schalter)

import React, { useState, useEffect } from 'react';
import Icon from './Icon';
import { getActiveLegalOperator, LEGAL_PACKAGE_META } from './config/sonarLegalConfig';

const COCKPIT_A11Y_FOCUS_KEY = 'sonar_cockpit_a11y_focus';
const COCKPIT_A11Y_MOTION_KEY = 'sonar_cockpit_a11y_reduce_motion';
const COCKPIT_A11Y_UNDERLINE_KEY = 'sonar_cockpit_a11y_underline';

export function applyCockpitA11yPreferences() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  try {
    const strongFocus = window.localStorage.getItem(COCKPIT_A11Y_FOCUS_KEY) === '1';
    const reduceMotion = window.localStorage.getItem(COCKPIT_A11Y_MOTION_KEY) === '1';
    const underlineLinks = window.localStorage.getItem(COCKPIT_A11Y_UNDERLINE_KEY) === '1';

    document.documentElement.classList.toggle('sonar-a11y-strong-focus', strongFocus);
    document.documentElement.classList.toggle('sonar-a11y-reduce-motion', reduceMotion);
    document.documentElement.classList.toggle('sonar-a11y-underline', underlineLinks);

    const styleId = 'sonar-cockpit-a11y-styles';
    let styleEl = document.getElementById(styleId);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `
      button:focus-visible,
      a:focus-visible,
      input:focus-visible,
      select:focus-visible,
      textarea:focus-visible,
      [tabindex]:focus-visible {
        outline: 2px solid #00e5ff !important;
        outline-offset: 2px !important;
      }
      html.sonar-a11y-strong-focus button:focus-visible,
      html.sonar-a11y-strong-focus a:focus-visible,
      html.sonar-a11y-strong-focus input:focus-visible,
      html.sonar-a11y-strong-focus select:focus-visible,
      html.sonar-a11y-strong-focus textarea:focus-visible,
      html.sonar-a11y-strong-focus [tabindex]:focus-visible {
        outline: 3px solid #facc15 !important;
        outline-offset: 3px !important;
        box-shadow: 0 0 0 5px rgba(250, 204, 21, 0.28) !important;
      }
      html.sonar-a11y-underline a,
      html.sonar-a11y-underline footer button {
        text-decoration: underline !important;
        text-underline-offset: 3px !important;
      }
      html.sonar-a11y-reduce-motion *,
      html.sonar-a11y-reduce-motion *::before,
      html.sonar-a11y-reduce-motion *::after {
        animation-duration: 0.001ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.001ms !important;
        scroll-behavior: auto !important;
      }
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
          animation-duration: 0.001ms !important;
          animation-iteration-count: 1 !important;
          transition-duration: 0.001ms !important;
          scroll-behavior: auto !important;
        }
      }
    `;
  } catch (_e) {
    // Privatmodus ignorieren
  }
}

export default function LegalModal({
  legalModalTab,
  setLegalModalTab,
  theme,
  activeColor = '#00e5ff',
  isDarkMode = true
}) {
  const [desktopHelpSplit, setDesktopHelpSplit] = useState(false);
  const [strongFocus, setStrongFocus] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [underlineLinks, setUnderlineLinks] = useState(false);

  // Initialisiert gespeicherte Barrierefreiheits-Optionen beim Laden
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      setStrongFocus(window.localStorage.getItem(COCKPIT_A11Y_FOCUS_KEY) === '1');
      setReduceMotion(window.localStorage.getItem(COCKPIT_A11Y_MOTION_KEY) === '1');
      setUnderlineLinks(window.localStorage.getItem(COCKPIT_A11Y_UNDERLINE_KEY) === '1');
    } catch (_e) {}
    applyCockpitA11yPreferences();
  }, []);

  // Berücksichtigt ein geöffnetes 1/3-Live-Hilfe-Dock auf Desktop-Bildschirmen ohne Layout-Verschiebung
  useEffect(() => {
    const checkSplit = () => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;
      setDesktopHelpSplit(
        window.innerWidth > 1024 && document.body.classList.contains('sonar-live-help-desktop')
      );
    };
    checkSplit();
    window.addEventListener('resize', checkSplit);
    let obs = null;
    if (typeof document !== 'undefined' && document.body) {
      obs = new MutationObserver(checkSplit);
      obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
    return () => {
      window.removeEventListener('resize', checkSplit);
      if (obs) obs.disconnect();
    };
  }, []);

  // ESC-Taste schließt den Dialog barrierefrei nach WCAG 2.1 AA
  useEffect(() => {
    if (!legalModalTab || typeof window === 'undefined') return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setLegalModalTab(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [legalModalTab, setLegalModalTab]);

  if (!legalModalTab) return null;

  const op = getActiveLegalOperator();
  const urls = LEGAL_PACKAGE_META?.publicUrls || {};
  const legalVersion = LEGAL_PACKAGE_META?.version || '1.0';
  const legalStand = LEGAL_PACKAGE_META?.stand || '14.12.2026';

  const safeTheme = theme || {
    cardBg: '#0f172a',
    inputBg: '#020617',
    border: '#1e293b',
    textMain: '#ffffff',
    textMuted: '#94a3b8'
  };

  const toggleA11yOption = (storageKey, currentVal, setter) => {
    const next = !currentVal;
    setter(next);
    try {
      window.localStorage.setItem(storageKey, next ? '1' : '0');
    } catch (_e) {}
    applyCockpitA11yPreferences();
  };

  const trustSeals = [
    {
      title: 'Lokaler Privacy-Shield',
      detail: 'Stammdaten, IBAN & Steuernummern clientseitig maskiert'
    },
    {
      title: 'Zero-Standing-Access & RLS',
      detail: 'Mandantenisolierte EU-DB • 60-Min-Break-Glass nur auf Freigabe'
    },
    {
      title: 'DSGVO, EU-KI-VO & Data Act',
      detail: '0 Werbe-Tracker • Human-in-the-Loop • 1-Klick-ZIP-Export'
    },
    {
      title: 'WCAG 2.1 AA orientiert',
      detail: 'Tastaturbedienbar, kontraststark & Live-Bedienhilfe'
    }
  ];

  const tabs = [
    { id: 'impressum', label: 'Impressum (§ 5 DDG)' },
    { id: 'datenschutz', label: 'Datenschutz & KI-Transparenz (DSGVO / KI-VO)' },
    { id: 'haftung', label: 'B2B-AGB, Haftung & EU Data Act' },
    { id: 'barrierefreiheit', label: 'Barrierefreiheit (BFSG / WCAG 2.1 AA)' }
  ];

  const linkStyle = {
    color: activeColor,
    textDecoration: 'underline',
    fontWeight: 600
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sonar-legal-modal-title"
      data-sonar-modal-root="true"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: desktopHelpSplit ? '33.333%' : 0,
        bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.85)',
        zIndex: 10060,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px'
      }}
      onClick={() => setLegalModalTab(null)}
    >
      <div
        style={{
          background: safeTheme.cardBg,
          border: `1px solid ${safeTheme.border}`,
          borderRadius: '14px',
          maxWidth: '940px',
          width: '100%',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 20px 50px rgba(0,0,0,0.75)',
          textAlign: 'left'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* MODAL HEADER + ABMAHNSICHERE VERTRAUENS-SIEGEL + 4-TAB-AUSWAHL */}
        <div
          style={{
            padding: '16px 22px',
            background: safeTheme.inputBg,
            borderBottom: `1px solid ${safeTheme.border}`,
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
            <strong
              id="sonar-legal-modal-title"
              style={{ color: safeTheme.textMain, fontSize: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}
            >
              <Icon name="shield" size={20} style={{ color: activeColor }} />
              Rechtliche Hinweise, Datenschutz, AGB &amp; Barrierefreiheit (SONAR COCKPIT · v{legalVersion})
            </strong>
            <button
              type="button"
              aria-label="Rechts- und Datenschutz-Dialog schließen"
              onClick={() => setLegalModalTab(null)}
              style={{
                background: 'transparent',
                border: `1px solid ${safeTheme.border}`,
                color: safeTheme.textMuted,
                borderRadius: '6px',
                padding: '4px 10px',
                cursor: 'pointer',
                fontWeight: 'bold',
                fontSize: '14px'
              }}
            >
              ✕
            </button>
          </div>

          {/* ABMAHNSICHERE TECHNISCHE ARCHITEKTUR- & VERTRAUENS-SIEGEL (§ 5 UWG KONFORM) */}
          <div
            role="region"
            aria-label="Technische Sicherheits- und Architekturmerkmale"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))',
              gap: '8px'
            }}
          >
            {trustSeals.map((seal) => (
              <div
                key={seal.title}
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  background: safeTheme.cardBg,
                  border: `1px solid ${safeTheme.border}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px'
                }}
              >
                <span style={{ fontSize: '11.5px', fontWeight: 800, color: activeColor }}>
                  ✓ {seal.title}
                </span>
                <span style={{ fontSize: '11px', color: safeTheme.textMuted, lineHeight: 1.35 }}>
                  {seal.detail}
                </span>
              </div>
            ))}
          </div>

          <div role="tablist" aria-label="Rechtsbereiche" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {tabs.map((tab) => {
              const isSelected = legalModalTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setLegalModalTab(tab.id)}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontWeight: 'bold',
                    cursor: 'pointer',
                    border: isSelected ? `1px solid ${activeColor}` : `1px solid ${safeTheme.border}`,
                    background: isSelected ? activeColor : safeTheme.cardBg,
                    color: isSelected ? (isDarkMode ? '#000' : '#fff') : safeTheme.textMain
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* MODAL BODY */}
        <div
          role="tabpanel"
          style={{
            padding: '24px',
            overflowY: 'auto',
            color: safeTheme.textMain,
            fontSize: '13.5px',
            lineHeight: '1.65',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px'
          }}
        >
          {legalModalTab === 'impressum' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px' }}>
                <h3 style={{ margin: 0, color: activeColor, fontSize: '16px', textTransform: 'uppercase' }}>
                  ANBIETERKENNZEICHNUNG &amp; IMPRESSUM GEMÄSS § 5 DIGITALE-DIENSTE-GESETZ (DDG)
                </h3>
                <span style={{ fontSize: '11.5px', color: safeTheme.textMuted }}>
                  Stand: {legalStand} | Version {legalVersion}
                </span>
              </div>

              <div>
                <strong>1. Angaben gemäß § 5 Digitale-Dienste-Gesetz (DDG):</strong><br />
                {op.companyName}{op.brandAddition ? ` (${op.brandAddition})` : ''}<br />
                {op.representativeLabel}: {op.representativeName}{op.legalFormNote ? ` (${op.legalFormNote})` : ''}<br />
                Geschäftsanschrift: {op.addressLine}<br />
                {op.registerInfo && (
                  <>
                    {op.registerInfo}<br />
                  </>
                )}
                {op.vatId && (
                  <>
                    Umsatzsteuer-Identifikationsnummer gemäß § 27a UStG: {op.vatId}<br />
                  </>
                )}
                E-Mail: {op.contactEmail}
                {op.contactPhone && (
                  <>
                    <br />Telefon: {op.contactPhone}
                  </>
                )}
                {op.contactFax && (
                  <>
                    <br />Telefax: {op.contactFax}
                  </>
                )}
                {op.websiteUrl && (
                  <>
                    <br />Internet:{' '}
                    <a href={op.websiteUrl} target="_blank" rel="noopener noreferrer" style={linkStyle}>
                      {op.websiteUrl}
                    </a>
                  </>
                )}
              </div>

              {op.bafaConsultantId && (
                <div>
                  <strong>2. Registrierung für Fördermittelberatung &amp; redaktionelle Verantwortung (§ 18 Abs. 2 MStV):</strong><br />
                  Registrierter Unternehmensberater beim Bundesamt für Wirtschaft und Ausfuhrkontrolle (BAFA) für die Förderprogramme zur Förderung von Unternehmensberatungen für KMU (BAFA-Berater-ID: <strong>{op.bafaConsultantId}</strong>).<br />
                  {op.mstvResponsible && (
                    <>
                      Verantwortlich für journalistisch-redaktionelle Inhalte gemäß § 18 Abs. 2 MStV: {op.mstvResponsible}.
                    </>
                  )}
                </div>
              )}

              <div>
                <strong>{op.bafaConsultantId ? '3.' : '2.'} Rechtlicher Status der Software-Instanz (Managed SaaS, Mandanten-Eigenbetrieb &amp; Demo):</strong><br />
                SONAR COCKPIT ist eine proprietäre B2B-Systemlösung zur technischen Post-, Akten- und Fristenverwaltung sowie zur KI-gestützten Textentwurfs-Assistenz.
                <ul style={{ marginTop: '8px', paddingLeft: '20px' }}>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Managed-SaaS-Betrieb (Bronze / Silber / Gold):</strong> Jeder Geschäftskunde arbeitet in einem datenbankseitig streng isolierten Mandantenbereich (PostgreSQL Row Level Security) auf Grundlage der B2B-SaaS-AGB v{legalVersion} und des elektronisch geschlossenen AVV gemäß Art. 28 Abs. 9 DSGVO. Verantwortlicher für eigene Akten- und Stammdaten (Art. 4 Nr. 7 DSGVO) bleibt das Kundenunternehmen.
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Enterprise / Eigenbetrieb (Dedicated / BYOK):</strong> Bei eigenständiger Kunden-Infrastruktur oder hinterlegten kundeneigenen KI-Schlüsseln (BYOK) bleibt das jeweilige Kundenunternehmen unmittelbarer Vertragspartner der angebundenen Vorleister.
                  </li>
                  <li>
                    <strong>Test- und Demonstrationsbetrieb (Demo-Modus):</strong> Kostenfreie, zeitlich und mengenmäßig limitierte Demo-Zugänge dienen ausschließlich der unverbindlichen technischen Prüfung durch Unternehmer (§ 14 BGB).
                  </li>
                </ul>
              </div>

              <div>
                <strong>{op.bafaConsultantId ? '4.' : '3.'} B2B-Exklusivität (§ 14 BGB), RDG-/StBerG-Abgrenzung &amp; § 36 VSBG:</strong><br />
                Sämtliche Angebote richten sich ausschließlich an Unternehmer (§ 14 BGB), juristische Personen des öffentlichen Rechts und öffentlich-rechtliche Sondervermögen. {op.companyName} erbringt keine Rechtsdienstleistungen nach dem RDG und keine Hilfeleistung in Steuersachen nach dem StBerG. Eine Pflicht oder Bereitschaft zur Teilnahme an Verbraucherschlichtungsverfahren (§ 36 VSBG) besteht nicht.
              </div>

              {urls.impressum && (
                <div style={{ fontSize: '12px', color: safeTheme.textMuted, borderTop: `1px solid ${safeTheme.border}`, paddingTop: '10px' }}>
                  Vollständige öffentliche Rechtsdokumente (v{legalVersion}):{' '}
                  <a href={urls.impressum} target="_blank" rel="noopener noreferrer" style={linkStyle}>Impressum</a> ·{' '}
                  <a href={urls.datenschutz} target="_blank" rel="noopener noreferrer" style={linkStyle}>Datenschutz</a> ·{' '}
                  <a href={urls.agb} target="_blank" rel="noopener noreferrer" style={linkStyle}>B2B-AGB</a> ·{' '}
                  <a href={urls.avv} target="_blank" rel="noopener noreferrer" style={linkStyle}>AVV (Art. 28 DSGVO)</a> ·{' '}
                  <a href={urls.subprocessors} target="_blank" rel="noopener noreferrer" style={linkStyle}>Unterauftragsverarbeiter</a>
                </div>
              )}
            </>
          )}

          {legalModalTab === 'datenschutz' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px' }}>
                <h3 style={{ margin: 0, color: activeColor, fontSize: '16px', textTransform: 'uppercase' }}>
                  DATENSCHUTZERKLÄRUNG &amp; KI-TRANSPARENZHINWEISE (DSGVO / TDDDG / EU-KI-VO)
                </h3>
                <span style={{ fontSize: '11.5px', color: safeTheme.textMuted }}>
                  Stand: {legalStand} | Version {legalVersion}
                </span>
              </div>

              <div>
                <strong>1. Verantwortlicher, Rollenverteilung &amp; Datenschutz-Kontakt:</strong><br />
                Verantwortlicher (Art. 4 Nr. 7 DSGVO) für den Plattformbetrieb, Benutzer-Logins, Demo-Anfragen und Vertragsabrechnung ist {op.companyName}, {op.addressLine}, E-Mail: {op.contactEmail}{op.contactPhone ? `, Tel.: ${op.contactPhone}` : ''}. Ein betrieblicher Datenschutzbeauftragter ist nach § 38 BDSG derzeit nicht erforderlich. Für Mandanten-, Akten-, Gegner- und Belegdaten innerhalb des Cockpits handeln wir streng weisungsgebunden als Auftragsverarbeiter auf Basis des elektronisch geschlossenen AVV v{legalVersion} (Art. 28 Abs. 9 DSGVO).
              </div>

              <div>
                <strong>2. Infrastruktur, Hosting &amp; georedundante EU-Resilienz:</strong>
                <ul style={{ marginTop: '8px', paddingLeft: '20px' }}>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Datenbank, Auth &amp; Dateispeicher (EU Frankfurt):</strong> Supabase Inc. mit festem Rechenzentrumsstandort Frankfurt am Main (Deutschland), PostgreSQL Row Level Security (RLS), TLS 1.3 und AES-256.
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Georedundante Offsite-Backups &amp; EU-Fallback (Deutschland):</strong> Hetzner Online GmbH (Falkenstein / Nürnberg, ISO 27001) für tägliche AES-256-GPG-verschlüsselte Vollbackups, deutsches EU-STARTTLS-Fallback-Mail-Relay und gehärtete Standby-Frontends.
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Frontend-Auslieferung &amp; Versand-Gateways:</strong> Vercel Inc. (EU-Edge/USA, DPF/SCC) für die Web-Auslieferung; Resend (Plus Five Five, Inc., TLS/SCC) sowie Simple-Fax.de (Deutschland/EU) für den technischen E-Mail- und Cloud-Fax-Versand.
                  </li>
                  <li>
                    <strong>Null-Zahlungsdaten-Prinzip:</strong> Kein Stripe, keine Kreditkartendaten und keine SEPA-Lastschrift-Tokens – Abrechnung erfolgt ausschließlich per ZUGFeRD-E-Rechnung (EN 16931) mit EPC-GiroCode.
                  </li>
                </ul>
              </div>

              <div>
                <strong>3. Lokaler Privacy-Shield, kommerzielle KI-APIs &amp; Art. 50 EU-KI-VO:</strong>
                <ul style={{ marginTop: '8px', paddingLeft: '20px' }}>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Clientseitige Vorab-Schwärzung (Lokaler Privacy-Shield):</strong> Sensible Firmen-, Personen-, Bank-, Steuer- und Adressdaten werden noch im Browser des Nutzers durch neutrale Platzhalter-Tokens ersetzt, bevor Texte an externe KI-Schnittstellen übertragen werden. Die Rückübersetzung erfolgt ausschließlich lokal im Browser.
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Kommerzielle APIs ohne Modelltraining:</strong> Für Dokumentenanalyse und War-Room nutzen wir ausschließlich kostenpflichtige Unternehmens-APIs von Anthropic PBC (Claude) und Google Cloud (Gemini) mit vertraglicher Zero-Training-/No-Retention-Garantie (EU-SCC / DPF).
                  </li>
                  <li>
                    <strong>KI-Transparenz (Art. 50 VO (EU) 2024/1689):</strong> Alle KI-Analysen, Fristenhinweise und Entwürfe sind maschinell generierte Assistenz-Ergebnisse und bedürfen zwingend der menschlichen Prüfung und Freigabe (Human-in-the-Loop). Eine automatisierte Einzelentscheidung nach Art. 22 DSGVO findet nicht statt.
                  </li>
                </ul>
              </div>

              <div>
                <strong>4. Zero-Standing-Access, 60-Minuten-Break-Glass &amp; Verzicht auf Werbe-Tracking:</strong><br />
                Administratoren besitzen im Regelbetrieb keinen Dauerzugriff auf Mandantenakten. Ein temporärer Support-Einblick ist ausschließlich nach aktiver Kundenfreigabe im Cockpit, mit TOTP/AAL2-Pflicht, kryptografischer 60-Minuten-Befristung und lückenlosem Audit-Log möglich. Es werden keine Werbe-Cookies oder Drittanbieter-Tracker eingesetzt (§ 25 Abs. 2 Nr. 2 TDDDG); gespeichert werden ausschließlich technisch notwendige lokale Einstellungen (Theme, Barrierefreiheit, Auth-Session, ggf. 30-Tage-Partnerkennung <code>?ref=</code>).
              </div>

              <div>
                <strong>5. Demo-Modus, EU Data Act (1-Klick-ZIP-Export) &amp; Betroffenenrechte:</strong><br />
                Im Demo-Modus dürfen keine ungeschwärzten Echt-Daten Dritter oder besondere Kategorien (Art. 9 DSGVO) hochgeladen werden (Missbrauchsschutz nach Art. 6 Abs. 1 lit. f DSGVO). Produktivkunden können sämtliche Akten und Belege jederzeit kostenfrei per 1-Klick-ZIP-Export herunterladen (30 Tage Übergangsfrist nach Vertragsende). Betroffenenrechte (Art. 15–21, 7 Abs. 3 DSGVO) richten Sie an <strong>{op.contactEmail}</strong>.
                {op.supervisoryAuthority && (
                  <>
                    <br />
                    <strong>Zuständige Datenschutz-Aufsichtsbehörde (Art. 77 DSGVO):</strong> {op.supervisoryAuthority.name}, {op.supervisoryAuthority.address}, Tel.: {op.supervisoryAuthority.phone}, E-Mail: {op.supervisoryAuthority.email}.
                  </>
                )}
              </div>

              {urls.datenschutz && (
                <div style={{ fontSize: '12px', color: safeTheme.textMuted, borderTop: `1px solid ${safeTheme.border}`, paddingTop: '10px' }}>
                  Verbindliche Volltexte (v{legalVersion}):{' '}
                  <a href={urls.datenschutz} target="_blank" rel="noopener noreferrer" style={linkStyle}>Datenschutzerklärung (Volltext)</a> ·{' '}
                  <a href={urls.avv} target="_blank" rel="noopener noreferrer" style={linkStyle}>AVV inkl. TOMs (Art. 28/32 DSGVO)</a> ·{' '}
                  <a href={urls.subprocessors} target="_blank" rel="noopener noreferrer" style={linkStyle}>Anlage 3: Unterauftragsverarbeiter</a>
                </div>
              )}
            </>
          )}

          {legalModalTab === 'haftung' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px' }}>
                <h3 style={{ margin: 0, color: activeColor, fontSize: '16px', textTransform: 'uppercase' }}>
                  B2B-SAAS-AGB, HAFTUNG, RDG/STBERG-ABGRENZUNG &amp; EU DATA ACT
                </h3>
                <span style={{ fontSize: '11.5px', color: safeTheme.textMuted }}>
                  Stand: {legalStand} | Version {legalVersion}
                </span>
              </div>

              <div>
                <strong>§ 1 B2B-Exklusivität, RDG-/StBerG-Abgrenzung &amp; Trennung von BAFA-Beratung</strong><br />
                (1) Die SONAR-Plattform richtet sich ausschließlich an Unternehmer (§ 14 BGB), juristische Personen des öffentlichen Rechts und öffentlich-rechtliche Sondervermögen. Verbraucher (§ 13 BGB) sind ausgeschlossen.<br />
                (2) <strong>Keine Rechts- oder Steuerberatung:</strong> Alle KI-Analysen, Fristenhinweise und Entwürfe (inkl. War-Room) sind technische Assistenzleistungen (Art. 50 EU-KI-VO) und stellen ausdrücklich keine Rechtsdienstleistung (RDG) und keine Hilfeleistung in Steuersachen (StBerG) dar.<br />
                (3) <strong>Strikte Trennung zur BAFA-Förderberatung:</strong> Software-Setup und Lizenzen sind rechtlich, wirtschaftlich und abrechnungstechnisch vollständig von etwaigen eigenständigen Unternehmens- oder Fördermittelberatungsverträgen getrennt.
              </div>

              <div>
                <strong>§ 2 Human-in-the-Loop, Fristenverantwortung &amp; eigene Backup-Obliegenheit</strong><br />
                (1) Der Kunde prüft und gibt sämtliche KI-Entwürfe, Datenextraktionen und Fristenberechnungen vor Verwendung oder Versand eigenverantwortlich frei. Die Überwachung gesetzlicher, gerichtlicher und behördlicher Notfristen sowie die Beauftragung zugelassener Rechtsanwälte oder Steuerberater (insbesondere bei Anwaltszwang nach § 78 ZPO / § 62 Abs. 4 FGO) verbleiben allein beim Kunden.<br />
                (2) Unbeschadet der täglichen Offsite-Backups des Anbieters ist der Kunde im Rahmen seiner kaufmännischen und steuerlichen Aufbewahrungspflichten (§§ 147 AO, 257 HGB) gehalten, regelmäßig eigene lokale Sicherungen über den 1-Klick-ZIP-Export anzulegen.
              </div>

              <div>
                <strong>§ 3 Preismodell, Abrechnung (Hetzner-Prinzip), Kontingente &amp; Laufzeit</strong><br />
                (1) Alle Preise sind B2B-Nettopreise zzgl. USt.: Einrichtungspauschale (100 % Vorkasse, 10 Tage Zahlungsziel) 3.500,00 EUR (1. Modul inkl. 1. Firma), +1.500,00 EUR je weiteres Modul, +500,00 EUR je weitere Firma (Enterprise/Eigenbetrieb ab 24.000,00 EUR). Monatslizenzen: Bronze 250,00 EUR (1 Seat), Silber 450,00 EUR (bis 3 Seats), Gold 750,00 EUR (bis 10 Seats), Extra-Seat 50,00 EUR.<br />
                (2) Laufende Lizenzen und per 1-Klick gebuchte unverfallbare Zusatzpakete (+10 KI-Tiefenläufe 40,00 EUR, +100 Cloud-Fax-Seiten 20,00 EUR, +100 KI-Scans 15,00 EUR) werden nachträglich zum 1. des Folgemonats per ZUGFeRD-E-Rechnung (EN 16931) abgerechnet.<br />
                (3) Reguläre Verträge ohne Rabatt sind monatlich kündbar (1 Monat zum Monatsende). Bei Inanspruchnahme von Aktions-/Beta-/Kombi-Rabatten gilt eine Mindestlaufzeit von 12 Monaten ohne automatische Jahresverlängerung (ab Monat 13 monatlich kündbar). Bei vorzeitiger kundenseitig zu vertretender Beendigung im Beta-Tarif gilt der zeitanteilige Rückforderungsmechanismus nach § 8 Abs. 4 AGB v{legalVersion}.
              </div>

              <div>
                <strong>§ 4 Haftung, Ausschluss von § 536a Abs. 1 Alt. 1 BGB &amp; EU-Data-Act-Konformität (Art. 13 VO (EU) 2023/2854)</strong><br />
                (1) Unbeschränkte Haftung besteht bei Verletzung von Leben, Körper oder Gesundheit, bei Vorsatz und grober Fahrlässigkeit, nach ProdHaftG sowie bei ausdrücklich übernommener Garantie. Die verschuldensunabhängige Garantiehaftung für anfängliche Mängel (§ 536a Abs. 1 Alt. 1 BGB) ist ausgeschlossen.<br />
                (2) Bei leicht fahrlässiger Verletzung wesentlicher Vertragspflichten (Kardinalpflichten) haftet {op.companyName} begrenzt auf den vertragstypisch vorhersehbaren Schaden:<br />
                – Für <strong>nicht-datenbezogene Vermögensschäden</strong> begrenzt auf die vom Kunden in den letzten 12 Monaten gezahlte Netto-Vergütung (maximal 50.000,00 EUR je Schadensfall).<br />
                – Für <strong>datenbezogene Pflichtverletzungen im Sinne des Art. 13 EU Data Act</strong> gilt keine starre Betragsgrenze; die Haftung ist insoweit auf den typischen Wiederherstellungsaufwand begrenzt, der auch bei regelmäßiger eigener Datensicherung (1-Klick-ZIP-Export) entstanden wäre.<br />
                (3) Keine Haftung besteht für Schäden aus unterlassener menschlicher Endprüfung, Fristversäumnissen oder Störungen externer Tier-1-Vorleister ohne eigenes Verschulden. Im unentgeltlichen Demo-Betrieb ist die Haftung auf Vorsatz und grobe Fahrlässigkeit beschränkt.
              </div>

              <div>
                <strong>§ 5 EU Data Act (Cloud-Switching), Schutzrechte &amp; Gerichtsstand {op.jurisdictionCity}</strong><br />
                (1) Sämtliche Kundendaten gehören zu 100 % dem Kunden und können jederzeit kostenfrei ohne Wechselentgelte per 1-Klick-ZIP-Export heruntergeladen werden (30 Tage Übergangsfrist nach Vertragsende gemäß Art. 23–29 EU Data Act).<br />
                (2) Sämtliche Urheber- und Schutzrechte an Software, Algorithmen und Prompts verbleiben ausschließlich bei {op.ipHolderClause} (§§ 69a ff. UrhG, GeschGehG). Reverse Engineering, Scraping und Training fremder KI-Modelle sind untersagt.<br />
                (3) Es gilt deutsches Recht unter Ausschluss des CISG. Ausschließlicher Gerichtsstand im kaufmännischen Geschäftsverkehr ist <strong>{op.jurisdictionCity}</strong>.
              </div>

              {urls.agb && (
                <div style={{ fontSize: '12px', color: safeTheme.textMuted, borderTop: `1px solid ${safeTheme.border}`, paddingTop: '10px' }}>
                  Maßgeblich ist der vollständige Vertragstext (v{legalVersion}):{' '}
                  <a href={urls.agb} target="_blank" rel="noopener noreferrer" style={linkStyle}>Vollständige B2B-SaaS-AGB v{legalVersion}</a> ·{' '}
                  <a href={urls.avv} target="_blank" rel="noopener noreferrer" style={linkStyle}>AVV (Art. 28 DSGVO)</a>
                </div>
              )}
            </>
          )}

          {legalModalTab === 'barrierefreiheit' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px' }}>
                <h3 style={{ margin: 0, color: activeColor, fontSize: '16px', textTransform: 'uppercase' }}>
                  ERKLÄRUNG ZUR DIGITALEN BARRIEREFREIHEIT (BFSG / EN 301 549 / WCAG 2.1 AA)
                </h3>
                <span style={{ fontSize: '11.5px', color: safeTheme.textMuted }}>
                  Stand: {legalStand} | Version {legalVersion}
                </span>
              </div>

              {/* SOFORT-BEDIENHILFE FÜR DIESES ENDGERÄT (SPEICHERT REIN LOKAL IM BROWSER) */}
              <div
                style={{
                  padding: '14px 16px',
                  borderRadius: '10px',
                  background: safeTheme.inputBg,
                  border: `1px solid ${activeColor}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}
              >
                <strong style={{ fontSize: '13px', color: activeColor }}>
                  Persönliche Barrierefreiheits-Schnellsteuerung für diesen Arbeitsplatz:
                </strong>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    aria-pressed={strongFocus}
                    onClick={() => toggleA11yOption(COCKPIT_A11Y_FOCUS_KEY, strongFocus, setStrongFocus)}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '6px',
                      border: strongFocus ? '2px solid #facc15' : `1px solid ${safeTheme.border}`,
                      background: strongFocus ? 'rgba(250, 204, 21, 0.16)' : safeTheme.cardBg,
                      color: safeTheme.textMain,
                      fontSize: '12px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    {strongFocus ? '✓ Verstärkter Tastatur-Fokusring aktiv' : 'Verstärkter Tastatur-Fokusring'}
                  </button>

                  <button
                    type="button"
                    aria-pressed={underlineLinks}
                    onClick={() => toggleA11yOption(COCKPIT_A11Y_UNDERLINE_KEY, underlineLinks, setUnderlineLinks)}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '6px',
                      border: underlineLinks ? `2px solid ${activeColor}` : `1px solid ${safeTheme.border}`,
                      background: underlineLinks ? 'rgba(0, 229, 255, 0.14)' : safeTheme.cardBg,
                      color: safeTheme.textMain,
                      fontSize: '12px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    {underlineLinks ? '✓ Links & Verweise unterstrichen' : 'Links & Verweise unterstreichen'}
                  </button>

                  <button
                    type="button"
                    aria-pressed={reduceMotion}
                    onClick={() => toggleA11yOption(COCKPIT_A11Y_MOTION_KEY, reduceMotion, setReduceMotion)}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '6px',
                      border: reduceMotion ? `2px solid ${activeColor}` : `1px solid ${safeTheme.border}`,
                      background: reduceMotion ? 'rgba(0, 229, 255, 0.14)' : safeTheme.cardBg,
                      color: safeTheme.textMain,
                      fontSize: '12px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    {reduceMotion ? '✓ Animationen gestoppt' : 'Animationen & Übergänge stoppen'}
                  </button>
                </div>
                <span style={{ fontSize: '11.5px', color: safeTheme.textMuted }}>
                  Hinweis: Über den Schalter „Light Mode / Dark Mode“ oben rechts im Cockpit wechseln Sie jederzeit zwischen dunklem und hellem Arbeitskontrast. Diese Einstellungen werden ohne Cookies lokal in Ihrem Browser gespeichert.
                </span>
              </div>

              <div>
                <strong>1. Geltungsbereich &amp; freiwillige B2B-Selbstverpflichtung (§ 1 Abs. 2 BFSG):</strong><br />
                Diese Erklärung zur digitalen Barrierefreiheit gilt für die Webanwendung „SONAR COCKPIT“ ({op.companyName}). Da sich sämtliche Leistungen ausschließlich an gewerbliche Unternehmen und juristische Personen im Sinne des § 14 BGB richten, besteht keine gesetzliche Verbraucherschutz-Pflicht nach dem BFSG. Unabhängig davon entwickeln wir das Cockpit konsequent nach <strong>EN 301 549</strong>, <strong>BITV 2.0</strong> und <strong>WCAG 2.1 auf Konformitätsstufe AA</strong>.
              </div>

              <div>
                <strong>2. Umgesetzte technische Zugänglichkeitsmerkmale im Cockpit:</strong>
                <ul style={{ marginTop: '8px', paddingLeft: '20px' }}>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Kontrast &amp; Nicht-Farb-Codierung:</strong> Umschaltbares Dark-/Light-Theme mit geprüften Kontrastverhältnissen; sämtliche Fristen-, Status- und Kontingent-Ampeln (80 % / 100 % / 125 % / 150 %) kommunizieren ihren Zustand zusätzlich über eindeutige Text-Badges und Symbole.
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Tastaturbedienung &amp; Fokusführung:</strong> Alle Anmeldemasken, Reiter, Formularfelder und Dialogfenster sind per Tastatur (<code>Tab</code>, <code>Shift+Tab</code>, <code>Enter</code>, <code>Escape</code>) bedienbar und besitzen sichtbare Fokusringe (<code>:focus-visible</code>).
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Verständlichkeit &amp; Live-Bedienhilfe:</strong> Die zuschaltbare „Live-Hilfe“ im Header erläutert Eingabefelder und Schaltflächen kontextbezogen in verständlichem Geschäftsdeutsch.
                  </li>
                  <li>
                    <strong>Skalierbarkeit &amp; Bewegungsreduktion:</strong> Responsive Flex-/Grid-Layouts für verlustfreien Browser-Zoom bis 200 % sowie automatische Beachtung von <code>prefers-reduced-motion</code>.
                  </li>
                </ul>
              </div>

              <div>
                <strong>3. Umgang mit nicht-barrierefreien Fremddokumenten (OCR-Aufbereitung):</strong><br />
                Im laufenden Geschäftsbetrieb verarbeiten Nutzer häufig externe PDF-Schreiben von Behörden, Gerichten oder Vertragspartnern ohne PDF/UA-Strukturtags. Zur Überbrückung wandelt das SONAR Cockpit eingehende Dokumente automatisiert mittels Texterkennung (OCR) in durchsuchbare, screenreaderfähige Markdown-Textzwillinge (<code>.md</code>) um.
              </div>

              <div>
                <strong>4. Barriere melden, Kontakt &amp; Marktüberwachungsstelle:</strong><br />
                Sollten Ihnen Barrieren auffallen, kontaktieren Sie uns jederzeit unter <strong>{op.contactEmail}</strong>{op.contactPhone ? ` oder telefonisch unter ${op.contactPhone}` : ''} ({op.companyName}, {op.addressLine}). Wir prüfen Ihr Anliegen umgehend und melden uns innerhalb von fünf Werktagen zurück. Zuständige Marktüberwachungsstelle nach dem BFSG (soweit anwendbar) ist die Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF) in Magdeburg (Stand: {legalStand}).
              </div>

              {urls.barrierefreiheit && (
                <div style={{ fontSize: '12px', color: safeTheme.textMuted, borderTop: `1px solid ${safeTheme.border}`, paddingTop: '10px' }}>
                  Öffentliche Erklärung zur Barrierefreiheit (v{legalVersion}):{' '}
                  <a href={urls.barrierefreiheit} target="_blank" rel="noopener noreferrer" style={linkStyle}>sonar-hub.de/barrierefreiheit</a>
                </div>
              )}
            </>
          )}
        </div>

        {/* MODAL FOOTER */}
        <div
          style={{
            padding: '14px 22px',
            background: safeTheme.inputBg,
            borderTop: `1px solid ${safeTheme.border}`,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px'
          }}
        >
          <span style={{ fontSize: '11px', color: safeTheme.textMuted }}>
            {op.modalFooterCopyrightLine}
          </span>
          <button
            type="button"
            onClick={() => setLegalModalTab(null)}
            style={{
              background: activeColor,
              color: isDarkMode ? '#000' : '#fff',
              border: 'none',
              borderRadius: '6px',
              padding: '8px 18px',
              fontWeight: 'bold',
              fontSize: '12px',
              cursor: 'pointer'
            }}
          >
            Schließen
          </button>
        </div>
      </div>
    </div>
  );
}
