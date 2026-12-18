// SONAR_COCKPIT – Hilfsfunktionen fuer Adressbuch (CSV/vCard-Import), Geburtstage & Kalender (ICS/webcal)
// Reine Browser-/JS-Bordmittel ohne zusaetzliche npm-Abhaengigkeiten.

export const CONTACT_CATEGORY_OPTIONS = [
    { value: 'kunde', label: 'Kunde / Mandant' },
    { value: 'interessent', label: 'Interessent' },
    { value: 'partner', label: 'Partner / Berater' },
    { value: 'lieferant', label: 'Lieferant / Dienstleister' },
    { value: 'behoerde', label: 'Behoerde / Institution' },
    { value: 'privat', label: 'Privat' },
    { value: 'sonstiges', label: 'Sonstiges' }
  ];
  
  export const CALENDAR_EVENT_TYPE_OPTIONS = [
    { value: 'termin', label: 'Termin' },
    { value: 'frist', label: 'Frist' },
    { value: 'wiedervorlage', label: 'Wiedervorlage' },
    { value: 'telefonat', label: 'Telefonat' },
    { value: 'meeting', label: 'Meeting' },
    { value: 'geburtstag', label: 'Geburtstag' }
  ];
  
  /**
   * Formatiert den primaeren Anzeigenamen eines Kontakts.
   */
  export function formatContactDisplayName(contact) {
    if (!contact) return 'Unbekannter Kontakt';
    const fullName = [contact.first_name, contact.last_name]
      .map((v) => (v || '').trim())
      .filter(Boolean)
      .join(' ');
    if (fullName) return fullName;
    if (contact.display_name && String(contact.display_name).trim()) {
      return String(contact.display_name).trim();
    }
    if (contact.company && String(contact.company).trim()) {
      return String(contact.company).trim();
    }
    if (contact.email && String(contact.email).trim()) {
      return String(contact.email).trim();
    }
    return 'Unbenannter Kontakt';
  }
  
  /**
   * Prueft, ob ein Jahr ein Schaltjahr ist.
   */
  export function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }
  
  /**
   * Normalisiert diverse Datumsformate (DD.MM.YYYY, YYYY-MM-DD, YYYYMMDD, DD/MM/YYYY)
   * in das ISO-Format YYYY-MM-DD. Gibt bei ungueltigen Eingaben null zurueck.
   */
  export function normalizeBirthdayIso(rawValue) {
    if (!rawValue) return null;
    const cleaned = String(rawValue).trim();
    if (!cleaned) return null;
  
    let year = null;
    let month = null;
    let day = null;
  
    // Format: YYYY-MM-DD (optional mit Uhrzeit)
    let match = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) {
      year = parseInt(match[1], 10);
      month = parseInt(match[2], 10);
      day = parseInt(match[3], 10);
    }
  
    // Format: DD.MM.YYYY
    if (year === null) {
      match = cleaned.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
      if (match) {
        day = parseInt(match[1], 10);
        month = parseInt(match[2], 10);
        year = parseInt(match[3], 10);
      }
    }
  
    // Format: YYYYMMDD (haeufig in vCard 3.0/4.0)
    if (year === null) {
      match = cleaned.match(/^(\d{4})(\d{2})(\d{2})$/);
      if (match) {
        year = parseInt(match[1], 10);
        month = parseInt(match[2], 10);
        day = parseInt(match[3], 10);
      }
    }
  
    // Format: DD/MM/YYYY
    if (year === null) {
      match = cleaned.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (match) {
        day = parseInt(match[1], 10);
        month = parseInt(match[2], 10);
        year = parseInt(match[3], 10);
      }
    }
  
    if (year === null || month === null || day === null) return null;
    if (year < 1900 || year > 2100) return null;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  
    // Plausibilitaetspruefung des Kalendertages
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() !== month - 1 ||
      probe.getUTCDate() !== day
    ) {
      return null;
    }
  
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
  }
  
  /**
   * Berechnet das naechste Geburtstagsdatum ab dem Referenzdatum.
   * Beschluss 2A: Der 29.02. wird in Nicht-Schaltjahren auf den 01.03. abgebildet.
   */
  export function getNextBirthdayDate(birthDateIso, referenceDate = new Date()) {
    const normalized = normalizeBirthdayIso(birthDateIso);
    if (!normalized) return null;
  
    const [, mmStr, ddStr] = normalized.split('-');
    const month = parseInt(mmStr, 10);
    const day = parseInt(ddStr, 10);
  
    const today = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate()
    );
  
    const buildOccurrence = (targetYear) => {
      if (month === 2 && day === 29 && !isLeapYear(targetYear)) {
        return new Date(targetYear, 2, 1); // 01.03. in Nicht-Schaltjahren
      }
      return new Date(targetYear, month - 1, day);
    };
  
    let next = buildOccurrence(today.getFullYear());
    if (next < today) {
      next = buildOccurrence(today.getFullYear() + 1);
    }
    return next;
  }
  
  /**
   * Gibt die Anzahl der Tage bis zum naechsten Geburtstag zurueck (0 = heute).
   */
  export function getDaysUntilNextBirthday(birthDateIso, referenceDate = new Date()) {
    const next = getNextBirthdayDate(birthDateIso, referenceDate);
    if (!next) return null;
  
    const todayUtc = Date.UTC(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate()
    );
    const nextUtc = Date.UTC(next.getFullYear(), next.getMonth(), next.getDate());
    return Math.round((nextUtc - todayUtc) / 86400000);
  }
  
  /**
   * Formatiert ein ISO-Datum oder Date-Objekt fuer die deutsche Anzeige.
   */
  export function formatGermanDate(value, includeTime = false) {
    if (!value) return '-';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
  
    const dd = String(date.getDate()).padStart(2, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const yyyy = date.getFullYear();
  
    if (!includeTime) {
      return `${dd}.${mm}.${yyyy}`;
    }
    const hh = String(date.getHours()).padStart(2, '0');
    const min = String(date.getMinutes()).padStart(2, '0');
    return `${dd}.${mm}.${yyyy}, ${hh}:${min} Uhr`;
  }
  
  // ---------------------------------------------------------------------------
  // CSV-IMPORT (RFC 4180, automatische Trennzeichen-Erkennung, DE/EN-Header)
  // ---------------------------------------------------------------------------
  
  function normalizeHeaderKey(header) {
    return String(header || '')
      .replace(/^\uFEFF/, '')
      .trim()
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }
  
  function detectCsvDelimiter(csvText) {
    const firstLine = (csvText.split(/\r?\n/)[0] || '').replace(/"[^"]*"/g, '');
    const semiCount = (firstLine.match(/;/g) || []).length;
    const commaCount = (firstLine.match(/,/g) || []).length;
    const tabCount = (firstLine.match(/\t/g) || []).length;
  
    if (tabCount > semiCount && tabCount > commaCount) return '\t';
    if (semiCount >= commaCount && semiCount > 0) return ';';
    return ',';
  }
  
  function parseCsvRows(csvText, delimiter) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
  
    for (let i = 0; i < csvText.length; i += 1) {
      const ch = csvText[i];
      const next = csvText[i + 1];
  
      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
        i += 1;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  
    if (field.length > 0 || row.length > 0) {
      row.push(field.trim());
      rows.push(row);
    }
  
    return rows.filter((r) => r.some((cell) => cell !== ''));
  }
  
  const CSV_HEADER_MAP = {
    // Name
    vorname: 'first_name',
    first_name: 'first_name',
    firstname: 'first_name',
    given_name: 'first_name',
    nachname: 'last_name',
    familienname: 'last_name',
    last_name: 'last_name',
    lastname: 'last_name',
    surname: 'last_name',
    family_name: 'last_name',
    name: 'full_name',
    vollstaendiger_name: 'full_name',
    anzeigename: 'full_name',
    display_name: 'full_name',
    full_name: 'full_name',
    anrede: 'salutation',
    salutation: 'salutation',
    titel: 'title',
    position: 'job_title',
    rolle: 'job_title',
    job_title: 'job_title',
    // Firma
    firma: 'company',
    unternehmen: 'company',
    organisation: 'company',
    organization: 'company',
    organization_name: 'company',
    company: 'company',
    company_name: 'company',
    // Kommunikation
    email: 'email',
    e_mail: 'email',
    e_mail_adresse: 'email',
    email_address: 'email',
    e_mail_1_value: 'email',
    mail: 'email',
    telefon: 'phone',
    telefonnummer: 'phone',
    phone: 'phone',
    phone_number: 'phone',
    phone_1_value: 'phone',
    geschaeftlich: 'phone',
    business_phone: 'phone',
    mobil: 'mobile',
    mobiltelefon: 'mobile',
    handy: 'mobile',
    mobile: 'mobile',
    mobile_phone: 'mobile',
    fax: 'fax',
    // Geburtstag
    geburtstag: 'birthday',
    geburtsdatum: 'birthday',
    birthday: 'birthday',
    birth_date: 'birthday',
    birthdate: 'birthday',
    // Adresse
    strasse: 'street',
    street: 'street',
    adresse: 'street',
    address: 'street',
    plz: 'postal_code',
    postleitzahl: 'postal_code',
    zip: 'postal_code',
    postal_code: 'postal_code',
    ort: 'city',
    stadt: 'city',
    city: 'city',
    land: 'country',
    country: 'country',
    // Sonstiges
    kategorie: 'category',
    category: 'category',
    gruppe: 'category',
    notizen: 'notes',
    notiz: 'notes',
    bemerkung: 'notes',
    notes: 'notes'
  };
  
  function splitFullName(fullName) {
    const parts = String(fullName || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return { first_name: '', last_name: '' };
    if (parts.length === 1) return { first_name: '', last_name: parts[0] };
    return {
      first_name: parts.slice(0, -1).join(' '),
      last_name: parts[parts.length - 1]
    };
  }
  
  function normalizeContactRecord(raw, sourceLabel) {
    let firstName = (raw.first_name || '').trim();
    let lastName = (raw.last_name || '').trim();
  
    if (!firstName && !lastName && raw.full_name) {
      const split = splitFullName(raw.full_name);
      firstName = split.first_name;
      lastName = split.last_name;
    }
  
    const company = (raw.company || '').trim();
    const email = (raw.email || '').trim().toLowerCase();
    const phone = (raw.phone || '').trim();
    const mobile = (raw.mobile || '').trim();
    const fax = (raw.fax || '').trim();
    const birthday = normalizeBirthdayIso(raw.birthday);
  
    const addressParts = [
      (raw.street || '').trim(),
      [(raw.postal_code || '').trim(), (raw.city || '').trim()].filter(Boolean).join(' '),
      (raw.country || '').trim()
    ].filter(Boolean);
  
    const rawCategory = (raw.category || '').trim().toLowerCase();
    const matchedCat = CONTACT_CATEGORY_OPTIONS.find(
      (opt) => opt.value === rawCategory || opt.label.toLowerCase().includes(rawCategory)
    );
  
    return {
      salutation: (raw.salutation || '').trim() || null,
      first_name: firstName || null,
      last_name: lastName || null,
      company: company || null,
      job_title: (raw.job_title || '').trim() || null,
      email: email || null,
      phone: phone || null,
      mobile: mobile || null,
      fax: fax || null,
      birthday,
      street: (raw.street || '').trim() || null,
      postal_code: (raw.postal_code || '').trim() || null,
      city: (raw.city || '').trim() || null,
      country: (raw.country || '').trim() || null,
      address: addressParts.join(', ') || null,
      category: matchedCat ? matchedCat.value : 'kunde',
      notes: (raw.notes || '').trim() || null,
      import_source: sourceLabel
    };
  }
  
  /**
   * Parst eine CSV-Datei in standardisierte Kontakt-Datensaetze.
   */
  export function parseContactsCsv(csvText) {
    const cleaned = String(csvText || '').replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      return { contacts: [], skipped: 0, warnings: ['Die CSV-Datei ist leer.'], detectedDelimiter: ';' };
    }
  
    const delimiter = detectCsvDelimiter(cleaned);
    const rows = parseCsvRows(cleaned, delimiter);
    if (rows.length < 2) {
      return {
        contacts: [],
        skipped: 0,
        warnings: ['Es wurden keine Datenzeilen unterhalb der Kopfzeile gefunden.'],
        detectedDelimiter: delimiter
      };
    }
  
    const headerRow = rows[0];
    const columnMap = headerRow.map((h) => CSV_HEADER_MAP[normalizeHeaderKey(h)] || null);
    const warnings = [];
  
    if (!columnMap.some(Boolean)) {
      warnings.push('Keine bekannten Spaltenkoepfe erkannt (erwartet z. B. Vorname, Nachname, Firma, E-Mail, Telefon, Geburtstag).');
    }
  
    const contacts = [];
    let skipped = 0;
  
    for (let r = 1; r < rows.length; r += 1) {
      const cells = rows[r];
      const raw = {};
      for (let c = 0; c < columnMap.length; c += 1) {
        const targetKey = columnMap[c];
        if (!targetKey) continue;
        const val = (cells[c] || '').trim();
        if (val && !raw[targetKey]) {
          raw[targetKey] = val;
        }
      }
  
      const record = normalizeContactRecord(raw, 'csv_import');
      const hasIdentity = Boolean(record.first_name || record.last_name || record.company || record.email);
      if (!hasIdentity) {
        skipped += 1;
        continue;
      }
      contacts.push(record);
    }
  
    return { contacts, skipped, warnings, detectedDelimiter: delimiter };
  }
  
  // ---------------------------------------------------------------------------
  // VCARD-IMPORT (.vcf 2.1 / 3.0 / 4.0 inkl. Quoted-Printable & Line-Unfolding)
  // ---------------------------------------------------------------------------
  
  function decodeQuotedPrintableUtf8(str) {
    const softUnwrapped = String(str || '').replace(/=\r?\n/g, '');
    const bytes = [];
    for (let i = 0; i < softUnwrapped.length; i += 1) {
      if (softUnwrapped[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(softUnwrapped.slice(i + 1, i + 3))) {
        bytes.push(parseInt(softUnwrapped.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        bytes.push(softUnwrapped.charCodeAt(i));
      }
    }
    try {
      return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
    } catch (_e) {
      return softUnwrapped;
    }
  }
  
  function unescapeVcfValue(value) {
    return String(value || '')
      .replace(/\\n/gi, '\n')
      .replace(/\\,/g, ',')
      .replace(/\\;/g, ';')
      .replace(/\\\\/g, '\\')
      .trim();
  }
  
  /**
   * Parst eine vCard-Datei (.vcf) in standardisierte Kontakt-Datensaetze.
   */
  export function parseContactsVcf(vcfText) {
    const cleaned = String(vcfText || '').replace(/^\uFEFF/, '');
    if (!cleaned.trim()) {
      return { contacts: [], skipped: 0, warnings: ['Die vCard-Datei ist leer.'] };
    }
  
    // Gefaltete vCard-Zeilen zusammenfuehren (RFC 6350)
    const unfolded = cleaned.replace(/\r?\n[ \t]/g, '');
    const cardBlocks = unfolded.match(/BEGIN:VCARD[\s\S]*?END:VCARD/gi) || [];
  
    if (cardBlocks.length === 0) {
      return { contacts: [], skipped: 0, warnings: ['Keine gueltigen VCARD-Eintraege gefunden.'] };
    }
  
    const contacts = [];
    let skipped = 0;
    const warnings = [];
  
    for (const block of cardBlocks) {
      const lines = block.split(/\r?\n/).filter(Boolean);
      const raw = {};
  
      for (const line of lines) {
        const colonIdx = line.indexOf(':');
        if (colonIdx === -1) continue;
  
        const leftPart = line.slice(0, colonIdx);
        let value = line.slice(colonIdx + 1);
        const upperLeft = leftPart.toUpperCase();
  
        if (upperLeft.includes('ENCODING=QUOTED-PRINTABLE')) {
          value = decodeQuotedPrintableUtf8(value);
        }
  
        // Property-Name ohne optionalen Gruppenpraefix (z. B. item1.EMAIL)
        const propToken = upperLeft.split(';')[0];
        const propName = propToken.includes('.') ? propToken.split('.').pop() : propToken;
  
        if (propName === 'FN' && !raw.full_name) {
          raw.full_name = unescapeVcfValue(value);
        } else if (propName === 'N') {
          const parts = value.split(';').map(unescapeVcfValue);
          if (parts[0]) raw.last_name = parts[0];
          if (parts[1]) raw.first_name = parts[1];
          if (parts[3] && !raw.salutation) raw.salutation = parts[3];
        } else if (propName === 'ORG' && !raw.company) {
          raw.company = value
            .split(';')
            .map(unescapeVcfValue)
            .filter(Boolean)
            .join(' - ');
        } else if (propName === 'TITLE' && !raw.job_title) {
          raw.job_title = unescapeVcfValue(value);
        } else if (propName === 'EMAIL' && !raw.email) {
          raw.email = unescapeVcfValue(value);
        } else if (propName === 'TEL') {
          const cleanedTel = unescapeVcfValue(value);
          if (upperLeft.includes('FAX')) {
            if (!raw.fax) raw.fax = cleanedTel;
          } else if (upperLeft.includes('CELL') || upperLeft.includes('MOBILE')) {
            if (!raw.mobile) raw.mobile = cleanedTel;
          } else if (!raw.phone) {
            raw.phone = cleanedTel;
          }
        } else if (propName === 'BDAY' && !raw.birthday) {
          raw.birthday = unescapeVcfValue(value);
        } else if (propName === 'ADR' && !raw.street && !raw.city) {
          // ADR-Format: PO Box;Extended;Street;City;Region;PostalCode;Country
          const adrParts = value.split(';').map(unescapeVcfValue);
          if (adrParts[2]) raw.street = adrParts[2];
          if (adrParts[3]) raw.city = adrParts[3];
          if (adrParts[5]) raw.postal_code = adrParts[5];
          if (adrParts[6]) raw.country = adrParts[6];
        } else if (propName === 'NOTE' && !raw.notes) {
          raw.notes = unescapeVcfValue(value);
        } else if (propName === 'CATEGORIES' && !raw.category) {
          raw.category = unescapeVcfValue(value).split(',')[0].trim();
        }
      }
  
      const record = normalizeContactRecord(raw, 'vcard_import');
      const hasIdentity = Boolean(record.first_name || record.last_name || record.company || record.email);
      if (!hasIdentity) {
        skipped += 1;
        continue;
      }
      contacts.push(record);
    }
  
    return { contacts, skipped, warnings };
  }
  
  /**
   * Automatische Weiche fuer hochgeladene CSV- und vCard-Dateien.
   */
  export function parseContactsFileContent(fileName, content) {
    const lowerName = String(fileName || '').toLowerCase();
    const text = String(content || '');
  
    if (lowerName.endsWith('.vcf') || lowerName.endsWith('.vcard') || /BEGIN:VCARD/i.test(text)) {
      return { format: 'vcf', ...parseContactsVcf(text) };
    }
    return { format: 'csv', ...parseContactsCsv(text) };
  }
  
  /**
   * Bereitet Kontakte dedupliziert fuer den Supabase-RPC bulk_import_sonar_contacts auf.
   */
  export function buildBulkImportPayload(contacts, fallbackSource = 'import') {
    const seen = new Set();
    const result = [];
  
    for (const c of contacts || []) {
      const key = [
        (c.email || '').trim().toLowerCase(),
        (c.first_name || '').trim().toLowerCase(),
        (c.last_name || '').trim().toLowerCase(),
        (c.company || '').trim().toLowerCase()
      ].join('|');
  
      if (key === '|||' || seen.has(key)) continue;
      seen.add(key);
  
      result.push({
        salutation: c.salutation || null,
        first_name: c.first_name || null,
        last_name: c.last_name || null,
        company: c.company || null,
        job_title: c.job_title || null,
        email: c.email || null,
        phone: c.phone || null,
        mobile: c.mobile || null,
        fax: c.fax || null,
        birthday: normalizeBirthdayIso(c.birthday),
        street: c.street || null,
        postal_code: c.postal_code || null,
        city: c.city || null,
        country: c.country || null,
        category: c.category || 'kunde',
        notes: c.notes || null,
        import_source: c.import_source || fallbackSource
      });
    }
  
    return result;
  }
  
  // ---------------------------------------------------------------------------
  // ICS-EXPORT (RFC 5545) & WEBCAL-HANDY-ABO-LINK (Beschluss 3A)
  // ---------------------------------------------------------------------------
  
  export function escapeIcsText(value) {
    return String(value || '')
      .replace(/\\/g, '\\\\')
      .replace(/\r\n/g, '\\n')
      .replace(/\n/g, '\\n')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,');
  }
  
  export function formatIcsDateTimeUtc(dateInput) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(d.getTime())) return null;
    const pad = (n) => String(n).padStart(2, '0');
    return (
      `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
      `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
    );
  }
  
  export function formatIcsDateOnly(dateInput) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(d.getTime())) return null;
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  }
  
  function buildVeventLines(eventItem) {
    const startRaw = eventItem.start_at || eventItem.starts_at || eventItem.start_date;
    if (!startRaw) return [];
  
    const isAllDay = Boolean(eventItem.all_day || eventItem.is_all_day);
    const startDate = new Date(startRaw);
    if (Number.isNaN(startDate.getTime())) return [];
  
    const endRaw = eventItem.end_at || eventItem.ends_at || eventItem.end_date;
    let endDate = endRaw ? new Date(endRaw) : null;
    if (!endDate || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
      endDate = isAllDay
        ? new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + 1)
        : new Date(startDate.getTime() + 60 * 60 * 1000);
    }
  
    const uid = `${eventItem.id || `sonar-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}@sonar-hub.de`;
    const dtStamp = formatIcsDateTimeUtc(new Date());
  
    const lines = [
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${dtStamp}`
    ];
  
    if (isAllDay) {
      lines.push(`DTSTART;VALUE=DATE:${formatIcsDateOnly(startDate)}`);
      lines.push(`DTEND;VALUE=DATE:${formatIcsDateOnly(endDate)}`);
    } else {
      lines.push(`DTSTART:${formatIcsDateTimeUtc(startDate)}`);
      lines.push(`DTEND:${formatIcsDateTimeUtc(endDate)}`);
    }
  
    lines.push(`SUMMARY:${escapeIcsText(eventItem.title || 'SONAR Termin')}`);
    if (eventItem.description) {
      lines.push(`DESCRIPTION:${escapeIcsText(eventItem.description)}`);
    }
    if (eventItem.location) {
      lines.push(`LOCATION:${escapeIcsText(eventItem.location)}`);
    }
    lines.push('END:VEVENT');
    return lines;
  }
  
  /**
   * Erzeugt eine RFC-5545-konforme .ics-Datei fuer eine Liste von Terminen.
   */
  export function buildCalendarIcs(events, calendarName = 'SONAR Cockpit Kalender') {
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//SONAR Cockpit//Kalender//DE',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
      'X-WR-TIMEZONE:Europe/Berlin'
    ];
  
    for (const ev of events || []) {
      const vevent = buildVeventLines(ev);
      if (vevent.length > 0) {
        lines.push(...vevent);
      }
    }
  
    lines.push('END:VCALENDAR');
    return `${lines.join('\r\n')}\r\n`;
  }
  
  /**
   * Erzeugt eine .ics-Datei fuer einen einzelnen Termin.
   */
  export function buildSingleEventIcs(eventItem) {
    return buildCalendarIcs([eventItem], eventItem?.title || 'SONAR Termin');
  }
  
  /**
   * Loest den Browser-Download einer generierten .ics-Datei aus.
   */
  export function downloadIcsFile(icsContent, fileName = 'sonar-kalender.ics') {
    const safeName = String(fileName || 'sonar-kalender.ics').endsWith('.ics')
      ? fileName
      : `${fileName}.ics`;
    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  
  /**
   * Baut HTTPS- und webcal://-Abo-URLs fuer die Edge Function sonar-contacts-calendar (Beschluss 3A).
   */
  export function buildCalendarFeedUrls(supabaseUrl, rawToken) {
    const base = String(supabaseUrl || '').replace(/\/+$/, '');
    const token = encodeURIComponent(String(rawToken || '').trim());
    if (!base || !token) {
      return { httpsUrl: '', webcalUrl: '' };
    }
    const httpsUrl = `${base}/functions/v1/sonar-contacts-calendar?token=${token}`;
    const webcalUrl = httpsUrl.replace(/^https?:\/\//i, 'webcal://');
    return { httpsUrl, webcalUrl };
  }
  