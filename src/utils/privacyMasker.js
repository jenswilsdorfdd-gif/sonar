// src/utils/privacyMasker.js
// LOKALE DSGVO-PSEUDONYMISIERUNG (SCHWÄRZUNG VOR KI-VERSAND & RÜCKÜBERSETZUNG IM BROWSER)
// + STAMMDATEN-PFLICHTSCHRANKE FÜR WEB-SCANNER & WAR-ROOM

// Öffentliche Institutionen / Behörden / Gerichte werden bewusst NICHT als Person geschwärzt,
// damit Zuständigkeits-, Verfahrens- und Rechtswegprüfungen der KI zu 100 % präzise bleiben.
const PUBLIC_AUTHORITY_KEYWORDS = [
  'finanzamt',
  'finanzkasse',
  'stadtkasse',
  'familienkasse',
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
  'bundesverwaltungsgericht',
  'bundesarbeitsgericht',
  'bundessozialgericht',
  'staatsanwaltschaft',
  'hauptzollamt',
  'zollamt',
  'landesjustizkasse',
  'landesdirektion',
  'statistisches landesamt',
  'bundesamt',
  'bundesnetzagentur',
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
  'bafa',
  'sab ',
  'kfw',
  'ilb'
];

// Gültige ISO-Ländercodes für die automatische IBAN-Erkennung (verhindert Fehl-Treffer auf "AZ 12..." / "GZ 12...")
const IBAN_COUNTRY_REGEX =
  /\b(?:DE|AT|CH|NL|BE|LU|FR|IT|ES|PT|PL|CZ|DK|SE|NO|FI|GB|IE|LI|HU|RO|BG|HR|SI|SK|EE|LV|LT|GR|CY|MT)\d{2}(?:[\s-]?[A-Z0-9]{4}){3,7}(?:[\s-]?[A-Z0-9]{1,4})?\b/g;

