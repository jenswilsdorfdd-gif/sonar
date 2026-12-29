// src/hooks/useAktenScannerImport.js
// KAPSELT KI-WEB-SCANNER, MAGIC-/JSON-IMPORT, IMPORT_QUEUE-REALTIME & TRESOR-/GEGNER-CRM-ABGLEICH
// 100 % verlustfreie Auslagerung aus AktenCockpit.jsx inkl. Fehler-/Kontingentschranke,
// 32k-Kopf/Schluss-Textextraktion, kollisionssicherem Twin-Storage, Firmen-Slot-Prüfung (max_companies)
// sowie Stufe 1.2f Akten-Hygiene-, Streitgegenstands- & Fristenschutz-Weiche (-U01).

import { useEffect, useRef } from 'react';
import { supabase } from '../supabaseClient';
import { syncToGithub, normalizeName, cleanVal } from '../utils';
import {
  sanitizeOwnContactName,
  cleanSlugForFilename,
  normalizeDateForInput,
  formatRufnummer,
  cleanOrgName,
  fuzzyMatch,
  findBestMatchingAkteInList,
  findSmartBezugInAkte,
  extractTextFromPDF,
  fileToBase64
} from '../utils/aktenHelpers';
import {
  checkPrivacyGateForScanner,
  createPrivacySession,
  PRIVACY_TOKEN_AI_INSTRUCTION
} from '../utils/privacyMasker';
import { PRIMARY_OWNER_USER_ID, isFullAccessSession } from '../config/authRoles';

// Stellt sicher, dass bei mehrseitigen Bescheiden sowohl Rubrum/Tenor am Anfang
// als auch Rechtsbehelfsbelehrung, Fristen und Sachbearbeiter am Dokumentende an die KI übergeben werden.
function buildSmartExcerptForIngestion(fullText, maxChars = 32000) {
  const clean = String(fullText || '');
  if (clean.length <= maxChars) return clean;

  const headChars = 22000;
  const tailChars = 10000;
  const headPart = clean.slice(0, headChars);
  const tailPart = clean.slice(-tailChars);

  return [
    headPart,
    '\n\n[... MITTELTEIL FÜR INITIAL-TRIAGE GEKÜRZT – ES FOLGT DER SCHLUSSABSCHNITT INKL. RECHTSBEHELFSBELEHRUNG & FRISTEN ...]\n\n',
    tailPart
  ].join('');
}

const MD_MATCH_STOPWORDS = new Set([
  'schreiben',
  'bescheid',
  'betreff',
  'geehrte',
  'damen',
  'herren',
  'anlage',
  'anlagen',
  'unser',
  'unsere',
  'zeichen',
  'aktenzeichen',
  'steuernummer',
  'datum',
  'seite',
  'sehr',
  'ihrem',
  'ihrer',
  'ihren',
  'ihres',
  'gegen',
  'wegen',
  'durch',
  'unter',
  'ueber',
  'diese',
  'dieser',
  'dieses',
  'diesen',
  'einen',
  'einem',
  'einer',
  'eines',
  'nicht',
  'werden',
  'wurde',
  'wurden',
  'bitte',
  'freundlichen',
  'gruessen',
  'gruss',
  'mitteilung',
  'behoerde',
  'finanzamt',
  'dresden',
  'sachsen',
  'gmbh',
  'euro',
  'nach',
  'fuer',
  'oder',
  'aber',
  'auch',
  'noch',
  'sind',
  'wird',
  'kann',
  'haben',
  'hatte',
  'dass',
  'sich',
  'hiermit',
  'gemaess',
  'eingang',
  'ausgang',
  'pruefen',
  'post',
  'email',
  'telefax'
]);

const GERMAN_MONTH_MAP = {
  januar: '01',
  jan: '01',
  februar: '02',
  feb: '02',
  maerz: '03',
  'märz': '03',
  mrz: '03',
  april: '04',
  apr: '04',
  mai: '05',
  juni: '06',
  jun: '06',
  juli: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  oktober: '10',
  okt: '10',
  november: '11',
  nov: '11',
  dezember: '12',
  dez: '12'
};

// Allgemeingültige, rechtsgebietsübergreifende Streitgegenstands-Kategorien (keine Einzelfall-Regeln!)
// Deckt Steuer-, Sozial-/Abgaben-, Verwaltungs-, Versicherungs-, Miet-, Bau-, Arbeits-, Gesellschafts- & Zivilrecht ab.
const GENERAL_SUBJECT_TAXONOMY = [
  // Steuer- & Abgabenarten
  { key: 'ust', label: 'Umsatzsteuer', rx: /\b(umsatzsteuer[a-zäöüß]*|ust[-\s]?(?:voranmeldung|bescheid|erklaerung|erklärung|pruefung|prüfung|sonderpruefung|sonderprüfung|20\d{2})|vorsteuer[a-zäöüß]*)\b/i },
  { key: 'kst', label: 'Körperschaftsteuer', rx: /\b(koerperschaftsteuer[a-zäöüß]*|körperschaftsteuer[a-zäöüß]*|kst[-\s]?(?:bescheid|erklaerung|erklärung|20\d{2}))\b/i },
  { key: 'gewst', label: 'Gewerbesteuer', rx: /\b(gewerbesteuer[a-zäöüß]*|gewst[-\s]?(?:messbescheid|meßbescheid|bescheid|erklaerung|erklärung|20\d{2}))\b/i },
  { key: 'est', label: 'Einkommensteuer', rx: /\b(einkommensteuer[a-zäöüß]*|est[-\s]?(?:bescheid|erklaerung|erklärung|vorauszahlung|20\d{2}))\b/i },
  { key: 'lst', label: 'Lohnsteuer', rx: /\b(lohnsteuer[a-zäöüß]*|lst[-\s]?(?:anmeldung|aussenpruefung|außenprüfung|haftung|20\d{2}))\b/i },
  { key: 'kapest', label: 'Kapitalertragsteuer', rx: /\b(kapitalertragsteuer[a-zäöüß]*|kapest)\b/i },
  { key: 'grst', label: 'Grundsteuer / Grunderwerbsteuer', rx: /\b(grundsteuer[a-zäöüß]*|grunderwerbsteuer[a-zäöüß]*)\b/i },
  { key: 'kfzst', label: 'Kraftfahrzeugsteuer', rx: /\b(kraftfahrzeugsteuer[a-zäöüß]*|kfz[-\s]?steuer)\b/i },
  { key: 'bp', label: 'Betriebsprüfung / Außenprüfung', rx: /\b(betriebspruefung[a-zäöüß]*|betriebsprüfung[a-zäöüß]*|aussenpruefung[a-zäöüß]*|außenprüfung[a-zäöüß]*|pruefungsanordnung|prüfungsanordnung)\b/i },
  { key: 'vollstreckung', label: 'Vollstreckung / Pfändung', rx: /\b(vollstreckungsank[üu]ndigung|pf[äa]ndungs[-\s]?und\s*[üu]berweisungsbeschluss|konto[-\s]?pf[äa]ndung|zwangsvollstreckung|gerichtsvollzieher)\b/i },
  // Sozialversicherung, Beiträge & Kammerabgaben
  { key: 'sv_beitrag', label: 'Sozialversicherungs- / Krankenkassenbeiträge', rx: /\b(gesamtsozialversicherungsbeitr[äa]g[a-z]*|beitragsbescheid|beitragsnachweis|betriebspr[üu]fung\s+rentenversicherung|umlage\s+u[12])\b/i },
  { key: 'bg_unfall', label: 'Berufsgenossenschaft / Unfallversicherung', rx: /\b(berufsgenossenschaft[a-z]*|gefahrtarif[a-z]*|entgeltnachweis|unfallversicherung[a-z]*)\b/i },
  { key: 'kammer_rundfunk', label: 'Kammer- / Rundfunkbeitrag', rx: /\b(ihk[-\s]?beitrag|handwerkskammer[-\s]?beitrag|rundfunkbeitrag[a-z]*)\b/i },
  // Miet-, Immobilien- & Nachbarrecht
  { key: 'betriebskosten', label: 'Betriebs- / Nebenkostenabrechnung', rx: /\b(betriebskostenabrechnung[a-z]*|nebenkostenabrechnung[a-z]*|heizkostenabrechnung[a-z]*)\b/i },
  { key: 'mieterhoehung', label: 'Mieterhöhung / Mietanpassung', rx: /\b(mieterh[öo]hung[a-z]*|indexmiete[a-z]*|staffelmiete[a-z]*|orts[üu]bliche\s+vergleichsmiete)\b/i },
  { key: 'mietmaengel', label: 'Mietmängel / Mietminderung', rx: /\b(mietminderung[a-z]*|mietmangel|mietm[äa]ngel|m[äa]ngelanzeige)\b/i },
  { key: 'kuendigung_raeumung', label: 'Kündigung / Räumung', rx: /\b(r[äa]umungsklage|mietk[üu]ndigung|fristlose\s+k[üu]ndigung|ordentliche\s+k[üu]ndigung)\b/i },
  // Arbeitsrecht
  { key: 'arbeits_kuendigung', label: 'Arbeitsrechtliche Kündigung / Kündigungsschutz', rx: /\b(k[üu]ndigungsschutzklage|arbeitsgericht[a-z]*|abmahnung|aufhebungsvertrag|arbeitszeugnis)\b/i },
  { key: 'lohn_gehalt', label: 'Vergütung / Lohn- & Gehaltsansprüche', rx: /\b(lohnabrechnung|gehaltsabrechnung|[üu]berstundenverg[üu]tung|urlaubsabgeltung)\b/i },
  // Bau-, Werk- & Kaufvertragsrecht
  { key: 'bau_werk_mangel', label: 'Baumängel / Gewährleistung / Abnahme', rx: /\b(baum[äa]ngel|gew[äa]hrleistung[a-z]*|m[äa]ngelr[üu]ge|abnahmeprotokoll|selbst[äa]ndiges\s+beweisverfahren|vob\/b)\b/i },
  { key: 'schlussrechnung_nachtrag', label: 'Abschlags- / Schlussrechnung / Nachtrag', rx: /\b(schlussrechnung[a-z]*|abschlagsrechnung[a-z]*|nachtragsangebot|werklohnforderung)\b/i },
  // Versicherungs-, Verkehrs- & Schadensrecht
  { key: 'versicherung_schaden', label: 'Versicherungsschaden / Deckung', rx: /\b(schadennummer|schadensmeldung|deckungszusage|deckungsablehnung|versicherungsschein|haftpflichtschaden|kaskoschaden)\b/i },
  { key: 'owig_bussgeld', label: 'Bußgeld- / Ordnungswidrigkeitenverfahren', rx: /\b(bussgeldbescheid|bußgeldbescheid|anh[öo]rungsbogen|ordnungswidrigkeit[a-z]*|verwarnungsgeld)\b/i },
  // Bank-, Kredit-, Datenschutz-, Gewerbe- & Markenrecht
  { key: 'darlehen_bank', label: 'Darlehen / Kredit / Bürgschaft', rx: /\b(darlehensvertrag|kreditk[üu]ndigung|vorf[äa]lligkeitsentsch[äa]digung|b[üu]rgschaft[a-z]*)\b/i },
  { key: 'ip_uwg_dsgvo', label: 'Wettbewerbs- / Marken- / Datenschutzrecht', rx: /\b(unterlassungserkl[äa]rung|wettbewerbsverstoss|wettbewerbsverstoß|markenverletzung|auskunftsanspruch\s+art\.\s*15|dsgvo)\b/i },
  { key: 'gesellschaft_register', label: 'Gesellschafts- / Handelsregisterrecht', rx: /\b(handelsregister[a-z]*|gesellschafterbeschluss|kaduzierung[a-z]*|stammkapital|jahresabschluss)\b/i },
  { key: 'foerder_zuwendung', label: 'Fördermittel / Zuwendungsbescheid', rx: /\b(zuwendungsbescheid|verwendungsnachweis|r[üu]ckforderungsbescheid|bafa|sab|kfw)\b/i }
];

function extractSubjectCategories(text) {
  const src = String(text || '');
  if (!src.trim()) return [];
  const found = [];
  for (const item of GENERAL_SUBJECT_TAXONOMY) {
    if (item.rx.test(src)) {
      found.push(item);
    }
  }
  return found;
}

// Extrahiert explizit genannte Veranlagungs-, Abrechnungs- oder Beitragszeiträume (Jahre 2015–2035)
function extractSubjectPeriodYears(primaryText, rawTextExcerpt = '') {
  const years = new Set();
  const p = String(primaryText || '');

  // Im Betreff / Thema genannte Jahreszahlen sind fast immer der relevante Veranlagungs-/Abrechnungszeitraum
  const topicMatches = p.match(/\b(201[5-9]|202\d|203[0-5])\b/g) || [];
  topicMatches.forEach((y) => years.add(y));

  // Im Volltext nur kontextgebundene Zeitraum-Jahre ziehen (nicht das bloße Briefdatum!)
  const ctxSrc = String(rawTextExcerpt || '').slice(0, 6000);
  const periodRx =
    /\b(?:veranlagungszeitraum|kalenderjahr|abrechnungszeitraum|abrechnungsjahr|wirtschaftsjahr|beitragsjahr|steuerjahr|pr[üu]fungszeitraum|f[üu]r\s+das\s+jahr|bescheid\s+f[üu]r|abrechnung\s+f[üu]r)\s+(201[5-9]|202\d|203[0-5])\b/gi;
  let m;
  while ((m = periodRx.exec(ctxSrc)) !== null) {
    years.add(m[1]);
  }
  return Array.from(years).sort();
}

