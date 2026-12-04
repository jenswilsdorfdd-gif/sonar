import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';

const OWNER_USER_ID = 'ea175141-2c03-4f93-ba1b-392570229cb2';

const KATEGORIEN = [
  'Gerichte',
  'Steuern_Zoll',
  'Aufsicht',
  'Wirtschaft_Gesetze',
  'Europa_Ticker'
];

// Cooldown- & Sperr-Konstanten für den vollautomatischen Hintergrund-Autopiloten
const AUTO_HEAL_STORAGE_KEY = 'sonar_rss_auto_heal_last_ts';
const AUTO_SYNC_STORAGE_KEY = 'sonar_rss_auto_sync_last_ts';
const AUTO_HEAL_COOLDOWN_MS = 20 * 60 * 1000;        // 20 Min. Cooldown zwischen automatischen Reparatur-Läufen
const AUTO_ROUTINE_SYNC_MS = 4 * 60 * 60 * 1000;     // 4 Std. Intervall für regulären Hintergrund-Abruf fälliger Feeds
const PERSISTENT_ERROR_THRESHOLD = 6;                // Popup nur noch bei dauerhaft toten Quellen (>= 6 Fehlzyklen trotz Self-Healing)

// Modulweite Laufzeit-Sperre verhindert doppelte Parallelläufe (da Popup + Monitor gleichzeitig gemountet sein können)
let globalRssAutopilotRunning = false;

function isVerifiedStorageMdLink(url) {
  if (!url) return false;
  const clean = String(url).split('?')[0].toLowerCase();
  return clean.includes('/storage/v1/object/public/dokumente/') && clean.endsWith('.md');
}

