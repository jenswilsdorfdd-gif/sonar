import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';
import { isFullAccessSession } from './config/authRoles';
import { getActiveLegalOperator } from './config/sonarLegalConfig';

// Sicheres HTML-Escaping für das druckfertige Art.-32-DSGVO-Prüfprotokoll
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseJsonArray(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
      return [];
    }
  }
  return [];
}

// Stufe 6.4b: Striktes SONAR-Farbsystem (OK = Blau, Hinweis = Webseiten-Orange, Kritisch = Rot)
function getStatusColors(status, isDarkMode) {
  const norm = String(status || 'ok').toLowerCase();
  if (norm === 'kritisch') {
    return {
      fg: isDarkMode ? '#FCA5A5' : '#DC2626',
      border: isDarkMode ? '#EF4444' : '#DC2626',
      bg: isDarkMode ? 'rgba(239, 68, 68, 0.14)' : '#FEF2F2',
      label: 'KRITISCH'
    };
  }
  if (norm === 'warnung') {
    return {
      fg: isDarkMode ? '#FDBA74' : '#C2410C',
      border: isDarkMode ? '#F97316' : '#C2410C',
      bg: isDarkMode ? 'rgba(249, 115, 22, 0.14)' : '#FFF7ED',
      label: 'HINWEIS'
    };
  }
  return {
    fg: isDarkMode ? '#38BDF8' : '#0F3D6E',
    border: isDarkMode ? '#38BDF8' : '#0F3D6E',
    bg: isDarkMode ? 'rgba(56, 189, 248, 0.12)' : '#EBF4FC',
    label: 'OK'
  };
}