// Entfernt ein vorhandenes -U01..-U9999 Suffix, um das Stammakten-Zeichen sauber zu bestimmen
function stripUnterakteSuffixLocal(zeichen) {
  return String(zeichen || '')
    .trim()
    .replace(/-[uU]\d{1,4}$/, '');
}

// Berechnet im Frontend als schnellen Fallback das nächste freie -Uxx-Zeichen, falls der RPC-Snapshot nicht erreichbar wäre
function computeFallbackNextUnterakteZeichen(targetAkte, allAkten = []) {
  const baseZeichen =
    stripUnterakteSuffixLocal(targetAkte?.unser_zeichen) ||
    `AKTE-${String(targetAkte?.id || '').slice(0, 8)}`;
  const rootId = targetAkte?.parent_akte_id || targetAkte?.id || null;

  let maxIdx = 0;
  let existingCnt = 0;
  (Array.isArray(allAkten) ? allAkten : []).forEach((a) => {
    if (!a || a.is_demo_showcase) return;
    if (rootId && String(a.id) === String(rootId)) return;
    const uz = String(a.unser_zeichen || '').trim();
    const isChildByParent = rootId && String(a.parent_akte_id || '') === String(rootId);
    const isChildByPrefix =
      /-[uU]\d{1,4}$/.test(uz) &&
      stripUnterakteSuffixLocal(uz).toLowerCase() === baseZeichen.toLowerCase();

    if (isChildByParent || isChildByPrefix) {
      existingCnt += 1;
      const m = uz.match(/-[uU](\d{1,4})$/);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxIdx) maxIdx = n;
      }
    }
  });

  const nextIdx = Math.max(maxIdx, existingCnt) + 1;
  const suffix = `U${nextIdx < 100 ? String(nextIdx).padStart(2, '0') : String(nextIdx)}`;
  return {
    rootAkteId: rootId,
    rootUnserZeichen: baseZeichen,
    existingSubaktenCount: existingCnt,
    nextSuffix: suffix,
    nextUnserZeichen: `${baseZeichen}-${suffix}`
  };
}

// Vergleicht externes Geschäfts-/Akten-/Schaden-/Vertragszeichen rechtsgebietsunabhängig
// (ignoriert reine Behörden-Stellenzeichen bei identischem 11-stelligem Steuernummer-Stamm, erkennt aber echte abweichende Az./Vertrags-/Schadennummern)
function detectExternalReferenceDivergence(existingAzRaw, incomingAzRaw) {
  const ex = String(existingAzRaw || '').trim();
  const inc = String(incomingAzRaw || '').trim();
  if (!ex || !inc || ex.length < 4 || inc.length < 4) return null;

  const normAz = (v) => v.toLowerCase().replace(/[\s\-_.:]+/g, '');
  if (normAz(ex) === normAz(inc)) return null;
  if (normAz(ex).includes(normAz(inc)) || normAz(inc).includes(normAz(ex))) return null;

  const exStnr = extractSteuernummerStem(ex);
  const incStnr = extractSteuernummerStem(inc);
  if (exStnr && incStnr) {
    if (exStnr === incStnr) {
      // Gleiche Steuernummer (ggf. anderes Stellenzeichen): kein abweichendes Fremd-Aktenzeichen,
      // hier entscheidet präzise die Steuerart-/Zeitraum-Prüfung!
      return null;
    }
    return `Abweichende Steuernummer (${inc} statt ${ex})`;
  }

  return `Abweichendes Geschäfts-/Aktenzeichen (${inc} statt ${ex})`;
}

// STUFE 1.2f: Allgemeingültige Akten-Hygiene-, Streitgegenstands- & Fristenschutz-Bewertung
function evaluateAkteHygieneAndSubjectWeiche({
  matchedAkte,
  hygieneSnapshot,
  allAkten = [],
  incomingThema = '',
  incomingAktion = '',
  incomingAktenzeichen = '',
  incomingBriefEntwurf = '',
  incomingRawText = '',
  incomingTyp = 'Eingang',
  hasDirectReferenceToMatchedStep = false,
  isExplicitUnserZeichenMatch = false
}) {
  if (!matchedAkte || matchedAkte.is_demo_showcase) return null;

  const fallbackNext = computeFallbackNextUnterakteZeichen(matchedAkte, allAkten);
  const rootAkteId = hygieneSnapshot?.root_akte_id || fallbackNext.rootAkteId;
  const rootUnserZeichen = hygieneSnapshot?.root_unser_zeichen || fallbackNext.rootUnserZeichen;
  const nextUnterakteZeichen = hygieneSnapshot?.next_unterakte_zeichen || fallbackNext.nextUnserZeichen;
  const nextUnterakteSuffix = hygieneSnapshot?.next_unterakte_suffix || fallbackNext.nextSuffix;
  const existingSubaktenCount = Number(
    hygieneSnapshot?.existing_subakten_count ?? fallbackNext.existingSubaktenCount ?? 0
  );

  const localHist = Array.isArray(matchedAkte.akten_historie) ? matchedAkte.akten_historie : [];
  const vorgaengeCount = Number(hygieneSnapshot?.vorgaenge_count ?? localHist.length ?? 0);
  const umfangAb12 = Boolean(hygieneSnapshot?.umfang_warnung_ab_12 || vorgaengeCount >= 12);
  const sammelBetreffIndiz = Boolean(
    hygieneSnapshot?.sammel_betreff_indiz ||
      String(matchedAkte.thema || '').trim().length <= 12 ||
      /^(allgemein|schriftverkehr|korrespondenz|laufend|diverse|sammelakte|finanzamt|steuern|krankenkasse|versicherung|bank|vermieter|behörde)\b/i.test(
        String(matchedAkte.thema || '').trim()
      )
  );

  const snapshotOpenFristen = Array.isArray(hygieneSnapshot?.offene_fristen)
    ? hygieneSnapshot.offene_fristen
    : localHist
        .filter((h) => Boolean(h?.frist_extern) && matchedAkte.status !== 'Erledigt')
        .map((h) => ({
          historie_id: h.id,
          frist_extern: h.frist_extern,
          aktion: h.aktion || '',
          typ: h.typ || 'Eingang'
        }));
  const offeneFristenCount = Number(hygieneSnapshot?.offene_fristen_count ?? snapshotOpenFristen.length ?? 0);
  const naechsteOffeneFrist =
    hygieneSnapshot?.naechste_offene_frist || snapshotOpenFristen[0]?.frist_extern || null;

  // 1. Streitgegenstand der Bestandsakte (Thema + jüngste 4 Vorgangs-Betreffs) vs. neues Dokument vergleichen
  const recentAkteSummary = [
    matchedAkte.thema || '',
    ...localHist.slice(0, 4).map((h) => h?.aktion || '')
  ].join(' | ');
  const incomingPrimaryText = `${incomingThema || ''} | ${incomingAktion || ''}`;
  const incomingExtendedText = `${incomingPrimaryText}\n${String(incomingBriefEntwurf || '').slice(0, 1500)}\n${String(
    incomingRawText || ''
  ).slice(0, 4500)}`;

  const existingCats = extractSubjectCategories(recentAkteSummary);
  const incomingPrimaryCats = extractSubjectCategories(incomingPrimaryText);
  const incomingCats =
    incomingPrimaryCats.length > 0 ? incomingPrimaryCats : extractSubjectCategories(incomingExtendedText);

  let hasSubjectDivergence = false;
  let subjectDivergenceReason = '';

  if (existingCats.length > 0 && incomingCats.length > 0) {
    const existingKeys = new Set(existingCats.map((c) => c.key));
    const hasOverlap = incomingCats.some((c) => existingKeys.has(c.key));
    // Wenn die Bestandsakte klar einem bestimmten Gegenstand gewidmet ist (<= 2 Kategorien) und der neue Eingang einen anderen Gegenstand betrifft:
    if (!hasOverlap && existingCats.length <= 2) {
      hasSubjectDivergence = true;
      subjectDivergenceReason = `Neuer Streitgegenstand erkannt (${incomingCats
        .map((c) => c.label)
        .slice(0, 2)
        .join(' / ')} statt bisher ${existingCats
        .map((c) => c.label)
        .slice(0, 2)
        .join(' / ')})`;
    }
  }

  // 2. Abweichender Veranlagungs- / Abrechnungszeitraum (z. B. 2024 vs. 2023)
  const existingYears = extractSubjectPeriodYears(matchedAkte.thema || '');
  const incomingYears = extractSubjectPeriodYears(incomingThema || '', incomingRawText || incomingBriefEntwurf || '');
  let hasPeriodDivergence = false;
  let periodDivergenceReason = '';

  if (existingYears.length > 0 && incomingYears.length > 0) {
    const exYearSet = new Set(existingYears);
    const sharesYear = incomingYears.some((y) => exYearSet.has(y));
    if (!sharesYear) {
      hasPeriodDivergence = true;
      periodDivergenceReason = `Abweichender Zeitraum (${incomingYears.join(', ')} statt ${existingYears.join(', ')})`;
    }
  }

  // 3. Abweichendes externes Akten-/Geschäfts-/Vertrags-/Schadenzeichen
  const azDivergenceReason = detectExternalReferenceDivergence(
    matchedAkte.aktenzeichen,
    incomingAktenzeichen
  );
  const hasAzDivergence = Boolean(azDivergenceReason);

  // 4. Prüfen, ob in der Aktenfamilie bereits eine exakt passende -Uxx-Unterakte für diesen neuen Gegenstand existiert!
  const familyAkten = Array.isArray(hygieneSnapshot?.family_akten) ? hygieneSnapshot.family_akten : [];
  let matchingSiblingSubakte = null;
  if ((hasSubjectDivergence || hasPeriodDivergence || hasAzDivergence) && familyAkten.length > 1) {
    matchingSiblingSubakte =
      familyAkten.find((fam) => {
        if (!fam || String(fam.id) === String(matchedAkte.id) || fam.status === 'Erledigt') return false;
        const famCats = extractSubjectCategories(fam.thema || '');
        const famYears = extractSubjectPeriodYears(fam.thema || '');
        const catHit =
          incomingCats.length > 0 &&
          famCats.length > 0 &&
          incomingCats.some((ic) => famCats.some((fc) => fc.key === ic.key));
        const yearHit =
          incomingYears.length === 0 ||
          famYears.length === 0 ||
          incomingYears.some((iy) => famYears.includes(iy));
        const azHit =
          incomingAktenzeichen &&
          fam.aktenzeichen &&
          !detectExternalReferenceDivergence(fam.aktenzeichen, incomingAktenzeichen);
        return (catHit && yearHit) || Boolean(azHit);
      }) || null;
  }

  // 5. Gründe & Fristenschutz-Logik bündeln
  const reasons = [];
  if (hasSubjectDivergence) reasons.push(subjectDivergenceReason);
  if (hasPeriodDivergence) reasons.push(periodDivergenceReason);
  if (hasAzDivergence) reasons.push(azDivergenceReason);
  if (umfangAb12) {
    reasons.push(
      `Groß-/Sammelakte mit bereits ${vorgaengeCount} Vorgängen (ab 12 Vorgängen leidet die Einzel-Fristen- & Abschlussfähigkeit)`
    );
  } else if (sammelBetreffIndiz && vorgaengeCount >= 6 && !hasDirectReferenceToMatchedStep) {
    reasons.push(`Allgemeiner Sammelbetreff („${matchedAkte.thema || 'Ohne Gegenstand'}“) bei Dauer-Kontakt`);
  }

  // Fristenschutz gegen blindes clearOldFristen:
  // Wenn die Bestandsakte offene Behörden-/Gerichtsfristen führt UND entweder ein anderer Gegenstand/Zeitraum/Az.,
  // eine Großakte (>= 12) oder ein neuer Eingang ohne direkten Rückbezug vorliegt, darf clearOldFristen NICHT still aktiv bleiben!
  const hasForeignDeadlineCollisionRisk =
    offeneFristenCount > 0 &&
    (hasSubjectDivergence ||
      hasPeriodDivergence ||
      hasAzDivergence ||
      umfangAb12 ||
      (incomingTyp === 'Eingang' && !hasDirectReferenceToMatchedStep));

  if (hasForeignDeadlineCollisionRisk) {
    reasons.push(
      `Fristenschutz: In [${matchedAkte.unser_zeichen || 'Bestandsakte'}] ${
        offeneFristenCount === 1 ? 'läuft noch 1 offene Frist' : `laufen noch ${offeneFristenCount} offene Fristen`
      }${naechsteOffeneFrist ? ` (nächste am ${new Date(naechsteOffeneFrist).toLocaleDateString('de-DE')})` : ''} – eine Trennung verhindert versehentliches Überschreiben`
    );
  }

  // Fehlalarm-Schutz:
  // Wenn der Nutzer explizit das eigene Zeichen im JSON übergeben hat UND weder Gegenstands-/Zeitraum-Abweichung noch Großakte (>= 12) vorliegt -> kein Banner.
  // Ebenso kein Banner bei kompakter Einzelakte (< 12 Vorgänge), wenn derselbe Gegenstand fortgeführt wird und kein Fremdfristen-Konflikt besteht.
  const hasHardTrigger =
    hasSubjectDivergence ||
    hasPeriodDivergence ||
    hasAzDivergence ||
    umfangAb12 ||
    (sammelBetreffIndiz && vorgaengeCount >= 8 && !hasDirectReferenceToMatchedStep) ||
    (offeneFristenCount > 0 && incomingTyp === 'Eingang' && !hasDirectReferenceToMatchedStep && vorgaengeCount >= 5);

  if (!hasHardTrigger) {
    return null;
  }

  if (isExplicitUnserZeichenMatch && !hasSubjectDivergence && !hasPeriodDivergence && !umfangAb12) {
    return null;
  }

  // Vorgeschlagenes präzises Thema für die neue Unterakte (-U01) oder neue Hauptakte
  const suggestedCleanThema =
    String(incomingThema || '').trim() ||
    (incomingCats.length > 0
      ? `${incomingCats[0].label}${incomingYears.length > 0 ? ` ${incomingYears.join('/')}` : ''}`
      : String(matchedAkte.thema || 'Neuer Einzelvorgang').trim());

  return {
    recommendedChoice: matchingSiblingSubakte ? 'bestehende_unterakte' : 'unterakte',
    targetAkteId: matchedAkte.id,
    targetUnserZeichen: matchedAkte.unser_zeichen || '',
    targetThema: matchedAkte.thema || '',
    targetAktenzeichen: matchedAkte.aktenzeichen || '',
    rootAkteId,
    rootUnserZeichen,
    nextUnterakteZeichen,
    nextUnterakteSuffix,
    existingSubaktenCount,
    vorgaengeCount,
    umfangAb12,
    sammelBetreffIndiz,
    offeneFristenCount,
    naechsteOffeneFrist,
    offeneFristen: snapshotOpenFristen,
    protectExistingDeadlines: hasForeignDeadlineCollisionRisk || offeneFristenCount > 0,
    hasSubjectDivergence,
    hasPeriodDivergence,
    hasAzDivergence,
    reasons,
    suggestedThema: suggestedCleanThema,
    suggestedAktenzeichen: incomingAktenzeichen || matchedAkte.aktenzeichen || '',
    matchingSiblingSubakte,
    familyAkten
  };
}

