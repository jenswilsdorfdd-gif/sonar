// src/utils/euDataActZipExporter.js
// ZERO-DEPENDENCY EU-DATA-ACT-KOMPLETTEXPORT (VERORDNUNG (EU) 2023/2854 & ART. 20 DSGVO)
// - Lädt das mandantenisolierte Manifest über public.export_my_eu_data_act_manifest
// - Erzeugt geordnete JSON-/CSV-Stammdaten, FALLAKTE_*.md-Dossiers, .md-Zwillinge & lädt PDFs/Anhänge gedrosselt (3 parallel)
// - Nutzt reines ZIP-Store (UTF-8-Flag, IEEE CRC-32, Blob-Chunk-Assembly) ohne externe npm-Pakete und mit 350-MB-RAM-Schutz

import { supabase } from '../supabaseClient';

const MAX_BINARY_BYTES = 350 * 1024 * 1024; // 350 MB Browser-RAM-Schutzgrenze
const DOWNLOAD_CONCURRENCY = 3;

const textEncoder = new TextEncoder();

// Vorkalkulierte IEEE-802.3 CRC-32-Tabelle für standardkonforme ZIP-Archive
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosTimestamp(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { dosDate, dosTime };
}

// Erstellt ein standardkonformes ZIP-Blob (Store-Methode, UTF-8-Dateinamen) speicherschonend aus Chunks
function buildZipBlob(entries) {
  const { dosDate, dosTime } = getDosTimestamp();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.path);
    const dataBytes = entry.bytes instanceof Uint8Array ? entry.bytes : textEncoder.encode(String(entry.bytes || ''));
    const crc = crc32Bytes(dataBytes);
    const size = dataBytes.byteLength;

    // 1. Local File Header (30 Bytes + Dateiname)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);      // Version 2.0
    lv.setUint16(6, 0x0800, true);  // UTF-8-Flag (Umlaute unter Windows/macOS)
    lv.setUint16(8, 0, true);       // Methode 0 = Store
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // 2. Central Directory Header (46 Bytes + Dateiname)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.byteLength + size;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.byteLength;

  // 3. End of Central Directory Record (22 Bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
}

function sanitizePathSegment(raw, fallback = 'datei') {
  let clean = String(raw || '').trim();
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Rohwert belassen
  }
  clean = clean
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim();
  return clean.slice(0, 120) || fallback;
}

function makeUniqueZipPath(usedPaths, folder, filename) {
  const safeFolder = String(folder || '')
    .split('/')
    .map((s) => sanitizePathSegment(s, 'ordner'))
    .filter(Boolean)
    .join('/');
  const safeName = sanitizePathSegment(filename, 'datei.bin');
  const dotIdx = safeName.lastIndexOf('.');
  const stem = dotIdx > 0 ? safeName.slice(0, dotIdx) : safeName;
  const ext = dotIdx > 0 ? safeName.slice(dotIdx) : '';

  let candidate = safeFolder ? `${safeFolder}/${safeName}` : safeName;
  let counter = 2;
  while (usedPaths.has(candidate.toLowerCase())) {
    const nextName = `${stem}_${counter}${ext}`;
    candidate = safeFolder ? `${safeFolder}/${nextName}` : nextName;
    counter++;
  }
  usedPaths.add(candidate.toLowerCase());
  return candidate;
}