export default function RssFeedHealthAlert({
  theme,
  showToast,
  ladeDaten,
  mode = 'popup' // 'popup' = globales Fehler-Popup | 'monitor' = Übersichtskachel im Wissensspeicher
}) {
  const [feeds, setFeeds] = useState([]);
  const [errorFeeds, setErrorFeeds] = useState([]);
  const [editedUrls, setEditedUrls] = useState({});
  const [busyFeedId, setBusyFeedId] = useState(null);
  const [popupDismissed, setPopupDismissed] = useState(false);
  const [isMonitorExpanded, setIsMonitorExpanded] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [isOwnerUser, setIsOwnerUser] = useState(false);

  // Autopilot-States (Hintergrund-Selbstheilung & .md-Zwillings-Prüfung)
  const [isAutoHealing, setIsAutoHealing] = useState(false);
  const [pendingMdCount, setPendingMdCount] = useState(0);
  const [lastAutoRunSummary, setLastAutoRunSummary] = useState('');

  // States für "+ Neue RSS-Quelle hinzufügen"
  const [newName, setNewName] = useState('');
  const [newKategorie, setNewKategorie] = useState('Gerichte');
  const [newUrl, setNewUrl] = useState('');
  const [newFallbackDomain, setNewFallbackDomain] = useState('');
  const [addingFeed, setAddingFeed] = useState(false);

  const pageAccent = mode === 'monitor' ? (theme?.wissenAccent || '#a855f7') : (theme?.warningBorder || '#f43f5e');

  const inputStyle = {
    width: '100%',
    padding: '9px 12px',
    boxSizing: 'border-box',
    border: `1px solid ${theme?.inputBorder || '#334155'}`,
    borderRadius: '6px',
    fontSize: '12.5px',
    backgroundColor: theme?.inputBg || '#020617',
    color: theme?.textMain || '#ffffff',
    outline: 'none'
  };

  const outlineBtnBase = {
    background: 'transparent',
    padding: '8px 12px',
    borderRadius: '6px',
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 'bold',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    textAlign: 'center',
    boxSizing: 'border-box',
    whiteSpace: 'nowrap'
  };

  // Prüft im Hintergrund, ob RSS-Wissenseinträge noch keinen verifizierten .md-Zwilling im Storage besitzen
  const checkPendingMdTwins = useCallback(async () => {
    try {
      const { data: recentRows, error } = await supabase
        .from('wissensdatenbank')
        .select('id, dokument_url, inhalt_text')
        .or('datei_name.ilike.RSS_%,firma.eq."Allgemein (Gerichte/Behörden)"')
        .order('created_at', { ascending: false })
        .limit(120);

      if (error || !Array.isArray(recentRows)) return 0;

      const missing = recentRows.filter((row) => {
        if (!isVerifiedStorageMdLink(row.dokument_url)) return true;
        const txt = String(row.inhalt_text || '');
        return !txt.includes('MD-Zwilling: Verifiziert') && !txt.includes('Volltext-Upgrade am:');
      });

      setPendingMdCount(missing.length);
      return missing.length;
    } catch (_e) {
      return 0;
    }
  }, []);

  const fetchFeedStatuses = useCallback(async () => {
    try {
      const { data: authData } = await supabase.auth.getUser();
      const uid = authData?.user?.id || '';
      const ownerFlag = uid === OWNER_USER_ID;
      setIsOwnerUser(ownerFlag);

      const { data, error } = await supabase
        .from('rss_feed_status')
        .select('*')
        .order('kategorie', { ascending: true })
        .order('name', { ascending: true });

      if (!error && Array.isArray(data)) {
        setFeeds(data);

        // Im Popup nur hartnäckige Dauerfehler anzeigen (>= PERSISTENT_ERROR_THRESHOLD),
        // damit temporäre Ausfälle erst geräuschlos vom Autopiloten geheilt werden
        const persistentErrors = data.filter(
          (f) =>
            f.is_active &&
            f.status === 'error' &&
            Number(f.consecutive_failures || 0) >= PERSISTENT_ERROR_THRESHOLD
        );
        setErrorFeeds(persistentErrors);

        const urlMap = {};
        data.forEach((f) => {
          urlMap[f.id] = f.url || '';
        });
        setEditedUrls((prev) => ({ ...urlMap, ...prev }));
      }

      const mdOpen = ownerFlag ? await checkPendingMdTwins() : 0;
      return { ownerFlag, loadedFeeds: Array.isArray(data) ? data : [], mdOpen };
    } catch (e) {
      console.warn('RSS-Health-Status konnte nicht geladen werden:', e);
      return { ownerFlag: false, loadedFeeds: [], mdOpen: 0 };
    }
  }, [checkPendingMdTwins]);

  // Startet den vollautomatischen Reparatur- & .md-Nachziehungs-Worker im Hintergrund
  const triggerAutopilotRun = useCallback(
    async ({ manual = false, reason = 'auto' } = {}) => {
      if (globalRssAutopilotRunning) return;

      const now = Date.now();
      if (!manual) {
        try {
          const lastHealTs = Number(window.localStorage.getItem(AUTO_HEAL_STORAGE_KEY) || 0);
          const lastSyncTs = Number(window.localStorage.getItem(AUTO_SYNC_STORAGE_KEY) || 0);

          if (reason === 'heal' && now - lastHealTs < AUTO_HEAL_COOLDOWN_MS) {
            return;
          }
          if (reason === 'routine' && now - lastSyncTs < AUTO_ROUTINE_SYNC_MS) {
            return;
          }
        } catch (_storageErr) {
          // Falls localStorage blockiert ist, schützt globalRssAutopilotRunning in-memory
        }
      }

      globalRssAutopilotRunning = true;
      setIsAutoHealing(true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sonar:rss-autopilot-state', { detail: { running: true } }));
      }

      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(AUTO_HEAL_STORAGE_KEY, String(now));
          if (reason === 'routine' || manual) {
            window.localStorage.setItem(AUTO_SYNC_STORAGE_KEY, String(now));
          }
        }
      } catch (_e) {}

      try {
        const { data: resData, error: fnErr } = await supabase.functions.invoke('rss-knowledge-scraper', {
          body: {
            items: manual ? 3 : 2,
            limit: 8
          }
        });

        if (fnErr) throw new Error(fnErr.message);

        let addedTotal = Number(resData?.added_count || 0);
        let repairedMdTotal = Number(resData?.auto_repaired_md_count || 0);

        // Falls noch ein größerer Rückstand an fehlenden .md-Zwillingen vorlag, einmal sanft nachfassen
        if (repairedMdTotal >= 6) {
          const { data: followRes } = await supabase.functions.invoke('rss-knowledge-scraper', {
            body: {
              items: 1,
              limit: 8
            }
          });
          if (followRes?.added_count) addedTotal += Number(followRes.added_count);
          if (followRes?.auto_repaired_md_count) repairedMdTotal += Number(followRes.auto_repaired_md_count);
        }

        const stamp = new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
        setLastAutoRunSummary(
          `Letzter Autopilot-Lauf ${stamp} Uhr (${addedTotal} neu • ${repairedMdTotal} .md verifiziert)`
        );

        await fetchFeedStatuses();
        if ((addedTotal > 0 || repairedMdTotal > 0) && typeof ladeDaten === 'function') {
          await ladeDaten();
        }

        if (manual && showToast) {
          showToast(
            `RSS-Selbstheilung abgeschlossen: ${addedTotal} neue Einträge, ${repairedMdTotal} .md-Zwillinge repariert.`,
            'success'
          );
        } else if (!manual && (addedTotal > 0 || repairedMdTotal > 0) && showToast) {
          showToast(
            `RSS-Autopilot: ${addedTotal} neue Entscheidungen & ${repairedMdTotal} .md-Zwillinge automatisch synchronisiert.`,
            'success'
          );
        }
      } catch (err) {
        console.warn('RSS-Autopilot Hintergrund-Hinweis:', err);
        if (manual && showToast) {
          showToast('RSS-Lauf Hinweis: ' + (err.message || err), 'error');
        }
      } finally {
        globalRssAutopilotRunning = false;
        setIsAutoHealing(false);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('sonar:rss-autopilot-state', { detail: { running: false } }));
          window.dispatchEvent(new CustomEvent('sonar:rss-status-updated'));
        }
      }
    },
    [fetchFeedStatuses, ladeDaten, showToast]
  );

  // Initialer Check + automatische Hintergrund-Auslösung bei Reparaturbedarf oder fälligem Intervall
  useEffect(() => {
    let isMounted = true;

    const initAndAutoHeal = async () => {
      const { ownerFlag, loadedFeeds, mdOpen } = await fetchFeedStatuses();
      if (!isMounted || !ownerFlag) return;

      const activeFeeds = loadedFeeds.filter((f) => f.is_active !== false);
      const hasFeedIssues = activeFeeds.some(
        (f) => f.status === 'error' || f.status === 'warning' || Number(f.consecutive_failures || 0) > 0
      );

      const now = Date.now();
      const isSeedNeeded = loadedFeeds.length === 0;
      const isRoutineDue =
        activeFeeds.length > 0 &&
        activeFeeds.some((f) => {
          if (!f.last_checked_at) return true;
          const checkedMs = Date.parse(f.last_checked_at);
          return Number.isFinite(checkedMs) && now - checkedMs > AUTO_ROUTINE_SYNC_MS;
        });

      if (hasFeedIssues || mdOpen > 0 || isSeedNeeded) {
        triggerAutopilotRun({ manual: false, reason: 'heal' });
      } else if (isRoutineDue) {
        triggerAutopilotRun({ manual: false, reason: 'routine' });
      }
    };

    initAndAutoHeal();

    // Regelmäßiger stiller Hintergrund-Wächter alle 25 Minuten bei geöffnetem Cockpit
    const intervalId = window.setInterval(() => {
      initAndAutoHeal();
    }, 25 * 60 * 1000);

    const onSyncEvent = () => {
      fetchFeedStatuses();
    };
    const onStateEvent = (ev) => {
      if (typeof ev?.detail?.running === 'boolean') {
        setIsAutoHealing(ev.detail.running);
      }
    };

    window.addEventListener('sonar:rss-status-updated', onSyncEvent);
    window.addEventListener('sonar:rss-autopilot-state', onStateEvent);

    return () => {
      isMounted = false;
      window.clearInterval(intervalId);
      window.removeEventListener('sonar:rss-status-updated', onSyncEvent);
      window.removeEventListener('sonar:rss-autopilot-state', onStateEvent);
    };
  }, [mode, fetchFeedStatuses, triggerAutopilotRun]);

  // Button 1: URL speichern & sofort über Edge Function rss-knowledge-scraper testen
  const handleSaveAndTestFeed = async (feed) => {
    if (!feed || !feed.id) return;
    const targetUrl = String(editedUrls[feed.id] ?? feed.url ?? '').trim();
    if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
      if (showToast) showToast('Bitte eine gültige http(s):// RSS-URL eingeben.', 'warning');
      return;
    }

    setBusyFeedId(feed.id);
    try {
      const { error: updateErr } = await supabase
        .from('rss_feed_status')
        .update({
          url: targetUrl,
          is_active: true,
          status: 'ok',
          consecutive_failures: 0,
          last_error: null,
          last_checked_at: new Date().toISOString()
        })
        .eq('id', feed.id);

      if (updateErr) throw new Error(updateErr.message);

      const { data: testData, error: testErr } = await supabase.functions.invoke('rss-knowledge-scraper', {
        body: {
          gericht: feed.name,
          items: 1
        }
      });

      if (testErr) throw new Error(testErr.message);
      if (testData?.error) throw new Error(testData.error);

      if (showToast) {
        showToast(`RSS-Quelle "${feed.name}" erfolgreich aktualisiert und live getestet.`, 'success');
      }
      await fetchFeedStatuses();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sonar:rss-status-updated'));
      }
      if (typeof ladeDaten === 'function') await ladeDaten();
    } catch (err) {
      console.error('Fehler beim Testen des RSS-Feeds:', err);
      if (showToast) {
        showToast(`Test für "${feed.name}" fehlgeschlagen: ${err.message || err}`, 'error');
      }
      await fetchFeedStatuses();
    } finally {
      setBusyFeedId(null);
    }
  };

  // Button 2: Feed dauerhaft abschalten (is_active: false, status: 'disabled')
  const handleDisableFeed = async (feed) => {
    if (!feed || !feed.id) return;
    if (!window.confirm(`RSS-Quelle "${feed.name}" dauerhaft abschalten, damit der Autopilot sie künftig überspringt?`)) {
      return;
    }

    setBusyFeedId(feed.id);
    try {
      const { error } = await supabase
        .from('rss_feed_status')
        .update({
          is_active: false,
          status: 'disabled'
        })
        .eq('id', feed.id);

      if (error) throw new Error(error.message);

      if (showToast) {
        showToast(`RSS-Quelle "${feed.name}" wurde deaktiviert.`, 'success');
      }
      await fetchFeedStatuses();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sonar:rss-status-updated'));
      }
    } catch (err) {
      if (showToast) {
        showToast('Fehler beim Abschalten: ' + (err.message || err), 'error');
      }
    } finally {
      setBusyFeedId(null);
    }
  };

  // Reaktivieren eines abgeschalteten Feeds im Monitor
  const handleEnableFeed = async (feed) => {
    if (!feed || !feed.id) return;
    setBusyFeedId(feed.id);
    try {
      const { error } = await supabase
        .from('rss_feed_status')
        .update({
          is_active: true,
          status: 'ok',
          consecutive_failures: 0,
          last_error: null
        })
        .eq('id', feed.id);

      if (error) throw new Error(error.message);
      if (showToast) showToast(`RSS-Quelle "${feed.name}" wieder aktiviert.`, 'success');
      await fetchFeedStatuses();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sonar:rss-status-updated'));
      }
    } catch (err) {
      if (showToast) showToast('Fehler beim Aktivieren: ' + (err.message || err), 'error');
    } finally {
      setBusyFeedId(null);
    }
  };

  // Neue RSS-Quelle in public.rss_feed_status anlegen
  const handleAddNewFeed = async (e) => {
    e.preventDefault();
    if (!newName.trim() || !newUrl.trim()) return;

    setAddingFeed(true);
    try {
      let fallbackDom = newFallbackDomain.trim();
      if (!fallbackDom) {
        try {
          const u = new URL(newUrl.trim());
          fallbackDom = `${u.protocol}//${u.hostname}`;
        } catch (_e) {
          fallbackDom = '';
        }
      }

      const { error } = await supabase.from('rss_feed_status').insert([
        {
          name: newName.trim(),
          kategorie: newKategorie,
          url: newUrl.trim(),
          fallback_domain: fallbackDom || null,
          is_active: true,
          status: 'ok',
          consecutive_failures: 0
        }
      ]);

      if (error) throw new Error(error.message);

      const addedLabel = newName.trim();
      setNewName('');
      setNewUrl('');
      setNewFallbackDomain('');
      setShowAddForm(false);
      if (showToast) showToast(`Neue RSS-Quelle "${addedLabel}" hinzugefügt.`, 'success');
      await fetchFeedStatuses();
      triggerAutopilotRun({ manual: true, reason: 'heal' });
    } catch (err) {
      if (showToast) showToast('Fehler beim Hinzufügen: ' + (err.message || err), 'error');
    } finally {
      setAddingFeed(false);
    }
  };

  // Liefert die Rahmen-/Textfarbe je nach Feed-Status (im ruhigen Outline-Design)
  const getStatusStyle = (status, isActive) => {
    if (!isActive || status === 'disabled') {
      return { label: 'DEAKTIVIERT', color: theme?.textMuted || '#94a3b8' };
    }
    switch (status) {
      case 'error':
        return { label: 'AUTO-RETRY AKTIV', color: theme?.warningBorder || '#f43f5e' };
      case 'warning':
        return { label: 'AUTO-HEILUNG', color: '#f59e0b' };
      case 'repaired':
        return { label: 'AUTO-REPARIERT', color: theme?.accent || '#00e5ff' };
      default:
        return { label: 'AKTIV (OK)', color: '#10b981' };
    }
  };

  // ============================================================================
  // MODUS 1: GLOBALES ALARM-POPUP (BLEIBT WÄHREND AUTOPILOT-HEILUNG UNSICHTBAR)
  // ============================================================================
  if (mode === 'popup') {
    if (!isOwnerUser || popupDismissed || isAutoHealing || errorFeeds.length === 0) {
      return null;
    }

    return (
      <div
        style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          zIndex: 10040,
          maxWidth: '560px',
          width: 'calc(100vw - 32px)',
          background: theme?.cardBg || '#0f172a',
          border: `2px solid ${theme?.warningBorder || '#f43f5e'}`,
          borderRadius: '12px',
          boxShadow: '0 20px 45px rgba(0,0,0,0.75)',
          padding: '18px 20px',
          textAlign: 'left',
          boxSizing: 'border-box'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '12px' }}>
          <div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '3px 8px',
                borderRadius: '4px',
                border: `1px solid ${theme?.warningBorder || '#f43f5e'}`,
                color: theme?.warningBorder || '#f43f5e',
                fontSize: '11px',
                fontWeight: 'bold',
                textTransform: 'uppercase',
                marginBottom: '6px'
              }}
            >
              <Icon name="alert" size={13} /> RSS-Dauerstörung ({errorFeeds.length} nach {PERSISTENT_ERROR_THRESHOLD}+ Heilversuchen offen)
            </div>
            <h4 style={{ margin: 0, color: theme?.textMain || '#ffffff', fontSize: '15px' }}>
              Externe Quelle dauerhaft verlegt – bitte URL prüfen oder abschalten
            </h4>
          </div>

          <button
            type="button"
            onClick={() => setPopupDismissed(true)}
            style={{
              background: 'transparent',
              border: `1px solid ${theme?.border || '#1e293b'}`,
              color: theme?.textMuted || '#94a3b8',
              borderRadius: '6px',
              padding: '4px 8px',
              cursor: 'pointer',
              fontWeight: 'bold'
            }}
            title="Alarm für diese Sitzung ausblenden"
          >
            <Icon name="x" size={14} />
          </button>
        </div>

        <div style={{ maxHeight: '340px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {errorFeeds.map((feed) => {
            const isBusy = busyFeedId === feed.id;
            return (
              <div
                key={feed.id}
                style={{
                  padding: '12px',
                  borderRadius: '8px',
                  background: theme?.inputBg || '#020617',
                  border: `1px solid ${theme?.border || '#1e293b'}`,
                  borderLeft: `4px solid ${theme?.warningBorder || '#f43f5e'}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                  <strong style={{ fontSize: '13.5px', color: theme?.textMain || '#ffffff' }}>
                    {feed.name} ({feed.kategorie})
                  </strong>
                  <span style={{ fontSize: '11px', color: theme?.warningBorder || '#f43f5e', fontWeight: 'bold' }}>
                    {feed.consecutive_failures || PERSISTENT_ERROR_THRESHOLD} Fehlversuche | {feed.last_error || `HTTP ${feed.last_http_status || 'Fehler'}`}
                  </span>
                </div>

                <div>
                  <input
                    type="text"
                    value={editedUrls[feed.id] ?? feed.url ?? ''}
                    onChange={(e) =>
                      setEditedUrls((prev) => ({
                        ...prev,
                        [feed.id]: e.target.value
                      }))
                    }
                    placeholder="Neue RSS-XML-URL eintragen..."
                    style={inputStyle}
                  />
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleDisableFeed(feed)}
                    style={{
                      ...outlineBtnBase,
                      border: `1px solid ${theme?.border || '#334155'}`,
                      color: theme?.textMuted || '#94a3b8'
                    }}
                  >
                    <Icon name="trash" size={13} />
                    <span>Feed dauerhaft abschalten</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleSaveAndTestFeed(feed)}
                    style={{
                      ...outlineBtnBase,
                      border: `1px solid ${theme?.warningBorder || '#f43f5e'}`,
                      color: theme?.warningBorder || '#f43f5e'
                    }}
                  >
                    <Icon name="check" size={13} />
                    <span>{isBusy ? 'Teste Feed...' : 'URL speichern & sofort testen'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ============================================================================
  // MODUS 2: ÜBERSICHTS-KACHEL "RSS-QUELLEN-MONITOR" IM WISSENSSPEICHER
  // ============================================================================
  const okCount = feeds.filter((f) => f.is_active && (f.status === 'ok' || f.status === 'repaired')).length;
  const warnCount = feeds.filter((f) => f.is_active && f.status === 'warning').length;
  const errCount = feeds.filter((f) => f.is_active && f.status === 'error').length;
  const disabledCount = feeds.filter((f) => !f.is_active || f.status === 'disabled').length;

  return (
    <div
      style={{
        background: theme?.cardBg || '#0f172a',
        borderRadius: '12px',
        border: `1px solid ${errCount > 0 && !isAutoHealing ? (theme?.warningBorder || '#f43f5e') : (theme?.border || '#1e293b')}`,
        padding: '18px 20px',
        marginBottom: '20px',
        width: '100%',
        boxSizing: 'border-box',
        textAlign: 'left'
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          cursor: 'pointer'
        }}
        onClick={() => setIsMonitorExpanded(!isMonitorExpanded)}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <Icon name="signal" size={18} style={{ color: pageAccent }} />
            <strong style={{ fontSize: '15px', color: theme?.textMain || '#ffffff' }}>
              RSS-Quellen-Monitor ({feeds.length} Rechts-, Steuer- & Behörden-Feeds)
            </strong>
            <span
              style={{
                fontSize: '11px',
                padding: '2px 8px',
                borderRadius: '4px',
                border: `1px solid ${errCount > 0 ? (theme?.warningBorder || '#f43f5e') : pageAccent}`,
                color: errCount > 0 ? (theme?.warningBorder || '#f43f5e') : pageAccent,
                fontWeight: 'bold'
              }}
            >
              {okCount} OK • {warnCount} Auto-Heilung • {errCount} Retry • {disabledCount} Aus
            </span>
            <span
              style={{
                fontSize: '11px',
                padding: '2px 8px',
                borderRadius: '4px',
                border: `1px solid ${isAutoHealing ? '#f59e0b' : '#10b981'}`,
                color: isAutoHealing ? '#fbbf24' : '#10b981',
                fontWeight: 'bold'
              }}
            >
              {isAutoHealing
                ? '⏳ Autopilot repariert & verifiziert .md...'
                : pendingMdCount > 0
                  ? `Autopilot aktiv (${pendingMdCount} .md in Nachziehung)`
                  : '✓ Autopilot & .md-Zwillinge synchron'}
            </span>
          </div>
          <div style={{ fontSize: '12px', color: theme?.textMuted || '#94a3b8', marginTop: '4px' }}>
            Vollautomatische Self-Healing- & .md-Zwillings-Pipeline (bis 85.000 Zeichen inkl. §§-Indexierung im Storage-Bucket)
            {lastAutoRunSummary ? ` • ${lastAutoRunSummary}` : ''}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()}>
          {isOwnerUser && (
            <button
              type="button"
              disabled={isAutoHealing}
              onClick={() => triggerAutopilotRun({ manual: true, reason: 'heal' })}
              style={{
                ...outlineBtnBase,
                border: `1px solid ${isAutoHealing ? '#f59e0b' : '#10b981'}`,
                color: isAutoHealing ? '#fbbf24' : '#10b981',
                cursor: isAutoHealing ? 'wait' : 'pointer'
              }}
              title="Sofortigen Selbstheilungs- und .md-Verifikationslauf anstoßen"
            >
              <span>{isAutoHealing ? 'Autopilot läuft...' : '↻ Autopilot jetzt prüfen'}</span>
            </button>
          )}

          {isOwnerUser && (
            <button
              type="button"
              onClick={() => {
                setIsMonitorExpanded(true);
                setShowAddForm(!showAddForm);
              }}
              style={{
                ...outlineBtnBase,
                border: `1px solid ${pageAccent}`,
                color: pageAccent
              }}
            >
              + Neue RSS-Quelle hinzufügen
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsMonitorExpanded(!isMonitorExpanded)}
            style={{
              ...outlineBtnBase,
              border: `1px solid ${theme?.border || '#1e293b'}`,
              color: theme?.textMain || '#ffffff'
            }}
          >
            <span>{isMonitorExpanded ? 'Monitor zuklappen' : 'Alle Feeds anzeigen'}</span>
            <Icon name={isMonitorExpanded ? 'down' : 'right'} size={16} />
          </button>
        </div>
      </div>

      {/* FORMULAR: + NEUE RSS-QUELLE HINZUFÜGEN */}
      {isMonitorExpanded && showAddForm && isOwnerUser && (
        <form
          onSubmit={handleAddNewFeed}
          style={{
            marginTop: '16px',
            padding: '14px',
            borderRadius: '8px',
            background: theme?.inputBg || '#020617',
            border: `1px solid ${pageAccent}`,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
            gap: '12px',
            alignItems: 'end'
          }}
        >
          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: theme?.textMuted || '#94a3b8', marginBottom: '4px', textTransform: 'uppercase' }}>
              Name (Gericht / Behörde)*
            </label>
            <input
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="z.B. FG Münster / BMF"
              style={inputStyle}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: theme?.textMuted || '#94a3b8', marginBottom: '4px', textTransform: 'uppercase' }}>
              Kategorie*
            </label>
            <select value={newKategorie} onChange={(e) => setNewKategorie(e.target.value)} style={inputStyle}>
              {KATEGORIEN.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: theme?.textMuted || '#94a3b8', marginBottom: '4px', textTransform: 'uppercase' }}>
              RSS-XML-URL*
            </label>
            <input
              required
              type="url"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              placeholder="https://.../rss.xml"
              style={inputStyle}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 'bold', color: theme?.textMuted || '#94a3b8', marginBottom: '4px', textTransform: 'uppercase' }}>
              Fallback-Domain (Optional)
            </label>
            <input
              value={newFallbackDomain}
              onChange={(e) => setNewFallbackDomain(e.target.value)}
              placeholder="https://..."
              style={inputStyle}
            />
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="submit"
              disabled={addingFeed}
              style={{
                ...outlineBtnBase,
                border: `1px solid ${pageAccent}`,
                color: pageAccent,
                width: '100%'
              }}
            >
              <Icon name="check" size={14} />
              <span>{addingFeed ? 'Speichere...' : 'Quelle speichern'}</span>
            </button>
          </div>
        </form>
      )}

      {/* LISTE ALLER FEEDS */}
      {isMonitorExpanded && (
        <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {feeds.map((feed) => {
            const st = getStatusStyle(feed.status, feed.is_active);
            const isBusy = busyFeedId === feed.id;
            return (
              <div
                key={feed.id}
                style={{
                  padding: '10px 14px',
                  borderRadius: '8px',
                  background: theme?.inputBg || '#020617',
                  border: `1px solid ${feed.status === 'error' && feed.is_active ? (theme?.warningBorder || '#f43f5e') : (theme?.border || '#1e293b')}`,
                  borderLeft: `4px solid ${st.color}`,
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
                  gap: '10px',
                  alignItems: 'center'
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '13px', color: theme?.textMain || '#ffffff' }}>{feed.name}</strong>
                    <span
                      style={{
                        fontSize: '10px',
                        padding: '1px 6px',
                        borderRadius: '4px',
                        border: `1px solid ${st.color}`,
                        color: st.color,
                        fontWeight: 'bold'
                      }}
                    >
                      {st.label}
                    </span>
                    <span style={{ fontSize: '11px', color: theme?.textMuted || '#94a3b8' }}>({feed.kategorie})</span>
                  </div>
                  {feed.last_error && (
                    <div style={{ fontSize: '11px', color: theme?.warningBorder || '#f43f5e', marginTop: '3px' }}>
                      Status ({feed.consecutive_failures || 0}x): {feed.last_error}
                    </div>
                  )}
                </div>

                <div>
                  <input
                    type="text"
                    disabled={!isOwnerUser}
                    value={editedUrls[feed.id] ?? feed.url ?? ''}
                    onChange={(e) =>
                      setEditedUrls((prev) => ({
                        ...prev,
                        [feed.id]: e.target.value
                      }))
                    }
                    style={{ ...inputStyle, padding: '7px 10px', fontSize: '11.5px' }}
                  />
                </div>

                {isOwnerUser && (
                  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleSaveAndTestFeed(feed)}
                      style={{
                        ...outlineBtnBase,
                        padding: '6px 10px',
                        fontSize: '11px',
                        border: `1px solid ${pageAccent}`,
                        color: pageAccent
                      }}
                    >
                      <Icon name="check" size={12} />
                      <span>{isBusy ? 'Teste...' : 'URL speichern & testen'}</span>
                    </button>

                    {feed.is_active ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDisableFeed(feed)}
                        style={{
                          ...outlineBtnBase,
                          padding: '6px 10px',
                          fontSize: '11px',
                          border: `1px solid ${theme?.warningBorder || '#f43f5e'}`,
                          color: theme?.warningBorder || '#f43f5e'
                        }}
                      >
                        <span>Abschalten</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleEnableFeed(feed)}
                        style={{
                          ...outlineBtnBase,
                          padding: '6px 10px',
                          fontSize: '11px',
                          border: `1px solid ${theme?.border || '#1e293b'}`,
                          color: theme?.textMain || '#ffffff'
                        }}
                      >
                        <span>Aktivieren</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
