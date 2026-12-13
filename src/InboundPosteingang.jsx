import React, { useState, useEffect, useCallback, useRef } from 'react';
import Icon from './Icon';
import { supabase } from './supabaseClient';
import { syncToGithub } from './utils';
import {
  cleanSlugForFilename,
  cleanZeichenString,
  extractTextFromPDF,
  fileToBase64
} from './utils/aktenHelpers';
import {
  checkPrivacyGateForScanner,
  createPrivacySession,
  PRIVACY_TOKEN_AI_INSTRUCTION
} from './utils/privacyMasker';
import { PRIMARY_OWNER_USER_ID, isPrimaryOwnerSession, isFullAccessSession } from './config/authRoles';
import {
  INBOUND_FILTER_ALL,
  INBOUND_FILTER_UNLABELED,
  generateCustomLabelKey,
  InboundLabelFilterBar,
  InboundEmailLabelRow
} from './inbound/InboundLabelsModule';
import {
  isEmailHeldByQuietHours,
  hasAnyQuietModeConfigured,
  summarizeMailboxSchedule,
  InboundHeldBufferBanner,
  InboundQuietHoursSettingsPanel
} from './inbound/InboundQuietHoursModule';
import {
  collectBlockedSendersSummary,
  InboundJunkActionButtons,
  InboundJunkRestoreActions,
  InboundBlocklistManagerPanel
} from './inbound/InboundJunkModule';
import {
  formatShortWorkspaceLabel,
  InboundEmailHandoffBadges,
  InboundEmailBridgeActions
} from './inbound/InboundManagementBridgeModule';

const INBOUND_PAGE_STEP = 50;

const EMPTY_LABEL_COUNTS = {
  open_unlabeled: 0,
  archiv_unlabeled: 0,
  junk_total: 0,
  junk_unlabeled: 0,
  held_count: 0,
  next_deliver_at: null,
  open_by_label: {},
  archiv_by_label: {},
  junk_by_label: {}
};

// Prüft lokal, ob ein E-Mail-Label-Array zum aktiven Schnellfilter passt
function matchesLabelFilter(labelsArr, filterKey) {
  const arr = Array.isArray(labelsArr) ? labelsArr : [];
  if (!filterKey || filterKey === INBOUND_FILTER_ALL) return true;
  if (filterKey === INBOUND_FILTER_UNLABELED) return arr.length === 0;
  return arr.includes(filterKey);
}

// Wendet den aktiven Label-Filter serverseitig auf eine Supabase-Abfrage an (GIN-Index-gestützt)
function applyLabelFilterToQuery(query, filterKey) {
  if (!filterKey || filterKey === INBOUND_FILTER_ALL) return query;
  if (filterKey === INBOUND_FILTER_UNLABELED) {
    return query.eq('labels', '{}');
  }
  return query.contains('labels', [filterKey]);
}

const INBOX_ZERO_STORAGE_KEY = 'sonar_inbound_inbox_zero_v1';

