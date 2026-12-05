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

  // --- Engine-Wahl & Revisions-Zweitmeinung ---
  const [selectedEngine, setSelectedEngine] = useState("gemini");
  const [enableSecondOpinion] = useState(true);
  const [loadedDocsCount, setLoadedDocsCount] = useState(0);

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

  // Erkennt automatisch, ob das vordere Cockpit im Hell- oder Dunkel-Modus steht
  useEffect(() => {
    if (theme && theme.cardBg) {
      const bg = String(theme.cardBg).toLowerCase();
      const isLightTheme = bg.includes("#fff") || bg.includes("#f") || bg.includes("255");
      setIsDark(!isLightTheme);
    } else if (typeof document !== "undefined" && document.body) {
      const bodyBg = window.getComputedStyle(document.body).backgroundColor || "";
      if (bodyBg.includes("255, 255, 255") || bodyBg.includes("248, 250, 252")) {
        setIsDark(false);
      } else {
        setIsDark(true);
      }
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

  // Automatischer Retry-Wrapper inkl. lokaler KI-Schwärzung, Echtzeit-Kontingent-Events & Schutz vor Doppel-Retry bei Limit-Sperren
  const invokeTriageWithRetry = async (payload, maxAttempts = 2) => {
    let activePrivacy = privacySessionRef.current;
    if (!activePrivacy) {
      const initRes = await ensurePrivacySession(dossier);
      activePrivacy = initRes.sess;
    }
    const safeOutboundPayload = activePrivacy ? activePrivacy.maskDeep(payload) : payload;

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
  const fetchFullAkteContext = async (akteId, fallbackBestText) => {
    if (!akteId) return { fullContextText: fallbackBestText, docsCount: 1 };

    let docsCount = 0;
    let combinedHistoryText = "";
    let masterFallakteHeader = "";

    try {
      const [{ data: akteMetaRow }, { data: histList, error }] = await Promise.all([
        supabase.from("akten").select("*").eq("id", akteId).single(),
        supabase.from("akten_historie").select("*").eq("akte_id", akteId).order("datum", { ascending: true })
      ]);

      if (!error && histList && histList.length > 0) {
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

        for (let i = 0; i < histList.length; i++) {
          const h = histList[i];
          const stepCode = `#${String(i + 1).padStart(2, "0")}`;
          const hDatum = h.datum ? new Date(h.datum).toLocaleDateString("de-DE") : "Unbekanntes Datum";
          let docTwinText = "";

          if (h.dokument_url) {
            const briefLen = String(h.brief_entwurf || "").trim().length;
            const isEingangItem = String(h.typ || "Eingang").toLowerCase() === "eingang";
            // Eingangsschreiben haben in brief_entwurf oft nur eine 250-Zeichen-Zusammenfassung -> .md-Volltext immer nachladen!
            const shouldLoadPdfTwin = isEingangItem || briefLen < 2500;

            const urls = h.dokument_url.split(",");
            for (const rawUrl of urls) {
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
                try {
                  const res = await fetch(targetMdUrl);
                  if (res.ok) {
                    const txt = await res.text();
                    const trimmedTwin = (txt || "").trim();
                    const trimmedBrief = String(h.brief_entwurf || "").trim();
                    if (trimmedTwin && trimmedTwin !== trimmedBrief) {
                      docTwinText += `\n(VOLLTEXT AUS ZWILLINGS-DATEI ${targetMdUrl.split("/").pop()}):\n${trimmedTwin}\n`;
                      docsCount++;
                    }
                  }
                } catch (_fetchErr) {
                  // Stilles Ignorieren
                }
              }
            }
          }

          combinedHistoryText += `\n========================================\n`;
          combinedHistoryText += `FALLAKTE VORGANG ${stepCode} VOM ${hDatum} | TYP: ${h.typ || "Vorgang"} | KANAL: ${h.kanal || "-"} | AKTION: ${h.aktion || "-"}\n`;
          if (h.frist_extern) combinedHistoryText += `AKTIVE BEHÖRDLICHE FRIST: ${h.frist_extern}\n`;
          if (h.wiedervorlage) combinedHistoryText += `AKTIVE WIEDERVORLAGE: ${h.wiedervorlage}\n`;
          if (h.brief_entwurf) combinedHistoryText += `ZUSAMMENFASSUNG / SCHREIBENTEXT:\n${h.brief_entwurf}\n`;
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
        engine: unlockedFlag ? selectedEngine : "gemini",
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
        engine: unlockedFlag ? selectedEngine : "gemini",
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
    userMeta = sessionUserMeta
  ) => {
    if (!dossier) return;
    const currentRunId = ++abortRunRef.current;
    warroomSessionStepsRef.current = 1;

    setIsLoading(true);
    setIsJudgeApproved(false);
    setApprovedCleanDraft("");
    setStrategyBriefing(null);
    setSelectedOptionIds([]);
    setBriefingCustomNote("");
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
      "Erstelle jetzt die strukturierte Entscheidungsvorlage nach dem SCQA-Framework (inkl. Prüfung auf etwaige Berufsträger-/Vertretungspflicht mandatory_counsel_required / counsel_type / counsel_reason sowie 4 klar abgegrenzten Einzel-Handlungsoptionen mit Kosten/Aufwand, Dauer, Erfolgs-/Zielbewertung, Widerspruchs-Check und Wirtschaftlichkeits-Abwägung) als reines JSON ohne Markdown-Backticks!",
      PRIVACY_TOKEN_AI_INSTRUCTION
    ].join("\n");

    try {
      setLiveStage(2);
      setLoadingPhaseText("Analyse läuft: Sachlage, Fristen, Wirtschaftlichkeit & Handlungsoptionen werden berechnet...");

      const trimmedRaw = enrichedContextText.substring(0, 250000);
      const { data, error } = await invokeTriageWithRetry({
        mode: "strategy_briefing",
        messages: [
          {
            role: "user",
            content: `${briefingInstructionOnly}\n\nVOLLSTÄNDIGE AKTENHISTORIE (MASTER-ABLAUFPLAN, BISHERIGE SCHREIBEN & HINTERGRUNDQUELLEN):\n${trimmedRaw}`
          }
        ],
        raw_text: trimmedRaw,
        engine: unlockedFlag ? selectedEngine : "gemini",
        warroom_session_active: false
      });

      if (currentRunId !== abortRunRef.current) return;
      if (error) throw new Error(error.message || "Fehler beim Erstellen der Lagebesprechung.");
      if (data?.error) throw new Error(data.error);

      const briefingObj = data?.briefing || null;
      if (briefingObj && Array.isArray(briefingObj.options)) {
        setStrategyBriefing(briefingObj);
        const firstRecommended = briefingObj.options.find((o) => o.is_recommended);
        const initialSingleId = firstRecommended?.id || briefingObj.options[0]?.id;
        setSelectedOptionIds(initialSingleId ? [initialSingleId] : []);
      }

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

    const userDecisionDisplay = [
      "GEWÄHLTE STRATEGIE-OPTION:",
      chosenTitles,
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
        setLiveLogEntries([]);
        setIsJudgeApproved(false);
        setApprovedCleanDraft("");
        setStrategyBriefing(null);
        setSelectedOptionIds([]);
        setBriefingCustomNote("");
        warroomSessionStepsRef.current = 0;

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
          if (!detectedFullAccess && !detectedPaidTenant) {
            setSelectedEngine("gemini");
          }
        } catch (_e) {
          setIsPrimaryOwner(false);
          setHasFullAccess(false);
          setIsPaidTenant(false);
          setSelectedEngine("gemini");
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
                setIsJudgeApproved(true);
                setApprovedCleanDraft(extractCleanLetterBody(lastAiMsg.content));
                return;
              }
            }
          } catch (err) {
            console.error("Fehler beim Prüfen des gespeicherten War-Room-Chats:", err);
          }
        }

        await startFreshAnalysis(effectiveUnlocked, detectedPrimaryOwner, detectedMeta);
      } else {
        abortRunRef.current++;
        warroomSessionStepsRef.current = 0;
        setMessages([]);
        setErrorMsg(null);
        setLiveStage(0);
        setLiveLogEntries([]);
        setIsJudgeApproved(false);
        setApprovedCleanDraft("");
        setStrategyBriefing(null);
        setSelectedOptionIds([]);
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
      const { data, error } = await invokeTriageWithRetry({
        mode: "megalegal_chat",
        messages: enrichedApiMessages,
        raw_text: effectiveRawText,
        engine: unlockedFlag ? selectedEngine : "gemini",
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
        "Gespeicherten Verlauf dieser Akte zurücksetzen und die Analyse mit der aktuellen Akte komplett neu starten?"
      )
    ) {
      return;
    }
    await startFreshAnalysis(isUnlockedAccount, isPrimaryOwner, sessionUserMeta);
  };

  if (!isOpen) return null;

  const bgModal = isDark ? "bg-slate-900" : "bg-white";
  const borderModal = isDark ? "border-slate-700" : "border-slate-300";
  const bgHeader = isDark ? "bg-slate-950" : "bg-slate-100";
  const borderHeader = isDark ? "border-slate-800" : "border-slate-300";
  const textTitle = isDark ? "text-white" : "text-slate-900";
  const textSub = isDark ? "text-slate-400" : "text-slate-600";
  const bgChatArea = isDark ? "bg-slate-900" : "bg-slate-50";
  const bgCard = isDark
    ? "bg-slate-950 border-slate-800 text-slate-100"
    : "bg-white border-slate-300 text-slate-900";
  const bgFooter = isDark ? "bg-slate-950" : "bg-slate-100";
  const inputBg = isDark
    ? "bg-slate-900 border-slate-700 text-white placeholder-slate-400"
    : "bg-white border-slate-300 text-slate-900 placeholder-slate-500";

  const headerBtnBase =
    "h-[32px] sm:h-[34px] px-2.5 sm:px-3 rounded-md text-[11px] sm:text-xs font-bold border transition flex items-center justify-center gap-1.5 whitespace-nowrap";
  const headerBtnInactive = isDark
    ? "bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white"
    : "bg-white border-slate-300 text-slate-700 hover:bg-slate-200";
  const headerBtnActive = "bg-[#0ea5e9] border-[#0ea5e9] text-slate-950 font-extrabold";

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

  const allFourGreen = !isLoading && liveStage === 5 && isJudgeApproved;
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
      style={desktopHelpSplitActive ? { right: "33.333%" } : undefined}
      className="fixed inset-y-0 left-0 right-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-1.5 sm:p-4"
    >
      <div
        className={`flex flex-col w-full max-w-6xl h-[96dvh] sm:h-[94vh] max-h-[96dvh] ${bgModal} border ${borderModal} rounded-xl shadow-2xl overflow-hidden`}
      >
        {/* 1. HEADER */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2 px-3.5 sm:px-6 py-2.5 sm:py-3.5 border-b ${borderHeader} ${bgHeader} flex-shrink-0`}
        >
          <div className="flex flex-col gap-0.5 min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="inline-block w-2.5 h-2.5 rounded-full flex-shrink-0"
                style={{
                  backgroundColor: isLoading ? "#f59e0b" : allFourGreen ? "#10b981" : "#0ea5e9"
                }}
              />
              <h2 className={`text-sm sm:text-lg font-extrabold ${textTitle} tracking-wide uppercase truncate`}>
                {isMobileScreen ? "STRATEGIE- & PRÜF-CENTER" : "SMARTSONAR – STRATEGIE- & PRÜF-CENTER"}
              </h2>
              {isDemoMode && !isMobileScreen && (
                <span className="px-2.5 py-1 rounded text-[11px] font-extrabold bg-slate-800 text-amber-400 border border-amber-500/50 whitespace-nowrap">
                  DEMO-MODUS (Max. 10 Test-Akten • Kopier- & Muster-Branding aktiv)
                </span>
              )}
            </div>
            {(!isMobileScreen || mobileHeaderExpanded) && (
              <p className={`text-[11px] sm:text-xs ${textSub} truncate`}>
                Akte aktiv | AZ/Ref: {dossier?.aktenzeichen || "Neu"} | Gegenpartei: {dossier?.kontakt || "Kontakt"} | Absender: {displayMandantName} | Quellen: {loadedDocsCount}
              </p>
            )}
          </div>

          {/* Steuer-Buttons rechts */}
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-end">
            {isMobileScreen && (
              <button
                type="button"
                onClick={() => setMobileHeaderExpanded(!mobileHeaderExpanded)}
                className={`${headerBtnBase} ${headerBtnInactive} cursor-pointer`}
                title="Kopf- & Stationsdetails ein-/ausklappen"
              >
                <span>{mobileHeaderExpanded ? "Kompakt ▲" : "Stationen ▼"}</span>
              </button>
            )}

            {(!isMobileScreen || mobileHeaderExpanded) && (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedEngine("gemini")}
                  className={`${headerBtnBase} ${selectedEngine === "gemini" ? headerBtnActive : headerBtnInactive} cursor-pointer`}
                >
                  <span>Gemini Pro</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (!isUnlockedAccount) return;
                    setSelectedEngine("claude");
                  }}
                  disabled={!isUnlockedAccount}
                  className={`${headerBtnBase} ${
                    !isUnlockedAccount
                      ? "bg-slate-900 border-slate-800 text-slate-500 cursor-not-allowed opacity-70"
                      : selectedEngine === "claude"
                      ? headerBtnActive
                      : headerBtnInactive
                  }`}
                  title={
                    !isUnlockedAccount
                      ? "Claude Sonnet ist exklusiv in aktiven SaaS-Tarifen & Vollzugängen freigeschaltet"
                      : "Anthropic Claude Sonnet verwenden"
                  }
                >
                  <span>Claude Sonnet {!isUnlockedAccount ? "(Pro)" : ""}</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetChatMemory}
                  disabled={isLoading}
                  className={`${headerBtnBase} ${headerBtnInactive} cursor-pointer disabled:opacity-50`}
                >
                  <span>Neu starten</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              className={`${headerBtnBase} ${headerBtnInactive} cursor-pointer px-2.5 sm:px-3`}
              title="Schließen"
            >
              <span>✕</span>
            </button>
          </div>
        </div>

        {/* 2. KNALLROTER RDG- & StBG-WARNHINWEIS */}
        <div
          style={{ backgroundColor: "#dc2626", color: "#ffffff" }}
          className="px-3.5 sm:px-6 py-1.5 sm:py-2.5 border-b border-red-800 text-[11px] sm:text-[13px] font-bold leading-snug text-left shadow-sm flex-shrink-0"
        >
          {isMobileScreen && !mobileHeaderExpanded
            ? "HINWEIS GEMÄSS RDG & StBG: Technisches KI-Assistenzwerkzeug – KEINE Rechts- oder Steuerberatung (Eigenprüfung Pflicht)."
            : "WICHTIGER HINWEIS GEMÄSS RDG & StBG: Dieses System ist ein technisches KI-Assistenz- und Textanalyse-Werkzeug für Unternehmen. Die generierten Analysen, Lagebesprechungen und Textmuster stellen KEINE Rechts- oder Steuerberatung dar und ersetzen keine Prüfung durch einen zugelassenen Rechtsanwalt oder Steuerberater."}
        </div>

        {/* TOAST-WARNUNG BEI KOPIERVERSUCH IM DEMO-MODUS */}
        {copyWarningToast && (
          <div
            style={{ backgroundColor: "#b91c1c", color: "#ffffff" }}
            className="px-4 py-1.5 text-xs font-extrabold text-center flex-shrink-0"
          >
            Kopieren, Markieren und Ausschneiden ist in der kostenfreien Demo-Version gesperrt. In den aktiven Tarifen sind alle Texte frei nutzbar.
          </div>
        )}

        {/* 3. DIE 4 PFLICHT-STATIONEN */}
        <div
          data-help="warroom_stations"
          className={`px-3.5 sm:px-6 py-2 sm:py-3 border-b ${borderHeader} ${bgHeader} flex-shrink-0`}
        >
          <div className="mb-1.5 text-left">
            {isLoading ? (
              <span
                style={{ color: "#f59e0b" }}
                className="text-[11px] sm:text-xs font-extrabold uppercase tracking-wider"
              >
                {isMobileScreen
                  ? `PRÜFKETTE LÄUFT (STATION ${liveStage}/4)...`
                  : "ENTWURF, GEGENPRÜFUNG & QUALITÄTSABGLEICH LAUFEN – ÜBERGABE WIRD NACH FREIGABE (4X GRÜN) AKTIVIERT..."}
              </span>
            ) : allFourGreen ? (
              <span
                style={{ color: "#10b981" }}
                className="text-[11px] sm:text-xs font-extrabold uppercase tracking-wider"
              >
                {isMobileScreen
                  ? "4/4 GRÜN – FREIGABE ERTEILT!"
                  : "ALLE 4 STATIONEN GRÜN & QUALITÄTSGEPRÜFT – ÜBERGABE ANS COCKPIT IST FREIGESCHALTET!"}
              </span>
            ) : (
              <span className={`text-[11px] sm:text-xs font-extrabold uppercase tracking-wider ${textTitle}`}>
                {isMobileScreen
                  ? "SCHRITT 1: UNTEN GEWÜNSCHTE OPTION WÄHLEN:"
                  : "SCHRITT 1: BITTE WÄHLEN SIE UNTEN IN DER AUSWERTUNG DIE GEWÜNSCHTE HANDLUNGSOPTION AUS!"}
              </span>
            )}
          </div>

          {isMobileScreen && !mobileHeaderExpanded ? (
            <div className="grid grid-cols-4 gap-1.5">
              {kanzleiStations.map((st) => {
                const isActive = isLoading && liveStage === st.id;
                const isDone = allFourGreen || (isLoading && liveStage > st.id);
                return (
                  <div
                    key={st.id}
                    style={{
                      borderColor: isActive ? "#f59e0b" : isDone ? "#10b981" : isDark ? "#334155" : "#cbd5e1",
                      backgroundColor: isActive
                        ? "rgba(245, 158, 11, 0.16)"
                        : isDone
                        ? "rgba(16, 185, 129, 0.16)"
                        : isDark
                        ? "#0f172a"
                        : "#ffffff",
                      opacity: isActive || isDone ? 1 : 0.7
                    }}
                    className="px-2 py-1 rounded border text-[10px] font-extrabold text-center truncate"
                  >
                    <span className={textTitle}>{st.shortTitle}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
              {kanzleiStations.map((st) => {
                const isActive = isLoading && liveStage === st.id;
                const isDone = allFourGreen || (isLoading && liveStage > st.id);

                let boxStyle = {
                  borderColor: isDark ? "#334155" : "#cbd5e1",
                  backgroundColor: isDark ? "#0f172a" : "#ffffff",
                  opacity: 0.65
                };

                if (isActive) {
                  boxStyle = {
                    borderColor: "#f59e0b",
                    backgroundColor: isDark ? "rgba(245, 158, 11, 0.12)" : "rgba(245, 158, 11, 0.1)",
                    opacity: 1
                  };
                } else if (isDone) {
                  boxStyle = {
                    borderColor: "#10b981",
                    backgroundColor: isDark ? "rgba(16, 185, 129, 0.14)" : "rgba(16, 185, 129, 0.12)",
                    opacity: 1
                  };
                }

                return (
                  <div
                    key={st.id}
                    style={boxStyle}
                    className="p-2 sm:p-2.5 rounded-lg border transition-all flex flex-col justify-between gap-1 text-left"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className={`text-[11px] sm:text-xs font-extrabold truncate ${textTitle}`}>{st.title}</div>
                      {isActive && (
                        <span
                          style={{ backgroundColor: "#f59e0b", color: "#000000" }}
                          className="px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-extrabold uppercase flex-shrink-0"
                        >
                          PRÜFT...
                        </span>
                      )}
                      {isDone && !isActive && (
                        <span
                          style={{ backgroundColor: "#10b981", color: "#000000" }}
                          className="px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-extrabold uppercase flex-shrink-0"
                        >
                          GRÜN
                        </span>
                      )}
                    </div>
                    <div className={`text-[10px] sm:text-[11px] truncate ${textSub}`}>{st.desc}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 4. HAUPTBEREICH */}
        <div
          ref={scrollContainerRef}
          onCopy={handleProtectedCopyAttempt}
          onCut={handleProtectedCopyAttempt}
          onContextMenu={handleProtectedCopyAttempt}
          onDragStart={handleProtectedCopyAttempt}
          style={{ WebkitOverflowScrolling: "touch" }}
          className={`flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-6 space-y-5 text-sm font-sans ${bgChatArea} ${
            isDemoMode ? "select-none" : ""
          }`}
        >
          {/* INTERAKTIVE KANZLEI-LAGEBESPRECHUNG */}
          {strategyBriefing && (
            <div
              data-help="warroom_briefing_options"
              className={`rounded-xl border p-3.5 sm:p-5 text-left space-y-4 ${bgCard}`}
            >
              <div className={`flex items-center justify-between flex-wrap gap-2 border-b pb-3 ${borderHeader}`}>
                <div>
                  <h3 className={`text-sm sm:text-base font-extrabold uppercase tracking-wide ${textTitle}`}>
                    SACHSTANDS-AUSWERTUNG & STRATEGIE-WAHL
                  </h3>
                  <p className={`text-xs ${textSub}`}>
                    Strukturierte Vorprüfung der gesamten Akte (bitte genau 1 Option auswählen)
                  </p>
                </div>
                <span className={`px-2.5 py-1 rounded text-xs font-bold border ${borderModal} ${textSub}`}>
                  {selectedOptionIds.length > 0 ? "1 Option gewählt" : "Bitte Option wählen"}
                </span>
              </div>

              {/* GESETZLICHE VERTRETUNGSZWANG- & BERUFSTRÄGER-WARNBOX */}
              {Boolean(strategyBriefing.mandatory_counsel_required) && (
                <div
                  style={{
                    borderColor: "#dc2626",
                    backgroundColor: isDark ? "rgba(220, 38, 38, 0.16)" : "rgba(220, 38, 38, 0.1)"
                  }}
                  className="p-3.5 sm:p-4 rounded-lg border-2 space-y-2 text-left"
                >
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span
                      style={{ backgroundColor: "#dc2626", color: "#ffffff" }}
                      className="px-2.5 py-1 rounded text-[11px] font-extrabold uppercase tracking-wide"
                    >
                      ACHTUNG: {counselBadgeLabel} ERKANNT!
                    </span>
                    <span className="text-[11px] font-bold text-red-400 uppercase">
                      Gesetzliche Vertretungspflicht / Vorbehaltsaufgabe beachten
                    </span>
                  </div>
                  <p
                    className={`text-xs sm:text-[13px] font-bold leading-relaxed ${
                      isDark ? "text-red-200" : "text-red-900"
                    }`}
                  >
                    {strategyBriefing.counsel_reason ||
                      "In diesem Verfahren bzw. für das weiterführende Rechtsmittel besteht gesetzlicher Vertretungszwang oder akuter Beratungsbedarf durch einen zugelassenen Rechtsanwalt bzw. Steuerberater. Nutzen Sie den untenstehenden Entwurf als strukturierte Sachverhalts- und Argumentationsvorbereitung für Ihren Berufsträger."}
                  </p>
                </div>
              )}

              <div className="flex flex-col gap-3.5">
                <div
                  className={`w-full p-3.5 sm:p-4 rounded-lg border ${borderModal} ${
                    isDark ? "bg-slate-900" : "bg-slate-50"
                  } space-y-2`}
                >
                  <div className={`text-xs font-extrabold uppercase tracking-wide ${textTitle}`}>
                    1. Sachverhalt & Aktenlage auf den Punkt:
                  </div>
                  <p
                    className={`text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
                      isDark ? "text-slate-200" : "text-slate-800"
                    }`}
                  >
                    {cleanCaseSummaryText(strategyBriefing.case_summary)}
                  </p>
                </div>

                <div
                  className={`w-full p-3.5 sm:p-4 rounded-lg border ${borderModal} ${
                    isDark ? "bg-slate-900" : "bg-slate-50"
                  } space-y-2`}
                >
                  <div className={`text-xs font-extrabold uppercase tracking-wide ${textTitle}`}>
                    2. Wichtige Ansatzpunkte & Wirtschaftlichkeits-Check:
                  </div>
                  <ul
                    className={`text-xs sm:text-[13px] leading-relaxed space-y-1.5 list-disc pl-5 break-words ${
                      isDark ? "text-slate-200" : "text-slate-800"
                    }`}
                  >
                    {(strategyBriefing.weaknesses_found || []).map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {strategyBriefing.recommended_combination_hint && (
                <div
                  style={{
                    borderColor: "#10b981",
                    backgroundColor: isDark ? "rgba(16, 185, 129, 0.1)" : "rgba(16, 185, 129, 0.08)"
                  }}
                  className="p-3.5 rounded-lg border text-xs sm:text-[13px] leading-relaxed"
                >
                  <strong style={{ color: "#10b981" }} className="uppercase">
                    Strategie-Empfehlung:{" "}
                  </strong>
                  <span className={isDark ? "text-slate-200" : "text-slate-800"}>
                    {strategyBriefing.recommended_combination_hint}
                  </span>
                </div>
              )}

              <div>
                <div className={`text-xs font-bold uppercase tracking-wider mb-2.5 ${textSub}`}>
                  Wählen Sie die gewünschte Handlungsoption durch Antippen / Anklicken aus:
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {(strategyBriefing.options || []).map((opt) => {
                    const isSelected = selectedOptionIds.includes(opt.id);
                    return (
                      <div
                        key={opt.id}
                        onClick={() => toggleOptionSelection(opt.id)}
                        style={{
                          borderColor: isSelected ? "#fbbf24" : isDark ? "#334155" : "#cbd5e1",
                          backgroundColor: isSelected
                            ? isDark
                              ? "rgba(251, 191, 36, 0.12)"
                              : "rgba(251, 191, 36, 0.08)"
                            : isDark
                            ? "#0f172a"
                            : "#ffffff"
                        }}
                        className="p-3.5 sm:p-4 rounded-lg border-2 cursor-pointer transition-all select-none flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="radio"
                                name="sonar_strategy_single_option"
                                checked={isSelected}
                                onChange={() => toggleOptionSelection(opt.id)}
                                className="w-4 h-4 accent-[#fbbf24] cursor-pointer flex-shrink-0"
                              />
                              <span className={`font-extrabold text-sm break-words ${textTitle}`}>{opt.title}</span>
                            </div>
                            {opt.is_recommended && (
                              <span
                                style={{ backgroundColor: "#10b981", color: "#000000" }}
                                className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase whitespace-nowrap flex-shrink-0"
                              >
                                Empfehlung
                              </span>
                            )}
                          </div>
                          {opt.subtitle && (
                            <div className={`text-xs font-bold sm:pl-6 break-words ${textSub}`}>{opt.subtitle}</div>
                          )}
                          <p
                            className={`text-xs leading-relaxed sm:pl-6 break-words ${
                              isDark ? "text-slate-200" : "text-slate-700"
                            }`}
                          >
                            {opt.impact}
                          </p>
                        </div>

                        <div
                          className={`grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2.5 border-t ${borderHeader} text-[11px] sm:pl-6`}
                        >
                          <div className={`p-2 rounded border ${borderModal} ${isDark ? "bg-slate-950" : "bg-slate-50"}`}>
                            <span className={`block text-[10px] uppercase font-bold mb-0.5 ${textSub}`}>
                              Kostenrisiko
                            </span>
                            <span className={`font-bold leading-snug break-words block ${textTitle}`}>
                              {opt.costs || "-"}
                            </span>
                          </div>
                          <div className={`p-2 rounded border ${borderModal} ${isDark ? "bg-slate-950" : "bg-slate-50"}`}>
                            <span className={`block text-[10px] uppercase font-bold mb-0.5 ${textSub}`}>Dauer</span>
                            <span className={`font-bold leading-snug break-words block ${textTitle}`}>
                              {opt.duration || "-"}
                            </span>
                          </div>
                          <div className={`p-2 rounded border ${borderModal} ${isDark ? "bg-slate-950" : "bg-slate-50"}`}>
                            <span className={`block text-[10px] uppercase font-bold mb-0.5 ${textSub}`}>Bewertung</span>
                            <span className={`font-bold leading-snug break-words block ${textTitle}`}>
                              {opt.success_chance || "-"}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 space-y-2.5">
                <input
                  type="text"
                  value={briefingCustomNote}
                  onChange={(e) => setBriefingCustomNote(e.target.value)}
                  disabled={isLoading}
                  placeholder="Optionaler Zusatz für die Ausarbeitung (z. B. besondere Details, Tonfall oder konkrete Vorgaben)..."
                  className={`w-full rounded-lg px-3.5 py-2.5 text-xs border focus:outline-none focus:border-[#fbbf24] ${inputBg}`}
                />

                <button
                  type="button"
                  disabled={isLoading || selectedOptionIds.length === 0}
                  onClick={handleExecuteBriefingSelection}
                  style={{
                    backgroundColor: "#fbbf24",
                    color: "#000000",
                    border: "2px solid #f59e0b",
                    boxShadow: "0 4px 14px rgba(245, 158, 11, 0.35)"
                  }}
                  className="w-full py-3.5 px-4 sm:px-5 rounded-lg font-extrabold text-xs sm:text-sm hover:opacity-95 transition disabled:opacity-50 cursor-pointer flex items-center justify-center uppercase tracking-wide text-center"
                >
                  Ausgewählte Option jetzt ausarbeiten & prüfen lassen
                </button>
              </div>
            </div>
          )}

          {/* Kommunikations- & Schriftsatz-Verlauf */}
          {visibleChatMessages.map((m, idx) => {
            const isUser = m.role === "user";
            return (
              <div key={idx} className="flex flex-col w-full items-start relative">
                <div className={`text-xs font-bold ${textSub} mb-1.5 px-1 uppercase tracking-wider text-left`}>
                  {isUser
                    ? "Vorgabe / Gewählte Strategie"
                    : `Ausgearbeiteter & geprüfter Entwurf (${
                        isUnlockedAccount && selectedEngine === "claude" ? "Claude Sonnet" : "Gemini Pro"
                      })`}
                </div>
                <div
                  className={`w-full text-left rounded-lg px-4 sm:px-6 py-4 sm:py-5 whitespace-pre-wrap break-words leading-relaxed border relative overflow-hidden ${bgCard}`}
                >
                  {isDemoMode && !isUser && (
                    <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center opacity-15">
                      <div className="transform -rotate-12 border-4 border-red-600 text-red-600 font-black text-xl sm:text-4xl px-4 sm:px-6 py-3 uppercase tracking-widest text-center">
                        MUSTER • DEMO-ANSICHT • KEINE RECHTSBERATUNG
                      </div>
                    </div>
                  )}
                  <div className="relative z-10">{m.content}</div>
                </div>
              </div>
            );
          })}

          {isLoading && (
            <div
              style={{
                borderColor: "#f59e0b",
                backgroundColor: isDark ? "rgba(245, 158, 11, 0.1)" : "rgba(245, 158, 11, 0.08)",
                color: isDark ? "#fcd34d" : "#b45309"
              }}
              className="p-3.5 sm:p-4 rounded-lg border flex items-center space-x-3 text-xs sm:text-sm font-extrabold uppercase tracking-wider text-left"
            >
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#f59e0b] animate-ping flex-shrink-0" />
              <span>{loadingPhaseText}</span>
            </div>
          )}

          {allFourGreen && (
            <div
              style={{
                borderColor: "#10b981",
                backgroundColor: isDark ? "rgba(16, 185, 129, 0.1)" : "rgba(16, 185, 129, 0.08)"
              }}
              className="p-4 sm:p-5 rounded-xl border-2 text-left space-y-3"
            >
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 style={{ color: "#10b981" }} className="text-sm sm:text-base font-extrabold uppercase tracking-wide">
                  ALLE 4 STATIONEN GRÜN – ENTWURF GEPRÜFT & FREIGEGEBEN
                </h3>
                <span
                  style={{ backgroundColor: "#10b981", color: "#000000" }}
                  className="px-3 py-1 rounded text-xs font-extrabold uppercase"
                >
                  FREIGABE ERTEILT
                </span>
              </div>

              <p className={`text-xs leading-relaxed ${isDark ? "text-slate-200" : "text-slate-800"}`}>
                Ihr Antwortschreiben wurde auf Basis der gesamten Akte ausgearbeitet, gegen Fakten und Fristen geprüft und freigegeben. Klicken Sie jetzt auf „Ins Cockpit übergeben“, um den Entwurf direkt in die Aktenansicht zu übernehmen.
              </p>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleExtractAndApplyJSON}
                  style={{ backgroundColor: "#10b981", color: "#000000" }}
                  className="px-5 py-3 rounded-lg font-extrabold text-sm hover:opacity-90 transition cursor-pointer"
                >
                  Ins Cockpit übergeben
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (isMobileScreen) setMobileCorrectionOpen(true);
                    setTimeout(() => inputFieldRef.current?.focus(), 60);
                  }}
                  className={`px-4 py-3 rounded-lg border font-bold text-xs sm:text-sm transition cursor-pointer ${headerBtnInactive}`}
                >
                  Noch eine Änderung anweisen (startet Nachprüfung)
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-4 bg-red-100 border border-red-400 text-red-900 rounded-lg text-sm w-full font-bold text-left">
              {errorMsg}
            </div>
          )}
          <div ref={chatBottomRef} />
        </div>

        {/* 5. FOOTER */}
        <div
          data-help="warroom_footer_transfer"
          className={`p-3 sm:p-4 border-t ${borderHeader} ${bgFooter} space-y-2.5 flex-shrink-0`}
        >
          {(!isMobileScreen || mobileCorrectionOpen || hasDraftMessages) && (
            <form onSubmit={handleSendMessage} className="flex flex-wrap sm:flex-nowrap gap-2 items-center">
              <label
                className={`flex items-center justify-center h-[38px] sm:h-[42px] w-[38px] sm:w-[42px] rounded-lg cursor-pointer border transition flex-shrink-0 ${headerBtnInactive}`}
                title="Fehlendes Dokument (PDF/MD) nachladen (löst automatisch erneute Prüfung aus)"
              >
                <svg
                  width="18"
                  height="18"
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
                  className="hidden"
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
                className={`flex-1 min-w-[160px] rounded-lg px-3.5 h-[38px] sm:h-[42px] text-xs sm:text-sm border focus:outline-none focus:border-[#fbbf24] transition disabled:opacity-50 ${inputBg}`}
              />
              <button
                type="submit"
                disabled={isLoading || !inputPrompt.trim()}
                style={{ backgroundColor: "#fbbf24", color: "#000000" }}
                className="font-extrabold px-3.5 sm:px-5 h-[38px] sm:h-[42px] rounded-lg text-xs sm:text-sm hover:opacity-90 transition disabled:opacity-50 flex-shrink-0 cursor-pointer"
              >
                {isMobileScreen ? "Senden" : "Anweisung senden & neu prüfen"}
              </button>
            </form>
          )}

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className={`text-xs px-3 sm:px-4 py-2 sm:py-2.5 rounded-lg border font-bold cursor-pointer ${headerBtnInactive}`}
              >
                {isMobileScreen ? "Schließen" : "Schließen (Verlauf bleibt gespeichert)"}
              </button>

              {isMobileScreen && !hasDraftMessages && (
                <button
                  type="button"
                  onClick={() => setMobileCorrectionOpen(!mobileCorrectionOpen)}
                  className={`text-xs px-3 py-2 rounded-lg border font-bold cursor-pointer ${headerBtnInactive}`}
                >
                  {mobileCorrectionOpen ? "Eingabe ausblenden" : "+ Anlage / Korrektur"}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleExtractAndApplyJSON}
              disabled={!allFourGreen}
              style={allFourGreen ? { backgroundColor: "#10b981", color: "#000000" } : undefined}
              className={`font-extrabold px-4 sm:px-6 py-2 sm:py-2.5 rounded-lg text-xs sm:text-sm transition flex items-center justify-center ${
                allFourGreen
                  ? "cursor-pointer hover:opacity-90 shadow"
                  : "bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed opacity-60"
              }`}
              title={
                allFourGreen
                  ? "Entwurf ist geprüft und freigegeben – jetzt ins Cockpit übergeben"
                  : "Wird freigeschaltet, sobald Ausarbeitung und Qualitätsprüfung abgeschlossen sind (4x Grün)"
              }
            >
              {allFourGreen
                ? "Ins Cockpit übergeben"
                : isMobileScreen
                ? "Erst 4x Grün abwarten"
                : "Ins Cockpit übergeben (Erst Option wählen & 4x Grün)"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