function normForMdCompare(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Extrahiert den 10- bis 11-stelligen Steuernummer-Stamm unabhängig von Stellenzeichen (K03b, RB06, RB02, EH3)
function extractSteuernummerStem(text) {
  const m = String(text || '').match(/(\d{2,4}\s*\/\s*\d{3}\s*\/\s*\d{4,6})/);
  if (!m) return '';
  let digits = m[1].replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('3')) {
    digits = digits.slice(1);
  }
  return digits.length >= 10 ? digits : '';
}

// Extrahiert alle im Schreiben zitierten Vorgangsdaten (z. B. "05.11.2026" UND "5. November 2026" -> "2026-11-05")
function extractReferencedIsoDates(text, excludeDocDateIso = '') {
  const src = String(text || '').slice(0, 10000);
  const found = [];
  const addIso = (y, m, d) => {
    const mm = String(m).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    if (Number(mm) < 1 || Number(mm) > 12 || Number(dd) < 1 || Number(dd) > 31) return;
    const iso = `${y}-${mm}-${dd}`;
    if (iso !== excludeDocDateIso && !found.includes(iso)) {
      found.push(iso);
    }
  };

  let match;
  const numRx = /\b([0-3]?\d)\.([0-1]?\d)\.(20[1-3]\d)\b/g;
  while ((match = numRx.exec(src)) !== null) {
    addIso(match[3], match[2], match[1]);
  }

  const wordRx = /\b([0-3]?\d)\.\s*([A-Za-zÄäÖöÜüß]+)\s+(20[1-3]\d)\b/g;
  while ((match = wordRx.exec(src)) !== null) {
    const monthNum = GERMAN_MONTH_MAP[match[2].toLowerCase()];
    if (monthNum) {
      addIso(match[3], monthNum, match[1]);
    }
  }
  return found;
}

// Lädt einen .md-Zwilling aus Supabase Storage (Public-URL mit SDK-Download-Fallback & Timeout)
async function fetchTwinMdFromStorage(urlOrPath, timeoutMs = 3200) {
  const cleanUrl = String(urlOrPath || '').trim();
  if (!cleanUrl) return '';

  const mdUrl = /\.pdf(\?.*)?$/i.test(cleanUrl)
    ? cleanUrl.replace(/\.pdf(\?.*)?$/i, '.md')
    : cleanUrl;

  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    const resp = await fetch(mdUrl, ctrl ? { signal: ctrl.signal } : undefined);
    if (timer) clearTimeout(timer);
    if (resp.ok) {
      const txt = await resp.text();
      if (txt && txt.trim().length >= 30 && !txt.trim().startsWith('<!DOCTYPE')) {
        return txt.trim();
      }
    }
  } catch (_e) {}

  // Fallback über Supabase Storage SDK anhand des Objektnamens im Bucket 'dokumente'
  try {
    const marker = '/dokumente/';
    const idx = mdUrl.indexOf(marker);
    const rawKey = idx !== -1 ? decodeURIComponent(mdUrl.slice(idx + marker.length).split('?')[0]) : '';
    if (rawKey && rawKey.toLowerCase().endsWith('.md')) {
      const { data, error } = await supabase.storage.from('dokumente').download(rawKey);
      if (!error && data) {
        const txt = await data.text();
        if (txt && txt.trim().length >= 30) return txt.trim();
      }
    }
  } catch (_e2) {}

  return '';
}

// Extrahiert priorisierte Fachbegriffe, Jahreszahlen & Referenzdaten für .md-Volltext-Matching
function buildMdSearchTokensAndYears({ thema = '', aktion = '', briefEntwurf = '', rawText = '', docDatumIso = '' }) {
  const prioritySource = `${thema || ''} ${aktion || ''} ${briefEntwurf || ''}`;
  const fullSource = `${prioritySource} ${String(rawText || '').slice(0, 10000)}`;

  const tokens = [];
  const seen = new Set();

  const collectFrom = (txt, limit) => {
    const n = normForMdCompare(txt);
    if (!n) return;
    for (const w of n.split(' ')) {
      if (w.length < 4 || MD_MATCH_STOPWORDS.has(w)) continue;
      if (/^\d+$/.test(w)) continue;
      if (!seen.has(w)) {
        seen.add(w);
        tokens.push(w);
        if (tokens.length >= limit) break;
      }
    }
  };

  collectFrom(prioritySource, 25);
  collectFrom(rawText ? String(rawText).slice(0, 10000) : '', 45);

  const yearMatches = fullSource.match(/\b(20[1-3]\d)\b/g) || [];
  const years = Array.from(new Set(yearMatches));
  const refDates = extractReferencedIsoDates(fullSource, docDatumIso);

  return { tokens, years, refDates };
}

// STUFE C: Direkter Volltext-Abgleich gegen die echten .md-Zwillinge der Kandidaten-Akten in Supabase Storage
// (überbrückt auch ältere Vorgänge, deren wissensdatenbank-Eintrag historisch ohne user_id angelegt wurde)
async function matchDirectAgainstStorageMdTwins({
  candidateAkten = [],
  tokens = [],
  years = [],
  refDates = [],
  apName = '',
  stnrStem = ''
}) {
  if (!Array.isArray(candidateAkten) || candidateAkten.length === 0) return null;

  const apClean = normForMdCompare(apName)
    .split(' ')
    .filter((w) => w.length >= 3 && !['frau', 'herr', 'herrn', 'sachbearbeiter', 'sachbearbeiterin', 'zentrale', 'poststelle'].includes(w));
  const apSurname = apClean.length > 0 ? apClean[apClean.length - 1] : '';

  // Deutsche Kurzschreibweisen der Referenzdaten (z. B. "05.11.2026" und "5.11.2026") für Texttreffer in .md-Dateien
  const refDatePatterns = [];
  refDates.forEach((iso) => {
    const [y, m, d] = String(iso).split('-');
    if (y && m && d) {
      refDatePatterns.push({ iso, dePadded: `${d}.${m}.${y}`, deShort: `${Number(d)}.${Number(m)}.${y}` });
    }
  });

  const topCandidates = candidateAkten.slice(0, 6);

  const evaluated = await Promise.all(
    topCandidates.map(async (akte) => {
      const histList = [...(Array.isArray(akte.akten_historie) ? akte.akten_historie : [])].sort(
        (a, b) => new Date(b.datum || b.created_at || 0) - new Date(a.datum || a.created_at || 0)
      );

      // Für die neuesten bis zu 8 Vorgänge der Akte parallel die echten .md-Zwillinge aus Storage ziehen
      const recentSteps = histList.slice(0, 8);
      const stepEvaluations = await Promise.all(
        recentSteps.map(async (h) => {
          const urls = String(h.dokument_url || '')
            .split(',')
            .map((u) => u.trim())
            .filter(Boolean);
          const primaryDocUrl =
            urls.find((u) => /\.md(\?.*)?$/i.test(u)) ||
            urls.find((u) => /\.pdf(\?.*)?$/i.test(u)) ||
            '';

          let mdTwinText = '';
          if (primaryDocUrl) {
            mdTwinText = await fetchTwinMdFromStorage(primaryDocUrl, 2800);
          }

          const combinedStepRaw = `${h.aktion || ''} ${h.brief_entwurf || ''} ${mdTwinText}`;
          const stepNorm = ` ${normForMdCompare(combinedStepRaw)} `;

          let stepScore = 0;
          let stepWordHits = 0;
          let exactDateHit = false;

          // 1. Exakter Datums-Treffer auf das Vorgangsdatum (z. B. Antwort auf unseren Einspruch vom 05.11.2026!)
          const hDatumIso = normalizeDateForInput(h.datum || '');
          if (hDatumIso && refDates.includes(hDatumIso)) {
            stepScore += 75;
            exactDateHit = true;
          } else if (
            refDatePatterns.some(
              (p) => combinedStepRaw.includes(p.dePadded) || combinedStepRaw.includes(p.deShort)
            )
          ) {
            stepScore += 35;
            exactDateHit = true;
          }

          // 2. Sachbearbeiterin im .md-Volltext erwähnt (z. B. Weiterleitung an Frau Wenzlawski)
          if (apSurname && stepNorm.includes(` ${apSurname} `)) {
            stepScore += 40;
          }

          // 3. Fachbegriffe aus dem neuen Schreiben im .md-Zwilling des Vorgänger-Schreibens
          let wordPts = 0;
          tokens.forEach((tok) => {
            if (stepNorm.includes(tok)) {
              stepWordHits += 1;
              wordPts += tok.length >= 8 ? 18 : 9;
            }
          });
          stepScore += Math.min(wordPts, 120);

          // 4. Jahreszahlen (z. B. 2024)
          years.forEach((yr) => {
            if (stepNorm.includes(` ${yr} `)) {
              stepScore += 18;
            }
          });

          // 5. Steuernummer-Stamm im .md-Text
          if (stnrStem && combinedStepRaw.replace(/\D/g, '').includes(stnrStem)) {
            stepScore += 30;
          }

          // 6. Eingehende Behördenpost antwortet bevorzugt auf unseren Ausgang (Einspruch / Antrag)
          if (String(h.typ || '').toLowerCase() === 'ausgang') {
            stepScore += exactDateHit ? 30 : 15;
          }

          const mdName = primaryDocUrl
            ? decodeURIComponent(primaryDocUrl.split('/').pop().split('?')[0]).replace(/\.pdf$/i, '.md')
            : '';

          return {
            hist: h,
            stepScore,
            stepWordHits,
            exactDateHit,
            mdName
          };
        })
      );

      let bestStepForOutgoing = null;
      let bestAnyStep = null;
      let akteTotalBest = 0;
      let maxWordHits = 0;
      let anyDateHit = false;

      stepEvaluations.forEach((ev) => {
        if (ev.stepWordHits > maxWordHits) maxWordHits = ev.stepWordHits;
        if (ev.exactDateHit) anyDateHit = true;
        if (!bestAnyStep || ev.stepScore > bestAnyStep.stepScore) {
          bestAnyStep = ev;
        }
        if (
          String(ev.hist?.typ || '').toLowerCase() === 'ausgang' &&
          (!bestStepForOutgoing || ev.stepScore > bestStepForOutgoing.stepScore)
        ) {
          bestStepForOutgoing = ev;
        }
      });

      // Wenn ein Ausgang (z. B. unser Einspruch vom 05.11.2026) fast genauso stark oder stärker ist als ein Zwischen-Eingang,
      // wähle bevorzugt unseren Ausgang als Bezugs-Schritt!
      const chosenStep =
        bestStepForOutgoing &&
        bestAnyStep &&
        bestStepForOutgoing.stepScore >= bestAnyStep.stepScore - 20 &&
        bestStepForOutgoing.stepScore >= 45
          ? bestStepForOutgoing
          : bestAnyStep;

      akteTotalBest = (chosenStep?.stepScore || 0) + (akte.status !== 'Erledigt' ? 12 : 0);

      // Bonus, wenn ein zweiter Schritt derselben Akte (z. B. Weiterleitungs-Schreiben vom 09.11./12.11.) ebenfalls stark matcht
      const strongSupportingSteps = stepEvaluations.filter((e) => e !== chosenStep && e.stepScore >= 55).length;
      if (strongSupportingSteps > 0) {
        akteTotalBest += Math.min(strongSupportingSteps * 20, 40);
      }

      return {
        akte,
        score: akteTotalBest,
        wordHits: maxWordHits,
        anyDateHit,
        chosenHist: chosenStep && chosenStep.stepScore >= 35 ? chosenStep.hist : null,
        matchedMdName: chosenStep?.mdName || `${akte.unser_zeichen || 'Akte'}.md`
      };
    })
  );

  evaluated.sort((a, b) => b.score - a.score);
  const winner = evaluated[0] || null;
  if (winner && winner.score >= 70 && (winner.wordHits >= 2 || winner.anyDateHit)) {
    return winner;
  }
  return null;
}