export default function SystemCheckupModal({
  session,
  theme,
  isDarkMode,
  isOpen,
  onClose,
  onLatestStatusChange,
  desktopSplitActive,
  showToast
}) {
  const hasAdminAccess = isFullAccessSession(session);
  const legalOperator = getActiveLegalOperator();

  const [logs, setLogs] = useState([]);
  const [selectedLogId, setSelectedLogId] = useState(null);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [runningCheck, setRunningCheck] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');

  const loadProtocols = useCallback(async () => {
    if (!hasAdminAccess) return;
    setLoadingLogs(true);
    try {
      const { data, error } = await supabase
        .from('system_check_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(25);

      if (!error && Array.isArray(data)) {
        setLogs(data);
        if (data.length > 0) {
          setSelectedLogId((prev) => (prev && data.some((d) => d.id === prev) ? prev : data[0].id));
          if (typeof onLatestStatusChange === 'function') {
            onLatestStatusChange(data[0].overall_status || 'ok');
          }
        }
      }
    } catch (err) {
      console.warn('Hinweis beim Laden der Prüfprotokolle:', err);
    } finally {
      setLoadingLogs(false);
    }
  }, [hasAdminAccess, onLatestStatusChange]);

  useEffect(() => {
    if (!hasAdminAccess) return;
    loadProtocols();

    const channel = supabase
      .channel('sonar_system_check_logs_watch')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'system_check_logs' }, () => {
        loadProtocols();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [hasAdminAccess, loadProtocols]);

  useEffect(() => {
    if (isOpen && hasAdminAccess) loadProtocols();
  }, [isOpen, hasAdminAccess, loadProtocols]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape' && !runningCheck) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, runningCheck, onClose]);

  if (!hasAdminAccess || !isOpen) return null;

  const primaryBlue = isDarkMode ? '#1E4F8A' : '#0F3D6E';
  const accentBlue = isDarkMode ? '#38BDF8' : '#0F3D6E';
  const softBlueBg = isDarkMode ? 'rgba(56, 189, 248, 0.12)' : '#EBF4FC';
  const orangeAccent = isDarkMode ? '#F97316' : '#C2410C';
  const orangeSoftBg = isDarkMode ? 'rgba(249, 115, 22, 0.14)' : '#FFF7ED';
  const orangeBorder = isDarkMode ? 'rgba(249, 115, 22, 0.55)' : '#FDBA74';

  const activeLog = logs.find((l) => l.id === selectedLogId) || logs[0] || null;
  const checksList = parseJsonArray(activeLog?.checks_detail);
  const healedList = parseJsonArray(activeLog?.self_healing_actions);
  const twinCheck = checksList.find((c) => c.key === 'pillar_5_twin_storage' || c.key === 'db_twin_index_preview');
  const remainingTwins = Number(
    twinCheck?.details?.remaining_missing_twins ?? twinCheck?.details?.missing_md_twins ?? 0
  );

  // Einzelner 7-Säulen-System-Check-up (inkl. Deployment-Drift, Hetzner-Relay & bis zu 40 Auto-Heilungen)
  const handleRunSingleCheckup = async () => {
    if (runningCheck) return;
    setRunningCheck(true);
    setBatchProgress('Prüfe 7 System-Säulen (inkl. Deployment-Drift & Hetzner-Relay) & heile offene .md-Zwillinge...');
    try {
      const { data, error } = await supabase.functions.invoke('sonar-system-checkup', {
        body: { heal_twins: true, heal_batch_size: 40, trigger_mode: 'manual' }
      });
      if (error || !data?.success) {
        throw new Error(error?.message || data?.error || 'Check-up fehlgeschlagen');
      }
      await loadProtocols();
      if (data.protocol?.id) setSelectedLogId(data.protocol.id);
      if (typeof showToast === 'function') {
        showToast(
          `Prüfprotokoll ${data.protocol.protocol_number} erstellt (${String(data.protocol.overall_status || '').toUpperCase()}).`,
          data.protocol.overall_status === 'kritisch' ? 'error' : 'success'
        );
      }
    } catch (err) {
      if (typeof showToast === 'function') {
        showToast('Fehler beim System-Check-up: ' + (err.message || err), 'error');
      }
    } finally {
      setRunningCheck(false);
      setBatchProgress('');
    }
  };

  // Mehrstufiger Durchlauf, um alle offenen historischen .md-Zwillinge in einem Rutsch auf 0 zu heilen
  const handleRunFullTwinHeal = async () => {
    if (runningCheck) return;
    setRunningCheck(true);
    let loops = 0;
    let totalHealed = 0;
    let lastProto = null;

    try {
      while (loops < 10) {
        loops += 1;
        setBatchProgress(`Auto-Heal Durchlauf ${loops} läuft (bisher ${totalHealed} .md-Zwillinge geheilt)...`);
        const { data, error } = await supabase.functions.invoke('sonar-system-checkup', {
          body: { heal_twins: true, heal_batch_size: 40, trigger_mode: 'manual_full_heal' }
        });
        if (error || !data?.success) {
          throw new Error(error?.message || data?.error || 'Auto-Heal abgebrochen');
        }
        lastProto = data.protocol;
        const healedNow = Number(lastProto?.auto_healed_count || 0);
        totalHealed += healedNow;

        const p5 = parseJsonArray(lastProto?.checks_detail).find((c) => c.key === 'pillar_5_twin_storage');
        const rem = Number(p5?.details?.remaining_missing_twins ?? 0);
        if (rem === 0 || healedNow === 0) break;
      }

      await loadProtocols();
      if (lastProto?.id) setSelectedLogId(lastProto.id);
      if (typeof showToast === 'function') {
        showToast(`Twin-Storage Komplett-Heilung abgeschlossen (${totalHealed} .md-Zwillinge synchronisiert).`, 'success');
      }
    } catch (err) {
      if (typeof showToast === 'function') {
        showToast('Fehler bei der Komplett-Heilung: ' + (err.message || err), 'error');
      }
    } finally {
      setRunningCheck(false);
      setBatchProgress('');
    }
  };

  // Markdown-Download eines Prüfprotokolls
  const handleDownloadMarkdown = (logRow) => {
    if (!logRow) return;
    const dt = new Date(logRow.created_at).toLocaleString('de-DE');
    const cRows = parseJsonArray(logRow.checks_detail);
    const hRows = parseJsonArray(logRow.self_healing_actions);

    const md = [
      `# FUNKTIONSKONTROLL- & WIRKSAMKEITS-PRÜFPROTOKOLL (${logRow.protocol_number})`,
      `- **Rechtsgrundlage:** ${logRow.legal_basis || 'Art. 32 Abs. 1 lit. d DSGVO'}`,
      `- **Systembetreiber:** ${legalOperator.companyName}`,
      `- **Prüfzeitpunkt:** ${dt}`,
      `- **Auslöser:** ${logRow.trigger_mode} (${logRow.triggered_by_email || 'System'})`,
      `- **Gesamtergebnis:** ${String(logRow.overall_status || '').toUpperCase()} (${logRow.passed_checks}/${logRow.total_checks} OK, ${logRow.warning_checks} Hinweise, ${logRow.failed_checks} Kritisch, Dauer: ${logRow.duration_ms} ms)`,
      `- **Automatisch geheilte Einträge:** ${logRow.auto_healed_count || 0}`,
      '',
      '## Einzelprüfung der 7 System-Säulen',
      ...cRows.map(
        (c) =>
          `- **[${String(c.status || '').toUpperCase()}] ${c.category || ''} – ${c.title || ''}** (${c.latency_ms ?? '-'} ms): ${c.message || ''}${c.repair_hint ? `\n  - *Reparatur-Hinweis:* ${c.repair_hint}` : ''}`
      ),
      ...(hRows.length > 0
        ? [
            '',
            `## Durchgeführte Selbstheilungen (${hRows.length})`,
            ...hRows.map((h) => `- \`${h.file}\` (Akte: ${h.akte || '-'}, Modus: ${h.mode || '-'})`)
          ]
        : [])
    ].join('\n');

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PRUEFPROTOKOLL_${logRow.protocol_number}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Druckfertige A4-Ansicht (PDF-Druck nach Art. 32 Abs. 1 lit. d DSGVO)
  const handlePrintProtocol = (logRow) => {
    if (!logRow) return;
    const dt = new Date(logRow.created_at).toLocaleString('de-DE');
    const cRows = parseJsonArray(logRow.checks_detail);
    const win = window.open('', '_blank', 'width=920,height=780');
    if (!win) return;

    const rowsHtml = cRows
      .map(
        (c) => `<tr>
          <td><strong>${escapeHtml(c.category || '-')}</strong><br/>${escapeHtml(c.title || '-')}</td>
          <td><strong>${escapeHtml(String(c.status || '').toUpperCase())}</strong></td>
          <td>${escapeHtml(c.latency_ms != null ? `${c.latency_ms} ms` : '-')}</td>
          <td>${escapeHtml(c.message || '')}${c.repair_hint ? `<br/><em>Hinweis: ${escapeHtml(c.repair_hint)}</em>` : ''}</td>
        </tr>`
      )
      .join('');

    win.document.write(`<!doctype html><html lang="de"><head><meta charset="utf-8"/>
      <title>Prüfprotokoll ${escapeHtml(logRow.protocol_number)}</title>
      <style>
        body { font-family: Arial, sans-serif; color: #0B1329; padding: 28px; font-size: 12.5px; line-height: 1.5; }
        h1 { font-size: 18px; margin: 0 0 4px 0; }
        .meta { background: #F4F3EE; border: 1px solid #CBD5E1; padding: 12px 14px; border-radius: 6px; margin: 14px 0 18px 0; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; }
        th, td { border: 1px solid #CBD5E1; padding: 8px 10px; text-align: left; vertical-align: top; }
        th { background: #EBF4FC; color: #0F3D6E; font-size: 11.5px; text-transform: uppercase; }
        .sig { margin-top: 42px; display: flex; justify-content: space-between; gap: 40px; }
        .sig div { flex: 1; border-top: 1px solid #0F3D6E; padding-top: 6px; font-size: 11.5px; }
      </style></head><body>
      <h1>Technisches Funktionskontroll- &amp; TOM-Wirksamkeitsprotokoll (7 Säulen)</h1>
      <div>Gemäß Art. 32 Abs. 1 lit. d DSGVO • ${escapeHtml(legalOperator.companyName)}</div>
      <div class="meta">
        <strong>Protokoll-Nr.:</strong> ${escapeHtml(logRow.protocol_number)} &nbsp;|&nbsp;
        <strong>Zeitpunkt:</strong> ${escapeHtml(dt)} &nbsp;|&nbsp;
        <strong>Dauer:</strong> ${escapeHtml(logRow.duration_ms)} ms<br/>
        <strong>Auslöser:</strong> ${escapeHtml(logRow.trigger_mode)} (${escapeHtml(logRow.triggered_by_email || 'System')})<br/>
        <strong>Gesamtbefund:</strong> ${escapeHtml(logRow.summary_text)}
      </div>
      <table><thead><tr><th>Prüfbereich</th><th>Status</th><th>Latenz</th><th>Feststellung / Nachweis</th></tr></thead>
      <tbody>${rowsHtml}</tbody></table>
      <div class="sig">
        <div>Ort, Datum (${escapeHtml(new Date().toLocaleDateString('de-DE'))})</div>
        <div>Geprüft / Freigegeben (Systemadministration / Geschäftsführung)</div>
      </div>
      <script>window.onload = function(){ window.print(); };</script>
      </body></html>`);
    win.document.close();
  };

  return (
    <div
      data-sonar-modal-root="true"
      role="dialog"
      aria-modal="true"
      aria-label="System-Check-up und Funktionskontroll-Protokolle"
      onClick={(e) => {
        if (e.target === e.currentTarget && !runningCheck) onClose();
      }}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: desktopSplitActive ? '66.666%' : '100%',
        height: '100vh',
        background: 'rgba(11, 19, 41, 0.68)',
        zIndex: 10070,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        boxSizing: 'border-box'
      }}
    >
      <style>{`
        .scm-split-body { display: flex; flex-wrap: nowrap; flex: 1; min-height: 0; overflow: hidden; }
        .scm-left-col { flex: 0 0 295px; max-width: 310px; min-width: 0; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 8px; box-sizing: border-box; }
        .scm-right-col { flex: 1 1 0%; min-width: 0; overflow-y: auto; overflow-wrap: anywhere; padding: 16px 20px; display: flex; flex-direction: column; gap: 12px; box-sizing: border-box; }
        @media (max-width: 720px) {
          .scm-split-body { flex-direction: column; overflow-y: auto; }
          .scm-left-col { flex: 0 0 auto; max-width: 100%; max-height: 195px; border-right: none !important; border-bottom: 1px solid rgba(148,163,184,0.25); }
          .scm-right-col { flex: 1 0 auto; overflow-y: visible; }
        }
      `}</style>

      <div
        style={{
          background: theme.cardBg,
          color: theme.textMain,
          border: `1.5px solid ${accentBlue}`,
          borderRadius: '14px',
          width: '100%',
          maxWidth: '1020px',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: isDarkMode ? '0 24px 60px rgba(0,0,0,0.55)' : '0 20px 50px rgba(11,19,41,0.22)'
        }}
      >
        {/* HEADER */}
        <div
          style={{
            padding: '16px 20px',
            borderBottom: `1px solid ${theme.border}`,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Icon name="shield" size={22} style={{ color: accentBlue }} />
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontWeight: 800, fontSize: '15.5px', color: theme.textMain }}>
                SYSTEM-CHECK-UP &amp; PRÜFPROTOKOLLE (ART. 32 DSGVO)
              </div>
              <div style={{ fontSize: '12px', color: theme.textMuted }}>
                7-Säulen-Live-Kontrolle, Mandanten-Isolation, Deployment-Drift &amp; Selbstheilung
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={runningCheck}
              onClick={handleRunSingleCheckup}
              style={{
                background: primaryBlue,
                color: '#FFFFFF',
                border: `1px solid ${primaryBlue}`,
                borderRadius: '8px',
                padding: '8px 14px',
                fontWeight: 800,
                fontSize: '12.5px',
                cursor: runningCheck ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px'
              }}
            >
              <Icon name="signal" size={14} />
              <span>{runningCheck ? 'Prüfung läuft...' : 'Jetzt 7-Säulen-Check starten'}</span>
            </button>

            <button
              type="button"
              disabled={runningCheck}
              onClick={onClose}
              style={{
                background: theme.cardBg,
                color: theme.textMain,
                border: `1px solid ${theme.border}`,
                borderRadius: '8px',
                padding: '8px 12px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '12.5px'
              }}
            >
              Schließen
            </button>
          </div>
        </div>

        {batchProgress && (
          <div
            style={{
              padding: '10px 20px',
              background: orangeSoftBg,
              borderBottom: `1px solid ${orangeBorder}`,
              color: orangeAccent,
              fontSize: '12.5px',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              textAlign: 'left'
            }}
          >
            <Icon name="signal" size={14} style={{ flexShrink: 0 }} />
            <span>{batchProgress}</span>
          </div>
        )}

        {/* BODY: STABILES 2-SPALTEN-LAYOUT OHNE UNGEWOLLTEN FLEX-UMBRUCH */}
        <div className="scm-split-body">
          {/* LINKS: PROTOKOLL-HISTORIE */}
          <div className="scm-left-col" style={{ borderRight: `1px solid ${theme.border}` }}>
            <div style={{ fontSize: '11.5px', fontWeight: 800, color: theme.textMuted, textTransform: 'uppercase', textAlign: 'left' }}>
              Gespeicherte Prüfprotokolle ({logs.length})
            </div>

            {loadingLogs && logs.length === 0 && (
              <div style={{ fontSize: '12.5px', color: theme.textMuted }}>Lade Protokolle...</div>
            )}

            {logs.map((log) => {
              const badge = getStatusColors(log.overall_status, isDarkMode);
              const isSel = activeLog?.id === log.id;
              return (
                <button
                  key={log.id}
                  type="button"
                  onClick={() => setSelectedLogId(log.id)}
                  style={{
                    textAlign: 'left',
                    background: isSel ? badge.bg : theme.inputBg,
                    border: `1.5px solid ${isSel ? badge.border : theme.border}`,
                    borderRadius: '8px',
                    padding: '9px 11px',
                    cursor: 'pointer',
                    color: theme.textMain,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                    flexShrink: 0
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontFamily: 'monospace', fontSize: '11.5px', fontWeight: 800 }}>
                      {log.protocol_number}
                    </span>
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 800,
                        padding: '1px 7px',
                        borderRadius: '999px',
                        border: `1px solid ${badge.border}`,
                        color: badge.fg
                      }}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <div style={{ fontSize: '11px', color: theme.textMuted }}>
                    {new Date(log.created_at).toLocaleString('de-DE')} • {log.duration_ms} ms
                  </div>
                </button>
              );
            })}
          </div>

          {/* RECHTS: DETAILANSICHT DES GEWÄHLTEN PROTOKOLLS */}
          <div className="scm-right-col">
            {!activeLog ? (
              <div style={{ fontSize: '13px', color: theme.textMuted }}>
                Noch kein Prüfprotokoll ausgewählt. Starte oben rechts den 7-Säulen-Check.
              </div>
            ) : (
              <>
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: '10px',
                    background: theme.inputBg,
                    border: `1px solid ${theme.border}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '10px'
                  }}
                >
                  <div style={{ textAlign: 'left', flex: '1 1 280px', minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: '13.5px', color: theme.textMain }}>{activeLog.summary_text}</div>
                    <div style={{ fontSize: '11.5px', color: theme.textMuted, marginTop: '3px' }}>
                      Protokoll: <strong>{activeLog.protocol_number}</strong> • Auslöser:{' '}
                      {activeLog.triggered_by_email || activeLog.trigger_mode}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => handlePrintProtocol(activeLog)}
                      style={{
                        background: theme.cardBg,
                        color: accentBlue,
                        border: `1px solid ${accentBlue}`,
                        borderRadius: '7px',
                        padding: '6px 11px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                    >
                      <Icon name="file" size={13} />
                      <span>Drucken / PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadMarkdown(activeLog)}
                      style={{
                        background: theme.cardBg,
                        color: theme.textMain,
                        border: `1px solid ${theme.border}`,
                        borderRadius: '7px',
                        padding: '6px 11px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                    >
                      <Icon name="folder" size={13} />
                      <span>.md Export</span>
                    </button>
                  </div>
                </div>

                {remainingTwins > 0 && (
                  <div
                    style={{
                      padding: '11px 14px',
                      borderRadius: '9px',
                      background: orangeSoftBg,
                      border: `1px solid ${orangeBorder}`,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '10px',
                      textAlign: 'left'
                    }}
                  >
                    <div style={{ fontSize: '12.5px', color: theme.textMain }}>
                      <strong style={{ color: orangeAccent }}>Selbstheilung bereit:</strong> Noch{' '}
                      <strong>{remainingTwins}</strong> historische PDF-Einträge ohne <code>.md</code>-Indexzwilling gefunden.
                    </div>
                    <button
                      type="button"
                      disabled={runningCheck}
                      onClick={handleRunFullTwinHeal}
                      style={{
                        background: orangeAccent,
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '7px',
                        padding: '7px 12px',
                        fontSize: '12px',
                        fontWeight: 800,
                        cursor: runningCheck ? 'wait' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                    >
                      <Icon name="settings" size={13} />
                      <span>Alle restlichen .md-Zwillinge jetzt durchheilen</span>
                    </button>
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {checksList.map((chk, idx) => {
                    const st = getStatusColors(chk.status, isDarkMode);
                    return (
                      <div
                        key={chk.key || idx}
                        style={{
                          padding: '11px 14px',
                          borderRadius: '9px',
                          background: theme.inputBg,
                          borderLeft: `4px solid ${st.border}`,
                          borderTop: `1px solid ${theme.border}`,
                          borderRight: `1px solid ${theme.border}`,
                          borderBottom: `1px solid ${theme.border}`,
                          textAlign: 'left'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '13px', color: theme.textMain }}>
                            {chk.category} — {chk.title}
                          </strong>
                          <span style={{ fontSize: '11.5px', fontWeight: 800, color: st.fg }}>
                            {st.label} {chk.latency_ms != null ? `(${chk.latency_ms} ms)` : ''}
                          </span>
                        </div>
                        <div style={{ fontSize: '12.5px', color: theme.textMuted, marginTop: '4px' }}>
                          {chk.message}
                        </div>
                        {chk.repair_hint && (
                          <div
                            style={{
                              fontSize: '11.5px',
                              color: st.fg,
                              marginTop: '6px',
                              paddingTop: '5px',
                              borderTop: `1px dashed ${theme.border}`
                            }}
                          >
                            <strong>Hinweis:</strong> {chk.repair_hint}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {healedList.length > 0 && (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      background: softBlueBg,
                      border: `1px solid ${accentBlue}`,
                      fontSize: '12px',
                      color: theme.textMain,
                      textAlign: 'left',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      flexWrap: 'wrap'
                    }}
                  >
                    <Icon name="check" size={14} style={{ color: accentBlue, flexShrink: 0 }} />
                    <span>
                      <strong>Automatisch geheilte .md-Zwillinge in diesem Lauf ({healedList.length}):</strong>{' '}
                      {healedList
                        .slice(0, 8)
                        .map((h) => h.file)
                        .join(', ')}
                      {healedList.length > 8 ? ` (+${healedList.length - 8} weitere)` : ''}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