function toCsvUtf8Bom(rows, columns) {
  if (!Array.isArray(rows) || rows.length === 0) return '\uFEFF' + columns.join(';') + '\n';
  const esc = (val) => {
    const str = val === null || val === undefined
      ? ''
      : typeof val === 'object'
        ? JSON.stringify(val)
        : String(val);
    return `"${str.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  };
  const header = columns.join(';');
  const body = rows.map((r) => columns.map((c) => esc(r?.[c])).join(';')).join('\n');
  return `\uFEFF${header}\n${body}\n`;
}

// Erzeugt je Akte ein vollständiges, menschenlesbares FALLAKTE_*.md-Dossier
function buildFallakteMarkdown(akte, historieRows) {
  const lines = [
    `# FALLAKTE: ${akte.unser_zeichen || akte.id}`,
    '',
    `- **Unsere Firma / Mandant:** ${akte.unsere_firma || '-'}`,
    `- **Gegenseite / Behörde:** ${akte.gegner_name || '-'}`,
    `- **Aktenzeichen:** ${akte.aktenzeichen || '-'}`,
    `- **Thema / Betreff:** ${akte.thema || '-'}`,
    `- **Status:** ${akte.status || '-'}`,
    `- **Fristdatum:** ${akte.frist_datum || '-'}`,
    `- **Erstellt am:** ${akte.created_at || '-'}`,
    '',
    '---',
    '',
    `## Chronologischer Aktenverlauf (${historieRows.length} Einträge)`,
    ''
  ];

  const sorted = [...historieRows].sort(
    (a, b) => new Date(a.datum || a.created_at || 0) - new Date(b.datum || b.created_at || 0)
  );

  sorted.forEach((h, idx) => {
    lines.push(`### #${String(idx + 1).padStart(2, '0')} – ${h.datum || (h.created_at || '').slice(0, 10)} | ${h.typ || 'Vorgang'} (${h.kanal || '-'})`);
    lines.push(`- **Aktion:** ${h.aktion || '-'}`);
    if (h.dokument_url) lines.push(`- **Verknüpfte Dokumente:** ${h.dokument_url}`);
    if (h.brief_entwurf) {
      lines.push('', '```text', String(h.brief_entwurf).trim(), '```');
    }
    lines.push('');
  });

  return lines.join('\n');
}