// Bereinigt Suchbegriffe für PostgREST .or()-Filter (keine Syntax-Sonderzeichen)
function sanitizePostgrestSearchTerm(raw) {
  return String(raw || '')
    .trim()
    .replace(/[,()%*"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Ermittelt passende Label-Keys zu einem Suchbegriff (Standard- & eigene Mandanten-Labels)
function findMatchingLabelKeysForSearch(cleanTerm, customLabels = []) {
  const low = String(cleanTerm || '').toLowerCase();
  if (!low || low.length < 2) return [];
  const keys = new Set();

  const standardHints = [
    { key: 'rechnung', terms: ['rechnung', 'beleg', 'finanzen', 'zahlung'] },
    { key: 'frist', terms: ['frist', 'behoerde', 'behörde', 'termin', 'mahnung', 'gericht'] },
    { key: 'dringend', terms: ['dringend', 'wichtig', 'eilig', 'prio'] },
    { key: 'kunde', terms: ['kunde', 'mandant', 'anfrage', 'interessent'] },
    { key: 'vertrag', terms: ['vertrag', 'angebot', 'vollmacht'] },
    { key: 'info', terms: ['info', 'kenntnis', 'intern'] }
  ];

  standardHints.forEach((entry) => {
    if (entry.key.includes(low) || entry.terms.some((t) => t.includes(low) || low.includes(t))) {
      keys.add(entry.key);
    }
  });

  (Array.isArray(customLabels) ? customLabels : []).forEach((lbl) => {
    const key = String(lbl?.label_key || '').trim().toLowerCase();
    const name = String(lbl?.name || '').trim().toLowerCase();
    if (!key || !/^[a-z0-9_-]+$/.test(key)) return;
    if (key.includes(low) || name.includes(low)) {
      keys.add(key);
    }
  });

  return Array.from(keys);
}

// Stufe 5.10: Wendet die serverseitige Mail-Direktsuche auf eine Supabase-Abfrage an
function applyMailSearchFilterToQuery(query, rawSearch, customLabels = []) {
  const clean = sanitizePostgrestSearchTerm(rawSearch);
  if (!clean) return query;

  const pattern = `%${clean}%`;
  const orClauses = [
    `subject.ilike.${pattern}`,
    `from_email.ilike.${pattern}`,
    `from_name.ilike.${pattern}`,
    `to_address.ilike.${pattern}`,
    `body_text.ilike.${pattern}`,
    `unsere_firma.ilike.${pattern}`,
    `abteilung_oder_nutzer.ilike.${pattern}`
  ];

  const matchedLabelKeys = findMatchingLabelKeysForSearch(clean, customLabels);
  matchedLabelKeys.forEach((k) => {
    if (/^[a-z0-9_-]+$/.test(k)) {
      orClauses.push(`labels.cs.{${k}}`);
    }
  });

  return query.or(orClauses.join(','));
}

// Stufe 5.10: Lokaler Suchabgleich (für Realtime-Inserts bei aktivem Suchbegriff)
function matchesMailSearchLocal(emailRow, rawSearch, customLabels = []) {
  const clean = sanitizePostgrestSearchTerm(rawSearch).toLowerCase();
  if (!clean) return true;
  if (!emailRow) return false;

  const haystack = [
    emailRow.subject,
    emailRow.from_email,
    emailRow.from_name,
    emailRow.to_address,
    emailRow.body_text,
    emailRow.unsere_firma,
    emailRow.abteilung_oder_nutzer
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (haystack.includes(clean)) return true;

  const rowLabels = Array.isArray(emailRow.labels)
    ? emailRow.labels.map((l) => String(l || '').toLowerCase())
    : [];
  if (rowLabels.some((l) => l.includes(clean))) return true;

  const matchedKeys = findMatchingLabelKeysForSearch(clean, customLabels);
  return matchedKeys.some((k) => rowLabels.includes(k));
}

// Stufe 5.9: Ermittelt den effektiven Label-Filter für den offenen Posteingang im Inbox-Zero-Modus
function getEffectiveOpenLabelFilter(activeLabelFilter, inboxZeroMode) {
  if (inboxZeroMode && (!activeLabelFilter || activeLabelFilter === INBOUND_FILTER_ALL)) {
    return INBOUND_FILTER_UNLABELED;
  }
  return activeLabelFilter || INBOUND_FILTER_ALL;
}

function getStatusFilterForView(viewTab) {
  if (viewTab === 'junk') return ['junk'];
  if (viewTab === 'archiv') return ['uebernommen', 'verworfen'];
  return ['neu', 'in_pruefung'];
}

export default function InboundPosteingang({
  session,
  theme,
  btnTextColor,
  mandanten,
  gegnerListe,
  showToast,
  activeInboundEmailId,
  onImportInboundPayload,
  externalIsOpen,
  onRequestClose,
  onCountsChange,
  externalSearchQuery = '',
  onClearExternalSearch,
  focusMailId = null
}) {
  const [mailboxes, setMailboxes] = useState([]);
  const [openEmails, setOpenEmails] = useState([]);
  const [archivEmails, setArchivEmails] = useState([]);
  const [junkEmails, setJunkEmails] = useState([]);

  // Gefilterte Zähler (für aktuelle Liste & Paginierung) vs. globale Zähler (für Header & Reiter)
  const [openFilteredTotal, setOpenFilteredTotal] = useState(0);
  const [archivFilteredTotal, setArchivFilteredTotal] = useState(0);
  const [junkFilteredTotal, setJunkFilteredTotal] = useState(0);
  const [globalOpenTotal, setGlobalOpenTotal] = useState(0);
  const [globalArchivTotal, setGlobalArchivTotal] = useState(0);
  const [globalJunkTotal, setGlobalJunkTotal] = useState(0);
  const [unreadNeuCount, setUnreadNeuCount] = useState(0);

  // Stufe 5.2: Eigene Mandanten-Labels, Schnellfilter & Picker-Zustand
  const [customLabels, setCustomLabels] = useState([]);
  const [labelCounts, setLabelCounts] = useState(EMPTY_LABEL_COUNTS);
  const [activeLabelFilter, setActiveLabelFilter] = useState(INBOUND_FILTER_ALL);
  const [openLabelPickerMailId, setOpenLabelPickerMailId] = useState(null);

  // Stufe 5.9: Inbox-Zero-Modus beim Labeln (blendet gelabelte offene Mails aus, inkl. Undo-Banner)
  const [inboxZeroMode, setInboxZeroMode] = useState(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(INBOX_ZERO_STORAGE_KEY) === '1';
    } catch (_e) {
      return false;
    }
  });
  const [lastInboxZeroHidden, setLastInboxZeroHidden] = useState(null);

  // Stufe 5.10: Mail-Direktsuche (300 ms Debounce + optionaler Sync mit globaler Hauptsuche)
  const [searchInput, setSearchInput] = useState(() => String(externalSearchQuery || ''));
  const [debouncedSearch, setDebouncedSearch] = useState(() => String(externalSearchQuery || '').trim());

  // Stufe 5.4: Quiet Hours / Gebündelter Posteingang
  const [heldCount, setHeldCount] = useState(0);
  const [nextDeliverAt, setNextDeliverAt] = useState(null);
  const [showQuietSettingsModal, setShowQuietSettingsModal] = useState(false);
  const [isReleasingHeld, setIsReleasingHeld] = useState(false);

  // Stufe 5.5: 1-Klick-Junk, getrennte Junk-Ansicht ('open' | 'archiv' | 'junk') & Blockliste
  const [activeViewTab, setActiveViewTab] = useState('open');
  const [openJunkMenuMailId, setOpenJunkMenuMailId] = useState(null);
  const [showBlocklistPanel, setShowBlocklistPanel] = useState(false);

  // Stufe 5.6 + 6.5a: Explizite Übergabe-Brücke ans SONAR_MANAGERCOCKPIT (Zuständigkeit im Managercockpit)
  const [bridgeContext, setBridgeContext] = useState({ enabled: false, workspaces: [] });
  const [mailBridgeOverrides, setMailBridgeOverrides] = useState({});
  const [bridgeBusyMap, setBridgeBusyMap] = useState({});

  // Stufe 6.5a: Direkt-Antwort & Mitarbeiter-Weiterleitung im Posteingang
  const [composeState, setComposeState] = useState(null);
  const [isSendingQuickMail, setIsSendingQuickMail] = useState(false);

  const [isOpen, setIsOpen] = useState(false);
  const isExternallyControlled = typeof externalIsOpen === 'boolean';
  const effectiveIsOpen = isExternallyControlled ? externalIsOpen : isOpen;
  const handleToggleOpenPanel = () => {
    if (isExternallyControlled) {
      if (effectiveIsOpen && typeof onRequestClose === 'function') {
        onRequestClose();
      }
      return;
    }
    setIsOpen((prev) => !prev);
  };
  const [expandedPreviewId, setExpandedPreviewId] = useState(null);
  const [processingId, setProcessingId] = useState(null);
  const [processingStatus, setProcessingStatus] = useState('');
  const [showAddressesModal, setShowAddressesModal] = useState(false);

  // Stufe 5.1: Lade-, Nachabruf- & Paginierungs-States
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSyncingResend, setIsSyncingResend] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const openLimitRef = useRef(INBOUND_PAGE_STEP);
  const archivLimitRef = useRef(INBOUND_PAGE_STEP);
  const junkLimitRef = useRef(INBOUND_PAGE_STEP);
  const knownEmailIdsRef = useRef(new Set());
  const globalOpenTotalRef = useRef(0);
  const heldCountRef = useRef(0);
  const nextDeliverAtRef = useRef(null);
  const activeLabelFilterRef = useRef(INBOUND_FILTER_ALL);
  const inboxZeroModeRef = useRef(inboxZeroMode);
  const debouncedSearchRef = useRef(debouncedSearch);
  const customLabelsRef = useRef([]);
  const undoBannerTimerRef = useRef(null);
  const hasInitialLoadedRef = useRef(false);
  const manualSyncInFlightRef = useRef(false);
  const labelMutationInFlightRef = useRef(false);

  const userId = session?.user?.id || null;

  useEffect(() => {
    activeLabelFilterRef.current = activeLabelFilter;
  }, [activeLabelFilter]);

  useEffect(() => {
    inboxZeroModeRef.current = inboxZeroMode;
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(INBOX_ZERO_STORAGE_KEY, inboxZeroMode ? '1' : '0');
      }
    } catch (_e) {}
  }, [inboxZeroMode]);

  useEffect(() => {
    debouncedSearchRef.current = debouncedSearch;
  }, [debouncedSearch]);

  useEffect(() => {
    customLabelsRef.current = customLabels;
  }, [customLabels]);

  // Stufe 5.10: 300 ms Debounce für die Mail-Direktsuche
  useEffect(() => {
    const timer = setTimeout(() => {
      const nextTrimmed = String(searchInput || '').trim();
      setDebouncedSearch((prev) => {
        if (prev !== nextTrimmed) {
          openLimitRef.current = INBOUND_PAGE_STEP;
          archivLimitRef.current = INBOUND_PAGE_STEP;
          junkLimitRef.current = INBOUND_PAGE_STEP;
        }
        return nextTrimmed;
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Stufe 5.10: Synchronisation mit dem Schalter in der globalen Hauptsuche
  useEffect(() => {
    const ext = String(externalSearchQuery || '');
    setSearchInput(ext);
    setDebouncedSearch(ext.trim());
    openLimitRef.current = INBOUND_PAGE_STEP;
    archivLimitRef.current = INBOUND_PAGE_STEP;
    junkLimitRef.current = INBOUND_PAGE_STEP;
  }, [externalSearchQuery]);

  // Stufe 5.10: Direktfokus auf eine aus der Hauptsuche ausgewählte E-Mail
  useEffect(() => {
    if (!focusMailId) return;
    setExpandedPreviewId(focusMailId);
    if (openEmails.some((m) => m.id === focusMailId)) {
      setActiveViewTab('open');
    } else if (archivEmails.some((m) => m.id === focusMailId)) {
      setActiveViewTab('archiv');
    } else if (junkEmails.some((m) => m.id === focusMailId)) {
      setActiveViewTab('junk');
    }
  }, [focusMailId, openEmails, archivEmails, junkEmails]);

  useEffect(() => {
    return () => {
      if (undoBannerTimerRef.current) {
        clearTimeout(undoBannerTimerRef.current);
      }
    };
  }, []);



  const handleChangeMailBridgeOverride = useCallback((mailId, nextOverride) => {
    if (!mailId) return;
    setMailBridgeOverrides((prev) => ({
      ...prev,
      [mailId]: nextOverride
    }));
  }, []);

  // Stufe 5.6: Prüft serverseitig, ob dieser Account Zugriff auf Management-Workspaces besitzt
  const loadBridgeContext = useCallback(async () => {
    if (!userId) {
      setBridgeContext({ enabled: false, workspaces: [] });
      return;
    }
    try {
      const { data, error } = await supabase.rpc('get_my_cockpit_management_bridge_context');
      if (!error && data && typeof data === 'object' && data.enabled) {
        setBridgeContext(data);
      } else {
        setBridgeContext({ enabled: false, workspaces: [] });
      }
    } catch (_err) {
      setBridgeContext({ enabled: false, workspaces: [] });
    }
  }, [userId]);

  useEffect(() => {
    loadBridgeContext();
  }, [loadBridgeContext]);

  const renderMailIcon = (size = 16) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
    >
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
  );

  const renderRefreshIcon = (size = 13, spinning = false) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
    >
      {spinning && (
        <animateTransform
          attributeName="transform"
          type="rotate"
          from="0 12 12"
          to="360 12 12"
          dur="0.85s"
          repeatCount="indefinite"
        />
      )}
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  );

  const renderCloudSyncIcon = (size = 13, spinning = false) => {
    if (spinning) return renderRefreshIcon(size, true);
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ flexShrink: 0 }}
      >
        <path d="M20 16.2A4.5 4.5 0 0 0 17.5 8h-1.8A7 7 0 1 0 4 14.9" />
        <path d="M12 12v9" />
        <path d="m8 17 4 4 4-4" />
      </svg>
    );
  };

  const renderSearchIcon = (size = 14) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );

  // Bei Nutzerwechsel Paginierung, Filter, Puffer, Junk & ID-Gedächtnis sauber zurücksetzen
  useEffect(() => {
    openLimitRef.current = INBOUND_PAGE_STEP;
    archivLimitRef.current = INBOUND_PAGE_STEP;
    junkLimitRef.current = INBOUND_PAGE_STEP;
    knownEmailIdsRef.current = new Set();
    globalOpenTotalRef.current = 0;
    heldCountRef.current = 0;
    nextDeliverAtRef.current = null;
    hasInitialLoadedRef.current = false;
    setHeldCount(0);
    setNextDeliverAt(null);
    setActiveViewTab('open');
    setActiveLabelFilter(INBOUND_FILTER_ALL);
    setOpenLabelPickerMailId(null);
    setOpenJunkMenuMailId(null);
    setMailBridgeOverrides({});
    setBridgeBusyMap({});
    setLastInboxZeroHidden(null);
    setSearchInput('');
    setDebouncedSearch('');
  }, [userId]);

  // Aktualisiert die exakten Badge-, Label- & Ruhe-Puffer-Zähler im Hintergrund
  const refreshLabelCounts = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase.rpc('get_inbound_label_counts', {
      p_mailbox_purpose: 'akten_posteingang'
    });
    if (!error && data && typeof data === 'object') {
      setLabelCounts({
        open_unlabeled: Number(data.open_unlabeled || 0),
        archiv_unlabeled: Number(data.archiv_unlabeled || 0),
        junk_total: Number(data.junk_total || 0),
        junk_unlabeled: Number(data.junk_unlabeled || 0),
        held_count: Number(data.held_count || 0),
        next_deliver_at: data.next_deliver_at || null,
        open_by_label: data.open_by_label || {},
        archiv_by_label: data.archiv_by_label || {},
        junk_by_label: data.junk_by_label || {}
      });
      const nextHeld = Number(data.held_count || 0);
      const nextDeliv = data.next_deliver_at || null;
      const nextJunk = Number(data.junk_total || 0);
      setHeldCount(nextHeld);
      setNextDeliverAt(nextDeliv);
      setGlobalJunkTotal(nextJunk);
      heldCountRef.current = nextHeld;
      nextDeliverAtRef.current = nextDeliv;
    }
  }, [userId]);

  const loadInboundData = useCallback(async () => {
    if (!userId) {
      return {
        ok: false,
        openRows: [],
        archivRows: [],
        junkRows: [],
        openTotal: 0,
        archivTotal: 0,
        junkTotal: 0,
        globalOpen: 0,
        globalArchiv: 0,
        globalJunk: 0,
        heldCount: 0
      };
    }

    const currentOpenLimit = Math.max(openLimitRef.current, INBOUND_PAGE_STEP);
    const currentArchivLimit = Math.max(archivLimitRef.current, INBOUND_PAGE_STEP);
    const currentJunkLimit = Math.max(junkLimitRef.current, INBOUND_PAGE_STEP);
    const effectiveOpenFilter = getEffectiveOpenLabelFilter(activeLabelFilter, inboxZeroMode);
    const activeSearch = String(debouncedSearch || '').trim();
    const isOpenFiltered = effectiveOpenFilter !== INBOUND_FILTER_ALL || Boolean(activeSearch);
    const isArchivFiltered = activeLabelFilter !== INBOUND_FILTER_ALL || Boolean(activeSearch);
    const isJunkFiltered = activeLabelFilter !== INBOUND_FILTER_ALL || Boolean(activeSearch);
    const nowIso = new Date().toISOString();

    let openQuery = supabase
      .from('inbound_emails')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .eq('mailbox_purpose', 'akten_posteingang')
      .in('status', ['neu', 'in_pruefung'])
      .lte('deliver_at', nowIso);
    openQuery = applyLabelFilterToQuery(openQuery, effectiveOpenFilter);
    openQuery = applyMailSearchFilterToQuery(openQuery, activeSearch, customLabelsRef.current)
      .order('received_at', { ascending: false })
      .range(0, currentOpenLimit - 1);

    let archivQuery = supabase
      .from('inbound_emails')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .eq('mailbox_purpose', 'akten_posteingang')
      .in('status', ['uebernommen', 'verworfen']);
    archivQuery = applyLabelFilterToQuery(archivQuery, activeLabelFilter);
    archivQuery = applyMailSearchFilterToQuery(archivQuery, activeSearch, customLabelsRef.current)
      .order('received_at', { ascending: false })
      .range(0, currentArchivLimit - 1);

    let junkQuery = supabase
      .from('inbound_emails')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .eq('mailbox_purpose', 'akten_posteingang')
      .eq('status', 'junk');
    junkQuery = applyLabelFilterToQuery(junkQuery, activeLabelFilter);
    junkQuery = applyMailSearchFilterToQuery(junkQuery, activeSearch, customLabelsRef.current)
      .order('received_at', { ascending: false })
      .range(0, currentJunkLimit - 1);

    const [
      mbRes,
      openRes,
      archivRes,
      junkRes,
      neuCountRes,
      customLabelsRes,
      labelCountsRes,
      globalOpenRes,
      globalArchivRes,
      globalJunkRes
    ] = await Promise.all([
      supabase
        .from('inbound_mailboxes')
        .select('*')
        .eq('user_id', userId)
        .eq('mailbox_purpose', 'akten_posteingang')
        .eq('is_active', true)
        .order('created_at', { ascending: true }),
      openQuery,
      archivQuery,
      junkQuery,
      supabase
        .from('inbound_emails')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('mailbox_purpose', 'akten_posteingang')
        .eq('status', 'neu')
        .lte('deliver_at', nowIso),
      supabase
        .from('inbound_custom_labels')
        .select('*')
        .eq('user_id', userId)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true }),
      supabase.rpc('get_inbound_label_counts', {
        p_mailbox_purpose: 'akten_posteingang'
      }),
      isOpenFiltered
        ? supabase
            .from('inbound_emails')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .eq('mailbox_purpose', 'akten_posteingang')
            .in('status', ['neu', 'in_pruefung'])
            .lte('deliver_at', nowIso)
        : Promise.resolve({ count: null }),
      isArchivFiltered
        ? supabase
            .from('inbound_emails')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .eq('mailbox_purpose', 'akten_posteingang')
            .in('status', ['uebernommen', 'verworfen'])
        : Promise.resolve({ count: null }),
      isJunkFiltered
        ? supabase
            .from('inbound_emails')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .eq('mailbox_purpose', 'akten_posteingang')
            .eq('status', 'junk')
        : Promise.resolve({ count: null })
    ]);

    if (openRes.error || archivRes.error || junkRes.error) {
      return {
        ok: false,
        errorMessage:
          (openRes.error || archivRes.error || junkRes.error)?.message ||
          'Datenbankabfrage fehlgeschlagen',
        openRows: [],
        archivRows: [],
        junkRows: [],
        openTotal: globalOpenTotalRef.current,
        archivTotal: 0,
        junkTotal: 0,
        globalOpen: globalOpenTotalRef.current,
        globalArchiv: 0,
        globalJunk: 0,
        heldCount: heldCountRef.current
      };
    }

    const mbRows = Array.isArray(mbRes.data) ? mbRes.data : [];
    const openRows = Array.isArray(openRes.data) ? openRes.data : [];
    const archivRows = Array.isArray(archivRes.data) ? archivRes.data : [];
    const junkRows = Array.isArray(junkRes.data) ? junkRes.data : [];

    const exactFilteredOpen =
      typeof openRes.count === 'number' ? openRes.count : openRows.length;
    const exactFilteredArchiv =
      typeof archivRes.count === 'number' ? archivRes.count : archivRows.length;
    const exactFilteredJunk =
      typeof junkRes.count === 'number' ? junkRes.count : junkRows.length;

    const exactGlobalOpen = isOpenFiltered
      ? typeof globalOpenRes?.count === 'number'
        ? globalOpenRes.count
        : exactFilteredOpen
      : exactFilteredOpen;

    const exactGlobalArchiv = isArchivFiltered
      ? typeof globalArchivRes?.count === 'number'
        ? globalArchivRes.count
        : exactFilteredArchiv
      : exactFilteredArchiv;

    const exactGlobalJunk = isJunkFiltered
      ? typeof globalJunkRes?.count === 'number'
        ? globalJunkRes.count
        : exactFilteredJunk
      : exactFilteredJunk;

    const exactNeuTotal =
      typeof neuCountRes.count === 'number'
        ? neuCountRes.count
        : openRows.filter((e) => e.status === 'neu').length;

    let resolvedHeldCount = heldCountRef.current;
    let resolvedNextDeliver = nextDeliverAtRef.current;

    setMailboxes(mbRows);
    setOpenEmails(openRows);
    setArchivEmails(archivRows);
    setJunkEmails(junkRows);
    setOpenFilteredTotal(exactFilteredOpen);
    setArchivFilteredTotal(exactFilteredArchiv);
    setJunkFilteredTotal(exactFilteredJunk);
    setGlobalOpenTotal(exactGlobalOpen);
    setGlobalArchivTotal(exactGlobalArchiv);
    setGlobalJunkTotal(exactGlobalJunk);
    setUnreadNeuCount(exactNeuTotal);

    if (!customLabelsRes.error && Array.isArray(customLabelsRes.data)) {
      setCustomLabels(customLabelsRes.data);
    }

    if (!labelCountsRes.error && labelCountsRes.data && typeof labelCountsRes.data === 'object') {
      setLabelCounts({
        open_unlabeled: Number(labelCountsRes.data.open_unlabeled || 0),
        archiv_unlabeled: Number(labelCountsRes.data.archiv_unlabeled || 0),
        junk_total: Number(labelCountsRes.data.junk_total || 0),
        junk_unlabeled: Number(labelCountsRes.data.junk_unlabeled || 0),
        held_count: Number(labelCountsRes.data.held_count || 0),
        next_deliver_at: labelCountsRes.data.next_deliver_at || null,
        open_by_label: labelCountsRes.data.open_by_label || {},
        archiv_by_label: labelCountsRes.data.archiv_by_label || {},
        junk_by_label: labelCountsRes.data.junk_by_label || {}
      });
      resolvedHeldCount = Number(labelCountsRes.data.held_count || 0);
      resolvedNextDeliver = labelCountsRes.data.next_deliver_at || null;
      setHeldCount(resolvedHeldCount);
      setNextDeliverAt(resolvedNextDeliver);
      heldCountRef.current = resolvedHeldCount;
      nextDeliverAtRef.current = resolvedNextDeliver;
    }

    globalOpenTotalRef.current = exactGlobalOpen;
    openRows.forEach((r) => {
      if (r?.id) knownEmailIdsRef.current.add(r.id);
    });
    archivRows.forEach((r) => {
      if (r?.id) knownEmailIdsRef.current.add(r.id);
    });
    junkRows.forEach((r) => {
      if (r?.id) knownEmailIdsRef.current.add(r.id);
    });
    hasInitialLoadedRef.current = true;

    return {
      ok: true,
      openRows,
      archivRows,
      junkRows,
      openTotal: exactFilteredOpen,
      archivTotal: exactFilteredArchiv,
      junkTotal: exactFilteredJunk,
      globalOpen: exactGlobalOpen,
      globalArchiv: exactGlobalArchiv,
      globalJunk: exactGlobalJunk,
      heldCount: resolvedHeldCount
    };
  }, [userId, activeLabelFilter, inboxZeroMode, debouncedSearch]);

  useEffect(() => {
    loadInboundData();
  }, [loadInboundData]);

  // Stufe 5.4: 0-DB-Last-Taktgeber – blendet gepufferte E-Mails exakt beim Erreichen des Zustellfensters ein
  useEffect(() => {
    if (!userId) return;

    const checkScheduledDeliveryWindow = async () => {
      if (manualSyncInFlightRef.current) return;
      if (heldCountRef.current <= 0 || !nextDeliverAtRef.current) return;

      const targetMs = Date.parse(nextDeliverAtRef.current);
      if (isNaN(targetMs) || Date.now() < targetMs) return;

      const prevGlobalOpen = globalOpenTotalRef.current;
      const res = await loadInboundData();
      if (res.ok && typeof showToast === 'function') {
        const newlyDelivered = Math.max(0, res.globalOpen - prevGlobalOpen);
        if (newlyDelivered === 1) {
          showToast('Zustellfenster erreicht: 1 gepufferte E-Mail wurde zugestellt.', 'success');
        } else if (newlyDelivered > 1) {
          showToast(
            `Zustellfenster erreicht: ${newlyDelivered} gepufferte E-Mails wurden gebündelt zugestellt.`,
            'success'
          );
        }
      }
    };

    const intervalId = setInterval(checkScheduledDeliveryWindow, 30000);
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        checkScheduledDeliveryWindow();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      clearInterval(intervalId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [userId, loadInboundData, showToast]);

  // Echtzeit-Synchronisation für eingehende E-Mails, Junk-Quarantäne, Quiet Hours, Status- & Label-Updates
  useEffect(() => {
    if (!userId) return;

    const channel = supabase
      .channel(`inbound_emails_cockpit_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'inbound_emails',
          filter: `user_id=eq.${userId}`
        },
        (payload) => {
          const rec = payload.new || payload.old;
          if (rec?.mailbox_purpose && rec.mailbox_purpose !== 'akten_posteingang') return;

          if (payload.eventType === 'INSERT' && payload.new) {
            const incoming = payload.new;
            const alreadyKnown = knownEmailIdsRef.current.has(incoming.id);
            knownEmailIdsRef.current.add(incoming.id);

            // Stufe 5.5: Stille Quarantäne – blockierte Absender/Domains landen geräuschlos im Junk-Ordner
            if (incoming.status === 'junk') {
              if (!alreadyKnown) {
                setGlobalJunkTotal((c) => c + 1);
                if (
                  matchesLabelFilter(incoming.labels, activeLabelFilterRef.current) &&
                  matchesMailSearchLocal(incoming, debouncedSearchRef.current, customLabelsRef.current)
                ) {
                  setJunkFilteredTotal((c) => c + 1);
                  setJunkEmails((prev) => {
                    if (prev.some((e) => e.id === incoming.id)) return prev;
                    return [incoming, ...prev];
                  });
                }
              }
              refreshLabelCounts();
              return;
            }

            // Stufe 5.4: Während Quiet Hours / Zustellfenstern ruhig im Hintergrund puffern (kein Toast!)
            if (isEmailHeldByQuietHours(incoming)) {
              setHeldCount((c) => {
                const next = c + 1;
                heldCountRef.current = next;
                return next;
              });
              if (
                incoming.deliver_at &&
                (!nextDeliverAtRef.current ||
                  Date.parse(incoming.deliver_at) < Date.parse(nextDeliverAtRef.current))
              ) {
                setNextDeliverAt(incoming.deliver_at);
                nextDeliverAtRef.current = incoming.deliver_at;
              }
              refreshLabelCounts();
              return;
            }

            const isOpenStatus = incoming.status === 'neu' || incoming.status === 'in_pruefung';
            const effectiveRtFilter = isOpenStatus
              ? getEffectiveOpenLabelFilter(activeLabelFilterRef.current, inboxZeroModeRef.current)
              : activeLabelFilterRef.current;
            const fitsCurrentFilter =
              matchesLabelFilter(incoming.labels, effectiveRtFilter) &&
              matchesMailSearchLocal(incoming, debouncedSearchRef.current, customLabelsRef.current);

            if (isOpenStatus) {
              if (fitsCurrentFilter) {
                setOpenEmails((prev) => {
                  if (prev.some((e) => e.id === incoming.id)) return prev;
                  return [incoming, ...prev];
                });
                if (!alreadyKnown) {
                  setOpenFilteredTotal((c) => c + 1);
                }
              }
              if (!alreadyKnown) {
                setGlobalOpenTotal((c) => {
                  const next = c + 1;
                  globalOpenTotalRef.current = next;
                  return next;
                });
                if (incoming.status === 'neu') {
                  setUnreadNeuCount((c) => c + 1);
                }
              }
              if (!manualSyncInFlightRef.current && !alreadyKnown && typeof showToast === 'function') {
                showToast(
                  `Neue E-Mail im Posteingang: "${incoming.subject || '(Ohne Betreff)'}"`,
                  'success'
                );
              }
            } else {
              if (fitsCurrentFilter) {
                setArchivEmails((prev) => {
                  if (prev.some((e) => e.id === incoming.id)) return prev;
                  return [incoming, ...prev];
                });
                if (!alreadyKnown) {
                  setArchivFilteredTotal((c) => c + 1);
                }
              }
              if (!alreadyKnown) {
                setGlobalArchivTotal((c) => c + 1);
              }
            }
            refreshLabelCounts();
          } else if (!manualSyncInFlightRef.current && !labelMutationInFlightRef.current) {
            loadInboundData();
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, loadInboundData, refreshLabelCounts, showToast]);

  // Stufe 5.6: 1-Klick-Übergabe als Aufgabe in public.tasks (SONAR_MANAGERCOCKPIT)
  const handleHandoffToTask = async (
    emailRow,
    { workspaceId, assigneeKey, priority = 'normal', dueDays = 2, customNote = '' } = {}
  ) => {
    if (!userId || !emailRow?.id || !bridgeContext?.enabled) return false;

    manualSyncInFlightRef.current = true;
    setBridgeBusyMap((prev) => ({ ...prev, [emailRow.id]: 'task' }));
    try {
      const { data: res, error } = await supabase.rpc('handoff_inbound_email_to_task', {
        p_email_id: emailRow.id,
        p_workspace_id: workspaceId || null,
        p_assignee_key: assigneeKey || null,
        p_priority: priority || 'normal',
        p_due_days: Number.isFinite(dueDays) ? dueDays : 2,
        p_custom_note: customNote ? String(customNote).trim() : null,
        p_auto_archive: true
      });

      if (error) {
        showToast('Aufgaben-Übergabe fehlgeschlagen: ' + error.message, 'error');
        return false;
      }

      setOpenLabelPickerMailId(null);
      await loadInboundData();

      const wsShort = formatShortWorkspaceLabel(
        res?.workspace_id || workspaceId,
        bridgeContext.workspaces
      );
      const assigneeName = res?.assignee_name || 'Team';

      if (res?.kept_open_due_to_frist) {
        showToast(
          `✓ Aufgabe an ${assigneeName} (${wsShort}) übergeben – Mail bleibt wegen „Behörde / Frist“ hier offen.`,
          'success'
        );
      } else if (res?.updated_existing) {
        showToast(
          `✓ Aufgabe im Managercockpit (${wsShort} • ${assigneeName}) aktualisiert.`,
          'success'
        );
      } else {
        showToast(
          `✓ Als Aufgabe an ${assigneeName} (${wsShort}) ins Managercockpit übergeben & archiviert.`,
          'success'
        );
      }
      return true;
    } catch (err) {
      showToast('Fehler bei der Aufgaben-Übergabe: ' + (err?.message || err), 'error');
      return false;
    } finally {
      setBridgeBusyMap((prev) => {
        const next = { ...prev };
        delete next[emailRow.id];
        return next;
      });
      manualSyncInFlightRef.current = false;
    }
  };

  // Stufe 5.6 (Beschluss 2B): Vollautomatische Übergabe als Prüfbeleg an public.transactions
  const handleHandoffToTransaction = async (
    emailRow,
    { workspaceId, assigneeKey, triggeredByLabel = false } = {}
  ) => {
    if (!userId || !emailRow?.id || !bridgeContext?.enabled) return false;

    manualSyncInFlightRef.current = true;
    setBridgeBusyMap((prev) => ({ ...prev, [emailRow.id]: 'tx' }));
    try {
      const { data: res, error } = await supabase.rpc('handoff_inbound_email_to_transaction', {
        p_email_id: emailRow.id,
        p_workspace_id: workspaceId || null,
        p_assignee_key: assigneeKey || null,
        p_amount: null,
        p_direction: null,
        p_auto_archive: true
      });

      if (error) {
        showToast('Finanz-Übergabe fehlgeschlagen: ' + error.message, 'error');
        return false;
      }

      setOpenLabelPickerMailId(null);
      await loadInboundData();

      const wsShort = formatShortWorkspaceLabel(
        res?.workspace_id || workspaceId,
        bridgeContext.workspaces
      );
      const assigneeName = res?.assignee_name || 'Finanzen';
      const detectedNum = Number(res?.detected_amount || 0);
      const amountInfo =
        detectedNum > 0
          ? `${detectedNum.toLocaleString('de-DE', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2
            })} €`
          : 'Prüfbeleg';

      const prefix = triggeredByLabel ? '✓ Label „Rechnung“ → ' : '✓ ';
      if (res?.kept_open_due_to_frist) {
        showToast(
          `${prefix}Prüfbeleg (${amountInfo}) an Finanzen (${wsShort} • ${assigneeName}) übergeben – Mail bleibt wegen Frist offen.`,
          'success'
        );
      } else if (res?.updated_existing) {
        showToast(
          `${prefix}Prüfbeleg (${amountInfo}) in Finanzen (${wsShort} • ${assigneeName}) aktualisiert.`,
          'success'
        );
      } else {
        showToast(
          `${prefix}Als Prüfbeleg (${amountInfo}) in Finanzen (${wsShort} • ${assigneeName}) übergeben & archiviert.`,
          'success'
        );
      }
      return true;
    } catch (err) {
      showToast('Fehler bei der Rechnungs-Übergabe: ' + (err?.message || err), 'error');
      return false;
    } finally {
      setBridgeBusyMap((prev) => {
        const next = { ...prev };
        delete next[emailRow.id];
        return next;
      });
      manualSyncInFlightRef.current = false;
    }
  };

  // Stufe 5.5: 1-Klick-Junk-Markierung (inkl. optionalem Stummschalten von Absender oder Domain; 0 KI-Scans)
  const handleMarkEmailAsJunk = async (emailRow, blockScope = 'none') => {
    if (!userId || !emailRow?.id) return;

    manualSyncInFlightRef.current = true;
    try {
      const { data: res, error } = await supabase.rpc('mark_inbound_email_as_junk', {
        p_email_id: emailRow.id,
        p_block_scope: blockScope,
        p_apply_to_all_mailboxes: true,
        p_sweep_existing_open: true
      });

      if (error) {
        showToast('Junk-Aktion konnte nicht ausgeführt werden: ' + error.message, 'error');
        return;
      }

      setOpenJunkMenuMailId(null);
      await loadInboundData();

      const addedRule = res?.added_rule || null;
      const sweptCount = Number(res?.swept_count || 0);

      if (addedRule) {
        const extraSweep = sweptCount > 0 ? ` (+${sweptCount} weitere offene mitverschoben)` : '';
        showToast(
          `In Junk verschoben & „${addedRule}“ dauerhaft stummgeschaltet${extraSweep} (0 KI-Scans).`,
          'success'
        );
      } else {
        showToast('E-Mail in den Ordner „Junk / Spam“ verschoben (0 KI-Scans).', 'success');
      }
    } catch (err) {
      showToast('Fehler beim Verschieben in Junk: ' + (err?.message || err), 'error');
    } finally {
      manualSyncInFlightRef.current = false;
    }
  };

  // Stufe 5.5: Wiederherstellung aus Junk in den offenen Posteingang (optional inkl. Entsperren des Absenders)
  const handleRestoreFromJunk = async (emailRow, unblockSender = true) => {
    if (!userId || !emailRow?.id) return;

    manualSyncInFlightRef.current = true;
    try {
      const { data: res, error } = await supabase.rpc('restore_inbound_email_from_junk', {
        p_email_id: emailRow.id,
        p_unblock_sender: Boolean(unblockSender)
      });

      if (error) {
        showToast('Wiederherstellung fehlgeschlagen: ' + error.message, 'error');
        return;
      }

      await loadInboundData();
      showToast(
        res?.sender_unblocked
          ? 'E-Mail in den Posteingang geholt & Absender-Sperre aufgehoben.'
          : 'E-Mail wieder in den offenen Posteingang gelegt.',
        'success'
      );
    } catch (err) {
      showToast('Fehler bei der Wiederherstellung: ' + (err?.message || err), 'error');
    } finally {
      manualSyncInFlightRef.current = false;
    }
  };

  // Stufe 5.5: Regel in blocked_senders hinzufügen
  const handleAddBlockedRule = async ({ rule, mailboxId }) => {
    if (!userId || !rule) return false;

    manualSyncInFlightRef.current = true;
    try {
      const { data: res, error } = await supabase.rpc('manage_inbound_blocked_senders', {
        p_action: 'add',
        p_rule: rule,
        p_mailbox_id: mailboxId || null
      });

      if (error) {
        showToast('Blocklisten-Regel fehlgeschlagen: ' + error.message, 'error');
        return false;
      }

      await loadInboundData();
      showToast(`„${res?.rule || rule}“ wurde auf die Blockliste gesetzt (0 KI-Scans).`, 'success');
      return true;
    } catch (err) {
      showToast('Fehler beim Speichern der Blockliste: ' + (err?.message || err), 'error');
      return false;
    } finally {
      manualSyncInFlightRef.current = false;
    }
  };

  // Stufe 5.5: Regel aus blocked_senders entfernen
  const handleRemoveBlockedRule = async ({ rule, mailboxId }) => {
    if (!userId || !rule) return false;

    manualSyncInFlightRef.current = true;
    try {
      const { error } = await supabase.rpc('manage_inbound_blocked_senders', {
        p_action: 'remove',
        p_rule: rule,
        p_mailbox_id: mailboxId || null
      });

      if (error) {
        showToast('Sperre konnte nicht aufgehoben werden: ' + error.message, 'error');
        return false;
      }

      await loadInboundData();
      showToast(`Sperre für „${rule}“ aufgehoben.`, 'success');
      return true;
    } catch (err) {
      showToast('Fehler beim Entfernen der Sperre: ' + (err?.message || err), 'error');
      return false;
    } finally {
      manualSyncInFlightRef.current = false;
    }
  };

  // Stufe 5.4: Empfangszeiten / Quiet Hours pro Postfach speichern
  const handleSaveQuietSettings = async ({
    mailboxId,
    deliveryMode,
    window1,
    window2,
    quietStart,
    quietEnd,
    weekendQuiet,
    applyToAll
  }) => {
    if (!userId) return;

    manualSyncInFlightRef.current = true;
    try {
      const { error } = await supabase.rpc('update_inbound_mailbox_delivery_settings', {
        p_mailbox_id: mailboxId || null,
        p_delivery_mode: deliveryMode,
        p_delivery_window_1: window1,
        p_delivery_window_2: window2,
        p_quiet_start_time: quietStart,
        p_quiet_end_time: quietEnd,
        p_weekend_quiet: weekendQuiet,
        p_apply_to_all_mailboxes: applyToAll
      });

      if (error) {
        showToast('Empfangszeiten konnten nicht gespeichert werden: ' + error.message, 'error');
        return;
      }

      await loadInboundData();
      showToast(
        deliveryMode === 'realtime'
          ? 'Empfang auf 24/7 Echtzeit-Zustellung gestellt.'
          : deliveryMode === 'batched_windows'
            ? `Gebündelte Zustellfenster (${window1}${window2 ? ` & ${window2}` : ''} Uhr) aktiviert.`
            : `Feierabend-/Wochenend-Ruhe (${quietStart}–${quietEnd} Uhr) aktiviert.`,
        'success'
      );
    } catch (err) {
      showToast('Fehler beim Speichern der Empfangszeiten: ' + (err?.message || err), 'error');
    } finally {
      manualSyncInFlightRef.current = false;
    }
  };

  // Stufe 5.4: 1-Klick-Übersteuerung ("Jetzt außerplanmäßig abrufen")
  const handleReleaseHeldNow = async (mailboxId = null) => {
    if (!userId || isReleasingHeld) return;

    manualSyncInFlightRef.current = true;
    setIsReleasingHeld(true);
    try {
      const { data, error } = await supabase.rpc('release_held_inbound_emails', {
        p_mailbox_id: mailboxId || null
      });

      if (error) {
        showToast('Außerplanmäßiger Abruf fehlgeschlagen: ' + error.message, 'error');
        return;
      }

      const releasedCount = Number(data?.released_count || 0);
      await loadInboundData();
      setIsOpen(true);
      setActiveViewTab('open');

      if (releasedCount === 1) {
        showToast('1 gepufferte E-Mail außerplanmäßig in den Posteingang geladen.', 'success');
      } else if (releasedCount > 1) {
        showToast(
          `${releasedCount} gepufferte E-Mails außerplanmäßig in den Posteingang geladen.`,
          'success'
        );
      } else {
        showToast('Alle E-Mails sind bereits im Posteingang sichtbar.', 'info');
      }
    } catch (err) {
      showToast('Fehler beim Abrufen des Ruhe-Puffers: ' + (err?.message || err), 'error');
    } finally {
      manualSyncInFlightRef.current = false;
      setIsReleasingHeld(false);
    }
  };

  // Stufe 5.2: Schnellfilter-Wechsel setzt Paginierung auf Seite 1 zurück
  const handleSelectLabelFilter = (nextFilterKey) => {
    const resolved = nextFilterKey || INBOUND_FILTER_ALL;
    openLimitRef.current = INBOUND_PAGE_STEP;
    archivLimitRef.current = INBOUND_PAGE_STEP;
    junkLimitRef.current = INBOUND_PAGE_STEP;
    setOpenLabelPickerMailId(null);
    setActiveLabelFilter(resolved);
  };

  // Stufe 5.9: Inbox-Zero-Modus umschalten (setzt Paginierung sauber zurück)
  const handleToggleInboxZeroMode = (nextVal) => {
    const resolved = typeof nextVal === 'boolean' ? nextVal : !inboxZeroMode;
    openLimitRef.current = INBOUND_PAGE_STEP;
    setOpenLabelPickerMailId(null);
    if (!resolved) {
      setLastInboxZeroHidden(null);
    }
    setInboxZeroMode(resolved);
  };

  // Stufe 5.10: Mail-Direktsuche leeren (inkl. optionalem Sync zur globalen Hauptsuche)
  const handleClearMailSearch = () => {
    setSearchInput('');
    setDebouncedSearch('');
    openLimitRef.current = INBOUND_PAGE_STEP;
    archivLimitRef.current = INBOUND_PAGE_STEP;
    junkLimitRef.current = INBOUND_PAGE_STEP;
    if (typeof onClearExternalSearch === 'function') {
      onClearExternalSearch();
    }
  };

  // Stufe 5.2 + 5.9 + 6.5a: 1-Klick-Label umschalten – Labels markieren ausnahmslos nur noch (optional Inbox-Zero-Ausblendung mit Undo)
  const handleToggleEmailLabel = async (emailRow, labelKey, forceAdd = null) => {
    if (!userId || !emailRow?.id || !labelKey) return;

    const normalizedKey = String(labelKey).trim().toLowerCase();

    labelMutationInFlightRef.current = true;
    try {
      const { data: updatedLabels, error } = await supabase.rpc('toggle_inbound_email_label', {
        p_email_id: emailRow.id,
        p_label_key: normalizedKey,
        p_force_add: typeof forceAdd === 'boolean' ? forceAdd : null
      });

      if (error) {
        showToast('Label konnte nicht gespeichert werden: ' + error.message, 'error');
        return;
      }

      const finalLabels = Array.isArray(updatedLabels) ? updatedLabels : [];
      const isOpenRow = emailRow.status === 'neu' || emailRow.status === 'in_pruefung';
      const isJunkRow = emailRow.status === 'junk';
      const effectiveFilterForRow = isOpenRow
        ? getEffectiveOpenLabelFilter(activeLabelFilter, inboxZeroMode)
        : activeLabelFilter;
      const stillMatches = matchesLabelFilter(finalLabels, effectiveFilterForRow);
      const updatedRow = { ...emailRow, labels: finalLabels };

      if (isOpenRow) {
        if (stillMatches) {
          setOpenEmails((prev) => {
            const exists = prev.some((item) => item.id === emailRow.id);
            if (exists) {
              return prev.map((item) => (item.id === emailRow.id ? updatedRow : item));
            }
            return sortEmailsByReceivedDesc([updatedRow, ...prev]);
          });
          if (forceAdd === false) {
            setOpenFilteredTotal((c) => c + 1);
          }
        } else {
          setOpenEmails((prev) => prev.filter((item) => item.id !== emailRow.id));
          setOpenFilteredTotal((c) => Math.max(0, c - 1));
          if (openLabelPickerMailId === emailRow.id) setOpenLabelPickerMailId(null);

          // Stufe 5.9: Kurzer Undo-Hinweis, wenn Inbox-Zero die Mail gerade ausgeblendet hat
          if (
            inboxZeroMode &&
            activeLabelFilter === INBOUND_FILTER_ALL &&
            finalLabels.length > 0 &&
            forceAdd !== false
          ) {
            const matchedCustom = customLabels.find(
              (c) => String(c.label_key || '').toLowerCase() === normalizedKey
            );
            setLastInboxZeroHidden({
              mail: updatedRow,
              labelKey: normalizedKey,
              labelName: matchedCustom?.name || normalizedKey
            });
            if (undoBannerTimerRef.current) clearTimeout(undoBannerTimerRef.current);
            undoBannerTimerRef.current = setTimeout(() => {
              setLastInboxZeroHidden(null);
            }, 9000);
          }
        }
      } else if (isJunkRow) {
        if (stillMatches) {
          setJunkEmails((prev) =>
            prev.map((item) =>
              item.id === emailRow.id ? { ...item, labels: finalLabels } : item
            )
          );
        } else {
          setJunkEmails((prev) => prev.filter((item) => item.id !== emailRow.id));
          setJunkFilteredTotal((c) => Math.max(0, c - 1));
          if (openLabelPickerMailId === emailRow.id) setOpenLabelPickerMailId(null);
        }
      } else {
        if (stillMatches) {
          setArchivEmails((prev) =>
            prev.map((item) =>
              item.id === emailRow.id ? { ...item, labels: finalLabels } : item
            )
          );
        } else {
          setArchivEmails((prev) => prev.filter((item) => item.id !== emailRow.id));
          setArchivFilteredTotal((c) => Math.max(0, c - 1));
          if (openLabelPickerMailId === emailRow.id) setOpenLabelPickerMailId(null);
        }
      }

      refreshLabelCounts();
    } catch (err) {
      showToast('Fehler beim Ändern des Labels: ' + (err?.message || err), 'error');
    } finally {
      setTimeout(() => {
        labelMutationInFlightRef.current = false;
      }, 250);
    }
  };

  // Stufe 5.9: Macht das letzte Inbox-Zero-Labeln per 1 Klick rückgängig
  const handleUndoInboxZeroHide = async () => {
    if (!lastInboxZeroHidden?.mail?.id || !lastInboxZeroHidden?.labelKey) return;
    const { mail, labelKey } = lastInboxZeroHidden;
    if (undoBannerTimerRef.current) clearTimeout(undoBannerTimerRef.current);
    setLastInboxZeroHidden(null);
    await handleToggleEmailLabel(mail, labelKey, false);
    showToast('Label entfernt – E-Mail ist wieder im offenen Eingang sichtbar.', 'info');
  };

  // Stufe 5.2: Eigenes Mandanten-Label anlegen oder bearbeiten (0 KI-Scans)
  const handleSaveCustomLabel = async ({ id, name, color, unsere_firma }) => {
    if (!userId) return false;

    try {
      if (id) {
        const { data, error } = await supabase
          .from('inbound_custom_labels')
          .update({
            name,
            color,
            unsere_firma: unsere_firma || null
          })
          .eq('id', id)
          .eq('user_id', userId)
          .select('*')
          .single();

        if (error) {
          const msg =
            error.code === '23505'
              ? 'Ein eigenes Label mit diesem Namen existiert bereits.'
              : error.message;
          showToast('Label konnte nicht aktualisiert werden: ' + msg, 'error');
          return false;
        }

        setCustomLabels((prev) => prev.map((item) => (item.id === id ? data : item)));
        showToast(`Label „${data.name}“ aktualisiert.`, 'success');
        return true;
      }

      const newKey = generateCustomLabelKey();
      const { data, error } = await supabase
        .from('inbound_custom_labels')
        .insert([
          {
            user_id: userId,
            label_key: newKey,
            name,
            color,
            unsere_firma: unsere_firma || null
          }
        ])
        .select('*')
        .single();

      if (error) {
        const msg =
          error.code === '23505'
            ? 'Ein eigenes Label mit diesem Namen existiert für diesen Mandanten bereits.'
            : error.message;
        showToast('Label konnte nicht erstellt werden: ' + msg, 'error');
        return false;
      }

      setCustomLabels((prev) => [...prev, data]);
      showToast(`Eigenes Label „${data.name}“ angelegt (0 KI-Scans).`, 'success');
      return true;
    } catch (err) {
      showToast('Fehler beim Speichern des Labels: ' + (err?.message || err), 'error');
      return false;
    }
  };

  // Stufe 5.2: Eigenes Mandanten-Label löschen & Referenzen bereinigen
  const handleDeleteCustomLabel = async (labelItem) => {
    if (!userId || !labelItem?.id) return;

    const confirmed = window.confirm(
      `Eigenes Label „${labelItem.name}“ wirklich löschen?\n\nDie zugehörigen E-Mails bleiben vollständig erhalten – es wird lediglich dieses Label entfernt.`
    );
    if (!confirmed) return;

    labelMutationInFlightRef.current = true;
    try {
      const { error } = await supabase.rpc('delete_inbound_custom_label', {
        p_label_id: labelItem.id
      });

      if (error) {
        showToast('Label konnte nicht gelöscht werden: ' + error.message, 'error');
        return;
      }

      const deletedKey = String(labelItem.label_key || '').trim().toLowerCase();
      setCustomLabels((prev) => prev.filter((item) => item.id !== labelItem.id));

      const stripKey = (rows) =>
        rows.map((r) => ({
          ...r,
          labels: (Array.isArray(r.labels) ? r.labels : []).filter((k) => k !== deletedKey)
        }));

      setOpenEmails(stripKey);
      setArchivEmails(stripKey);
      setJunkEmails(stripKey);

      if (activeLabelFilter === deletedKey) {
        handleSelectLabelFilter(INBOUND_FILTER_ALL);
      } else {
        refreshLabelCounts();
      }

      showToast(`Eigenes Label „${labelItem.name}“ gelöscht.`, 'success');
    } catch (err) {
      showToast('Fehler beim Löschen des Labels: ' + (err?.message || err), 'error');
    } finally {
      setTimeout(() => {
        labelMutationInFlightRef.current = false;
      }, 250);
    }
  };

  // Stufe 5.1 + 5.4 + 5.5: Manueller Refresh mit sichtbarem Dreh-Spinner & Differenz-Toast
  const handleManualRefresh = async () => {
    if (!userId || isRefreshing || isSyncingResend) return;

    const wasLoadedBefore = hasInitialLoadedRef.current;
    const snapshotIds = new Set(knownEmailIdsRef.current);
    const snapshotGlobalOpen = globalOpenTotalRef.current;
    const snapshotHeld = heldCountRef.current;

    manualSyncInFlightRef.current = true;
    setIsRefreshing(true);

    try {
      const res = await loadInboundData();
      if (!res.ok) {
        showToast(
          'Posteingang konnte nicht aktualisiert werden: ' + (res.errorMessage || 'Unbekannter Fehler'),
          'error'
        );
        return;
      }

      let newlyLoaded = 0;
      let newlyHeld = 0;
      if (wasLoadedBefore) {
        const newIdsInOpenBatch = res.openRows.filter((r) => r?.id && !snapshotIds.has(r.id)).length;
        const countDelta = Math.max(0, res.globalOpen - snapshotGlobalOpen);
        newlyLoaded = Math.max(newIdsInOpenBatch, countDelta);
        newlyHeld = Math.max(0, Number(res.heldCount || 0) - snapshotHeld);
      }

      if (newlyLoaded === 1) {
        showToast('1 neue E-Mail geladen.', 'success');
      } else if (newlyLoaded > 1) {
        showToast(`${newlyLoaded} neue E-Mails geladen.`, 'success');
      } else if (newlyHeld > 0) {
        showToast(
          `${newlyHeld} neue E-Mail(s) im Ruhe-Puffer eingegangen (über „Jetzt außerplanmäßig abrufen“ sofort verfügbar).`,
          'info'
        );
      } else if (Number(res.heldCount || 0) > 0) {
        showToast(
          `Keine neuen fälligen Eingänge (${res.heldCount} im Ruhe-Puffer geparkt).`,
          'info'
        );
      } else {
        showToast('Keine neuen Eingänge – Posteingang ist aktuell.', 'info');
      }
    } catch (err) {
      showToast('Fehler beim Aktualisieren: ' + (err?.message || err), 'error');
    } finally {
      manualSyncInFlightRef.current = false;
      setIsRefreshing(false);
    }
  };

  // Stufe 5.1 + 5.4 + 5.5: Optionaler serverseitiger Resend-Inbound-Nachabruf für verzögerte Webhooks
  const handleResendInboundSync = async () => {
    if (!userId || isSyncingResend || isRefreshing) return;

    const wasLoadedBefore = hasInitialLoadedRef.current;
    const snapshotIds = new Set(knownEmailIdsRef.current);
    const snapshotGlobalOpen = globalOpenTotalRef.current;
    const snapshotHeld = heldCountRef.current;

    manualSyncInFlightRef.current = true;
    setIsSyncingResend(true);

    try {
      const { data: syncRes, error: syncErr } = await supabase.functions.invoke('sonar-inbound-email', {
        body: {
          action: 'sync_resend_inbound',
          limit: 35
        }
      });

      if (syncErr) {
        throw new Error(syncErr.message || 'Edge Function sonar-inbound-email nicht erreichbar.');
      }

      const reloadRes = await loadInboundData();

      if (syncRes?.api_restricted || syncRes?.api_unavailable) {
        showToast(
          syncRes.message ||
            'Resend-Direktabruf für diesen API-Key nicht freigeschaltet (Echtzeit-Webhooks laufen normal).',
          'warning'
        );
        return;
      }

      if (syncRes?.api_error || syncRes?.error) {
        showToast(
          syncRes.message || syncRes.error || 'Resend-Nachabruf konnte nicht abgeschlossen werden.',
          'error'
        );
        return;
      }

      const newUiCount =
        wasLoadedBefore && reloadRes.ok
          ? Math.max(
              reloadRes.openRows.filter((r) => r?.id && !snapshotIds.has(r.id)).length,
              Math.max(0, reloadRes.globalOpen - snapshotGlobalOpen)
            )
          : 0;
      const newHeldCount =
        wasLoadedBefore && reloadRes.ok
          ? Math.max(0, Number(reloadRes.heldCount || 0) - snapshotHeld)
          : 0;

      const syncedInbox = Math.max(Number(syncRes?.synced_inbox_count || 0), newUiCount + newHeldCount);
      const syncedJunk = Number(syncRes?.synced_junk_count || 0);
      const syncedFax = Number(syncRes?.synced_fax_reports || 0);
      const moreHint = syncRes?.has_more_pending
        ? ' (Weitere im Puffer – bei Bedarf erneut klicken)'
        : '';

      if (syncedInbox > 0 && syncedFax > 0) {
        showToast(
          `${syncedInbox} neue E-Mail(s) & ${syncedFax} Fax-Sendebericht(e) geladen${moreHint}.`,
          'success'
        );
      } else if (syncedInbox > 0 && newHeldCount > 0 && newUiCount === 0) {
        showToast(
          `${syncedInbox} E-Mail(s) nachgeladen und gemäß Empfangsfenster im Ruhe-Puffer geparkt${moreHint}.`,
          'success'
        );
      } else if (syncedInbox === 1) {
        showToast(`1 neue E-Mail geladen${moreHint}.`, 'success');
      } else if (syncedInbox > 1) {
        showToast(`${syncedInbox} neue E-Mails geladen${moreHint}.`, 'success');
      } else if (syncedJunk > 0) {
        showToast(
          `${syncedJunk} blockierte E-Mail(s) in den Junk-Ordner sortiert – keine neuen offenen Mails.`,
          'info'
        );
      } else if (syncedFax > 0) {
        showToast(
          `${syncedFax} verzögerte(r) Fax-Sendebericht(e) nachverarbeitet – keine neuen offenen Mails.`,
          'success'
        );
      } else {
        showToast(
          `Keine neuen Eingänge im Resend-Puffer (${Number(syncRes?.checked_count || 0)} geprüft).`,
          'info'
        );
      }
    } catch (err) {
      console.error('Resend-Inbound-Nachabruf Fehler:', err);
      showToast('Resend-Nachabruf fehlgeschlagen: ' + (err?.message || err), 'error');
    } finally {
      manualSyncInFlightRef.current = false;
      setIsSyncingResend(false);
    }
  };

  // Stufe 5.1 + 5.2 + 5.4 + 5.5: Nachlade-Paginierung über das 80er-Limit hinaus (Offen, Archiv & Junk)
  const handleLoadMoreEmails = async () => {
    if (!userId || isLoadingMore) return;

    const currentTab = activeViewTab;
    const currentList =
      currentTab === 'junk'
        ? junkEmails
        : currentTab === 'archiv'
          ? archivEmails
          : openEmails;
    const statusFilter = getStatusFilterForView(currentTab);
    const fromIdx = currentList.length;
    const toIdx = fromIdx + INBOUND_PAGE_STEP - 1;

    setIsLoadingMore(true);
    try {
      let nextQuery = supabase
        .from('inbound_emails')
        .select('*', { count: 'exact' })
        .eq('user_id', userId)
        .eq('mailbox_purpose', 'akten_posteingang')
        .in('status', statusFilter);

      if (currentTab === 'open') {
        nextQuery = nextQuery.lte('deliver_at', new Date().toISOString());
      }

      const loadMoreLabelFilter =
        currentTab === 'open'
          ? getEffectiveOpenLabelFilter(activeLabelFilter, inboxZeroMode)
          : activeLabelFilter;
      nextQuery = applyLabelFilterToQuery(nextQuery, loadMoreLabelFilter);
      nextQuery = applyMailSearchFilterToQuery(nextQuery, debouncedSearch, customLabelsRef.current)
        .order('received_at', { ascending: false })
        .range(fromIdx, toIdx);

      const { data: nextRows, count, error } = await nextQuery;

      if (error) {
        showToast('Weitere E-Mails konnten nicht geladen werden: ' + error.message, 'error');
        return;
      }

      const fetched = Array.isArray(nextRows) ? nextRows : [];
      fetched.forEach((r) => {
        if (r?.id) knownEmailIdsRef.current.add(r.id);
      });

      if (currentTab === 'junk') {
        junkLimitRef.current = Math.max(junkLimitRef.current, fromIdx + INBOUND_PAGE_STEP);
        setJunkEmails((prev) => {
          const existingIds = new Set(prev.map((item) => item.id));
          const uniqueAdded = fetched.filter((item) => !existingIds.has(item.id));
          return [...prev, ...uniqueAdded];
        });
        if (typeof count === 'number') {
          setJunkFilteredTotal(count);
          if (activeLabelFilter === INBOUND_FILTER_ALL && !debouncedSearch) setGlobalJunkTotal(count);
        }
      } else if (currentTab === 'archiv') {
        archivLimitRef.current = Math.max(archivLimitRef.current, fromIdx + INBOUND_PAGE_STEP);
        setArchivEmails((prev) => {
          const existingIds = new Set(prev.map((item) => item.id));
          const uniqueAdded = fetched.filter((item) => !existingIds.has(item.id));
          return [...prev, ...uniqueAdded];
        });
        if (typeof count === 'number') {
          setArchivFilteredTotal(count);
          if (activeLabelFilter === INBOUND_FILTER_ALL && !debouncedSearch) setGlobalArchivTotal(count);
        }
      } else {
        openLimitRef.current = Math.max(openLimitRef.current, fromIdx + INBOUND_PAGE_STEP);
        setOpenEmails((prev) => {
          const existingIds = new Set(prev.map((item) => item.id));
          const uniqueAdded = fetched.filter((item) => !existingIds.has(item.id));
          return [...prev, ...uniqueAdded];
        });
        if (typeof count === 'number') {
          setOpenFilteredTotal(count);
          if (activeLabelFilter === INBOUND_FILTER_ALL && !inboxZeroMode && !debouncedSearch) {
            setGlobalOpenTotal(count);
            globalOpenTotalRef.current = count;
          }
        }
      }
    } catch (err) {
      showToast('Fehler beim Nachladen: ' + (err?.message || err), 'error');
    } finally {
      setIsLoadingMore(false);
    }
  };

  const isFilterActive = activeLabelFilter !== INBOUND_FILTER_ALL;
  const hasActiveSearch = Boolean(String(debouncedSearch || '').trim());
  const isInboxZeroActiveInOpen =
    inboxZeroMode && activeViewTab === 'open' && activeLabelFilter === INBOUND_FILTER_ALL;
  const isOpenQueryFiltered = isFilterActive || hasActiveSearch || inboxZeroMode;
  const isArchivOrJunkFiltered = isFilterActive || hasActiveSearch;

  const sichtbareListe =
    activeViewTab === 'junk'
      ? junkEmails
      : activeViewTab === 'archiv'
        ? archivEmails
        : openEmails;

  const effectiveGlobalOpenTotal = isOpenQueryFiltered
    ? globalOpenTotal
    : Math.max(globalOpenTotal, openEmails.length);
  const effectiveGlobalArchivTotal = isArchivOrJunkFiltered
    ? globalArchivTotal
    : Math.max(globalArchivTotal, archivEmails.length);
  const effectiveGlobalJunkTotal = isArchivOrJunkFiltered
    ? globalJunkTotal
    : Math.max(globalJunkTotal, junkEmails.length);

  const effectiveFilteredOpenTotal = Math.max(openFilteredTotal, openEmails.length);
  const effectiveFilteredArchivTotal = Math.max(archivFilteredTotal, archivEmails.length);
  const effectiveFilteredJunkTotal = Math.max(junkFilteredTotal, junkEmails.length);

  const hiddenByInboxZeroCount = Math.max(
    0,
    effectiveGlobalOpenTotal - Number(labelCounts.open_unlabeled || 0)
  );

  const effectiveNeuCount = isOpenQueryFiltered
    ? unreadNeuCount
    : Math.max(unreadNeuCount, openEmails.filter((e) => e.status === 'neu').length);

  const activeTabTotal =
    activeViewTab === 'junk'
      ? effectiveFilteredJunkTotal
      : activeViewTab === 'archiv'
        ? effectiveFilteredArchivTotal
        : effectiveFilteredOpenTotal;

  const unfilteredTabTotal =
    activeViewTab === 'junk'
      ? effectiveGlobalJunkTotal
      : activeViewTab === 'archiv'
        ? effectiveGlobalArchivTotal
        : effectiveGlobalOpenTotal;

  const remainingToLoad = Math.max(0, activeTabTotal - sichtbareListe.length);

  // Lädt einen gespeicherten Anhang aus dem Bucket "dokumente" als echtes Browser-File-Objekt
  const downloadAttachmentAsFile = async (att) => {
    let blob = null;
    if (att?.storage_path) {
      const { data, error } = await supabase.storage.from('dokumente').download(att.storage_path);
      if (!error && data) blob = data;
    }
    if (!blob && att?.url) {
      const res = await fetch(att.url);
      if (res.ok) blob = await res.blob();
    }
    if (!blob) return null;
    const fname = att.filename || att.safe_filename || 'anhang.pdf';
    const mime = att.content_type || blob.type || 'application/octet-stream';
    return new File([blob], fname, { type: mime });
  };

  // Hilfsfunktion zur chronologischen Einsortierung bei lokalem Listenwechsel
  const sortEmailsByReceivedDesc = (list) =>
    [...list].sort((a, b) => {
      const tA = a?.received_at ? Date.parse(a.received_at) : 0;
      const tB = b?.received_at ? Date.parse(b.received_at) : 0;
      return tB - tA;
    });

  // Status-Update (Verwerfen / Manuell abhaken / Wiederherstellen)
  const handleStatusChange = async (emailRow, nextStatus) => {
    const processedTs =
      nextStatus === 'uebernommen' || nextStatus === 'verworfen' ? new Date().toISOString() : null;
    const nowIso = new Date().toISOString();

    const updatePayload = {
      status: nextStatus,
      processed_at: processedTs
    };
    if (nextStatus === 'neu') {
      updatePayload.deliver_at = nowIso;
    }

    const { error } = await supabase
      .from('inbound_emails')
      .update(updatePayload)
      .eq('id', emailRow.id)
      .eq('user_id', userId);

    if (error) {
      showToast('Status konnte nicht aktualisiert werden: ' + error.message, 'error');
      return;
    }

    const prevStatus = emailRow.status;
    const wasOpen = prevStatus === 'neu' || prevStatus === 'in_pruefung';
    const wasJunk = prevStatus === 'junk';
    const nextIsOpen = nextStatus === 'neu' || nextStatus === 'in_pruefung';
    const updatedRow = { ...emailRow, ...updatePayload };
    const targetFilter = nextIsOpen
      ? getEffectiveOpenLabelFilter(activeLabelFilter, inboxZeroMode)
      : activeLabelFilter;
    const matchesCurrent =
      matchesLabelFilter(updatedRow.labels, targetFilter) &&
      matchesMailSearchLocal(updatedRow, debouncedSearch, customLabels);

    if (wasJunk) {
      setJunkEmails((prev) => prev.filter((item) => item.id !== emailRow.id));
      if (matchesCurrent) {
        setJunkFilteredTotal((c) => Math.max(0, c - 1));
        setArchivFilteredTotal((c) => c + 1);
        setArchivEmails((prev) =>
          sortEmailsByReceivedDesc([updatedRow, ...prev.filter((item) => item.id !== emailRow.id)])
        );
      }
      setGlobalJunkTotal((c) => Math.max(0, c - 1));
      setGlobalArchivTotal((c) => c + 1);
    } else if (wasOpen && !nextIsOpen) {
      setOpenEmails((prev) => prev.filter((item) => item.id !== emailRow.id));
      if (matchesCurrent) {
        setArchivEmails((prev) =>
          sortEmailsByReceivedDesc([updatedRow, ...prev.filter((item) => item.id !== emailRow.id)])
        );
        setOpenFilteredTotal((c) => Math.max(0, c - 1));
        setArchivFilteredTotal((c) => c + 1);
      }
      setGlobalOpenTotal((c) => {
        const next = Math.max(0, c - 1);
        globalOpenTotalRef.current = next;
        return next;
      });
      setGlobalArchivTotal((c) => c + 1);
      if (prevStatus === 'neu') {
        setUnreadNeuCount((c) => Math.max(0, c - 1));
      }
    } else if (!wasOpen && nextIsOpen) {
      setArchivEmails((prev) => prev.filter((item) => item.id !== emailRow.id));
      if (matchesCurrent) {
        setOpenEmails((prev) =>
          sortEmailsByReceivedDesc([updatedRow, ...prev.filter((item) => item.id !== emailRow.id)])
        );
        setArchivFilteredTotal((c) => Math.max(0, c - 1));
        setOpenFilteredTotal((c) => c + 1);
      }
      setGlobalArchivTotal((c) => Math.max(0, c - 1));
      setGlobalOpenTotal((c) => {
        const next = c + 1;
        globalOpenTotalRef.current = next;
        return next;
      });
      if (nextStatus === 'neu') {
        setUnreadNeuCount((c) => c + 1);
      }
    } else if (nextIsOpen) {
      setOpenEmails((prev) =>
        prev.map((item) => (item.id === emailRow.id ? updatedRow : item))
      );
      if (prevStatus === 'neu' && nextStatus !== 'neu') {
        setUnreadNeuCount((c) => Math.max(0, c - 1));
      } else if (prevStatus !== 'neu' && nextStatus === 'neu') {
        setUnreadNeuCount((c) => c + 1);
      }
    } else {
      setArchivEmails((prev) =>
        prev.map((item) => (item.id === emailRow.id ? updatedRow : item))
      );
    }

    refreshLabelCounts();

    if (nextStatus === 'verworfen') {
      showToast('E-Mail in den Papierkorb / Verworfene verschoben.', 'success');
    } else if (nextStatus === 'uebernommen') {
      showToast('E-Mail als erledigt / übernommen markiert.', 'success');
    } else if (nextStatus === 'neu') {
      showToast('E-Mail wieder in den offenen Posteingang gelegt.', 'success');
    }
  };

  // Normalisiert Telefon-/Faxnummern für den exakten Vergleich (0049 / +49 / 0 -> 49...)
  const normalizeFaxDigitsLocal = (raw) => {
    let digits = String(raw || '').replace(/[^0-9]/g, '');
    if (digits.startsWith('0049')) {
      digits = '49' + digits.slice(4);
    } else if (digits.startsWith('0') && digits.length > 4) {
      digits = '49' + digits.slice(1);
    }
    return digits;
  };

  // Analysiert Simple-Fax-Mails & Sendeberichte (inkl. Schutz vor dem "keine Antwort erhalten"-Footer)
  const analyzeFaxGatewayMail = (emailRow, pdfText = '') => {
    const fromLow = String(emailRow?.from_email || '').trim().toLowerCase();
    const fromNameLow = String(emailRow?.from_name || '').trim().toLowerCase();
    const subjectRaw = String(emailRow?.subject || '').trim();
    const subjectLow = subjectRaw.toLowerCase();
    const bodyRaw = String(emailRow?.body_text || '').trim();
    const bodyLow = bodyRaw.toLowerCase();
    const attNames = (Array.isArray(emailRow?.attachments) ? emailRow.attachments : [])
      .map((a) => String(a?.filename || ''))
      .join(' ');

    const fullText = [subjectRaw, bodyRaw, attNames, pdfText || ''].join('\n');
    const tagMatch = fullText.match(/\bFX-([A-F0-9]{8})\b/i);
    const fxHexPrefix = tagMatch ? tagMatch[1].toLowerCase() : null;
    const fxTag = tagMatch ? `FX-${tagMatch[1].toUpperCase()}` : null;

    const isFromSimpleFax =
      fromLow.endsWith('simple-fax.de') ||
      fromNameLow.includes('simple-fax') ||
      subjectLow.includes('simple-fax') ||
      bodyLow.includes('simple-fax.de');

    // Fall 1: Eingehendes Fremd-Fax über Simple-Fax ("Fax von +49... fuer +49...")
    const incomingFaxMatch =
      subjectRaw.match(/\bfax\s+von\s+([+0-9][0-9\s\-()/]{4,22}[0-9])/i) ||
      bodyRaw.match(/teilnehmer mit der nummer\s*['"]?([+0-9][0-9\s\-()/]{4,22}[0-9])['"]?\s*hat ihnen ein fax/i);

    if (incomingFaxMatch) {
      const senderFaxRaw = String(incomingFaxMatch[1] || '').trim();
      return {
        kind: 'incoming_fax',
        fxTag,
        fxHexPrefix,
        senderFaxRaw,
        senderFaxDigits: normalizeFaxDigitsLocal(senderFaxRaw),
        targetFaxRaw: '',
        targetFaxDigits: '',
        simpleFaxId: null,
        sentPages: null,
        isFailed: false
      };
    }

    // Fall 2: Ausgehender Fax-Sendebericht / Übertragungsbericht
    const isFaxReport =
      Boolean(fxTag) ||
      /\bihr fax an\b/i.test(subjectRaw) ||
      subjectLow.includes('fax nicht zugestellt') ||
      subjectLow.includes('sendebericht') ||
      subjectLow.includes('übertragungsbericht') ||
      subjectLow.includes('uebertragungsbericht') ||
      (isFromSimpleFax &&
        (bodyLow.includes('übertragungsbericht') ||
          bodyLow.includes('uebertragungsbericht') ||
          bodyLow.includes('sendebericht') ||
          /\bfax-?id\s*:/i.test(fullText)));

    if (!isFaxReport) {
      return { kind: 'regular_email', fxTag: null, fxHexPrefix: null };
    }

    const targetMatch =
      subjectRaw.match(/\bihr fax an\s+([+0-9][0-9\s\-()/]{4,22}[0-9])/i) ||
      fullText.match(/(?:empf[aä]nger|ziel-telefax|ziel)\s*:\s*([+0-9][0-9\s\-()/]{4,22}[0-9])/i);
    const targetFaxRaw = targetMatch ? String(targetMatch[1] || '').trim() : '';
    const targetFaxDigits = normalizeFaxDigitsLocal(targetFaxRaw);

    const faxIdMatch = fullText.match(/\bfax-?id\s*:\s*([0-9]{4,})/i);
    const simpleFaxId = faxIdMatch ? faxIdMatch[1] : null;

    const pagesMatch = fullText.match(/gesendete seiten\s*:\s*([0-9]+)/i);
    const sentPages = pagesMatch ? Number(pagesMatch[1]) : null;

    let isFailed = false;
    if (
      subjectLow.includes('nicht erfolgreich') ||
      subjectLow.includes('fehlgeschlagen') ||
      subjectLow.includes('nicht zugestellt') ||
      subjectLow.includes('abgebrochen') ||
      subjectLow.includes('(fehler)')
    ) {
      isFailed = true;
    } else if (
      !subjectLow.includes('(erfolgreich)') &&
      !(/\berfolgreich\b/.test(subjectLow) && !subjectLow.includes('nicht'))
    ) {
      const coreBodyLow = bodyLow
        .split(/bitte antworten sie nicht auf diese e-mail/i)[0]
        .split(/sie erhalten diese mail,\s*weil/i)[0]
        .replace(/deshalb werden sie keine antwort erhalten/g, ' ');
      const failWords = [
        'nicht erfolgreich',
        'nicht zugestellt',
        'nicht übermittelt',
        'nicht uebermittelt',
        'nicht übertragen',
        'nicht uebertragen',
        'fehlgeschlagen',
        'abgebrochen',
        'gegenstelle besetzt',
        'übertragung: fehler',
        'uebertragung: fehler',
        'status: fehler'
      ];
      if (failWords.some((w) => coreBodyLow.includes(w))) {
        isFailed = true;
      }
    }

    return {
      kind: 'fax_report',
      fxTag,
      fxHexPrefix,
      senderFaxRaw: '',
      senderFaxDigits: '',
      targetFaxRaw,
      targetFaxDigits,
      simpleFaxId,
      sentPages,
      isFailed
    };
  };

  // Ermittelt OHNE KI (0 Tokens) die zugehörige Akte sowie den vorherigen Versand (bezug_id)
  const resolveAkteAndBezugWithoutAi = async (emailRow, pdfText = '') => {
    if (!userId) {
      return {
        faxMeta: { kind: 'regular_email' },
        matchedFaxJob: null,
        matchedAkte: null,
        matchedBezugHist: null
      };
    }

    const faxMeta = analyzeFaxGatewayMail(emailRow, pdfText);
    const receivedMs = emailRow?.received_at ? Date.parse(emailRow.received_at) : Date.now();

    const [faxJobsRes, aktenRes] = await Promise.all([
      faxMeta.kind === 'fax_report'
        ? supabase
            .from('fax_jobs')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(120)
        : Promise.resolve({ data: [] }),
      supabase
        .from('akten')
        .select('*, akten_historie(id, typ, kanal, datum, aktion, created_at)')
        .eq('user_id', userId)
    ]);

    const faxJobs = Array.isArray(faxJobsRes?.data) ? faxJobsRes.data : [];
    const allAkten = (Array.isArray(aktenRes?.data) ? aktenRes.data : []).filter((a) => !a.is_demo_showcase);

    // 1. Passenden Fax-Job ermitteln (falls Sendebericht)
    let matchedFaxJob = null;
    if (faxMeta.kind === 'fax_report' && faxJobs.length > 0) {
      // Stufe 1: Direkte Verknüpfung über inbound_email_id
      matchedFaxJob = faxJobs.find((j) => j.inbound_email_id && j.inbound_email_id === emailRow.id) || null;

      // Stufe 2: Exakter Treffer über [FX-XXXXXXXX]
      if (!matchedFaxJob && faxMeta.fxHexPrefix && faxMeta.fxTag) {
        matchedFaxJob =
          faxJobs.find(
            (j) =>
              String(j.id || '').toLowerCase().startsWith(faxMeta.fxHexPrefix) ||
              String(j.subject || '').toUpperCase().includes(faxMeta.fxTag)
          ) || null;
      }

      // Stufe 3: Normalisierte Ziel-Faxnummer + Zeitfenster + optionale Seitenzahl
      if (!matchedFaxJob && faxMeta.targetFaxDigits && faxMeta.targetFaxDigits.length >= 6) {
        const tail8 =
          faxMeta.targetFaxDigits.length >= 8
            ? faxMeta.targetFaxDigits.slice(-8)
            : faxMeta.targetFaxDigits;

        const realCandidates = faxJobs.filter((j) => {
          if (j.provider === 'demo_simulation') return false;
          const jDigits = String(j.recipient_fax_digits || normalizeFaxDigitsLocal(j.recipient_fax || ''));
          if (!jDigits) return false;
          const numberMatches = jDigits === faxMeta.targetFaxDigits || (tail8.length >= 7 && jDigits.endsWith(tail8));
          if (!numberMatches) return false;
          const jobCreatedMs = j.created_at ? Date.parse(j.created_at) : 0;
          if (jobCreatedMs && receivedMs && jobCreatedMs > receivedMs + 10 * 60 * 1000) return false;
          return true;
        });

        if (realCandidates.length > 0) {
          const pageFiltered =
            Number.isFinite(faxMeta.sentPages) && faxMeta.sentPages > 0
              ? realCandidates.filter((j) => Number(j.page_count) === faxMeta.sentPages)
              : [];
          const pool = pageFiltered.length > 0 ? pageFiltered : realCandidates;

          pool.sort((a, b) => {
            const dA = Math.abs(receivedMs - (a.created_at ? Date.parse(a.created_at) : 0));
            const dB = Math.abs(receivedMs - (b.created_at ? Date.parse(b.created_at) : 0));
            return dA - dB;
          });
          matchedFaxJob = pool[0];
        }
      }
    }

    // 2. Zugehörige Akte ermitteln
    let matchedAkte = null;
    const combinedSearchText = [emailRow?.subject || '', emailRow?.body_text || '', pdfText || ''].join('\n');
    const combinedLower = combinedSearchText.toLowerCase();
    const combinedCleaned = cleanZeichenString(combinedSearchText);

    // Stufe 1: Über matchedFaxJob.akte_id
    if (matchedFaxJob?.akte_id) {
      matchedAkte = allAkten.find((a) => a.id === matchedFaxJob.akte_id) || null;
    }

    // Stufe 2: Über matchedFaxJob.unser_zeichen oder "Unser Zeichen: ..." im Job-Betreff
    if (!matchedAkte && matchedFaxJob) {
      let jobZeichen = String(matchedFaxJob.unser_zeichen || '').trim();
      if (!jobZeichen && matchedFaxJob.subject) {
        const uzMatch = String(matchedFaxJob.subject).match(/Unser Zeichen:\s*([^\s/|—[\]]+)/i);
        if (uzMatch && uzMatch[1].toLowerCase() !== 'neu') {
          jobZeichen = uzMatch[1].trim();
        }
      }
      if (jobZeichen) {
        const cleanJobUz = cleanZeichenString(jobZeichen);
        if (cleanJobUz.length >= 3) {
          matchedAkte = allAkten.find((a) => cleanZeichenString(a.unser_zeichen) === cleanJobUz) || null;
        }
      }
    }

    // Stufe 3: Direktes Vorkommen von unser_zeichen im Betreff, Mailtext oder PDF-Text (für Fax & normale E-Mails!)
    if (!matchedAkte) {
      const uzHits = allAkten.filter((a) => {
        const rawUz = String(a.unser_zeichen || '').trim();
        if (rawUz.length < 4) return false;
        if (combinedLower.includes(rawUz.toLowerCase())) return true;
        const cl = cleanZeichenString(rawUz);
        return cl.length >= 6 && combinedCleaned.includes(cl);
      });
      if (uzHits.length === 1) {
        matchedAkte = uzHits[0];
      } else if (uzHits.length > 1) {
        matchedAkte = uzHits.find((a) => a.status !== 'Erledigt') || uzHits[0];
      }
    }

    // Stufe 4: Direktes Vorkommen des gegnerischen Aktenzeichens (ab 6 Zeichen Länge)
    if (!matchedAkte) {
      const azHits = allAkten.filter((a) => {
        const rawAz = String(a.aktenzeichen || '').trim();
        if (rawAz.length < 6) return false;
        return combinedLower.includes(rawAz.toLowerCase());
      });
      if (azHits.length === 1) {
        matchedAkte = azHits[0];
      } else if (azHits.length > 1) {
        matchedAkte = azHits.find((a) => a.status !== 'Erledigt') || azHits[0];
      }
    }

    // Stufe 5: Fallback für Fax-Berichte / eingehende Faxe über die Faxnummer in akten_historie oder Gegner-CRM
    const lookupFaxDigits = faxMeta.targetFaxDigits || faxMeta.senderFaxDigits || '';
    if (!matchedAkte && lookupFaxDigits.length >= 7) {
      const tail7 = lookupFaxDigits.slice(-7);
      let bestHistTs = -1;
      for (const akte of allAkten) {
        const hList = Array.isArray(akte.akten_historie) ? akte.akten_historie : [];
        for (const h of hList) {
          if (h.typ !== 'Ausgang') continue;
          const hDigits = normalizeFaxDigitsLocal(h.aktion || '');
          if (hDigits && hDigits.includes(tail7)) {
            const ts = h.created_at ? Date.parse(h.created_at) : h.datum ? Date.parse(h.datum) : 0;
            if (ts > bestHistTs) {
              bestHistTs = ts;
              matchedAkte = akte;
            }
          }
        }
      }

      if (!matchedAkte && Array.isArray(gegnerListe) && gegnerListe.length > 0) {
        const matchingCrmOpponents = gegnerListe.filter((g) => {
          const gFax = normalizeFaxDigitsLocal(g.fax || '');
          return gFax && gFax.endsWith(tail7);
        });
        if (matchingCrmOpponents.length === 1) {
          const oppNameLow = String(matchingCrmOpponents[0].name || '').trim().toLowerCase();
          const openMatches = allAkten.filter(
            (a) => a.status !== 'Erledigt' && String(a.gegner_name || '').trim().toLowerCase() === oppNameLow
          );
          if (openMatches.length === 1) {
            matchedAkte = openMatches[0];
          }
        }
      }
    }

    // 3. Vorherigen Versand (bezug_id) innerhalb der erkannten Akte ermitteln
    let matchedBezugHist = null;
    if (matchedAkte) {
      const sortedHist = [...(Array.isArray(matchedAkte.akten_historie) ? matchedAkte.akten_historie : [])].sort(
        (a, b) => {
          const tA = a.created_at ? Date.parse(a.created_at) : a.datum ? Date.parse(a.datum) : 0;
          const tB = b.created_at ? Date.parse(b.created_at) : b.datum ? Date.parse(b.datum) : 0;
          return tB - tA;
        }
      );

      const effectiveTag =
        faxMeta.fxTag ||
        (matchedFaxJob?.id ? `FX-${String(matchedFaxJob.id).slice(0, 8).toUpperCase()}` : null);

      // Stufe 1: Exakte historie_id aus fax_jobs
      if (matchedFaxJob?.historie_id) {
        matchedBezugHist =
          sortedHist.find((h) => h.id === matchedFaxJob.historie_id) || {
            id: matchedFaxJob.historie_id,
            aktion: matchedFaxJob.subject || 'Vorheriger Cloud-Fax-Versand'
          };
      }

      // Stufe 2: [FX-XXXXXXXX]-Tag im Aktionstext der Akten-Historie
      if (!matchedBezugHist && effectiveTag) {
        matchedBezugHist =
          sortedHist.find(
            (h) => h.typ === 'Ausgang' && String(h.aktion || '').toUpperCase().includes(effectiveTag)
          ) || null;
      }

      // Stufe 3: Letzter passender Fax-Ausgang in dieser Akte
      if (!matchedBezugHist && faxMeta.kind === 'fax_report') {
        const faxAusgaenge = sortedHist.filter(
          (h) =>
            h.typ === 'Ausgang' &&
            (/fax/i.test(String(h.kanal || '')) || /fax/i.test(String(h.aktion || '')))
        );
        if (lookupFaxDigits.length >= 7) {
          const tail7 = lookupFaxDigits.slice(-7);
          matchedBezugHist =
            faxAusgaenge.find((h) => normalizeFaxDigitsLocal(h.aktion || '').includes(tail7)) ||
            faxAusgaenge[0] ||
            null;
        } else {
          matchedBezugHist = faxAusgaenge[0] || null;
        }
      }

      // Stufe 4: Bei E-Mail-Antworten / eingehenden Faxen auf bestehende Akte -> letzter Ausgang als Bezug
      if (!matchedBezugHist && (faxMeta.kind === 'incoming_fax' || /^(re|aw|antwort)\s*:/i.test(emailRow?.subject || ''))) {
        matchedBezugHist = sortedHist.find((h) => h.typ === 'Ausgang') || null;
      }
    }

    return {
      faxMeta,
      matchedFaxJob,
      matchedAkte,
      matchedBezugHist
    };
  };

  // Option B: Schnelle Direkt-Übernahme in die Akten-Maske OHNE KI-Aufruf (0 Tokens, inkl. Akten- & Vorversand-Erkennung)
  const handleDirectTransferWithoutAi = async (emailRow) => {
    setProcessingId(emailRow.id);
    setProcessingStatus('Ordne Akte & vorherigen Versand zu...');

    try {
      const attachments = Array.isArray(emailRow.attachments) ? emailRow.attachments : [];
      const primaryPdf = attachments.find(
        (a) =>
          String(a.filename || '').toLowerCase().endsWith('.pdf') ||
          String(a.content_type || '').toLowerCase().includes('pdf')
      );

      let localPdfText = '';
      if (primaryPdf) {
        try {
          const primaryFileObj = await downloadAttachmentAsFile(primaryPdf);
          if (primaryFileObj) {
            localPdfText = (await extractTextFromPDF(primaryFileObj)) || '';
          }
        } catch (_pdfErr) {}
      }

      const extraFiles = [];
      for (const att of attachments) {
        if (primaryPdf && att === primaryPdf) continue;
        try {
          const f = await downloadAttachmentAsFile(att);
          if (f) extraFiles.push(f);
        } catch (_e) {}
      }

      const { faxMeta, matchedFaxJob, matchedAkte, matchedBezugHist } = await resolveAkteAndBezugWithoutAi(
        emailRow,
        localPdfText
      );

      const receivedDate = emailRow.received_at
        ? new Date(emailRow.received_at).toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0];

      const senderEmail = emailRow.reply_to_email || emailRow.from_email || '';
      const senderName = emailRow.from_name || senderEmail || 'E-Mail-Absender';

      const effectiveTag =
        faxMeta.fxTag ||
        (matchedFaxJob?.id ? `FX-${String(matchedFaxJob.id).slice(0, 8).toUpperCase()}` : null);

      const cleanPdfBody = localPdfText
        ? localPdfText.replace(/--- Seite \d+ ---/g, '').trim()
        : '';
      const combinedRawText = [
        emailRow.body_text || '',
        cleanPdfBody ? `\n=== PDF-TEXT ===\n${cleanPdfBody}` : ''
      ]
        .filter(Boolean)
        .join('\n')
        .trim();

      let directPayload;

      if (faxMeta.kind === 'fax_report') {
        const displayTargetFax = matchedFaxJob?.recipient_fax || faxMeta.targetFaxRaw || '';
        const statusPrefix = faxMeta.isFailed
          ? '⚠️ Fax-Sendebericht (FEHLER / Nicht zugestellt)'
          : '✓ Fax-Sendebericht (Übertragung OK)';
        const tagPart = effectiveTag ? ` [${effectiveTag}]` : '';
        const faxIdPart = faxMeta.simpleFaxId ? ` (Fax-ID: ${faxMeta.simpleFaxId})` : '';
        const targetPart = displayTargetFax ? ` an ${displayTargetFax}` : '';

        const autoRefLines = [
          '=== AUTOMATISCHE FAX-SENDEBERICHT-ZUORDNUNG ===',
          effectiveTag ? `Tracking-Kennung: [${effectiveTag}]` : null,
          faxMeta.simpleFaxId ? `Simple-Fax-ID: ${faxMeta.simpleFaxId}` : null,
          matchedAkte?.unser_zeichen || matchedFaxJob?.unser_zeichen
            ? `Zugeordnete Akte: ${matchedAkte?.unser_zeichen || matchedFaxJob?.unser_zeichen}`
            : null,
          matchedBezugHist?.aktion ? `Bezug auf Vorversand: ${matchedBezugHist.aktion}` : null,
          '==============================================',
          ''
        ]
          .filter((l) => l !== null)
          .join('\n');

        const resolvedBezId = matchedBezugHist?.id || matchedFaxJob?.historie_id || undefined;
        const resolvedGegnerName =
          matchedAkte?.gegner_name || matchedFaxJob?.gegner_name || 'Simple-Fax Sendebericht';

        directPayload = {
          akte_id: matchedAkte?.id || matchedFaxJob?.akte_id || undefined,
          bezug_id: resolvedBezId,
          bezugId: resolvedBezId,
          clear_old_fristen: false,
          unser_zeichen: matchedAkte?.unser_zeichen || matchedFaxJob?.unser_zeichen || '',
          aktenzeichen: matchedAkte?.aktenzeichen || '',
          typ: 'Intern',
          kanal: 'Cloud-Fax (Sendebericht)',
          datum: receivedDate,
          thema: matchedAkte?.thema || emailRow.subject || 'Fax-Sendebericht',
          aktion: `${statusPrefix}${tagPart}${targetPart}${faxIdPart}`.trim(),
          kontakt: resolvedGegnerName,
          gegner_name: resolvedGegnerName,
          ansprechpartner: matchedAkte?.gegner_ansprechpartner || '',
          gegner_ansprechpartner: matchedAkte?.gegner_ansprechpartner || '',
          gegner_telefon: matchedAkte?.gegner_telefon || '',
          gegner_email: matchedAkte?.gegner_email || '',
          gegner_fax: displayTargetFax,
          unsere_firma:
            matchedAkte?.unsere_firma || matchedFaxJob?.unsere_firma || emailRow.unsere_firma || '',
          brief_entwurf: `${autoRefLines}${emailRow.body_text || ''}`.trim(),
          raw_text: combinedRawText || emailRow.body_text || '',
          pdf_url: primaryPdf?.url || matchedFaxJob?.report_pdf_url || undefined
        };
      } else if (faxMeta.kind === 'incoming_fax') {
        const resolvedGegnerName = matchedAkte?.gegner_name || `Fax ${faxMeta.senderFaxRaw || ''}`.trim();
        directPayload = {
          akte_id: matchedAkte?.id || undefined,
          bezug_id: matchedBezugHist?.id || undefined,
          bezugId: matchedBezugHist?.id || undefined,
          unser_zeichen: matchedAkte?.unser_zeichen || '',
          aktenzeichen: matchedAkte?.aktenzeichen || '',
          typ: 'Eingang',
          kanal: 'Fax',
          datum: receivedDate,
          thema: matchedAkte?.thema || emailRow.subject || 'Eingehendes Telefax',
          aktion: `Fax-Eingang von ${faxMeta.senderFaxRaw || 'Gegenseite'} prüfen`,
          kontakt: resolvedGegnerName,
          gegner_name: resolvedGegnerName,
          ansprechpartner: matchedAkte?.gegner_ansprechpartner || '',
          gegner_ansprechpartner: matchedAkte?.gegner_ansprechpartner || '',
          gegner_telefon: matchedAkte?.gegner_telefon || '',
          gegner_email: matchedAkte?.gegner_email || '',
          gegner_fax: faxMeta.senderFaxRaw || '',
          unsere_firma: matchedAkte?.unsere_firma || emailRow.unsere_firma || '',
          brief_entwurf: cleanPdfBody || emailRow.body_text || '',
          raw_text: combinedRawText || emailRow.body_text || '',
          pdf_url: primaryPdf?.url || undefined
        };
      } else {
        const resolvedGegnerName = matchedAkte?.gegner_name || senderName;
        directPayload = {
          akte_id: matchedAkte?.id || undefined,
          bezug_id: matchedBezugHist?.id || undefined,
          bezugId: matchedBezugHist?.id || undefined,
          unser_zeichen: matchedAkte?.unser_zeichen || '',
          aktenzeichen: matchedAkte?.aktenzeichen || '',
          typ: 'Eingang',
          kanal: 'E-Mail',
          datum: receivedDate,
          thema: matchedAkte?.thema || emailRow.subject || 'E-Mail-Eingang',
          aktion: `E-Mail-Eingang prüfen: ${emailRow.subject || ''}`.trim(),
          kontakt: resolvedGegnerName,
          gegner_name: resolvedGegnerName,
          ansprechpartner: matchedAkte?.gegner_ansprechpartner || '',
          gegner_ansprechpartner: matchedAkte?.gegner_ansprechpartner || '',
          gegner_telefon: matchedAkte?.gegner_telefon || '',
          gegner_email: senderEmail || matchedAkte?.gegner_email || '',
          unsere_firma: matchedAkte?.unsere_firma || emailRow.unsere_firma || '',
          brief_entwurf: emailRow.body_text || cleanPdfBody || '',
          raw_text: combinedRawText || emailRow.body_text || '',
          pdf_url: primaryPdf?.url || undefined
        };
      }

      await supabase
        .from('inbound_emails')
        .update({ status: 'in_pruefung' })
        .eq('id', emailRow.id)
        .eq('user_id', userId);

      setOpenEmails((prev) =>
        prev.map((item) => (item.id === emailRow.id ? { ...item, status: 'in_pruefung' } : item))
      );
      if (emailRow.status === 'neu') {
        setUnreadNeuCount((c) => Math.max(0, c - 1));
      }

      if (typeof onImportInboundPayload === 'function') {
        onImportInboundPayload(directPayload, emailRow, extraFiles);
      }

      if (matchedAkte && (matchedBezugHist || matchedFaxJob?.historie_id)) {
        showToast(
          `Akte [${matchedAkte.unser_zeichen || 'Bestand'}] & vorheriger Versand automatisch erkannt und verknüpft!`,
          'success'
        );
      } else if (matchedAkte) {
        showToast(
          `Akte [${matchedAkte.unser_zeichen || 'Bestand'}] ohne KI automatisch erkannt und in Maske geladen!`,
          'success'
        );
      } else {
        showToast('E-Mail ohne KI direkt in die Akten-Maske geladen.', 'success');
      }
    } catch (err) {
      console.error('Fehler beim Direkt-Laden ohne KI:', err);
      showToast('Fehler beim Laden in die Maske: ' + (err.message || err), 'error');
    } finally {
      setProcessingId(null);
      setProcessingStatus('');
    }
  };

  // Option A (Hauptweg): 1-Klick-Prüfung mit lokaler Browser-Schwärzung (privacyMasker) + KI-Triage
  const handleAiExamineAndLoad = async (emailRow) => {
    // 1. Stammdaten-Pflichtschranke prüfen
    const gateCheck = checkPrivacyGateForScanner(mandanten);
    if (!gateCheck.allowed) {
      window.alert(gateCheck.reason);
      showToast(
        'KI-Prüfung gesperrt: Bitte speichere zuerst deine eigenen Stammdaten im Reiter „WIR“.',
        'warning'
      );
      return;
    }

    setProcessingId(emailRow.id);
    setProcessingStatus('1/3 Lese E-Mail & Anhänge lokal im Browser aus...');

    try {
      const attachments = Array.isArray(emailRow.attachments) ? emailRow.attachments : [];
      let attachmentTextBlocks = [];
      let pdfBase64ForVision = null;
      let primaryPdfUrl = null;
      const extraFilesForForm = [];

      // Anhänge auswerten (PDFs / Textdateien lokal extrahieren)
      for (let i = 0; i < attachments.length; i++) {
        const att = attachments[i];
        const fnameLower = String(att?.filename || '').toLowerCase();
        const isPdf = fnameLower.endsWith('.pdf') || String(att?.content_type || '').includes('pdf');
        const isText = fnameLower.endsWith('.md') || fnameLower.endsWith('.txt');

        if (isPdf && !primaryPdfUrl && att?.url) {
          primaryPdfUrl = att.url;
        }

        const fileObj = await downloadAttachmentAsFile(att);
        if (!fileObj) continue;

        // Alle weiteren Anhänge (außer dem bereits per URL verknüpften Haupt-PDF) für das Abheften vormerken
        if (!(isPdf && att?.url === primaryPdfUrl)) {
          extraFilesForForm.push(fileObj);
        }

        if (isPdf && i < 3) {
          let pdfTxt = '';
          try {
            pdfTxt = await extractTextFromPDF(fileObj);
          } catch (pdfErr) {
            console.warn('PDF.js Hinweis bei E-Mail-Anhang:', pdfErr);
          }

          const cleanCheck = (pdfTxt || '').replace(/--- Seite \d+ ---/g, '').trim();
          if (cleanCheck.length >= 50) {
            attachmentTextBlocks.push(`=== PDF-ANHANG (${att.filename}) ===\n${pdfTxt}`);
          } else if (!pdfBase64ForVision) {
            const allowVision = window.confirm(
              'DATENSCHUTZ-HINWEIS (Gescanntes Bild-PDF im E-Mail-Anhang erkannt):\n\n' +
                `Der Anhang „${att.filename}“ enthält keine digitale Textschicht, sondern nur Bildseiten. ` +
                'Bei reinen Bild-PDFs ist eine lokale Vorab-Schwärzung im Browser technisch noch nicht möglich.\n\n' +
                'Soll für diesen Bild-Anhang dennoch die Cloud-Vision-Texterkennung (OCR) genutzt werden?'
            );
            if (allowVision) {
              pdfBase64ForVision = await fileToBase64(fileObj);
            }
          }
        } else if (isText && i < 3) {
          const t = await fileObj.text();
          if (t && t.trim()) {
            attachmentTextBlocks.push(`=== TEXT-ANHANG (${att.filename}) ===\n${t}`);
          }
        }
      }

      const receivedDateIso = emailRow.received_at
        ? new Date(emailRow.received_at).toISOString().split('T')[0]
        : new Date().toISOString().split('T')[0];

      const fullUnmaskedDocument = [
        '=== EINGEHENDE E-MAIL ===',
        `Empfangen am: ${receivedDateIso}`,
        `An Postfach: ${emailRow.to_address || ''}${emailRow.unsere_firma ? ` (Mandant/Firma: ${emailRow.unsere_firma})` : ''}`,
        emailRow.abteilung_oder_nutzer ? `Zuständig / Abteilung: ${emailRow.abteilung_oder_nutzer}` : null,
        `Von Absender: ${emailRow.from_name ? `${emailRow.from_name} <${emailRow.from_email}>` : emailRow.from_email}`,
        emailRow.reply_to_email ? `Antwort-Adresse (Reply-To): ${emailRow.reply_to_email}` : null,
        `Betreff: ${emailRow.subject || '(Ohne Betreff)'}`,
        '',
        '--- NACHRICHTENTEXT ---',
        emailRow.body_text || '(Kein Nachrichtentext – siehe Anhang)',
        attachmentTextBlocks.length > 0 ? '\n' + attachmentTextBlocks.join('\n\n') : null
      ]
        .filter(Boolean)
        .join('\n');

      // 2. Lokale Schwärzung aller Stammdaten (WIR + GEGNER + Auto-IBAN/E-Mail/USt-ID)
      const privacySession = createPrivacySession({
        mandanten,
        gegnerListe
      });

      const maskedExcerpt = privacySession.maskText(fullUnmaskedDocument.substring(0, 14000));
      const textForAi = `${PRIVACY_TOKEN_AI_INSTRUCTION}\n${maskedExcerpt}`;
      const maskedCount = privacySession.getMaskedCount();

      setProcessingStatus(
        maskedCount > 0
          ? `2/3 ${maskedCount} Stammdaten-Merkmale lokal geschwärzt – KI-Triage läuft...`
          : '2/3 Sende E-Mail zur forensischen KI-Triage...'
      );

      const { data: triageRes, error: triageErr } = await supabase.functions.invoke('sonar-ai-triage', {
        body: {
          mode: 'ingestion',
          text: textForAi,
          pdf_base64: pdfBase64ForVision || undefined
        }
      });

      if (triageErr) {
        throw new Error(triageErr.message || 'Fehler beim Aufruf von sonar-ai-triage');
      }

      const rawReply = triageRes?.reply || triageRes;
      let parsedData = null;

      if (typeof rawReply === 'object' && rawReply !== null) {
        parsedData = rawReply;
      } else {
        const strReply = String(rawReply || '').trim();
        const jsonMatch = strReply.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          parsedData = JSON.parse(jsonMatch[0]);
        }
      }

      if (!parsedData || typeof parsedData !== 'object') {
        throw new Error('KI-Triage hat kein gültiges JSON zurückgegeben.');
      }

      // 3. Lokale Rückübersetzung aller Platzhalter in die echten Klardaten
      parsedData = privacySession.unmaskDeep(parsedData);

      const ocrFallback = parsedData.extracted_ocr_text || '';
      delete parsedData.extracted_ocr_text;

      const finalFullText =
        ocrFallback && attachmentTextBlocks.length === 0
          ? `${fullUnmaskedDocument}\n\n=== OCR-VOLLTEXT ANHANG ===\n${ocrFallback}`
          : fullUnmaskedDocument;

      parsedData.raw_text = finalFullText;
      parsedData.typ = parsedData.typ || 'Eingang';
      parsedData.kanal = 'E-Mail';
      parsedData.datum = parsedData.datum || receivedDateIso;

      // Sichere E-Mail-Metadaten als Fallback setzen, falls die KI sie leer gelassen hat
      if (!parsedData.thema && emailRow.subject) parsedData.thema = emailRow.subject;
      if (!parsedData.gegner_email) {
        parsedData.gegner_email = emailRow.reply_to_email || emailRow.from_email || '';
      }
      if (!parsedData.kontakt && (emailRow.from_name || emailRow.from_email)) {
        parsedData.kontakt = emailRow.from_name || emailRow.from_email;
      }
      if (!parsedData.unsere_firma && emailRow.unsere_firma) {
        parsedData.unsere_firma = emailRow.unsere_firma;
      }
      if (!parsedData.brief_entwurf) {
        parsedData.brief_entwurf = emailRow.body_text || finalFullText.substring(0, 4000);
      }

      // MD-Zwilling im Bucket "dokumente" anlegen (analog Web-Scanner)
      const rawBase = parsedData.clean_filename_base || parsedData.filename || parsedData.dateiname || emailRow.subject || '';
      delete parsedData.clean_filename_base;
      delete parsedData.filename;
      delete parsedData.dateiname;

      const todayCompact = receivedDateIso.replace(/-/g, '');
      const cleanedSlug = cleanSlugForFilename(rawBase);
      const baseName = cleanedSlug || `${todayCompact}-email-${Date.now().toString().slice(-4)}`;
      const finalMdName = `${baseName}.md`;

      setProcessingStatus(`3/3 Speichere .md-Zwilling (${finalMdName}) & öffne Akten-Maske...`);

      const mdBlob = new Blob([finalFullText], { type: 'text/markdown;charset=utf-8' });
      await supabase.storage
        .from('dokumente')
        .upload(finalMdName, mdBlob, { contentType: 'text/markdown;charset=utf-8', upsert: true });

      if (userId === PRIMARY_OWNER_USER_ID) {
        await syncToGithub(finalMdName, finalFullText, primaryPdfUrl, 'inbound_email', showToast);
      }

      if (primaryPdfUrl) {
        parsedData.pdf_url = primaryPdfUrl;
      }

      // Falls Sendebericht oder Akten-Bezug vorliegt: Akte & Vorversand (bezug_id) auch im KI-Pfad absichern
      try {
        const combinedPdfTxt = attachmentTextBlocks.join('\n');
        const { faxMeta, matchedFaxJob, matchedAkte, matchedBezugHist } =
          await resolveAkteAndBezugWithoutAi(emailRow, combinedPdfTxt);
        if (matchedAkte?.id && !parsedData.akte_id) parsedData.akte_id = matchedAkte.id;
        if (matchedAkte?.unser_zeichen && !parsedData.unser_zeichen) {
          parsedData.unser_zeichen = matchedAkte.unser_zeichen;
        }
        if (matchedBezugHist?.id || matchedFaxJob?.historie_id) {
          const resBez = matchedBezugHist?.id || matchedFaxJob?.historie_id;
          parsedData.bezug_id = resBez;
          parsedData.bezugId = resBez;
        }
        if (faxMeta.kind === 'fax_report') {
          parsedData.typ = 'Intern';
          parsedData.kanal = 'Cloud-Fax (Sendebericht)';
          parsedData.clear_old_fristen = false;
          if (matchedAkte?.gegner_email) parsedData.gegner_email = matchedAkte.gegner_email;
          else if (String(parsedData.gegner_email || '').includes('simple-fax.de')) parsedData.gegner_email = '';
          if (matchedAkte?.gegner_name) {
            parsedData.kontakt = matchedAkte.gegner_name;
            parsedData.gegner_name = matchedAkte.gegner_name;
          }
        }
      } catch (_enrichErr) {}

      await supabase
        .from('inbound_emails')
        .update({ status: 'in_pruefung' })
        .eq('id', emailRow.id)
        .eq('user_id', userId);

      setOpenEmails((prev) =>
        prev.map((item) => (item.id === emailRow.id ? { ...item, status: 'in_pruefung' } : item))
      );
      if (emailRow.status === 'neu') {
        setUnreadNeuCount((c) => Math.max(0, c - 1));
      }

      if (typeof onImportInboundPayload === 'function') {
        onImportInboundPayload(parsedData, emailRow, extraFilesForForm);
      }

      showToast(
        `E-Mail datenschutzkonform geprüft & in Akten-Maske geladen!\nBitte prüfen und unten mit „+ In Akte abheften“ speichern.`,
        'success'
      );
    } catch (err) {
      console.error('Inbound KI-Prüfung Fehler:', err);
      showToast('Fehler bei der E-Mail-Prüfung: ' + (err.message || err), 'error');
    } finally {
      setProcessingId(null);
      setProcessingStatus('');
    }
  };

  // Stufe 6.5a: Ermittelt interne Schnellauswahl-Empfänger für die Weiterleitung (mit Loop-Schutz)
  const getForwardQuickTargets = (mail) => {
    const currentToLow = String(mail?.to_address || '').trim().toLowerCase();
    const quickTargets = [];
    const seen = new Set();

    (Array.isArray(mandanten) ? mandanten : []).forEach((m) => {
      const em = String(m?.email || '').trim();
      const low = em.toLowerCase();
      if (em && !low.endsWith('@in.sonar-hub.de') && low !== currentToLow && !seen.has(low)) {
        seen.add(low);
        quickTargets.push({
          email: em,
          label: `${m.ansprechpartner || m.firmenname || em} (${em})`
        });
      }
    });

    (Array.isArray(mailboxes) ? mailboxes : []).forEach((mb) => {
      const em = String(mb?.inbound_address || '').trim();
      const low = em.toLowerCase();
      if (em && low !== currentToLow && !seen.has(low)) {
        seen.add(low);
        quickTargets.push({
          email: em,
          label: `${mb.abteilung_oder_nutzer || mb.unsere_firma || 'Postfach'} (${em})`
        });
      }
    });

    return quickTargets;
  };

  // Stufe 6.5a: Öffnet das Inline-Panel für Direkt-Antwort oder Mitarbeiter-Weiterleitung
  const handleOpenQuickCompose = (mail, mode) => {
    if (!mail?.id) return;
    if (composeState && composeState.mailId === mail.id && composeState.mode === mode) {
      setComposeState(null);
      return;
    }

    const origSubject = String(mail.subject || '(Ohne Betreff)').trim();
    const isReply = mode === 'reply';
    const nextSubject = isReply
      ? /^re\s*:/i.test(origSubject)
        ? origSubject
        : `Re: ${origSubject}`
      : /^(fwd|wg)\s*:/i.test(origSubject)
        ? origSubject
        : `Fwd: ${origSubject}`;

    const defaultTo = isReply ? String(mail.reply_to_email || mail.from_email || '').trim() : '';

    setComposeState({
      mailId: mail.id,
      mode,
      to: defaultTo,
      subject: nextSubject,
      body: '',
      archiveAfterSend: false
    });
  };

  // Stufe 6.5a: Versendet Direkt-Antwort oder Mitarbeiter-Weiterleitung sicher über sonar-send-email (inkl. Loop-Schutz & Mandanten-Isolation)
  const handleSendQuickMail = async (mail) => {
    if (!composeState || composeState.mailId !== mail.id || isSendingQuickMail) return;

    const targetEmail = String(composeState.to || '').trim();
    const subjectVal = String(composeState.subject || '').trim() || 'Nachricht aus SONAR Cockpit';
    const userMsg = String(composeState.body || '').trim();

    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      showToast('Bitte gib eine gültige Empfänger-E-Mail-Adresse ein.', 'warning');
      return;
    }

    // Loop-Schutz: Keine Selbst-Weiterleitung an exakt dasselbe Empfangspostfach
    const currentMailboxAddr = String(mail.to_address || '').trim().toLowerCase();
    if (currentMailboxAddr && targetEmail.toLowerCase() === currentMailboxAddr) {
      showToast(
        `Weiterleitung blockiert (Loop-Schutz): „${targetEmail}“ ist bereits das aktuelle Empfangspostfach dieser E-Mail.`,
        'warning'
      );
      return;
    }

    if (composeState.mode === 'reply' && !userMsg) {
      showToast('Bitte gib zuerst einen Antworttext ein.', 'warning');
      return;
    }

    setIsSendingQuickMail(true);
    try {
      const isPrimaryOwner = isPrimaryOwnerSession(session);
      const effectiveFullAccess = isFullAccessSession(session);
      const userLoginEmail = session?.user?.email ? String(session.user.email).trim() : '';



      // Mandanten-Profil für sauberen Absender auflösen (analog useAktenActions.js mit harter Signatur-Isolation)
      const mailFirmaLow = String(mail.unsere_firma || '').trim().toLowerCase();
      const mandantenList = Array.isArray(mandanten) ? mandanten : [];
      const matchedMandant =
        mandantenList.find((m) => {
          const fLow = String(m?.firmenname || '').trim().toLowerCase();
          return fLow && mailFirmaLow && (fLow === mailFirmaLow || fLow.includes(mailFirmaLow) || mailFirmaLow.includes(fLow));
        }) ||
        (mandantenList.length === 1 ? mandantenList[0] : null);

      const isBamActive =
        isPrimaryOwner &&
        (/\bbam\b/i.test(mailFirmaLow) ||
          (mailFirmaLow.includes('market') && (mailFirmaLow.includes('brand') || mailFirmaLow.includes('brenn'))) ||
          currentMailboxAddr === 'bam@in.sonar-hub.de');

      let resolvedMandantEmail = String(matchedMandant?.email || '').trim() || null;
      if (isBamActive) {
        if (
          !resolvedMandantEmail ||
          resolvedMandantEmail.toLowerCase() === 'jenswilsdorfdd@gmail.com' ||
          resolvedMandantEmail.toLowerCase().endsWith('@in.sonar-hub.de')
        ) {
          resolvedMandantEmail = 'bamgmbhdd@gmail.com';
        }
      } else if (resolvedMandantEmail && resolvedMandantEmail.toLowerCase().endsWith('@in.sonar-hub.de')) {
        resolvedMandantEmail = userLoginEmail || null;
      }

      const rawCandidateSig = String(matchedMandant?.signatur_url || '').trim();
      const effectiveSignatureUrl =
        !isPrimaryOwner && rawCandidateSig.toLowerCase().includes('jw-signum')
          ? null
          : rawCandidateSig || null;

      const resolvedSenderFirma =
        mail.unsere_firma ||
        matchedMandant?.firmenname ||
        (isPrimaryOwner ? (isBamActive ? 'Brand & Market GmbH i.L.' : 'Jens Wilsdorf') : 'Mandant');

      const mandantProfil = matchedMandant
        ? {
            ...matchedMandant,
            email: resolvedMandantEmail || matchedMandant.email || null,
            signatur_url: effectiveSignatureUrl
          }
        : {
            firmenname: resolvedSenderFirma,
            email: resolvedMandantEmail || userLoginEmail || null,
            signatur_url: effectiveSignatureUrl
          };

      const dtOrigin = mail.received_at
        ? new Date(mail.received_at).toLocaleString('de-DE', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
          })
        : '-';
      const origSender = mail.from_name ? `${mail.from_name} <${mail.from_email}>` : mail.from_email || '-';
      const origBodySnippet = String(mail.body_text || '(Kein reiner Nachrichtentext – siehe Anhänge im Posteingang)').trim();

      const finalText =
        composeState.mode === 'forward'
          ? [
              userMsg ? `${userMsg}\n` : 'Zur Kenntnisnahme / weiteren Bearbeitung weitergeleitet:\n',
              '--- WEITERGELEITETE E-MAIL ---',
              `Von: ${origSender}`,
              `Empfangen: ${dtOrigin}`,
              `An Postfach: ${mail.to_address || '-'}`,
              `Betreff: ${mail.subject || '(Ohne Betreff)'}`,
              '',
              origBodySnippet
            ].join('\n')
          : [
              userMsg,
              '',
              `--- Ursprüngliche Nachricht vom ${dtOrigin} (${origSender}) ---`,
              origBodySnippet.slice(0, 3000)
            ].join('\n');

      const { data: resData, error: invokeErr } = await supabase.functions.invoke('sonar-send-email', {
        body: {
          to: targetEmail,
          subject: subjectVal,
          text: finalText,
          versandArt: 'email',
          isOwnerAccount: isPrimaryOwner,
          isFullAccessAccount: effectiveFullAccess,
          userLoginEmail,
          mandantCopyEmail: resolvedMandantEmail,
          signatureUrl: effectiveSignatureUrl,
          unsereFirma: resolvedSenderFirma,
          mandantProfil,
          gegnerName: composeState.mode === 'reply' ? mail.from_name || mail.from_email || '' : targetEmail
        }
      });

      if (invokeErr || resData?.error) {
        throw new Error(resData?.error || resData?.message || invokeErr?.message || 'E-Mail konnte nicht versendet werden.');
      }

      const shouldArchive = Boolean(composeState.archiveAfterSend);
      setComposeState(null);

      if (shouldArchive && (mail.status === 'neu' || mail.status === 'in_pruefung')) {
        await handleStatusChange(mail, 'uebernommen');
      }

      showToast(
        composeState.mode === 'forward'
          ? `E-Mail erfolgreich an ${targetEmail} weitergeleitet.`
          : `Antwort erfolgreich an ${targetEmail} gesendet.`,
        'success'
      );
    } catch (err) {
      console.error('Fehler beim Direkt-Mailversand aus Posteingang:', err);
      showToast('Versand fehlgeschlagen: ' + (err?.message || err), 'error');
    } finally {
      setIsSendingQuickMail(false);
    }
  };

  const copyAddressToClipboard = async (addr) => {
    try {
      await navigator.clipboard.writeText(addr);
      showToast(`Empfangsadresse kopiert: ${addr}`, 'success');
    } catch (_e) {
      showToast(addr, 'info');
    }
  };

  // Stufe 6.5a: Live-Zähler an das Start-Menü in AktenCockpit.jsx melden
  useEffect(() => {
    if (typeof onCountsChange === 'function') {
      onCountsChange({
        openTotal: effectiveGlobalOpenTotal,
        unreadNeu: effectiveNeuCount
      });
    }
  }, [effectiveGlobalOpenTotal, effectiveNeuCount, onCountsChange]);

  // Wenn weder Postfächer noch E-Mails (inkl. Ruhe-Puffer & Junk) für diesen Account existieren:
  // Im eigenständigen Modus dezent ausblenden; bei aktivem Start-Menü-Klick sauberen Leer-Hinweis zeigen
  if (
    mailboxes.length === 0 &&
    openEmails.length === 0 &&
    archivEmails.length === 0 &&
    junkEmails.length === 0 &&
    globalOpenTotal === 0 &&
    globalArchivTotal === 0 &&
    globalJunkTotal === 0 &&
    heldCount === 0
  ) {
    if (!isExternallyControlled) {
      return null;
    }
    return (
      <div
        data-help="akten_inbound_posteingang"
        style={{
          background: theme.cardBg,
          borderRadius: '12px',
          border: `1px solid ${theme.border}`,
          padding: '16px 20px',
          width: '100%',
          boxSizing: 'border-box',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px'
        }}
      >
        <span style={{ fontSize: '13px', color: theme.textMuted }}>
          Aktuell sind für dieses Konto noch keine E-Mail-Postfächer oder Eingänge vorhanden.
        </span>
        {typeof onRequestClose === 'function' && (
          <button
            type="button"
            onClick={onRequestClose}
            style={{
              background: 'transparent',
              color: theme.textMain,
              border: `1px solid ${theme.border}`,
              borderRadius: '6px',
              padding: '5px 11px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer'
            }}
          >
            Zuklappen ▲
          </button>
        )}
      </div>
    );
  }

  const hasNewUnread = effectiveNeuCount > 0;
  const syncControlsBusy = isRefreshing || isSyncingResend;
  const quietModeConfigured = hasAnyQuietModeConfigured(mailboxes);
  const blockedSummary = collectBlockedSendersSummary(mailboxes);

  // Passt die Zähler der Schnellfilter-Leiste nahtlos auch für den 3. Reiter „Junk / Spam“ an
  const effectiveLabelCountsForBar =
    activeViewTab === 'junk'
      ? {
          ...labelCounts,
          open_by_label: labelCounts.junk_by_label || {},
          open_unlabeled: Number(labelCounts.junk_unlabeled || 0)
        }
      : labelCounts;

  return (
    <div
      data-help="akten_inbound_posteingang"
      style={{
        background: theme.cardBg,
        borderRadius: '12px',
        border: hasNewUnread ? `1.5px solid ${theme.accent}` : `1px solid ${theme.border}`,
        padding: '14px 20px',
        width: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px'
      }}
    >
      {/* KOPFZEILE */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px'
        }}
      >
        <div
          onClick={handleToggleOpenPanel}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            cursor: 'pointer',
            flexWrap: 'wrap'
          }}
        >
          <span style={{ color: theme.accent, display: 'inline-flex', alignItems: 'center' }}>
            {renderMailIcon(17)}
          </span>
          <strong style={{ fontSize: '13.5px', color: theme.textMain, letterSpacing: '0.3px' }}>
            E-MAIL-POSTEINGANG ({effectiveGlobalOpenTotal} offen)
          </strong>

          {effectiveGlobalOpenTotal > 0 && (
            <span
              style={{
                background: hasNewUnread ? theme.accent : 'rgba(245, 158, 11, 0.2)',
                color: hasNewUnread ? btnTextColor : '#fbbf24',
                border: hasNewUnread ? 'none' : '1px solid #f59e0b',
                borderRadius: '999px',
                padding: '2px 10px',
                fontSize: '11.5px',
                fontWeight: 800
              }}
            >
              {hasNewUnread
                ? `${effectiveNeuCount} NEU ZUR PRÜFUNG`
                : 'In Bearbeitung'}
            </span>
          )}

          {heldCount > 0 && (
            <span
              style={{
                background: theme.inputBg,
                color: theme.textMuted,
                border: `1px dashed ${theme.border}`,
                borderRadius: '999px',
                padding: '2px 9px',
                fontSize: '11px',
                fontWeight: 700
              }}
              title="Durch Quiet Hours / Zustellfenster verlustfrei im Hintergrund gepufferte E-Mails"
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <Icon name="moon" size={12} />
                <span>{heldCount} im Ruhe-Puffer</span>
              </span>
            </span>
          )}

          {effectiveGlobalJunkTotal > 0 && (
            <span
              style={{
                background: theme.hintBg,
                color: theme.complianceAccent,
                border: `1px solid ${theme.hintBorder}`,
                borderRadius: '999px',
                padding: '2px 9px',
                fontSize: '11px',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px'
              }}
              title="Getrennt im Junk-Ordner geparkte E-Mails"
            >
              <Icon name="trash" size={12} />
              <span>{effectiveGlobalJunkTotal} Junk</span>
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {mailboxes.length > 0 && (
            <button
              type="button"
              onClick={() => setShowBlocklistPanel((prev) => !prev)}
              style={{
                background: showBlocklistPanel ? theme.inputBg : 'transparent',
                color:
                  showBlocklistPanel || blockedSummary.totalUniqueRules > 0
                    ? theme.complianceAccent
                    : theme.textMuted,
                border: `1px dashed ${
                  showBlocklistPanel || blockedSummary.totalUniqueRules > 0
                    ? theme.complianceAccent
                    : theme.border
                }`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
              title="Stummgeschaltete Absender & Domains verwalten (0 KI-Scans)"
            >
              <Icon name="shield" size={13} />
              <span>
                {showBlocklistPanel
                  ? 'Blockliste schließen'
                  : `Blockliste (${blockedSummary.totalUniqueRules})`}
              </span>
            </button>
          )}

          {mailboxes.length > 0 && (
            <button
              type="button"
              onClick={() => setShowQuietSettingsModal((prev) => !prev)}
              style={{
                background: showQuietSettingsModal ? theme.inputBg : 'transparent',
                color:
                  showQuietSettingsModal || quietModeConfigured
                    ? theme.accent
                    : theme.textMuted,
                border: `1px dashed ${
                  showQuietSettingsModal || quietModeConfigured ? theme.accent : theme.border
                }`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
              title="Zustellfenster & Feierabend-/Wochenend-Ruhe pro Postfach einstellen"
            >
              <Icon name="moon" size={13} />
              <span>
                {showQuietSettingsModal
                  ? 'Empfangszeiten schließen'
                  : quietModeConfigured
                    ? 'Empfangszeiten (Aktiv)'
                    : 'Empfangszeiten'}
              </span>
            </button>
          )}

          {mailboxes.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAddressesModal((prev) => !prev)}
              style={{
                background: 'transparent',
                color: theme.textMuted,
                border: `1px dashed ${theme.border}`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
              title="Eigene Weiterleitungs-Adressen (*@in.sonar-hub.de) anzeigen & kopieren"
            >
              {showAddressesModal ? 'Empfangsadressen schließen' : `Empfangsadressen (${mailboxes.length})`}
            </button>
          )}

          {mailboxes.length > 0 && (
            <button
              type="button"
              disabled={syncControlsBusy}
              onClick={handleResendInboundSync}
              style={{
                background: 'transparent',
                color: isSyncingResend ? theme.accent : theme.textMuted,
                border: `1px solid ${isSyncingResend ? theme.accent : theme.border}`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: syncControlsBusy ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                opacity: isRefreshing ? 0.6 : 1
              }}
              title="Prüft direkt bei Resend auf verzögerte Eingänge oder ausgebliebene Webhooks und lädt diese dublettensicher nach"
            >
              {renderCloudSyncIcon(13, isSyncingResend)}
              <span>{isSyncingResend ? 'Prüfe Resend...' : 'Resend-Nachabruf'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={syncControlsBusy}
            onClick={handleManualRefresh}
            style={{
              background: 'transparent',
              color: isRefreshing ? theme.accent : theme.textMuted,
              border: `1px solid ${isRefreshing ? theme.accent : theme.border}`,
              borderRadius: '6px',
              padding: '5px 10px',
              fontSize: '11.5px',
              fontWeight: 'bold',
              cursor: syncControlsBusy ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              opacity: isSyncingResend ? 0.6 : 1
            }}
            title="Posteingang aus der Datenbank aktualisieren und auf neue Eingänge prüfen"
          >
            {renderRefreshIcon(13, isRefreshing)}
            <span>{isRefreshing ? 'Aktualisiere...' : 'Aktualisieren'}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleOpenPanel}
            style={{
              background: effectiveIsOpen ? 'transparent' : theme.accent,
              color: effectiveIsOpen ? theme.textMain : btnTextColor,
              border: `1px solid ${effectiveIsOpen ? theme.border : theme.accent}`,
              borderRadius: '6px',
              padding: '6px 12px',
              fontSize: '12px',
              fontWeight: 800,
              cursor: 'pointer'
            }}
          >
            {effectiveIsOpen ? 'Zuklappen ▲' : `Posteingang öffnen (${effectiveGlobalOpenTotal}) ▼`}
          </button>
        </div>
      </div>

      {/* STUFE 5.4: DEZENTES PUFFER-BANNER MIT 1-KLICK-SOFORTABRUF ("JETZT AUSSERPLANMÄSSIG ABRUFEN") */}
      {heldCount > 0 && !showQuietSettingsModal && (
        <InboundHeldBufferBanner
          theme={theme}
          btnTextColor={btnTextColor}
          heldCount={heldCount}
          nextDeliverAt={nextDeliverAt}
          isReleasing={isReleasingHeld}
          onReleaseNow={handleReleaseHeldNow}
        />
      )}

      {/* STUFE 5.5: EINKLAPPBARE ABSENDER- & DOMAIN-BLOCKLISTE */}
      {showBlocklistPanel && mailboxes.length > 0 && (
        <InboundBlocklistManagerPanel
          theme={theme}
          btnTextColor={btnTextColor}
          mailboxes={mailboxes}
          onAddRule={handleAddBlockedRule}
          onRemoveRule={handleRemoveBlockedRule}
          showToast={showToast}
        />
      )}

      {/* STUFE 5.4: EINKLAPPBARE QUIET-HOURS- & ZUSTELLFENSTER-STEUERUNG PRO POSTFACH */}
      {showQuietSettingsModal && mailboxes.length > 0 && (
        <InboundQuietHoursSettingsPanel
          theme={theme}
          btnTextColor={btnTextColor}
          mailboxes={mailboxes}
          heldCount={heldCount}
          nextDeliverAt={nextDeliverAt}
          isReleasing={isReleasingHeld}
          onReleaseNow={handleReleaseHeldNow}
          onSaveSettings={handleSaveQuietSettings}
          showToast={showToast}
        />
      )}

      {/* EINKLAPPBARE INFO-BOX MIT DEN AKTIVEN WEITERLEITUNGS-ADRESSEN */}
      {showAddressesModal && mailboxes.length > 0 && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: '8px',
            background: theme.inputBg,
            border: `1px dashed ${theme.accent}`,
            textAlign: 'left',
            fontSize: '12.5px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}
        >
          <div style={{ fontWeight: 'bold', color: theme.textMain }}>
            Deine aktiven SONAR-Annahmeadressen (für automatische Kopie-Weiterleitung oder manuelles Weiterleiten):
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {mailboxes.map((mb) => (
              <button
                key={mb.id}
                type="button"
                onClick={() => copyAddressToClipboard(mb.inbound_address)}
                style={{
                  background: theme.cardBg,
                  color: theme.textMain,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '6px',
                  padding: '6px 10px',
                  fontSize: '12px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px'
                }}
                title="Klicken zum Kopieren"
              >
                <span style={{ fontFamily: 'monospace', fontWeight: 'bold', color: theme.accent }}>
                  {mb.inbound_address}
                </span>
                <span style={{ color: theme.textMuted }}>
                  → {mb.unsere_firma || 'Mandant'}
                  {mb.abteilung_oder_nutzer ? ` (${mb.abteilung_oder_nutzer})` : ''}
                  {' • '}
                  {summarizeMailboxSchedule(mb)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* AUFGEKLAPPTE POSTEINGANGS-LISTE */}
      {effectiveIsOpen && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '4px' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
              borderBottom: `1px solid ${theme.border}`,
              paddingBottom: '8px'
            }}
          >
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setActiveViewTab('open')}
                style={{
                  background: activeViewTab === 'open' ? theme.accent : 'transparent',
                  color: activeViewTab === 'open' ? btnTextColor : theme.textMuted,
                  border: `1px solid ${activeViewTab === 'open' ? theme.accent : theme.border}`,
                  borderRadius: '6px',
                  padding: '5px 11px',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                Offen zur Prüfung ({effectiveGlobalOpenTotal})
              </button>
              <button
                type="button"
                onClick={() => setActiveViewTab('archiv')}
                style={{
                  background: activeViewTab === 'archiv' ? theme.accent : 'transparent',
                  color: activeViewTab === 'archiv' ? btnTextColor : theme.textMuted,
                  border: `1px solid ${activeViewTab === 'archiv' ? theme.accent : theme.border}`,
                  borderRadius: '6px',
                  padding: '5px 11px',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                Übernommen / Verworfen ({effectiveGlobalArchivTotal})
              </button>
              <button
                type="button"
                onClick={() => setActiveViewTab('junk')}
                style={{
                  background:
                    activeViewTab === 'junk' ? theme.complianceAccent : 'transparent',
                  color: activeViewTab === 'junk' ? '#FFFFFF' : theme.complianceAccent,
                  border: `1px solid ${theme.complianceAccent}`,
                  borderRadius: '6px',
                  padding: '5px 11px',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Icon name="trash" size={13} />
                <span>Junk / Spam ({effectiveGlobalJunkTotal})</span>
              </button>
            </div>

            {processingId && (
              <span style={{ fontSize: '12px', fontWeight: 'bold', color: theme.complianceAccent, display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                {renderRefreshIcon(13, true)}
                <span>{processingStatus}</span>
              </span>
            )}
          </div>



          {/* STUFE 5.10 + 5.9: MAIL-DIREKTSUCHE & INBOX-ZERO-MODUS */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
              padding: '8px 10px',
              borderRadius: '8px',
              background: theme.inputBg,
              border: `1px solid ${hasActiveSearch || isInboxZeroActiveInOpen ? theme.accent : theme.border}`
            }}
          >
            {/* Stufe 5.10: Live-Suchfeld (Absender, Empfänger, Betreff, Text, Label) */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                flex: '1 1 260px',
                minWidth: '220px',
                background: theme.cardBg,
                border: `1px solid ${hasActiveSearch ? theme.accent : theme.border}`,
                borderRadius: '6px',
                padding: '4px 8px'
              }}
            >
              <span style={{ color: hasActiveSearch ? theme.accent : theme.textMuted, display: 'inline-flex' }}>
                {renderSearchIcon(14)}
              </span>
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Mails durchsuchen (Absender, Empfänger, Betreff, Text, Label)..."
                aria-label="Mails direkt durchsuchen"
                style={{
                  flex: 1,
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  color: theme.textMain,
                  fontSize: '12.5px',
                  padding: '2px 0'
                }}
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={handleClearMailSearch}
                  title="Mail-Suche leeren"
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: theme.textMuted,
                    cursor: 'pointer',
                    fontSize: '12px',
                    fontWeight: 800,
                    padding: '0 4px'
                  }}
                >
                  ✕
                </button>
              )}
            </div>

            {/* Stufe 5.9: Inbox-Zero-Modus Toggle */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => handleToggleInboxZeroMode()}
                title="Inbox-Zero-Modus: Blendet offene E-Mails aus der Eingangsliste aus, sobald sie mindestens ein Label erhalten. Gelabelte Mails bleiben jederzeit über die Label-Filter oder „Alle einblenden“ erreichbar."
                style={{
                  background: inboxZeroMode ? theme.accent : 'transparent',
                  color: inboxZeroMode ? btnTextColor : theme.textMain,
                  border: `1px solid ${inboxZeroMode ? theme.accent : theme.border}`,
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <span>{inboxZeroMode ? '✓ Inbox-Zero: AN' : 'Inbox-Zero: AUS'}</span>
              </button>

              {isInboxZeroActiveInOpen && hiddenByInboxZeroCount > 0 && (
                <button
                  type="button"
                  onClick={() => handleToggleInboxZeroMode(false)}
                  title="Inbox-Zero kurz ausschalten und alle gelabelten offenen E-Mails wieder einblenden"
                  style={{
                    background: 'transparent',
                    color: theme.accent,
                    border: `1px dashed ${theme.accent}`,
                    borderRadius: '6px',
                    padding: '4px 9px',
                    fontSize: '11px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  {hiddenByInboxZeroCount} gelabelte ausgeblendet • Alle einblenden
                </button>
              )}
            </div>
          </div>

          {/* STUFE 5.10: TREFFER-ÜBERSICHT ÜBER ALLE REITER BEI AKTIVER MAIL-SUCHE */}
          {hasActiveSearch && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '8px',
                padding: '6px 10px',
                borderRadius: '6px',
                background: 'rgba(14, 165, 233, 0.08)',
                border: `1px dashed ${theme.accent}`,
                fontSize: '11.5px',
                color: theme.textMain
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span>
                  Suche nach <strong>„{debouncedSearch}“</strong>:
                </span>
                <button
                  type="button"
                  onClick={() => setActiveViewTab('open')}
                  style={{
                    background: activeViewTab === 'open' ? theme.accent : theme.cardBg,
                    color: activeViewTab === 'open' ? btnTextColor : theme.textMain,
                    border: `1px solid ${theme.border}`,
                    borderRadius: '999px',
                    padding: '2px 8px',
                    fontSize: '11px',
                    fontWeight: 800,
                    cursor: 'pointer'
                  }}
                >
                  {effectiveFilteredOpenTotal} Offen
                </button>
                <button
                  type="button"
                  onClick={() => setActiveViewTab('archiv')}
                  style={{
                    background: activeViewTab === 'archiv' ? theme.accent : theme.cardBg,
                    color: activeViewTab === 'archiv' ? btnTextColor : theme.textMain,
                    border: `1px solid ${theme.border}`,
                    borderRadius: '999px',
                    padding: '2px 8px',
                    fontSize: '11px',
                    fontWeight: 800,
                    cursor: 'pointer'
                  }}
                >
                  {effectiveFilteredArchivTotal} Archiv
                </button>
                <button
                  type="button"
                  onClick={() => setActiveViewTab('junk')}
                  style={{
                    background: activeViewTab === 'junk' ? theme.complianceAccent : theme.cardBg,
                    color: activeViewTab === 'junk' ? '#FFFFFF' : theme.textMain,
                    border: `1px solid ${theme.border}`,
                    borderRadius: '999px',
                    padding: '2px 8px',
                    fontSize: '11px',
                    fontWeight: 800,
                    cursor: 'pointer'
                  }}
                >
                  {effectiveFilteredJunkTotal} Junk
                </button>
              </div>
              <button
                type="button"
                onClick={handleClearMailSearch}
                style={{
                  background: 'transparent',
                  color: theme.accent,
                  border: 'none',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                Suche leeren ✕
              </button>
            </div>
          )}

          {/* STUFE 5.9: UNDO-HINWEIS NACH INBOX-ZERO-AUSBLENDUNG */}
          {lastInboxZeroHidden && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '8px',
                padding: '8px 12px',
                borderRadius: '8px',
                background: 'rgba(16, 185, 129, 0.12)',
                border: '1px solid #10b981',
                fontSize: '12px',
                color: theme.textMain
              }}
            >
              <span>
                ✓ <strong>„{lastInboxZeroHidden.mail?.subject || '(Ohne Betreff)'}“</strong> mit{' '}
                <strong>{lastInboxZeroHidden.labelName}</strong> gelabelt &amp; im Inbox-Zero-Modus ausgeblendet.
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  onClick={handleUndoInboxZeroHide}
                  style={{
                    background: '#10b981',
                    color: '#000',
                    border: 'none',
                    borderRadius: '6px',
                    padding: '4px 10px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    cursor: 'pointer'
                  }}
                >
                  ↩ Rückgängig
                </button>
                <button
                  type="button"
                  onClick={() => setLastInboxZeroHidden(null)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: theme.textMuted,
                    cursor: 'pointer',
                    fontSize: '12px',
                    fontWeight: 800
                  }}
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {/* STUFE 5.2: SCHNELLFILTER-LEISTE & EDITOR FÜR EIGENE MANDANTEN-LABELS */}
          <InboundLabelFilterBar
            theme={theme}
            btnTextColor={btnTextColor}
            showArchiv={activeViewTab === 'archiv'}
            activeLabelFilter={activeLabelFilter}
            onSelectLabelFilter={handleSelectLabelFilter}
            unfilteredTabTotal={unfilteredTabTotal}
            labelCounts={effectiveLabelCountsForBar}
            customLabels={customLabels}
            mandanten={mandanten}
            mailboxes={mailboxes}
            onSaveCustomLabel={handleSaveCustomLabel}
            onDeleteCustomLabel={handleDeleteCustomLabel}
          />

          {sichtbareListe.length === 0 ? (
            <div
              style={{
                padding: '16px',
                textAlign: 'center',
                color: theme.textMuted,
                fontSize: '13px',
                background: theme.inputBg,
                borderRadius: '8px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '8px'
              }}
            >
              <span>
                {hasActiveSearch
                  ? `Keine E-Mails für „${debouncedSearch}“ in dieser Ansicht gefunden.`
                  : isFilterActive
                    ? 'Keine E-Mails für den gewählten Label-Filter in dieser Ansicht vorhanden.'
                    : isInboxZeroActiveInOpen && hiddenByInboxZeroCount > 0
                      ? `Inbox Zero erreicht! Alle ${effectiveGlobalOpenTotal} offenen E-Mails sind bereits gelabelt.`
                      : activeViewTab === 'junk'
                        ? 'Aktuell keine E-Mails im Ordner „Junk / Spam“.'
                        : activeViewTab === 'archiv'
                          ? 'Noch keine übernommenen oder verworfenen E-Mails vorhanden.'
                          : heldCount > 0
                            ? `Aktuell keine fälligen E-Mails offen (${heldCount} im Ruhe-Puffer geparkt).`
                            : 'Aktuell keine offenen E-Mails im Posteingang.'}
              </span>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
                {hasActiveSearch && (
                  <button
                    type="button"
                    onClick={handleClearMailSearch}
                    style={{
                      background: 'transparent',
                      color: theme.accent,
                      border: `1px solid ${theme.accent}`,
                      borderRadius: '6px',
                      padding: '4px 10px',
                      fontSize: '11.5px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    Mail-Suche leeren
                  </button>
                )}
                {isFilterActive && (
                  <button
                    type="button"
                    onClick={() => handleSelectLabelFilter(INBOUND_FILTER_ALL)}
                    style={{
                      background: 'transparent',
                      color: theme.accent,
                      border: `1px solid ${theme.accent}`,
                      borderRadius: '6px',
                      padding: '4px 10px',
                      fontSize: '11.5px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    Label-Filter zurücksetzen
                  </button>
                )}
                {isInboxZeroActiveInOpen && hiddenByInboxZeroCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleToggleInboxZeroMode(false)}
                    style={{
                      background: 'transparent',
                      color: theme.accent,
                      border: `1px solid ${theme.accent}`,
                      borderRadius: '6px',
                      padding: '4px 10px',
                      fontSize: '11.5px',
                      fontWeight: 'bold',
                      cursor: 'pointer'
                    }}
                  >
                    Gelabelte E-Mails einblenden ({hiddenByInboxZeroCount})
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {sichtbareListe.map((mail) => {
                const attachments = Array.isArray(mail.attachments) ? mail.attachments : [];
                const isExpanded = expandedPreviewId === mail.id;
                const isCurrentlyLoaded = activeInboundEmailId === mail.id;
                const isThisProcessing = processingId === mail.id;
                const isJunkMail = mail.status === 'junk';
                const mailBridgeBusy = bridgeBusyMap[mail.id] || null;
                const dtStr = mail.received_at
                  ? new Date(mail.received_at).toLocaleString('de-DE', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit'
                    })
                  : '-';

                return (
                  <div
                    key={mail.id}
                    style={{
                      background: theme.inputBg,
                      border: isCurrentlyLoaded
                        ? '1.5px solid #10b981'
                        : isJunkMail
                          ? '1px solid rgba(251, 146, 60, 0.5)'
                          : mail.status === 'neu'
                            ? `1px solid ${theme.accent}`
                            : `1px solid ${theme.border}`,
                      borderRadius: '8px',
                      padding: '12px 14px',
                      textAlign: 'left',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px'
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: '10px',
                        flexWrap: 'wrap'
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '220px', flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '11.5px', color: theme.textMuted, fontFamily: 'monospace' }}>
                            {dtStr}
                          </span>
                          {mail.unsere_firma && (
                            <span
                              style={{
                                background: 'rgba(14, 165, 233, 0.14)',
                                color: theme.accent,
                                border: `1px solid ${theme.accent}`,
                                borderRadius: '4px',
                                padding: '1px 7px',
                                fontSize: '11px',
                                fontWeight: 'bold'
                              }}
                            >
                              {mail.unsere_firma}
                              {mail.abteilung_oder_nutzer ? ` • ${mail.abteilung_oder_nutzer}` : ''}
                            </span>
                          )}
                          {mail.status === 'in_pruefung' && (
                            <span
                              style={{
                                background: 'rgba(245, 158, 11, 0.16)',
                                color: '#fbbf24',
                                border: '1px solid #f59e0b',
                                borderRadius: '4px',
                                padding: '1px 7px',
                                fontSize: '11px',
                                fontWeight: 'bold'
                              }}
                            >
                              In Maske geladen
                            </span>
                          )}
                          {mail.status === 'uebernommen' && (
                            <span
                              style={{
                                background: 'rgba(16, 185, 129, 0.16)',
                                color: '#10b981',
                                border: '1px solid #10b981',
                                borderRadius: '4px',
                                padding: '1px 7px',
                                fontSize: '11px',
                                fontWeight: 'bold'
                              }}
                            >
                              ✓ Übernommen / Archiv
                            </span>
                          )}
                          {mail.status === 'verworfen' && (
                            <span
                              style={{
                                background: 'rgba(239, 68, 68, 0.14)',
                                color: '#f87171',
                                border: '1px solid #ef4444',
                                borderRadius: '4px',
                                padding: '1px 7px',
                                fontSize: '11px',
                                fontWeight: 'bold'
                              }}
                            >
                              Verworfen
                            </span>
                          )}
                          {isJunkMail && (
                            <span
                              style={{
                                background: theme.hintBg,
                                color: theme.complianceAccent,
                                border: `1px solid ${theme.hintBorder}`,
                                borderRadius: '4px',
                                padding: '1px 7px',
                                fontSize: '11px',
                                fontWeight: 800,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                            >
                              <Icon name="alert" size={11} />
                              <span>{mail.junk_reason || 'Junk / Spam'}</span>
                            </span>
                          )}

                          {/* STUFE 5.6: STATUS-BADGES FÜR ÜBERGEBENE AUFGABEN & RECHNUNGS-PRÜFBELEGE */}
                          <InboundEmailHandoffBadges
                            mail={mail}
                            bridgeContext={bridgeContext}
                            theme={theme}
                          />
                        </div>

                        <div style={{ fontSize: '14px', fontWeight: 800, color: theme.textMain }}>
                          {mail.subject || '(Ohne Betreff)'}
                        </div>

                        <div style={{ fontSize: '12.5px', color: theme.textMuted }}>
                          Von:{' '}
                          <strong style={{ color: theme.textMain }}>
                            {mail.from_name ? `${mail.from_name} <${mail.from_email}>` : mail.from_email}
                          </strong>
                          {' • '}An: <span style={{ fontFamily: 'monospace' }}>{mail.to_address}</span>
                        </div>

                        {/* STUFE 5.2 + 6.5a: LABEL-CHIPS & 1-KLICK-LABEL-PICKER (MARKIERT NUR – KEINE AUTO-BUCHUNG) */}
                        <InboundEmailLabelRow
                          mail={mail}
                          theme={theme}
                          customLabels={customLabels}
                          isPickerOpen={openLabelPickerMailId === mail.id}
                          onTogglePicker={setOpenLabelPickerMailId}
                          onToggleEmailLabel={handleToggleEmailLabel}
                        />

                        {/* ANHÄNGE ALS KLICKBARE CHIPS */}
                        {attachments.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
                            {attachments.map((att, idx) => (
                              <a
                                key={idx}
                                href={att.url || '#'}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  background: theme.cardBg,
                                  color: theme.accent,
                                  border: `1px solid ${theme.border}`,
                                  borderRadius: '4px',
                                  padding: '3px 8px',
                                  fontSize: '11.5px',
                                  fontWeight: 'bold',
                                  textDecoration: 'none'
                                }}
                                title="Anhang im neuen Tab ansehen"
                              >
                                <Icon name="paperclip" size={12} />
                                <span>{att.filename || `Anhang ${idx + 1}`}</span>
                              </a>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* AKTIONS-BUTTONS RECHTS (STÜCK FÜR STÜCK) */}
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
                        <button
                          type="button"
                          onClick={() => setExpandedPreviewId(isExpanded ? null : mail.id)}
                          title="Nachrichtentext dieser E-Mail direkt hier im Posteingang ein- oder ausblenden (0 KI-Scans)"
                          style={{
                            background: 'transparent',
                            color: theme.textMain,
                            border: `1px solid ${theme.border}`,
                            borderRadius: '6px',
                            padding: '7px 10px',
                            fontSize: '12px',
                            fontWeight: 'bold',
                            cursor: 'pointer'
                          }}
                        >
                          {isExpanded ? 'Vorschau schließen' : 'Vorschau'}
                        </button>

                        {!isJunkMail && (
                          <>
                            <button
                              type="button"
                              disabled={Boolean(processingId) || Boolean(mailBridgeBusy) || isSendingQuickMail}
                              onClick={() => handleOpenQuickCompose(mail, 'reply')}
                              title="Direkt per E-Mail an den Absender antworten – ohne eine Akte anlegen zu müssen"
                              style={{
                                background:
                                  composeState?.mailId === mail.id && composeState?.mode === 'reply'
                                    ? theme.accentSoft || theme.cardBg
                                    : 'transparent',
                                color: theme.accent,
                                border: `1px solid ${theme.accent}`,
                                borderRadius: '6px',
                                padding: '7px 10px',
                                fontSize: '12px',
                                fontWeight: 'bold',
                                cursor: 'pointer'
                              }}
                            >
                              Antworten
                            </button>

                            <button
                              type="button"
                              disabled={Boolean(processingId) || Boolean(mailBridgeBusy) || isSendingQuickMail}
                              onClick={() => handleOpenQuickCompose(mail, 'forward')}
                              title="Diese E-Mail direkt ins Postfach eines Mitarbeiters oder Empfängers weiterleiten (optional mit kurzer Anweisung)"
                              style={{
                                background:
                                  composeState?.mailId === mail.id && composeState?.mode === 'forward'
                                    ? theme.accentSoft || theme.cardBg
                                    : 'transparent',
                                color: theme.textMain,
                                border: `1px solid ${theme.border}`,
                                borderRadius: '6px',
                                padding: '7px 10px',
                                fontSize: '12px',
                                fontWeight: 'bold',
                                cursor: 'pointer'
                              }}
                            >
                              Weiterleiten
                            </button>
                          </>
                        )}

                        {activeViewTab === 'junk' ? (
                          <InboundJunkRestoreActions
                            mail={mail}
                            mailboxes={mailboxes}
                            theme={theme}
                            disabled={Boolean(processingId) || Boolean(mailBridgeBusy)}
                            onRestoreFromJunk={handleRestoreFromJunk}
                            onDiscardPermanently={(row) => handleStatusChange(row, 'verworfen')}
                          />
                        ) : activeViewTab === 'open' ? (
                          <>
                            <button
                              type="button"
                              disabled={Boolean(processingId) || Boolean(mailBridgeBusy)}
                              onClick={() => handleAiExamineAndLoad(mail)}
                              style={{
                                background: theme.accent,
                                color: btnTextColor,
                                border: 'none',
                                borderRadius: '6px',
                                padding: '7px 12px',
                                fontSize: '12px',
                                fontWeight: 800,
                                cursor: processingId ? 'wait' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                opacity: processingId && !isThisProcessing ? 0.6 : 1
                              }}
                              title="Schwärzt sensible Stammdaten lokal im Browser, prüft E-Mail & PDF-Anhänge per KI, speichert den .md-Zwilling und füllt die Akten-Maske vor (erst mit „+ In Akte abheften“ gespeichert)"
                            >
                              <Icon name="brain" size={14} />
                              <span>
                                {isThisProcessing ? 'Prüft...' : 'Jetzt prüfen & in Maske laden'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={Boolean(processingId) || Boolean(mailBridgeBusy)}
                              onClick={() => handleDirectTransferWithoutAi(mail)}
                              style={{
                                background: 'transparent',
                                color: theme.accent,
                                border: `1px solid ${theme.accent}`,
                                borderRadius: '6px',
                                padding: '7px 10px',
                                fontSize: '12px',
                                fontWeight: 'bold',
                                cursor: 'pointer'
                              }}
                              title="Lädt die E-Mail ohne KI-Aufruf (0 KI-Scans) direkt in die Akten-Maske und erkennt Bestandsakten regelbasiert"
                            >
                              Ohne KI laden
                            </button>

                            {mail.status === 'in_pruefung' && (
                              <button
                                type="button"
                                onClick={() => handleStatusChange(mail, 'uebernommen')}
                                style={{
                                  background: '#10b981',
                                  color: '#000',
                                  border: 'none',
                                  borderRadius: '6px',
                                  padding: '7px 10px',
                                  fontSize: '12px',
                                  fontWeight: 800,
                                  cursor: 'pointer'
                                }}
                                title="Markiert die E-Mail als erledigt / übernommen und verschiebt sie ins Archiv (jederzeit wiederherstellbar)"
                              >
                                ✓ Erledigt
                              </button>
                            )}

                            <InboundJunkActionButtons
                              mail={mail}
                              mailboxes={mailboxes}
                              theme={theme}
                              disabled={Boolean(processingId) || Boolean(mailBridgeBusy)}
                              isMenuOpen={openJunkMenuMailId === mail.id}
                              onToggleMenu={setOpenJunkMenuMailId}
                              onMarkJunk={handleMarkEmailAsJunk}
                            />

                            <button
                              type="button"
                              disabled={Boolean(processingId) || Boolean(mailBridgeBusy)}
                              onClick={() => handleStatusChange(mail, 'verworfen')}
                              style={{
                                background: 'transparent',
                                color: '#f87171',
                                border: '1px solid rgba(239, 68, 68, 0.5)',
                                borderRadius: '6px',
                                padding: '7px 10px',
                                fontSize: '12px',
                                fontWeight: 'bold',
                                cursor: 'pointer'
                              }}
                              title="Verschiebt unwichtige E-Mails ohne KI-Kosten in „Übernommen / Verworfen“ – wird NICHT endgültig gelöscht und ist jederzeit wiederherstellbar"
                            >
                              Verwerfen
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(mail, 'neu')}
                            title="Legt diese E-Mail wieder als offen in den aktiven Posteingang zurück"
                            style={{
                              background: 'transparent',
                              color: theme.accent,
                              border: `1px solid ${theme.accent}`,
                              borderRadius: '6px',
                              padding: '7px 12px',
                              fontSize: '12px',
                              fontWeight: 'bold',
                              cursor: 'pointer'
                            }}
                          >
                            ↩ Zurück in Posteingang
                          </button>
                        )}
                      </div>
                    </div>

                    {/* STUFE 6.5a: INLINE-COMPOSER FÜR DIREKT-ANTWORT & MITARBEITER-WEITERLEITUNG */}
                    {composeState && composeState.mailId === mail.id && (
                      <div
                        style={{
                          marginTop: '4px',
                          padding: '12px 14px',
                          borderRadius: '8px',
                          background: theme.cardBg,
                          border: `1.5px solid ${theme.accent}`,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <strong style={{ fontSize: '12.5px', color: theme.accent }}>
                            {composeState.mode === 'forward'
                              ? 'E-Mail direkt an Mitarbeiter / Empfänger weiterleiten'
                              : 'Direkt auf E-Mail antworten (ohne Aktenanlage)'}
                          </strong>
                          <button
                            type="button"
                            onClick={() => setComposeState(null)}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              color: theme.textMuted,
                              cursor: 'pointer',
                              fontSize: '12px',
                              fontWeight: 700
                            }}
                          >
                            ✕ Schließen
                          </button>
                        </div>

                        {composeState.mode === 'forward' && getForwardQuickTargets(mail).length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', fontSize: '11.5px' }}>
                            <span style={{ color: theme.textMuted, fontWeight: 700 }}>Schnellauswahl:</span>
                            {getForwardQuickTargets(mail).map((qt) => (
                              <button
                                key={qt.email}
                                type="button"
                                onClick={() => setComposeState((prev) => (prev ? { ...prev, to: qt.email } : prev))}
                                style={{
                                  background:
                                    String(composeState.to || '').trim().toLowerCase() === qt.email.toLowerCase()
                                      ? theme.accentSoft || theme.inputBg
                                      : theme.inputBg,
                                  color: theme.textMain,
                                  border: `1px solid ${theme.border}`,
                                  borderRadius: '999px',
                                  padding: '2px 9px',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  cursor: 'pointer'
                                }}
                              >
                                {qt.label}
                              </button>
                            ))}
                          </div>
                        )}

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '8px' }}>
                          <input
                            type="email"
                            value={composeState.to}
                            onChange={(e) =>
                              setComposeState((prev) => (prev ? { ...prev, to: e.target.value } : prev))
                            }
                            placeholder={
                              composeState.mode === 'forward'
                                ? 'Empfänger-E-Mail (z. B. mitarbeiter@firma.de)...'
                                : 'Antwort an...'
                            }
                            style={{
                              background: theme.inputBg,
                              color: theme.textMain,
                              border: `1px solid ${theme.border}`,
                              borderRadius: '6px',
                              padding: '7px 10px',
                              fontSize: '12.5px'
                            }}
                          />
                          <input
                            type="text"
                            value={composeState.subject}
                            onChange={(e) =>
                              setComposeState((prev) => (prev ? { ...prev, subject: e.target.value } : prev))
                            }
                            placeholder="Betreff..."
                            style={{
                              background: theme.inputBg,
                              color: theme.textMain,
                              border: `1px solid ${theme.border}`,
                              borderRadius: '6px',
                              padding: '7px 10px',
                              fontSize: '12.5px'
                            }}
                          />
                        </div>

                        <textarea
                          rows={4}
                          value={composeState.body}
                          onChange={(e) =>
                            setComposeState((prev) => (prev ? { ...prev, body: e.target.value } : prev))
                          }
                          placeholder={
                            composeState.mode === 'forward'
                              ? 'Kurze Arbeitsanweisung / Info für den Mitarbeiter (Original-E-Mail wird automatisch angehängt)...'
                              : 'Deine Antwort eingeben...'
                          }
                          style={{
                            background: theme.inputBg,
                            color: theme.textMain,
                            border: `1px solid ${theme.border}`,
                            borderRadius: '6px',
                            padding: '8px 10px',
                            fontSize: '12.5px',
                            fontFamily: 'inherit',
                            resize: 'vertical'
                          }}
                        />

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', color: theme.textMuted, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={Boolean(composeState.archiveAfterSend)}
                              onChange={(e) =>
                                setComposeState((prev) =>
                                  prev ? { ...prev, archiveAfterSend: e.target.checked } : prev
                                )
                              }
                            />
                            <span>E-Mail nach dem Versand als erledigt archivieren</span>
                          </label>

                          <div style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
                            <button
                              type="button"
                              disabled={isSendingQuickMail}
                              onClick={() => setComposeState(null)}
                              style={{
                                background: 'transparent',
                                color: theme.textMuted,
                                border: `1px solid ${theme.border}`,
                                borderRadius: '6px',
                                padding: '6px 11px',
                                fontSize: '12px',
                                fontWeight: 700,
                                cursor: 'pointer'
                              }}
                            >
                              Abbrechen
                            </button>
                            <button
                              type="button"
                              disabled={isSendingQuickMail}
                              onClick={() => handleSendQuickMail(mail)}
                              style={{
                                background: theme.accent,
                                color: btnTextColor,
                                border: 'none',
                                borderRadius: '6px',
                                padding: '6px 14px',
                                fontSize: '12px',
                                fontWeight: 800,
                                cursor: isSendingQuickMail ? 'wait' : 'pointer'
                              }}
                            >
                              {isSendingQuickMail
                                ? 'Sende...'
                                : composeState.mode === 'forward'
                                  ? 'Jetzt weiterleiten'
                                  : 'Antwort senden'}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* STUFE 5.6 + 6.5a: EXPLIZITE ÜBERGABE ANS MANAGERCOCKPIT (AUFGABE / RECHNUNG) */}
                    {bridgeContext?.enabled && !isJunkMail && (
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: '8px',
                          paddingTop: '6px',
                          borderTop: `1px dashed ${theme.border}`
                        }}
                      >
                        <span style={{ fontSize: '11px', color: theme.textMuted, fontWeight: 600 }}>
                          Übergabe ins Managercockpit (Zuständigkeit wird direkt im Managercockpit geregelt):
                        </span>

                        <InboundEmailBridgeActions
                          mail={mail}
                          theme={theme}
                          bridgeContext={bridgeContext}
                          mailOverride={mailBridgeOverrides[mail.id] || null}
                          onChangeMailOverride={handleChangeMailBridgeOverride}
                          onHandoffToTask={handleHandoffToTask}
                          onHandoffToTransaction={handleHandoffToTransaction}
                          busyState={mailBridgeBusy}
                          disabled={Boolean(processingId)}
                        />
                      </div>
                    )}

                    {/* AUFKLAPPBARE TEXT-VORSCHAU */}
                    {isExpanded && (
                      <div
                        style={{
                          marginTop: '6px',
                          padding: '10px 12px',
                          borderRadius: '6px',
                          background: theme.cardBg,
                          border: `1px dashed ${theme.border}`,
                          fontSize: '12.5px',
                          color: theme.textMain,
                          whiteSpace: 'pre-wrap',
                          maxHeight: '240px',
                          overflowY: 'auto',
                          fontFamily: 'monospace'
                        }}
                      >
                        {mail.body_text && mail.body_text.trim()
                          ? mail.body_text
                          : '(Kein reiner Textinhalt – bitte oben den PDF-Anhang anklicken oder per KI auslesen lassen.)'}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* STUFE 5.1 + 5.2 + 5.4 + 5.5 + 5.6: PAGINIERUNGS-LEISTE ÜBER DAS 80ER-LIMIT HINAUS */}
              {(remainingToLoad > 0 || activeTabTotal > INBOUND_PAGE_STEP) && (
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    background: theme.inputBg,
                    border: `1px dashed ${theme.border}`,
                    fontSize: '12px',
                    color: theme.textMuted
                  }}
                >
                  <span>
                    Zeige <strong style={{ color: theme.textMain }}>{sichtbareListe.length}</strong> von{' '}
                    <strong style={{ color: theme.textMain }}>{activeTabTotal}</strong>{' '}
                    {activeViewTab === 'junk'
                      ? 'Junk-'
                      : activeViewTab === 'archiv'
                        ? 'archivierten '
                        : 'offenen '}
                    E-Mails
                    {hasActiveSearch
                      ? ' (Suche aktiv)'
                      : isInboxZeroActiveInOpen
                        ? ' (Inbox-Zero aktiv)'
                        : isFilterActive
                          ? ' (Label-Filter aktiv)'
                          : ''}
                  </span>

                  {remainingToLoad > 0 ? (
                    <button
                      type="button"
                      disabled={isLoadingMore}
                      onClick={handleLoadMoreEmails}
                      style={{
                        background: 'transparent',
                        color: theme.accent,
                        border: `1px solid ${theme.accent}`,
                        borderRadius: '6px',
                        padding: '6px 12px',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: isLoadingMore ? 'wait' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                    >
                      {renderRefreshIcon(12, isLoadingMore)}
                      <span>
                        {isLoadingMore
                          ? 'Lade weitere E-Mails...'
                          : `Weitere E-Mails laden (+${INBOUND_PAGE_STEP})`}
                      </span>
                    </button>
                  ) : (
                    <span style={{ fontWeight: 'bold', color: '#10b981' }}>
                      ✓ Alle {activeTabTotal} E-Mails geladen
                    </span>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