export function isPublicAuthorityOrCourt(nameStr) {
  const low = String(nameStr || '').trim().toLowerCase();
  if (!low) return false;
  return PUBLIC_AUTHORITY_KEYWORDS.some((kw) => low.includes(kw));
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Erkennt zuverlässig Namens- & Kürzel-Übereinstimmungen zwischen Akte und Tresor (inkl. BAM / WuS / SBS)
function isMatchingMandantName(dbFirmenname, candidateName) {
  const dbLow = String(dbFirmenname || '').trim().toLowerCase();
  const candLow = String(candidateName || '').trim().toLowerCase();
  if (!dbLow || !candLow) return false;
  if (dbLow === candLow || dbLow.includes(candLow) || candLow.includes(dbLow)) return true;

  const isBam = (s) => /\bbam\b/.test(s) || (s.includes('brand') && s.includes('market'));
  if (isBam(dbLow) && isBam(candLow)) return true;

  const isWus = (s) => /\b(wus|w&s)\b/.test(s) || (s.includes('wilsdorf') && s.includes('sommer'));
  if (isWus(dbLow) && isWus(candLow)) return true;

  const isSbs = (s) => /\bsbs\b/.test(s) || s.includes('smartbizz');
  if (isSbs(dbLow) && isSbs(candLow)) return true;

  return false;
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
  const matchingMandantInDb = validMandanten.some((m) =>
    isMatchingMandantName(m.firmenname, cleanOwn)
  );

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

    // Kompakte Schreibweise ohne Leerzeichen registrieren (z. B. für IBAN, USt-ID, Ruf- & Steuernummern)
    const compact = clean.replace(/\s+/g, '');
    if (compact.length >= 6 && compact !== clean) {
      rawVariants.add(compact);
    }

    // Bei strukturierten Kennnummern auch Schreibweise ohne Bindestriche erfassen
    if (/(IBAN|USTID|WIRTSCHAFTSID)/.test(category)) {
      const noDash = clean.replace(/[\s-]+/g, '');
      if (noDash.length >= 9 && noDash !== clean) {
        rawVariants.add(noDash);
      }
    }

    valueToToken.set(low, { rawVariants, token });
    tokenToCanonical.set(token, clean);
    return token;
  };

  // 1. Eigene Mandanten / Firmen aus Reiter "WIR" registrieren (inkl. compliance_profile & Zusatzbanken)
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

    // Aktuelles compliance_profile (Zusatzbankkonten, Wirtschafts-ID, Register & Steuerberater-Daten)
    if (m.compliance_profile) {
      try {
        const cp =
          typeof m.compliance_profile === 'string'
            ? JSON.parse(m.compliance_profile)
            : m.compliance_profile;
        if (cp && typeof cp === 'object') {
          registerSecret(cp.wirtschafts_id, 'MANDANT_WIRTSCHAFTSID', 8);
          registerSecret(cp.transparenzregister_nr, 'MANDANT_TRANSPARENZNR', 6);
          registerSecret(cp.ihk_hwk_nr, 'MANDANT_KAMMERNR', 5);
          registerSecret(cp.lucid_nr, 'MANDANT_LUCIDNR', 6);
          registerSecret(cp.tax_advisor_name, 'MANDANT_STB_KANZLEI', 4);
          registerSecret(cp.tax_advisor_contact, 'MANDANT_STB_PERSON', 4);
          registerSecret(cp.tax_advisor_phone, 'MANDANT_STB_TEL', 6);
          registerSecret(cp.tax_advisor_email, 'MANDANT_STB_EMAIL', 5);
          registerSecret(cp.tax_advisor_address, 'MANDANT_STB_ADRESSE', 6);

          if (Array.isArray(cp.additional_banks)) {
            cp.additional_banks.forEach((b) => {
              if (b?.iban) registerSecret(b.iban, 'MANDANT_IBAN', 10);
            });
          }
        }
      } catch (_e) {
        // Ignorieren
      }
    }

    // Abwärtskompatibilität für Alt-Feld zusatz_bankkonten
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
   * 1. Automatische Mustererkennung für E-Mails, alphanumerische IBANs, Wirtschafts-IDs & USt-IdNr.
   * 2. Alle bekannten Stammdaten aus WIR & GEGNER (längste Treffer zuerst)
   */
  const maskText = (inputText) => {
    if (!inputText || typeof inputText !== 'string') return inputText;
    let out = inputText;

    // A) Automatische Erkennung von E-Mail-Adressen
    out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, (match) => {
      return registerSecret(match, 'AUTO_EMAIL', 5) || match;
    });

    // B) Automatische Erkennung gültiger IBANs (inkl. alphanumerischer Auslands-IBANs & Bindestriche)
    out = out.replace(IBAN_COUNTRY_REGEX, (match) => {
      const compact = match.replace(/[\s-]+/g, '');
      const digitCount = (compact.match(/\d/g) || []).length;
      if (compact.length >= 15 && compact.length <= 34 && digitCount >= 8) {
        return registerSecret(match, 'AUTO_IBAN', 15) || match;
      }
      return match;
    });

    // C) Automatische Erkennung von Wirtschafts-IdNr. (§ 139c AO, z. B. DE123456789-00001) vor USt-ID
    out = out.replace(/\bDE\s?\d{9}-\d{5}\b/g, (match) => {
      return registerSecret(match, 'AUTO_WIRTSCHAFTSID', 14) || match;
    });

    // D) Automatische Erkennung von USt-IdNr. (DE, ATU, CHE)
    out = out.replace(/\b(?:DE\s?\d{9}|ATU\s?\d{8}|CHE-?\d{3}\.?\d{3}\.?\d{3})\b/g, (match) => {
      return registerSecret(match, 'AUTO_USTID', 9) || match;
    });

    // E) Alle registrierten Stammdaten nach Länge absteigend ersetzen
    const rules = buildSortedRules();
    for (const { search, token } of rules) {
      if (!search || (out.includes(token) && search === token)) continue;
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
        if (
          [
            'mode',
            'engine',
            'role',
            'id',
            'akte_id',
            'user_id',
            'number',
            'pdf_base64',
            'enable_second_opinion',
            'round_number',
            'skip_quota_consume',
            'warroom_session_active'
          ].includes(k)
        ) {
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
   * Übersetzt alle `SONAR_PRIV_...`-Platzhalter (inkl. kleingeschriebener Bindestrich-Slugs
   * wie `sonar-priv-mandant-firma-1` in Dateinamen) wieder 1:1 in die echten Klardaten zurück.
   */
  const unmaskText = (maskedText) => {
    if (!maskedText || typeof maskedText !== 'string') return maskedText;
    let out = maskedText;

    const entries = Array.from(tokenToCanonical.entries()).sort(
      (a, b) => b[0].length - a[0].length
    );

    for (const [token, originalValue] of entries) {
      const parts = token.split('_').map(escapeRegExp);
      const flexiblePattern = `${parts.join('[_\\-\\s]+')}(?![0-9])`;
      const rx = new RegExp(flexiblePattern, 'gi');
      out = out.replace(rx, originalValue);
    }

    return out;
  };

  /**
   * Rekursive Rückübersetzung für komplette JSON-Antworten.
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
  'HINWEIS ZUR ROLLENZUORDNUNG: Tokens mit SONAR_PRIV_MANDANT_... bezeichnen IMMER unser eigenes Unternehmen / unseren Mandanten (Feld "unsere_firma" bzw. "unser_ansprechpartner") und NIEMALS den Gegner! ' +
  'Behandle diese SONAR_PRIV_...-Tokens exakt wie die echten Namen/Daten und übernimm sie 1:1 unverändert an den passenden Stellen in Analyse, JSON-Feldern, Briefkopf, Anrede und Grußformel – das lokale System setzt beim Empfänger automatisch wieder die Originaldaten ein!\n';