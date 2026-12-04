// src/LegalModal.jsx
// AUSGELAGERTES 4-TAB RECHTS-, DATENSCHUTZ-, LIZENZ- & BARRIEREFREIHEITS-MODAL (SMART SONAR COCKPIT)
// - Zieht sämtliche Anbieter-, Impressums-, Gerichtsstands- & Schutzrechtsangaben dynamisch aus src/config/sonarLegalConfig.js
// - Enthält abmahnsichere technische Architektur- & Vertrauens-Siegel (§ 5 UWG konform)
// - Erfüllt WCAG 2.1 AA / BITV 2.0 / BFSG-Standards (Dialog-Semantik, ARIA-Tabs, ESC-Schließen, Fokus- & Ruhemodus-Schalter)

import React, { useState, useEffect } from 'react';
import Icon from './Icon';
import { getActiveLegalOperator } from './config/sonarLegalConfig';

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
      detail: 'Stammdaten, IBAN & Steuernummern vorab maskiert'
    },
    {
      title: 'Mandantenisolierte DB',
      detail: 'PostgreSQL Row-Level-Security & TLS-Verschlüsselung'
    },
    {
      title: 'DSGVO & Art. 50 KI-VO',
      detail: '0 Werbe-Tracker • Human-in-the-Loop Endkontrolle'
    },
    {
      title: 'WCAG 2.1 AA orientiert',
      detail: 'Tastaturbedienbar, kontraststark & Live-Bedienhilfe'
    }
  ];

  const tabs = [
    { id: 'impressum', label: 'Impressum (§ 5 DDG)' },
    { id: 'datenschutz', label: 'Datenschutz & Cloud-Architektur (DSGVO / KI-VO)' },
    { id: 'haftung', label: 'Lizenz-, Haftungs- & RDG/StBerG-Bedingungen' },
    { id: 'barrierefreiheit', label: 'Barrierefreiheit (BFSG / WCAG 2.1 AA)' }
  ];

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
              Rechtliche Hinweise, Datenschutz, Lizenz &amp; Barrierefreiheit (SMART SONAR COCKPIT)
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
              <h3 style={{ margin: 0, color: activeColor, fontSize: '16px', textTransform: 'uppercase' }}>
                ANBIETERKENNZEICHNUNG &amp; IMPRESSUM GEMÄSS § 5 DIGITALE-DIENSTE-GESETZ (DDG)
              </h3>

              <div>
                <strong>1. Anbieter, Vertrieb &amp; Bereitstellung der Software-Applikation („SMART SONAR COCKPIT“):</strong><br />
                {op.companyName}{op.brandAddition ? ` (${op.brandAddition})` : ''}<br />
                Geschäftsanschrift: {op.addressLine}<br />
                {op.representativeLabel}: {op.representativeName}<br />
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
                Kontakt E-Mail: {op.contactEmail}
                {op.contactFax && (
                  <>
                    <br />Kontakt Telefax: {op.contactFax}
                  </>
                )}
              </div>

              <div>
                <strong>2. Rechtlicher Status der Software-Instanz (Managed SaaS, Mandanten-Eigenbetrieb &amp; Demo-Umgebung):</strong><br />
                Diese Software-Applikation ist eine proprietäre B2B-Systemlösung zur technischen Post-, Akten- und Fristenverwaltung sowie zur KI-gestützten Textentwurfs-Automatisierung.
                <ul style={{ marginTop: '8px', paddingLeft: '20px' }}>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Im betreuten Managed-SaaS-Betrieb (Tarife Bronze / Silber / Gold):</strong> Soweit das Lizenznehmer-Unternehmen einen schlüsselfertigen Managed-SaaS-Tarif nutzt, arbeitet jeder Betrieb in einem technisch und kryptographisch isolierten Mandantenbereich (Row Level Security) auf Grundlage eines B2B-Nutzungs- und Auftragsverarbeitungsvertrages (Art. 28 DSGVO). Verantwortlicher für die eigenen geschäftlichen Akten- und Stammdaten nach Art. 4 Nr. 7 DSGVO bleibt das jeweilige Kundenunternehmen.
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Im produktiven Kunden-Eigenbetrieb (Dedicated Instance / BYOC):</strong> Soweit diese Instanz im Rahmen eines B2B-Systemintegrations-, Pflege- und Lizenzvertrages für ein bestimmtes Unternehmen eingerichtet wurde, ist ausschließlich das jeweilige Lizenznehmer-Unternehmen Betreiber der Datenbank- und Versand-Infrastruktur sowie Verantwortlicher im Sinne des Art. 4 Nr. 7 DSGVO. {op.companyName} fungiert in diesem Verhältnis ausschließlich als lizenzgebende Vertriebs- und IT-Support-Einheit ohne eigene Rechts- oder Steuerberatungsbefugnis.
                  </li>
                  <li>
                    <strong>Im Test- und Demonstrationsbetrieb (Demo-Modus):</strong> Soweit Dritten ein zeitlich und mengenmäßig limitierter Testzugang gewährt wird, dient dieser ausschließlich der unverbindlichen technischen Demonstration der Software-Funktionalitäten im geschäftlichen Verkehr (B2B nach § 14 BGB).
                  </li>
                </ul>
              </div>

              <div>
                <strong>3. Aufsichts- und Kammerhinweis (Abgrenzung zu § 3 RDG / § 5 StBerG) &amp; § 36 VSBG:</strong><br />
                {op.companyName} ist weder eine zugelassene Rechtsanwaltsgesellschaft noch eine Steuerberatungsgesellschaft. Es werden keine Rechtsdienstleistungen im Sinne des § 2 Abs. 1 des Rechtsdienstleistungsgesetzes (RDG) und keine geschäftsmäßigen Hilfeleistungen in Steuersachen im Sinne des § 5 Abs. 1 des Steuerberatungsgesetzes (StBerG) erbracht. Da sich sämtliche Leistungen ausschließlich an Unternehmer (§ 14 BGB) richten, besteht weder eine Verpflichtung noch eine Bereitschaft zur Teilnahme an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle (§ 36 VSBG).
              </div>
            </>
          )}

          {legalModalTab === 'datenschutz' && (
            <>
              <h3 style={{ margin: 0, color: activeColor, fontSize: '16px', textTransform: 'uppercase' }}>
                DATENSCHUTZ-, CLOUD-ARCHITEKTUR- &amp; KI-TRANSPARENZHINWEISE (DSGVO &amp; EU-KI-VO)
              </h3>

              <div>
                <strong>1. Grundsatz der Datenhoheit (Managed SaaS &amp; Bring Your Own Cloud / Bring Your Own Key – BYOK):</strong><br />
                Das System „SMART SONAR COCKPIT“ folgt im produktiven B2B-Einsatz dem Prinzip der strikten mandantenbezogenen Infrastruktur-Trennung:
                <ul style={{ marginTop: '8px', paddingLeft: '20px' }}>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Verantwortlicher nach Art. 4 Nr. 7 DSGVO:</strong> Im produktiven Eigenbetrieb werden sämtliche Datenbanken (Supabase PostgreSQL &amp; Storage-Buckets), E-Mail-/Fax-Versandschnittstellen (Resend API / Simple-Fax) sowie Schnittstellen zu großen Sprachmodellen (Google Gemini API / Anthropic Claude API) über dedizierte, im eigenen Namen und auf eigene Rechnung des Lizenznehmer-Unternehmens geführte Konten betrieben; im betreuten Managed-SaaS-Betrieb (Bronze / Silber / Gold) erfolgt die Bereitstellung streng mandantenisoliert im Auftrag des Lizenznehmers (Art. 28 DSGVO). Verantwortlicher für die Verarbeitung sämtlicher dort gespeicherter Personen-, Mandanten-, Behörden- und Verfahrensdaten ist das jeweilige Lizenznehmer-Unternehmen. Für die Bereitstellung der vorgeschalteten Demo-Umgebung und Bearbeitung von Anfragen ist Verantwortlicher: {op.companyName}, {op.addressLine}, E-Mail: {op.contactEmail}.
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Wartung und technischer Support:</strong> Soweit {op.companyName} (oder beauftragte technische Erfüllungsgehilfen) im Rahmen von Einrichtungs-, Wartungs- oder Entstörungsarbeiten auf Wunsch des Lizenznehmers temporären Zugriff auf Systeme oder Metadaten erhält, erfolgt dies streng weisungsgebunden auf Grundlage eines gesonderten Auftragsverarbeitungsvertrages (AVV) gemäß Art. 28 Abs. 3 DSGVO.
                  </li>
                  <li>
                    <strong>Stateless-Lizenz- &amp; Engine-Routing:</strong> Soweit die zentrale Triage-Engine zur Laufzeitvalidierung und Prompt-Orchestrierung angesprochen wird, erfolgt die Verarbeitung flüchtig im Arbeitsspeicher (In-Memory / Stateless Pass-Through) ohne dauerhafte Speicherung der Akteninhalte auf fremden Zwischenservern.
                  </li>
                </ul>
              </div>

              <div>
                <strong>2. Technische Verarbeitungspfade innerhalb der Applikation:</strong>
                <ul style={{ marginTop: '8px', paddingLeft: '20px' }}>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Clientseitige OCR- &amp; Textextraktion sowie Privacy-Shield-Maskierung:</strong> Die Umwandlung hochgeladener PDF-Dokumente in strukturierte Textzwillinge (<code>.md</code>) erfolgt über PDF.js primär clientseitig im Arbeitsspeicher des Endgeräts, bevor das Originaldokument und der Textzwilling verschlüsselt (TLS 1.3 / AES-256) in der zugeordneten Supabase-Instanz abgelegt werden. Vor externen KI-Modellaufrufen maskiert der integrierte Privacy-Shield sensible Identifikations- und Finanzmerkmale (E-Mail-Adressen, IBANs, Steuernummern, Geburtsdaten, Telefonnummern) deterministisch durch Platzhalter und setzt die Originalwerte erst bei Rückgabe wieder ein.
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Zugriffsschutz &amp; Row Level Security (RLS):</strong> Die Datenbankarchitektur erzwingt über kryptografische Authentifizierungs-Tokens (JWT) und PostgreSQL Row Level Security (RLS) eine strikte logische Mandanten- und Kontentrennung.
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>KI-Schnittstellen (LLM-API-Calls):</strong> Bei Aktivierung der KI-Triage (<code>sonar-ai-triage</code>) oder des strategischen War-Rooms (<code>MegaLegalModal</code>) werden die relevanten Textextrakte der Akte über verschlüsselte HTTPS-Endpunkte an die angebundenen Enterprise-KI-Schnittstellen (Google Ireland Ltd. / Google LLC bzw. Anthropic Ireland Ltd. / Anthropic PBC) übermittelt. Über kommerzielle Paid-API-Keys (Tier 1+ / Vertex AI / Anthropic Commercial API) unterliegen die API-Payloads gemäß den Enterprise-Bedingungen der Drittanbieter keinem Modell-Training durch die KI-Provider (No-Training-Policy).
                  </li>
                  <li>
                    <strong>Digitaler Versand-Dispatch:</strong> Bei Auslösung des E-Mail- oder E-Fax-Versands (<code>sonar-send-email</code> / <code>sonar-send-fax</code>) werden Empfängerdaten, Betreff und das generierte PDF-Schriftstück an den angebundenen Transaktionsdienstleister (Resend Inc. / Simple-Fax GmbH) zur unmittelbaren Übermittlung inkl. PDF-Sendebericht weitergeleitet.
                  </li>
                </ul>
              </div>

              <div>
                <strong>3. Besondere Bestimmungen für den Demo- und Testmodus:</strong><br />
                Nutzer eines unentgeltlichen Demo-Zugangs sind ausdrücklich angewiesen, im Testbetrieb <strong>keine ungeschwärzten Echt-Daten realer Dritter</strong>, keine besonderen Kategorien personenbezogener Daten (Art. 9 DSGVO) sowie keine dem Steuergeheimnis (§ 30 AO) oder einem Berufsgeheimnis (§ 203 StGB) unterliegenden Originaldokumente ohne vorherige Anonymisierung hochzuladen. Zur Verhinderung von Missbrauch und zur Durchsetzung des Nutzungslimits protokolliert das System in den Tabellen <code>demo_access_requests</code> und <code>demo_usage_log</code> die Benutzer-ID, die Login-E-Mail-Adresse sowie den Zeitstempel der Test-Transaktionen auf Grundlage unseres berechtigten Interesses am Schutz der Systemressourcen und Schutzrechte gemäß Art. 6 Abs. 1 Unterabs. 1 Buchst. f DSGVO.
              </div>

              <div>
                <strong>4. Transparenzhinweis nach Art. 50 der Europäischen KI-Verordnung (Verordnung (EU) 2024/1689 – AI Act):</strong><br />
                Diese Software setzt künstliche Intelligenz (Large Language Models) zur automatisierten Dokumentenanalyse, Fristenberechnung und Erstellung von Schriftsatzentwürfen ein. Sämtliche im Bereich „KI-Entwurf“, „Triage“ und „War-Room / SONAR NEMESIS“ erzeugten Analysen, Strategieoptionen und Brieftexte sind maschinell generierte Ausgaben eines KI-Systems und bedürfen vor ihrer Verwendung im Rechtsverkehr zwingend der eigenverantwortlichen menschlichen Prüfung und Freigabe durch den Nutzer (Human-in-the-Loop-Prinzip gemäß Art. 4 und Art. 14 KI-VO).
              </div>
            </>
          )}

          {legalModalTab === 'haftung' && (
            <>
              <h3 style={{ margin: 0, color: activeColor, fontSize: '16px', textTransform: 'uppercase' }}>
                NUTZUNGS-, LIZENZ-, HAFTUNGS- UND SCHUTZRECHTSBEDINGUNGEN (B2B)
              </h3>

              <div>
                <strong>§ 1 Ausschließliche Ausrichtung auf Unternehmer (B2B) &amp; Rechtsnatur der Software (Reines IT-Werkzeug)</strong><br />
                (1) Das System „SMART SONAR COCKPIT“ richtet sich ausschließlich an Unternehmer im Sinne des § 14 Abs. 1 BGB, juristische Personen des öffentlichen Rechts und öffentlich-rechtliche Sondervermögen. Eine Nutzung durch Verbraucher (§ 13 BGB) ist ausgeschlossen.<br />
                (2) Die Software stellt ein rein technisches Informations-, Dokumentenmanagement- und Textentwurfswerkzeug (Decision-Support- &amp; Drafting-System) für die unternehmensinterne Eigenverwaltung des Lizenznehmers dar.<br />
                (3) <strong>Keine Rechts- oder Steuerberatung (§ 3 RDG / § 5 StBerG):</strong> Die durch die Software-Algorithmen (<code>sonar-ai-triage</code> / <code>SONAR NEMESIS</code>) automatisiert erstellten rechtlichen oder steuerlichen Einschätzungen, Subsumtionen, Fristenberechnungen und Schriftsatzentwürfe stellen <strong>keine Rechtsdienstleistung nach § 2 Abs. 1 RDG</strong> und <strong>keine Hilfeleistung in Steuersachen nach § 5 Abs. 1 StBerG</strong> durch {op.companyName} dar. Das System ersetzt im Streit- oder Zweifelsfall nicht die Konsultation eines zugelassenen Rechtsanwalts, Patentanwalts, Steuerberaters oder Wirtschaftsprüfers.
              </div>

              <div>
                <strong>§ 2 Eigenverantwortung des Nutzers (Mandatory Human-in-the-Loop) &amp; Fristenkontrolle</strong><br />
                (1) Große Sprachmodelle (LLMs) und OCR-Texterkennungsverfahren arbeiten probabilistisch und können trotz mehrstufiger algorithmischer Qualitätskontrollen (<code>STAGE_0_FORENSIC_LOCK</code> und <code>SONAR NEMESIS</code>) im Einzelfall Sachverhalte, Zahlen, Daten, Aktenzeichen, Gesetzesnormen oder Gerichtsurteile unvollständig erfassen, fehlinterpretieren oder fehlerhaft generieren („KI-Halluzinationen“).<br />
                (2) <strong>Alleinige Prüf- und Freigabepflicht:</strong> Der Nutzer (insbesondere die Geschäftsführung bzw. die vertretungsberechtigten Organe des Lizenznehmers nach § 35 GmbHG / § 34 AO) ist zwingend verpflichtet, jeden durch das System generierten Schriftsatzentwurf, jede Fristenberechnung (insbesondere Not-, Einspruchs-, Widerspruchs- und Klagefristen nach AO, VwVfG, FGO, VwGO, SGG, ZPO) sowie jede Empfängeradresse vor dem elektronischen Versand per E-Mail oder Telefax eigenhändig auf sachliche, rechnerische und rechtliche Richtigkeit sowie Vollständigkeit zu überprüfen.<br />
                (3) Mit dem Auslösen des Versandbefehls gibt der Nutzer eine eigene, ihm unmittelbar nach §§ 164 ff. BGB zuzurechnende Willens- bzw. Wissenserklärung im eigenen Namen ab. Die Software fungiert beim Versand über Resend oder Simple-Fax lediglich als technisches Übermittlungswerkzeug (Erklärungsbote).
              </div>

              <div>
                <strong>§ 3 Haftungsbeschränkung &amp; Ausschluss von § 536a Abs. 1 Alt. 1 BGB</strong><br />
                (1) Der Anbieter ({op.companyName}) haftet unbeschränkt nur für Schäden aus der Verletzung des Lebens, des Körpers oder der Gesundheit, die auf einer Pflichtverletzung des Anbieters, seiner gesetzlichen Vertreter oder Erfüllungsgehilfen (§ 278 BGB) beruhen, sowie für sonstige Schäden, die auf Vorsatz oder grober Fahrlässigkeit (§ 276 BGB) oder dem Fehlen einer ausdrücklich übernommenen Beschaffenheitsgarantie (§ 443 BGB) oder Ansprüchen nach dem Produkthaftungsgesetz beruhen.<br />
                (2) Bei leicht fahrlässiger Verletzung wesentlicher Vertragspflichten, deren Erfüllung die ordnungsgemäße Durchführung des Vertrages überhaupt erst ermöglicht und auf deren Einhaltung der Vertragspartner regelmäßig vertrauen darf (<strong>Kardinalpflichten</strong>, vgl. § 307 Abs. 2 Nr. 2 BGB), ist die Haftung der Höhe nach auf den vertragstypischen, bei Vertragsschluss vorhersehbaren Schaden begrenzt. Im Übrigen ist die Haftung für leichte Fahrlässigkeit ausgeschlossen.<br />
                (3) <strong>Ausschluss der verschuldensunabhängigen Garantiehaftung:</strong> Soweit auf die dauerhafte Überlassung, Systempflege oder Lizenzierung der Software oder einzelner Backend-Komponenten mietvertragliche Vorschriften (§§ 535 ff. BGB) Anwendung finden, wird die verschuldensunabhängige Garantiehaftung für bei Vertragsschluss vorhandene (anfängliche) Mängel gemäß <strong>§ 536a Abs. 1 Alt. 1 BGB ausdrücklich ausgeschlossen</strong>.<br />
                (4) <strong>Haftungsausschluss für Dritt-APIs &amp; Versäumnis ungeprüfter KI-Entwürfe:</strong> Es besteht keine Haftung für Ausfälle, Rate-Limits oder Übermittlungsfehler externer Drittanbieter-Infrastrukturen (Supabase, Google Cloud/Gemini, Anthropic, Resend, Simple-Fax) sowie für Vermögensschäden, Rechtsverluste, Säumniszuschläge, Verspätungszuschläge oder Fristversäumnisse, die daraus resultieren, dass der Nutzer entgegen § 2 Abs. 2 einen KI-generierten Entwurf oder eine KI-Fristenberechnung ohne eigenverantwortliche sachliche und rechtliche Endkontrolle übernommen oder versendet hat (überwiegendes Mitverschulden des Nutzers gemäß § 254 Abs. 1 BGB).<br />
                (5) Im reinen <strong>unentgeltlichen Demo- und Testbetrieb</strong> ist die Haftung analog §§ 521, 599 BGB auf Vorsatz und grobe Fahrlässigkeit beschränkt.
              </div>

              <div>
                <strong>§ 4 Urheberrechtsschutz (§§ 69a ff. UrhG), Laufzeitbindung &amp; Schutz von Geschäftsgeheimnissen (GeschGehG)</strong><br />
                (1) Sämtliche Rechte an der Software „SMART SONAR COCKPIT“, insbesondere am Quellcode, dem UI/UX-Design, der Datenbank-Architektur sowie vor allem an den <strong>juristischen Prüf-Algorithmen, System-Prompts, Forensik-Regelwerken (<code>STAGE_0_FORENSIC_LOCK</code>) und Red-Team-Validierungsroutinen (<code>SONAR NEMESIS</code> / <code>sonar-ai-triage</code>)</strong>, stehen im ausschließlichen geistigen Eigentum {op.ipHolderClause} und sind sowohl als Computerprogramme nach <strong>§§ 69a ff. UrhG</strong> als auch als streng vertrauliche Geschäftsgeheimnisse im Sinne des <strong>§ 2 Nr. 1 des Gesetzes zum Schutz von Geschäftsgeheimnissen (GeschGehG)</strong> geschützt.<br />
                (2) Dem Lizenznehmer bzw. Nutzer wird – vorbehaltlich abweichender schriftlicher Individualvereinbarungen und unter der auflösenden Bedingung (§ 158 Abs. 2 BGB) der fristgerechten Zahlung der vereinbarten Setup- sowie laufenden Systempflege- und Engine-Nutzungspauschalen – lediglich ein einfaches, nicht übertragbares, nicht unterlizenzierbares und auf den eigenen internen Geschäftsbetrieb beschränktes Nutzungsrecht eingeräumt (§ 31 Abs. 2 UrhG). Bei Zahlungsverzug oder Beendigung des Pflege- und Lizenzverhältnisses ist der Anbieter berechtigt, den Zugriff auf die zentrale KI-Triage-Engine (§§ 273, 320 BGB) bis zum Ausgleich der Rückstände technisch zu sperren; der Zugriff des Kunden auf seine in der eigenen Datenbank gespeicherten Bestandsdokumente bleibt hiervon unberührt.<br />
                (3) <strong>Striktes Reverse-Engineering- &amp; Extraktionsverbot:</strong> Es ist dem Nutzer und seinen Erfüllungsgehilfen strengstens untersagt, die Backend-Funktionen (insbesondere die Edge Function <code>sonar-ai-triage</code>), System-Prompts oder Prüfmatrizen ohne ausdrückliche schriftliche Zustimmung auszulesen, zu dekompilieren (§ 69e UrhG bleibt nur im zwingenden gesetzlichen Rahmen unberührt), durch Prompt-Injection-Techniken zu extrahieren, zu vervielfältigen (§ 69c Nr. 1 UrhG), umzuarbeiten (§ 69c Nr. 2 UrhG), an Dritte weiterzugeben oder für den Aufbau eigener konkurrierender Software- oder KI-Produkte zu verwenden (§ 4 Abs. 2 und 3 GeschGehG).
              </div>

              <div>
                <strong>§ 5 Rechtswahl, Erfüllungsort &amp; Ausschließlicher Gerichtsstand {op.jurisdictionCity}</strong><br />
                (1) Es gilt ausschließlich das Recht der Bundesrepublik Deutschland unter Ausschluss des UN-Kaufrechts (CISG).<br />
                (2) Erfüllungsort sowie ausschließlicher Gerichtsstand für alle Streitigkeiten aus oder im Zusammenhang mit der Bereitstellung, Lizenzierung und Nutzung dieser Software ist – soweit die Vertragsparteien Kaufleute, juristische Personen des öffentlichen Rechts oder öffentlich-rechtliche Sondervermögen sind – gemäß <strong>§ 38 Abs. 1 ZPO {op.jurisdictionCity}</strong>.
              </div>
            </>
          )}

          {legalModalTab === 'barrierefreiheit' && (
            <>
              <h3 style={{ margin: 0, color: activeColor, fontSize: '16px', textTransform: 'uppercase' }}>
                ERKLÄRUNG ZUR DIGITALEN BARRIEREFREIHEIT (BFSG / EN 301 549 / WCAG 2.1 AA)
              </h3>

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
                <strong>1. Geltungsbereich &amp; freiwillige B2B-Selbstverpflichtung:</strong><br />
                Diese Erklärung zur digitalen Barrierefreiheit gilt für die Webanwendung „SMART SONAR COCKPIT“ ({op.companyName}). Da sich sämtliche Leistungen ausschließlich an gewerbliche Unternehmen, Freiberufler und juristische Personen im Sinne des § 14 BGB richten, fällt die Anwendung außerhalb des verbraucherrechtlichen Pflichtkreises nach § 1 Abs. 2 Barrierefreiheitsstärkungsgesetz (BFSG). Unabhängig davon entwickeln wir das Cockpit konsequent nach den Maßstäben der europäischen Norm <strong>EN 301 549</strong>, der <strong>BITV 2.0</strong> sowie den <strong>Web Content Accessibility Guidelines (WCAG) 2.1 auf Stufe AA</strong>.
              </div>

              <div>
                <strong>2. Umgesetzte technische Zugänglichkeitsmerkmale im Cockpit:</strong>
                <ul style={{ marginTop: '8px', paddingLeft: '20px' }}>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Kontrast &amp; Nicht-Farb-Codierung:</strong> Umschaltbares Dark-/Light-Theme mit klaren Kontrastverhältnissen; sämtliche Fristen-, Status- und Kontingent-Ampeln (80 % / 100 % / 125 % / 150 %) kommunizieren ihren Zustand zusätzlich über eindeutige Text-Badges und Symbole.
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Tastaturbedienung &amp; Fokusführung:</strong> Alle Anmeldemasken, Reiter, Formularfelder und Dialogfenster sind per Tastatur (<code>Tab</code>, <code>Shift+Tab</code>, <code>Enter</code>, <code>Escape</code>) bedienbar und besitzen sichtbare Fokusringe (<code>:focus-visible</code>).
                  </li>
                  <li style={{ marginBottom: '6px' }}>
                    <strong>Verständlichkeit &amp; Live-Bedienhilfe:</strong> Die zuschaltbare „Live-Hilfe“ im Header erläutert jedes Eingabefeld und jede Schaltfläche kontextbezogen in verständlichem Geschäftsdeutsch ohne Fachjargon.
                  </li>
                  <li>
                    <strong>Skalierbarkeit &amp; Bewegungsreduktion:</strong> Responsive Flex-/Grid-Layouts für verlustfreien Browser-Zoom bis 200 % sowie automatische Beachtung von <code>prefers-reduced-motion</code>.
                  </li>
                </ul>
              </div>

              <div>
                <strong>3. Umgang mit nicht-barrierefreien Fremddokumenten (OCR-Aufbereitung):</strong><br />
                Im laufenden Geschäftsbetrieb verarbeiten Nutzer häufig externe PDF-Schreiben von Behörden, Gerichten oder Vertragspartnern (z. B. Papier-Scans oder Fax-Übertragungen ohne PDF/UA-Strukturtags). Zur Überbrückung wandelt das SONAR Cockpit eingehende Dokumente automatisiert mittels Texterkennung (OCR) in durchsuchbare, screenreaderfähige Volltext-Zwillinge (<code>.md</code>) um.
              </div>

              <div>
                <strong>4. Barriere melden, Kontakt &amp; Marktüberwachungsstelle:</strong><br />
                Sollten Ihnen Barrieren innerhalb der Anwendung auffallen, kontaktieren Sie uns jederzeit unter <strong>{op.contactEmail}</strong> ({op.companyName}, {op.addressLine}). Wir prüfen Ihr Anliegen umgehend und melden uns innerhalb von fünf Werktagen zurück. Zuständige Behörde nach dem BFSG (soweit anwendbar) ist die Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF) in Magdeburg (Stand der Selbstbewertung: Dezember 2026).
              </div>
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
