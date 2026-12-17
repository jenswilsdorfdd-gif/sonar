// src/QuotaTrafficLightModal.jsx
// LIVE-KONTINGENTANZEIGE & 4-STUFIGE SAAS-WARNAMPEL (80% / 100% KULANZPUFFER / 125% / 150% HARD-STOPP)
// - Überwacht für aktive SaaS-Tarife (Bronze / Silber / Gold) live die 3 Säulen:
//     1. High-End War-Rooms / Monat
//     2. KI-Dokumenten- & Mail-Scans / Monat
//     3. Cloud-Fax-Seiten / Monat
// - Reagiert in Echtzeit auf 'sonar:quota-warning' (aus Cloud-Fax, Scanner, Posteingang & War-Room)
// - Ermöglicht bei 100% per 1-Klick die Freischaltung des kostenfreien Fair-Use-Kulanzpuffers (bis 150%),
//   die sofortige Nachbuchung von Zusatzpaketen (+10 KI-Tiefenläufe / +100 KI-Scans / +100 Fax-Seiten)
//   sowie den direkten Tarifwechsel (Bronze -> Silber -> Gold) über OnboardingConversionModal.
// - Vollzugänge (Owner Jens & Partner Nico), Demo-Accounts (eigene 10er-Weiche) und unlimitierte Accounts
//   werden niemals durch Warnampel-Popups gestört.

import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import { getActiveLegalOperator } from './config/sonarLegalConfig';
import { isFullAccessSession } from './config/authRoles';

const DEFAULT_TIER_LIMITS = {
  bronze: {
    id: 'bronze',
    name: 'Bronze (Standard)',
    regularPrice: 250,
    promoPrice: 125,
    warroomLimit: 20,
    scanLimit: 150,
    faxPagesLimit: 100,
    nextTier: 'silber'
  },
  silber: {
    id: 'silber',
    name: 'Silber (Business)',
    regularPrice: 450,
    promoPrice: 225,
    warroomLimit: 40,
    scanLimit: 400,
    faxPagesLimit: 300,
    nextTier: 'gold'
  },
  gold: {
    id: 'gold',
    name: 'Gold (Gruppe)',
    regularPrice: 750,
    promoPrice: 375,
    warroomLimit: 80,
    scanLimit: 800,
    faxPagesLimit: 500,
    nextTier: null
  }
};

const ADDON_PACKAGES = {
  warroom: {
    metric: 'warroom',
    code: 'addon_warroom_10',
    title: '+10 KI-Tiefenläufe',
    amount: 10,
    unitLabel: 'KI-Tiefenläufe',
    priceEur: 40,
    description: '10 zusätzliche Strategie- & Schriftsatz-Tiefenläufe inkl. Gegenprüfung.'
  },
  scans: {
    metric: 'scans',
    code: 'addon_scans_100',
    title: '+100 KI-Scans',
    amount: 100,
    unitLabel: 'Scans',
    priceEur: 15,
    description: '100 zusätzliche KI-Beleg-, PDF- & E-Mail-Eingangsanalysen.'
  },
  fax_pages: {
    metric: 'fax_pages',
    code: 'addon_fax_100',
    title: '+100 Fax-Seiten',
    amount: 100,
    unitLabel: 'Fax-Seiten',
    priceEur: 20,
    description: '100 zusätzliche Telefax-Seiten inkl. qualifiziertem PDF-Sendebericht.'
  }
};

// Mappt beliebige Backend-Metriknamen sauber auf einen der 3 kanonischen Schlüssel ('warroom' | 'scans' | 'fax_pages')
function getCurrentBerlinPeriod() {
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
      month: '2-digit'
    }).format(new Date());
  } catch (_e) {
    return new Date().toISOString().slice(0, 7);
  }
}

function normalizeMetricKey(rawMetric) {
  const m = String(rawMetric || '').trim().toLowerCase();
  if (m.includes('fax')) return 'fax_pages';
  if (m.includes('warroom') || m.includes('war_room') || m.includes('tiefen') || m.includes('briefing') || m.includes('megalegal')) {
    return 'warroom';
  }
  return 'scans';
}

// Berechnet den exakten Ampelstatus einer einzelnen Säule
function computeMetricState({ key, label, unit, used, baseLimit, extraCredits, graceUnlocked }) {
  const safeUsed = Math.max(0, Number(used || 0));
  const safeBase = Math.max(1, Number(baseLimit || 1));
  const safeExtra = Math.max(0, Number(extraCredits || 0));

  const regularTotal = safeBase + safeExtra;
  const graceBonus = Math.ceil(safeBase * 0.5); // +50% Fair-Use-Kulanzpuffer auf das Tarifkontingent
  const hardCapTotal = regularTotal + graceBonus;

  const pct = Math.round((safeUsed / regularTotal) * 100);
  const remainingRegular = Math.max(0, regularTotal - safeUsed);
  const remainingHardCap = Math.max(0, hardCapTotal - safeUsed);

  let stage = 'green';
  let color = '#10b981';
  let badgeText = 'Im Kontingent';
  let severity = 0;

  if (safeUsed >= hardCapTotal || pct >= 150) {
    stage = 'red_150';
    color = '#ef4444';
    badgeText = '150% Limit erreicht (Stopp)';
    severity = 4;
  } else if (pct >= 125) {
    stage = graceUnlocked ? 'orange_125' : 'amber_100_locked';
    color = '#ea580c';
    badgeText = graceUnlocked ? '125% Kulanz-Warnung' : '100% Kontingent erreicht';
    severity = 3;
  } else if (safeUsed >= regularTotal || pct >= 100) {
    if (graceUnlocked) {
      stage = 'orange_grace';
      color = '#f97316';
      badgeText = 'Kulanzpuffer aktiv (bis 150%)';
      severity = 2;
    } else {
      stage = 'amber_100_locked';
      color = '#f59e0b';
      badgeText = '100% – Kulanz freischaltbar';
      severity = 3;
    }
  } else if (pct >= 80) {
    stage = 'yellow_80';
    color = '#eab308';
    badgeText = `Frühwarnung (${pct}%)`;
    severity = 1;
  }

  return {
    key,
    label,
    unit,
    used: safeUsed,
    baseLimit: safeBase,
    extraCredits: safeExtra,
    regularTotal,
    graceBonus,
    hardCapTotal,
    graceUnlocked: Boolean(graceUnlocked),
    pct,
    remainingRegular,
    remainingHardCap,
    stage,
    color,
    badgeText,
    severity
  };
}