// Normalisiert sowohl das flache SONAR-Cockpit-JSON als auch verschachtelte Kanzlei-Skill-JSONs
// (z. B. { akte: {...}, ausgang: {...}, fristen: [...] } oder { akte: {...}, eingang: {...} }).
function normalizeImportedJsonPayload(rawObj) {
  if (!rawObj || typeof rawObj !== 'object') return rawObj;
  if (rawObj.typ === 'Bulk-Gegner' && Array.isArray(rawObj.daten)) return rawObj;

  const akteBlk = rawObj.akte && typeof rawObj.akte === 'object' ? rawObj.akte : null;
  const ausgangBlk =
    rawObj.ausgang && typeof rawObj.ausgang === 'object'
      ? rawObj.ausgang
      : rawObj.schreiben && typeof rawObj.schreiben === 'object'
        ? rawObj.schreiben
        : rawObj.entwurf && typeof rawObj.entwurf === 'object'
          ? rawObj.entwurf
          : null;
  const eingangBlk = rawObj.eingang && typeof rawObj.eingang === 'object' ? rawObj.eingang : null;
  const msgBlk = ausgangBlk || eingangBlk || null;

  const isNestedKanzleiFormat = Boolean(akteBlk || msgBlk || Array.isArray(rawObj.fristen));
  if (!isNestedKanzleiFormat) return rawObj;

  // Interne Aktennummer (z. B. "0035-WUS-COLD") vs. externes Gegner-Aktenzeichen (z. B. "5696/26") trennen
  const akteAzRaw = String(akteBlk?.aktenzeichen || '').trim();
  const akteGegnerAz = String(
    akteBlk?.gegner_az || akteBlk?.externes_aktenzeichen || akteBlk?.geschaeftszeichen || ''
  ).trim();
  const looksLikeInternalSign = /^\d{3,4}-[A-Za-z0-9]+/i.test(akteAzRaw);

  const unserZeichen =
    rawObj.unser_zeichen ||
    akteBlk?.unser_zeichen ||
    (akteGegnerAz || looksLikeInternalSign ? akteAzRaw : '') ||
    '';

  const externesAktenzeichen =
    rawObj.aktenzeichen ||
    akteGegnerAz ||
    (!looksLikeInternalSign ? akteAzRaw : '') ||
    '';

  const isAusgang = Boolean(ausgangBlk) || /^ausgang/i.test(String(rawObj.typ || akteBlk?.status || ''));
  const normalizedTyp = isAusgang ? 'Ausgang' : 'Eingang';

  const docDatum =
    normalizeDateForInput(
      rawObj.datum || msgBlk?.datum || akteBlk?.datum || ''
    ) || new Date().toISOString().split('T')[0];

  // Fristen-Array auswerten: Bevorzugt die früheste kommende Frist (> Dokumentdatum / heute)
  let pickedFristDate = '';
  let pickedFristLabel = '';
  if (Array.isArray(rawObj.fristen) && rawObj.fristen.length > 0) {
    const validFristen = rawObj.fristen
      .map((f) => ({
        datum: normalizeDateForInput(f?.datum || f?.frist || ''),
        bezeichnung: String(f?.bezeichnung || f?.titel || f?.text || '').trim(),
        prioritaet: String(f?.prioritaet || '').trim().toLowerCase()
      }))
      .filter((f) => Boolean(f.datum))
      .sort((a, b) => a.datum.localeCompare(b.datum));

    const futureFristen = validFristen.filter((f) => f.datum > docDatum);
    const chosen = futureFristen[0] || validFristen[0] || null;
    if (chosen) {
      pickedFristDate = chosen.datum;
      pickedFristLabel = chosen.bezeichnung;
    }
  }

  const normalizedAktion =
    rawObj.aktion ||
    msgBlk?.aktion ||
    msgBlk?.typ ||
    akteBlk?.status ||
    pickedFristLabel ||
    (isAusgang ? 'Ausgang versandbereit' : 'Eingang prüfen');

  return {
    ...rawObj,
    unser_zeichen: unserZeichen,
    aktenzeichen: externesAktenzeichen,
    unsere_firma: rawObj.unsere_firma || akteBlk?.mandant || akteBlk?.unsere_firma || '',
    unser_ansprechpartner:
      rawObj.unser_ansprechpartner || akteBlk?.unser_ansprechpartner || '',
    kontakt:
      rawObj.kontakt ||
      akteBlk?.gegner ||
      akteBlk?.gegner_name ||
      akteBlk?.behoerde ||
      '',
    ansprechpartner:
      rawObj.ansprechpartner ||
      akteBlk?.ansprechpartner ||
      akteBlk?.gegner_ansprechpartner ||
      msgBlk?.ansprechpartner ||
      '',
    gegner_telefon: rawObj.gegner_telefon || akteBlk?.telefon || akteBlk?.gegner_telefon || '',
    gegner_fax: rawObj.gegner_fax || akteBlk?.fax || akteBlk?.gegner_fax || msgBlk?.empfaenger_fax || '',
    gegner_email:
      rawObj.gegner_email ||
      msgBlk?.empfaenger_email ||
      akteBlk?.email ||
      akteBlk?.gegner_email ||
      '',
    thema:
      rawObj.thema ||
      msgBlk?.betreff ||
      akteBlk?.thema ||
      akteBlk?.rechtsgebiet ||
      '',
    brief_entwurf:
      rawObj.brief_entwurf ||
      msgBlk?.text ||
      msgBlk?.brief_entwurf ||
      msgBlk?.inhalt ||
      rawObj.textentwurf ||
      rawObj.nachricht ||
      '',
    typ: normalizedTyp,
    datum: docDatum,
    kanal: rawObj.kanal || msgBlk?.versandweg || msgBlk?.kanal || 'E-Mail',
    aktion: normalizedAktion,
    wiedervorlage:
      rawObj.wiedervorlage ||
      rawObj.wv_intern ||
      (isAusgang ? pickedFristDate : '') ||
      '',
    frist_extern:
      rawObj.frist_extern ||
      rawObj.frist ||
      (!isAusgang ? pickedFristDate : '') ||
      '',
    bezug_akte: rawObj.bezug_akte || akteBlk?.bezug_akte || ''
  };
}

