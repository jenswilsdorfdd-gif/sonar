// src/LocalScannerBridge.jsx
// Stufe 6.3 (Spur A + Spur B):
// - Spur A: Mandantenisolierte 1-Knopf-Ordner-Watcher-Brücke (File System Access API, ohne Installation)
//   + kompakter In-App-Scanner-Leitfaden (ScanSnap Home & Standard-Scanner) inkl. Scan-to-Mail-Fallback.
// - Spur B: Mandantenisolierter Scanner-Token (SHA-256) + 1-Klick-Download der scan_config.json
//   für die lokale SONAR Python-ScanSuite / AutoConvert.py (ohne SERVICE_ROLE_KEY) – nur für hasFullAccess.

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Icon from './Icon';
import { supabase } from './supabaseClient';

const POLL_INTERVAL_MS = 3500;
const ARCHIVE_SUBFOLDER = 'SONAR_Erledigt';
const DEFAULT_WATCH_FOLDER = 'C:\\Sonar-Scan';

function buildFileSignature(name, file) {
  return `${name}::${file.size}::${file.lastModified}`;
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTimeDe(iso) {
  if (!iso) return 'noch nicht verwendet';
  try {
    return new Intl.DateTimeFormat('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function joinWinPath(basePath, subFolder) {
  const cleaned = String(basePath || DEFAULT_WATCH_FOLDER).trim().replace(/[\\/]+$/, '');
  const sep = cleaned.includes('/') && !cleaned.includes('\\') ? '/' : '\\';
  return `${cleaned}${sep}${subFolder}`;
}

export default function LocalScannerBridge({
  theme,
  btnTextColor,
  isBusy = false,
  hasActiveFormPayload = false,
  hasFullAccess = false,
  onDetectedFile,
  showToast
}) {
  const isFsApiSupported =
    typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

  // --- SPUR A: BROWSER-ORDNER-WATCHER ---
  const [dirHandle, setDirHandle] = useState(null);
  const [folderName, setFolderName] = useState('');
  const [canMoveFiles, setCanMoveFiles] = useState(false);
  const [autoArchive, setAutoArchive] = useState(true);
  const [isWatching, setIsWatching] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [importedCount, setImportedCount] = useState(0);
  const [pendingQueue, setPendingQueue] = useState([]);
  const [processingEntryName, setProcessingEntryName] = useState(null);

  // --- SPUR B: MANDANTENISOLIERTER SCANNER-TOKEN & scan_config.json ---
  const [showSuiteConfig, setShowSuiteConfig] = useState(false);
  const [tokenStatus, setTokenStatus] = useState(null);
  const [tokenLoading, setTokenLoading] = useState(false);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [freshPlainToken, setFreshPlainToken] = useState('');
  const [suiteWatchFolder, setSuiteWatchFolder] = useState(DEFAULT_WATCH_FOLDER);

  // Refs für stabilen Polling-Takt ohne Race-Conditions
  const processedKeysRef = useRef(new Set());
  const stabilityMapRef = useRef(new Map());
  const isPollingRef = useRef(false);
  const isIngestingRef = useRef(false);
  const busyRef = useRef(isBusy);
  const formOccupiedRef = useRef(hasActiveFormPayload);
  const autoArchiveRef = useRef(autoArchive);
  const canMoveRef = useRef(canMoveFiles);

  useEffect(() => {
    busyRef.current = isBusy;
  }, [isBusy]);

  useEffect(() => {
    formOccupiedRef.current = hasActiveFormPayload;
  }, [hasActiveFormPayload]);

  useEffect(() => {
    autoArchiveRef.current = autoArchive;
  }, [autoArchive]);

  useEffect(() => {
    canMoveRef.current = canMoveFiles;
  }, [canMoveFiles]);

  // Lädt den aktuellen Scanner-Token-Status (Spur B), sobald das Panel aufgeklappt wird (nur hasFullAccess)
  const loadScannerTokenStatus = useCallback(async () => {
    setTokenLoading(true);
    try {
      const { data, error } = await supabase.rpc('get_my_scanner_token_status');
      if (error) throw error;
      setTokenStatus(data || { has_active_token: false });
    } catch (err) {
      console.warn('LocalScannerBridge: Token-Status konnte nicht geladen werden:', err);
      setTokenStatus({ has_active_token: false });
    } finally {
      setTokenLoading(false);
    }
  }, []);

  useEffect(() => {
    if (hasFullAccess && showSuiteConfig) {
      loadScannerTokenStatus();
    }
  }, [hasFullAccess, showSuiteConfig, loadScannerTokenStatus]);

  const buildScanConfigObject = useCallback(
    (plainTokenValue) => {
      const baseFolder = String(suiteWatchFolder || DEFAULT_WATCH_FOLDER).trim() || DEFAULT_WATCH_FOLDER;
      const supabaseUrl = String(
        import.meta.env.VITE_SUPABASE_URL || 'https://loyzfkxkuyypgteskxkm.supabase.co'
      )
        .trim()
        .replace(/\/+$/, '');

      return {
        watch_folder: baseFolder,
        live_ablage_folder: joinWinPath(baseFolder, 'Ablage'),
        prueftisch_folder: joinWinPath(baseFolder, 'Prueftisch'),
        error_folder: joinWinPath(baseFolder, 'Fehler'),
        pdftotext_path: 'pdftotext.exe',
        ingest_url: `${supabaseUrl}/functions/v1/sonar-scan-ingest`,
        scanner_token: plainTokenValue,
        run_ai_triage: true
      };
    },
    [suiteWatchFolder]
  );

  const triggerJsonDownload = useCallback((configObj) => {
    const jsonStr = JSON.stringify(configObj, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'scan_config.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const handleCreateAndDownloadConfig = async () => {
    if (tokenBusy) return;
    if (tokenStatus?.has_active_token) {
      const confirmRotate = window.confirm(
        'Für dein Konto existiert bereits ein aktiver Scanner-Token.\n\n' +
          'Wenn du einen neuen Token erzeugst, wird der bisherige sofort ungültig und du musst die neue scan_config.json lokal speichern.\n\n' +
          'Neuen Scanner-Token erzeugen und scan_config.json herunterladen?'
      );
      if (!confirmRotate) return;
    }

    setTokenBusy(true);
    try {
      const { data, error } = await supabase.rpc('create_my_scanner_token', {
        p_label: 'Lokale SONAR ScanSuite'
      });
      if (error || !data?.token) {
        throw new Error(error?.message || 'Scanner-Token konnte nicht erzeugt werden.');
      }

      const plainToken = String(data.token);
      setFreshPlainToken(plainToken);

      const cfg = buildScanConfigObject(plainToken);
      triggerJsonDownload(cfg);

      await loadScannerTokenStatus();

      if (typeof showToast === 'function') {
        showToast(
          'Mandantenisolierter Scanner-Token erzeugt & scan_config.json heruntergeladen!',
          'success'
        );
      }
    } catch (err) {
      console.error('LocalScannerBridge Token-Erzeugung fehlgeschlagen:', err);
      if (typeof showToast === 'function') {
        showToast('Scanner-Token Fehler: ' + (err?.message || err), 'error');
      }
    } finally {
      setTokenBusy(false);
    }
  };

  const handleRevokeScannerToken = async () => {
    if (tokenBusy) return;
    const ok = window.confirm(
      'Möchtest du deinen aktiven Scanner-Token sofort widerrufen?\n\n' +
        'Lokale Scanner-Skripte mit der bisherigen scan_config.json können ab sofort keine Dokumente mehr einliefern.'
    );
    if (!ok) return;

    setTokenBusy(true);
    try {
      const { error } = await supabase.rpc('revoke_my_scanner_token');
      if (error) throw error;
      setFreshPlainToken('');
      await loadScannerTokenStatus();
      if (typeof showToast === 'function') {
        showToast('Scanner-Token wurde sofort widerrufen.', 'success');
      }
    } catch (err) {
      console.error('LocalScannerBridge Token-Widerruf fehlgeschlagen:', err);
      if (typeof showToast === 'function') {
        showToast('Widerruf fehlgeschlagen: ' + (err?.message || err), 'error');
      }
    } finally {
      setTokenBusy(false);
    }
  };

  // Verschiebt eine erfolgreich übernommene PDF optional in den Unterordner SONAR_Erledigt
  const archiveProcessedFile = useCallback(async (handle, entryName, file) => {
    if (!handle || !autoArchiveRef.current || !canMoveRef.current) return false;
    try {
      const doneDir = await handle.getDirectoryHandle(ARCHIVE_SUBFOLDER, { create: true });

      // Kollisionssicheren Dateinamen im Zielordner bestimmen
      let targetName = entryName;
      try {
        await doneDir.getFileHandle(targetName);
        const dotIdx = entryName.lastIndexOf('.');
        const stem = dotIdx > 0 ? entryName.slice(0, dotIdx) : entryName;
        const ext = dotIdx > 0 ? entryName.slice(dotIdx) : '.pdf';
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        targetName = `${stem}_${stamp}${ext}`;
      } catch (_notExists) {
        // Zieldatei existiert noch nicht -> Originalname nutzbar
      }

      const targetHandle = await doneDir.getFileHandle(targetName, { create: true });
      const writable = await targetHandle.createWritable();
      await writable.write(file);
      await writable.close();

      await handle.removeEntry(entryName);
      return true;
    } catch (err) {
      console.warn('LocalScannerBridge: Archivierung in SONAR_Erledigt übersprungen:', err);
      return false;
    }
  }, []);

  // Übergibt eine einzelne PDF-Datei sicher an die bestehende KI-Web-Scanner-Pipeline
  const ingestEntry = useCallback(
    async (entryItem) => {
      if (!entryItem || !dirHandle || isIngestingRef.current || busyRef.current) return;
      if (typeof onDetectedFile !== 'function') return;

      isIngestingRef.current = true;
      setProcessingEntryName(entryItem.name);
      setStatusText(`Übernehme „${entryItem.name}“ in die KI-Triage...`);

      try {
        const freshFile = await entryItem.fileHandle.getFile();
        const sig = buildFileSignature(entryItem.name, freshFile);
        processedKeysRef.current.add(sig);
        stabilityMapRef.current.delete(entryItem.name);

        // Aus der Warteschlange entfernen, bevor die Pipeline startet
        setPendingQueue((prev) => prev.filter((item) => item.name !== entryItem.name));

        await onDetectedFile(freshFile);

        const moved = await archiveProcessedFile(dirHandle, entryItem.name, freshFile);
        setImportedCount((prev) => prev + 1);
        setStatusText(
          moved
            ? `Zuletzt übernommen: „${entryItem.name}“ (nach ${ARCHIVE_SUBFOLDER} verschoben)`
            : `Zuletzt übernommen: „${entryItem.name}“`
        );
      } catch (err) {
        console.error('LocalScannerBridge Ingest-Fehler:', err);
        setStatusText(`Fehler bei „${entryItem.name}“: ${err?.message || err}`);
        if (typeof showToast === 'function') {
          showToast(
            `Lokaler Scan „${entryItem.name}“ konnte nicht übernommen werden: ${err?.message || err}`,
            'error'
          );
        }
      } finally {
        setProcessingEntryName(null);
        isIngestingRef.current = false;
      }
    },
    [dirHandle, onDetectedFile, archiveProcessedFile, showToast]
  );

  // Scannt den verbundenen Ordner auf neue, vollständig geschriebene PDF-Dateien
  const scanFolderOnce = useCallback(
    async (handleToScan, { initialConnect = false, forceManualCheck = false } = {}) => {
      const activeHandle = handleToScan || dirHandle;
      if (!activeHandle || isPollingRef.current) return;

      isPollingRef.current = true;
      try {
        const seenNames = new Set();
        const readyEntries = [];

        for await (const [name, entry] of activeHandle.entries()) {
          if (entry.kind !== 'file') continue;
          if (!name.toLowerCase().endsWith('.pdf')) continue;
          if (name.startsWith('.') || name.startsWith('~')) continue;

          seenNames.add(name);

          let file;
          try {
            file = await entry.getFile();
          } catch (_readErr) {
            // Datei wird vermutlich noch vom Scanner beschrieben
            continue;
          }

          if (!file || file.size <= 0) continue;

          const sig = buildFileSignature(name, file);
          if (processedKeysRef.current.has(sig)) continue;

          if (initialConnect) {
            // Bereits beim Verbinden vorhandene PDFs werden nicht blind abgeschossen,
            // sondern direkt als prüfbereite Warteschlange angeboten.
            readyEntries.push({
              name,
              size: file.size,
              lastModified: file.lastModified,
              signature: sig,
              fileHandle: entry,
              isPreExisting: true
            });
            continue;
          }

          // Debounce / Stabilitätsprüfung für mehrseitige ScanSnap-Scans:
          // Datei gilt erst als fertig, wenn Größe & Zeitstempel zwischen 2 Ticks unverändert sind.
          const prevSnap = stabilityMapRef.current.get(name);
          if (
            !forceManualCheck &&
            (!prevSnap || prevSnap.size !== file.size || prevSnap.lastModified !== file.lastModified)
          ) {
            stabilityMapRef.current.set(name, {
              size: file.size,
              lastModified: file.lastModified
            });
            continue;
          }

          readyEntries.push({
            name,
            size: file.size,
            lastModified: file.lastModified,
            signature: sig,
            fileHandle: entry,
            isPreExisting: false
          });
        }

        // Gelöschte Dateien aus dem Debounce-Speicher bereinigen
        for (const cachedName of Array.from(stabilityMapRef.current.keys())) {
          if (!seenNames.has(cachedName)) {
            stabilityMapRef.current.delete(cachedName);
          }
        }

        if (readyEntries.length === 0) {
          if (forceManualCheck) {
            setStatusText('Ordner geprüft – keine neuen PDFs gefunden.');
          }
          return;
        }

        // Nach ältestem Scan zuerst sortieren (FIFO)
        readyEntries.sort((a, b) => a.lastModified - b.lastModified);

        if (initialConnect) {
          setPendingQueue(readyEntries);
          setStatusText(
            `${readyEntries.length} vorhandene PDF(s) im Ordner erkannt – per Klick übernehmbar.`
          );
          return;
        }

        // Wenn Maske frei und kein Scan aktiv: ersten neuen Scan direkt vollautomatisch starten
        const firstNew = readyEntries[0];
        if (!busyRef.current && !isIngestingRef.current && !formOccupiedRef.current) {
          const rest = readyEntries.slice(1);
          if (rest.length > 0) {
            setPendingQueue((prev) => {
              const existingNames = new Set(prev.map((p) => p.name));
              const merged = [...prev];
              rest.forEach((item) => {
                if (!existingNames.has(item.name)) merged.push(item);
              });
              return merged;
            });
          }
          await ingestEntry(firstNew);
        } else {
          // Akten-Maske ist gerade geöffnet -> nichts überschreiben, sauber in Warteschlange stellen
          setPendingQueue((prev) => {
            const byName = new Map(prev.map((p) => [p.name, p]));
            readyEntries.forEach((item) => byName.set(item.name, item));
            return Array.from(byName.values()).sort((a, b) => a.lastModified - b.lastModified);
          });
          setStatusText(
            `Neuer Scan erkannt (${readyEntries.length} bereit) – wartet, bis die Akten-Maske frei ist.`
          );
        }
      } catch (err) {
        console.warn('LocalScannerBridge Polling-Hinweis:', err);
        if (err?.name === 'NotAllowedError') {
          setIsWatching(false);
          setStatusText('Ordner-Freigabe abgelaufen – bitte Ordner kurz neu verbinden.');
        }
      } finally {
        isPollingRef.current = false;
      }
    },
    [dirHandle, ingestEntry]
  );

  // Automatischer Hintergrund-Takt, solange der Ordner verbunden & aktiv ist
  useEffect(() => {
    if (!dirHandle || !isWatching) return;
    const timer = window.setInterval(() => {
      scanFolderOnce(dirHandle, { initialConnect: false, forceManualCheck: false });
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [dirHandle, isWatching, scanFolderOnce]);

  // 1-Knopf-Verbindung zum lokalen Scanner-Ordner
  const handleConnectFolder = async () => {
    if (!isFsApiSupported) {
      setShowGuide(true);
      if (typeof showToast === 'function') {
        showToast(
          'Direkte Ordner-Überwachung wird in Chrome und Edge unterstützt. Nutze alternativ Scan-to-Mail oder den PDF-Upload.',
          'warning'
        );
      }
      return;
    }

    try {
      let handle = null;
      let writeAllowed = false;

      try {
        handle = await window.showDirectoryPicker({
          id: 'sonar-scan-inbox',
          mode: 'readwrite'
        });
        writeAllowed = true;
      } catch (rwErr) {
        if (rwErr?.name === 'AbortError') return;
        // Fallback auf reinen Lesezugriff, falls Schreibrechte nicht gewährt wurden
        handle = await window.showDirectoryPicker({
          id: 'sonar-scan-inbox',
          mode: 'read'
        });
        writeAllowed = false;
      }

      if (!handle) return;

      processedKeysRef.current = new Set();
      stabilityMapRef.current = new Map();
      setPendingQueue([]);
      setDirHandle(handle);
      setFolderName(handle.name || 'Scan-Ordner');
      setCanMoveFiles(writeAllowed);
      setIsWatching(true);
      setStatusText(`Verbunden mit „${handle.name}“ – warte auf neue Scans...`);

      if (typeof showToast === 'function') {
        showToast(
          `Lokaler Scan-Ordner „${handle.name}“ verbunden! Neue PDF-Scans landen jetzt automatisch im Cockpit.`,
          'success'
        );
      }

      await scanFolderOnce(handle, { initialConnect: true, forceManualCheck: false });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.error('LocalScannerBridge Verbindungsfehler:', err);
      if (typeof showToast === 'function') {
        showToast('Ordner konnte nicht verbunden werden: ' + (err?.message || err), 'error');
      }
    }
  };

  const handleDisconnect = () => {
    setIsWatching(false);
    setDirHandle(null);
    setFolderName('');
    setPendingQueue([]);
    setStatusText('');
    processedKeysRef.current = new Set();
    stabilityMapRef.current = new Map();
  };

  const handleSkipPending = (entryName) => {
    const target = pendingQueue.find((p) => p.name === entryName);
    if (target?.signature) {
      processedKeysRef.current.add(target.signature);
    }
    setPendingQueue((prev) => prev.filter((p) => p.name !== entryName));
  };

  return (
    <div
      style={{
        marginTop: '4px',
        padding: '10px 12px',
        borderRadius: '8px',
        background: theme.hintBg,
        border: `1px solid ${dirHandle && isWatching ? '#10b981' : theme.border}`,
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}
    >
      {/* Kopfzeile: 1-Knopf-Trigger + Status + Leitfaden-/ScanSuite-Toggles */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '8px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {!dirHandle ? (
            <button
              type="button"
              onClick={handleConnectFolder}
              disabled={isBusy}
              style={{
                background: 'transparent',
                color: theme.accent,
                border: `1px solid ${theme.accent}`,
                borderRadius: '6px',
                padding: '6px 12px',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: isBusy ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
              title="Wähle deinen lokalen Scan-Ordner (z. B. ScanSnap) – neue PDFs werden automatisch eingelesen"
            >
              <Icon name="folder" size={14} />
              <span>Lokalen Scanner / Ordner verbinden</span>
            </button>
          ) : (
            <>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px 10px',
                  borderRadius: '999px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  background: isWatching ? 'rgba(16, 185, 129, 0.16)' : 'rgba(245, 158, 11, 0.16)',
                  color: isWatching ? '#10b981' : '#f59e0b',
                  border: `1px solid ${isWatching ? 'rgba(16, 185, 129, 0.45)' : 'rgba(245, 158, 11, 0.45)'}`
                }}
              >
                <span>{isWatching ? '● Scanner aktiv' : '⏸ Scanner pausiert'}</span>
                <span style={{ opacity: 0.9 }}>· Ordner: {folderName}</span>
                {importedCount > 0 && <span>· {importedCount} übernommen</span>}
              </span>

              <button
                type="button"
                disabled={isBusy || Boolean(processingEntryName)}
                onClick={() =>
                  scanFolderOnce(dirHandle, { initialConnect: false, forceManualCheck: true })
                }
                style={{
                  background: 'transparent',
                  color: theme.textMain,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '6px',
                  padding: '4px 9px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Jetzt prüfen
              </button>

              <button
                type="button"
                onClick={() => setIsWatching((prev) => !prev)}
                style={{
                  background: 'transparent',
                  color: theme.textMuted,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '6px',
                  padding: '4px 9px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                {isWatching ? 'Pause' : 'Fortsetzen'}
              </button>

              <button
                type="button"
                onClick={handleDisconnect}
                style={{
                  background: 'transparent',
                  color: theme.textMuted,
                  border: `1px solid ${theme.border}`,
                  borderRadius: '6px',
                  padding: '4px 9px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Trennen
              </button>
            </>
          )}

          {!dirHandle && (
            <span style={{ fontSize: '11.5px', color: theme.textMuted }}>
              {isFsApiSupported
                ? '1-Knopf-Scannen direkt im Browser (Chrome / Edge) – ohne Software-Installation.'
                : 'Direkt-Ordner benötigt Chrome oder Edge. Tipp: Scan-to-Mail im Leitfaden nutzen.'}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {hasFullAccess && (
            <button
              type="button"
              onClick={() => setShowSuiteConfig((prev) => !prev)}
              style={{
                background: showSuiteConfig ? theme.cardBg : 'transparent',
                color: showSuiteConfig ? theme.accent : theme.textMuted,
                border: `1px dashed ${showSuiteConfig ? theme.accent : theme.border}`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
              title="Mandantenisolierten Token & scan_config.json für lokale ScanSuite / Hintergrund-Watcher erzeugen"
            >
              {showSuiteConfig ? 'ScanSuite-Token schließen' : 'ScanSuite / scan_config.json'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowGuide((prev) => !prev)}
            style={{
              background: 'transparent',
              color: theme.textMuted,
              border: `1px dashed ${theme.border}`,
              borderRadius: '6px',
              padding: '5px 10px',
              fontSize: '11.5px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            {showGuide ? 'Scanner-Leitfaden ausblenden' : 'Scanner-Leitfaden (ScanSnap & Co.)'}
          </button>
        </div>
      </div>

      {/* Zusatzoption & Live-Status bei verbundenem Ordner */}
      {dirHandle && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
            fontSize: '11.5px',
            color: theme.textMuted
          }}
        >
          <span>{statusText || 'Bereit für neue PDF-Scans.'}</span>
          {canMoveFiles && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                cursor: 'pointer',
                color: theme.textMain,
                fontWeight: 600
              }}
            >
              <input
                type="checkbox"
                checked={autoArchive}
                onChange={(e) => setAutoArchive(e.target.checked)}
              />
              <span>Übernommene PDFs in Unterordner „{ARCHIVE_SUBFOLDER}“ verschieben</span>
            </label>
          )}
        </div>
      )}

      {/* Warteschlange (bei vorhandenen Alt-PDFs oder wenn die Akten-Maske gerade belegt ist) */}
      {pendingQueue.length > 0 && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: '6px',
            background: theme.cardBg,
            border: `1px solid ${theme.accent}`,
            display: 'flex',
            flexDirection: 'column',
            gap: '6px'
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 800, color: theme.accent }}>
            Wartende Scans im Ordner ({pendingQueue.length}):
          </div>
          {pendingQueue.slice(0, 5).map((item) => (
            <div
              key={item.name}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '8px',
                fontSize: '12px',
                color: theme.textMain
              }}
            >
              <span>
                <strong>{item.name}</strong>{' '}
                <span style={{ color: theme.textMuted }}>({formatFileSize(item.size)})</span>
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  disabled={isBusy || Boolean(processingEntryName)}
                  onClick={() => ingestEntry(item)}
                  style={{
                    background: theme.accent,
                    color: btnTextColor,
                    border: 'none',
                    borderRadius: '5px',
                    padding: '4px 10px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    cursor: isBusy ? 'wait' : 'pointer'
                  }}
                >
                  {processingEntryName === item.name ? 'Lädt...' : 'Jetzt in Maske übernehmen'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(processingEntryName)}
                  onClick={() => handleSkipPending(item.name)}
                  style={{
                    background: 'transparent',
                    color: theme.textMuted,
                    border: `1px solid ${theme.border}`,
                    borderRadius: '5px',
                    padding: '4px 8px',
                    fontSize: '11px',
                    cursor: 'pointer'
                  }}
                  title="Diese Datei in dieser Sitzung ignorieren"
                >
                  Ignorieren
                </button>
              </div>
            </div>
          ))}
          {pendingQueue.length > 5 && (
            <div style={{ fontSize: '11px', color: theme.textMuted }}>
              + {pendingQueue.length - 5} weitere PDF-Datei(en) im Ordner.
            </div>
          )}
        </div>
      )}

      {/* SPUR B: Mandantenisolierter Scanner-Token & scan_config.json (für lokale Python-ScanSuite, nur hasFullAccess) */}
      {hasFullAccess && showSuiteConfig && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: '8px',
            background: theme.cardBg,
            border: `1px solid ${theme.accent}`,
            fontSize: '12.5px',
            lineHeight: 1.5,
            color: theme.textMain,
            textAlign: 'left',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <strong style={{ color: theme.accent, fontSize: '13px' }}>
              Lokale SONAR ScanSuite (Hintergrund-Watcher ohne Browser) · scan_config.json
            </strong>
            <span
              style={{
                padding: '2px 9px',
                borderRadius: '999px',
                fontSize: '11px',
                fontWeight: 800,
                background: tokenStatus?.has_active_token ? 'rgba(16, 185, 129, 0.16)' : 'rgba(148, 163, 184, 0.16)',
                color: tokenStatus?.has_active_token ? '#10b981' : theme.textMuted,
                border: `1px solid ${tokenStatus?.has_active_token ? 'rgba(16, 185, 129, 0.45)' : theme.border}`
              }}
            >
              {tokenLoading
                ? 'Prüfe Status...'
                : tokenStatus?.has_active_token
                  ? `Aktiver Token: ${tokenStatus.token_prefix}`
                  : 'Noch kein Scanner-Token aktiv'}
            </span>
          </div>

          <div style={{ fontSize: '12px', color: theme.textMuted }}>
            Für den vollautomatischen Windows-Hintergrundbetrieb (<code>sonar_scansuite.py</code> /{' '}
            <code>AutoConvert.py</code>) nutzt SONAR einen strikt mandantenisolierten Scanner-Token statt globaler
            Datenbank-Schlüssel. Lege die heruntergeladene <code>scan_config.json</code> einfach direkt in deinen
            lokalen Programmordner (z. B. <code>C:\ScanTools\</code>).
          </div>

          {tokenStatus?.has_active_token && (
            <div style={{ fontSize: '11.5px', color: theme.textMuted }}>
              Zuletzt genutzt: <strong style={{ color: theme.textMain }}>{formatDateTimeDe(tokenStatus.last_used_at)}</strong>{' '}
              · Übertragene Scans: <strong style={{ color: theme.textMain }}>{tokenStatus.use_count || 0}</strong>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <label style={{ fontSize: '11.5px', fontWeight: 700, color: theme.textMuted }}>
              Lokaler Scanner-Zielordner für deine scan_config.json:
            </label>
            <input
              type="text"
              value={suiteWatchFolder}
              onChange={(e) => setSuiteWatchFolder(e.target.value)}
              placeholder="z. B. C:\Sonar-Scan oder C:\Users\Name\Desktop\0_SCAN"
              style={{
                width: '100%',
                padding: '8px 10px',
                boxSizing: 'border-box',
                borderRadius: '6px',
                border: `1px solid ${theme.inputBorder}`,
                backgroundColor: theme.inputBg,
                color: theme.textMain,
                fontSize: '12.5px',
                fontFamily: 'monospace'
              }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={tokenBusy}
              onClick={handleCreateAndDownloadConfig}
              style={{
                background: theme.accent,
                color: btnTextColor,
                border: 'none',
                borderRadius: '6px',
                padding: '8px 13px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: tokenBusy ? 'wait' : 'pointer'
              }}
            >
              {tokenBusy
                ? 'Erzeuge sicheren Token...'
                : tokenStatus?.has_active_token
                  ? 'Neuen Token rotieren & scan_config.json laden'
                  : 'Scanner-Token erzeugen & scan_config.json laden'}
            </button>

            {freshPlainToken && (
              <button
                type="button"
                onClick={() => triggerJsonDownload(buildScanConfigObject(freshPlainToken))}
                style={{
                  background: 'transparent',
                  color: theme.accent,
                  border: `1px solid ${theme.accent}`,
                  borderRadius: '6px',
                  padding: '7px 11px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                scan_config.json erneut laden
              </button>
            )}

            {tokenStatus?.has_active_token && (
              <button
                type="button"
                disabled={tokenBusy}
                onClick={handleRevokeScannerToken}
                style={{
                  background: 'transparent',
                  color: '#ef4444',
                  border: '1px solid rgba(239, 68, 68, 0.5)',
                  borderRadius: '6px',
                  padding: '7px 11px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: tokenBusy ? 'wait' : 'pointer'
                }}
              >
                Token sofort widerrufen
              </button>
            )}
          </div>

          {freshPlainToken && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                background: theme.hintBg,
                border: `1px dashed ${theme.accent}`,
                fontSize: '11.5px',
                color: theme.textMain
              }}
            >
              <strong>Hinweis:</strong> Der Klartext-Token wurde direkt in deine heruntergeladene{' '}
              <code>scan_config.json</code> geschrieben und wird aus Sicherheitsgründen nach dem Neuladen nicht erneut
              angezeigt. Bei Verlust einfach per Klick rotieren.
            </div>
          )}
        </div>
      )}

      {/* Kompakter In-App-Scanner-Leitfaden */}
      {showGuide && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: '8px',
            background: theme.cardBg,
            border: `1px solid ${theme.border}`,
            fontSize: '12.5px',
            lineHeight: 1.55,
            color: theme.textMain,
            textAlign: 'left',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}
        >
          <div style={{ fontWeight: 800, color: theme.accent, fontSize: '13px' }}>
            Kurzanleitung: Lokalen Dokumentenscanner (z. B. ScanSnap Home) in 3 Schritten verbinden
          </div>

          <ol style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
            <li>
              <strong>Scan-Ordner festlegen:</strong> Lege einmalig einen leeren Ordner auf deinem Rechner an (z. B.{' '}
              <code>C:\Sonar-Scan</code> oder auf dem Desktop <code>0_SCAN</code>).
            </li>
            <li>
              <strong>Scanner-Profil einstellen (ScanSnap Home / Brother / Epson):</strong> Wähle diesen Ordner als
              Speicherziel, stelle <strong>PDF (durchsuchbar / OCR aktiv)</strong> und <strong>300 dpi</strong> ein.
              <div style={{ fontSize: '11.5px', color: theme.textMuted, marginTop: '2px' }}>
                Datenschutz-Vorteil: Mit aktivierter Texterkennung (OCR) im Scanner kann das SONAR Cockpit deine
                Stammdaten bereits lokal im Browser schwärzen, bevor das Schreiben ausgewertet wird.
              </div>
            </li>
            <li>
              <strong>Verbinden &amp; losscannen:</strong> Klicke hier oben auf{' '}
              <strong>„Lokalen Scanner / Ordner verbinden“</strong> (Chrome oder Edge) und wähle deinen Ordner. Ab
              sofort landet jeder Knopfdruck am Scanner automatisch im Cockpit – erledigte PDFs werden auf Wunsch in{' '}
              <code>{ARCHIVE_SUBFOLDER}</code> wegsortiert.
            </li>
          </ol>

          <div
            style={{
              padding: '8px 10px',
              borderRadius: '6px',
              background: theme.hintBg,
              border: `1px dashed ${theme.border}`,
              fontSize: '12px',
              color: theme.textMuted
            }}
          >
            <strong style={{ color: theme.textMain }}>Alternative (Safari, Firefox, Handy oder geschlossener Browser):</strong>{' '}
            Richte im Scanner oder Multifunktionsdrucker <strong>Scan-to-Mail</strong> an deine persönliche{' '}
            <code>@in.sonar-hub.de</code>-Adresse aus dem E-Mail-Posteingang oben ein. Dokumente erscheinen dann auch
            ohne geöffneten Browser direkt im Posteingang.
          </div>
        </div>
      )}
    </div>
  );
}