export default function QuotaTrafficLightModal({
  session,
  theme,
  isDarkMode = true,
  mandanten = [],
  showToast
}) {
  const hasFullAccess = isFullAccessSession(session);
  const userId = session?.user?.id || null;
  const userEmail = String(session?.user?.email || '').trim().toLowerCase();
  const legalOp = getActiveLegalOperator();

  const [quotaRow, setQuotaRow] = useState(null);
  const [tierCatalog, setTierCatalog] = useState(DEFAULT_TIER_LIMITS);
  const [loaded, setLoaded] = useState(false);
  const [isBarExpanded, setIsBarExpanded] = useState(false);

  // Modal-Steuerung
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [focusedMetricKey, setFocusedMetricKey] = useState('fax_pages');
  const [blockedContext, setBlockedContext] = useState(null); // z.B. { blocked: true, neededAmount: 4, message: '...' }
  const [busyAction, setBusyAction] = useState('');
  const [confirmAddonMetric, setConfirmAddonMetric] = useState(null);
  const [desktopHelpSplit, setDesktopHelpSplit] = useState(false);

  // Stufe 4.8: Kunden-Einzelnachweis („Einzelgesprächsnachweis“ ohne Einkaufspreise/Margen/Roh-Tokens)
  const [modalView, setModalView] = useState('overview');
  const [statementPeriod, setStatementPeriod] = useState(() => getCurrentBerlinPeriod());
  const [statementRows, setStatementRows] = useState([]);
  const [statementLoading, setStatementLoading] = useState(false);
  const [statementError, setStatementError] = useState('');

  // Berücksichtigt das geöffnete 1/3-Live-Hilfe-Dock auf Desktop-Bildschirmen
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

  // ESC-Taste zum barrierefreien Schließen des Modals
  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (ev) => {
      if (ev.key === 'Escape' && !busyAction) {
        setIsModalOpen(false);
        setConfirmAddonMetric(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen, busyAction]);

  // Synchronisiert Tarif-Stammdaten aus public.saas_tier_catalog
  useEffect(() => {
    if (!userId || hasFullAccess) return;
    let active = true;

    supabase
      .from('saas_tier_catalog')
      .select('*')
      .in('tier_id', ['bronze', 'silber', 'gold'])
      .then(({ data, error }) => {
        if (!active || error || !Array.isArray(data) || data.length === 0) return;
        setTierCatalog((prev) => {
          const next = { ...prev };
          data.forEach((row) => {
            if (next[row.tier_id]) {
              next[row.tier_id] = {
                ...next[row.tier_id],
                name: row.display_name || next[row.tier_id].name,
                regularPrice: Number(row.regular_price_eur ?? next[row.tier_id].regularPrice),
                promoPrice: Number(row.promo_50pct_price_eur ?? next[row.tier_id].promoPrice),
                warroomLimit: Number(row.warroom_monthly_limit ?? next[row.tier_id].warroomLimit),
                scanLimit: Number(row.scan_monthly_limit ?? next[row.tier_id].scanLimit),
                faxPagesLimit: Number(row.fax_pages_monthly_limit ?? next[row.tier_id].faxPagesLimit)
              };
            }
          });
          return next;
        });
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [userId, hasFullAccess]);

  // Lädt die aktuelle Mandanten-Kontingentzeile aus public.tenant_quotas
  const loadTenantQuota = useCallback(async () => {
    if (!userId || hasFullAccess) return null;

    try {
      let { data: row, error } = await supabase
        .from('tenant_quotas')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      // Falls Zeile noch nicht initialisiert war, Sync-RPC anstoßen und erneut lesen
      if (!row && !error) {
        try {
          const { data: rpcRow } = await supabase.rpc('ensure_and_sync_tenant_quota', {
            p_user_id: userId
          });
          if (rpcRow && typeof rpcRow === 'object') {
            row = rpcRow;
          } else {
            const retry = await supabase
              .from('tenant_quotas')
              .select('*')
              .eq('user_id', userId)
              .maybeSingle();
            row = retry.data || null;
          }
        } catch (_rpcErr) {
          // Stiller Fallback falls RPC nur für service_role freigegeben ist
        }
      }

      if (row) {
        setQuotaRow(row);
      }
      return row || null;
    } catch (err) {
      console.warn('Kontingent-Status Hinweis:', err);
      return null;
    } finally {
      setLoaded(true);
    }
  }, [userId, hasFullAccess]);

  const loadUsageStatement = useCallback(
    async (periodOverride) => {
      if (!userId || hasFullAccess) return;
      const targetPeriod = String(periodOverride ?? statementPeriod ?? getCurrentBerlinPeriod()).trim() || getCurrentBerlinPeriod();
      setStatementLoading(true);
      setStatementError('');
      try {
        const { data, error } = await supabase.rpc('get_my_ai_usage_statement', {
          p_billing_period: targetPeriod
        });
        if (error) throw error;
        setStatementRows(Array.isArray(data) ? data : []);
      } catch (err) {
        setStatementError(err?.message || 'Einzelnachweis konnte aktuell nicht geladen werden.');
        setStatementRows([]);
      } finally {
        setStatementLoading(false);
      }
    },
    [userId, hasFullAccess, statementPeriod]
  );

  useEffect(() => {
    loadTenantQuota();
  }, [loadTenantQuota]);

  useEffect(() => {
    if (isModalOpen && modalView === 'statement' && userId && !hasFullAccess) {
      loadUsageStatement(statementPeriod);
    }
  }, [isModalOpen, modalView, statementPeriod, userId, hasFullAccess, loadUsageStatement]);

  // Echtzeit-Synchronisation auf public.tenant_quotas
  useEffect(() => {
    if (!userId || hasFullAccess) return;

    const channel = supabase
      .channel(`sonar_tenant_quotas_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'tenant_quotas',
          filter: `user_id=eq.${userId}`
        },
        (payload) => {
          if (payload?.new) {
            setQuotaRow(payload.new);
          } else {
            loadTenantQuota();
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, hasFullAccess, loadTenantQuota]);

  // Reagiert zentral auf 'sonar:quota-warning' & 'sonar:open-quota-modal'
  useEffect(() => {
    if (typeof window === 'undefined' || !userId || hasFullAccess) return;

    const handleQuotaWarning = async (ev) => {
      const detail = ev?.detail || {};
      const metricKey = normalizeMetricKey(detail.metric || detail.quotaMetric || 'fax_pages');
      const isBlocked = Boolean(detail.blocked);
      const quotaPayload = detail.quota || {};
      const warnLevel = String(quotaPayload.warning_level || detail.warningLevel || '').toLowerCase();

      await loadTenantQuota();

      if (isBlocked) {
        setFocusedMetricKey(metricKey);
        setBlockedContext({
          blocked: true,
          neededAmount: Number(detail.pageCountNeeded || detail.amountNeeded || 1),
          letterPageCount: detail.letterPageCount || null,
          attachmentPageCount: detail.attachmentPageCount || null,
          message: quotaPayload.message || detail.message || ''
        });
        setIsModalOpen(true);
        return;
      }

      // Nicht-blockierende Warnstufen (80% / 100% mit aktivem Puffer / 125%) einmalig pro Abrechnungsmonat zeigen
      const monthStamp = new Date().toISOString().slice(0, 7);
      const dedupeKey = `sonar_qwarn_${userId}_${monthStamp}_${metricKey}_${warnLevel}`;

      let alreadySeen = false;
      try {
        alreadySeen = Boolean(window.localStorage.getItem(dedupeKey));
      } catch (_e) {}

      if (alreadySeen) return;
      try {
        window.localStorage.setItem(dedupeKey, '1');
      } catch (_e) {}

      if (warnLevel.includes('125') || warnLevel === 'orange') {
        setFocusedMetricKey(metricKey);
        setBlockedContext({
          blocked: false,
          neededAmount: 0,
          message:
            quotaPayload.message ||
            'Sie haben 125 % Ihres Monatskontingents erreicht und nutzen aktuell die zweite Hälfte Ihres kostenfreien Kulanzpuffers (bis 150 %).'
        });
        setIsModalOpen(true);
      } else if (warnLevel && warnLevel !== 'none') {
        setIsBarExpanded(true);
        if (typeof showToast === 'function') {
          showToast(
            quotaPayload.message ||
              'Hinweis: Sie haben 80 % Ihres monatlichen Tarif-Kontingents erreicht. In der Kontingent-Übersicht können Sie jederzeit Details einsehen.',
            'warning'
          );
        }
      }
    };

    const handleManualOpen = async (ev) => {
      const requestedMetric = normalizeMetricKey(ev?.detail?.metric || 'warroom');
      await loadTenantQuota();
      setFocusedMetricKey(requestedMetric);
      setModalView(ev?.detail?.view === 'statement' ? 'statement' : 'overview');
      setBlockedContext(null);
      setIsModalOpen(true);
    };

    window.addEventListener('sonar:quota-warning', handleQuotaWarning);
    window.addEventListener('sonar:open-quota-modal', handleManualOpen);
    return () => {
      window.removeEventListener('sonar:quota-warning', handleQuotaWarning);
      window.removeEventListener('sonar:open-quota-modal', handleManualOpen);
    };
  }, [userId, hasFullAccess, loadTenantQuota, showToast]);

  // Vollzugänge, Demo-Accounts und unlimitierte Konten ausblenden
  if (!loaded || !userId || hasFullAccess || !quotaRow) {
    return null;
  }

  const tierId = String(quotaRow.tier_id || 'demo').toLowerCase();
  if (tierId === 'demo' || tierId === 'owner_unlimited' || Boolean(quotaRow.is_unlimited)) {
    return null;
  }

  const isManagedSaaS = ['bronze', 'silber', 'gold'].includes(tierId);
  if (!isManagedSaaS) {
    return null;
  }

  const currentTierSpec = tierCatalog[tierId] || DEFAULT_TIER_LIMITS.bronze;
  const nextTierSpec = currentTierSpec.nextTier ? tierCatalog[currentTierSpec.nextTier] : null;

  // Dynamisches Auslesen aller 3 Säulen (tolerant gegenüber Spalten-Varianten in tenant_quotas)
  const warroomMetric = computeMetricState({
    key: 'warroom',
    label: 'High-End War-Rooms',
    unit: 'War-Rooms',
    used: quotaRow.warroom_used ?? quotaRow.warrooms_used ?? quotaRow.ai_warroom_used ?? 0,
    baseLimit:
      quotaRow.warroom_limit ??
      quotaRow.warroom_monthly_limit ??
      quotaRow.warrooms_limit ??
      currentTierSpec.warroomLimit,
    extraCredits: quotaRow.extra_warroom_credits ?? quotaRow.extra_warrooms_credits ?? 0,
    graceUnlocked: Boolean(
      quotaRow.warroom_grace_unlocked ??
        quotaRow.warroom_buffer_unlocked ??
        quotaRow.warroom_grace_active ??
        quotaRow.grace_buffer_unlocked ??
        quotaRow.kulanz_aktiv
    )
  });

  const scansMetric = computeMetricState({
    key: 'scans',
    label: 'KI-Dokumenten- & Mail-Scans',
    unit: 'Scans',
    used:
      quotaRow.scan_used ??
      quotaRow.scans_used ??
      quotaRow.ai_scans_used ??
      quotaRow.ai_analyses_used ??
      0,
    baseLimit:
      quotaRow.scan_limit ??
      quotaRow.scans_limit ??
      quotaRow.scan_monthly_limit ??
      currentTierSpec.scanLimit,
    extraCredits: quotaRow.extra_scan_credits ?? quotaRow.extra_scans_credits ?? 0,
    graceUnlocked: Boolean(
      quotaRow.scan_grace_unlocked ??
        quotaRow.scans_grace_unlocked ??
        quotaRow.scan_buffer_unlocked ??
        quotaRow.scans_grace_active ??
        quotaRow.grace_buffer_unlocked ??
        quotaRow.kulanz_aktiv
    )
  });

  const faxMetric = computeMetricState({
    key: 'fax_pages',
    label: 'Cloud-Fax-Seiten',
    unit: 'Seiten',
    used: quotaRow.fax_pages_used ?? 0,
    baseLimit:
      quotaRow.fax_pages_limit ??
      quotaRow.fax_pages_monthly_limit ??
      currentTierSpec.faxPagesLimit,
    extraCredits: quotaRow.extra_fax_pages_credits ?? 0,
    graceUnlocked: Boolean(
      quotaRow.fax_pages_grace_unlocked ??
        quotaRow.fax_grace_unlocked ??
        quotaRow.fax_buffer_unlocked ??
        quotaRow.fax_pages_grace_active ??
        quotaRow.grace_buffer_unlocked ??
        quotaRow.kulanz_aktiv
    )
  });

  const metricsMap = {
    warroom: warroomMetric,
    scans: scansMetric,
    fax_pages: faxMetric
  };
  const metricsList = [warroomMetric, scansMetric, faxMetric];
  const activeModalMetric = metricsMap[focusedMetricKey] || faxMetric;
  const activeAddonSpec = ADDON_PACKAGES[activeModalMetric.key] || ADDON_PACKAGES.fax_pages;

  // Gesamt-Ampelfarbe anhand der höchsten Einzel-Warnstufe bestimmen
  const highestSeverityMetric = [...metricsList].sort((a, b) => b.severity - a.severity)[0];
  const overallColor = highestSeverityMetric?.color || '#10b981';

  const periodEndFormatted = quotaRow.period_end || quotaRow.billing_period_end || quotaRow.reset_at
    ? new Date(quotaRow.period_end || quotaRow.billing_period_end || quotaRow.reset_at).toLocaleDateString('de-DE')
    : null;

  // 1-Klick-Freischaltung des kostenfreien Fair-Use-Kulanzpuffers (+50 % bis 150 %)
  const handleUnlockGraceBuffer = async (metricKey) => {
    setBusyAction(`grace_${metricKey}`);
    try {
      const rpcMetricCandidates =
        metricKey === 'warroom'
          ? ['warroom', 'warrooms']
          : metricKey === 'scans'
            ? ['scans', 'scan']
            : ['fax_pages'];

      const rpcNames = [
        'activate_tenant_grace_buffer',
        'unlock_tenant_grace_buffer',
        'enable_tenant_grace_buffer',
        'activate_grace_buffer'
      ];

      let unlockedOk = false;

      for (const rpcName of rpcNames) {
        for (const mName of rpcMetricCandidates) {
          const { data, error } = await supabase.rpc(rpcName, {
            p_user_id: userId,
            p_metric: mName
          });
          if (!error && (data === true || data?.success || data?.unlocked || data?.grace_unlocked || data !== null)) {
            unlockedOk = true;
            break;
          }
          // Zweiter Versuch nur mit p_metric (falls Funktion auth.uid() ohne p_user_id nutzt)
          const singleArgAttempt = await supabase.rpc(rpcName, { p_metric: mName });
          if (!singleArgAttempt.error) {
            unlockedOk = true;
            break;
          }
        }
        if (unlockedOk) break;
      }

      // Fallback über direktes Spalten-Update, falls RLS es für die Kulanz-Flag erlaubt
      if (!unlockedOk && quotaRow) {
        const existingKeys = Object.keys(quotaRow);
        const candidateFlagCols = [
          `${metricKey}_grace_unlocked`,
          metricKey === 'scans' ? 'scan_grace_unlocked' : null,
          `${metricKey}_buffer_unlocked`,
          `${metricKey}_grace_active`,
          'grace_buffer_unlocked',
          'kulanz_aktiv'
        ].filter((col) => col && existingKeys.includes(col));

        if (candidateFlagCols.length > 0) {
          const patch = { [candidateFlagCols[0]]: true };
          const { error: upErr } = await supabase
            .from('tenant_quotas')
            .update(patch)
            .eq('user_id', userId);
          if (!upErr) unlockedOk = true;
        }
      }

      if (!unlockedOk) {
        throw new Error(
          'Kulanzpuffer konnte serverseitig noch nicht geschaltet werden (bitte RPC activate_tenant_grace_buffer prüfen oder Support kontaktieren).'
        );
      }

      await loadTenantQuota();
      setBlockedContext(null);
      setIsModalOpen(false);
      if (typeof showToast === 'function') {
        showToast(
          'Fair-Use-Kulanzpuffer (bis 150 %) kostenfrei aktiviert! Sie können Ihren Vorgang jetzt sofort ausführen.',
          'success'
        );
      }
    } catch (err) {
      console.error('Kulanzpuffer-Freischaltung Hinweis:', err);
      if (typeof showToast === 'function') {
        showToast(err.message || 'Fehler beim Aktivieren des Kulanzpuffers.', 'error');
      }
    } finally {
      setBusyAction('');
    }
  };

  // Verbindliche 1-Klick-Nachbuchung eines Zusatzpakets (+10 KI-Tiefenläufe / +100 KI-Scans / +100 Fax-Seiten)
  const handleOrderAddonPackage = async (metricKey) => {
    const addon = ADDON_PACKAGES[metricKey];
    if (!addon) return;

    setBusyAction(`addon_${metricKey}`);
    try {
      const firstMandant = Array.isArray(mandanten) && mandanten.length > 0 ? mandanten[0] : null;
      const senderCompany = firstMandant?.firmenname || quotaRow?.fax_sender_header || userEmail;
      const senderName = firstMandant?.ansprechpartner || userEmail;
      const nowIso = new Date().toISOString();

      // 1. Falls eine Sofort-Gutschrift-RPC in Supabase hinterlegt ist, direkt gutschreiben
      let instantCredited = false;
      try {
        const { data: creditRes, error: creditErr } = await supabase.rpc('book_tenant_quota_addon', {
          p_user_id: userId,
          p_metric: metricKey,
          p_amount: addon.amount,
          p_price_eur: addon.priceEur
        });
        if (!creditErr && (creditRes === true || creditRes?.success)) {
          instantCredited = true;
        }
      } catch (_ignoreRpc) {}

      // 2. Falls bei 100% noch kein Kulanzpuffer aktiv war, Kulanzpuffer automatisch mitöffnen, damit sofort weitergearbeitet werden kann
      const mState = metricsMap[metricKey];
      if (!instantCredited && mState && !mState.graceUnlocked && mState.pct < 150) {
        try {
          await supabase.rpc('activate_tenant_grace_buffer', {
            p_user_id: userId,
            p_metric: metricKey === 'scans' ? 'scans' : metricKey
          });
        } catch (_e) {}
      }

      // 3. Prioritäts-Ticket in public.support_tickets anlegen (für Abrechnung & Management-Cockpit)
      const orderSubject = `[ZUSATZPAKET GEBUCHT] ${addon.title} (${addon.priceEur} € netto) – ${senderCompany}`;
      const orderText = [
        'VERBINDLICHE ZUSATZPAKET-NACHBUCHUNG AUS DER KONTINGENT-AMPEL',
        '==================================================================',
        `Mandant / Firma:   ${senderCompany}`,
        `Ansprechpartner:   ${senderName}`,
        `Account-E-Mail:    ${userEmail}`,
        `Aktueller Tarif:   ${currentTierSpec.name.toUpperCase()}`,
        `Gebuchtes Paket:   ${addon.title} (${addon.priceEur},00 € netto zzgl. USt.)`,
        `Aktueller Stand:   ${mState ? `${mState.used} / ${mState.regularTotal} ${mState.unit} (${mState.pct}%)` : '-'}`,
        `Sofort-Gutschrift: ${instantCredited ? 'Ja (automatisch in tenant_quotas verbucht)' : 'Bitte Extra-Credits in tenant_quotas gutschreiben'}`,
        `Zeitstempel:       ${new Date().toLocaleString('de-DE')}`
      ].join('\n');

      const firstMsg = {
        id: 'msg_' + Date.now(),
        sender: 'user',
        sender_name: senderName,
        text: orderText,
        created_at: nowIso
      };

      try {
        const { error: stErr } = await supabase.from('support_tickets').insert([
          {
            user_id: userId,
            user_email: userEmail,
            user_name: senderName,
            user_firma: senderCompany,
            ticket_type: 'sales_upgrade',
            subject: orderSubject,
            status: 'open',
            messages: [firstMsg],
            unread_by_owner: true,
            unread_by_user: false,
            created_at: nowIso,
            updated_at: nowIso
          }
        ]);
        if (stErr) {
          await supabase.rpc('mirror_lead_to_support_tickets', {
            p_subject: orderSubject,
            p_message: orderText
          });
        }
      } catch (_ticketErr) {}

      // 4. E-Mail-Benachrichtigung an Betreiber & Technik
      try {
        const primaryRecipient = legalOp?.adminNotifyEmail || legalOp?.contactEmail || 'mail@agenturbooster.de';
        const recipients = Array.from(
          new Set([primaryRecipient, 'post@wilsdorf.org'].map((r) => String(r || '').trim().toLowerCase()).filter(Boolean))
        );

        await supabase.functions.invoke('sonar-send-email', {
          body: {
            to: recipients,
            subject: orderSubject,
            text: orderText,
            isOwnerAccount: false,
            isFullAccessAccount: true,
            userLoginEmail: legalOp?.contactEmail || 'mail@agenturbooster.de',
            unsereFirma: legalOp?.supportMailSignOffCompany || 'SONAR Cockpit',
            skipPdfAttachment: true,
            skipOwnerCc: true
          }
        });
      } catch (_mailErr) {}

      await loadTenantQuota();
      setConfirmAddonMetric(null);
      setBlockedContext(null);
      setIsModalOpen(false);

      if (typeof showToast === 'function') {
        showToast(
          instantCredited
            ? `${addon.title} wurden Ihrem Konto sofort gutgeschrieben! Sie können direkt weiterarbeiten.`
            : `${addon.title} verbindlich angefordert – unser Team schreibt das Kontingent umgehend frei.`,
          'success'
        );
      }
    } catch (err) {
      console.error('Fehler bei Zusatzpaket-Buchung:', err);
      if (typeof showToast === 'function') {
        showToast('Buchung konnte nicht übermittelt werden: ' + (err.message || err), 'error');
      }
    } finally {
      setBusyAction('');
    }
  };

  // Öffnet direkt das Tarif-Upgrade im bestehenden OnboardingConversionModal
  const handleOpenTierUpgrade = (targetTierId) => {
    setIsModalOpen(false);
    setConfirmAddonMetric(null);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('sonar:open-upgrade-modal', {
          detail: {
            mode: 'onboarding',
            tier: targetTierId || nextTierSpec?.id || 'silber'
          }
        })
      );
    }
  };

  return (
    <>
      {/* --- 1. KOMPAKTE LIVE-KONTINGENT-AMPELLEISTE FÜR AKTIVE SAAS-MANDANTEN --- */}
      <div
        data-help="saas_quota_bar"
        style={{
          marginBottom: '16px',
          padding: '12px 18px',
          borderRadius: '12px',
          background: theme?.cardBg || '#0f172a',
          border:
            highestSeverityMetric.severity >= 2
              ? `1.5px solid ${overallColor}`
              : `1px solid ${theme?.border || '#1e293b'}`,
          color: theme?.textMain || '#ffffff',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          boxSizing: 'border-box'
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            cursor: 'pointer'
          }}
          onClick={() => setIsBarExpanded((prev) => !prev)}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            {/* Visuelle Ampel-Punkte (Grün / Gelb / Rot) + Textstatus für Barrierefreiheit */}
            <span
              aria-hidden="true"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '4px 7px',
                borderRadius: '999px',
                background: isDarkMode ? '#020617' : '#f1f5f9',
                border: `1px solid ${theme?.border || '#334155'}`
              }}
            >
              <span
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: highestSeverityMetric.severity === 0 ? '#10b981' : 'rgba(16,185,129,0.22)'
                }}
              />
              <span
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background:
                    highestSeverityMetric.severity >= 1 && highestSeverityMetric.severity <= 3
                      ? '#f59e0b'
                      : 'rgba(245,158,11,0.22)'
                }}
              />
              <span
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: highestSeverityMetric.severity >= 4 ? '#ef4444' : 'rgba(239,68,68,0.22)'
                }}
              />
            </span>

            <strong style={{ fontSize: '13px', letterSpacing: '0.3px' }}>
              TARIF {currentTierSpec.name.toUpperCase()}
            </strong>

            {/* Kompakte Sofort-Zähler aller 3 Säulen */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {metricsList.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFocusedMetricKey(m.key);
                    setBlockedContext(null);
                    setIsModalOpen(true);
                  }}
                  style={{
                    background: isDarkMode ? '#020617' : '#f8fafc',
                    color: m.severity >= 1 ? m.color : (theme?.textMain || '#e2e8f0'),
                    border: `1px solid ${m.severity >= 1 ? m.color : (theme?.border || '#334155')}`,
                    borderRadius: '999px',
                    padding: '3px 10px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px'
                  }}
                  title={`${m.label}: ${m.used} von ${m.regularTotal} genutzt (${m.pct}%) – Klicken für Details & Zusatzpakete`}
                >
                  <span>{m.key === 'warroom' ? 'War-Rooms:' : m.key === 'scans' ? 'Scans:' : 'Fax:'}</span>
                  <span>
                    {m.used}/{m.regularTotal}
                  </span>
                  {m.graceUnlocked && m.pct >= 100 && (
                    <span style={{ fontSize: '10px', opacity: 0.9 }}>(Kulanz)</span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setFocusedMetricKey(highestSeverityMetric.key);
                setModalView('statement');
                setBlockedContext(null);
                setIsModalOpen(true);
              }}
              style={{
                background: 'transparent',
                color: theme?.textMain || '#e2e8f0',
                border: `1px solid ${theme?.border || '#334155'}`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
              title="Monatlichen Einzelnachweis für Ihre abgerechneten KI-Einheiten anzeigen"
            >
              Einzelnachweis
            </button>

            <button
              type="button"
              onClick={() => {
                setFocusedMetricKey(highestSeverityMetric.key);
                setModalView('overview');
                setBlockedContext(null);
                setIsModalOpen(true);
              }}
              style={{
                background: 'transparent',
                color: highestSeverityMetric.severity >= 2 ? overallColor : (theme?.accent || '#00e5ff'),
                border: `1px solid ${highestSeverityMetric.severity >= 2 ? overallColor : (theme?.accent || '#00e5ff')}`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 800,
                cursor: 'pointer'
              }}
            >
              Kontingente &amp; Pakete
            </button>

            <button
              type="button"
              onClick={() => setIsBarExpanded((prev) => !prev)}
              aria-expanded={isBarExpanded}
              style={{
                background: 'transparent',
                color: theme?.textMuted || '#94a3b8',
                border: `1px solid ${theme?.border || '#334155'}`,
                borderRadius: '6px',
                padding: '5px 9px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              {isBarExpanded ? '▲' : '▼'}
            </button>
          </div>
        </div>

        {/* AUFKLAPPBARE DETAIL-BALKEN ALLER 3 SÄULEN */}
        {isBarExpanded && (
          <div
            style={{
              paddingTop: '10px',
              borderTop: `1px solid ${theme?.border || '#1e293b'}`,
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
              gap: '12px'
            }}
          >
            {metricsList.map((m) => (
              <div
                key={m.key}
                style={{
                  padding: '10px 12px',
                  borderRadius: '8px',
                  background: theme?.inputBg || '#020617',
                  border: `1px solid ${m.severity >= 2 ? m.color : (theme?.border || '#1e293b')}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  textAlign: 'left'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                  <strong style={{ fontSize: '12.5px', color: theme?.textMain || '#ffffff' }}>{m.label}</strong>
                  <span style={{ fontSize: '11px', fontWeight: 800, color: m.color }}>{m.badgeText}</span>
                </div>

                <div style={{ width: '100%', height: '7px', borderRadius: '999px', background: isDarkMode ? '#0f172a' : '#e2e8f0', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${Math.min(100, Math.round((m.used / (m.graceUnlocked ? m.hardCapTotal : m.regularTotal)) * 100))}%`,
                      height: '100%',
                      background: m.color,
                      transition: 'width 0.3s ease'
                    }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px', color: theme?.textMuted || '#94a3b8' }}>
                  <span>
                    <strong>{m.used}</strong> / {m.regularTotal} {m.unit} ({m.pct}%)
                    {m.extraCredits > 0 ? ` • inkl. +${m.extraCredits} Extra` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setFocusedMetricKey(m.key);
                      setBlockedContext(null);
                      setIsModalOpen(true);
                    }}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: theme?.accent || '#00e5ff',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      textDecoration: 'underline',
                      padding: 0
                    }}
                  >
                    Verwalten →
                  </button>
                </div>
              </div>
            ))}

            {periodEndFormatted && (
              <div style={{ gridColumn: '1 / -1', fontSize: '11.5px', color: theme?.textMuted || '#94a3b8', textAlign: 'right' }}>
                Automatische Kontingent-Zurücksetzung zum Abrechnungsstichtag: <strong>{periodEndFormatted}</strong>
              </div>
            )}
          </div>
        )}
      </div>

      {/* --- 2. DIALOG-MODAL: 4-STUFIGE WARNAMPEL, KULANZPUFFER & ZUSATZPAKETE --- */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sonar-quota-modal-title"
          data-sonar-modal-root="true"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            bottom: 0,
            right: desktopHelpSplit ? '33.333%' : 0,
            backgroundColor: 'rgba(2, 6, 23, 0.86)',
            backdropFilter: 'blur(4px)',
            zIndex: 10080,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: modalView === 'statement' ? '880px' : '720px',
              maxHeight: '92dvh',
              background: theme?.cardBg || '#0f172a',
              border: `2px solid ${activeModalMetric.severity >= 2 ? activeModalMetric.color : (theme?.accent || '#00e5ff')}`,
              borderRadius: '16px',
              boxShadow: '0 24px 60px rgba(0, 0, 0, 0.78)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              color: theme?.textMain || '#ffffff',
              textAlign: 'left'
            }}
          >
            {/* HEADER */}
            <div
              style={{
                padding: '16px 22px',
                borderBottom: `1px solid ${theme?.border || '#1e293b'}`,
                background: isDarkMode ? '#020617' : '#f8fafc',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                flexWrap: 'wrap'
              }}
            >
              <div>
                <div
                  id="sonar-quota-modal-title"
                  style={{ fontSize: '16px', fontWeight: 900, display: 'flex', alignItems: 'center', gap: '8px' }}
                >
                  <Icon
                    name={activeModalMetric.severity >= 3 ? 'alert' : 'signal'}
                    size={18}
                    style={{ color: activeModalMetric.color }}
                  />
                  <span>
                    {activeModalMetric.stage === 'red_150'
                      ? `150 %-Schranke erreicht – ${activeModalMetric.label}`
                      : activeModalMetric.stage === 'amber_100_locked'
                        ? `100 % Monatskontingent erreicht – ${activeModalMetric.label}`
                        : activeModalMetric.stage === 'orange_125'
                          ? `125 % Kulanz-Zwischenwarnung – ${activeModalMetric.label}`
                          : `Tarif-Kontingente & Fair-Use-Puffer (${currentTierSpec.name})`}
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: theme?.textMuted || '#94a3b8', marginTop: '3px' }}>
                  Ihre eingegebenen Texte und Dokumente im Hintergrund bleiben vollständig erhalten.
                </div>
              </div>

              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => {
                  setIsModalOpen(false);
                  setConfirmAddonMetric(null);
                }}
                style={{
                  background: 'transparent',
                  border: `1px solid ${theme?.border || '#334155'}`,
                  color: theme?.textMuted || '#94a3b8',
                  borderRadius: '8px',
                  padding: '6px 12px',
                  fontSize: '13px',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                ✕ Schließen
              </button>
            </div>

            {/* HAUPTANSICHT-UMSCHALTER: KONTINGENTE vs. EINZELNACHWEIS (STUFE 4.8) */}
            <div
              style={{
                display: 'flex',
                gap: '8px',
                padding: '10px 22px 0 22px',
                borderBottom: `1px solid ${theme?.border || '#1e293b'}`,
                background: isDarkMode ? '#020617' : '#f8fafc',
                flexWrap: 'wrap'
              }}
            >
              <button
                type="button"
                onClick={() => setModalView('overview')}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px 8px 0 0',
                  border: 'none',
                  borderBottom: modalView === 'overview' ? `3px solid ${theme?.accent || '#0F3D6E'}` : '3px solid transparent',
                  background: 'transparent',
                  color: modalView === 'overview' ? (theme?.textMain || '#ffffff') : (theme?.textMuted || '#94a3b8'),
                  fontSize: '12.5px',
                  fontWeight: modalView === 'overview' ? 800 : 600,
                  cursor: 'pointer'
                }}
              >
                Kontingente &amp; Pakete
              </button>
              <button
                type="button"
                onClick={() => setModalView('statement')}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px 8px 0 0',
                  border: 'none',
                  borderBottom: modalView === 'statement' ? `3px solid ${theme?.accent || '#0F3D6E'}` : '3px solid transparent',
                  background: 'transparent',
                  color: modalView === 'statement' ? (theme?.textMain || '#ffffff') : (theme?.textMuted || '#94a3b8'),
                  fontSize: '12.5px',
                  fontWeight: modalView === 'statement' ? 800 : 600,
                  cursor: 'pointer'
                }}
              >
                Einzelnachweis (Verbrauch &amp; Vergleich)
              </button>
            </div>

            {modalView === 'statement' ? (
              <div style={{ padding: '20px 22px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                    padding: '12px 14px',
                    borderRadius: '10px',
                    background: theme?.inputBg || '#020617',
                    border: `1px solid ${theme?.border || '#334155'}`
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13.5px', fontWeight: 800, color: theme?.textMain || '#ffffff' }}>
                      Ihr monatlicher Einzelgesprächsnachweis für KI-Einheiten
                    </div>
                    <div style={{ fontSize: '11.5px', color: theme?.textMuted || '#94a3b8', marginTop: '2px' }}>
                      Transparente Aufstellung jeder abgebuchten und erstatteten Aktion im gewählten Abrechnungsmonat.
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <label htmlFor="sonar-stmt-period" style={{ fontSize: '11.5px', fontWeight: 700, color: theme?.textMuted || '#94a3b8' }}>
                      Monat:
                    </label>
                    <input
                      id="sonar-stmt-period"
                      type="month"
                      value={statementPeriod}
                      onChange={(e) => setStatementPeriod(e.target.value)}
                      style={{
                        padding: '5px 8px',
                        borderRadius: '6px',
                        border: `1px solid ${theme?.border || '#334155'}`,
                        background: theme?.cardBg || '#0f172a',
                        color: theme?.textMain || '#ffffff',
                        fontSize: '12px',
                        fontWeight: 600
                      }}
                    />
                    <button
                      type="button"
                      disabled={statementLoading}
                      onClick={() => loadUsageStatement(statementPeriod)}
                      style={{
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: `1px solid ${theme?.border || '#334155'}`,
                        background: 'transparent',
                        color: theme?.textMain || '#ffffff',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: statementLoading ? 'wait' : 'pointer'
                      }}
                    >
                      {statementLoading ? 'Lädt...' : 'Aktualisieren'}
                    </button>
                  </div>
                </div>

                {/* Relations-Horizont: Konkrete Praxis-Beispiele für schnelle Einordnung (§ 5 UWG / RDG-neutral) */}
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: '10px',
                    background: isDarkMode ? 'rgba(15, 61, 110, 0.25)' : '#EBF4FC',
                    border: `1px solid ${isDarkMode ? '#1e3a5f' : '#bfd6ec'}`,
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                    gap: '10px',
                    fontSize: '12px',
                    lineHeight: 1.45
                  }}
                >
                  <div>
                    <strong style={{ color: isDarkMode ? '#93c5fd' : '#0F3D6E' }}>Einordnung KI-Scans:</strong>
                    <div style={{ color: theme?.textMain || '#e2e8f0' }}>
                      1 typisches 2-seitiges Mahnschreiben oder Bescheid-PDF einlesen &amp; auswerten = <strong>1 KI-Scan</strong>.
                    </div>
                  </div>
                  <div>
                    <strong style={{ color: isDarkMode ? '#93c5fd' : '#0F3D6E' }}>Einordnung War-Room-Fall:</strong>
                    <div style={{ color: theme?.textMain || '#e2e8f0' }}>
                      Komplette Lagebesprechung inkl. Schriftsatz-Ausarbeitung (bis zu 6 Schritte) = <strong>1 War-Room-Fall</strong>.
                    </div>
                  </div>
                  <div>
                    <strong style={{ color: isDarkMode ? '#93c5fd' : '#0F3D6E' }}>Fairness-Garantie (0 Einheiten):</strong>
                    <div style={{ color: theme?.textMain || '#e2e8f0' }}>
                      Interne Gegenprüfungen, Nachschärfungen und automatische Rollbacks bei Störungen = <strong>0 Einheiten</strong>.
                    </div>
                  </div>
                </div>

                {statementError && (
                  <div
                    role="alert"
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: 'rgba(234, 88, 12, 0.12)',
                      border: '1px solid #ea580c',
                      color: '#ea580c',
                      fontSize: '12.5px',
                      fontWeight: 600
                    }}
                  >
                    {statementError}
                  </div>
                )}

                {(() => {
                  const chargedScans = statementRows
                    .filter((r) => r.quota_metric === 'scans')
                    .reduce((s, r) => s + Number(r.quota_units_charged || 0), 0);
                  const chargedWarroom = statementRows
                    .filter((r) => r.quota_metric === 'warroom')
                    .reduce((s, r) => s + Number(r.quota_units_charged || 0), 0);
                  const freeEntries = statementRows.filter(
                    (r) => Number(r.quota_units_charged || 0) === 0 || Boolean(r.is_rollback)
                  ).length;

                  return (
                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', fontSize: '12px' }}>
                      <span
                        style={{
                          padding: '5px 10px',
                          borderRadius: '999px',
                          background: theme?.inputBg || '#020617',
                          border: `1px solid ${theme?.border || '#334155'}`
                        }}
                      >
                        Abgebuchte KI-Scans: <strong>{chargedScans}</strong>
                      </span>
                      <span
                        style={{
                          padding: '5px 10px',
                          borderRadius: '999px',
                          background: theme?.inputBg || '#020617',
                          border: `1px solid ${theme?.border || '#334155'}`
                        }}
                      >
                        Abgebuchte War-Room-Fälle: <strong>{chargedWarroom}</strong>
                      </span>
                      <span
                        style={{
                          padding: '5px 10px',
                          borderRadius: '999px',
                          background: theme?.inputBg || '#020617',
                          border: `1px solid ${theme?.border || '#334155'}`
                        }}
                      >
                        Inklusive / Erstattet (0 Einheiten): <strong>{freeEntries}</strong>
                      </span>
                    </div>
                  );
                })()}

                {statementLoading ? (
                  <div style={{ padding: '24px', textAlign: 'center', fontSize: '12.5px', color: theme?.textMuted || '#94a3b8' }}>
                    Lade Einzelnachweis für {statementPeriod}...
                  </div>
                ) : statementRows.length === 0 ? (
                  <div
                    style={{
                      padding: '24px',
                      textAlign: 'center',
                      fontSize: '12.5px',
                      color: theme?.textMuted || '#94a3b8',
                      borderRadius: '10px',
                      border: `1px solid ${theme?.border || '#334155'}`,
                      background: theme?.inputBg || '#020617'
                    }}
                  >
                    Für {statementPeriod} liegen noch keine protokollierten Vorgänge vor.
                  </div>
                ) : (
                  <div
                    style={{
                      overflowX: 'auto',
                      borderRadius: '10px',
                      border: `1px solid ${theme?.border || '#334155'}`,
                      background: theme?.inputBg || '#020617'
                    }}
                  >
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', minWidth: '640px' }}>
                      <thead>
                        <tr
                          style={{
                            borderBottom: `1px solid ${theme?.border || '#334155'}`,
                            color: theme?.textMuted || '#94a3b8',
                            textAlign: 'left'
                          }}
                        >
                          <th style={{ padding: '9px 11px' }}>Datum / Zeit</th>
                          <th style={{ padding: '9px 11px' }}>Vorgang / Akte</th>
                          <th style={{ padding: '9px 11px' }}>Aktion</th>
                          <th style={{ padding: '9px 11px', textAlign: 'right' }}>Einheiten</th>
                          <th style={{ padding: '9px 11px', textAlign: 'right' }}>Rest</th>
                          <th style={{ padding: '9px 11px' }}>Hinweis</th>
                        </tr>
                      </thead>
                      <tbody>
                        {statementRows.map((row) => {
                          const units = Number(row.quota_units_charged || 0);
                          return (
                            <tr
                              key={row.id}
                              style={{ borderBottom: `1px solid ${theme?.border || '#1e293b'}` }}
                            >
                              <td style={{ padding: '8px 11px', whiteSpace: 'nowrap', color: theme?.textMuted || '#94a3b8' }}>
                                {row.created_at ? new Date(row.created_at).toLocaleString('de-DE') : '–'}
                              </td>
                              <td style={{ padding: '8px 11px', fontWeight: 600 }}>
                                {row.akte_label || 'Allgemeiner Vorgang'}
                              </td>
                              <td style={{ padding: '8px 11px' }}>
                                {row.action_label_de}
                              </td>
                              <td
                                style={{
                                  padding: '8px 11px',
                                  textAlign: 'right',
                                  fontWeight: 800,
                                  color: row.is_rollback || units === 0 ? '#10b981' : (theme?.textMain || '#ffffff')
                                }}
                              >
                                {units}
                              </td>
                              <td style={{ padding: '8px 11px', textAlign: 'right', color: theme?.textMuted || '#94a3b8' }}>
                                {typeof row.quota_remaining_after === 'number' ? row.quota_remaining_after : '–'}
                              </td>
                              <td style={{ padding: '8px 11px', fontSize: '11.5px', color: row.is_rollback ? '#10b981' : (theme?.textMuted || '#94a3b8') }}>
                                {row.status_note_de}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div style={{ fontSize: '11px', color: theme?.textMuted || '#94a3b8', lineHeight: 1.45 }}>
                  Hinweis: Die Praxis-Beispiele dienen der unverbindlichen Orientierung zur Einordnung Ihres monatlichen Tarifkontingents.
                </div>
              </div>
            ) : (
            <>
            {/* METRIK-REITER (UMSCHALTBAR ZWISCHEN WAR-ROOMS, SCANS & FAX-SEITEN) */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '8px',
                padding: '12px 22px',
                borderBottom: `1px solid ${theme?.border || '#1e293b'}`,
                background: theme?.cardBg || '#0f172a'
              }}
            >
              {metricsList.map((m) => {
                const isSelected = m.key === activeModalMetric.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => {
                      setFocusedMetricKey(m.key);
                      setConfirmAddonMetric(null);
                    }}
                    style={{
                      padding: '9px 10px',
                      borderRadius: '8px',
                      border: isSelected ? `2px solid ${m.color}` : `1px solid ${theme?.border || '#334155'}`,
                      background: isSelected ? 'rgba(148, 163, 184, 0.10)' : 'transparent',
                      color: isSelected ? (theme?.textMain || '#ffffff') : (theme?.textMuted || '#94a3b8'),
                      fontSize: '12px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '2px'
                    }}
                  >
                    <span>{m.key === 'warroom' ? 'War-Rooms' : m.key === 'scans' ? 'KI-Scans' : 'Cloud-Fax'}</span>
                    <span style={{ fontSize: '11px', color: m.color }}>
                      {m.used} / {m.regularTotal} ({m.pct}%)
                    </span>
                  </button>
                );
              })}
            </div>

            {/* BODY */}
            <div style={{ padding: '20px 22px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* AKTUELLER STATUS-BLOCK INKL. 80 / 100 / 125 / 150% SKALA */}
              <div
                style={{
                  padding: '14px 16px',
                  borderRadius: '12px',
                  background: theme?.inputBg || '#020617',
                  border: `1.5px solid ${activeModalMetric.color}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <strong style={{ fontSize: '14px' }}>
                    {activeModalMetric.label}: {activeModalMetric.used} von {activeModalMetric.regularTotal} {activeModalMetric.unit} genutzt
                  </strong>
                  <span
                    style={{
                      background: activeModalMetric.color,
                      color: '#020617',
                      padding: '3px 10px',
                      borderRadius: '999px',
                      fontSize: '11.5px',
                      fontWeight: 900
                    }}
                  >
                    {activeModalMetric.badgeText}
                  </span>
                </div>

                {/* Skalenbalken bis 150% (Markierung bei 80%, 100% und 125%) */}
                <div style={{ position: 'relative', width: '100%', height: '12px', borderRadius: '999px', background: isDarkMode ? '#0f172a' : '#cbd5e1', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${Math.min(100, Math.round((activeModalMetric.used / activeModalMetric.hardCapTotal) * 100))}%`,
                      height: '100%',
                      background: activeModalMetric.color,
                      transition: 'width 0.3s ease'
                    }}
                  />
                  {/* 100%-Markierungslinie (bei 2/3 der 150%-Gesamtskala) */}
                  <div
                    title="100% Reguläres Tarifkontingent"
                    style={{
                      position: 'absolute',
                      left: '66.66%',
                      top: 0,
                      bottom: 0,
                      width: '2px',
                      background: '#ffffff'
                    }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: theme?.textMuted || '#94a3b8' }}>
                  <span>0 %</span>
                  <span>80 % Frühwarnung</span>
                  <span>100 % Tarif ({activeModalMetric.regularTotal})</span>
                  <span>125 % Kulanz</span>
                  <span>150 % Max ({activeModalMetric.hardCapTotal})</span>
                </div>

                {(blockedContext?.message || blockedContext?.neededAmount > 1) && (
                  <div
                    style={{
                      marginTop: '4px',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: 'rgba(245, 158, 11, 0.12)',
                      border: `1px solid ${activeModalMetric.color}`,
                      fontSize: '12.5px',
                      lineHeight: 1.5
                    }}
                  >
                    {blockedContext.neededAmount > 1 && (
                      <div>
                        <strong>Aktueller Auftrag benötigt:</strong> {blockedContext.neededAmount} {activeModalMetric.unit}
                        {blockedContext.letterPageCount
                          ? ` (${blockedContext.letterPageCount} S. Anschreiben + ${blockedContext.attachmentPageCount || 0} S. Anlagen)`
                          : ''}
                        .
                      </div>
                    )}
                    {blockedContext.message && <div>{blockedContext.message}</div>}
                  </div>
                )}
              </div>

              {/* OPTION 1: KOSTENFREIER FAIR-USE-KULANZPUFFER (NUR WENN < 150% UND NOCH NICHT AKTIV) */}
              {!activeModalMetric.graceUnlocked && activeModalMetric.stage !== 'red_150' && (
                <div
                  style={{
                    padding: '15px 16px',
                    borderRadius: '12px',
                    background: 'rgba(16, 185, 129, 0.10)',
                    border: '1.5px solid #10b981',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '14px',
                    flexWrap: 'wrap'
                  }}
                >
                  <div style={{ flex: '1 1 300px' }}>
                    <div style={{ fontSize: '14px', fontWeight: 900, color: '#10b981' }}>
                      1. Kostenfreien Fair-Use-Kulanzpuffer freischalten (+{activeModalMetric.graceBonus} {activeModalMetric.unit} für 0 €)
                    </div>
                    <div style={{ fontSize: '12.5px', color: theme?.textMain || '#e2e8f0', marginTop: '4px', lineHeight: 1.45 }}>
                      Damit kein Fristvorgang liegen bleibt, schenken wir Ihnen in Spitzenmonaten einmalig bis zu <strong>+50 % Kulanzpuffer</strong> (bis {activeModalMetric.hardCapTotal} {activeModalMetric.unit}) ohne Zusatzberechnung.
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleUnlockGraceBuffer(activeModalMetric.key)}
                    style={{
                      background: '#10b981',
                      color: '#020617',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '11px 18px',
                      fontSize: '13px',
                      fontWeight: 900,
                      cursor: busyAction ? 'wait' : 'pointer',
                      whiteSpace: 'nowrap',
                      boxShadow: '0 4px 14px rgba(16, 185, 129, 0.3)'
                    }}
                  >
                    {busyAction === `grace_${activeModalMetric.key}`
                      ? 'Schalte Puffer frei...'
                      : 'Kulanzpuffer jetzt kostenfrei aktivieren'}
                  </button>
                </div>
              )}

              {/* OPTION 2: FLEXIBLES ZUSATZPAKET FÜR DIESEN MONAT NACHBUCHEN */}
              <div
                style={{
                  padding: '15px 16px',
                  borderRadius: '12px',
                  background: theme?.inputBg || '#020617',
                  border: `1px solid ${theme?.accent || '#00e5ff'}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 280px' }}>
                    <div style={{ fontSize: '14px', fontWeight: 900, color: theme?.accent || '#00e5ff' }}>
                      {activeModalMetric.graceUnlocked || activeModalMetric.stage === 'red_150' ? '1.' : '2.'} Zusatzpaket nachbuchen: {activeAddonSpec.title} ({activeAddonSpec.priceEur} € netto)
                    </div>
                    <div style={{ fontSize: '12.5px', color: theme?.textMuted || '#94a3b8', marginTop: '3px', lineHeight: 1.45 }}>
                      {activeAddonSpec.description} Einmalige Zusatzbuchung ohne Tarifbindung.
                    </div>
                  </div>

                  {confirmAddonMetric !== activeModalMetric.key ? (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => setConfirmAddonMetric(activeModalMetric.key)}
                      style={{
                        background: theme?.accent || '#00e5ff',
                        color: '#020617',
                        border: 'none',
                        borderRadius: '10px',
                        padding: '10px 16px',
                        fontSize: '13px',
                        fontWeight: 900,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {activeAddonSpec.title} wählen ({activeAddonSpec.priceEur} €)
                    </button>
                  ) : (
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => handleOrderAddonPackage(activeModalMetric.key)}
                        style={{
                          background: '#10b981',
                          color: '#020617',
                          border: 'none',
                          borderRadius: '8px',
                          padding: '9px 14px',
                          fontSize: '12.5px',
                          fontWeight: 900,
                          cursor: busyAction ? 'wait' : 'pointer'
                        }}
                      >
                        {busyAction === `addon_${activeModalMetric.key}`
                          ? 'Buche Paket...'
                          : `✓ Verbindlich für ${activeAddonSpec.priceEur} € netto buchen`}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => setConfirmAddonMetric(null)}
                        style={{
                          background: 'transparent',
                          border: `1px solid ${theme?.border || '#334155'}`,
                          color: theme?.textMuted || '#94a3b8',
                          borderRadius: '8px',
                          padding: '9px 11px',
                          fontSize: '12px',
                          fontWeight: 'bold',
                          cursor: 'pointer'
                        }}
                      >
                        Abbrechen
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* OPTION 3: DAUERHAFTES TARIF-UPGRADE (BRONZE -> SILBER ODER SILBER -> GOLD) */}
              {nextTierSpec && (
                <div
                  style={{
                    padding: '15px 16px',
                    borderRadius: '12px',
                    background: theme?.inputBg || '#020617',
                    border: `1px solid ${theme?.border || '#334155'}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                    flexWrap: 'wrap'
                  }}
                >
                  <div style={{ flex: '1 1 280px' }}>
                    <div style={{ fontSize: '13.5px', fontWeight: 900, color: theme?.textMain || '#ffffff' }}>
                      Dauerhaft mehr Volumen: Wechsel auf {nextTierSpec.name}
                    </div>
                    <div style={{ fontSize: '12px', color: theme?.textMuted || '#94a3b8', marginTop: '3px', lineHeight: 1.45 }}>
                      Enthält monatlich <strong>{nextTierSpec.warroomLimit} War-Rooms</strong> • <strong>{nextTierSpec.scanLimit} KI-Scans</strong> • <strong>{nextTierSpec.faxPagesLimit} Cloud-Fax-Seiten</strong> (ab {nextTierSpec.promoPrice} €/Mo. im Startvorteil).
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenTierUpgrade(nextTierSpec.id)}
                    style={{
                      background: 'transparent',
                      color: theme?.textMain || '#ffffff',
                      border: `1.5px solid ${theme?.border || '#475569'}`,
                      borderRadius: '10px',
                      padding: '9px 15px',
                      fontSize: '12.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    Auf {nextTierSpec.name} upgraden →
                  </button>
                </div>
              )}
            </div>
            </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
