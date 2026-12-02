// src/utils/privacyMasker.js
// LOKALE DSGVO-PSEUDONYMISIERUNG (SCHWÄRZUNG VOR KI-VERSAND & RÜCKÜBERSETZUNG IM BROWSER)
// + STAMMDATEN-PFLICHTSCHRANKE FÜR WEB-SCANNER & WAR-ROOM

// Öffentliche Institutionen / Behörden / Gerichte werden bewusst NICHT als Person geschwärzt,
// damit Zuständigkeits-, Verfahrens- und Rechtswegprüfungen der KI zu 100 % präzise bleiben.
const PUBLIC_AUTHORITY_KEYWORDS = [
    'finanzamt',
    'amtsgericht',
    'landgericht',
    'oberlandesgericht',
    'verwaltungsgericht',
    'sozialgericht',
    'arbeitsgericht',
    'finanzgericht',
    'bundesgerichtshof',
    'bundesfinanzhof',
    'bundesverfassungsgericht',
    'staatsanwaltschaft',
    'hauptzollamt',
    'zollamt',
    'landesjustizkasse',
    'rundfunk',
    'beitragsservice',
    'berufsgenossenschaft',
    'krankenkasse',
    'aok',
    'tk ',
    'barmer',
    'dak',
    'ikk',
    'knappschaft',
    'rentenversicherung',
    'arbeitsagentur',
    'agentur für arbeit',
    'jobcenter',
    'stadtverwaltung',
    'gemeindeverwaltung',
    'landratsamt',
    'ordnungsamt',
    'gewerbeamt',
    'bauamt',
    'bußgeldstelle',
    'polizei',
    'industrie- und handelskammer',
    'ihk',
    'handwerkskammer',
    'hwk',
    'bundesanzeiger',
    'transparenzregister',
    'bafin',
    'bafa'
  ];
  
  export function isPublicAuthorityOrCourt(nameStr) {
    const low = String(nameStr || '').trim().toLowerCase();
    if (!low) return false;
    return PUBLIC_AUTHORITY_KEYWORDS.some((kw) => low.includes(kw));
  }
  
  function escapeRegExp(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  
  // ============================================================================
  // 1. STAMMDATEN-PFLICHTSCHRANKEN (GATEKEEPER VOR KI-NUTZUNG)
  // ============================================================================
  
  /**
   * Prüft vor dem KI-Web-Scan, ob mindestens 1 eigenes Profil im Reiter "WIR" (mandanten)
   * hinterlegt ist, damit eigene Firmen-, Steuer-, Adress- & Bankdaten geschwärzt werden können.
   */
  export function checkPrivacyGateForScanner(mandanten = []) {
    const validMandanten = Array.isArray(mandanten)
      ? mandanten.filter((m) => m && String(m.firmenname || '').trim().length >= 2)
      : [];
  
    if (validMandanten.length === 0) {
      return {
        allowed: false,
        reason:
          'DATENSCHUTZ-SCHRANKE (Stammdaten fehlen):\n\n' +
          'Bevor Dokumente datenschutzkonform mit der KI ausgewertet werden können, lege bitte zuerst im Reiter „WIR“ mindestens dein eigenes Unternehmens- bzw. Mandantenprofil an (Name/Firma, Anschrift, ggf. Steuernummer/IBAN).\n\n' +
          'Nur mit gespeicherten Stammdaten kann das Cockpit deine sensiblen Daten vor der KI-Übergabe automatisch schwärzen und danach wieder zurückübersetzen.'
      };
    }
  
    return { allowed: true, reason: null };
  }
  
  /**
   * Prüft vor dem Öffnen des KI-War-Rooms, ob die Stammdaten für die Schwärzung in der Datenbank
   * gesichert sind (Ausnahme: schreibgeschützte fiktive Demo-Showcase-Musterakten).
   */
  export function checkPrivacyGateForWarRoom({
    mandanten = [],
    unsereFirma = '',
    gegnerName = '',
    activeAkteObj = null
  }) {
    if (activeAkteObj && Boolean(activeAkteObj.is_demo_showcase)) {
      return { allowed: true, reason: null };
    }
  
    const validMandanten = Array.isArray(mandanten)
      ? mandanten.filter((m) => m && String(m.firmenname || '').trim().length >= 2)
      : [];
  
    if (validMandanten.length === 0) {
      return {
        allowed: false,
        reason:
          'DATENSCHUTZ-SCHRANKE (Reiter „WIR“ leer):\n\n' +
          'Bitte hinterlege zuerst im Reiter „WIR“ deine eigenen Unternehmens-/Mandanten-Stammdaten in der Datenbank.\n\n' +
          'Erst wenn diese Stammdaten gespeichert sind, kann das System deine sensiblen Klardaten vor der Übergabe an die KI zuverlässig schwärzen.'
      };
    }
  
    const cleanOwn = String(unsereFirma || activeAkteObj?.unsere_firma || '').trim();
    const cleanOpp = String(gegnerName || activeAkteObj?.gegner_name || '').trim();
  
    if (!cleanOwn || !cleanOpp) {
      return {
        allowed: false,
        reason:
          'DATENSCHUTZ-SCHRANKE (Eckdaten unvollständig):\n\n' +
          'Bitte trage zuerst „Firma / Person (Wir)“ sowie „Behörde / Gegner“ ein (und speichere neue Stammdaten im Tresor/CRM), bevor du den Vorgang an den KI-War-Room übergibst.'
      };
    }
  
    // Prüfen, ob der gewählte eigene Mandant tatsächlich schon im Reiter "WIR" (Datenbank) existiert
    const normOwn = cleanOwn.toLowerCase();
    const matchingMandantInDb = validMandanten.some((m) => {
      const dbName = String(m.firmenname || '').trim().toLowerCase();
      return dbName && (dbName === normOwn || dbName.includes(normOwn) || normOwn.includes(dbName));
    });
  
    if (!matchingMandantInDb) {
      return {
        allowed: false,
        reason:
          `DATENSCHUTZ-SCHRANKE („${cleanOwn}“ noch nicht im Tresor gespeichert):\n\n` +
          `Bitte speichere „${cleanOwn}“ zuerst im Reiter „WIR“ (oder bestätige oben den Tresor-Hinweis „+ Neu anlegen“), damit Anschrift, Steuerdaten und Kontoverbindungen vor der KI-Analyse geschwärzt werden können.`
      };
    }
  
    return { allowed: true, reason: null };
  }
  
  // ============================================================================
  // 2. PSEUDONYMISIERUNGS-SESSION (DETERMINISTISCHES HIN- & RÜCK-MAPPING)
  // ============================================================================
  
  /**
   * Erzeugt eine isolierte Schwärzungs-Session auf Basis der gespeicherten Datenbank-Stammdaten
   * (mandanten + gegnerListe + optionale aktuelle Dossier-Felder).
   *
   * WICHTIG: Die Platzhalter verwenden bewusst KEINE eckigen Klammern, sondern das Format
   * `SONAR_PRIV_<KATEGORIE>_<NR>` (z. B. `SONAR_PRIV_MANDANT_FIRMA_1`), damit die KI im War-Room
   * (wo eckige Klammern verboten sind) die Token unverändert in Analysen & Briefentwürfe übernimmt!
   */
  export function createPrivacySession({
    mandanten = [],
    gegnerListe = [],
    extraContext = {}
  } = {}) {
    const valueToToken = new Map(); // normalizedLower -> { rawVariants: Set, token }
    const tokenToCanonical = new Map(); // token -> Originalwert für die Rückübersetzung
    const counters = {};
  
    const nextToken = (category) => {
      counters[category] = (counters[category] || 0) + 1;
      return `SONAR_PRIV_${category}_${counters[category]}`;
    };
  
    const registerSecret = (rawValue, category, minLen = 4) => {
      const clean = String(rawValue || '').trim();
      if (!clean || clean.length < minLen) return null;
  
      // Niemals reine Jahreszahlen, kurze Beträge oder generische Begriffe maskieren
      const low = clean.toLowerCase();
      if (
        [
          'allgemein',
          'zentrale',
          'poststelle',
          'deutschland',
          'unbekannt',
          'eingang',
          'ausgang',
          'intern',
          'offen',
          'erledigt',
          'unternehmen',
          'geschäftsführung'
        ].includes(low)
      ) {
        return null;
      }
  
      if (/^\d{1,4}$/.test(clean)) return null;
  
      if (valueToToken.has(low)) {
        const existing = valueToToken.get(low);
        existing.rawVariants.add(clean);
        return existing.token;
      }
  
      const token = nextToken(category);
      const rawVariants = new Set([clean]);
  
      // Bei IBANs / Rufnummern / Steuernummern zusätzlich kompakte Schreibweise ohne Leerzeichen registrieren
      const compact = clean.replace(/\s+/g, '');
      if (compact.length >= 6 && compact !== clean) {
        rawVariants.add(compact);
      }
  
      valueToToken.set(low, { rawVariants, token });
      tokenToCanonical.set(token, clean);
      return token;
    };
  
    // 1. Eigene Mandanten / Firmen aus Reiter "WIR" registrieren
    (Array.isArray(mandanten) ? mandanten : []).forEach((m) => {
      if (!m) return;
      registerSecret(m.firmenname, 'MANDANT_FIRMA', 3);
      registerSecret(m.ansprechpartner, 'MANDANT_PERSON', 4);
      registerSecret(m.adresse, 'MANDANT_ADRESSE', 6);
      registerSecret(m.email, 'MANDANT_EMAIL', 5);
      registerSecret(m.telefon, 'MANDANT_TEL', 6);
      registerSecret(m.fax, 'MANDANT_FAX', 6);
      registerSecret(m.steuernummer, 'MANDANT_STEUERNR', 6);
      registerSecret(m.ust_id, 'MANDANT_USTID', 6);
      registerSecret(m.iban, 'MANDANT_IBAN', 10);
      registerSecret(m.handelsregister, 'MANDANT_HRB', 5);
      registerSecret(m.betriebsnummer, 'MANDANT_BETRIEBSNR', 6);
      registerSecret(m.vbg_nummer, 'MANDANT_VBGNR', 6);
  
      // Falls Adresse aus "Straße, PLZ Ort" besteht, auch den Straßenteil separat schützen
      if (m.adresse && String(m.adresse).includes(',')) {
        const streetPart = String(m.adresse).split(',')[0].trim();
        if (streetPart.length >= 6) {
          registerSecret(streetPart, 'MANDANT_STRASSE', 6);
        }
      }
  
      // Zusatz-Bankkonten (falls als JSON/Array gepflegt)
      if (m.zusatz_bankkonten) {
        try {
          const banks =
            typeof m.zusatz_bankkonten === 'string'
              ? JSON.parse(m.zusatz_bankkonten)
              : m.zusatz_bankkonten;
          if (Array.isArray(banks)) {
            banks.forEach((b) => {
              if (b?.iban) registerSecret(b.iban, 'MANDANT_IBAN', 10);
            });
          }
        } catch (_e) {
          // Ignorieren
        }
      }
    });
  
    // 2. Gespeicherte Gegner / Kontakte aus Reiter "GEGNER" registrieren
    //    (Behörden-/Gerichtsnamen bleiben für die juristische Einordnung erhalten;
    //     private Gegnernamen, Sachbearbeiter-Namen, E-Mails & Durchwahlen werden geschwärzt!)
    (Array.isArray(gegnerListe) ? gegnerListe : []).forEach((g) => {
      if (!g) return;
      if (g.name && !isPublicAuthorityOrCourt(g.name)) {
        registerSecret(g.name, 'GEGNER_PARTEI', 4);
      }
      if (g.adresse && !isPublicAuthorityOrCourt(g.name)) {
        registerSecret(g.adresse, 'GEGNER_ADRESSE', 6);
      }
      registerSecret(g.email, 'GEGNER_EMAIL', 5);
      registerSecret(g.email_zentrale, 'GEGNER_EMAIL', 5);
      registerSecret(g.telefon, 'GEGNER_TEL', 6);
      registerSecret(g.fax, 'GEGNER_FAX', 6);
  
      if (g.notizen) {
        try {
          const contacts = typeof g.notizen === 'string' ? JSON.parse(g.notizen) : g.notizen;
          if (Array.isArray(contacts)) {
            contacts.forEach((c) => {
              registerSecret(c?.name, 'SACHBEARBEITER', 4);
              registerSecret(c?.email, 'GEGNER_EMAIL', 5);
              registerSecret(c?.telefon, 'GEGNER_TEL', 6);
            });
          }
        } catch (_e) {
          // Ignorieren
        }
      }
    });
  
    // 3. Aktueller Vorgangs-/Dossier-Kontext (falls übergeben)
    if (extraContext && typeof extraContext === 'object') {
      registerSecret(extraContext.unsere_firma, 'MANDANT_FIRMA', 3);
      registerSecret(extraContext.unser_ansprechpartner, 'MANDANT_PERSON', 4);
      registerSecret(extraContext.unser_email, 'MANDANT_EMAIL', 5);
      registerSecret(extraContext.unser_telefon, 'MANDANT_TEL', 6);
      registerSecret(extraContext.unser_fax, 'MANDANT_FAX', 6);
      if (extraContext.kontakt && !isPublicAuthorityOrCourt(extraContext.kontakt)) {
        registerSecret(extraContext.kontakt, 'GEGNER_PARTEI', 4);
      }
      registerSecret(extraContext.ansprechpartner, 'SACHBEARBEITER', 4);
      registerSecret(extraContext.gegner_email, 'GEGNER_EMAIL', 5);
      registerSecret(extraContext.gegner_telefon, 'GEGNER_TEL', 6);
      registerSecret(extraContext.gegner_fax, 'GEGNER_FAX', 6);
    }
  
    // Baut die nach Länge absteigend sortierte Ersetzungsliste auf (längste Treffer zuerst!)
    const buildSortedRules = () => {
      const rules = [];
      for (const entry of valueToToken.values()) {
        for (const variant of entry.rawVariants) {
          rules.push({ search: variant, token: entry.token });
        }
      }
      rules.sort((a, b) => b.search.length - a.search.length);
      return rules;
    };
  
    /**
     * Schwärzt einen beliebigen Text vor der KI-Übergabe:
     * 1. Alle bekannten Stammdaten aus WIR & GEGNER
     * 2. Automatische Mustererkennung für noch unbekannte IBANs, USt-IDs & E-Mail-Adressen im Text
     */
    const maskText = (inputText) => {
      if (!inputText || typeof inputText !== 'string') return inputText;
      let out = inputText;
  
      // A) Automatische Erkennung von E-Mail-Adressen im Dokumenttext
      out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, (match) => {
        return registerSecret(match, 'AUTO_EMAIL', 5) || match;
      });
  
      // B) Automatische Erkennung von IBANs (z. B. DE12 3456 7890 1234 5678 90)
      out = out.replace(/\b[A-Z]{2}\d{2}(?:\s?\d{4}){3,5}(?:\s?\d{1,4})?\b/g, (match) => {
        const compactLen = match.replace(/\s+/g, '').length;
        if (compactLen >= 15 && compactLen <= 34) {
          return registerSecret(match, 'AUTO_IBAN', 15) || match;
        }
        return match;
      });
  
      // C) Automatische Erkennung von EU-USt-IdNr. (z. B. DE123456789)
      out = out.replace(/\bDE\s?\d{9}\b/g, (match) => {
        return registerSecret(match, 'AUTO_USTID', 10) || match;
      });
  
      // D) Alle registrierten Stammdaten (inkl. neu erkannter Muster) nach Länge absteigend ersetzen
      const rules = buildSortedRules();
      for (const { search, token } of rules) {
        if (!search || out.includes(token) && search === token) continue;
        const rx = new RegExp(escapeRegExp(search), 'gi');
        out = out.replace(rx, token);
      }
  
      return out;
    };
  
    /**
     * Schwärzt rekursiv Strings, Arrays und Objekte (z. B. messages-Array für sonar-ai-triage).
     */
    const maskDeep = (input) => {
      if (input === null || input === undefined) return input;
      if (typeof input === 'string') return maskText(input);
      if (Array.isArray(input)) return input.map((item) => maskDeep(item));
      if (typeof input === 'object') {
        const res = {};
        for (const [k, v] of Object.entries(input)) {
          // Technische Steuerfelder der API niemals verfälschen
          if (['mode', 'engine', 'role', 'id', 'number', 'pdf_base64', 'enable_second_opinion', 'round_number'].includes(k)) {
            res[k] = v;
          } else {
            res[k] = maskDeep(v);
          }
        }
        return res;
      }
      return input;
    };
  
    /**
     * Übersetzt alle `SONAR_PRIV_...`-Platzhalter in der KI-Antwort wieder 1:1 in die echten Klardaten zurück.
     */
    const unmaskText = (maskedText) => {
      if (!maskedText || typeof maskedText !== 'string') return maskedText;
      let out = maskedText;
  
      // Längste Token zuerst ersetzen (damit _10 vor _1 ersetzt wird!)
      const entries = Array.from(tokenToCanonical.entries()).sort(
        (a, b) => b[0].length - a[0].length
      );
  
      for (const [token, originalValue] of entries) {
        const rx = new RegExp(escapeRegExp(token), 'gi');
        out = out.replace(rx, originalValue);
      }
  
      return out;
    };
  
    /**
     * Rekursive Rückübersetzung für komplette JSON-Antworten (z. B. strategy_briefing, Ingestion-JSON, Audit-Objekte).
     */
    const unmaskDeep = (data) => {
      if (data === null || data === undefined) return data;
      if (typeof data === 'string') return unmaskText(data);
      if (Array.isArray(data)) return data.map((item) => unmaskDeep(item));
      if (typeof data === 'object') {
        const res = {};
        for (const [k, v] of Object.entries(data)) {
          res[k] = unmaskDeep(v);
        }
        return res;
      }
      return data;
    };
  
    return {
      maskText,
      maskDeep,
      unmaskText,
      unmaskDeep,
      getMaskedCount: () => tokenToCanonical.size
    };
  }
  
  // ============================================================================
  // 3. SYSTEM-HINWEIS FÜR DIE KI-ENGINE (DAMIT PLATZHALTER 1:1 BEIBEHALTEN WERDEN)
  // ============================================================================
  
  export const PRIVACY_TOKEN_AI_INSTRUCTION =
    '\nWICHTIGER DATENSCHUTZ-HINWEIS (PSEUDONYMISIERTE TOKENS): ' +
    'Sensible Klardaten (Namen, Firmen, Adressen, Steuernummern, IBANs, E-Mails, Telefonnummern) wurden vorab durch feste Datenschutz-Tokens im Format SONAR_PRIV_... ersetzt (z. B. SONAR_PRIV_MANDANT_FIRMA_1, SONAR_PRIV_SACHBEARBEITER_1). ' +
    'Behandle diese SONAR_PRIV_...-Tokens exakt wie die echten Namen/Daten und übernimm sie 1:1 unverändert (ohne Kürzung und ohne Umbau) an den passenden Stellen in Analyse, JSON-Feldern, Briefkopf, Anrede und Grußformel – das lokale System setzt beim Empfänger automatisch wieder die Originaldaten ein!\n';