// Lädt eine Storage-Datei (erst direkter Abruf, bei privaten Buckets Fallback über authentifiziertes Supabase Storage)
async function downloadStorageBytes(url) {
  try {
    const res = await fetch(url);
    if (res.ok) {
      return new Uint8Array(await res.arrayBuffer());
    }
  } catch {
    // Fallback unten versuchen
  }

  const storageMatch = String(url || '').match(/\/storage\/v1\/object\/(?:public|authenticated|sign)\/([^/]+)\/([^?#]+)/i);
  if (storageMatch) {
    const bucket = decodeURIComponent(storageMatch[1]);
    const objectPath = decodeURIComponent(storageMatch[2]);
    const { data, error } = await supabase.storage.from(bucket).download(objectPath);
    if (!error && data) {
      return new Uint8Array(await data.arrayBuffer());
    }
  }
  return null;
}

export async function runEuDataActZipExport({
  includeInbound = true,
  companyFilter = null,
  onProgress = null
} = {}) {
  const report = (stage, percent, detail) => {
    if (typeof onProgress === 'function') {
      onProgress({ stage, percent, detail });
    }
  };

  report('manifest', 5, 'Lade mandantenisoliertes Export-Manifest aus Supabase...');

  const { data: manifest, error } = await supabase.rpc('export_my_eu_data_act_manifest', {
    p_include_inbound: Boolean(includeInbound),
    p_company_filter: companyFilter ? String(companyFilter).trim() : null
  });

  if (error) {
    throw new Error(error.message || 'Export-Manifest konnte nicht geladen werden.');
  }

  const data = manifest?.data || {};
  const mandanten = Array.isArray(data.mandanten) ? data.mandanten : [];
  const gegner = Array.isArray(data.gegner) ? data.gegner : [];
  const akten = Array.isArray(data.akten) ? data.akten : [];
  const historie = Array.isArray(data.akten_historie) ? data.akten_historie : [];
  const wissen = Array.isArray(data.wissensdatenbank) ? data.wissensdatenbank : [];
  const inbound = Array.isArray(data.inbound_emails) ? data.inbound_emails : [];
  const storageFiles = Array.isArray(manifest?.storage_files) ? manifest.storage_files : [];

  const entries = [];
  const usedPaths = new Set();
  const addTextEntry = (folder, filename, content) => {
    const path = makeUniqueZipPath(usedPaths, folder, filename);
    entries.push({ path, bytes: textEncoder.encode(String(content || '')) });
    return path;
  };
  const addBinaryEntry = (folder, filename, bytes) => {
    const path = makeUniqueZipPath(usedPaths, folder, filename);
    entries.push({ path, bytes });
    return path;
  };

  report('structured', 15, 'Erzeuge Stammdaten, Fallakten-Dossiers & .md-Zwillinge...');

  // 1. Stammdaten (JSON + Excel-freundliches CSV)
  addTextEntry('01_Stammdaten', 'mandanten.json', JSON.stringify(mandanten, null, 2));
  addTextEntry(
    '01_Stammdaten',
    'mandanten.csv',
    toCsvUtf8Bom(mandanten, ['id', 'firmenname', 'rechtsform', 'strasse', 'plz', 'ort', 'email', 'fax', 'steuernummer', 'ust_id'])
  );
  addTextEntry('01_Stammdaten', 'gegner.json', JSON.stringify(gegner, null, 2));
  addTextEntry(
    '01_Stammdaten',
    'gegner.csv',
    toCsvUtf8Bom(gegner, ['id', 'name', 'kategorie', 'strasse', 'plz', 'ort', 'email', 'fax', 'telefon'])
  );

  // 2. Akten, Historie & je Akte ein FALLAKTE_*.md-Dossier
  addTextEntry('02_Akten_und_Fallakten', 'akten.json', JSON.stringify(akten, null, 2));
  addTextEntry('02_Akten_und_Fallakten', 'akten_historie.json', JSON.stringify(historie, null, 2));

  const historieByAkte = new Map();
  for (const h of historie) {
    const aid = h.akte_id;
    if (!historieByAkte.has(aid)) historieByAkte.set(aid, []);
    historieByAkte.get(aid).push(h);
  }
  for (const akte of akten) {
    const slug = sanitizePathSegment(akte.unser_zeichen || akte.aktenzeichen || akte.id, 'Akte');
    const md = buildFallakteMarkdown(akte, historieByAkte.get(akte.id) || []);
    addTextEntry('02_Akten_und_Fallakten', `FALLAKTE_${slug}.md`, md);
  }

  // 3. Eigene .md-Zwillinge direkt aus wissensdatenbank (verlustfrei auch ohne Storage-Abruf)
  for (const w of wissen) {
    if (!w?.inhalt_text) continue;
    const rawName = String(w.datei_name || `wissen_${w.id}.md`).trim();
    const mdName = rawName.toLowerCase().endsWith('.md') ? rawName : `${rawName}.md`;
    addTextEntry('03_Dokumente_PDF_und_MD/MD_Zwillinge', mdName, w.inhalt_text);
  }

  // 4. Optional: Eigener E-Mail-Posteingang & Archiv
  if (includeInbound) {
    addTextEntry('04_Posteingang', 'inbound_emails.json', JSON.stringify(inbound, null, 2));
    addTextEntry(
      '04_Posteingang',
      'inbound_emails.csv',
      toCsvUtf8Bom(inbound, ['id', 'received_at', 'status', 'unsere_firma', 'from_email', 'to_address', 'subject', 'labels'])
    );
  }

  // 5. Binärdateien (.pdf, .md, Signaturen, Mail-Anhänge) mit 3er-Parallelität & 350-MB-RAM-Schutz laden
  const downloadedFiles = [];
  const failedFiles = [];
  const skippedLimitFiles = [];
  let totalBinaryBytes = 0;
  let processed = 0;
  let nextIdx = 0;

  const worker = async () => {
    while (nextIdx < storageFiles.length) {
      const idx = nextIdx++;
      const fileSpec = storageFiles[idx];
      if (!fileSpec?.url) {
        processed++;
        continue;
      }

      if (totalBinaryBytes >= MAX_BINARY_BYTES) {
        skippedLimitFiles.push({
          filename: fileSpec.filename,
          url: fileSpec.url,
          reason: 'Browser-RAM-Schutzgrenze (350 MB) erreicht – bitte Firmenfilter nutzen.'
        });
        processed++;
        continue;
      }

      const bytes = await downloadStorageBytes(fileSpec.url);
      processed++;

      if (bytes && bytes.byteLength > 0) {
        if (totalBinaryBytes + bytes.byteLength > MAX_BINARY_BYTES) {
          skippedLimitFiles.push({
            filename: fileSpec.filename,
            url: fileSpec.url,
            reason: 'Browser-RAM-Schutzgrenze (350 MB) erreicht.'
          });
        } else {
          totalBinaryBytes += bytes.byteLength;
          const savedPath = addBinaryEntry(fileSpec.folder || '03_Dokumente_PDF_und_MD', fileSpec.filename, bytes);
          downloadedFiles.push({ path: savedPath, bytes: bytes.byteLength, source: fileSpec.source });
        }
      } else {
        failedFiles.push({ filename: fileSpec.filename, url: fileSpec.url, source: fileSpec.source });
      }

      const pct = 20 + Math.round((processed / Math.max(1, storageFiles.length)) * 70);
      report('downloading', pct, `Lade Dokumente (${processed}/${storageFiles.length}) – ${(totalBinaryBytes / (1024 * 1024)).toFixed(1)} MB`);
    }
  };

  if (storageFiles.length > 0) {
    const workerCount = Math.min(DOWNLOAD_CONCURRENCY, storageFiles.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  // 6. Abschluss-Manifest & deutsche README ins Archiv legen
  const exportSummary = {
    schema_version: manifest?.schema_version || 'eu-data-act-v1.0',
    legal_basis: manifest?.legal_basis || 'Verordnung (EU) 2023/2854 (EU Data Act) & Art. 20 DSGVO',
    exported_at: manifest?.exported_at || new Date().toISOString(),
    exporter_email: manifest?.exporter_email || null,
    company_filter: companyFilter || null,
    counts: manifest?.counts || {},
    files_downloaded: downloadedFiles.length,
    files_failed: failedFiles.length,
    files_skipped_ram_limit: skippedLimitFiles.length,
    binary_size_mb: Number((totalBinaryBytes / (1024 * 1024)).toFixed(2)),
    failed_files: failedFiles,
    skipped_files: skippedLimitFiles
  };

  addTextEntry('', 'MANIFEST.json', JSON.stringify(exportSummary, null, 2));
  addTextEntry(
    '',
    'README_EU_DATA_ACT.txt',
    [
      'SONAR COCKPIT – VOLLSTÄNDIGER DATENEXPORT NACH EU DATA ACT & ART. 20 DSGVO',
      '=========================================================================',
      `Exportzeitpunkt:     ${new Date().toLocaleString('de-DE')}`,
      `Mandanten-Konto:     ${exportSummary.exporter_email || '-'}`,
      `Firmenfilter:        ${companyFilter || 'Alle eigenen Firmen & Akten'}`,
      `Akten / Dossiers:    ${akten.length} Akten (${historie.length} Verlaufseinträge)`,
      `MD-Zwillinge:        ${wissen.length} Einträge`,
      `E-Mails:             ${includeInbound ? inbound.length : 'Nicht einbezogen'}`,
      `Geladene Dateien:    ${downloadedFiles.length} (${exportSummary.binary_size_mb} MB)`,
      ...(skippedLimitFiles.length > 0
        ? [`Hinweis RAM-Limit:   ${skippedLimitFiles.length} Datei(en) übersprungen (bitte Firmenfilter für Teil-Export nutzen).`]
        : []),
      ...(failedFiles.length > 0
        ? [`Hinweis Abruf:       ${failedFiles.length} externe/verwaiste Datei-URL(s) siehe MANIFEST.json.`]
        : []),
      '',
      'ORDNERSTRUKTUR:',
      '- 01_Stammdaten/           Eigene Firmen (WIR), Signaturen & Gegner-CRM (JSON & CSV)',
      '- 02_Akten_und_Fallakten/  Alle Akten, Verlauf & menschenlesbare FALLAKTE_*.md-Dossiers',
      '- 03_Dokumente_PDF_und_MD/ Original-PDFs & .md-Zwillinge',
      '- 04_Posteingang/          Eigene E-Mails, Archiv & gespeicherte Anhänge'
    ].join('\n')
  );

  report('zipping', 94, `Packe ZIP-Archiv (${entries.length} Dateien)...`);
  const zipBlob = buildZipBlob(entries);

  const dateStamp = new Date().toISOString().slice(0, 10);
  const compSuffix = companyFilter ? `_${sanitizePathSegment(companyFilter, 'Firma').slice(0, 30)}` : '';
  const zipFileName = `SONAR_EU_Data_Act_Export_${dateStamp}${compSuffix}.zip`;

  const dlUrl = URL.createObjectURL(zipBlob);
  const anchor = document.createElement('a');
  anchor.href = dlUrl;
  anchor.download = zipFileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(dlUrl), 15000);

  report('done', 100, `ZIP-Export abgeschlossen: ${zipFileName}`);

  return {
    zipFileName,
    totalEntries: entries.length,
    ...exportSummary
  };
}