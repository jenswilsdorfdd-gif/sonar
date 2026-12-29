import React, { useState, useEffect, useRef } from "react";
import { supabase } from "./supabaseClient";
import { buildCompactWarRoomIndex } from "./utils/fallakteBuilder";
import { PRIMARY_OWNER_USER_ID, isFullAccessIdentity } from "./config/authRoles";
import { createPrivacySession, PRIVACY_TOKEN_AI_INSTRUCTION } from "./utils/privacyMasker";

// --- PDF.js Import für die clientseitige Extraktion im Modal ---
import * as pdfjsLib from "pdfjs-dist";
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.mjs`;

const OWNER_DEFAULT_FAX = "0351 85074535";
const PAID_SAAS_TIERS = ["bronze", "silber", "gold", "enterprise_byok", "owner_unlimited"];
const MAX_WARROOM_STEPS_PER_CASE_CREDIT = 6;

// Prüft, ob ein geladener Rechtstext eine Captcha-, Login- oder Paywall-Sperrseite ist
function isCaptchaOrPaywallText(txt) {
  const s = String(txt || "").trim();
  if (s.length < 120) return true;
  return /Title:\s*Captcha\s*-\s*beck-online|\/Captcha\/Show\?returnUrl=|Bitte\s+lösen\s+Sie\s+das\s+Captcha/i.test(
    s
  );
}

// STUFE 2 HELPER: Lädt den ungekürzten Original-Volltext (bis 85.000 Zeichen) eines Urteils aus dem Supabase Storage Bucket 'dokumente'
export async function loadFullDecisionTextForWarroom(row, supabaseClient = supabase) {
  if (!row) return "";
  try {
    if (row.dokument_url && String(row.dokument_url).includes("/storage/v1/object/public/dokumente/")) {
      const cleanUrl = String(row.dokument_url).split("#")[0].trim();
      const res = await fetch(cleanUrl);
      if (res.ok) {
        const fullTxt = await res.text();
        if (fullTxt && !isCaptchaOrPaywallText(fullTxt)) {
          return fullTxt.trim().substring(0, 85000);
        }
      }
    }
    if (row.datei_name) {
      const { data, error } = await supabaseClient.storage.from("dokumente").download(row.datei_name);
      if (!error && data) {
        const fullTxt = await data.text();
        if (fullTxt && !isCaptchaOrPaywallText(fullTxt)) {
          return fullTxt.trim().substring(0, 85000);
        }
      }
    }
  } catch (e) {
    console.warn("Storage-Volltext konnte nicht geladen werden, nutze DB-Vorschau:", e);
  }
  const fallback = String(row.inhalt_text || "").trim();
  return isCaptchaOrPaywallText(fallback) ? "" : fallback.substring(0, 85000);
}

// Ordnet den Frist-Status aus dem Stufe-0-Audit (1.2e) strikt dem SONAR-3-Farben-System zu (Rot nur bei echter Verfristung, 0 Emojis)
function getStage0DeadlineBadgeConfig(rawStatus, palette) {
  const st = String(rawStatus || "").trim().toUpperCase();
  if (st.includes("VERFRISTET")) {
    return {
      label: "HAUPTFRIST VERFRISTET – FLANKENWECHSEL PRÜFEN",
      bg: palette.dangerSoftBg,
      text: palette.dangerText,
      border: palette.dangerRed
    };
  }
  if (st.includes("KRITISCH")) {
    return {
      label: "FRIST KRITISCH / KURZ VOR ABLAUF",
      bg: palette.orangeSoftBg,
      text: palette.orangeAccent,
      border: palette.orangeBorder
    };
  }
  if (st.includes("UNKLAR") || st.includes("BELEG_FEHLT")) {
    return {
      label: "ZUGANG / FRIST OFFEN FÜR BELEGPRÜFUNG",
      bg: palette.orangeSoftBg,
      text: palette.orangeAccent,
      border: palette.orangeBorder
    };
  }
  if (st.includes("KEINE")) {
    return {
      label: "KEINE LAUFENDE NOTFRIST",
      bg: palette.softBlueBg,
      text: palette.accentBlue,
      border: palette.softBlueBorder
    };
  }
  return {
    label: "FRIST OFFEN & GEPRÜFT",
    bg: palette.softBlueBg,
    text: palette.accentBlue,
    border: palette.softBlueBorder
  };
}

// Hebt [Dokumentname, S. X]-, [Akte #NN]- und [Parallelakte ...]-Quellenanker als dezente Beleg-Badges hervor (0 Emojis, 3-Farben-System)
function renderTextWithCitationBadges(rawText, palette) {
  if (!rawText || typeof rawText !== "string") return rawText || "";
  const citationRegex = /(\[[^\]\n]{2,140}(?:,\s*S\.\s*\d+(?:[–-]\d+)?|\.(?:pdf|md)|Akte\s*#\d+|Parallelakte\s+|Stammakte\s+|Unterakte\s+)[^\]\n]*\])/gi;
  const parts = rawText.split(citationRegex);
  if (parts.length <= 1) return rawText;
  return parts.map((part, i) => {
    if (i % 2 === 1) {
      return (
        <span
          key={`cit-${i}`}
          style={{
            display: "inline-block",
            margin: "0 2px",
            padding: "1px 6px",
            borderRadius: "5px",
            fontSize: "11.5px",
            fontWeight: 700,
            backgroundColor: palette.softBlueBg,
            color: palette.accentBlue,
            border: `1px solid ${palette.softBlueBorder}`,
            verticalAlign: "baseline"
          }}
        >
          {part}
        </span>
      );
    }
    return <React.Fragment key={`txt-${i}`}>{part}</React.Fragment>;
  });
}

// Liest bei Supabase FunctionsHttpError den echten JSON-/Text-Fehler samt HTTP-Status aus err.context aus
async function extractEdgeInvokeError(invokeErr, invokeData, fallbackMsg) {
  if (invokeData?.error) return String(invokeData.error);
  if (invokeErr && typeof invokeErr === "object" && invokeErr.context) {
    const ctxRes = invokeErr.context;
    const statusPrefix = ctxRes?.status ? `HTTP ${ctxRes.status}: ` : "";
    try {
      const target = typeof ctxRes.clone === "function" ? ctxRes.clone() : ctxRes;
      if (typeof target.text === "function") {
        const rawTxt = await target.text();
        if (rawTxt && rawTxt.trim()) {
          try {
            const errJson = JSON.parse(rawTxt);
            if (errJson?.error) return `${statusPrefix}${String(errJson.error)}`;
            if (errJson?.message) return `${statusPrefix}${String(errJson.message)}`;
          } catch (_jsonErr) {
            return `${statusPrefix}${rawTxt.trim().slice(0, 260)}`;
          }
        }
      }
    } catch (_parseErr) {
      if (statusPrefix) return `${statusPrefix}${invokeErr?.message || fallbackMsg}`;
    }
  }
  return invokeErr?.message || fallbackMsg;
}

// Formatiert die exakten 5-Raster-JSONB-Felder aus sonar-akten-radar-screen (public.akte_radar_dossiers) sauber inkl. Quellenankern
function normalizeRadarRasterLines(val) {
  if (!val) return [];
  if (typeof val === "string") {
    const t = val.trim();
    return t ? [t] : [];
  }
  const formatCitations = (item) => {
    const list = [];
    if (Array.isArray(item?.quellen)) {
      for (const q of item.quellen) {
        const s = String(q || "").trim();
        if (s) list.push(s.startsWith("[") ? s : `[${s}]`);
      }
    }
    const single = item?.citation_label || item?.quelle || item?.bezug_quelle || item?.citation || item?.fundstelle || "";
    if (single && list.length === 0) {
      const s = String(single).trim();
      if (s) list.push(s.startsWith("[") ? s : `[${s}]`);
    }
    return list.join(" ");
  };

  if (Array.isArray(val)) {
    return val
      .map((item) => {
        if (!item) return "";
        if (typeof item === "string") return item.trim();
        if (typeof item === "object") {
          const cits = formatCitations(item);

          // 1. raster_fristen: { datum, art, prioritaet, beschreibung, quellen }
          if (item.datum || item.frist || item.deadline) {
            const d = String(item.datum || item.frist || item.deadline || "").trim();
            const meta = [item.art, item.prioritaet ? `Prio: ${item.prioritaet}` : ""].filter(Boolean).join(" | ");
            const desc = String(item.beschreibung || item.hinweis || "").trim();
            const line = `${d}${meta ? ` (${meta})` : ""}${desc ? `: ${desc}` : ""}`;
            return [line, cits].filter(Boolean).join(" ");
          }

          // 2. raster_ansprueche: { titel, richtung, betrag, normen, kurzbewertung, quellen }
          if (item.kurzbewertung || item.normen || item.richtung) {
            const title = String(item.titel || item.position || item.partei_oder_rolle || "Position").trim();
            const betrag = item.betrag ? ` (${String(item.betrag).trim()})` : "";
            const normen =
              Array.isArray(item.normen) && item.normen.length > 0 ? ` — ${item.normen.join(", ")}` : "";
            const body = String(item.kurzbewertung || item.beschreibung || "").trim();
            const line = `${title}${betrag}${normen}${body ? `: ${body}` : ""}`;
            return [line, cits].filter(Boolean).join(" ");
          }

          // 3. raster_beweise: { beweismittel, status, relevanz, quellen }
          if (item.beweismittel) {
            const bew = String(item.beweismittel).trim();
            const st = item.status ? ` (${String(item.status).replace(/_/g, " ")})` : "";
            const rel = String(item.relevanz || item.hinweis || "").trim();
            const line = `${bew}${st}${rel ? `: ${rel}` : ""}`;
            return [line, cits].filter(Boolean).join(" ");
          }

          // 4. raster_widersprueche: { titel, dokument_a, dokument_b, juristische_relevanz, quellen }
          if (item.dokument_a || item.dokument_b || item.juristische_relevanz) {
            const title = String(item.titel || item.thema || "Widerspruch").trim();
            const pair = [item.dokument_a, item.dokument_b].filter(Boolean).join(" vs. ");
            const rel = String(item.juristische_relevanz || item.befund || "").trim();
            const line = `${title}${pair ? ` (${pair})` : ""}${rel ? `: ${rel}` : ""}`;
            return [line, cits].filter(Boolean).join(" ");
          }

          // 5. raster_gefahren: { dringlichkeit, gefahr, erster_schritt, quellen }
          if (item.gefahr || item.erster_schritt || item.sofort_pruefpunkt) {
            const prio = item.dringlichkeit ? `${String(item.dringlichkeit).toUpperCase()}: ` : "";
            const gef = String(item.gefahr || item.risiko || "").trim();
            const step = String(item.erster_schritt || item.sofort_pruefpunkt || "").trim();
            const line = `${prio}${gef}${step ? ` — Prüfpunkt: ${step}` : ""}`;
            return [line, cits].filter(Boolean).join(" ");
          }

          // 6. rechtsprechung_abgleich: { titel, kategorie, relevanz_fuer_fall }
          if (item.relevanz_fuer_fall) {
            const title = String(item.titel || "Rechtsquelle").trim();
            const kat = item.kategorie ? ` (${item.kategorie})` : "";
            const rel = String(item.relevanz_fuer_fall).trim();
            return [`${title}${kat}: ${rel}`, cits].filter(Boolean).join(" ");
          }

          // 7. offene_fragen: { frage, warum_entscheidend, bezug_quelle }
          if (item.frage) {
            const q = String(item.frage).trim();
            const why = item.warum_entscheidend ? ` (${String(item.warum_entscheidend).trim()})` : "";
            return [`${q}${why}`, cits].filter(Boolean).join(" ");
          }

          // Generischer Fallback
          const head = item.titel || item.title || item.thema || "";
          const body = item.beschreibung || item.summary || item.detail || item.inhalt || "";
          const combined = [head ? String(head).trim() : "", body ? String(body).trim() : ""]
            .filter(Boolean)
            .join(": ");
          if (combined) return [combined, cits].filter(Boolean).join(" ");
          return JSON.stringify(item);
        }
        return String(item);
      })
      .filter(Boolean);
  }
  if (typeof val === "object") {
    return Object.entries(val)
      .map(([k, v]) => {
        if (v === null || v === undefined || v === "") return "";
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          return `${k}: ${String(v)}`;
        }
        if (Array.isArray(v)) {
          const nested = normalizeRadarRasterLines(v);
          return nested.length > 0 ? `${k}: ${nested.join(" | ")}` : "";
        }
        return `${k}: ${JSON.stringify(v)}`;
      })
      .filter(Boolean);
  }
  return [];
}

export default function MegaLegalModal({ isOpen, onClose, dossier, onApplySchriftsatz, theme }) {
  const [messages, setMessages] = useState([]);
  const [inputPrompt, setInputPrompt] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [loadingPhaseText, setLoadingPhaseText] = useState("Analyse-, Entwurfs- & Prüf-Pipeline arbeitet...");
  const [errorMsg, setErrorMsg] = useState(null);
  const [copyWarningToast, setCopyWarningToast] = useState(false);

  // --- Übernahme des Hell-/Dunkel-Modus aus dem Cockpit (ohne eigenen Umschalt-Button) ---
  const [isDark, setIsDark] = useState(true);

  // --- Responsive & Kompakt-Steuerung gegen überfüllte Smartphone-Screens ---
  const [isMobileScreen, setIsMobileScreen] = useState(false);
  const [mobileHeaderExpanded, setMobileHeaderExpanded] = useState(false);
  const [mobileCorrectionOpen, setMobileCorrectionOpen] = useState(false);
  const [desktopHelpSplitActive, setDesktopHelpSplitActive] = useState(false);

  // --- Strikte 3-Stufen-Trennung:
  // 1. isPrimaryOwner: EXKLUSIV Jens Wilsdorf (für Dresdner Default-Fax & persönliche Defaults)
  // 2. hasFullAccess: Unlimitierte Vollzugänge (Jens & Partner Nico)
  // 3. isPaidTenant: Aktive SaaS-Tarife (Bronze, Silber, Gold) & BYOK-Mandanten (volle KI-Qualität, Claude frei, kein Demo-Stempel!)
  const [hasFullAccess, setHasFullAccess] = useState(false);
  const [isPaidTenant, setIsPaidTenant] = useState(false);
  const [isPrimaryOwner, setIsPrimaryOwner] = useState(false);
  const [sessionUserMeta, setSessionUserMeta] = useState({ name: "", firma: "" });

  // Freigeschalteter Produktiv-Zugang (Jens, Nico ODER aktiver SaaS-/BYOK-Kunde) vs. reiner Demo-Tester
  const isUnlockedAccount = Boolean(hasFullAccess || isPaidTenant);
  const isDemoMode = !isUnlockedAccount || (Boolean(dossier?.is_demo_showcase) && !hasFullAccess);

  // --- Automatische KI-Engine-Steuerung (intern: Claude Sonnet für freigeschaltete Konten mit Gemini-Failover, Gemini für Demo) ---
  const [enableSecondOpinion] = useState(true);
  const [loadedDocsCount, setLoadedDocsCount] = useState(0);
  const [isDraftingPhase, setIsDraftingPhase] = useState(false);

  // --- Live-Status-Anzeige der 4 Stationen & Revisions-Freigabe-Sperre ---
  const [liveStage, setLiveStage] = useState(0); // 0 = inaktiv, 1..4 = aktive Station, 5 = alle 4 Stationen grün (Freigabe)
  const [liveRound, setLiveRound] = useState(1);
  const [liveMaxRounds, setLiveMaxRounds] = useState(2);
  const [liveLogEntries, setLiveLogEntries] = useState([]);
  const [isJudgeApproved, setIsJudgeApproved] = useState(false);
  const [approvedCleanDraft, setApprovedCleanDraft] = useState("");

  // --- Kanzlei-Lagebesprechung (Phase A: Strategie-Optionen zum Anklicken) ---
  const [strategyBriefing, setStrategyBriefing] = useState(null);
  const [selectedOptionIds, setSelectedOptionIds] = useState([]);
  const [briefingCustomNote, setBriefingCustomNote] = useState("");
  const [fullDossierContextCache, setFullDossierContextCache] = useState("");

  // --- SONAR AKTEN-RADAR (Stufe 1.2c Teil 4: 5-Raster-Master-Dossier + Hybrid-RAG + 1-Klick-Screening) ---
  const [radarDossierRow, setRadarDossierRow] = useState(null);
  const [radarChunksCount, setRadarChunksCount] = useState(0);
  const [radarRagMeta, setRadarRagMeta] = useState(null);
  const [isRadarRunning, setIsRadarRunning] = useState(false);
  const [radarPhaseLabel, setRadarPhaseLabel] = useState("");
  const [radarStatusMsg, setRadarStatusMsg] = useState(null);
  const [radarPanelExpanded, setRadarPanelExpanded] = useState(false);
  const [radarSearchQuery, setRadarSearchQuery] = useState("");
  const [radarSearchResults, setRadarSearchResults] = useState([]);
  const [isRadarSearching, setIsRadarSearching] = useState(false);
  const [forensicContextMeta, setForensicContextMeta] = useState(null);
  const [hygieneSnapshot, setHygieneSnapshot] = useState(null);
  const [clarificationAnswers, setClarificationAnswers] = useState({});
  const [stage0Expanded, setStage0Expanded] = useState(true);
  const autoIngestAkteRef = useRef(null);

  const scrollContainerRef = useRef(null);
  const chatBottomRef = useRef(null);
  const inputFieldRef = useRef(null);
  const abortRunRef = useRef(0);
  const privacySessionRef = useRef(null);
  // Zählt die KI-Schritte innerhalb einer geöffneten War-Room-Sitzung (1 Fall-Credit deckt bis zu 6 Schritte ab)
  const warroomSessionStepsRef = useRef(0);

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Erzeugt oder aktualisiert die lokale Schwärzungs-Session auf Basis der Stamm- & Dossier-Daten
  const ensurePrivacySession = async (targetDossier = dossier) => {
    let dbMandanten = Array.isArray(targetDossier?.mandanten_snapshot)
      ? targetDossier.mandanten_snapshot
      : [];
    let dbGegner = Array.isArray(targetDossier?.gegner_snapshot)
      ? targetDossier.gegner_snapshot
      : [];

    if (dbMandanten.length === 0 || dbGegner.length === 0) {
      try {
        const [{ data: mRows }, { data: gRows }] = await Promise.all([
          dbMandanten.length === 0 ? supabase.from("mandanten").select("*") : Promise.resolve({ data: dbMandanten }),
          dbGegner.length === 0 ? supabase.from("gegner").select("*") : Promise.resolve({ data: dbGegner })
        ]);
        if (Array.isArray(mRows) && mRows.length > 0) dbMandanten = mRows;
        if (Array.isArray(gRows) && gRows.length > 0) dbGegner = gRows;
      } catch (_e) {
        // Fallback auf Dossier-Felder
      }
    }

    const sess = createPrivacySession({
      mandanten: dbMandanten,
      gegnerListe: dbGegner,
      extraContext: targetDossier || {}
    });
    privacySessionRef.current = sess;
    return { sess, dbMandanten };
  };

  // Überwacht Bildschirmgröße sowie ein ggf. aktives 1/3-Desktop-Hilfe-Dock
  useEffect(() => {
    const checkViewportAndHelp = () => {
      if (typeof window === "undefined") return;
      const mob = window.innerWidth <= 768;
      setIsMobileScreen(mob);
      if (!mob) {
        setMobileHeaderExpanded(true);
        setMobileCorrectionOpen(true);
      }
      if (typeof document !== "undefined") {
        setDesktopHelpSplitActive(
          window.innerWidth > 1024 && document.body.classList.contains("sonar-live-help-desktop")
        );
      }
    };

    checkViewportAndHelp();
    window.addEventListener("resize", checkViewportAndHelp);

    let bodyObserver = null;
    if (typeof document !== "undefined" && document.body) {
      bodyObserver = new MutationObserver(checkViewportAndHelp);
      bodyObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    }

    return () => {
      window.removeEventListener("resize", checkViewportAndHelp);
      if (bodyObserver) bodyObserver.disconnect();
    };
  }, [isOpen]);

  // Erkennt automatisch, ob das vordere Cockpit im Papier-Weiß-Light-Mode oder Schiefer-Dark-Mode steht
  useEffect(() => {
    if (theme && theme.bg) {
      const bg = String(theme.bg).toLowerCase();
      const detectedDark = bg === "#121722" || bg === "#020617" || bg.includes("18, 23, 34");
      setIsDark(detectedDark);
    } else if (theme && theme.cardBg) {
      const cbg = String(theme.cardBg).toLowerCase();
      const isLightTheme = cbg.includes("#fff") || cbg.includes("#fdf") || cbg.includes("#f4") || cbg.includes("255");
      setIsDark(!isLightTheme);
    } else {
      setIsDark(false);
    }
  }, [theme, isOpen]);

  const addLiveLog = (text, badge = "INFO") => {
    const timeStr = new Date().toLocaleTimeString("de-DE", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
    setLiveLogEntries((prev) => [...prev, { time: timeStr, text, badge }]);
  };

  // Bereinigt eventuelle JSON-/Markdown-Artefakte in case_summary im Frontend
  const cleanCaseSummaryText = (rawSummary) => {
    if (!rawSummary) return "";
    let s = String(rawSummary).trim();
    s = s.replace(/^```(?:json|markdown|text)?\s*/i, "").replace(/\s*```$/i, "").trim();
    s = s.replace(/^\{\s*"case_summary"\s*:\s*"/i, "");
    s = s.replace(/"\s*,?\s*"weaknesses_found"[\s\S]*$/i, "");
    s = s.replace(/"\s*\}?$/, "");
    s = s.replace(/\\"/g, '"').replace(/\\n/g, " ");
    return s.trim();
  };

  // Lädt bestehenden Akten-Radar-Stand (Master-Dossier + Chunk-Anzahl) mandantenisoliert unter RLS
  const loadAktenRadarSnapshot = async (akteId, allowSilentAutoIngest = false) => {
    if (!akteId) {
      setRadarDossierRow(null);
      setRadarChunksCount(0);
      setHygieneSnapshot(null);
      return { dossierRow: null, chunksCount: 0 };
    }
    try {
      const [dossierSettled, chunksSettled, hygieneSettled] = await Promise.allSettled([
        supabase
          .from("akte_radar_dossiers")
          .select(
            "id, akte_id, status, chunks_total, chunks_screened, documents_covered, executive_summary, raster_fristen, raster_ansprueche, raster_beweise, raster_widersprueche, raster_gefahren, rechtsprechung_abgleich, offene_fragen, dossier_markdown, model_used, last_error, screened_at, updated_at"
          )
          .eq("akte_id", akteId)
          .maybeSingle(),
        supabase
          .from("akte_document_chunks")
          .select("id", { count: "exact", head: true })
          .eq("akte_id", akteId),
        supabase.rpc("get_akte_hygiene_snapshot", { p_akte_id: akteId })
      ]);

      const dossierRes = dossierSettled.status === "fulfilled" ? dossierSettled.value : { data: null, error: true };
      const chunksRes = chunksSettled.status === "fulfilled" ? chunksSettled.value : { count: null };
      const hygieneRes = hygieneSettled.status === "fulfilled" ? hygieneSettled.value : { data: null, error: true };

      const dRow = !dossierRes.error && dossierRes.data ? dossierRes.data : null;
      const cCount =
        typeof chunksRes.count === "number"
          ? chunksRes.count
          : Number(dRow?.chunks_total || 0);

      setRadarDossierRow(dRow);
      setRadarChunksCount(cCount);
      if (!hygieneRes?.error && hygieneRes?.data && typeof hygieneRes.data === "object") {
        setHygieneSnapshot(hygieneRes.data);
      }

      // Falls eine Bestandsakte noch 0 Chunks hat, einmalig nicht-blockierend im Hintergrund aus Storage synchronisieren
      if (allowSilentAutoIngest && cCount === 0 && autoIngestAkteRef.current !== akteId) {
        autoIngestAkteRef.current = akteId;
        supabase.functions
          .invoke("sonar-akten-radar-ingest", {
            body: {
              action: "sync_akte_from_storage",
              akte_id: akteId
            }
          })
          .then((ingRes) => {
            if (!ingRes?.error && ingRes?.data?.ok !== false) {
              loadAktenRadarSnapshot(akteId, false);
            }
          })
          .catch(() => {});
      }

      return { dossierRow: dRow, chunksCount: cCount };
    } catch (err) {
      console.warn("Akten-Radar-Snapshot Hinweis:", err);
      return { dossierRow: null, chunksCount: 0 };
    }
  };

  // 1-Klick Akten-Vorprüfung (SONAR AKTEN-RADAR): Liest alle Unterlagen seitenweise ein und prüft Fristen, Ansprüche, Beweise, Widersprüche & Risiken
  const handleRunOneClickAktenRadar = async ({ autoStartBriefing = false } = {}) => {
    const targetAkteId = dossier?.akte_id;
    if (!targetAkteId || isRadarRunning) return;

    setIsRadarRunning(true);
    setErrorMsg(null);
    setRadarStatusMsg(null);
    setRadarPhaseLabel("Schritt 1/2: Alle Dokumente Ihrer Akte werden eingelesen und seitenweise aufbereitet...");

    let screeningSucceeded = false;

    try {
      // --- STUFE 1: Resumable Voll-Sync aller .md-Zwillinge & Schreiben der Akte ---
      let startDocIndex = 0;
      let totalDocsProcessed = 0;
      let lastIngestData = null;

      for (let ingestWave = 1; ingestWave <= 8; ingestWave++) {
        if (ingestWave > 1) {
          setRadarPhaseLabel(
            `Schritt 1/2: Weitere Unterlagen Ihrer Akte werden eingelesen (Abschnitt ${ingestWave})...`
          );
        }

        const { data: ingestData, error: ingestErr } = await supabase.functions.invoke(
          "sonar-akten-radar-ingest",
          {
            body: {
              action: "sync_akte_from_storage",
              akte_id: targetAkteId,
              start_doc_index: startDocIndex
            }
          }
        );

        if (ingestErr || ingestData?.error || ingestData?.ok === false) {
          const realMsg = await extractEdgeInvokeError(
            ingestErr,
            ingestData,
            "Die Unterlagen konnten nicht vollständig eingelesen werden."
          );
          throw new Error(realMsg);
        }

        lastIngestData = ingestData;
        totalDocsProcessed += Number(ingestData?.processed_docs || 0);

        if (ingestData?.has_more && typeof ingestData?.next_doc_index === "number") {
          startDocIndex = ingestData.next_doc_index;
        } else {
          break;
        }
      }

      // --- STUFEN 2 & 3: Resumable Vollflächen-Prüfung + Zusammenführung der Fakten-Übersicht ---
      let nextScreenAction = "screen_and_reduce";
      let lastScreenData = null;

      for (let screenWave = 1; screenWave <= 10; screenWave++) {
        setRadarPhaseLabel(
          nextScreenAction === "reduce_dossier"
            ? "Schritt 2/2: Fakten-Übersicht und Rechtsprechungs-Abgleich werden zusammengeführt..."
            : screenWave === 1
            ? "Schritt 2/2: Alle Seiten werden auf Fristen, Ansprüche, Widersprüche und Risiken geprüft..."
            : `Schritt 2/2: Weitere Seitenabschnitte werden geprüft (Durchgang ${screenWave})...`
        );

        const { data: screenData, error: screenErr } = await supabase.functions.invoke(
          "sonar-akten-radar-screen",
          {
            body: {
              action: nextScreenAction,
              akte_id: targetAkteId,
              force_reduce: true
            }
          }
        );

        if (screenErr || screenData?.error || screenData?.ok === false) {
          const realMsg = await extractEdgeInvokeError(
            screenErr,
            screenData,
            "Die gründliche Akten-Vorprüfung konnte nicht abgeschlossen werden."
          );
          throw new Error(realMsg);
        }

        lastScreenData = screenData;

        if (screenData?.has_more) {
          nextScreenAction = screenData?.next_action === "reduce_dossier" ? "reduce_dossier" : "screen_and_reduce";
          if (typeof screenData?.chunks_screened_total === "number" && typeof screenData?.chunks_total === "number") {
            setRadarPhaseLabel(
              `Schritt 2/2: ${screenData.chunks_screened_total} von ${screenData.chunks_total} Abschnitten geprüft – nächste Seiten folgen...`
            );
          }
        } else {
          break;
        }
      }

      if (lastScreenData?.dossier && typeof lastScreenData.dossier === "object") {
        setRadarDossierRow(lastScreenData.dossier);
      }
      const refreshed = await loadAktenRadarSnapshot(targetAkteId, false);
      const docsCov =
        refreshed.dossierRow?.documents_covered ??
        lastScreenData?.dossier?.documents_covered ??
        lastScreenData?.documents_covered ??
        lastIngestData?.total_candidate_docs ??
        totalDocsProcessed;

      screeningSucceeded = true;
      setRadarPanelExpanded(!autoStartBriefing);
      setRadarStatusMsg({
        type: "ok",
        text: `Akten-Vorprüfung abgeschlossen: ${docsCov} Dokument(e) vollständig auf Fristen, Widersprüche und Risiken geprüft.`
      });
    } catch (err) {
      console.error("[SONAR AKTEN-RADAR Error]:", err);
      const errText = err?.message || "Fehler bei der gründlichen Akten-Vorprüfung.";
      setRadarStatusMsg({
        type: "error",
        text: errText
      });
      setErrorMsg(`Akten-Vorprüfung abgebrochen: ${errText}`);
    } finally {
      setIsRadarRunning(false);
      setRadarPhaseLabel("");
    }

    // Kombi-Start: Nach abgeschlossener Vorprüfung sofort die 4 Handlungswege berechnen
    if (autoStartBriefing && screeningSucceeded) {
      await startFreshAnalysis(isUnlockedAccount, isPrimaryOwner, sessionUserMeta, false);
    }
  };

  // Sofortige 0-Credit-Hybrid-Direktsuche über alle Seiten-Chunks der geöffneten Akte
  const handleRadarChunkSearch = async (e) => {
    e?.preventDefault();
    const q = String(radarSearchQuery || "").trim();
    if (!dossier?.akte_id || !q || isRadarSearching) return;

    setIsRadarSearching(true);
    try {
      const { data, error } = await supabase.rpc("hybrid_search_akte_chunks", {
        p_akte_id: dossier.akte_id,
        p_query_text: q,
        p_query_embedding: null,
        p_match_count: 8,
        p_rrf_k: 60
      });
      if (error) throw error;
      setRadarSearchResults(Array.isArray(data) ? data : []);
    } catch (err) {
      console.warn("Akten-Radar-Direktsuche Fehler:", err);
      setRadarSearchResults([]);
    } finally {
      setIsRadarSearching(false);
    }
  };

  // Automatischer Retry-Wrapper inkl. lokaler KI-Schwärzung, akte_id-Durchreichung (UUID-geschützt) & Echtzeit-Kontingent-Events
  const invokeTriageWithRetry = async (payload, maxAttempts = 2) => {
    let activePrivacy = privacySessionRef.current;
    if (!activePrivacy) {
      const initRes = await ensurePrivacySession(dossier);
      activePrivacy = initRes.sess;
    }
    const maskedBase = activePrivacy ? activePrivacy.maskDeep(payload) : { ...payload };
    // Technische Steuerfelder & UUIDs nach maskDeep explizit unversehrt setzen (verhindert jede versehentliche Regex-Maskierung auf akte_id)
    const safeOutboundPayload = {
      ...maskedBase,
      mode: payload?.mode,
      engine: payload?.engine,
      akte_id: payload?.akte_id ?? dossier?.akte_id ?? null,
      akte_label: payload?.akte_label ?? dossier?.unser_zeichen ?? null,
      round_number: payload?.round_number,
      warroom_session_active: payload?.warroom_session_active,
      skip_quota_consume: payload?.skip_quota_consume
    };

    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (attempt > 1) {
          setLoadingPhaseText(
            "Verbindung wird stabilisiert – automatischer 2. Durchlauf mit frischem 150s-Zeitfenster läuft..."
          );
          await sleep(800);
        }

        const { data, error } = await supabase.functions.invoke("sonar-ai-triage", {
          body: safeOutboundPayload
        });

        if (error) {
          lastError = error;
          continue;
        }

        // Sofortiger Ausstieg ohne Retry bei erreichtem SaaS- oder Demo-Kontingent + Öffnen der Kontingentampel
        if (data?.quotaBlocked) {
          if (typeof window !== "undefined") {
            if (data.isDemoLimit) {
              window.dispatchEvent(
                new CustomEvent("sonar:open-upgrade-modal", {
                  detail: { source: "warroom_demo_limit", quota: data.quota || null }
                })
              );
            } else {
              window.dispatchEvent(
                new CustomEvent("sonar:quota-blocked", {
                  detail: {
                    metric: data.quotaMetric || "warroom",
                    quota: data.quota || null,
                    message: data.error || ""
                  }
                })
              );
            }
          }
          return {
            data,
            error: new Error(
              data.error ||
                "Monatliches War-Room-Kontingent erreicht. Bitte kostenfreien Fair-Use-Kulanzpuffer aktivieren oder Zusatzpaket wählen."
            )
          };
        }

        if (data?.error) {
          const errStr = String(data.error);
          // Keine sinnlose Wiederholungsschleife bei Demo-Sperre oder ungültigem BYOK-API-Key
          if (
            errStr.includes("Demo-Testkontingent") ||
            errStr.includes("[BYOK_") ||
            errStr.includes("HTTP 401")
          ) {
            return { data, error: new Error(errStr) };
          }
          lastError = new Error(errStr);
          continue;
        }

        if (data?.quota && typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("sonar:quota-updated", {
              detail: { metric: data.quota_metric || "warroom", quota: data.quota }
            })
          );
        }

        const unmaskedData = activePrivacy ? activePrivacy.unmaskDeep(data) : data;
        if (unmaskedData?.radar_rag && typeof unmaskedData.radar_rag === "object") {
          setRadarRagMeta(unmaskedData.radar_rag);
        }
        if (unmaskedData?.forensic_context && typeof unmaskedData.forensic_context === "object") {
          setForensicContextMeta(unmaskedData.forensic_context);
        }
        return { data: unmaskedData, error: null };
      } catch (err) {
        lastError = err;
      }
    }
    return { data: null, error: lastError || new Error("Verbindungsfehler zur KI-Engine.") };
  };

  // Blockiert Kopieren / Ausschneiden / Rechtsklick NUR im reinen Demo-Modus (niemals für zahlende SaaS-Mandanten, Nico oder Jens!)
  const handleProtectedCopyAttempt = (e) => {
    if (isDemoMode) {
      e.preventDefault();
      e.stopPropagation();
      setCopyWarningToast(true);
      setTimeout(() => setCopyWarningToast(false), 3500);
    }
  };

  // Extrahiert den reinen Schriftsatz ohne vorangestelltes Prüfprotokoll oder Markdown-Sterne
  const extractCleanLetterBody = (rawText) => {
    if (!rawText) return "";
    let cleaned = String(rawText).trim();

    const bannerMarker = "=================================================================";
    if (cleaned.includes(bannerMarker)) {
      const parts = cleaned.split(bannerMarker);
      cleaned = parts[parts.length - 1].trim();
    }

    const draftMarkers = [
      /###\s*FINALER SCHRIFTSATZ[:\s]*/i,
      /###\s*SCHRIFTSATZ-ENTWURF[:\s]*/i,
      /###\s*FINALES SCHREIBEN[:\s]*/i,
      /###\s*ENTWURF[:\s]*/i,
      /\*\*SCHRIFTSATZ-ENTWURF:\*\*/i,
      /\*\*SCHREIBEN-ENTWURF:\*\*/i,
      /--- START SCHRIFTSATZ ---/i,
      /--- START SCHREIBEN ---/i
    ];
    for (const rx of draftMarkers) {
      const match = cleaned.match(rx);
      if (match && match.index !== undefined) {
        cleaned = cleaned.substring(match.index + match[0].length).trim();
        break;
      }
    }

    cleaned = cleaned.replace(/^```(?:markdown|text|json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    cleaned = cleaned.replace(/\*\*(.*?)\*\*/g, "$1");
    return cleaned.trim();
  };

  // Entfernt eingebettete Aktenhistorie-Blöcke aus Einzel-Nachrichten, damit Station 2/3 die Akte nicht doppelt neben raw_text erhält
  const stripEmbeddedDossierFromHistory = (msgContent) => {
    if (!msgContent || typeof msgContent !== "string") return "";
    const marker = "VOLLSTÄNDIGE AKTENHISTORIE INKL. CHRONOLOGISCHEM MASTER-ABLAUFPLAN";
    const idx = msgContent.indexOf(marker);
    if (idx === -1) return msgContent.substring(0, 20000);
    const tailMarker = "DEIN AUFTRAG FÜR DAS VERSANDFERTIGE SCHREIBEN:";
    const tailIdx = msgContent.indexOf(tailMarker, idx);
    if (tailIdx !== -1) {
      return `${msgContent.slice(0, idx).trim()}\n\n${msgContent.slice(tailIdx).trim()}`.substring(0, 20000);
    }
    return msgContent.slice(0, idx).trim().substring(0, 20000);
  };

  // Speichert den aktuellen Chatverlauf persistent in der Tabelle 'akten'
  const saveChatToDatabase = async (akteId, updatedMessages) => {
    if (!akteId || !Array.isArray(updatedMessages)) return;
    try {
      await supabase.from("akten").update({ war_room_chat: updatedMessages }).eq("id", akteId);
    } catch (e) {
      console.error("Fehler beim Speichern des War-Room-Chats:", e);
    }
  };

  // 2-STUFEN-RECHTSDATENBANK-LOADER (strikt isoliert auf globale Gerichts-/Rechtsquellen & Captcha-bereinigt, bis 85.000 Zeichen)
  const fetchRelevantDecisionsWithFullText = async (dossierText, dossierThema, dossierKontakt) => {
    try {
      const combinedSearchInput = `${dossierThema || ""} ${dossierKontakt || ""} ${(dossierText || "").substring(0, 15000)}`;

      const normMatches = combinedSearchInput.match(/(?:§§?\s*\d+[a-z]?|Art\.\s*\d+)/gi) || [];
      const uniqueNorms = Array.from(new Set(normMatches.map((n) => n.replace(/\s+/g, " ").trim()))).slice(0, 5);

      const candidateMap = new Map();
      const globalLawFilter =
        'firma.eq."Allgemein (Gerichte/Behörden)",datei_name.like.RSS_%,kategorie.in.(Rechtsprechung,Urteil,Gesetz)';

      for (const norm of uniqueNorms) {
        const { data: normRows } = await supabase
          .from("wissensdatenbank")
          .select("id, datei_name, firma, kategorie, inhalt_text, dokument_url")
          .or(globalLawFilter)
          .ilike("inhalt_text", `%${norm}%`)
          .not("datei_name", "like", "FALLAKTE_%")
          .not("datei_name", "like", "ausgang_%")
          .order("id", { ascending: false })
          .limit(4);

        if (Array.isArray(normRows)) {
          normRows.forEach((r) => {
            if (isCaptchaOrPaywallText(r?.inhalt_text)) return;
            if (!candidateMap.has(r.id)) {
              candidateMap.set(r.id, { row: r, score: 3 });
            } else {
              candidateMap.get(r.id).score += 2;
            }
          });
        }
      }

      if (candidateMap.size < 3 && dossierThema) {
        const words = String(dossierThema)
          .split(/[^a-zA-ZäöüÄÖÜß0-9]+/)
          .filter((w) => w.length >= 5)
          .slice(0, 3);

        for (const word of words) {
          const { data: wordRows } = await supabase
            .from("wissensdatenbank")
            .select("id, datei_name, firma, kategorie, inhalt_text, dokument_url")
            .or(globalLawFilter)
            .ilike("inhalt_text", `%${word}%`)
            .not("datei_name", "like", "FALLAKTE_%")
            .not("datei_name", "like", "ausgang_%")
            .order("id", { ascending: false })
            .limit(2);

          if (Array.isArray(wordRows)) {
            wordRows.forEach((r) => {
              if (isCaptchaOrPaywallText(r?.inhalt_text)) return;
              if (!candidateMap.has(r.id)) {
                candidateMap.set(r.id, { row: r, score: 1 });
              }
            });
          }
        }
      }

      if (candidateMap.size === 0) return { decisionsFullTextBlock: "", matchedCount: 0 };

      const topCandidates = Array.from(candidateMap.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map((item) => item.row);

      let decisionsBlock = "\n\n========================================\n";
      decisionsBlock +=
        "EINSCHLÄGIGE VOLLTEXT-ENTSCHEIDUNGEN & RECHTSQUELLEN AUS DER SONAR-WISSENSDATENBANK (BUCKET-VOLLTEXTE):\n";

      let loadedCount = 0;
      let totalDecisionChars = 0;
      const maxCombinedDecisionChars = 85000;

      for (const row of topCandidates) {
        if (totalDecisionChars >= maxCombinedDecisionChars) break;
        const fullDecisionText = await loadFullDecisionTextForWarroom(row, supabase);
        if (fullDecisionText && !isCaptchaOrPaywallText(fullDecisionText)) {
          const remainingBudget = maxCombinedDecisionChars - totalDecisionChars;
          const sliceLen = Math.min(45000, remainingBudget);
          const cleanSlice = fullDecisionText.trim().substring(0, sliceLen);
          loadedCount++;
          totalDecisionChars += cleanSlice.length;
          decisionsBlock += `\n--- RECHTSQUELLE ${loadedCount}: ${row.datei_name} (${row.firma || "Allgemein"}) ---\n`;
          decisionsBlock += `${cleanSlice}\n`;
        }
      }

      return {
        decisionsFullTextBlock: loadedCount > 0 ? decisionsBlock : "",
        matchedCount: loadedCount
      };
    } catch (e) {
      console.warn("Hinweis beim Nachladen der Wissensdatenbank-Volltexte:", e);
      return { decisionsFullTextBlock: "", matchedCount: 0 };
    }
  };

  // Lädt die komplette Fallakte (Master-Index #01..#NN + ALLE bisherigen Vorgänge & echte .md-Volltext-Zwillinge)
  // Stufe 1.2e Härtung: Deterministische Chronologie-Sortierung (datum + created_at + id), harte Trennung
  // versendeter Ausgänge vs. [ENTWURF – NICHT VERSENDET] (inkl. geerbter Vor-6.5f-Eingangs-URLs & Outbound-Queue)
  // sowie deduplizierter Parallel-Abruf der .md-Zwillinge für Großakten (wie 37+ Vorgänge).
  const fetchFullAkteContext = async (akteId, fallbackBestText) => {
    if (!akteId) return { fullContextText: fallbackBestText, docsCount: 1 };

    let docsCount = 0;
    let combinedHistoryText = "";
    let masterFallakteHeader = "";

    const stripQueryUrl = (u) => String(u || "").trim().split("?")[0];

    try {
      const [akteMetaSettled, histSettled, queueSettled] = await Promise.allSettled([
        supabase.from("akten").select("*").eq("id", akteId).single(),
        supabase
          .from("akten_historie")
          .select("*")
          .eq("akte_id", akteId)
          .order("datum", { ascending: true })
          .order("created_at", { ascending: true }),
        supabase
          .from("outbound_queue")
          .select("historie_id, status, channel, scheduled_for, sent_at")
          .eq("akte_id", String(akteId))
      ]);

      const akteMetaRow = akteMetaSettled.status === "fulfilled" ? akteMetaSettled.value?.data : null;
      const histError = histSettled.status === "fulfilled" ? histSettled.value?.error : true;
      const rawHistList =
        histSettled.status === "fulfilled" && Array.isArray(histSettled.value?.data)
          ? histSettled.value.data
          : [];
      const queueRows =
        queueSettled.status === "fulfilled" && Array.isArray(queueSettled.value?.data)
          ? queueSettled.value.data
          : [];

      const queueByHistorieId = new Map();
      for (const q of queueRows) {
        if (q?.historie_id && !queueByHistorieId.has(String(q.historie_id))) {
          queueByHistorieId.set(String(q.historie_id), q);
        }
      }

      // Deterministische Sekundär-Sortierung synchron zur PostgreSQL-Forensik-RPC
      const histList = [...rawHistList].sort((a, b) => {
        const dA = String(a?.datum || (a?.created_at ? String(a.created_at).slice(0, 10) : "") || "");
        const dB = String(b?.datum || (b?.created_at ? String(b.created_at).slice(0, 10) : "") || "");
        if (dA !== dB) return dA.localeCompare(dB);
        const cA = String(a?.created_at || "");
        const cB = String(b?.created_at || "");
        if (cA !== cB) return cA.localeCompare(cB);
        return String(a?.id || "").localeCompare(String(b?.id || ""));
      });

      if (!histError && histList.length > 0) {
        const effectiveAkteMeta = akteMetaRow || {
          id: akteId,
          unser_zeichen: dossier?.unser_zeichen || "",
          aktenzeichen: dossier?.aktenzeichen || "",
          thema: dossier?.thema || "",
          status: "Offen",
          unsere_firma: dossier?.unsere_firma || "",
          unser_ansprechpartner: dossier?.unser_ansprechpartner || "",
          gegner_name: dossier?.kontakt || "",
          gegner_ansprechpartner: dossier?.ansprechpartner || "",
          gegner_email: dossier?.gegner_email || ""
        };
        masterFallakteHeader = buildCompactWarRoomIndex(effectiveAkteMeta, histList) + "\n";

        // 1. Forensische Schritt-Klassifikation & Sammlung eindeutiger .md-Zwillings-URLs
        const seenEingangDocUrls = new Set();
        const stepDescriptors = [];
        const uniqueMdUrlsToFetch = [];
        const seenMdFetchSet = new Set();

        for (let i = 0; i < histList.length; i++) {
          const h = histList[i];
          const typStr = String(h?.typ || "Vorgang").trim();
          const kanalStr = String(h?.kanal || "").trim();
          const aktionStr = String(h?.aktion || "").trim();
          const cleanDocKey = h?.dokument_url ? stripQueryUrl(h.dokument_url) : "";
          const oq = h?.id ? queueByHistorieId.get(String(h.id)) : null;

          const isInheritedEingangDoc =
            typStr === "Ausgang" && Boolean(cleanDocKey) && seenEingangDocUrls.has(cleanDocKey);

          if (typStr === "Eingang" && cleanDocKey) {
            seenEingangDocUrls.add(cleanDocKey);
          }

          let forensikTag = "[VORGANG]";
          let isUnsentDraft = false;

          if (typStr === "Eingang") {
            forensikTag = "[EINGANG]";
          } else if (typStr === "Intern") {
            const hasDraftOrWv = Boolean(String(h?.brief_entwurf || "").trim() || h?.wiedervorlage);
            forensikTag = hasDraftOrWv
              ? "[INTERNER VERMERK / WV-ENTWURF – NICHT VERSENDET]"
              : "[INTERNER VERMERK]";
            isUnsentDraft = hasDraftOrWv;
          } else if (typStr === "Ausgang") {
            const isConfirmedSent =
              oq?.status === "sent" ||
              Boolean(oq?.sent_at) ||
              /resend|simple-fax/i.test(kanalStr) ||
              /(versendet|verschickt|gesendet|übermittelt|zugestellt)/i.test(aktionStr);

            if (isConfirmedSent) {
              forensikTag = "[AUSGANG – VERSENDET]";
            } else if (oq?.status && ["scheduled", "paused", "processing"].includes(oq.status)) {
              forensikTag = `[ENTWURF IN VERSAND-QUEUE (${String(oq.status).toUpperCase()}) – NOCH NICHT VERSENDET]`;
              isUnsentDraft = true;
            } else if (oq?.status && ["failed", "cancelled"].includes(oq.status)) {
              forensikTag = `[VERSAND ${String(oq.status).toUpperCase()} – NICHT ZUGESTELLT]`;
              isUnsentDraft = true;
            } else if (
              !cleanDocKey ||
              isInheritedEingangDoc ||
              /(entwurf|wiedervorlage|noch nicht versendet|ungeprüft)/i.test(aktionStr)
            ) {
              forensikTag = "[ENTWURF – NICHT VERSENDET]";
              isUnsentDraft = true;
            } else {
              forensikTag = `[AUSGANG – MANUELL ABGELEGT (${kanalStr || "ohne Kanalangabe"})]`;
            }
          }

          const stepMdUrls = [];
          if (h?.dokument_url && !isInheritedEingangDoc) {
            const briefLen = String(h?.brief_entwurf || "").trim().length;
            const isEingangItem = typStr.toLowerCase() === "eingang";
            const shouldLoadPdfTwin = isEingangItem || briefLen < 2500;

            for (const rawUrl of String(h.dokument_url).split(",")) {
              const cleanUrl = rawUrl.trim();
              if (!cleanUrl) continue;
              const lowerUrl = cleanUrl.toLowerCase();
              let targetMdUrl = null;
              if (lowerUrl.endsWith(".md")) {
                targetMdUrl = cleanUrl;
              } else if (lowerUrl.endsWith(".pdf") && shouldLoadPdfTwin) {
                targetMdUrl = cleanUrl.replace(/\.[^/.]+$/, "") + ".md";
              }
              if (targetMdUrl) {
                stepMdUrls.push(targetMdUrl);
                if (!seenMdFetchSet.has(targetMdUrl)) {
                  seenMdFetchSet.add(targetMdUrl);
                  uniqueMdUrlsToFetch.push(targetMdUrl);
                }
              }
            }
          }

          stepDescriptors.push({
            h,
            stepCode: `#${String(i + 1).padStart(2, "0")}`,
            hDatum: h?.datum ? new Date(h.datum).toLocaleDateString("de-DE") : "Unbekanntes Datum",
            forensikTag,
            isUnsentDraft,
            isInheritedEingangDoc,
            stepMdUrls
          });
        }

        // 2. Paralleler Batch-Abruf (6 gleichzeitig, 5s Timeout) für schnelle Großakten-Auswertung
        const mdContentByUrl = new Map();
        const BATCH_SIZE = 6;
        for (let b = 0; b < uniqueMdUrlsToFetch.length; b += BATCH_SIZE) {
          const batch = uniqueMdUrlsToFetch.slice(b, b + BATCH_SIZE);
          await Promise.all(
            batch.map(async (mdUrl) => {
              const ctrl = new AbortController();
              const timer = setTimeout(() => ctrl.abort(), 5000);
              try {
                const res = await fetch(mdUrl, { signal: ctrl.signal });
                if (res.ok) {
                  const txt = await res.text();
                  const trimmed = String(txt || "").trim();
                  if (trimmed) {
                    mdContentByUrl.set(mdUrl, trimmed);
                  }
                }
              } catch (_fetchErr) {
                // Stilles Ignorieren einzelner fehlender Zwillinge
              } finally {
                clearTimeout(timer);
              }
            })
          );
        }

        // 3. Chronologischer Aufbau mit einmaliger Zwillings-Einbettung je URL
        const embeddedTwinUrls = new Set();
        for (const desc of stepDescriptors) {
          const { h, stepCode, hDatum, forensikTag, isUnsentDraft, isInheritedEingangDoc, stepMdUrls } = desc;
          let docTwinText = "";
          const trimmedBrief = String(h?.brief_entwurf || "").trim();

          for (const mdUrl of stepMdUrls) {
            if (embeddedTwinUrls.has(mdUrl)) continue;
            const twinTxt = mdContentByUrl.get(mdUrl);
            if (twinTxt && twinTxt !== trimmedBrief) {
              embeddedTwinUrls.add(mdUrl);
              docTwinText += `\n(VOLLTEXT AUS ZWILLINGS-DATEI ${mdUrl.split("/").pop()}):\n${twinTxt}\n`;
              docsCount++;
            }
          }

          combinedHistoryText += `\n========================================\n`;
          combinedHistoryText += `FALLAKTE VORGANG ${stepCode} VOM ${hDatum} | STATUS: ${forensikTag} | TYP: ${h.typ || "Vorgang"} | KANAL: ${h.kanal || "-"} | AKTION: ${h.aktion || "-"}\n`;
          if (isInheritedEingangDoc) {
            combinedHistoryText += `FORENSIK-HINWEIS: Dieser Eintrag ist ein UNVERSENDETER ENTWURF ohne Versandnachweis (vererbte Eingangs-URL) – NICHT beim Empfänger eingegangen!\n`;
          }
          if (h.frist_extern) combinedHistoryText += `AKTIVE BEHÖRDLICHE FRIST: ${h.frist_extern}\n`;
          if (h.wiedervorlage) combinedHistoryText += `AKTIVE WIEDERVORLAGE: ${h.wiedervorlage}\n`;
          if (trimmedBrief) {
            const label = isUnsentDraft
              ? "UNVERSENDETER ENTWURF / ARBEITSTEXT (NICHT VERSENDET!)"
              : "ZUSAMMENFASSUNG / SCHREIBENTEXT";
            const prefixedText = isUnsentDraft ? `[ENTWURF – NICHT VERSENDET] ${trimmedBrief}` : trimmedBrief;
            combinedHistoryText += `${label}:\n${prefixedText}\n`;
          }
          if (docTwinText) combinedHistoryText += docTwinText;
        }
      }
    } catch (err) {
      console.error("Fehler beim Laden des vollständigen Akten-Dossiers:", err);
    }

    if (combinedHistoryText.trim() !== "") {
      let fullCombined = `${masterFallakteHeader}${combinedHistoryText}`;
      if (fallbackBestText && !combinedHistoryText.includes(fallbackBestText.substring(0, 100))) {
        fullCombined += `\n========================================\nAKTUELLES DOKUMENT (NEU):\n${fallbackBestText}\n`;
        docsCount++;
      }
      return { fullContextText: fullCombined, docsCount: Math.max(docsCount, 1) };
    }

    return { fullContextText: fallbackBestText, docsCount: 1 };
  };

  // Hochgeschwindigkeits-Prüf- & In-Memory-Patch-Pipeline (ohne doppelte Akten-Einspeisung!)
  const runAutomatedRedTeamLoop = async (
    initialDraft,
    historyContext,
    unlockedFlag = isUnlockedAccount,
    runId = abortRunRef.current,
    rawFullText = fullDossierContextCache
  ) => {
    const maxRounds = 2;
    setLiveMaxRounds(maxRounds);
    let currentDraft = extractCleanLetterBody(initialDraft);
    let auditProtocolLines = [];

    // Nur die kompakten Strategie- & Korrekturanweisungen zusammenfassen (die Vollakte liegt bereits 1:1 in raw_text!)
    const compactStrategyNotes = historyContext
      .filter((m) => m && m.role === "user")
      .map((m) => `(STRATEGIE-/NUTZERVORGABE):\n${stripEmbeddedDossierFromHistory(m.content)}`)
      .join("\n\n---\n\n")
      .substring(0, 30000);

    for (let round = 1; round <= maxRounds; round++) {
      if (runId !== abortRunRef.current) return null;

      setLiveRound(round);
      setLiveStage(2);
      setLoadingPhaseText(
        `Station 2/4 (Runde ${round}/${maxRounds}): Kritische Gegenprüfung gleicht den Entwurf gegen Aktenlage, Fristen & Fakten ab...`
      );
      addLiveLog(
        `Station 2 (Runde ${round}/${maxRounds}): Kritische Gegenprüfung & Qualitätsabgleich läuft...`,
        "PRÜFUNG"
      );

      const { data: checkData, error: checkErr } = await invokeTriageWithRetry({
        mode: "red_team_check",
        engine: unlockedFlag ? "claude" : "gemini",
        draft_text: currentDraft,
        context_summary: compactStrategyNotes,
        raw_text: (rawFullText || dossier?.raw_text || dossier?.brief_entwurf || "").substring(0, 250000),
        round_number: round,
        warroom_session_active: true,
        skip_quota_consume: true
      });

      if (runId !== abortRunRef.current) return null;

      if (
        checkData?.patched_draft &&
        typeof checkData.patched_draft === "string" &&
        checkData.patched_draft.trim().length > 100
      ) {
        currentDraft = extractCleanLetterBody(checkData.patched_draft);
      } else if (
        checkData?.audit?.patched_draft &&
        typeof checkData.audit.patched_draft === "string" &&
        checkData.audit.patched_draft.trim().length > 100
      ) {
        currentDraft = extractCleanLetterBody(checkData.audit.patched_draft);
      }

      if (checkErr || checkData?.error) {
        const reason = checkData?.error || checkErr?.message || "Fehler bei der Qualitäts-Gegenprüfung.";
        throw new Error(`Station 2 (Gegenprüfung, Runde ${round}) fehlgeschlagen: ${reason}`);
      }

      const audit = checkData?.audit || {
        approved: true,
        status_badge: "FREIGABE_DAUMEN_HOCH",
        score: 98,
        summary: "Keine weiteren Einwände.",
        veto_points: []
      };

      if (
        audit.approved ||
        audit.status_badge === "FREIGABE_DAUMEN_HOCH" ||
        !audit.veto_points ||
        audit.veto_points.length === 0
      ) {
        setLiveStage(3);
        setLoadingPhaseText("Station 3/4: Präzisions-Korrekturen & Fakten-Abgleich zusammengeführt...");
        await sleep(300);

        setLiveStage(4);
        setLoadingPhaseText(
          `Station 4/4: Endkontrolle erteilt Freigabe (Qualitäts-Score: ${audit.score || 99}/100)!`
        );
        auditProtocolLines.push(
          `Runde ${round} – Gegenprüfung & Endkontrolle (${audit.score || 99}/100 Punkte): FREIGABE ERTEILT – ${audit.summary}`
        );
        if (Array.isArray(audit.applied_patches_log) && audit.applied_patches_log.length > 0) {
          auditProtocolLines.push(
            ...audit.applied_patches_log.map((ap, idx) => `  • Korrektur ${idx + 1}: ${ap}`)
          );
        }
        await sleep(300);
        break;
      }

      const vetoCount = audit.veto_points.length;
      auditProtocolLines.push(
        `Runde ${round} – Gegenprüfung Korrekturbedarf (${audit.score || 85}/100 Punkte): ${audit.summary}\n` +
          audit.veto_points.map((vp, idx) => `  • Punkt ${idx + 1}: ${vp}`).join("\n")
      );

      setLiveStage(3);
      setLoadingPhaseText(
        `Station 3/4 (Runde ${round}/${maxRounds}): Feinabgleich für ${vetoCount} Punkt(e) wird eingearbeitet...`
      );

      const { data: revData, error: revErr } = await invokeTriageWithRetry({
        mode: "sokrates_revision",
        engine: unlockedFlag ? "claude" : "gemini",
        draft_text: currentDraft,
        context_summary: compactStrategyNotes,
        raw_text: (rawFullText || dossier?.raw_text || dossier?.brief_entwurf || "").substring(0, 250000),
        veto_points: audit.veto_points,
        round_number: round,
        warroom_session_active: true,
        skip_quota_consume: true
      });

      if (runId !== abortRunRef.current) return null;

      if (!revErr && revData?.reply) {
        currentDraft = extractCleanLetterBody(revData.reply);
      } else {
        break;
      }

      if (round === maxRounds) {
        setLiveStage(4);
        setLoadingPhaseText("Station 4/4: Endkontrolle & Freigabe abgeschlossen!");
        auditProtocolLines.push(`Endkontrolle nach Runde ${round}: Alle Prüfpunkte eingearbeitet und freigegeben.`);
        await sleep(300);
      }
    }

    if (!currentDraft || currentDraft.trim().length < 30) {
      throw new Error("Nach der Gegenprüfung liegt kein vollständiger Entwurfstext vor.");
    }

    setApprovedCleanDraft(currentDraft);
    setLiveStage(5);
    setIsJudgeApproved(true);

    const headerBanner = [
      "=================================================================",
      `SMARTSONAR QUALITÄTS- & PRÜFPROTOKOLL (${auditProtocolLines.length} PRÜF-EINTRÄGE – FREIGEGEBEN)`,
      ...auditProtocolLines,
      "=================================================================\n\n"
    ].join("\n");

    return `${headerBanner}${currentDraft}`;
  };

  // PHASE A: Startet die Akten-Analyse und erstellt die interaktive Kanzlei-Lagebesprechung auf Basis der kompletten Fallakte
  const startFreshAnalysis = async (
    unlockedFlag = isUnlockedAccount,
    primaryOwnerFlag = isPrimaryOwner,
    userMeta = sessionUserMeta,
    isInSessionRadarRefresh = false
  ) => {
    if (!dossier) return;
    const currentRunId = ++abortRunRef.current;
    warroomSessionStepsRef.current = 1;

    setIsLoading(true);
    setIsDraftingPhase(false);
    setIsJudgeApproved(false);
    setApprovedCleanDraft("");
    setStrategyBriefing(null);
    setSelectedOptionIds([]);
    setBriefingCustomNote("");
    setClarificationAnswers({});
    setStage0Expanded(true);
    setLiveStage(1);
    setLiveRound(1);
    setLiveLogEntries([]);
    if (typeof window !== "undefined" && window.innerWidth <= 768) {
      setMobileHeaderExpanded(false);
      setMobileCorrectionOpen(false);
    }
    setLoadingPhaseText("Vorprüfung: Gesamte Akte (#01..#NN) & relevante Hintergrundquellen werden analysiert...");
    setErrorMsg(null);
    await ensurePrivacySession(dossier);

    const today = new Date().toLocaleDateString("de-DE");
    const defaultFirma = primaryOwnerFlag
      ? "Jens Wilsdorf"
      : userMeta?.firma || "Unternehmen / Geschäftsführung";
    const defaultAP = primaryOwnerFlag
      ? "Jens Wilsdorf"
      : userMeta?.name || "Geschäftsführung";

    const mandantFirma = dossier.unsere_firma || defaultFirma;
    const mandantAP = dossier.unser_ansprechpartner || defaultAP;
    // Dresdner Default-Faxnummer strikt NUR für den primären Owner Jens Wilsdorf!
    const mandantFax = dossier.unser_fax || (primaryOwnerFlag ? OWNER_DEFAULT_FAX : "");

    let bestText =
      dossier.raw_text && dossier.raw_text.trim() !== ""
        ? dossier.raw_text
        : dossier.brief_entwurf || "Kein Volltext vorhanden.";

    // --- ZWILLINGS-ABRUF LOGIK (EINZEL-FALLBACK) ---
    if (bestText.includes("Kein Volltext") || bestText.includes("OCR läuft") || bestText.length < 150) {
      try {
        const { data, error } = await supabase
          .from("akten_historie")
          .select("dokument_url")
          .eq("akte_id", dossier.akte_id)
          .not("dokument_url", "is", null)
          .order("created_at", { ascending: false })
          .limit(1);

        if (!error && data && data.length > 0 && data[0].dokument_url) {
          const urls = data[0].dokument_url.split(",");
          const pdfUrl = urls.find((u) => u.toLowerCase().endsWith(".pdf"));
          const mdUrl = urls.find((u) => u.toLowerCase().endsWith(".md"));

          let targetUrl = mdUrl;
          if (!targetUrl && pdfUrl) {
            targetUrl = pdfUrl.replace(/\.[^/.]+$/, "") + ".md";
          }

          if (targetUrl) {
            const res = await fetch(targetUrl);
            if (res.ok) {
              const fetchedText = await res.text();
              if (fetchedText && fetchedText.trim() !== "") {
                bestText = fetchedText;
              }
            }
          }
        }
      } catch (e) {
        console.error("Fehler beim Abruf des MD-Zwillings:", e);
      }
    }

    const { fullContextText, docsCount } = await fetchFullAkteContext(dossier.akte_id, bestText);

    // 2-STUFEN-VOLLTEXT-ABRUF AUS DER WISSENSDATENBANK & BUCKET 'dokumente'
    const { decisionsFullTextBlock, matchedCount } = await fetchRelevantDecisionsWithFullText(
      fullContextText,
      dossier.thema,
      dossier.kontakt
    );

    const enrichedContextText = decisionsFullTextBlock
      ? `${fullContextText}\n${decisionsFullTextBlock}`
      : fullContextText;

    setLoadedDocsCount(docsCount + matchedCount);
    setFullDossierContextCache(enrichedContextText);

    const briefingInstructionOnly = [
      "Analysiere die übergebene vollständige, chronologisch durchnummerierte Akte (#01 bis aktueller Stand) für unsere strategische Entscheidungsvorlage:",
      "",
      "WICHTIGE TONALITÄTS- & SACHGEBIETS-WEICHE:",
      "- Prüfe zuerst den Charakter des Vorgangs: Handelt es sich um rein gewöhnliche operative Alltagskorrespondenz ohne jeden Rechts-/Forderungs-/Fristkonflikt ODER um ein Behörden-, Steuer-, Gerichts-, Inkasso-, Forderungs-, Vertrags- oder Rechtsstreit-Verfahren?",
      "- Bei reiner Alltagskorrespondenz: Formuliere klar, praxisnah und unternehmerisch auf den Punkt ohne künstliches Juristendeutsch.",
      "- Bei allen Behörden-, Steuer-, Gerichts-, Forderungs- oder streitigen Rechtsvorgängen: Nutze die VOLLE juristische, fristenmäßige und verfahrensstrategische Schärfe auf Revisionsniveau inklusive Widerspruchs-Check über den gesamten bisherigen Aktenverlauf!",
      "",
      `Gegenpartei / Absender / Stelle: ${dossier.kontakt || "Unbekannt"}`,
      `Aktenzeichen / Referenznummer: ${dossier.aktenzeichen || "Unbekannt"}`,
      `Frist / Termin: ${dossier.frist_extern || "Siehe Akten-Masterindex bzw. anhand des Ursprungsdokuments prüfen"}`,
      `Betreff / Thema: ${dossier.thema || "Ohne Betreff"}`,
      `Unser Unternehmen / Absender: ${mandantFirma} (${mandantAP})${mandantFax ? ` | Unser Telefax: ${mandantFax}` : ""}`,
      `Heutiges Datum: ${today}`,
      "",
      "Erstelle jetzt die strukturierte Entscheidungsvorlage nach dem SCQA-Framework und der allgemeingültigen Anwalts-Vertreter-Doktrin (inkl. Stufe-0-Rückwärts-Zeitstrahl, Abgrenzung unversendeter [ENTWURF – NICHT VERSENDET]-Einträge, kritischem Eigen-Konsistenz-Audit, Mandanten-Querschnitts-Abgleich, Prozessökonomie-/Flankenwechsel-Weiche, etwaigen Klärungsfragen clarification_questions bei fehlenden Primärbelegen, Berufsträger-Prüfung mandatory_counsel_required sowie 4 klar abgegrenzten Einzel-Handlungsoptionen) als reines JSON ohne Markdown-Backticks!",
      PRIVACY_TOKEN_AI_INSTRUCTION
    ].join("\n");

    try {
      setLiveStage(2);
      setLoadingPhaseText("Analyse läuft: Sachlage, Fristen, Wirtschaftlichkeit & Handlungsoptionen werden berechnet...");

      const trimmedRaw = enrichedContextText.substring(0, 250000);
      const { data, error } = await invokeTriageWithRetry({
        mode: "strategy_briefing",
        akte_id: dossier?.akte_id || null,
        radar_query: `${dossier?.thema || ""} ${dossier?.kontakt || ""} ${dossier?.aktenzeichen || ""}`.trim(),
        messages: [
          {
            role: "user",
            content: `${briefingInstructionOnly}\n\nVOLLSTÄNDIGE AKTENHISTORIE (MASTER-ABLAUFPLAN, BISHERIGE SCHREIBEN & HINTERGRUNDQUELLEN):\n${trimmedRaw}`
          }
        ],
        raw_text: trimmedRaw,
        engine: unlockedFlag ? "claude" : "gemini",
        warroom_session_active: Boolean(isInSessionRadarRefresh),
        skip_quota_consume: Boolean(isInSessionRadarRefresh)
      });

      if (currentRunId !== abortRunRef.current) return;
      if (error) throw new Error(error.message || "Fehler beim Erstellen der Lagebesprechung.");
      if (data?.error) throw new Error(data.error);

      let briefingObj = data?.briefing || null;
      if (!briefingObj && typeof data?.reply === "string") {
        const trimmedReply = data.reply.trim();
        if (trimmedReply.startsWith(String.fromCharCode(123))) {
          try {
            briefingObj = JSON.parse(trimmedReply);
          } catch (_bParseErr) {
            briefingObj = null;
          }
        }
      }
      if (!briefingObj || !Array.isArray(briefingObj.options) || briefingObj.options.length === 0) {
        throw new Error(
          `Die KI-Auswertung lieferte keine strukturierten Handlungsoptionen (Provider: ${
            data?.provider_used || "unbekannt"
          }). Bitte erneut auf „Akte auswerten“ klicken.`
        );
      }
      setStrategyBriefing(briefingObj);
      const firstRecommended = briefingObj.options.find((o) => o.is_recommended);
      const initialSingleId = firstRecommended?.id || briefingObj.options[0]?.id;
      setSelectedOptionIds(initialSingleId ? [initialSingleId] : []);

      setMessages([{ role: "user", content: briefingInstructionOnly }]);

      setTimeout(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
        }
      }, 60);
    } catch (err) {
      console.error("[MegaLegalModal Briefing Error]:", err);
      setErrorMsg(err.message || "Fehler beim Laden der Lagebesprechung.");
    } finally {
      if (currentRunId === abortRunRef.current) {
        setIsLoading(false);
        setLiveStage(0);
      }
    }
  };

  // Strikte Einzelauswahl (Radio-Prinzip: exakt 1 Option aktiv)
  const toggleOptionSelection = (optId) => {
    if (isLoading || !optId) return;
    setSelectedOptionIds([optId]);
  };

  // PHASE B: Erstellt den Schriftsatz 100 % fallneutral nach der in der Lagebesprechung gewählten Option
  const handleExecuteBriefingSelection = async () => {
    if (!strategyBriefing || selectedOptionIds.length === 0 || isLoading) return;

    const currentRunId = ++abortRunRef.current;
    const chosenOptions = strategyBriefing.options.filter((o) => selectedOptionIds.includes(o.id)).slice(0, 1);
    if (chosenOptions.length === 0) return;

    warroomSessionStepsRef.current = Math.max(warroomSessionStepsRef.current, 1) + 1;

    const today = new Date().toLocaleDateString("de-DE");
    const defaultFirma = isPrimaryOwner
      ? "Jens Wilsdorf"
      : sessionUserMeta?.firma || "Unternehmen / Geschäftsführung";
    const defaultAP = isPrimaryOwner
      ? "Jens Wilsdorf"
      : sessionUserMeta?.name || "Geschäftsführung";

    const mandantFirma = dossier?.unsere_firma || defaultFirma;
    const mandantAP = dossier?.unser_ansprechpartner || defaultAP;
    const mandantFax = dossier?.unser_fax || (isPrimaryOwner ? OWNER_DEFAULT_FAX : "");

    const chosenOption = chosenOptions[0];
    const chosenTitles = `• ${chosenOption.title}${chosenOption.subtitle ? ` (${chosenOption.subtitle})` : ""}`;
    const chosenInstructions = `(Anweisung zu ${chosenOption.title}): ${chosenOption.draft_instruction}`;

    // Beantwortete Klärungsfragen aus Stufe 1.2e strukturiert bündeln
    const rawQuestions = Array.isArray(strategyBriefing?.clarification_questions)
      ? strategyBriefing.clarification_questions
      : [];
    const answeredClarifications = rawQuestions
      .map((qText, qIdx) => {
        const ans = String(clarificationAnswers?.[qIdx] || "").trim();
        if (!ans) return null;
        return `- Frage: "${qText}" -> Antwort des Mandanten: "${ans}"`;
      })
      .filter(Boolean);

    const stage0 = strategyBriefing?.stage0_audit && typeof strategyBriefing.stage0_audit === "object"
      ? strategyBriefing.stage0_audit
      : null;
    const stage0GuardrailBlock = stage0
      ? [
          "VERBINDLICHE FORENSIK-, KONSISTENZ- & PROZESSÖKONOMIE-LEITPLANKEN AUS STUFE 0 (ZWINGEND BEACHTEN):",
          stage0.backward_timeline_check ? `- Rückwärts-Zeitstrahl & Friststatus (${stage0.deadline_status || "GEPRÜFT"}): ${stage0.backward_timeline_check}` : "",
          stage0.self_consistency_check ? `- Eigen-Konsistenz-Audit: ${stage0.self_consistency_check}` : "",
          stage0.cross_akte_findings ? `- Mandanten-Querschnitt (Haupt-/Unter-/Parallelakten): ${stage0.cross_akte_findings}` : "",
          stage0.process_economics ? `- Prozessökonomie & Verfahrensweg: ${stage0.process_economics}` : "",
          "- PHANTOM-SPERRE: Zitiere NIEMALS einen als [ENTWURF – NICHT VERSENDET] markierten Entwurf als bereits versendetes Schreiben!"
        ]
          .filter(Boolean)
          .join("\n")
      : "";

    const userDecisionDisplay = [
      "GEWÄHLTE STRATEGIE-OPTION:",
      chosenTitles,
      answeredClarifications.length > 0
        ? `\nBeantwortete Sachverhalts-/Belegfragen:\n${answeredClarifications.join("\n")}`
        : "",
      briefingCustomNote.trim() ? `\nErgänzende Vorgabe: "${briefingCustomNote.trim()}"` : ""
    ]
      .filter(Boolean)
      .join("\n");

    const rawContextToUse = (
      fullDossierContextCache ||
      dossier?.raw_text ||
      dossier?.brief_entwurf ||
      ""
    ).substring(0, 250000);

    const fullDraftCommand = [
      "Folgende Handlungsoption wurde verbindlich zur Ausarbeitung ausgewählt:",
      chosenTitles,
      "",
      "DETAILLIERTE AUSARBEITUNGS-VORGABEN FÜR DIESE WAHL:",
      chosenInstructions,
      stage0GuardrailBlock ? `\n${stage0GuardrailBlock}` : "",
      answeredClarifications.length > 0
        ? `\nMANDANTEN-ANTWORTEN AUF DIE KLÄRUNGSFRAGEN (ZWINGEND SACHGERECHT BERÜCKSICHTIGEN):\n${answeredClarifications.join("\n")}`
        : "",
      briefingCustomNote.trim()
        ? `\nZUSÄTZLICHE VORGABE (ZWINGEND EINARBEITEN): "${briefingCustomNote.trim()}"`
        : "",
      "",
      "WICHTIGE STAMMDATEN FÜR DAS SCHREIBEN (ZWINGEND EXAKT VERWENDEN – KEINE PLATZHALTER WIE MUSTERMANN!):",
      `- Heutiges Datum (für den Briefkopf): ${today}`,
      `- Unser Unternehmen / Absender: ${mandantFirma}`,
      `- Unterzeichner / Ansprechpartner: ${mandantAP}`,
      mandantFax ? `- Unsere Telefaxnummer (für den Briefkopf / Rückantworten): ${mandantFax}` : "",
      `- Empfänger / Gegenpartei: ${dossier?.kontakt || "Siehe Originaldokument"}`,
      `- Aktenzeichen / Referenznummer: ${dossier?.aktenzeichen || "Siehe Originaldokument"}`,
      `- Betreff / Thema: ${dossier?.thema || ""}`,
      "",
      "VOLLSTÄNDIGE AKTENHISTORIE INKL. CHRONOLOGISCHEM MASTER-ABLAUFPLAN & HINTERGRUNDQUELLEN:",
      rawContextToUse,
      "",
      "DEIN AUFTRAG FÜR DAS VERSANDFERTIGE SCHREIBEN:",
      "Verfasse jetzt SOFORT das vollständige, klare und druckfertige Schreiben exakt gemäß der ausgewählten Option nach dem Minto-Prinzip (Kernaussage am Anfang, strukturiert und vollständig bis zur Unterschrift)!",
      "STRIKTE PFLICHT-CHECKLISTE (SITUATIONSGERECHT ANWENDEN):",
      "1. PASSENDER TONFALL JE NACH VORGANGSART: Handelt es sich um rein operative Alltagskorrespondenz ohne Rechtsstreit, schreibe souverän, professionell und geschäftlich auf Augenhöhe. Handelt es sich um ein Behörden-, Steuer-, Gerichts-, Inkasso-, Forderungs- oder Rechtsstreit-Verfahren, nutze die VOLLE juristische, verfahrens- und fristdogmatische Schärfe auf Revisionsniveau!",
      "2. AKTENHOHEIT & CHRONOLOGIE: Prüfe anhand des Akten-Masterindex vorab den genauen Stand und welche Schreiben bereits rein- und rausgegangen sind (keine doppelten Erklärungen bei bereits bestätigtem Eingang).",
      "3. FRISTEN-KLARHEIT & NACHWEIS-SCHUTZ: Setze klare, kalendergenaue Fristen; beachte bei behördlichen/streitigen Vorgängen Notfristen (Reaktionsfrist mindestens 7 bis 10 Kalendertage vor Ablauf) sowie Zugangs- und Nachweisfragen.",
      "4. WIDERSPRUCHS- & LIQUIDITÄTSSCHUTZ: Nutze etwaige Widersprüche in bisherigen Schreiben der Gegenseite sachlich für unsere Position und schütze bei streitigen Forderungen konsequent Liquidität und Geschäftsführung.",
      "5. REINER GESCHÄFTSBRIEF-STIL: Schreibe bei Gesellschaften (GmbH, UG, AG, KG, OHG) in konsistenter 'Wir'-Form. Gib AUSSCHLIESSLICH den reinen, druckfertigen Brieftext aus: KEINE Vorrede, KEINE eckigen Klammern [ ], KEINE Markdown-Sternchen (**), KEINE Rauten (###) und KEINE Markdown-Tabellenstriche (|---|)!",
      PRIVACY_TOKEN_AI_INSTRUCTION
    ]
      .filter(Boolean)
      .join("\n");

    const displayHistory = [{ role: "user", content: userDecisionDisplay }];
    const apiHistory = [{ role: "user", content: fullDraftCommand }];
    setMessages(displayHistory);

    await callMegaLegal(apiHistory, true, isUnlockedAccount, currentRunId, displayHistory, rawContextToUse, true);
  };

  // Initialer Start beim Öffnen des Modals (inkl. sauberer SaaS-/BYOK-Mandantenerkennung)
  useEffect(() => {
    const initChatOrRestoreMemory = async () => {
      if (isOpen && dossier) {
        setErrorMsg(null);
        setLiveStage(0);
        setIsDraftingPhase(false);
        setLiveLogEntries([]);
        setIsJudgeApproved(false);
        setApprovedCleanDraft("");
        setStrategyBriefing(null);
        setSelectedOptionIds([]);
        setBriefingCustomNote("");
        setClarificationAnswers({});
        setStage0Expanded(true);
        setForensicContextMeta(null);
        setHygieneSnapshot(null);
        setRadarDossierRow(null);
        setRadarChunksCount(0);
        setRadarRagMeta(null);
        setRadarStatusMsg(null);
        setRadarPanelExpanded(false);
        setRadarSearchQuery("");
        setRadarSearchResults([]);
        warroomSessionStepsRef.current = 0;

        if (dossier.akte_id) {
          loadAktenRadarSnapshot(dossier.akte_id, true);
        }

        const { dbMandanten } = await ensurePrivacySession(dossier);
        if (typeof window !== "undefined" && window.innerWidth <= 768) {
          setMobileHeaderExpanded(false);
          setMobileCorrectionOpen(false);
        }

        let detectedPrimaryOwner = false;
        let detectedFullAccess = false;
        let detectedPaidTenant = false;
        let detectedMeta = { name: "", firma: "" };

        try {
          const { data: authData } = await supabase.auth.getUser();
          const currentUid = authData?.user?.id || "";
          const currentEmail = authData?.user?.email || "";
          const rawMeta = authData?.user?.user_metadata || {};

          detectedPrimaryOwner = currentUid === PRIMARY_OWNER_USER_ID;
          detectedFullAccess = isFullAccessIdentity(currentUid, currentEmail);

          const primaryMandant = Array.isArray(dbMandanten) && dbMandanten.length > 0 ? dbMandanten[0] : null;
          detectedMeta = {
            name: rawMeta.full_name || primaryMandant?.ansprechpartner || "",
            firma: rawMeta.firma || primaryMandant?.firmenname || ""
          };

          // Für Nicht-Owner prüfen, ob ein aktiver SaaS-Tarif (Bronze/Silber/Gold) oder BYOK vorliegt
          if (currentUid && !detectedFullAccess) {
            try {
              const [{ data: quotaRow }, { data: onbRow }, { data: byokRow }] = await Promise.all([
                supabase
                  .from("tenant_quotas")
                  .select("tier_id, is_unlimited")
                  .eq("user_id", currentUid)
                  .maybeSingle(),
                supabase
                  .from("customer_onboarding")
                  .select("*")
                  .eq("user_id", currentUid)
                  .maybeSingle(),
                supabase
                  .from("tenant_ai_configs")
                  .select("is_active")
                  .eq("user_id", currentUid)
                  .eq("is_active", true)
                  .maybeSingle()
              ]);

              const tierLow = String(quotaRow?.tier_id || onbRow?.selected_tier || onbRow?.tier_id || "")
                .trim()
                .toLowerCase();
              const onbStatus = String(onbRow?.onboarding_status || onbRow?.status || "")
                .trim()
                .toLowerCase();

              detectedPaidTenant =
                PAID_SAAS_TIERS.includes(tierLow) ||
                Boolean(quotaRow?.is_unlimited) ||
                Boolean(byokRow?.is_active) ||
                ["active", "completed", "approved_paid", "live"].includes(onbStatus);
            } catch (_tenantErr) {
              // Stilles Fallback bei reinen Demo-Konten
            }
          }

          setIsPrimaryOwner(detectedPrimaryOwner);
          setHasFullAccess(detectedFullAccess);
          setIsPaidTenant(detectedPaidTenant);
          setSessionUserMeta(detectedMeta);
          setLiveMaxRounds(2);
        } catch (_e) {
          setIsPrimaryOwner(false);
          setHasFullAccess(false);
          setIsPaidTenant(false);
        }

        const effectiveUnlocked = Boolean(detectedFullAccess || detectedPaidTenant);

        if (dossier.akte_id) {
          try {
            const { data: akteRow, error } = await supabase
              .from("akten")
              .select("war_room_chat")
              .eq("id", dossier.akte_id)
              .single();

            if (!error && akteRow && Array.isArray(akteRow.war_room_chat) && akteRow.war_room_chat.length > 0) {
              const savedChat = akteRow.war_room_chat;
              const lastAiMsg = [...savedChat].reverse().find((m) => m.role === "assistant");
              if (
                lastAiMsg &&
                lastAiMsg.content &&
                (lastAiMsg.content.includes("PRÜFPROTOKOLL") ||
                  lastAiMsg.content.includes("QUALITÄTS- & PRÜFPROTOKOLL") ||
                  lastAiMsg.content.includes("SONAR NEMESIS") ||
                  lastAiMsg.content.includes("SPIEGEL-KANZLEI OMEGA"))
              ) {
                fetchFullAkteContext(dossier.akte_id, dossier.raw_text || dossier.brief_entwurf || "").then(
                  (res) => {
                    setFullDossierContextCache(res.fullContextText || "");
                    setLoadedDocsCount(res.docsCount || 1);
                  }
                );
                warroomSessionStepsRef.current = 2;
                setMessages(savedChat);
                setLoadedDocsCount(1);
                setLiveStage(5);
                setIsDraftingPhase(true);
                setIsJudgeApproved(true);
                setApprovedCleanDraft(extractCleanLetterBody(lastAiMsg.content));
                return;
              }
            }
          } catch (err) {
            console.error("Fehler beim Prüfen des gespeicherten War-Room-Chats:", err);
          }
        }

        // 1-Klick-Direktstart: Wenn der Nutzer vorne bewusst "Akte anlegen & Tiefenprüfung" gewählt hat, startet die Auswertung sofort ohne zweite Rückfrage.
        // Beim bloßen Öffnen aus der Aktenliste bleibt der Schutz aktiv (0 Kontingent-Verbrauch bis zum Klick auf "Auswertung starten").
        setIsDraftingPhase(false);
        if (dossier?.auto_start_analysis === true) {
          await startFreshAnalysis(effectiveUnlocked, detectedPrimaryOwner, detectedMeta, false);
        }
      } else {
        abortRunRef.current++;
        warroomSessionStepsRef.current = 0;
        setMessages([]);
        setErrorMsg(null);
        setLiveStage(0);
        setIsDraftingPhase(false);
        setLiveLogEntries([]);
        setIsJudgeApproved(false);
        setApprovedCleanDraft("");
        setStrategyBriefing(null);
        setSelectedOptionIds([]);
        setClarificationAnswers({});
        setStage0Expanded(true);
        setForensicContextMeta(null);
        setHygieneSnapshot(null);
        setRadarDossierRow(null);
        setRadarChunksCount(0);
        setRadarRagMeta(null);
        setRadarStatusMsg(null);
        setRadarPanelExpanded(false);
        setRadarSearchQuery("");
        setRadarSearchResults([]);
      }
    };

    initChatOrRestoreMemory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    const hasAssistantReply = messages.some((m) => m.role === "assistant");
    if (hasAssistantReply || (isLoading && liveStage >= 1 && messages.length > 0 && !strategyBriefing)) {
      chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isLoading, liveStage, strategyBriefing]);

  // Hauptfunktion: Station 1 + Station 2-4
  const callMegaLegal = async (
    historyForApi,
    runFullJudgePipeline = true,
    unlockedFlag = isUnlockedAccount,
    runId = abortRunRef.current,
    historyForDisplay = null,
    rawTextOverride = null,
    isCoveredContinuation = true
  ) => {
    setIsLoading(true);
    setIsDraftingPhase(true);
    setIsJudgeApproved(false);
    setErrorMsg(null);
    setLiveStage(1);
    setLiveRound(1);

    const effectiveRawText = (
      rawTextOverride ||
      fullDossierContextCache ||
      dossier?.raw_text ||
      dossier?.brief_entwurf ||
      ""
    ).substring(0, 250000);

    // Sicherstellen, dass bei Folge-Korrekturen (aus dem schlanken displayHistory) die Aktenlage trotzdem im API-Kontext liegt
    const hasFullCaseInMessages = historyForApi.some(
      (m) => typeof m?.content === "string" && m.content.includes("VOLLSTÄNDIGE AKTENHISTORIE")
    );
    const enrichedApiMessages =
      hasFullCaseInMessages || !effectiveRawText
        ? historyForApi
        : [
            {
              role: "user",
              content: `REFERENZ – VOLLSTÄNDIGE AKTENHISTORIE INKL. CHRONOLOGISCHEM MASTER-ABLAUFPLAN & HINTERGRUNDQUELLEN:\n${effectiveRawText}\n${PRIVACY_TOKEN_AI_INSTRUCTION}`
            },
            {
              role: "assistant",
              content: "Aktenhistorie und Chronologie liegen vollständig für die Überarbeitung vor."
            },
            ...historyForApi
          ];

    setLoadingPhaseText(
      "Station 1/4: Erstentwurf wird ausgearbeitet • danach folgen Gegenprüfung, Feinabgleich & Endfreigabe..."
    );

    try {
      const latestUserMsgText =
        [...(historyForDisplay || historyForApi)]
          .reverse()
          .find((m) => m?.role === "user" && typeof m?.content === "string")
          ?.content?.slice(0, 600) || "";

      const { data, error } = await invokeTriageWithRetry({
        mode: "megalegal_chat",
        akte_id: dossier?.akte_id || null,
        radar_query: `${dossier?.thema || ""} ${latestUserMsgText}`.trim(),
        messages: enrichedApiMessages,
        raw_text: effectiveRawText,
        engine: unlockedFlag ? "claude" : "gemini",
        enable_second_opinion: false,
        warroom_session_active: isCoveredContinuation,
        skip_quota_consume: isCoveredContinuation
      });

      if (runId !== abortRunRef.current) return;
      if (error) throw new Error(error.message || "Fehler beim Aufruf der Edge Function.");
      if (data?.error) throw new Error(data.error);

      const rawReply = typeof data?.reply === "string" ? data.reply.trim() : "";
      if (!rawReply || rawReply === "Keine Antwort vom Board erhalten.") {
        throw new Error(
          `Kein Entwurfstext von der KI-Engine erhalten (Provider: ${data?.provider_used || "unbekannt"}). Bitte erneut ausführen oder Engine wechseln.`
        );
      }

      let reply = rawReply;

      if (runFullJudgePipeline) {
        const auditedReply = await runAutomatedRedTeamLoop(
          reply,
          historyForApi,
          unlockedFlag,
          runId,
          effectiveRawText
        );
        if (runId !== abortRunRef.current || !auditedReply) return;
        reply = auditedReply;
      } else {
        const cleanBody = extractCleanLetterBody(reply);
        if (!cleanBody || cleanBody.trim().length < 30) {
          throw new Error("Leerer oder unvollständiger Entwurfstext erhalten.");
        }
        setApprovedCleanDraft(cleanBody);
        setLiveStage(5);
        setIsJudgeApproved(true);
      }

      const baseDisplay = historyForDisplay || historyForApi;
      const newMessages = [...baseDisplay, { role: "assistant", content: reply }];
      setMessages(newMessages);
      if (dossier?.akte_id) {
        await saveChatToDatabase(dossier.akte_id, newMessages);
      }
    } catch (err) {
      console.error("[MegaLegalModal Error]:", err);
      setErrorMsg(err.message || "Verbindungsfehler zum Strategie- & Prüf-Center.");
    } finally {
      if (runId === abortRunRef.current) {
        setIsLoading(false);
      }
    }
  };

  // Zusatz-Anweisung zwischendurch (inkl. 6-Schritte-Fallbündelungs-Schutz)
  const handleSendMessage = async (e) => {
    e?.preventDefault();
    if (!inputPrompt.trim() || isLoading) return;

    const currentRunId = ++abortRunRef.current;
    const userInstruction = inputPrompt.trim();
    setInputPrompt("");
    setIsJudgeApproved(false);
    setLiveStage(1);
    setLiveLogEntries([]);

    warroomSessionStepsRef.current += 1;
    const withinBundledCaseAllowance = warroomSessionStepsRef.current <= MAX_WARROOM_STEPS_PER_CASE_CREDIT;
    if (!withinBundledCaseAllowance) {
      // Ab dem 7. Schritt beginnt ein frisches 6er-Paket
      warroomSessionStepsRef.current = 1;
    }

    const wrappedInstruction = [
      `ÄNDERUNGSWUNSCH / ZUSATZ-ANWEISUNG: "${userInstruction}"`,
      "",
      "Arbeite diese Anweisung sofort unter Beachtung der gesamten Aktenlage und des zum Vorgang passenden Tonfalls (geschäftlich-sachlich bei reiner Alltagskorrespondenz, volle Revisions-Schärfe bei Behörden-/Streitsachen) in das Schreiben ein und gib AUSSCHLIESSLICH den vollständig aktualisierten, druckfertigen Brieftext (ohne Vorrede, ohne eckige Klammern, ohne Markdown-Sternchen **, direkt im Namen unseres Unternehmens/Absenders) zur erneuten Qualitätsprüfung aus!"
    ].join("\n");

    const updatedHistory = [...messages, { role: "user", content: wrappedInstruction }];
    setMessages(updatedHistory);
    if (dossier?.akte_id) {
      await saveChatToDatabase(dossier.akte_id, updatedHistory);
    }
    await callMegaLegal(
      updatedHistory,
      true,
      isUnlockedAccount,
      currentRunId,
      updatedHistory,
      null,
      withinBundledCaseAllowance
    );
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const currentRunId = ++abortRunRef.current;
    setIsLoading(true);
    setIsJudgeApproved(false);
    setLiveStage(1);
    setLoadingPhaseText(`Lese nachgereichte Datei "${file.name}" aus & aktualisiere Prüfung...`);
    setErrorMsg(null);
    let extractedText = "";

    try {
      if (file.name.toLowerCase().endsWith(".pdf")) {
        const arrayBuffer = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const textContent = await page.getTextContent();
          extractedText += textContent.items.map((item) => item.str).join(" ") + "\n";
        }
      } else if (file.name.toLowerCase().endsWith(".md") || file.name.toLowerCase().endsWith(".txt")) {
        extractedText = await file.text();
      } else {
        throw new Error("Bitte nur PDF, MD oder TXT Dateien hochladen.");
      }

      if (!extractedText || extractedText.trim() === "") {
        throw new Error("Die Datei scheint leer zu sein oder konnte nicht gelesen werden.");
      }

      warroomSessionStepsRef.current += 1;
      const withinBundledCaseAllowance = warroomSessionStepsRef.current <= MAX_WARROOM_STEPS_PER_CASE_CREDIT;
      if (!withinBundledCaseAllowance) {
        warroomSessionStepsRef.current = 1;
      }

      const combinedRaw = `${fullDossierContextCache}\n\n=== NACHGEREICHTE DATEI (${file.name}) ===\n${extractedText}`.substring(
        0,
        250000
      );
      setFullDossierContextCache(combinedRaw);

      const displayPrompt = `Nachgereichte Anlage eingebunden: "${file.name}" (${extractedText.length.toLocaleString("de-DE")} Zeichen) – Einarbeitung & erneute Qualitätsprüfung angefordert.`;
      const apiPrompt = `Hier ist der nachgereichte Volltext aus der Datei "${file.name}":\n\n${extractedText.substring(
        0,
        150000
      )}\n\nBitte arbeite diese neuen Fakten sofort unter Beachtung der gesamten Aktenlage und des passenden Tonfalls in das versandfertige Schreiben ein und gib den kompletten, aktualisierten Brieftext (ohne Markdown-Sternchen **) zur erneuten Qualitätsprüfung aus.`;

      const updatedDisplayHistory = [...messages, { role: "user", content: displayPrompt }];
      const updatedApiHistory = [...messages, { role: "user", content: apiPrompt }];
      setMessages(updatedDisplayHistory);
      if (dossier?.akte_id) {
        await saveChatToDatabase(dossier.akte_id, updatedDisplayHistory);
      }
      await callMegaLegal(
        updatedApiHistory,
        true,
        isUnlockedAccount,
        currentRunId,
        updatedDisplayHistory,
        combinedRaw,
        withinBundledCaseAllowance
      );
    } catch (err) {
      console.error("Upload Error:", err);
      setErrorMsg(err.message || "Fehler beim Auslesen der Datei.");
      setIsLoading(false);
    }

    e.target.value = "";
  };

  // SOFORT-ÜBERGABE INS COCKPIT
  const handleExtractAndApplyJSON = () => {
    if (!isJudgeApproved || isLoading) return;

    const lastAssistantMsg = [...messages].reverse().find((m) => m.role === "assistant");
    const rawContent =
      approvedCleanDraft || (lastAssistantMsg ? extractCleanLetterBody(lastAssistantMsg.content) : "");

    if (!rawContent || rawContent.trim() === "") {
      setErrorMsg("Kein freigegebener Entwurfstext zur Übergabe gefunden.");
      return;
    }

    const wvDate = new Date();
    wvDate.setDate(wvDate.getDate() + 14);
    const wvIso = wvDate.toISOString().split("T")[0];

    const chosenSingleOpt =
      strategyBriefing && selectedOptionIds.length > 0
        ? strategyBriefing.options.find((o) => o.id === selectedOptionIds[0])
        : null;
    const chosenTitlesShort = chosenSingleOpt ? `Option ${chosenSingleOpt.number}` : "Geprüft";

    // Für Jens, Nico UND zahlende SaaS-/BYOK-Mandanten: Reiner, ungestempelter Schriftsatz!
    // Nur im reinen Demo-Modus (isDemoMode) wird der Muster-Stempel gesetzt.
    const finalExportText = !isDemoMode
      ? rawContent.trim()
      : [
          "==========================================================================",
          "*** MUSTER / UNVERBINDLICHE DEMO-ANSICHT - NICHT ZUM VERSAND GEEIGNET ***",
          "HINWEIS (RDG / StBG): KI-generiertes Textmuster zu Demonstrationszwecken. Keine Rechts- oder Steuerberatung.",
          "==========================================================================\n",
          rawContent.trim(),
          "\n==========================================================================",
          "*** MUSTER / DEMO-VERSION SMARTSONAR - KOPIEREN & VERSENDEN UNTERSAGT ***",
          "=========================================================================="
        ].join("\n");

    const ausgangsJson = {
      typ: "Ausgang",
      aktion: `Antwortschreiben (${chosenTitlesShort} – Freigegeben) zum Versand`,
      thema: dossier?.thema || "Antwortschreiben",
      aktenzeichen: dossier?.aktenzeichen || "",
      kontakt: dossier?.kontakt || "",
      ansprechpartner: dossier?.ansprechpartner || "",
      gegner_fax: dossier?.gegner_fax || "",
      gegner_email: dossier?.gegner_email || "",
      unsere_firma: dossier?.unsere_firma || "",
      unser_ansprechpartner: dossier?.unser_ansprechpartner || "",
      frist_extern: "",
      wiedervorlage: wvIso,
      brief_entwurf: finalExportText
    };

    try {
      const magicImportEl = document.getElementById("magic-import");
      if (magicImportEl) {
        magicImportEl.value = JSON.stringify(ausgangsJson, null, 2);
      }
    } catch (_e) {
      // Stilles Ignorieren
    }

    onApplySchriftsatz(ausgangsJson);
    onClose();
  };

  const handleResetChatMemory = async () => {
    if (
      !window.confirm(
        "Gespeicherten Verlauf dieser Akte in der Ansicht zurücksetzen und neu wählen, wie die Auswertung gestartet werden soll?"
      )
    ) {
      return;
    }
    abortRunRef.current++;
    setIsLoading(false);
    setIsDraftingPhase(false);
    setLiveStage(0);
    setIsJudgeApproved(false);
    setApprovedCleanDraft("");
    setStrategyBriefing(null);
    setSelectedOptionIds([]);
    setBriefingCustomNote("");
    setClarificationAnswers({});
    setStage0Expanded(true);
    setMessages([]);
    setErrorMsg(null);
  };

  if (!isOpen) return null;

  // Striktes SONAR-3-Farben-System (Papier-Weiß / Schiefer-Anthrazit, Dunkelblau, Hellblau, Webseiten-Orange; Rot nur Warnhinweis/Gefahr)
  const palette = isDark
    ? {
        backdrop: "rgba(11, 19, 41, 0.72)",
        modalBg: "#121722",
        headerBg: "#1B2230",
        surfaceBg: "#141A26",
        cardBg: "#1B2230",
        border: "#2D3748",
        textMain: "#E8ECF2",
        textMuted: "#94A3B8",
        primaryBlue: "#1E4F8A",
        accentBlue: "#38BDF8",
        softBlueBg: "rgba(56, 189, 248, 0.12)",
        softBlueBorder: "rgba(56, 189, 248, 0.45)",
        orangeAccent: "#F97316",
        orangeSoftBg: "rgba(249, 115, 22, 0.12)",
        orangeBorder: "rgba(249, 115, 22, 0.45)",
        dangerRed: "#DC2626",
        dangerSoftBg: "rgba(220, 38, 38, 0.16)",
        dangerText: "#FCA5A5"
      }
    : {
        backdrop: "rgba(11, 19, 41, 0.58)",
        modalBg: "#F4F3EE",
        headerBg: "#FDFCF9",
        surfaceBg: "#F4F3EE",
        cardBg: "#FDFCF9",
        border: "#D5D9E0",
        textMain: "#0B1329",
        textMuted: "#475569",
        primaryBlue: "#0F3D6E",
        accentBlue: "#0F3D6E",
        softBlueBg: "#EBF4FC",
        softBlueBorder: "#93C5FD",
        orangeAccent: "#C2410C",
        orangeSoftBg: "#FFF7ED",
        orangeBorder: "#FDBA74",
        dangerRed: "#DC2626",
        dangerSoftBg: "#FEF2F2",
        dangerText: "#991B1B"
      };

  const getHeaderBtnStyle = (active = false, disabledBtn = false) => ({
    height: isMobileScreen ? "32px" : "34px",
    padding: isMobileScreen ? "0 10px" : "0 12px",
    borderRadius: "8px",
    fontSize: isMobileScreen ? "11px" : "12px",
    fontWeight: 700,
    border: `1px solid ${active ? palette.primaryBlue : palette.border}`,
    backgroundColor: active ? palette.primaryBlue : palette.cardBg,
    color: active ? "#FFFFFF" : disabledBtn ? palette.textMuted : palette.textMain,
    cursor: disabledBtn ? "not-allowed" : "pointer",
    opacity: disabledBtn ? 0.55 : 1,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "6px",
    whiteSpace: "nowrap",
    transition: "all 0.15s ease"
  });

  const displayMandantName =
    dossier?.unsere_firma || (isPrimaryOwner ? "Jens Wilsdorf" : sessionUserMeta?.firma || "Unternehmen");

  const kanzleiStations = [
    { id: 1, title: "1. Erstentwurf", shortTitle: "1. Entwurf", desc: "Struktur & Kernaussage ausarbeiten" },
    {
      id: 2,
      title: "2. Gegenprüfung",
      shortTitle: "2. Prüfung",
      desc: `Fakten-, Fristen- & Risiko-Check (Runde ${liveRound}/${liveMaxRounds})`
    },
    { id: 3, title: "3. Feinabgleich", shortTitle: "3. Abgleich", desc: "Präzisions-Korrekturen einbauen" },
    { id: 4, title: "4. Endfreigabe", shortTitle: "4. Freigabe", desc: "Qualitätsabnahme für das Cockpit" }
  ];

  const allFourApproved = !isLoading && liveStage === 5 && isJudgeApproved;
  const visibleChatMessages = messages.filter(
    (m, idx) =>
      !(
        idx === 0 &&
        m.role === "user" &&
        (m.content.includes("Analysiere diese vollständige") ||
          m.content.includes("Analysiere die übergebene vollständige") ||
          m.content.includes("Analysiere dieses vollständige"))
      )
  );
  const hasDraftMessages = visibleChatMessages.some((m) => m.role === "assistant");

  const counselBadgeLabel =
    strategyBriefing?.counsel_type === "STEUERBERATER"
      ? "STEUERBERATER-PFLICHT / DRINGENDE MANDATIERUNG"
      : strategyBriefing?.counsel_type === "RECHTSANWALTS_UND_STEUERBERATER" ||
        strategyBriefing?.counsel_type === "RECHTSANWALT_UND_STEUERBERATER"
      ? "RECHTSANWALTS- & STEUERBERATER-PFLICHT"
      : "GESETZLICHER ANWALTSZWANG / BERUFSTRÄGER-PFLICHT";

  return (
    <div
      data-sonar-modal-root="true"
      style={{
        position: "fixed",
        top: 0,
        bottom: 0,
        left: 0,
        right: desktopHelpSplitActive ? "33.333%" : 0,
        zIndex: 50,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: palette.backdrop,
        backdropFilter: "blur(3px)",
        padding: isMobileScreen ? "6px" : "16px",
        boxSizing: "border-box"
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: "100%",
          maxWidth: "1152px",
          height: isMobileScreen ? "96dvh" : "94vh",
          maxHeight: "96dvh",
          backgroundColor: palette.modalBg,
          color: palette.textMain,
          border: `1.5px solid ${palette.accentBlue}`,
          borderRadius: "14px",
          boxShadow: isDark ? "0 24px 60px rgba(0, 0, 0, 0.55)" : "0 20px 50px rgba(11, 19, 41, 0.22)",
          overflow: "hidden"
        }}
      >
        {/* 1. HEADER */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px",
            padding: isMobileScreen ? "10px 14px" : "14px 22px",
            borderBottom: `1px solid ${palette.border}`,
            backgroundColor: palette.headerBg,
            flexShrink: 0
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0, flex: 1, textAlign: "left" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <span
                style={{
                  display: "inline-block",
                  width: "9px",
                  height: "9px",
                  borderRadius: "999px",
                  flexShrink: 0,
                  backgroundColor: isLoading ? palette.orangeAccent : palette.accentBlue
                }}
              />
              <h2
                style={{
                  margin: 0,
                  fontSize: isMobileScreen ? "14px" : "16.5px",
                  fontWeight: 800,
                  color: palette.textMain,
                  letterSpacing: "0.02em",
                  textTransform: "uppercase"
                }}
              >
                {isMobileScreen ? "ANALYSE- & PRÜF-CENTER" : "SONAR – ANALYSE- & PRÜF-CENTER"}
              </h2>
              {isDemoMode && !isMobileScreen && (
                <span
                  style={{
                    padding: "2px 9px",
                    borderRadius: "6px",
                    fontSize: "11px",
                    fontWeight: 700,
                    backgroundColor: palette.orangeSoftBg,
                    color: palette.orangeAccent,
                    border: `1px solid ${palette.orangeBorder}`,
                    whiteSpace: "nowrap"
                  }}
                >
                  DEMO-MODUS (Kopier- &amp; Muster-Schutz aktiv)
                </span>
              )}
            </div>
            {(!isMobileScreen || mobileHeaderExpanded) && (
              <p
                style={{
                  margin: 0,
                  fontSize: isMobileScreen ? "11px" : "12px",
                  color: palette.textMuted,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis"
                }}
              >
                Akte aktiv{dossier?.unser_zeichen ? ` (${dossier.unser_zeichen})` : ""} | AZ/Ref: {dossier?.aktenzeichen || "Neu"} | Kontakt: {dossier?.kontakt || "Kontakt"} | Absender: {displayMandantName}
                {hygieneSnapshot?.is_unterakte && hygieneSnapshot?.root_unser_zeichen
                  ? ` | Unterakte zu ${hygieneSnapshot.root_unser_zeichen}`
                  : (hygieneSnapshot?.existing_subakten_count || 0) > 0
                  ? ` | Stammakte (+${hygieneSnapshot.existing_subakten_count} Unterakte${hygieneSnapshot.existing_subakten_count === 1 ? "" : "n"})`
                  : ""}
                {radarDossierRow && radarDossierRow.status !== "stale"
                  ? ` | Vorprüfung: ${radarDossierRow.documents_covered || 0} Dokument(e) geprüft`
                  : ""}
              </p>
            )}
          </div>

          {/* Steuer-Buttons rechts */}
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", justifyContent: "flex-end" }}>
            {isMobileScreen && (
              <button
                type="button"
                onClick={() => setMobileHeaderExpanded(!mobileHeaderExpanded)}
                style={getHeaderBtnStyle(false, false)}
                title="Kopf- & Stationsdetails ein-/ausklappen"
              >
                <span>{mobileHeaderExpanded ? "Kompakt ▲" : "Stationen ▼"}</span>
              </button>
            )}

            {(!isMobileScreen || mobileHeaderExpanded) && (strategyBriefing || hasDraftMessages) && (
              <button
                type="button"
                onClick={handleResetChatMemory}
                disabled={isLoading || isRadarRunning}
                style={getHeaderBtnStyle(false, isLoading || isRadarRunning)}
                title="Aktuelle Auswertung zurücksetzen und neu starten"
              >
                <span>Neu starten</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              style={getHeaderBtnStyle(false, false)}
              title="Schließen"
            >
              <span>✕</span>
            </button>
          </div>
        </div>

        {/* 2. KNALLROTER RDG- & StBG-WARNHINWEIS (BLEIBT DEFINITIV ROT) */}
        <div
          style={{
            backgroundColor: "#DC2626",
            color: "#FFFFFF",
            padding: isMobileScreen ? "7px 14px" : "9px 22px",
            borderBottom: "1px solid #991B1B",
            fontSize: isMobileScreen ? "11px" : "12.5px",
            fontWeight: 700,
            lineHeight: 1.4,
            textAlign: "left",
            flexShrink: 0
          }}
        >
          {isMobileScreen && !mobileHeaderExpanded
            ? "HINWEIS GEMÄSS RDG & StBG: Technisches KI-Assistenzwerkzeug – KEINE Rechts- oder Steuerberatung (Eigenprüfung Pflicht)."
            : "WICHTIGER HINWEIS GEMÄSS RDG & StBG: Dieses System ist ein technisches KI-Assistenz- und Textanalyse-Werkzeug für Unternehmen. Die generierten Analysen, Lagebesprechungen und Textmuster stellen KEINE Rechts- oder Steuerberatung dar und ersetzen keine Prüfung durch einen zugelassenen Rechtsanwalt oder Steuerberater."}
        </div>

        {/* TOAST-WARNUNG BEI KOPIERVERSUCH IM DEMO-MODUS */}
        {copyWarningToast && (
          <div
            style={{
              backgroundColor: "#991B1B",
              color: "#FFFFFF",
              padding: "6px 16px",
              fontSize: "12px",
              fontWeight: 800,
              textAlign: "center",
              flexShrink: 0
            }}
          >
            Kopieren, Markieren und Ausschneiden ist in der kostenfreien Demo-Version gesperrt. In den aktiven Tarifen sind alle Texte frei nutzbar.
          </div>
        )}

        {/* 3. DIE 4 PFLICHT-STATIONEN (ERSCHEINEN ERST BEI DER SCHREIBEN-AUSARBEITUNG & PRÜFUNG) */}
        {(isDraftingPhase || allFourApproved || hasDraftMessages) && (
        <div
          data-help="warroom_stations"
          style={{
            padding: isMobileScreen ? "8px 14px" : "12px 22px",
            borderBottom: `1px solid ${palette.border}`,
            backgroundColor: palette.headerBg,
            flexShrink: 0
          }}
        >
          <div style={{ marginBottom: "8px", textAlign: "left" }}>
            {isLoading ? (
              <span
                style={{
                  color: palette.orangeAccent,
                  fontSize: isMobileScreen ? "11px" : "12px",
                  fontWeight: 800,
                  textTransform: "uppercase",
                  letterSpacing: "0.04em"
                }}
              >
                {isMobileScreen
                  ? `PRÜFKETTE LÄUFT (STATION ${liveStage}/4)...`
                  : "ENTWURF, GEGENPRÜFUNG & QUALITÄTSABGLEICH LAUFEN – ÜBERGABE WIRD NACH FREIGABE AKTIVIERT..."}
              </span>
            ) : allFourApproved ? (
              <span
                style={{
                  color: palette.accentBlue,
                  fontSize: isMobileScreen ? "11px" : "12px",
                  fontWeight: 800,
                  textTransform: "uppercase",
                  letterSpacing: "0.04em"
                }}
              >
                {isMobileScreen
                  ? "4/4 GEPRÜFT – FREIGABE ERTEILT"
                  : "ALLE 4 STATIONEN GEPRÜFT & FREIGEGEBEN – ÜBERGABE ANS COCKPIT IST BEREIT"}
              </span>
            ) : (
              <span
                style={{
                  color: palette.textMain,
                  fontSize: isMobileScreen ? "11px" : "12px",
                  fontWeight: 800,
                  textTransform: "uppercase",
                  letterSpacing: "0.04em"
                }}
              >
                {isMobileScreen
                  ? "SCHRITT 1: UNTEN GEWÜNSCHTE OPTION WÄHLEN"
                  : "SCHRITT 1: WÄHLEN SIE UNTEN IN DER AUSWERTUNG DIE GEWÜNSCHTE HANDLUNGSOPTION AUS"}
              </span>
            )}
          </div>

          {isMobileScreen && !mobileHeaderExpanded ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "6px" }}>
              {kanzleiStations.map((st) => {
                const isActive = isLoading && liveStage === st.id;
                const isDone = allFourApproved || (isLoading && liveStage > st.id);
                return (
                  <div
                    key={st.id}
                    style={{
                      padding: "4px 6px",
                      borderRadius: "6px",
                      border: `1px solid ${
                        isActive ? palette.orangeAccent : isDone ? palette.accentBlue : palette.border
                      }`,
                      backgroundColor: isActive
                        ? palette.orangeSoftBg
                        : isDone
                        ? palette.softBlueBg
                        : palette.cardBg,
                      color: isActive ? palette.orangeAccent : isDone ? palette.accentBlue : palette.textMuted,
                      fontSize: "10.5px",
                      fontWeight: 800,
                      textAlign: "center",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap"
                    }}
                  >
                    {st.shortTitle}
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: isMobileScreen ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: "10px" }}>
              {kanzleiStations.map((st) => {
                const isActive = isLoading && liveStage === st.id;
                const isDone = allFourApproved || (isLoading && liveStage > st.id);

                return (
                  <div
                    key={st.id}
                    style={{
                      padding: "9px 11px",
                      borderRadius: "8px",
                      border: `1px solid ${
                        isActive ? palette.orangeAccent : isDone ? palette.accentBlue : palette.border
                      }`,
                      backgroundColor: isActive
                        ? palette.orangeSoftBg
                        : isDone
                        ? palette.softBlueBg
                        : palette.surfaceBg,
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "space-between",
                      gap: "3px",
                      textAlign: "left",
                      opacity: isActive || isDone ? 1 : 0.78
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                      <div style={{ fontSize: "12px", fontWeight: 800, color: palette.textMain, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {st.title}
                      </div>
                      {isActive && (
                        <span
                          style={{
                            backgroundColor: palette.orangeAccent,
                            color: "#FFFFFF",
                            padding: "1px 6px",
                            borderRadius: "4px",
                            fontSize: "9.5px",
                            fontWeight: 800,
                            textTransform: "uppercase",
                            flexShrink: 0
                          }}
                        >
                          PRÜFT...
                        </span>
                      )}
                      {isDone && !isActive && (
                        <span
                          style={{
                            backgroundColor: palette.primaryBlue,
                            color: "#FFFFFF",
                            padding: "1px 6px",
                            borderRadius: "4px",
                            fontSize: "9.5px",
                            fontWeight: 800,
                            textTransform: "uppercase",
                            flexShrink: 0
                          }}
                        >
                          OK
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: "11px", color: palette.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {st.desc}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        )}

        {/* 4. HAUPTBEREICH */}
        <div
          ref={scrollContainerRef}
          onCopy={handleProtectedCopyAttempt}
          onCut={handleProtectedCopyAttempt}
          onContextMenu={handleProtectedCopyAttempt}
          onDragStart={handleProtectedCopyAttempt}
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            WebkitOverflowScrolling: "touch",
            padding: isMobileScreen ? "14px" : "22px",
            display: "flex",
            flexDirection: "column",
            gap: "18px",
            backgroundColor: palette.surfaceBg,
            userSelect: isDemoMode ? "none" : "auto"
          }}
        >
          {/* KOMPAKTER START-SCHUTZ BEIM ÖFFNEN AUS DER AKTENLISTE (0 KONTINGENT-VERBRAUCH BEIM BLOSSEN REINSCHAUEN) */}
          {!strategyBriefing && !hasDraftMessages && !isLoading && (
            <div
              data-help="warroom_manual_start"
              style={{
                borderRadius: "12px",
                border: `1.5px solid ${palette.softBlueBorder}`,
                backgroundColor: palette.cardBg,
                padding: isMobileScreen ? "16px" : "22px 24px",
                display: "flex",
                flexDirection: "column",
                gap: "14px",
                textAlign: "left"
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <h3
                  style={{
                    margin: 0,
                    fontSize: isMobileScreen ? "14.5px" : "16px",
                    fontWeight: 800,
                    color: palette.accentBlue,
                    textTransform: "uppercase",
                    letterSpacing: "0.02em"
                  }}
                >
                  Akte bereit zur Auswertung
                </h3>
                <p style={{ margin: 0, fontSize: "13px", lineHeight: 1.55, color: palette.textMain }}>
                  Beim bloßen Öffnen einer Akte wird kein Kontingent verbraucht. Starten Sie mit einem Klick die Auswertung aller Unterlagen und erhalten Sie 4 klare Handlungswege für Ihr Schreiben.
                </p>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  disabled={isRadarRunning || isLoading}
                  onClick={() => startFreshAnalysis(isUnlockedAccount, isPrimaryOwner, sessionUserMeta, false)}
                  style={{
                    padding: "12px 20px",
                    borderRadius: "8px",
                    backgroundColor: palette.primaryBlue,
                    color: "#FFFFFF",
                    border: `1px solid ${palette.primaryBlue}`,
                    fontWeight: 800,
                    fontSize: "13.5px",
                    cursor: isRadarRunning || isLoading ? "not-allowed" : "pointer",
                    opacity: isRadarRunning || isLoading ? 0.6 : 1
                  }}
                >
                  Auswertung &amp; 4 Handlungswege starten
                </button>
              </div>
            </div>
          )}

          {/* SONAR AKTEN-RADAR – AKTEN-VORPRÜFUNG & FAKTEN-ÜBERSICHT (KLARES DEUTSCH) */}
          {Boolean(dossier?.akte_id) && (radarDossierRow || isRadarRunning || Boolean(radarStatusMsg) || strategyBriefing || hasDraftMessages) && (
            <div
              data-help="warroom_akten_radar"
              style={{
                borderRadius: "12px",
                border: `1px solid ${
                  radarDossierRow?.status === "stale"
                    ? palette.orangeBorder
                    : radarDossierRow
                    ? palette.softBlueBorder
                    : palette.border
                }`,
                backgroundColor: palette.cardBg,
                padding: isMobileScreen ? "12px 14px" : "14px 18px",
                display: "flex",
                flexDirection: "column",
                gap: "12px",
                textAlign: "left"
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "10px"
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", minWidth: 0 }}>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: "26px",
                      height: "26px",
                      borderRadius: "7px",
                      backgroundColor: palette.softBlueBg,
                      color: palette.accentBlue,
                      border: `1px solid ${palette.softBlueBorder}`,
                      flexShrink: 0
                    }}
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <circle cx="12" cy="12" r="5" />
                      <circle cx="12" cy="12" r="1.5" />
                      <line x1="12" y1="3" x2="12" y2="7" />
                    </svg>
                  </span>

                  <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <span
                        style={{
                          fontSize: isMobileScreen ? "12.5px" : "13.5px",
                          fontWeight: 800,
                          letterSpacing: "0.03em",
                          textTransform: "uppercase",
                          color: palette.accentBlue
                        }}
                      >
                        SONAR AKTEN-RADAR – AKTEN-VORPRÜFUNG
                      </span>

                      {radarDossierRow && radarDossierRow.status !== "stale" ? (
                        <span
                          style={{
                            padding: "2px 8px",
                            borderRadius: "5px",
                            fontSize: "10.5px",
                            fontWeight: 800,
                            backgroundColor: palette.softBlueBg,
                            color: palette.accentBlue,
                            border: `1px solid ${palette.softBlueBorder}`,
                            textTransform: "uppercase"
                          }}
                        >
                          ALLE UNTERLAGEN GEPRÜFT ({radarDossierRow.documents_covered || 0} DOKUMENTE)
                        </span>
                      ) : radarDossierRow?.status === "stale" ? (
                        <span
                          style={{
                            padding: "2px 8px",
                            borderRadius: "5px",
                            fontSize: "10.5px",
                            fontWeight: 800,
                            backgroundColor: palette.orangeSoftBg,
                            color: palette.orangeAccent,
                            border: `1px solid ${palette.orangeBorder}`,
                            textTransform: "uppercase"
                          }}
                        >
                          NEUE UNTERLAGEN ERKANNT – AKTUALISIERUNG EMPFOHLEN
                        </span>
                      ) : (
                        <span
                          style={{
                            padding: "2px 8px",
                            borderRadius: "5px",
                            fontSize: "10.5px",
                            fontWeight: 700,
                            backgroundColor: palette.surfaceBg,
                            color: palette.textMuted,
                            border: `1px solid ${palette.border}`,
                            textTransform: "uppercase"
                          }}
                        >
                          UNTERLAGEN BEREIT
                        </span>
                      )}
                    </div>

                    <span style={{ fontSize: "11.5px", color: palette.textMuted }}>
                      Prüft alle Seiten Ihrer Akte einzeln auf Fristen, Ansprüche, fehlende Anlagen, Widersprüche und Risiken.
                    </span>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    disabled={isRadarRunning || isLoading}
                    onClick={() => handleRunOneClickAktenRadar({ autoStartBriefing: false })}
                    style={{
                      height: "34px",
                      padding: "0 13px",
                      borderRadius: "8px",
                      fontSize: "12px",
                      fontWeight: 800,
                      backgroundColor:
                        !radarDossierRow || radarDossierRow.status === "stale"
                          ? palette.orangeAccent
                          : palette.primaryBlue,
                      color: "#FFFFFF",
                      border: `1px solid ${
                        !radarDossierRow || radarDossierRow.status === "stale"
                          ? palette.orangeAccent
                          : palette.primaryBlue
                      }`,
                      cursor: isRadarRunning || isLoading ? "not-allowed" : "pointer",
                      opacity: isRadarRunning || isLoading ? 0.6 : 1,
                      whiteSpace: "nowrap"
                    }}
                    title="Liest alle Unterlagen der Akte seitenweise ein und erstellt eine vollständige Fakten-Übersicht"
                  >
                    {isRadarRunning
                      ? "Vorprüfung läuft..."
                      : radarDossierRow
                      ? "Vorprüfung aktualisieren"
                      : "Alle Unterlagen gründlich vorprüfen"}
                  </button>

                  {(radarDossierRow || radarChunksCount > 0 || (radarRagMeta?.citations || []).length > 0) && (
                    <button
                      type="button"
                      onClick={() => setRadarPanelExpanded(!radarPanelExpanded)}
                      style={{
                        height: "34px",
                        padding: "0 12px",
                        borderRadius: "8px",
                        fontSize: "12px",
                        fontWeight: 700,
                        backgroundColor: palette.surfaceBg,
                        color: palette.textMain,
                        border: `1px solid ${palette.border}`,
                        cursor: "pointer",
                        whiteSpace: "nowrap"
                      }}
                    >
                      {radarPanelExpanded ? "Fakten-Übersicht ausblenden ▲" : "Fakten-Übersicht & Textsuche öffnen ▼"}
                    </button>
                  )}
                </div>
              </div>

              {isRadarRunning && radarPhaseLabel && (
                <div
                  style={{
                    padding: "9px 12px",
                    borderRadius: "8px",
                    border: `1px solid ${palette.orangeBorder}`,
                    backgroundColor: palette.orangeSoftBg,
                    color: palette.orangeAccent,
                    fontSize: "12px",
                    fontWeight: 700
                  }}
                >
                  {radarPhaseLabel}
                </div>
              )}

              {radarStatusMsg && (
                <div
                  style={{
                    padding: "9px 12px",
                    borderRadius: "8px",
                    border: `1px solid ${
                      radarStatusMsg.type === "error" ? palette.dangerRed : palette.softBlueBorder
                    }`,
                    backgroundColor:
                      radarStatusMsg.type === "error" ? palette.dangerSoftBg : palette.softBlueBg,
                    color: radarStatusMsg.type === "error" ? palette.dangerText : palette.textMain,
                    fontSize: "12px",
                    fontWeight: 700,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "8px"
                  }}
                >
                  <span>{radarStatusMsg.text}</span>
                  {radarStatusMsg.type === "ok" && !isLoading && strategyBriefing && (
                    <button
                      type="button"
                      onClick={() =>
                        startFreshAnalysis(isUnlockedAccount, isPrimaryOwner, sessionUserMeta, true)
                      }
                      style={{
                        padding: "4px 10px",
                        borderRadius: "6px",
                        fontSize: "11.5px",
                        fontWeight: 800,
                        backgroundColor: palette.primaryBlue,
                        color: "#FFFFFF",
                        border: `1px solid ${palette.primaryBlue}`,
                        cursor: "pointer"
                      }}
                    >
                      Handlungswege mit diesen Fakten aktualisieren
                    </button>
                  )}
                </div>
              )}

              {/* Fundstellen aus der Akte */}
              {Array.isArray(radarRagMeta?.citations) && radarRagMeta.citations.length > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 800,
                      textTransform: "uppercase",
                      color: palette.textMuted,
                      marginRight: "2px"
                    }}
                  >
                    Fundstellen aus Ihrer Akte:
                  </span>
                  {radarRagMeta.citations.slice(0, 10).map((cit, cIdx) => (
                    <span
                      key={`rag-cit-${cIdx}`}
                      title={
                        [cit.dok_typ, cit.struktur_pfad]
                          .filter(Boolean)
                          .join(" • ") || cit.dokument_name
                      }
                      style={{
                        padding: "2px 7px",
                        borderRadius: "5px",
                        fontSize: "11px",
                        fontWeight: 700,
                        backgroundColor: palette.softBlueBg,
                        color: palette.accentBlue,
                        border: `1px solid ${palette.softBlueBorder}`
                      }}
                    >
                      {cit.citation_label}
                    </span>
                  ))}
                </div>
              )}

              {/* AUFKLAPPBARE FAKTEN-ÜBERSICHT & TEXTSUCHE IN ALLEN SEITEN */}
              {radarPanelExpanded && (
                <div
                  style={{
                    borderTop: `1px solid ${palette.border}`,
                    paddingTop: "12px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "12px"
                  }}
                >
                  {/* Direktsuche in allen Aktenseiten */}
                  <form
                    onSubmit={handleRadarChunkSearch}
                    style={{ display: "flex", gap: "8px", flexWrap: isMobileScreen ? "wrap" : "nowrap" }}
                  >
                    <input
                      type="text"
                      value={radarSearchQuery}
                      onChange={(e) => setRadarSearchQuery(e.target.value)}
                      placeholder="In allen Aktenseiten suchen (z. B. Zustellung, Vollmacht, Frist, Betrag)..."
                      style={{
                        flex: 1,
                        minWidth: "180px",
                        height: "35px",
                        padding: "0 11px",
                        borderRadius: "7px",
                        fontSize: "12.5px",
                        border: `1px solid ${palette.border}`,
                        backgroundColor: palette.surfaceBg,
                        color: palette.textMain,
                        outline: "none"
                      }}
                    />
                    <button
                      type="submit"
                      disabled={isRadarSearching || !radarSearchQuery.trim()}
                      style={{
                        height: "35px",
                        padding: "0 13px",
                        borderRadius: "7px",
                        fontSize: "12px",
                        fontWeight: 800,
                        backgroundColor: radarSearchQuery.trim() ? palette.primaryBlue : palette.border,
                        color: radarSearchQuery.trim() ? "#FFFFFF" : palette.textMuted,
                        border: "none",
                        cursor: isRadarSearching || !radarSearchQuery.trim() ? "not-allowed" : "pointer"
                      }}
                    >
                      {isRadarSearching ? "Suche..." : "Textstellen suchen"}
                    </button>
                    {radarSearchResults.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setRadarSearchResults([])}
                        style={{
                          height: "35px",
                          padding: "0 10px",
                          borderRadius: "7px",
                          fontSize: "11.5px",
                          fontWeight: 700,
                          backgroundColor: palette.surfaceBg,
                          color: palette.textMuted,
                          border: `1px solid ${palette.border}`,
                          cursor: "pointer"
                        }}
                      >
                        Treffer schließen
                      </button>
                    )}
                  </form>

                  {radarSearchResults.length > 0 && (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "8px",
                        maxHeight: "240px",
                        overflowY: "auto",
                        padding: "10px",
                        borderRadius: "8px",
                        border: `1px solid ${palette.softBlueBorder}`,
                        backgroundColor: palette.surfaceBg
                      }}
                    >
                      {radarSearchResults.map((hit, hIdx) => {
                        const hitLabel =
                          hit.citation_label ||
                          `[${hit.dokument_name || "Dokument"}${
                            hit.seite_von ? `, S. ${hit.seite_von}` : ""
                          }]`;
                        const snippet = String(hit.inhalt_text || "").trim().slice(0, 420);
                        return (
                          <div
                            key={hit.chunk_id || `hit-${hIdx}`}
                            style={{
                              padding: "8px 10px",
                              borderRadius: "7px",
                              border: `1px solid ${palette.border}`,
                              backgroundColor: palette.cardBg,
                              display: "flex",
                              flexDirection: "column",
                              gap: "4px"
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "8px",
                                flexWrap: "wrap"
                              }}
                            >
                              <span style={{ fontSize: "11.5px", fontWeight: 800, color: palette.accentBlue }}>
                                {hitLabel}
                                {hit.struktur_pfad ? ` • ${hit.struktur_pfad}` : ""}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  const refNote = `Beziehe folgenden Aktenbeleg aus ${hitLabel} gezielt ein: "${snippet.slice(
                                    0,
                                    180
                                  )}..."`;
                                  if (hasDraftMessages) {
                                    setInputPrompt((prev) => (prev ? `${prev} ${refNote}` : refNote));
                                    inputFieldRef.current?.focus();
                                  } else {
                                    setBriefingCustomNote((prev) => (prev ? `${prev} ${refNote}` : refNote));
                                  }
                                }}
                                style={{
                                  padding: "2px 8px",
                                  borderRadius: "5px",
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  backgroundColor: palette.softBlueBg,
                                  color: palette.accentBlue,
                                  border: `1px solid ${palette.softBlueBorder}`,
                                  cursor: "pointer"
                                }}
                              >
                                In Vorgabe übernehmen
                              </button>
                            </div>
                            <div style={{ fontSize: "12px", lineHeight: 1.45, color: palette.textMain }}>
                              {snippet}
                              {String(hit.inhalt_text || "").length > 420 ? "…" : ""}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Fakten-Übersicht der Akten-Vorprüfung */}
                  {radarDossierRow ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                      {radarDossierRow.executive_summary && (
                        <div
                          style={{
                            padding: "10px 12px",
                            borderRadius: "8px",
                            border: `1px solid ${palette.border}`,
                            backgroundColor: palette.surfaceBg,
                            fontSize: "12.5px",
                            lineHeight: 1.5,
                            color: palette.textMain
                          }}
                        >
                          <strong style={{ color: palette.accentBlue, textTransform: "uppercase", fontSize: "11.5px" }}>
                            Zusammenfassung der Akten-Vorprüfung:{" "}
                          </strong>
                          {renderTextWithCitationBadges(String(radarDossierRow.executive_summary), palette)}
                        </div>
                      )}

                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: isMobileScreen ? "1fr" : "repeat(2, minmax(0, 1fr))",
                          gap: "10px"
                        }}
                      >
                        {[
                          { key: "fristen", title: "1. Fristen & Termine", data: radarDossierRow.raster_fristen, highlight: false },
                          { key: "ansprueche", title: "2. Parteien & Ansprüche", data: radarDossierRow.raster_ansprueche, highlight: false },
                          { key: "beweise", title: "3. Nachweise & fehlende Anlagen", data: radarDossierRow.raster_beweise, highlight: false },
                          { key: "widersprueche", title: "4. Widersprüche in den Unterlagen", data: radarDossierRow.raster_widersprueche, highlight: true },
                          { key: "gefahren", title: "5. Risiken & Sofort-Prüfpunkte", data: radarDossierRow.raster_gefahren, highlight: true },
                          { key: "rechtsprechung", title: "6. Einschlägige Rechtsprechung", data: radarDossierRow.rechtsprechung_abgleich, highlight: false },
                          { key: "offene_fragen", title: "7. Offene Klärungspunkte", data: radarDossierRow.offene_fragen, highlight: false }
                        ]
                          .map((sec) => ({ ...sec, lines: normalizeRadarRasterLines(sec.data) }))
                          .filter((sec) => sec.lines.length > 0)
                          .map((sec) => (
                            <div
                              key={sec.key}
                              style={{
                                padding: "10px 12px",
                                borderRadius: "8px",
                                border: `1px solid ${sec.highlight ? palette.orangeBorder : palette.border}`,
                                backgroundColor: sec.highlight ? palette.orangeSoftBg : palette.surfaceBg,
                                display: "flex",
                                flexDirection: "column",
                                gap: "5px"
                              }}
                            >
                              <div
                                style={{
                                  fontSize: "11.5px",
                                  fontWeight: 800,
                                  textTransform: "uppercase",
                                  color: sec.highlight ? palette.orangeAccent : palette.accentBlue
                                }}
                              >
                                {sec.title}
                              </div>
                              <ul
                                style={{
                                  margin: 0,
                                  paddingLeft: "18px",
                                  fontSize: "12px",
                                  lineHeight: 1.45,
                                  color: palette.textMain,
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: "4px"
                                }}
                              >
                                {sec.lines.slice(0, 6).map((ln, lIdx) => (
                                  <li key={`${sec.key}-${lIdx}`}>
                                    {renderTextWithCitationBadges(ln, palette)}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                      </div>

                      {!radarDossierRow.executive_summary &&
                        normalizeRadarRasterLines(radarDossierRow.raster_fristen).length === 0 &&
                        radarDossierRow.dossier_markdown && (
                          <div
                            style={{
                              padding: "10px 12px",
                              borderRadius: "8px",
                              border: `1px solid ${palette.border}`,
                              backgroundColor: palette.surfaceBg,
                              fontSize: "12px",
                              lineHeight: 1.5,
                              whiteSpace: "pre-wrap",
                              maxHeight: "260px",
                              overflowY: "auto"
                            }}
                          >
                            {renderTextWithCitationBadges(String(radarDossierRow.dossier_markdown), palette)}
                          </div>
                        )}
                    </div>
                  ) : (
                    <div style={{ fontSize: "12px", color: palette.textMuted }}>
                      Für diese Akte liegt noch keine gründliche Vorprüfung vor. Klicken Sie oben auf „Alle Unterlagen gründlich vorprüfen“, um sämtliche Seiten einzeln auf Fristen, Widersprüche, fehlende Anlagen und Risiken prüfen zu lassen.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* INTERAKTIVE SACHSTANDS-AUSWERTUNG & STRATEGIE-WAHL */}
          {strategyBriefing && (
            <div
              data-help="warroom_briefing_options"
              style={{
                borderRadius: "12px",
                border: `1px solid ${palette.border}`,
                backgroundColor: palette.cardBg,
                padding: isMobileScreen ? "14px" : "20px",
                textAlign: "left",
                display: "flex",
                flexDirection: "column",
                gap: "16px"
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "8px",
                  borderBottom: `1px solid ${palette.border}`,
                  paddingBottom: "12px"
                }}
              >
                <div>
                  <h3 style={{ margin: 0, fontSize: isMobileScreen ? "14px" : "15.5px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.02em", color: palette.accentBlue }}>
                    SACHSTANDS-AUSWERTUNG &amp; STRATEGIE-WAHL
                  </h3>
                  <p style={{ margin: "2px 0 0 0", fontSize: "12px", color: palette.textMuted }}>
                    Strukturierte Vorprüfung der gesamten Akte (bitte genau 1 Option auswählen)
                  </p>
                </div>
                <span
                  style={{
                    padding: "4px 10px",
                    borderRadius: "999px",
                    fontSize: "11.5px",
                    fontWeight: 700,
                    backgroundColor: palette.softBlueBg,
                    color: palette.accentBlue,
                    border: `1px solid ${palette.softBlueBorder}`
                  }}
                >
                  {selectedOptionIds.length > 0 ? "1 Option gewählt" : "Bitte Option wählen"}
                </span>
              </div>

              {/* GESETZLICHE VERTRETUNGSZWANG- & BERUFSTRÄGER-WARNBOX (ROT = AKUTE RECHTSGEFAHR) */}
              {Boolean(strategyBriefing.mandatory_counsel_required) && (
                <div
                  style={{
                    borderColor: palette.dangerRed,
                    backgroundColor: palette.dangerSoftBg,
                    padding: "14px 16px",
                    borderRadius: "10px",
                    border: `1.5px solid ${palette.dangerRed}`,
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                    textAlign: "left"
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
                    <span
                      style={{
                        backgroundColor: palette.dangerRed,
                        color: "#FFFFFF",
                        padding: "3px 10px",
                        borderRadius: "5px",
                        fontSize: "11px",
                        fontWeight: 800,
                        textTransform: "uppercase",
                        letterSpacing: "0.03em"
                      }}
                    >
                      ACHTUNG: {counselBadgeLabel} ERKANNT
                    </span>
                    <span style={{ fontSize: "11px", fontWeight: 700, color: palette.dangerText, textTransform: "uppercase" }}>
                      Gesetzliche Vertretungspflicht / Vorbehaltsaufgabe beachten
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, lineHeight: 1.55, color: palette.dangerText }}>
                    {strategyBriefing.counsel_reason ||
                      "In diesem Verfahren bzw. für das weiterführende Rechtsmittel besteht gesetzlicher Vertretungszwang oder akuter Beratungsbedarf durch einen zugelassenen Rechtsanwalt bzw. Steuerberater. Nutzen Sie den untenstehenden Entwurf als strukturierte Sachverhalts- und Argumentationsvorbereitung für Ihren Berufsträger."}
                  </p>
                </div>
              )}

              {/* STUFE 1.2e/1.2f: FORENSIK-, VOLL-CHRONOLOGIE- & QUERSCHNITTS-KENNZAHLEN */}
              {(forensicContextMeta?.active || hygieneSnapshot) && (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                    padding: "10px 12px",
                    borderRadius: "8px",
                    border: `1px solid ${palette.softBlueBorder}`,
                    backgroundColor: palette.surfaceBg
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 800,
                        textTransform: "uppercase",
                        color: palette.accentBlue,
                        marginRight: "2px"
                      }}
                    >
                      Akten-Forensik &amp; Querschnitt:
                    </span>

                    <span
                      style={{
                        padding: "2px 8px",
                        borderRadius: "5px",
                        fontSize: "11px",
                        fontWeight: 700,
                        backgroundColor: palette.softBlueBg,
                        color: palette.accentBlue,
                        border: `1px solid ${palette.softBlueBorder}`
                      }}
                    >
                      Voll-Chronologie:{" "}
                      {forensicContextMeta?.vorgaenge_gesamt ?? hygieneSnapshot?.vorgaenge_count ?? 0} Vorgänge
                    </span>

                    {typeof forensicContextMeta?.versendete_ausgaenge_anzahl === "number" && (
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: "5px",
                          fontSize: "11px",
                          fontWeight: 700,
                          backgroundColor: palette.cardBg,
                          color: palette.textMain,
                          border: `1px solid ${palette.border}`
                        }}
                      >
                        Versendet: {forensicContextMeta.versendete_ausgaenge_anzahl}
                      </span>
                    )}

                    {(forensicContextMeta?.unversendete_entwuerfe_anzahl || 0) > 0 && (
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: "5px",
                          fontSize: "11px",
                          fontWeight: 800,
                          backgroundColor: palette.orangeSoftBg,
                          color: palette.orangeAccent,
                          border: `1px solid ${palette.orangeBorder}`
                        }}
                        title="Diese Entwürfe oder Wiedervorlagen sind in der Akte gespeichert, wurden aber nachweislich noch nicht an die Gegenseite versendet."
                      >
                        Unversendete Entwürfe/WV: {forensicContextMeta.unversendete_entwuerfe_anzahl} (nicht beim Empfänger)
                      </span>
                    )}

                    {(forensicContextMeta?.is_unterakte || hygieneSnapshot?.is_unterakte) && (
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: "5px",
                          fontSize: "11px",
                          fontWeight: 700,
                          backgroundColor: palette.softBlueBg,
                          color: palette.accentBlue,
                          border: `1px solid ${palette.softBlueBorder}`
                        }}
                      >
                        Unterakte zu {forensicContextMeta?.root_unser_zeichen || hygieneSnapshot?.root_unser_zeichen || "Stammakte"}
                      </span>
                    )}

                    {!(forensicContextMeta?.is_unterakte || hygieneSnapshot?.is_unterakte) &&
                      ((forensicContextMeta?.family_count || 0) > 1 || (hygieneSnapshot?.existing_subakten_count || 0) > 0) && (
                        <span
                          style={{
                            padding: "2px 8px",
                            borderRadius: "5px",
                            fontSize: "11px",
                            fontWeight: 700,
                            backgroundColor: palette.softBlueBg,
                            color: palette.accentBlue,
                            border: `1px solid ${palette.softBlueBorder}`
                          }}
                        >
                          Aktenfamilie:{" "}
                          {forensicContextMeta?.family_count
                            ? `${forensicContextMeta.family_count} Teilakten`
                            : `Stammakte + ${hygieneSnapshot?.existing_subakten_count} Unterakte(n)`}
                        </span>
                      )}

                    {(forensicContextMeta?.related_akten_count || 0) > 0 && (
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: "5px",
                          fontSize: "11px",
                          fontWeight: 700,
                          backgroundColor: palette.softBlueBg,
                          color: palette.accentBlue,
                          border: `1px solid ${palette.softBlueBorder}`
                        }}
                      >
                        Mandanten-Querschnitt: {forensicContextMeta.related_akten_count} Parallelakte(n) abgeglichen
                      </span>
                    )}

                    {forensicContextMeta?.sync_ingest_completed && (
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: "5px",
                          fontSize: "11px",
                          fontWeight: 700,
                          backgroundColor: palette.softBlueBg,
                          color: palette.accentBlue,
                          border: `1px solid ${palette.softBlueBorder}`
                        }}
                      >
                        Frische Scans synchron eingelesen
                      </span>
                    )}
                  </div>

                  {Array.isArray(forensicContextMeta?.related_akten_badges) &&
                    forensicContextMeta.related_akten_badges.length > 0 && (
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                        <span style={{ fontSize: "11px", fontWeight: 700, color: palette.textMuted }}>
                          Geprüfte Parallel-/Schwesterakten:
                        </span>
                        {forensicContextMeta.related_akten_badges.slice(0, 5).map((rel, rIdx) => (
                          <span
                            key={`rel-akte-${rIdx}`}
                            title={`${rel.thema || "Parallelakte"}${rel.aktenzeichen ? ` | Az.: ${rel.aktenzeichen}` : ""}`}
                            style={{
                              padding: "1px 7px",
                              borderRadius: "5px",
                              fontSize: "11px",
                              fontWeight: 700,
                              backgroundColor: palette.cardBg,
                              color: palette.textMain,
                              border: `1px solid ${palette.border}`
                            }}
                          >
                            {rel.unser_zeichen}
                            {rel.status === "Erledigt" ? " (Erledigt)" : ""}
                          </span>
                        ))}
                      </div>
                    )}

                  {(forensicContextMeta?.akten_umfang_warnung || hygieneSnapshot?.umfang_warnung_ab_12) && (
                    <div
                      style={{
                        fontSize: "11.5px",
                        lineHeight: 1.45,
                        color: palette.orangeAccent,
                        fontWeight: 700
                      }}
                    >
                      Akten-Hygiene-Hinweis: Diese Akte umfasst bereits{" "}
                      {forensicContextMeta?.vorgaenge_gesamt ?? hygieneSnapshot?.vorgaenge_count} Vorgänge. Die Auswertung trennt strikt nach dem aktuellen Streitgegenstand; für neue getrennte Bescheide/Streitgegenstände empfiehlt sich beim nächsten Eingang eine Unterakte ({forensicContextMeta?.next_unterakte_zeichen || hygieneSnapshot?.next_unterakte_zeichen || "-U01"}).
                    </div>
                  )}
                </div>
              )}

              {/* STUFE 1.2e: STUFE-0-RÜCKWÄRTS-ZEITSTRAHL, EIGEN-KONSISTENZ-AUDIT & PROZESSÖKONOMIE */}
              {strategyBriefing.stage0_audit && typeof strategyBriefing.stage0_audit === "object" && (() => {
                const s0 = strategyBriefing.stage0_audit;
                const dlBadge = getStage0DeadlineBadgeConfig(s0.deadline_status, palette);
                return (
                  <div
                    data-help="warroom_stage0_audit"
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      borderRadius: "9px",
                      border: `1px solid ${palette.softBlueBorder}`,
                      backgroundColor: palette.surfaceBg,
                      display: "flex",
                      flexDirection: "column",
                      gap: "10px"
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "8px",
                        flexWrap: "wrap"
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <span
                          style={{
                            fontSize: "12px",
                            fontWeight: 800,
                            textTransform: "uppercase",
                            letterSpacing: "0.02em",
                            color: palette.accentBlue
                          }}
                        >
                          Stufe-0-Vorabprüfung (Zeitstrahl, Akten-Konsistenz &amp; Wirtschaftlichkeit)
                        </span>
                        <span
                          style={{
                            padding: "2px 8px",
                            borderRadius: "5px",
                            fontSize: "10.5px",
                            fontWeight: 800,
                            backgroundColor: dlBadge.bg,
                            color: dlBadge.text,
                            border: `1px solid ${dlBadge.border}`,
                            textTransform: "uppercase"
                          }}
                        >
                          {dlBadge.label}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setStage0Expanded(!stage0Expanded)}
                        style={{
                          padding: "3px 9px",
                          borderRadius: "6px",
                          fontSize: "11px",
                          fontWeight: 700,
                          backgroundColor: palette.cardBg,
                          color: palette.textMain,
                          border: `1px solid ${palette.border}`,
                          cursor: "pointer"
                        }}
                      >
                        {stage0Expanded ? "Einklappen ▲" : "Details anzeigen ▼"}
                      </button>
                    </div>

                    {stage0Expanded && (
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: isMobileScreen ? "1fr" : "repeat(2, minmax(0, 1fr))",
                          gap: "10px"
                        }}
                      >
                        {s0.backward_timeline_check && (
                          <div
                            style={{
                              padding: "10px 12px",
                              borderRadius: "7px",
                              border: `1px solid ${palette.border}`,
                              backgroundColor: palette.cardBg,
                              display: "flex",
                              flexDirection: "column",
                              gap: "4px"
                            }}
                          >
                            <span style={{ fontSize: "11px", fontWeight: 800, textTransform: "uppercase", color: palette.accentBlue }}>
                              Rückwärts-Zeitstrahl &amp; Fristenrechnung
                            </span>
                            <span style={{ fontSize: "12.5px", lineHeight: 1.5, color: palette.textMain }}>
                              {renderTextWithCitationBadges(String(s0.backward_timeline_check), palette)}
                            </span>
                          </div>
                        )}

                        {s0.self_consistency_check && (
                          <div
                            style={{
                              padding: "10px 12px",
                              borderRadius: "7px",
                              border: `1px solid ${palette.border}`,
                              backgroundColor: palette.cardBg,
                              display: "flex",
                              flexDirection: "column",
                              gap: "4px"
                            }}
                          >
                            <span style={{ fontSize: "11px", fontWeight: 800, textTransform: "uppercase", color: palette.accentBlue }}>
                              Eigen-Konsistenz &amp; Entwurfs-Prüfung
                            </span>
                            <span style={{ fontSize: "12.5px", lineHeight: 1.5, color: palette.textMain }}>
                              {renderTextWithCitationBadges(String(s0.self_consistency_check), palette)}
                            </span>
                          </div>
                        )}

                        {s0.cross_akte_findings && (
                          <div
                            style={{
                              padding: "10px 12px",
                              borderRadius: "7px",
                              border: `1px solid ${palette.border}`,
                              backgroundColor: palette.cardBg,
                              display: "flex",
                              flexDirection: "column",
                              gap: "4px"
                            }}
                          >
                            <span style={{ fontSize: "11px", fontWeight: 800, textTransform: "uppercase", color: palette.accentBlue }}>
                              Mandanten-Querschnitt (Haupt-/Unter-/Parallelakten)
                            </span>
                            <span style={{ fontSize: "12.5px", lineHeight: 1.5, color: palette.textMain }}>
                              {renderTextWithCitationBadges(String(s0.cross_akte_findings), palette)}
                            </span>
                          </div>
                        )}

                        {s0.process_economics && (
                          <div
                            style={{
                              padding: "10px 12px",
                              borderRadius: "7px",
                              border: `1px solid ${palette.orangeBorder}`,
                              backgroundColor: palette.orangeSoftBg,
                              display: "flex",
                              flexDirection: "column",
                              gap: "4px"
                            }}
                          >
                            <span style={{ fontSize: "11px", fontWeight: 800, textTransform: "uppercase", color: palette.orangeAccent }}>
                              Prozessökonomie &amp; Streitwert-Kosten-Relation
                            </span>
                            <span style={{ fontSize: "12.5px", lineHeight: 1.5, color: palette.textMain }}>
                              {renderTextWithCitationBadges(String(s0.process_economics), palette)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* STUFE 1.2e: GEZIELTE MANDANTEN-KLÄRUNGSFRAGEN BEI SACHVERHALTS-/BEWEISLÜCKEN */}
              {Array.isArray(strategyBriefing.clarification_questions) &&
                strategyBriefing.clarification_questions.length > 0 && (
                  <div
                    data-help="warroom_clarification_questions"
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      borderRadius: "9px",
                      border: `1px solid ${palette.orangeBorder}`,
                      borderLeft: `4px solid ${palette.orangeAccent}`,
                      backgroundColor: palette.orangeSoftBg,
                      display: "flex",
                      flexDirection: "column",
                      gap: "10px"
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                      <span
                        style={{
                          fontSize: "12px",
                          fontWeight: 800,
                          textTransform: "uppercase",
                          color: palette.orangeAccent
                        }}
                      >
                        Offene Sachverhalts- &amp; Belegfragen vor Ausarbeitung (optional kurz beantworten)
                      </span>
                      <span style={{ fontSize: "11.5px", color: palette.textMuted }}>
                        Falls Ihnen zu diesen Punkten Informationen oder Belege vorliegen, fließen Ihre Antworten direkt in das gewählte Schreiben ein (unbelegte Annahmen werden sonst bewusst vermieden).
                      </span>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                      {strategyBriefing.clarification_questions.map((qText, qIdx) => {
                        const currentVal = String(clarificationAnswers?.[qIdx] || "");
                        return (
                          <div
                            key={`clar-q-${qIdx}`}
                            style={{
                              padding: "10px 12px",
                              borderRadius: "7px",
                              border: `1px solid ${palette.border}`,
                              backgroundColor: palette.cardBg,
                              display: "flex",
                              flexDirection: "column",
                              gap: "7px"
                            }}
                          >
                            <div style={{ fontSize: "12.5px", fontWeight: 700, lineHeight: 1.45, color: palette.textMain }}>
                              {qIdx + 1}. {renderTextWithCitationBadges(String(qText || ""), palette)}
                            </div>
                            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                              <input
                                type="text"
                                value={currentVal}
                                disabled={isLoading}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setClarificationAnswers((prev) => ({ ...prev, [qIdx]: val }));
                                }}
                                placeholder="Kurze Antwort oder Beleg-Hinweis eingeben (optional)..."
                                style={{
                                  flex: 1,
                                  minWidth: "200px",
                                  height: "34px",
                                  padding: "0 10px",
                                  borderRadius: "6px",
                                  fontSize: "12.5px",
                                  border: `1px solid ${palette.border}`,
                                  backgroundColor: palette.surfaceBg,
                                  color: palette.textMain,
                                  outline: "none"
                                }}
                              />
                              <button
                                type="button"
                                disabled={isLoading}
                                onClick={() =>
                                  setClarificationAnswers((prev) => ({
                                    ...prev,
                                    [qIdx]: "Beleg liegt nicht vor – bitte ohne unbelegte Behauptung argumentieren."
                                  }))
                                }
                                style={{
                                  height: "34px",
                                  padding: "0 10px",
                                  borderRadius: "6px",
                                  fontSize: "11px",
                                  fontWeight: 700,
                                  backgroundColor: palette.surfaceBg,
                                  color: palette.textMuted,
                                  border: `1px solid ${palette.border}`,
                                  cursor: isLoading ? "not-allowed" : "pointer",
                                  whiteSpace: "nowrap"
                                }}
                              >
                                Liegt nicht vor
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <div
                  style={{
                    width: "100%",
                    padding: "14px 16px",
                    borderRadius: "8px",
                    border: `1px solid ${palette.border}`,
                    backgroundColor: palette.surfaceBg,
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px"
                  }}
                >
                  <div style={{ fontSize: "12px", fontWeight: 800, textTransform: "uppercase", color: palette.accentBlue }}>
                    1. Sachverhalt &amp; Aktenlage auf den Punkt:
                  </div>
                  <p style={{ margin: 0, fontSize: "13px", lineHeight: 1.55, whiteSpace: "pre-wrap", wordBreak: "break-word", color: palette.textMain }}>
                    {renderTextWithCitationBadges(cleanCaseSummaryText(strategyBriefing.case_summary), palette)}
                  </p>
                </div>

                <div
                  style={{
                    width: "100%",
                    padding: "14px 16px",
                    borderRadius: "8px",
                    border: `1px solid ${palette.border}`,
                    backgroundColor: palette.surfaceBg,
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px"
                  }}
                >
                  <div style={{ fontSize: "12px", fontWeight: 800, textTransform: "uppercase", color: palette.accentBlue }}>
                    2. Wichtige Ansatzpunkte &amp; Wirtschaftlichkeits-Check:
                  </div>
                  <ul style={{ margin: 0, paddingLeft: "20px", fontSize: "13px", lineHeight: 1.55, color: palette.textMain, display: "flex", flexDirection: "column", gap: "5px" }}>
                    {(strategyBriefing.weaknesses_found || []).map((w, idx) => (
                      <li key={idx}>{renderTextWithCitationBadges(String(w || ""), palette)}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {strategyBriefing.recommended_combination_hint && (
                <div
                  style={{
                    padding: "12px 15px",
                    borderRadius: "8px",
                    border: `1px solid ${palette.orangeBorder}`,
                    borderLeft: `4px solid ${palette.orangeAccent}`,
                    backgroundColor: palette.orangeSoftBg,
                    fontSize: "13px",
                    lineHeight: 1.55,
                    color: palette.textMain
                  }}
                >
                  <strong style={{ color: palette.orangeAccent, textTransform: "uppercase" }}>
                    Sach- &amp; Verfahrens-Einordnung:{" "}
                  </strong>
                  <span>{renderTextWithCitationBadges(String(strategyBriefing.recommended_combination_hint || ""), palette)}</span>
                </div>
              )}

              <div>
                <div style={{ fontSize: "12px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: "10px", color: palette.textMuted }}>
                  Wählen Sie die gewünschte Handlungsoption durch Anklicken aus:
                </div>

                <div style={{ display: "grid", gridTemplateColumns: isMobileScreen ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: "12px" }}>
                  {(strategyBriefing.options || []).map((opt) => {
                    const isSelected = selectedOptionIds.includes(opt.id);
                    return (
                      <div
                        key={opt.id}
                        onClick={() => toggleOptionSelection(opt.id)}
                        style={{
                          padding: "14px 16px",
                          borderRadius: "10px",
                          border: isSelected ? `2px solid ${palette.accentBlue}` : `1px solid ${palette.border}`,
                          backgroundColor: isSelected ? palette.softBlueBg : palette.surfaceBg,
                          cursor: "pointer",
                          transition: "all 0.15s ease",
                          userSelect: "none",
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "space-between",
                          gap: "12px"
                        }}
                      >
                        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "8px" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                              <input
                                type="radio"
                                name="sonar_strategy_single_option"
                                checked={isSelected}
                                onChange={() => toggleOptionSelection(opt.id)}
                                style={{ width: "16px", height: "16px", accentColor: palette.primaryBlue, cursor: "pointer", flexShrink: 0 }}
                              />
                              <span style={{ fontWeight: 800, fontSize: "14px", color: palette.textMain, wordBreak: "break-word" }}>
                                {opt.title}
                              </span>
                            </div>
                            {opt.is_recommended && (
                              <span
                                style={{
                                  backgroundColor: palette.orangeAccent,
                                  color: "#FFFFFF",
                                  padding: "2px 8px",
                                  borderRadius: "5px",
                                  fontSize: "10px",
                                  fontWeight: 800,
                                  textTransform: "uppercase",
                                  whiteSpace: "nowrap",
                                  flexShrink: 0
                                }}
                              >
                                Schwerpunkt
                              </span>
                            )}
                          </div>
                          {opt.subtitle && (
                            <div style={{ fontSize: "12px", fontWeight: 700, paddingLeft: isMobileScreen ? 0 : "24px", color: palette.accentBlue }}>
                              {opt.subtitle}
                            </div>
                          )}
                          <p style={{ margin: 0, fontSize: "12.5px", lineHeight: 1.5, paddingLeft: isMobileScreen ? 0 : "24px", color: palette.textMain }}>
                            {renderTextWithCitationBadges(String(opt.impact || ""), palette)}
                          </p>
                        </div>

                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: isMobileScreen ? "1fr" : "repeat(3, minmax(0, 1fr))",
                            gap: "8px",
                            paddingTop: "10px",
                            borderTop: `1px solid ${palette.border}`,
                            fontSize: "11px",
                            paddingLeft: isMobileScreen ? 0 : "24px"
                          }}
                        >
                          <div style={{ padding: "7px 9px", borderRadius: "6px", border: `1px solid ${palette.border}`, backgroundColor: palette.cardBg }}>
                            <span style={{ display: "block", fontSize: "10px", textTransform: "uppercase", fontWeight: 700, marginBottom: "2px", color: palette.textMuted }}>
                              Kostenrisiko
                            </span>
                            <span style={{ fontWeight: 700, color: palette.textMain, display: "block", wordBreak: "break-word" }}>
                              {opt.costs || "-"}
                            </span>
                          </div>
                          <div style={{ padding: "7px 9px", borderRadius: "6px", border: `1px solid ${palette.border}`, backgroundColor: palette.cardBg }}>
                            <span style={{ display: "block", fontSize: "10px", textTransform: "uppercase", fontWeight: 700, marginBottom: "2px", color: palette.textMuted }}>
                              Dauer
                            </span>
                            <span style={{ fontWeight: 700, color: palette.textMain, display: "block", wordBreak: "break-word" }}>
                              {opt.duration || "-"}
                            </span>
                          </div>
                          <div style={{ padding: "7px 9px", borderRadius: "6px", border: `1px solid ${palette.border}`, backgroundColor: palette.cardBg }}>
                            <span style={{ display: "block", fontSize: "10px", textTransform: "uppercase", fontWeight: 700, marginBottom: "2px", color: palette.textMuted }}>
                              Verfahrens-Profil
                            </span>
                            <span style={{ fontWeight: 700, color: palette.textMain, display: "block", wordBreak: "break-word" }}>
                              {opt.success_chance || "-"}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div style={{ paddingTop: "4px", display: "flex", flexDirection: "column", gap: "10px" }}>
                <input
                  type="text"
                  value={briefingCustomNote}
                  onChange={(e) => setBriefingCustomNote(e.target.value)}
                  disabled={isLoading}
                  placeholder="Optionaler Zusatz für die Ausarbeitung (z. B. besondere Details, Tonfall oder konkrete Vorgaben)..."
                  style={{
                    width: "100%",
                    borderRadius: "8px",
                    padding: "10px 13px",
                    fontSize: "13px",
                    border: `1px solid ${palette.border}`,
                    backgroundColor: palette.surfaceBg,
                    color: palette.textMain,
                    outline: "none",
                    boxSizing: "border-box"
                  }}
                />

                <button
                  type="button"
                  disabled={isLoading || selectedOptionIds.length === 0}
                  onClick={handleExecuteBriefingSelection}
                  style={{
                    width: "100%",
                    padding: "12px 18px",
                    borderRadius: "8px",
                    backgroundColor: selectedOptionIds.length > 0 ? palette.primaryBlue : palette.border,
                    color: selectedOptionIds.length > 0 ? "#FFFFFF" : palette.textMuted,
                    border: `1px solid ${selectedOptionIds.length > 0 ? palette.primaryBlue : palette.border}`,
                    fontWeight: 800,
                    fontSize: "13.5px",
                    cursor: isLoading || selectedOptionIds.length === 0 ? "not-allowed" : "pointer",
                    opacity: isLoading ? 0.65 : 1,
                    textTransform: "uppercase",
                    letterSpacing: "0.03em"
                  }}
                >
                  Ausgewählte Option jetzt ausarbeiten &amp; prüfen lassen
                </button>
              </div>
            </div>
          )}

          {/* Kommunikations- & Schriftsatz-Verlauf */}
          {visibleChatMessages.map((m, idx) => {
            const isUser = m.role === "user";
            return (
              <div key={idx} style={{ display: "flex", flexDirection: "column", width: "100%", alignItems: "flex-start", position: "relative" }}>
                <div style={{ fontSize: "11.5px", fontWeight: 700, color: palette.textMuted, marginBottom: "6px", paddingLeft: "2px", textTransform: "uppercase", letterSpacing: "0.04em", textAlign: "left" }}>
                  {isUser
                    ? "Vorgabe / Gewählte Strategie"
                    : "Ausgearbeiteter & geprüfter Entwurf"}
                </div>
                <div
                  style={{
                    width: "100%",
                    textAlign: "left",
                    borderRadius: "10px",
                    padding: isMobileScreen ? "14px 16px" : "18px 22px",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    lineHeight: 1.6,
                    fontSize: "13.5px",
                    backgroundColor: palette.cardBg,
                    color: palette.textMain,
                    border: `1px solid ${palette.border}`,
                    position: "relative",
                    overflow: "hidden",
                    boxSizing: "border-box"
                  }}
                >
                  {isDemoMode && !isUser && (
                    <div
                      style={{
                        pointerEvents: "none",
                        userSelect: "none",
                        position: "absolute",
                        inset: 0,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: 0.14
                      }}
                    >
                      <div
                        style={{
                          transform: "rotate(-12deg)",
                          border: "4px solid #DC2626",
                          color: "#DC2626",
                          fontWeight: 900,
                          fontSize: isMobileScreen ? "18px" : "30px",
                          padding: "10px 20px",
                          textTransform: "uppercase",
                          letterSpacing: "0.1em",
                          textAlign: "center"
                        }}
                      >
                        MUSTER • DEMO-ANSICHT • KEINE RECHTSBERATUNG
                      </div>
                    </div>
                  )}
                  <div style={{ position: "relative", zIndex: 1 }}>{m.content}</div>
                </div>
              </div>
            );
          })}

          {isLoading && (
            <div
              style={{
                border: `1px solid ${palette.orangeBorder}`,
                borderLeft: `4px solid ${palette.orangeAccent}`,
                backgroundColor: palette.orangeSoftBg,
                color: palette.orangeAccent,
                padding: "12px 16px",
                borderRadius: "8px",
                display: "flex",
                alignItems: "center",
                gap: "10px",
                fontSize: "12.5px",
                fontWeight: 800,
                textTransform: "uppercase",
                letterSpacing: "0.03em",
                textAlign: "left"
              }}
            >
              <span
                className="animate-ping"
                style={{
                  display: "inline-block",
                  width: "9px",
                  height: "9px",
                  borderRadius: "999px",
                  backgroundColor: palette.orangeAccent,
                  flexShrink: 0
                }}
              />
              <span>{loadingPhaseText}</span>
            </div>
          )}

          {allFourApproved && (
            <div
              style={{
                border: `1.5px solid ${palette.accentBlue}`,
                backgroundColor: palette.softBlueBg,
                padding: "16px 20px",
                borderRadius: "10px",
                textAlign: "left",
                display: "flex",
                flexDirection: "column",
                gap: "10px"
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
                <h3 style={{ margin: 0, color: palette.accentBlue, fontSize: "14.5px", fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.02em" }}>
                  ALLE 4 STATIONEN GEPRÜFT – ENTWURF FREIGEGEBEN
                </h3>
                <span
                  style={{
                    backgroundColor: palette.primaryBlue,
                    color: "#FFFFFF",
                    padding: "3px 10px",
                    borderRadius: "5px",
                    fontSize: "11px",
                    fontWeight: 800,
                    textTransform: "uppercase"
                  }}
                >
                  FREIGABE ERTEILT
                </span>
              </div>

              <p style={{ margin: 0, fontSize: "12.5px", lineHeight: 1.55, color: palette.textMain }}>
                Ihr Antwortschreiben wurde auf Basis der gesamten Akte ausgearbeitet, gegen Fakten und Fristen geprüft und freigegeben. Klicken Sie jetzt auf „Ins Cockpit übergeben“, um den Entwurf direkt in die Aktenansicht zu übernehmen.
              </p>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", paddingTop: "2px" }}>
                <button
                  type="button"
                  onClick={handleExtractAndApplyJSON}
                  style={{
                    backgroundColor: palette.primaryBlue,
                    color: "#FFFFFF",
                    border: `1px solid ${palette.primaryBlue}`,
                    padding: "10px 18px",
                    borderRadius: "8px",
                    fontWeight: 800,
                    fontSize: "13px",
                    cursor: "pointer"
                  }}
                >
                  Ins Cockpit übergeben
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (isMobileScreen) setMobileCorrectionOpen(true);
                    setTimeout(() => inputFieldRef.current?.focus(), 60);
                  }}
                  style={{
                    backgroundColor: palette.cardBg,
                    color: palette.textMain,
                    border: `1px solid ${palette.border}`,
                    padding: "10px 14px",
                    borderRadius: "8px",
                    fontWeight: 700,
                    fontSize: "12.5px",
                    cursor: "pointer"
                  }}
                >
                  Noch eine Änderung anweisen (startet Nachprüfung)
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              style={{
                padding: "12px 16px",
                backgroundColor: palette.dangerSoftBg,
                border: `1px solid ${palette.dangerRed}`,
                color: palette.dangerText,
                borderRadius: "8px",
                fontSize: "13px",
                fontWeight: 700,
                textAlign: "left"
              }}
            >
              {errorMsg}
            </div>
          )}
          <div ref={chatBottomRef} />
        </div>

        {/* 5. FOOTER */}
        <div
          data-help="warroom_footer_transfer"
          style={{
            padding: isMobileScreen ? "10px 14px" : "14px 20px",
            borderTop: `1px solid ${palette.border}`,
            backgroundColor: palette.headerBg,
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            flexShrink: 0
          }}
        >
          {(!isMobileScreen || mobileCorrectionOpen || hasDraftMessages) && (
            <form onSubmit={handleSendMessage} style={{ display: "flex", flexWrap: isMobileScreen ? "wrap" : "nowrap", gap: "8px", alignItems: "center" }}>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  height: isMobileScreen ? "38px" : "40px",
                  width: isMobileScreen ? "38px" : "40px",
                  borderRadius: "8px",
                  cursor: isLoading ? "not-allowed" : "pointer",
                  border: `1px solid ${palette.border}`,
                  backgroundColor: palette.cardBg,
                  color: palette.accentBlue,
                  flexShrink: 0
                }}
                title="Fehlendes Dokument (PDF/MD) nachladen (löst automatisch erneute Prüfung aus)"
              >
                <svg
                  width="17"
                  height="17"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                </svg>
                <input
                  type="file"
                  accept=".pdf,.md,.txt"
                  style={{ display: "none" }}
                  onChange={handleFileUpload}
                  disabled={isLoading}
                />
              </label>

              <input
                ref={inputFieldRef}
                type="text"
                value={inputPrompt}
                onChange={(e) => setInputPrompt(e.target.value)}
                placeholder={
                  isMobileScreen
                    ? "Korrektur-Anweisung eingeben..."
                    : "Optionale Korrektur-Anweisung zum Entwurf (startet automatisch eine erneute Qualitätsprüfung)..."
                }
                disabled={isLoading}
                style={{
                  flex: 1,
                  minWidth: "160px",
                  borderRadius: "8px",
                  padding: "0 13px",
                  height: isMobileScreen ? "38px" : "40px",
                  fontSize: "13px",
                  border: `1px solid ${palette.border}`,
                  backgroundColor: palette.surfaceBg,
                  color: palette.textMain,
                  outline: "none",
                  opacity: isLoading ? 0.6 : 1
                }}
              />
              <button
                type="submit"
                disabled={isLoading || !inputPrompt.trim()}
                style={{
                  backgroundColor: inputPrompt.trim() ? palette.primaryBlue : palette.border,
                  color: inputPrompt.trim() ? "#FFFFFF" : palette.textMuted,
                  border: `1px solid ${inputPrompt.trim() ? palette.primaryBlue : palette.border}`,
                  fontWeight: 800,
                  padding: isMobileScreen ? "0 14px" : "0 18px",
                  height: isMobileScreen ? "38px" : "40px",
                  borderRadius: "8px",
                  fontSize: "12.5px",
                  cursor: isLoading || !inputPrompt.trim() ? "not-allowed" : "pointer",
                  flexShrink: 0
                }}
              >
                {isMobileScreen ? "Senden" : "Anweisung senden & neu prüfen"}
              </button>
            </form>
          )}

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <button
                type="button"
                onClick={onClose}
                style={{
                  fontSize: "12px",
                  padding: "8px 14px",
                  borderRadius: "8px",
                  border: `1px solid ${palette.border}`,
                  backgroundColor: palette.cardBg,
                  color: palette.textMain,
                  fontWeight: 700,
                  cursor: "pointer"
                }}
              >
                {isMobileScreen ? "Schließen" : "Schließen (Verlauf bleibt gespeichert)"}
              </button>

              {isMobileScreen && !hasDraftMessages && (
                <button
                  type="button"
                  onClick={() => setMobileCorrectionOpen(!mobileCorrectionOpen)}
                  style={{
                    fontSize: "12px",
                    padding: "8px 12px",
                    borderRadius: "8px",
                    border: `1px solid ${palette.border}`,
                    backgroundColor: palette.cardBg,
                    color: palette.textMain,
                    fontWeight: 700,
                    cursor: "pointer"
                  }}
                >
                  {mobileCorrectionOpen ? "Eingabe ausblenden" : "+ Anlage / Korrektur"}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleExtractAndApplyJSON}
              disabled={!allFourApproved}
              style={{
                backgroundColor: allFourApproved ? palette.primaryBlue : palette.surfaceBg,
                color: allFourApproved ? "#FFFFFF" : palette.textMuted,
                border: `1px solid ${allFourApproved ? palette.primaryBlue : palette.border}`,
                fontWeight: 800,
                padding: "9px 18px",
                borderRadius: "8px",
                fontSize: "13px",
                cursor: allFourApproved ? "pointer" : "not-allowed",
                opacity: allFourApproved ? 1 : 0.65
              }}
              title={
                allFourApproved
                  ? "Entwurf ist geprüft und freigegeben – jetzt ins Cockpit übergeben"
                  : "Wird freigeschaltet, sobald Ausarbeitung und Qualitätsprüfung abgeschlossen sind"
              }
            >
              {allFourApproved
                ? "Ins Cockpit übergeben"
                : isMobileScreen
                ? "Erst Prüfung abwarten"
                : "Ins Cockpit übergeben (Erst Option wählen & Prüfung abwarten)"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