export function useAktenScannerImport({
  session,
  akten,
  mandanten,
  gegnerListe,
  ladeDaten,
  showToast,
  dateien,
  setDateien,
  setLaedt,
  setWebScanLaedt,
  setWebScanStatus,
  setJsonImport,
  setModus,
  setSelectedAkteId,
  setBezugId,
  setUnserZeichen,
  setAktenzeichen,
  setThema,
  gegnerName,
  setGegnerName,
  gegnerAnsprechpartner,
  setGegnerAnsprechpartner,
  setGegnerTelefon,
  gegnerFax,
  setGegnerFax,
  setGegnerEmail,
  setFaxZhd,
  setUnsereFirma,
  setUnserAnsprechpartner,
  unserTelefon,
  setUnserTelefon,
  unserEmail,
  setUnserEmail,
  setTyp,
  setDatum,
  setAktion,
  setKanal,
  setFristExtern,
  setWiedervorlage,
  handleFristChange,
  handleWVChange,
  setBriefEntwurf,
  setRawText,
  setVersandPdfUrl,
  tresorPrompt,
  setTresorPrompt,
  gegnerPrompt,
  setGegnerPrompt,
  // Stufe 1.2f: Optionale Setter für 3-Wege-Unterakten-Weiche (-U01), parent_akte_id & Fristenschutz
  setParentAkteId,
  setSubakteWeichePrompt,
  setClearOldFristen
}) {
  const latestImportSeqRef = useRef(0);
  const processedQueueIdsRef = useRef(new Set());
  const aktenReadyRef = useRef(false);
  useEffect(() => {
    if ((Array.isArray(akten) && akten.length > 0) || (Array.isArray(mandanten) && mandanten.length > 0)) {
      aktenReadyRef.current = true;
    }
  }, [akten, mandanten]);

  // --- INTELLIGENTE GEGNER-PRÜFUNG MIT MEHREREN VORSCHLÄGEN & ANSPRECHPARTNER-TIEFE ---
  const checkGegnerDiff = (neuName, neuFax, neuEmail, neuAnsprechpartner, neuTelefon) => {
    if (!neuName) return false;

    const cleanNeuAP = (neuAnsprechpartner || '').trim().toLowerCase();
    const isZentrale = !cleanNeuAP || cleanNeuAP === 'zentrale' || cleanNeuAP === 'poststelle';

    const exactTarget = gegnerListe.find((g) => normalizeName(g.name) === normalizeName(neuName));
    const fuzzyTargets = gegnerListe.filter((g) => fuzzyMatch(g.name, neuName));

    let vorschlaege = [];
    if (exactTarget) {
      const restFuzzy = fuzzyTargets.filter((f) => f.id !== exactTarget.id);
      vorschlaege = [exactTarget, ...restFuzzy];
    } else if (fuzzyTargets.length > 0) {
      vorschlaege = fuzzyTargets;
    }

    if (vorschlaege.length === 1 && exactTarget) {
      const target = vorschlaege[0];
      let contacts = [];
      try {
        contacts = typeof target.notizen === 'string' ? JSON.parse(target.notizen) : target.notizen || [];
        if (!Array.isArray(contacts)) contacts = [];
      } catch (_e) {
        contacts = [];
      }

      if (isZentrale && contacts.length === 0) {
        setGegnerName(target.name);
        if (!neuTelefon && target.telefon) setGegnerTelefon(formatRufnummer(target.telefon));
        if (!neuEmail && (target.email || target.email_zentrale)) {
          setGegnerEmail(target.email || target.email_zentrale);
        }
        if (!neuFax && target.fax) setGegnerFax(formatRufnummer(target.fax));
        return false;
      }

      if (!isZentrale) {
        const matchedContact = contacts.find((c) => {
          const cName = (c.name || '').trim().toLowerCase();
          const cAbt = (c.abteilung || '').trim().toLowerCase();
          return (
            (cName && (cName.includes(cleanNeuAP) || cleanNeuAP.includes(cName))) ||
            (cAbt && (cAbt.includes(cleanNeuAP) || cleanNeuAP.includes(cAbt)))
          );
        });

        if (matchedContact) {
          setGegnerName(target.name);
          const displayAP = matchedContact.name || matchedContact.abteilung || neuAnsprechpartner;
          setGegnerAnsprechpartner(displayAP);
          setFaxZhd(displayAP);
          if (!neuTelefon && matchedContact.telefon) setGegnerTelefon(formatRufnummer(matchedContact.telefon));
          if (!neuEmail && (matchedContact.email || target.email || target.email_zentrale)) {
            setGegnerEmail(matchedContact.email || target.email || target.email_zentrale);
          }
          if (!neuFax && target.fax) setGegnerFax(formatRufnummer(target.fax));
          return false;
        }
      }
    }

    setGegnerPrompt({
      typ: 'auswahl',
      obj: {
        name: neuName,
        ansprechpartner: neuAnsprechpartner,
        telefon: formatRufnummer(neuTelefon),
        fax: formatRufnummer(neuFax),
        email: neuEmail
      },
      vorschlaege: vorschlaege
    });
    return true;
  };

  // --- MAGIC- / JSON-IMPORT & BULK-GEGNER-IMPORT ---
  const handleJsonImport = async (e) => {
    const val = e.target.value.trim();
    setJsonImport(val);

    try {
      const cleanedVal = val
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const rawParsed = JSON.parse(cleanedVal);
      const unwrappedRaw =
        rawParsed && typeof rawParsed === 'object' && !rawParsed.thema && !rawParsed.kontakt && !rawParsed.akte
          ? rawParsed.payload || rawParsed.json_data || rawParsed.data || rawParsed
          : rawParsed;
      const obj = normalizeImportedJsonPayload(unwrappedRaw);

      if (obj.typ === 'Bulk-Gegner' && Array.isArray(obj.daten)) {
        setLaedt(true);
        let addedCount = 0;
        let updatedCount = 0;
        for (const item of obj.daten) {
          if (!item.gegner_name) continue;
          const existingGegner = gegnerListe.find((g) => fuzzyMatch(g.name, item.gegner_name));
          if (!existingGegner) {
            await supabase.from('gegner').insert([
              {
                user_id: session.user.id,
                name: item.gegner_name,
                fax: formatRufnummer(item.fax),
                email: item.email || null,
                notizen: JSON.stringify([
                  {
                    abteilung: item.abteilung || '',
                    name: item.ansprechpartner || '',
                    telefon: formatRufnummer(item.telefon),
                    email: item.email || ''
                  }
                ])
              }
            ]);
            addedCount++;
          } else {
            const updates = {};
            let needsUpdate = false;
            if (!existingGegner.fax && item.fax) {
              updates.fax = formatRufnummer(item.fax);
              needsUpdate = true;
            }
            if (!existingGegner.email && item.email) {
              updates.email = item.email;
              needsUpdate = true;
            }
            let currentContacts = [];
            try {
              currentContacts =
                typeof existingGegner.notizen === 'string'
                  ? JSON.parse(existingGegner.notizen)
                  : existingGegner.notizen || [];
              if (!Array.isArray(currentContacts)) currentContacts = [];
            } catch (_err) {
              currentContacts = [];
            }
            if (item.ansprechpartner || item.abteilung) {
              const contactExists = currentContacts.some(
                (c) =>
                  (c.name || '').toLowerCase() === (item.ansprechpartner || '').toLowerCase() &&
                  (c.abteilung || '').toLowerCase() === (item.abteilung || '').toLowerCase()
              );
              if (!contactExists) {
                currentContacts.push({
                  abteilung: item.abteilung || '',
                  name: item.ansprechpartner || '',
                  telefon: formatRufnummer(item.telefon),
                  email: item.email || ''
                });
                updates.notizen = JSON.stringify(currentContacts);
                needsUpdate = true;
              }
            }
            if (needsUpdate) {
              await supabase.from('gegner').update(updates).eq('id', existingGegner.id);
              updatedCount++;
            }
          }
        }
        await ladeDaten();
        setJsonImport('');
        setLaedt(false);
        showToast(
          `KI-Gegner-Scan abgeschlossen!\n\n${addedCount} neue Behörden/Gegner angelegt.\n${updatedCount} bestehende aktualisiert.`,
          'success'
        );
        return;
      }

      const fallbackUnserZeichen = obj.unser_zeichen || '';
      let fallbackAktenzeichen =
        obj.aktenzeichen || obj.steuernummer || obj.stnr || obj.geschaeftszeichen || obj.kassenzeichen || '';
      const fallbackThema = obj.thema || obj.betreff || obj.gegenstand || '';
      const fallbackGegnerName =
        obj.kontakt || obj.gegner_name || obj.gegner || obj.behoerde || (obj.empfaenger ? obj.empfaenger.name : '') || '';
      const fallbackGegnerAnsprechpartner =
        obj.ansprechpartner || obj.gegner_ansprechpartner || (obj.empfaenger ? obj.empfaenger.abteilung : '') || '';
      const fallbackGegnerTelefon = obj.gegner_telefon || '';
      const fallbackGegnerFax =
        obj.gegner_fax || obj.versand_faxnummer_gegner || (obj.empfaenger ? obj.empfaenger.fax : '') || '';
      const fallbackGegnerEmail =
        obj.gegner_email || obj.versand_e_mail_gegner || (obj.empfaenger ? obj.empfaenger.email : '') || '';

      const rawFristExtern = normalizeDateForInput(obj.frist_extern || obj.frist || '');
      const rawWiedervorlage = normalizeDateForInput(obj.wiedervorlage || obj.wv_intern || obj.wv || '');
      const parsedDocDatum = normalizeDateForInput(obj.datum || '') || new Date().toISOString().split('T')[0];

      const importSeq = ++latestImportSeqRef.current;

      // Vor jedem neuen Import eine evtl. alte Unterakten-Weiche & parent_akte_id sauber zurücksetzen
      if (typeof setParentAkteId === 'function') {
        setParentAkteId(null);
      }
      if (typeof setSubakteWeichePrompt === 'function') {
        setSubakteWeichePrompt(null);
      }

      const fallbackBriefEntwurf = obj.brief_entwurf || obj.textentwurf || obj.nachricht || '';
      let effectiveRawText =
        obj.raw_text ||
        obj.extracted_ocr_text ||
        obj.volltext ||
        obj.md_text ||
        obj.ocr_auszug ||
        '';
      const fallbackAktion = obj.aktion || obj.status || '';
      const fallbackKanal = obj.kanal || obj.versandweg || 'Post / Fax / E-Mail';
      const fallbackTyp = obj.typ || obj.dokumententyp || 'Eingang';
      let fallbackUnsereFirma =
        obj.unsere_firma || obj.mandant || (obj.absender ? obj.absender.name : '') || '';
      const incomingPdfUrl = obj.pdf_url || obj.dokument_url || '';

      // 1. Zugehörigen .md-Zwilling aus Supabase Storage nachladen (mit Public-URL + Storage-SDK-Fallback)
      const candidateMdUrl =
        obj.md_url ||
        obj.twin_md_url ||
        (incomingPdfUrl && /\.pdf(\?.*)?$/i.test(incomingPdfUrl)
          ? incomingPdfUrl.replace(/\.pdf(\?.*)?$/i, '.md')
          : '');

      if ((!effectiveRawText || effectiveRawText.trim().length < 150) && candidateMdUrl) {
        const fetchedMd = await fetchTwinMdFromStorage(candidateMdUrl, 4000);
        if (importSeq !== latestImportSeqRef.current) return null;
        if (fetchedMd && fetchedMd.length > effectiveRawText.trim().length) {
          effectiveRawText = fetchedMd;
        }
      }

      // 2. Steuernummer-Stamm & Mandanten-Identität gegen Reiter WIR (mandanten) verifizieren
      //    Korrigiert zuverlässig OCR-Dreher ("Walsdorf & Sommer") und "c/o Jens Wilsdorf"-Zusätze!
      const detectedStnrStem = extractSteuernummerStem(`${fallbackAktenzeichen} ${effectiveRawText}`);
      if (!fallbackAktenzeichen && detectedStnrStem.length === 11) {
        fallbackAktenzeichen = `${detectedStnrStem.slice(0, 3)}/${detectedStnrStem.slice(3, 6)}/${detectedStnrStem.slice(6)}`;
      }

      if (Array.isArray(mandanten) && mandanten.length > 0) {
        if (detectedStnrStem) {
          const stnrMandant = mandanten.find((m) =>
            String(m?.steuernummer || '').replace(/\D/g, '').includes(detectedStnrStem)
          );
          if (stnrMandant?.firmenname) {
            fallbackUnsereFirma = stnrMandant.firmenname;
          }
        }
        if (
          (/w[ia1]lsdorf\s*(&|und)\s*sommer/i.test(effectiveRawText) ||
            /w[ia1]lsdorf\s*(&|und)\s*sommer/i.test(fallbackUnsereFirma)) &&
          (!fallbackUnsereFirma || !/sommer/i.test(fallbackUnsereFirma) || /walsdorf/i.test(fallbackUnsereFirma))
        ) {
          const wusMandant = mandanten.find(
            (m) => /sommer/i.test(String(m?.firmenname || ''))
          );
          if (wusMandant?.firmenname) {
            fallbackUnsereFirma = wusMandant.firmenname;
          } else {
            fallbackUnsereFirma = 'Wilsdorf & Sommer GmbH';
          }
        }
      }

      if (fallbackUnserZeichen) setUnserZeichen(fallbackUnserZeichen);
      setAktenzeichen(fallbackAktenzeichen);
      setThema(fallbackThema);
      setGegnerName(fallbackGegnerName);
      setGegnerAnsprechpartner(fallbackGegnerAnsprechpartner);
      setGegnerTelefon(formatRufnummer(fallbackGegnerTelefon));
      setGegnerFax(formatRufnummer(fallbackGegnerFax));
      setGegnerEmail(fallbackGegnerEmail);

      const aktionLower = fallbackAktion.toLowerCase();
      const rawLower = effectiveRawText.toLowerCase();
      const hasExplicitAuthorityDeadlineInText =
        rawLower.includes('frist') ||
        rawLower.includes('innerhalb von') ||
        rawLower.includes('bis spätestens') ||
        rawLower.includes('bis zum') ||
        rawLower.includes('rechtsbehelf');
      const looksLikeInternalWv =
        fallbackTyp !== 'Eingang' ||
        aktionLower.includes('wiedervorlage') ||
        aktionLower.includes('abwarten') ||
        aktionLower.includes('interne prüfung') ||
        (aktionLower.includes('überweisung') && !hasExplicitAuthorityDeadlineInText);

      if (rawWiedervorlage) {
        handleWVChange(rawWiedervorlage);
      } else if (rawFristExtern) {
        if (looksLikeInternalWv) {
          handleWVChange(rawFristExtern);
        } else {
          handleFristChange(rawFristExtern);
        }
      } else {
        setFristExtern('');
        setWiedervorlage('');
      }

      setBriefEntwurf(fallbackBriefEntwurf);
      setRawText(effectiveRawText);
      setAktion(fallbackAktion);
      setKanal(fallbackKanal);
      setTyp(fallbackTyp);
      setDatum(parsedDocDatum);
      setFaxZhd(fallbackGegnerAnsprechpartner);

      if (incomingPdfUrl) {
        setVersandPdfUrl(incomingPdfUrl);
      }

      const promptNeeded = checkGegnerDiff(
        fallbackGegnerName,
        fallbackGegnerFax,
        fallbackGegnerEmail,
        fallbackGegnerAnsprechpartner,
        fallbackGegnerTelefon
      );
      if (!promptNeeded) {
        setGegnerPrompt(null);
      }

      // 3. Sicherstellen, dass eine vollständige Bestandsakten-Liste inkl. akten_historie vorliegt (auch bei Tab-Kaltstart)
      let effectiveAktenList = Array.isArray(akten) ? akten : [];
      if (effectiveAktenList.length === 0 && session?.user?.id) {
        try {
          const { data: liveAkten } = await supabase
            .from('akten')
            .select('*, akten_historie (*)')
            .eq('user_id', session.user.id);
          if (importSeq !== latestImportSeqRef.current) return null;
          if (Array.isArray(liveAkten) && liveAkten.length > 0) {
            effectiveAktenList = liveAkten;
          }
        } catch (_liveAktenErr) {}
      }

      const {
        tokens: mdSearchTokens,
        years: mdSearchYears,
        refDates: mdRefDates
      } = buildMdSearchTokensAndYears({
        thema: fallbackThema,
        aktion: fallbackAktion,
        briefEntwurf: fallbackBriefEntwurf,
        rawText: effectiveRawText,
        docDatumIso: parsedDocDatum
      });

      // STUFE A: Schneller lokaler Bestandsakten-Abgleich
      const localMatchResult = findBestMatchingAkteInList(
        effectiveAktenList,
        fallbackUnserZeichen,
        fallbackAktenzeichen,
        fallbackGegnerName,
        fallbackUnsereFirma,
        fallbackThema,
        fallbackBriefEntwurf,
        fallbackGegnerAnsprechpartner,
        effectiveRawText
      );

      const isExplicitUzMatch = Boolean(
        localMatchResult?.akte && String(localMatchResult.reason || '').startsWith('Unser Zeichen')
      );

      // STUFE B: Serverseitiger .md-Volltext- & Datums-Abgleich in Supabase (match_akte_by_md_fulltext V2 inkl. p_ref_dates)
      let mdRpcMatch = null;
      if (session?.user?.id && !isExplicitUzMatch) {
        if (
          mdSearchTokens.length > 0 ||
          fallbackAktenzeichen.trim().length >= 5 ||
          fallbackUnserZeichen.trim().length >= 4
        ) {
          try {
            const { data: rpcRows, error: rpcErr } = await supabase.rpc('match_akte_by_md_fulltext', {
              p_tokens: mdSearchTokens,
              p_aktenzeichen: fallbackAktenzeichen || '',
              p_unser_zeichen: fallbackUnserZeichen || '',
              p_gegner: fallbackGegnerName || '',
              p_firma: fallbackUnsereFirma || '',
              p_ansprechpartner: fallbackGegnerAnsprechpartner || '',
              p_years: mdSearchYears,
              p_raw_excerpt: String(effectiveRawText || fallbackBriefEntwurf || '').slice(0, 12000),
              p_ref_dates: mdRefDates
            });

            if (importSeq !== latestImportSeqRef.current) return null;

            if (!rpcErr && Array.isArray(rpcRows) && rpcRows.length > 0 && rpcRows[0]?.akte_id) {
              mdRpcMatch = rpcRows[0];
            }
          } catch (mdRpcErr) {
            console.warn('Hinweis beim .md-Volltext-Abgleich (match_akte_by_md_fulltext):', mdRpcErr);
          }
        }
      }

      // STUFE C: Direkter Volltext-Abgleich gegen die echten .md-Zwillinge der Kandidaten-Akten in Supabase Storage
      //          (greift insbesondere, wenn mehrere Akten dieselbe Steuernummer / Behörde teilen, z. B. Finanzamt Dresden-Süd)
      let storageMdWinner = null;
      if (!isExplicitUzMatch && effectiveAktenList.length > 0) {
        const candidatePool = effectiveAktenList.filter((a) => {
          if (!a || a.is_demo_showcase) return false;
          if (detectedStnrStem && extractSteuernummerStem(a.aktenzeichen || '') === detectedStnrStem) {
            return true;
          }
          if (fallbackGegnerName && fuzzyMatch(a.gegner_name, fallbackGegnerName)) {
            if (!fallbackUnsereFirma || !a.unsere_firma || fuzzyMatch(a.unsere_firma, fallbackUnsereFirma)) {
              return true;
            }
          }
          if (mdRpcMatch?.akte_id && String(a.id) === String(mdRpcMatch.akte_id)) return true;
          if (localMatchResult?.akte && String(a.id) === String(localMatchResult.akte.id)) return true;
          return false;
        });

        if (candidatePool.length > 0) {
          storageMdWinner = await matchDirectAgainstStorageMdTwins({
            candidateAkten: candidatePool,
            tokens: mdSearchTokens,
            years: mdSearchYears,
            refDates: mdRefDates,
            apName: fallbackGegnerAnsprechpartner,
            stnrStem: detectedStnrStem
          });
          if (importSeq !== latestImportSeqRef.current) return null;
        }
      }

      // Ergebnisse aus Stufe A (Lokal), Stufe B (SQL-RPC) und Stufe C (Direkter Storage-.md-Abgleich) zusammenführen
      let finalMatchedAkte = localMatchResult?.akte || null;
      let finalMatchReason = localMatchResult?.reason || '';

      if (mdRpcMatch?.akte_id) {
        let rpcAkteObj =
          effectiveAktenList.find((a) => String(a.id) === String(mdRpcMatch.akte_id)) || null;

        if (!rpcAkteObj && session?.user?.id) {
          try {
            const { data: fetchedAkte } = await supabase
              .from('akten')
              .select('*, akten_historie (*)')
              .eq('id', mdRpcMatch.akte_id)
              .eq('user_id', session.user.id)
              .maybeSingle();
            if (importSeq !== latestImportSeqRef.current) return null;
            if (fetchedAkte) {
              rpcAkteObj = fetchedAkte;
            }
          } catch (_fetchAkteErr) {}
        }

        if (rpcAkteObj) {
          const sameAkte = finalMatchedAkte && String(finalMatchedAkte.id) === String(rpcAkteObj.id);
          const rpcScore = Number(mdRpcMatch.match_score || 0);
          if (!finalMatchedAkte || sameAkte || rpcScore >= 75) {
            finalMatchedAkte = rpcAkteObj;
            finalMatchReason = mdRpcMatch.matched_md_name
              ? `${mdRpcMatch.match_reason || '.md-Volltext'} – ${mdRpcMatch.matched_md_name}`
              : mdRpcMatch.match_reason || '.md-Volltext-Abgleich';
          }
        }
      }

      // Stufe C (echter Storage-.md-Volltext + Datums-Treffer auf Vorgänger-Schreiben) hat Vorrang bei höherem Detail-Score
      if (storageMdWinner?.akte) {
        const rpcScore = Number(mdRpcMatch?.match_score || 0);
        if (!finalMatchedAkte || storageMdWinner.anyDateHit || storageMdWinner.score >= rpcScore) {
          finalMatchedAkte = storageMdWinner.akte;
          finalMatchReason = `Storage-.md-Abgleich (${storageMdWinner.matchedMdName})`;
        }
      }

      let matchedSummaryToast = '';
      let hygieneRecommendation = null;

      if (finalMatchedAkte) {
        // Exaktes Vorgänger-Schreiben (z. B. unseren Einspruch vom 05.11.2026) als Bezug prüfen
        const storageHistValid =
          storageMdWinner?.chosenHist?.id &&
          String(storageMdWinner.akte.id) === String(finalMatchedAkte.id);

        const rpcHistValid =
          mdRpcMatch?.historie_id &&
          String(mdRpcMatch.akte_id) === String(finalMatchedAkte.id) &&
          Array.isArray(finalMatchedAkte.akten_historie) &&
          finalMatchedAkte.akten_historie.some((h) => String(h.id) === String(mdRpcMatch.historie_id));

        const localBezugId = findSmartBezugInAkte(finalMatchedAkte, {
          ...obj,
          raw_text: effectiveRawText
        });

        const hasDirectStepReference = Boolean(
          (storageHistValid && storageMdWinner?.anyDateHit) ||
            rpcHistValid ||
            localBezugId
        );

        // STUFE 1.2f: Serverseitigen Akten-Hygiene-Snapshot (Vorgangszahl, offene Fristen, -U01-Vorschlag & Aktenfamilie) abrufen
        let hygieneSnapshot = null;
        if (session?.user?.id && !finalMatchedAkte.is_demo_showcase) {
          try {
            const { data: snapData, error: snapErr } = await supabase.rpc('get_akte_hygiene_snapshot', {
              p_akte_id: finalMatchedAkte.id
            });
            if (importSeq !== latestImportSeqRef.current) return null;
            if (!snapErr && snapData && typeof snapData === 'object') {
              hygieneSnapshot = snapData;
            }
          } catch (hygieneErr) {
            console.warn('Hinweis bei get_akte_hygiene_snapshot (nutze lokalen Fallback):', hygieneErr);
          }
        }

        hygieneRecommendation = evaluateAkteHygieneAndSubjectWeiche({
          matchedAkte: finalMatchedAkte,
          hygieneSnapshot,
          allAkten: effectiveAktenList,
          incomingThema: fallbackThema,
          incomingAktion: fallbackAktion,
          incomingAktenzeichen: fallbackAktenzeichen,
          incomingBriefEntwurf: fallbackBriefEntwurf,
          incomingRawText: effectiveRawText,
          incomingTyp: fallbackTyp,
          hasDirectReferenceToMatchedStep: hasDirectStepReference,
          isExplicitUnserZeichenMatch: isExplicitUzMatch
        });

        // Falls in der Aktenfamilie bereits eine passende -Uxx-Unterakte für diesen neuen Streitgegenstand existiert,
        // direkt diese spezifische Unterakte vorselektieren (keine Endlos-Unterakten für denselben Nebenvorgang!)
        if (hygieneRecommendation?.matchingSiblingSubakte?.id) {
          const siblingObj =
            effectiveAktenList.find(
              (a) => String(a.id) === String(hygieneRecommendation.matchingSiblingSubakte.id)
            ) || null;
          if (siblingObj) {
            finalMatchedAkte = siblingObj;
            finalMatchReason = `Passende Unterakte [${siblingObj.unser_zeichen}] erkannt`;
            hygieneRecommendation = null;
          }
        }
      }

      if (finalMatchedAkte) {
        setModus('bestehend');
        setSelectedAkteId(finalMatchedAkte.id);

        if (!fallbackUnserZeichen && finalMatchedAkte.unser_zeichen) {
          setUnserZeichen(finalMatchedAkte.unser_zeichen);
        }
        if (!fallbackAktenzeichen && finalMatchedAkte.aktenzeichen) {
          setAktenzeichen(finalMatchedAkte.aktenzeichen);
        }
        if (!fallbackUnsereFirma && finalMatchedAkte.unsere_firma) {
          setUnsereFirma(finalMatchedAkte.unsere_firma);
        }
        if (!fallbackGegnerEmail && finalMatchedAkte.gegner_email) {
          setGegnerEmail(finalMatchedAkte.gegner_email);
        }
        if (!fallbackGegnerTelefon && finalMatchedAkte.gegner_telefon) {
          setGegnerTelefon(formatRufnummer(finalMatchedAkte.gegner_telefon));
        }

        if (!fallbackGegnerFax && finalMatchedAkte.gegner_name) {
          const crmGegner = gegnerListe.find((g) => fuzzyMatch(g.name, finalMatchedAkte.gegner_name));
          if (crmGegner && crmGegner.fax) setGegnerFax(formatRufnummer(crmGegner.fax));
        }

        // Exaktes Vorgänger-Schreiben (z. B. unseren Einspruch vom 05.11.2026) als Bezug setzen
        const storageHistValid =
          storageMdWinner?.chosenHist?.id &&
          String(storageMdWinner.akte.id) === String(finalMatchedAkte.id);

        const rpcHistValid =
          mdRpcMatch?.historie_id &&
          String(mdRpcMatch.akte_id) === String(finalMatchedAkte.id) &&
          Array.isArray(finalMatchedAkte.akten_historie) &&
          finalMatchedAkte.akten_historie.some((h) => String(h.id) === String(mdRpcMatch.historie_id));

        const localBezugId = findSmartBezugInAkte(finalMatchedAkte, {
          ...obj,
          raw_text: effectiveRawText
        });

        let resolvedBezugId = storageHistValid
          ? storageMdWinner.chosenHist.id
          : rpcHistValid
            ? mdRpcMatch.historie_id
            : localBezugId;

        // Bei erkanntem fremdem Streitgegenstand KEIN künstliches Fallback-Bezugsschreiben erzwingen
        const hasSubjectOrPeriodSplit = Boolean(
          hygieneRecommendation?.hasSubjectDivergence ||
            hygieneRecommendation?.hasPeriodDivergence ||
            hygieneRecommendation?.hasAzDivergence
        );

        if (
          !resolvedBezugId &&
          !hasSubjectOrPeriodSplit &&
          Array.isArray(finalMatchedAkte.akten_historie) &&
          finalMatchedAkte.akten_historie.length > 0
        ) {
          const sortedHist = [...finalMatchedAkte.akten_historie].sort(
            (a, b) => new Date(b.datum || 0) - new Date(a.datum || 0)
          );
          if (fallbackTyp === 'Eingang') {
            const openOutgoing = sortedHist.find((h) => h.typ === 'Ausgang' && h.wiedervorlage && !h.frist_extern);
            if (openOutgoing) {
              resolvedBezugId = openOutgoing.id;
            }
          } else {
            const latestEingang = sortedHist.find((h) => h.typ === 'Eingang') || sortedHist[0];
            if (latestEingang) {
              resolvedBezugId = latestEingang.id;
            }
          }
        }

        // STUFE 1.2f: Fristenschutz & 3-Wege-Unterakten-Empfehlung aktivieren (ohne Zwang!)
        if (hygieneRecommendation) {
          if (hygieneRecommendation.protectExistingDeadlines && typeof setClearOldFristen === 'function') {
            // Schützt laufende Fremdfristen in der Bestandsakte sofort vor versehentlichem Löschen,
            // selbst wenn sich der Nutzer für Weg 3 ("-> Trotzdem in bestehende Akte legen") entscheidet!
            setClearOldFristen(false);
          }

          if (typeof setSubakteWeichePrompt === 'function') {
            setSubakteWeichePrompt({
              ...hygieneRecommendation,
              activeChoice: 'bestehend',
              originalMatchedBezugId: resolvedBezugId || ''
            });
          }
        } else if (typeof setClearOldFristen === 'function') {
          setClearOldFristen(true);
        }

        if (resolvedBezugId && !hasSubjectOrPeriodSplit) {
          setBezugId(resolvedBezugId);
          const bezugRow = (finalMatchedAkte.akten_historie || []).find(
            (h) => String(h.id) === String(resolvedBezugId)
          );
          const bezugDatumDe = bezugRow?.datum ? new Date(bezugRow.datum).toLocaleDateString('de-DE') : '';
          const bezugLabel =
            bezugRow?.aktion ||
            (rpcHistValid && mdRpcMatch?.matched_aktion) ||
            bezugRow?.typ ||
            'Vorläufer-Schreiben';
          matchedSummaryToast = hygieneRecommendation
            ? `Bestandsakte [${finalMatchedAkte.unser_zeichen || '---'}] erkannt – Akten-Hygiene empfiehlt Unterakte [${hygieneRecommendation.nextUnterakteZeichen}] (3-Wege-Auswahl in der Maske).`
            : `Bestandsakte [${finalMatchedAkte.unser_zeichen || '---'}] über .md-Abgleich erkannt & auf Vorgänger${bezugDatumDe ? ` vom ${bezugDatumDe}` : ''} („${bezugLabel}“) bezogen!`;
          showToast(matchedSummaryToast, 'success');
        } else {
          setBezugId('');
          matchedSummaryToast = hygieneRecommendation
            ? `Dauer-Kontakt [${finalMatchedAkte.unser_zeichen || '---'}] erkannt – 3-Wege-Empfehlung (Unterakte ${hygieneRecommendation.nextUnterakteZeichen}) bereit!`
            : `Bestandsakte [${finalMatchedAkte.unser_zeichen || '---'}] (${finalMatchReason}) automatisch ausgewählt!`;
          showToast(matchedSummaryToast, 'success');
        }
      } else {
        setModus('neu');
        setSelectedAkteId(null);
        setBezugId('');
        if (typeof setParentAkteId === 'function') {
          setParentAkteId(null);
        }
        if (typeof setSubakteWeichePrompt === 'function') {
          setSubakteWeichePrompt(null);
        }
        if (typeof setClearOldFristen === 'function') {
          setClearOldFristen(true);
        }
      }

      // Intelligente Tresor-Prüfung (strikt ohne Gegner-Ansprechpartner-Fallback; kein unnötiges Banner bei bereits erkannter Bestandsakte)
      const effectiveFirmaForTresor = fallbackUnsereFirma || finalMatchedAkte?.unsere_firma || '';
      if (effectiveFirmaForTresor) {
        const rawOwnAp =
          cleanVal(obj.unser_ansprechpartner) ||
          (obj.absender ? cleanVal(obj.absender.ansprechpartner || obj.absender.name) : '') ||
          '';
        const parsedAnsprechpartner = sanitizeOwnContactName(
          rawOwnAp,
          fallbackGegnerAnsprechpartner,
          fallbackGegnerName
        );
        const parsedTelefon = formatRufnummer(cleanVal(obj.unser_telefon) || '');
        const parsedEmail = cleanVal(obj.unser_email) || '';
        const parsedAdresse =
          cleanVal(obj.unsere_adresse) ||
          (obj.absender ? `${obj.absender.strasse || ''}, ${obj.absender.plz_ort || ''}` : '') ||
          '';

        const fuzzyMandanten = mandanten.filter((m) => fuzzyMatch(m.firmenname, effectiveFirmaForTresor));

        setUnsereFirma(effectiveFirmaForTresor);
        setUnserAnsprechpartner(parsedAnsprechpartner);
        setUnserTelefon(parsedTelefon);
        setUnserEmail(parsedEmail);

        if (
          fuzzyMandanten.length === 1 &&
          (cleanOrgName(fuzzyMandanten[0].firmenname) === cleanOrgName(effectiveFirmaForTresor) || Boolean(finalMatchedAkte))
        ) {
          setUnsereFirma(fuzzyMandanten[0].firmenname);
          setUnserAnsprechpartner(
            parsedAnsprechpartner ||
              sanitizeOwnContactName(
                fuzzyMandanten[0].ansprechpartner,
                fallbackGegnerAnsprechpartner,
                fallbackGegnerName
              )
          );
          setUnserTelefon(parsedTelefon || cleanVal(fuzzyMandanten[0].telefon) || '');
          setUnserEmail(parsedEmail || cleanVal(fuzzyMandanten[0].email) || '');
          setTresorPrompt(null);
        } else if (!finalMatchedAkte) {
          setTresorPrompt({
            typ: 'auswahl',
            obj: {
              ...obj,
              unsere_firma: effectiveFirmaForTresor,
              unser_ansprechpartner: parsedAnsprechpartner,
              unser_telefon: parsedTelefon,
              unser_email: parsedEmail,
              unsere_adresse: parsedAdresse
            },
            vorschlaege: fuzzyMandanten
          });
        } else {
          setTresorPrompt(null);
        }
      }

      return {
        matchedAkte: finalMatchedAkte,
        matchedSummaryToast,
        hygieneRecommendation
      };
    } catch (err) {
      console.error('JSON Error:', err);
    }
  };

  const handleJsonImportRef = useRef(handleJsonImport);
  useEffect(() => {
    handleJsonImportRef.current = handleJsonImport;
  }, [handleJsonImport]);

  // --- BROWSER-BASIERTE WEB-INGEST-PIPELINE (INKL. STAMMDATEN-PFLICHTSCHRANKE & LOKALER KI-SCHWÄRZUNG) ---
  const handleWebScannerIngest = async (selectedFiles = null) => {
    const targetList = selectedFiles || dateien;
    if (!targetList || targetList.length === 0) {
      showToast('Bitte wähle zuerst eine PDF- oder MD-Datei aus!', 'warning');
      return;
    }

    // 1. STAMMDATEN-PFLICHTSCHRANKE: Prüft, ob im Reiter „WIR“ mindestens ein eigenes Unternehmens-/Mandantenprofil hinterlegt ist
    const gateCheck = checkPrivacyGateForScanner(mandanten);
    if (!gateCheck.allowed) {
      window.alert(gateCheck.reason);
      showToast(
        'KI-Scan gesperrt: Bitte speichere zuerst deine eigenen Stammdaten im Reiter „WIR“, damit sensible Klardaten vorab geschwärzt werden können.',
        'warning'
      );
      return;
    }

    const primaryFile = targetList.find((f) => f.name.toLowerCase().endsWith('.pdf')) || targetList[0];
    const isPdf = primaryFile.name.toLowerCase().endsWith('.pdf');
    const isMdOrTxt =
      primaryFile.name.toLowerCase().endsWith('.md') || primaryFile.name.toLowerCase().endsWith('.txt');

    if (!isPdf && !isMdOrTxt) {
      showToast('Für den KI-Web-Scan bitte eine PDF- oder MD-Datei wählen.', 'warning');
      return;
    }

    setWebScanLaedt(true);
    setWebScanStatus(`1/3 Lese Dokument "${primaryFile.name}" lokal aus...`);

    try {
      let extractedText = '';
      let pdfBase64 = null;

      if (isPdf) {
        try {
          extractedText = await extractTextFromPDF(primaryFile);
        } catch (pdfErr) {
          console.warn('PDF.js Extraktions-Warnung (nutze OCR-Fallback):', pdfErr);
        }

        if (!extractedText || extractedText.replace(/--- Seite \d+ ---/g, '').trim().length < 50) {
          // Datenschutz-Rückfrage bei reinen Bild-PDFs ohne lokale Textschicht
          const allowVisionOcr = window.confirm(
            'DATENSCHUTZ-HINWEIS (Reiner Bild-Scan ohne Textschicht erkannt):\n\n' +
              `Die Datei „${primaryFile.name}“ enthält keinen auslesbaren digitalen Text, sondern nur gescannte Bildseiten. ` +
              'Bei reinen Bilddateien ist eine lokale Vorab-Schwärzung im Browser technisch noch nicht möglich.\n\n' +
              'Soll für dieses Dokument dennoch die Cloud-Vision-Texterkennung (OCR) ausgeführt werden?'
          );
          if (!allowVisionOcr) {
            setWebScanLaedt(false);
            setWebScanStatus('');
            showToast('KI-Scan abgebrochen (Bild-PDF ohne Textschicht wurde nicht übertragen).', 'warning');
            return;
          }

          setWebScanStatus(`1/3 Bild-Scan bestätigt – aktiviere KI-Vision-OCR für "${primaryFile.name}"...`);
          extractedText = '';
          pdfBase64 = await fileToBase64(primaryFile);
        }
      } else {
        extractedText = await primaryFile.text();
      }

      // 2. LOKALE KI-PSEUDONYMISIERUNG (SCHWÄRZUNG ALLER STAMMDATEN AUS WIR & GEGNER VOR CLOUD-ÜBERGABE)
      const privacySession = createPrivacySession({
        mandanten,
        gegnerListe
      });

      let textForAi = '';
      if (extractedText) {
        const smartExcerpt = buildSmartExcerptForIngestion(extractedText, 32000);
        const maskedExcerpt = privacySession.maskText(smartExcerpt);
        textForAi = `${PRIVACY_TOKEN_AI_INSTRUCTION}\n${maskedExcerpt}`;
      }

      const maskedCount = privacySession.getMaskedCount();
      setWebScanStatus(
        maskedCount > 0 && !pdfBase64
          ? `2/3 ${maskedCount} Stammdaten-Merkmale lokal geschwärzt – sende zur KI-Triage...`
          : '2/3 Sende Dokument zur forensischen KI-Triage...'
      );

      const { data: triageRes, error: triageErr } = await supabase.functions.invoke('sonar-ai-triage', {
        body: {
          mode: 'ingestion',
          text: textForAi,
          pdf_base64: pdfBase64 || undefined
        }
      });

      if (triageErr) {
        throw new Error(triageErr.message || 'Fehler beim Aufruf von sonar-ai-triage');
      }

      // 2B. SAUBERE KONTINGENT- & FEHLERSCHRANKE (verhindert leere Geister-Uploads bei HTTP-200-Fehlern)
      if (triageRes?.quotaBlocked) {
        if (typeof window !== 'undefined') {
          if (triageRes.isDemoLimit) {
            window.dispatchEvent(
              new CustomEvent('sonar:open-upgrade-modal', {
                detail: { source: 'web_scanner_demo_limit', quota: triageRes.quota || null }
              })
            );
          } else {
            window.dispatchEvent(
              new CustomEvent('sonar:quota-blocked', {
                detail: {
                  metric: triageRes.quotaMetric || 'scans',
                  quota: triageRes.quota || null,
                  message: triageRes.error || ''
                }
              })
            );
          }
        }
        showToast(
          triageRes.error ||
            'KI-Scan-Kontingent erreicht. Bitte Kulanzpuffer aktivieren oder Zusatzpaket wählen.',
          'warning'
        );
        return;
      }

      if (triageRes?.error || triageRes?.success === false) {
        throw new Error(triageRes.error || 'Die KI-Triage meldete einen Verarbeitungsfehler.');
      }

      if (triageRes?.quota && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('sonar:quota-updated', {
            detail: { metric: triageRes.quota_metric || 'scans', quota: triageRes.quota }
          })
        );
      }

      const rawReply = triageRes?.reply !== undefined ? triageRes.reply : triageRes;
      let parsedData = null;

      if (typeof rawReply === 'object' && rawReply !== null) {
        const hasValidIngestFields =
          'kontakt' in rawReply ||
          'thema' in rawReply ||
          'brief_entwurf' in rawReply ||
          'aktenzeichen' in rawReply ||
          'clean_filename_base' in rawReply;
        if (hasValidIngestFields) {
          parsedData = rawReply;
        }
      } else {
        const strReply = String(rawReply || '')
          .replace(/```(?:json)?/gi, '')
          .replace(/```/g, '')
          .trim();
        const jsonMatch = strReply.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          parsedData = JSON.parse(jsonMatch[0]);
        }
      }

      if (!parsedData || typeof parsedData !== 'object') {
        throw new Error('KI-Triage hat kein gültiges Analyse-JSON zurückgegeben.');
      }

      // 3. LOKALE RÜCKÜBERSETZUNG: Wandelt alle SONAR_PRIV_...-Platzhalter (auch Bindestrich-Slugs) 1:1 zurück!
      parsedData = privacySession.unmaskDeep(parsedData);

      const ocrFallback = parsedData.extracted_ocr_text || parsedData.raw_text || '';
      delete parsedData.extracted_ocr_text;
      const finalFullText = extractedText && extractedText.trim().length >= 50 ? extractedText : ocrFallback;
      parsedData.raw_text = finalFullText;

      const rawBase = parsedData.clean_filename_base || parsedData.filename || parsedData.dateiname || '';
      delete parsedData.clean_filename_base;
      delete parsedData.filename;
      delete parsedData.dateiname;

      // Kollisionssicherer, mandantenübergreifend eindeutiger Dateistamm (identisch für .pdf und .md!)
      const todayCompact = new Date().toISOString().split('T')[0].replace(/-/g, '');
      const uniqueSuffix = Date.now().toString(36).slice(-4);
      const cleanedSlug = cleanSlugForFilename(rawBase)
        .replace(/sonar-priv-[a-z0-9-]+/gi, '')
        .replace(/-{2,}/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 72)
        .replace(/-+$/g, '');

      const baseName = cleanedSlug
        ? `${cleanedSlug}-${uniqueSuffix}`
        : `${todayCompact}-dokument-${uniqueSuffix}`;

      const finalPdfName = `${baseName}.pdf`;
      const finalMdName = `${baseName}.md`;

      setWebScanStatus(`3/3 Speichere Twin-Storage (${finalPdfName} & .md) in Supabase...`);

      let uploadedPublicPdfUrl = null;

      if (isPdf) {
        const { error: pdfUpErr } = await supabase.storage
          .from('dokumente')
          .upload(finalPdfName, primaryFile, { contentType: 'application/pdf', upsert: true });

        if (pdfUpErr) {
          throw new Error('Storage-Upload (PDF) fehlgeschlagen: ' + pdfUpErr.message);
        }

        const { data: pubData } = supabase.storage.from('dokumente').getPublicUrl(finalPdfName);
        uploadedPublicPdfUrl = pubData?.publicUrl || null;
      }

      const mdContentToStore = finalFullText || parsedData.brief_entwurf || 'Kein Textinhalt erkannt.';
      const mdBlob = new Blob([mdContentToStore], { type: 'text/markdown;charset=utf-8' });
      const { error: mdUpErr } = await supabase.storage
        .from('dokumente')
        .upload(finalMdName, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });

      if (mdUpErr) {
        console.error('Twin-Storage Warnung (.md-Upload):', mdUpErr.message);
        showToast('Hinweis: PDF gespeichert, aber .md-Zwilling meldete: ' + mdUpErr.message, 'warning');
      }

      // GitHub-Sync strikt nur für den primären System-Owner (Jens), niemals für Demo-Tester oder Partner-Accounts!
      if (session?.user?.id === PRIMARY_OWNER_USER_ID) {
        await syncToGithub(finalMdName, mdContentToStore, uploadedPublicPdfUrl, 'web_scan', showToast);
      }

      if (uploadedPublicPdfUrl) {
        parsedData.pdf_url = uploadedPublicPdfUrl;
      }

      const finalJsonString = JSON.stringify(parsedData);
      let importResult = null;
      if (handleJsonImportRef.current) {
        importResult = await handleJsonImportRef.current({ target: { value: finalJsonString } });
      } else {
        importResult = await handleJsonImport({ target: { value: finalJsonString } });
      }

      const remainingFiles = targetList.filter((f) => f !== primaryFile);
      setDateien(remainingFiles);
      if (remainingFiles.length === 0 && document.getElementById('datei-upload-manuell')) {
        document.getElementById('datei-upload-manuell').value = '';
      }

      showToast(
        importResult?.matchedSummaryToast
          ? `Web-Scan abgeschlossen (${finalPdfName})!\n${importResult.matchedSummaryToast}`
          : `Web-Scan datenschutzkonform abgeschlossen!\nTwin-Storage angelegt: ${finalPdfName}\nAlle Felder wurden automatisch befüllt.`,
        'success'
      );
    } catch (err) {
      console.error('Web-Scanner Fehler:', err);
      showToast('Fehler beim KI-Web-Scan: ' + (err.message || err), 'error');
    } finally {
      setWebScanLaedt(false);
      setWebScanStatus('');
    }
  };

  // --- INTELLIGENTER TRESOR ACCEPT-HANDLER (INKL. FIRMEN-KONTINGENT-VORABPRÜFUNG max_companies) ---
  const handleTresorPromptAccept = async (actionType = 'neu', targetId = null) => {
    if (!tresorPrompt) return;

    if (actionType === 'neu') {
      const hasFullAccess = isFullAccessSession(session);

      // Clientseitige Vorabprüfung gegen max_companies + extra_company_slots für SaaS-Mandanten
      if (!hasFullAccess && session?.user?.id) {
        try {
          const { data: slotState, error: slotErr } = await supabase.rpc('get_my_company_slot_state', {
            p_user_id: session.user.id
          });

          if (!slotErr && slotState && !slotState.is_unlimited) {
            const usedCnt = Number(slotState.used_companies ?? mandanten.length);
            const effLim = Number(slotState.effective_limit ?? 1);
            const isAtLimit =
              slotState.allowed === false ||
              slotState.can_add === false ||
              (Number.isFinite(effLim) && usedCnt >= effLim);

            if (isAtLimit) {
              const tierLbl = String(slotState.tier_id || 'bronze').toUpperCase();
              const openUpgrade = window.confirm(
                `FIRMEN-SLOT-LIMIT ERREICHT (Tarif ${tierLbl}: ${usedCnt} / ${effLim} Firmen belegt):\n\n` +
                  `Für „${tresorPrompt.obj.unsere_firma || 'dieses Unternehmen'}“ wird ein freier Firmen-Slot benötigt (Privatprofile mit Rechtsform „Privat“ belegen im Reiter „WIR“ keinen Firmen-Slot).\n\n` +
                  'Möchten Sie jetzt das Tarif-/Upgrade-Fenster öffnen? (Alternativ können Sie im Reiter „WIR“ per 1-Klick einen einzelnen Zusatz-Firmen-Slot anfragen oder den Scan einem bestehenden Mandanten zuweisen.)'
              );

              if (openUpgrade && typeof window !== 'undefined') {
                window.dispatchEvent(
                  new CustomEvent('sonar:open-upgrade-modal', {
                    detail: { source: 'tresor_prompt_company_limit', slotState }
                  })
                );
              }

              showToast(
                `Firmen-Limit erreicht (${usedCnt}/${effLim} im Tarif ${tierLbl}). Bitte bestehenden Mandanten zuweisen oder im Reiter „WIR“ weiteren Einzel-Slot anfragen.`,
                'warning'
              );
              return;
            }
          }
        } catch (slotCheckErr) {
          console.warn('Hinweis bei Vorabprüfung get_my_company_slot_state:', slotCheckErr);
        }
      }

      const { data, error } = await supabase
        .from('mandanten')
        .insert([
          {
            user_id: session.user.id,
            firmenname: tresorPrompt.obj.unsere_firma,
            ansprechpartner: sanitizeOwnContactName(
              tresorPrompt.obj.unser_ansprechpartner,
              gegnerAnsprechpartner,
              gegnerName
            ),
            telefon: formatRufnummer(cleanVal(tresorPrompt.obj.unser_telefon) || ''),
            email: cleanVal(tresorPrompt.obj.unser_email) || '',
            adresse: cleanVal(tresorPrompt.obj.unsere_adresse) || '',
            steuernummer: cleanVal(tresorPrompt.obj.unsere_steuernummer) || '',
            ust_id: cleanVal(tresorPrompt.obj.unsere_ust_id) || '',
            betriebsnummer: cleanVal(tresorPrompt.obj.unsere_betriebsnummer) || '',
            vbg_nummer: cleanVal(tresorPrompt.obj.unsere_vbg_nummer) || '',
            handelsregister: cleanVal(tresorPrompt.obj.unsere_handelsregister) || '',
            iban: cleanVal(tresorPrompt.obj.unsere_iban) || ''
          }
        ])
        .select();

      if (error) {
        showToast(
          'Mandant konnte nicht im Tresor angelegt werden: ' +
            (error.message || 'Firmen-Kontingent im Reiter „WIR“ prüfen.'),
          'error'
        );
        return;
      }

      if (data) {
        showToast(`Mandant "${tresorPrompt.obj.unsere_firma}" im Tresor angelegt!`, 'success');
        ladeDaten();
      }
    } else if (actionType === 'zuweisen' && targetId) {
      const existing = mandanten.find((m) => m.id === targetId);
      if (existing) {
        setUnsereFirma(existing.firmenname);
        setUnserAnsprechpartner(
          sanitizeOwnContactName(existing.ansprechpartner, gegnerAnsprechpartner, gegnerName) ||
            sanitizeOwnContactName(tresorPrompt.obj.unser_ansprechpartner, gegnerAnsprechpartner, gegnerName)
        );
        if (existing.telefon && !unserTelefon) setUnserTelefon(formatRufnummer(existing.telefon));
        if (existing.email && !unserEmail) setUnserEmail(existing.email);
        showToast(`Zuweisung zu Mandant "${existing.firmenname}" erfolgreich!`, 'success');
      }
    }
    setTresorPrompt(null);
  };

  // --- INTELLIGENTER GEGNER ACCEPT-HANDLER ---
  const handleGegnerPromptAccept = async (actionType = 'neu', targetId = null, contactOption = null) => {
    if (!gegnerPrompt) return;

    if (actionType === 'neu') {
      const apAbt = contactOption?.abteilung || '';
      const apName = contactOption?.name !== undefined ? contactOption.name : gegnerPrompt.obj.ansprechpartner || '';
      const apTel = formatRufnummer(
        contactOption?.telefon !== undefined ? contactOption.telefon : gegnerPrompt.obj.telefon || ''
      );
      const apMail = contactOption?.email !== undefined ? contactOption.email : gegnerPrompt.obj.email || '';

      const { error: gInsErr } = await supabase.from('gegner').insert([
        {
          user_id: session.user.id,
          name: gegnerPrompt.obj.name,
          fax: formatRufnummer(gegnerPrompt.obj.fax),
          email: apMail || gegnerPrompt.obj.email || null,
          notizen: JSON.stringify([
            {
              abteilung: apAbt,
              name: apName,
              telefon: apTel,
              email: apMail
            }
          ])
        }
      ]);

      if (gInsErr) {
        showToast('Behörde/Gegner konnte nicht gespeichert werden: ' + gInsErr.message, 'error');
        return;
      }

      const displayAP = apName || apAbt || '';
      setGegnerName(gegnerPrompt.obj.name);
      setGegnerAnsprechpartner(displayAP);
      setFaxZhd(displayAP);
      if (apTel) setGegnerTelefon(apTel);
      if (apMail) setGegnerEmail(apMail);

      showToast(`Behörde/Gegner "${gegnerPrompt.obj.name}" ins CRM aufgenommen!`, 'success');
    } else if (actionType === 'zuweisen' && targetId) {
      const existing = gegnerListe.find((g) => String(g.id) === String(targetId));
      if (existing) {
        setGegnerName(existing.name);
        if (existing.fax && !gegnerFax) setGegnerFax(formatRufnummer(existing.fax));

        const gUpdates = {};
        let currentContacts = [];
        try {
          currentContacts =
            typeof existing.notizen === 'string' ? JSON.parse(existing.notizen) : existing.notizen || [];
        } catch (_e) {}
        if (!Array.isArray(currentContacts)) currentContacts = [];

        if (contactOption && contactOption.mode === 'existing') {
          if (contactOption.index === 'zentrale') {
            setGegnerAnsprechpartner('Zentrale');
            setFaxZhd('Zentrale');
            if (existing.telefon) setGegnerTelefon(formatRufnummer(existing.telefon));
            if (existing.email || existing.email_zentrale) setGegnerEmail(existing.email || existing.email_zentrale);
          } else {
            const chosen = currentContacts[Number(contactOption.index)];
            if (chosen) {
              const displayAP = chosen.name || chosen.abteilung || '';
              setGegnerAnsprechpartner(displayAP);
              setFaxZhd(displayAP);
              if (chosen.telefon) setGegnerTelefon(formatRufnummer(chosen.telefon));
              if (chosen.email || existing.email || existing.email_zentrale) {
                setGegnerEmail(chosen.email || existing.email || existing.email_zentrale);
              }
            }
          }
          showToast(`Gegner "${existing.name}" und Ansprechpartner übernommen!`, 'success');
        } else {
          const newAbt = (contactOption?.abteilung || '').trim();
          const newName = (
            contactOption?.name !== undefined ? contactOption.name : gegnerPrompt.obj.ansprechpartner || ''
          ).trim();
          const newTel = formatRufnummer(
            contactOption?.telefon !== undefined ? contactOption.telefon : gegnerPrompt.obj.telefon || ''
          );
          const newMail = (
            contactOption?.email !== undefined ? contactOption.email : gegnerPrompt.obj.email || ''
          ).trim();

          if (newName || newAbt) {
            const existingIdx = currentContacts.findIndex(
              (c) =>
                (c.name || '').trim().toLowerCase() === newName.toLowerCase() &&
                (c.abteilung || '').trim().toLowerCase() === newAbt.toLowerCase()
            );

            if (existingIdx === -1) {
              currentContacts.push({
                abteilung: newAbt,
                name: newName,
                telefon: newTel,
                email: newMail
              });
              gUpdates.notizen = JSON.stringify(currentContacts);
            } else {
              if (newTel && !currentContacts[existingIdx].telefon) currentContacts[existingIdx].telefon = newTel;
              if (newMail && !currentContacts[existingIdx].email) currentContacts[existingIdx].email = newMail;
              gUpdates.notizen = JSON.stringify(currentContacts);
            }

            const displayAP = newName || newAbt;
            setGegnerAnsprechpartner(displayAP);
            setFaxZhd(displayAP);
          }

          if (newTel) setGegnerTelefon(newTel);
          if (newMail) setGegnerEmail(newMail);
          else if (existing.email || existing.email_zentrale) setGegnerEmail(existing.email || existing.email_zentrale);

          if (!existing.fax && gegnerPrompt.obj.fax) gUpdates.fax = formatRufnummer(gegnerPrompt.obj.fax);
          if (!existing.email && newMail) gUpdates.email = newMail;

          if (Object.keys(gUpdates).length > 0) {
            const { error: gUpdErr } = await supabase.from('gegner').update(gUpdates).eq('id', existing.id);
            if (gUpdErr) {
              showToast('Kontakt-Update im CRM fehlgeschlagen: ' + gUpdErr.message, 'error');
              return;
            }
            showToast(`Neuer Kontakt bei "${existing.name}" im CRM gespeichert & zugewiesen!`, 'success');
          } else {
            showToast(`Gegner "${existing.name}" zugewiesen.`, 'success');
          }
        }
      }
    }

    ladeDaten();
    setGegnerPrompt(null);
  };

  // --- ECHTZEIT-QUEUE FÜR LOKALEN PYTHON-SCANNER (IMPORT_QUEUE) ---
  useEffect(() => {
    if (!session?.user?.id) return;

    const processQueueRecord = async (record, fallbackToastLabel) => {
      if (!record || !record.id) return;
      const recKey = String(record.id);
      if (processedQueueIdsRef.current.has(recKey)) return;
      processedQueueIdsRef.current.add(recKey);

      try {
        // Beim Kaltstart kurz warten, falls Bestandsakten & Mandanten gerade noch geladen werden
        if (!aktenReadyRef.current) {
          await new Promise((resolve) => setTimeout(resolve, 650));
        }

        if (record.payload) {
          const jsonString = JSON.stringify(record.payload);
          let importResult = null;
          if (handleJsonImportRef.current) {
            importResult = await handleJsonImportRef.current({ target: { value: jsonString } });
          }
          showToast(
            importResult?.matchedSummaryToast
              ? `${fallbackToastLabel}\n${importResult.matchedSummaryToast}`
              : fallbackToastLabel,
            'success'
          );
        }
        await supabase.from('import_queue').delete().eq('id', record.id);
      } catch (qErr) {
        processedQueueIdsRef.current.delete(recKey);
        console.error('Fehler beim Verarbeiten von import_queue:', qErr);
      }
    };

    const fetchMissedImports = async () => {
      const { data, error } = await supabase
        .from('import_queue')
        .select('*')
        .eq('user_id', session.user.id)
        .order('created_at', { ascending: true });

      if (!error && data && data.length > 0) {
        for (const record of data) {
          await processQueueRecord(record, 'Verpassten Auto-Import nachgeladen!');
        }
      }
    };

    fetchMissedImports();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchMissedImports();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const channelName = `import_queue_${session.user.id}`;
    const queueSubscription = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'import_queue',
          filter: `user_id=eq.${session.user.id}`
        },
        async (payload) => {
          const newRecord = payload.new;
          if (newRecord && newRecord.payload) {
            await processQueueRecord(newRecord, 'Auto-Import empfangen!');
          }
        }
      )
      .subscribe();

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      supabase.removeChannel(queueSubscription);
    };
  }, [session?.user?.id, showToast]);

  return {
    handleWebScannerIngest,
    handleJsonImport,
    handleTresorPromptAccept,
    handleGegnerPromptAccept
  };
}
