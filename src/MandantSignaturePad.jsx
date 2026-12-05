import React, { useState, useRef, useEffect } from 'react';
import { supabase } from './supabaseClient';
import Icon from './Icon';

// Schneidet leere Ränder um die Unterschrift ab und stellt optional weißen Papierhintergrund transparent frei
function processSignatureCanvas(sourceCanvas, removeWhiteBg = false) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (!w || !h) return null;

  const workCanvas = document.createElement('canvas');
  workCanvas.width = w;
  workCanvas.height = h;
  const ctx = workCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(sourceCanvas, 0, 0);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      let a = data[i + 3];

      if (removeWhiteBg && a > 0) {
        const lum = r * 0.299 + g * 0.587 + b * 0.114;
        if (lum >= 238) {
          a = 0;
        } else if (lum >= 208) {
          a = Math.round(((238 - lum) / 30) * a);
        }
        data[i + 3] = a;
      }

      if (a > 18) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  ctx.putImageData(imgData, 0, 0);

  const pad = 12;
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropW = Math.min(w - cropX, maxX - minX + 1 + pad * 2);
  const cropH = Math.min(h - cropY, maxY - minY + 1 + pad * 2);

  const maxOutW = 640;
  const maxOutH = 200;
  const scale = Math.min(1, maxOutW / cropW, maxOutH / cropH);
  const outW = Math.max(1, Math.round(cropW * scale));
  const outH = Math.max(1, Math.round(cropH * scale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;

  outCtx.drawImage(workCanvas, cropX, cropY, cropW, cropH, 0, 0, outW, outH);
  return outCanvas;
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export default function MandantSignaturePad({
  session,
  mandantId,
  value,
  onChange,
  isOwnerUser,
  theme,
  showToast
}) {
  const userId = session?.user?.id || null;
  const canvasRef = useRef(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef({ x: 0, y: 0 });

  const [mode, setMode] = useState('upload'); // 'upload' | 'draw'
  const [penColor, setPenColor] = useState('#0b3d91'); // Kanzlei-Blau als Standard
  const [autoRemoveWhite, setAutoRemoveWhite] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [hasDrawnStrokes, setHasDrawnStrokes] = useState(false);

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasDrawnStrokes(false);
  };

  useEffect(() => {
    if (mode === 'draw') {
      clearCanvas();
    }
  }, [mode]);

  const getCanvasPoint = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / (rect.width || 1);
    const scaleY = canvas.height / (rect.height || 1);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  };

  const handlePointerDown = (e) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.setPointerCapture && e.pointerId !== undefined) {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (_err) {}
    }
    isDrawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPointRef.current = pt;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.strokeStyle = penColor;
      ctx.fillStyle = penColor;
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    setHasDrawnStrokes(true);
  };

  const handlePointerMove = (e) => {
    if (!isDrawingRef.current) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const pt = getCanvasPoint(e);
    ctx.strokeStyle = penColor;
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPointRef.current = pt;
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
  };

  const uploadProcessedCanvas = async (processedCanvas) => {
    if (!userId) {
      if (typeof showToast === 'function') showToast('Nicht angemeldet.', 'error');
      return;
    }
    setUploading(true);
    try {
      const pngBlob = await canvasToPngBlob(processedCanvas);
      if (!pngBlob) throw new Error('PNG-Konvertierung fehlgeschlagen.');

      const safePart = String(mandantId || 'neu').replace(/[^a-zA-Z0-9_-]/g, '');
      const storagePath = `${userId}/sig_${safePart}_${Date.now()}.png`;

      const { error: upErr } = await supabase.storage
        .from('unterschriften')
        .upload(storagePath, pngBlob, {
          contentType: 'image/png',
          upsert: true
        });

      if (upErr) throw new Error(upErr.message);

      const { data: pubData } = supabase.storage.from('unterschriften').getPublicUrl(storagePath);
      const publicUrl = pubData?.publicUrl || '';
      if (!publicUrl) throw new Error('Öffentliche Signatur-URL konnte nicht erzeugt werden.');

      onChange(publicUrl);
      if (typeof showToast === 'function') {
        showToast('Digitale Unterschrift freigestellt & bereit – bitte unten mit „Speichern“ bestätigen.', 'success');
      }
    } catch (err) {
      if (typeof showToast === 'function') {
        showToast('Fehler beim Signatur-Upload: ' + (err.message || err), 'error');
      }
    } finally {
      setUploading(false);
    }
  };

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const imgUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Bilddatei konnte nicht gelesen werden.'));
        el.src = imgUrl;
      });

      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = img.naturalWidth || img.width || 600;
      rawCanvas.height = img.naturalHeight || img.height || 200;
      const ctx = rawCanvas.getContext('2d');
      ctx.drawImage(img, 0, 0);

      const processed = processSignatureCanvas(rawCanvas, autoRemoveWhite);
      if (!processed) {
        if (typeof showToast === 'function') {
          showToast('Keine sichtbare Unterschrift im Bild erkannt.', 'warning');
        }
        return;
      }
      await uploadProcessedCanvas(processed);
    } catch (err) {
      if (typeof showToast === 'function') {
        showToast('Bild-Verarbeitung fehlgeschlagen: ' + (err.message || err), 'error');
      }
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  };

  const handleSaveDrawnSignature = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasDrawnStrokes) return;
    const processed = processSignatureCanvas(canvas, false);
    if (!processed) {
      if (typeof showToast === 'function') {
        showToast('Bitte zuerst im weißen Feld unterschreiben.', 'warning');
      }
      return;
    }
    await uploadProcessedCanvas(processed);
    clearCanvas();
  };

  const handleRemoveSignature = () => {
    onChange('');
    if (typeof showToast === 'function') {
      showToast('Unterschrift aus der Maske entfernt – bitte unten „Speichern“ klicken.', 'info');
    }
  };

  const tabBtnStyle = (active) => ({
    padding: '6px 12px',
    fontSize: '12px',
    fontWeight: 'bold',
    borderRadius: '6px',
    cursor: 'pointer',
    border: `1px solid ${active ? theme.tresorAccent : theme.border}`,
    background: active ? theme.tresorAccent : 'transparent',
    color: active ? (theme.bg === '#020617' ? '#000000' : '#ffffff') : theme.textMain
  });

  return (
    <div
      data-help="tresor_signatur"
      style={{
        gridColumn: '1 / -1',
        padding: '14px 16px',
        borderRadius: '10px',
        background: theme.inputBg,
        border: `1px solid ${value ? theme.tresorAccent : theme.border}`,
        display: 'flex',
        flexDirection: 'column',
        gap: '12px'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <div style={{ fontSize: '13.5px', fontWeight: 800, color: theme.textMain }}>
            Digitale Unterschrift für ausgehende PDF-Schreiben &amp; Cloud-Faxe
          </div>
          <div style={{ fontSize: '11.5px', color: theme.textMuted, marginTop: '2px' }}>
            Wird ausschließlich für diese Firma verwendet (mandantenisoliert im geschützten Signatur-Speicher).
          </div>
        </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button type="button" onClick={() => setMode('upload')} style={tabBtnStyle(mode === 'upload')}>
            Bild / PNG hochladen
          </button>
          <button type="button" onClick={() => setMode('draw')} style={tabBtnStyle(mode === 'draw')}>
            Mit Maus / Stift zeichnen
          </button>
        </div>
      </div>

      {/* AKTUELLE VORSCHAU AUF WEISSEM BRIEFPAPIER-STREIFEN */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          padding: '10px 14px',
          borderRadius: '8px',
          background: '#ffffff',
          border: '1px solid #cbd5e1',
          color: '#0f172a'
        }}
      >
        {value ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#047857' }}>✓ Aktive Signatur-Vorschau:</span>
              <img
                src={value}
                alt="Hinterlegte Unterschrift"
                style={{ maxHeight: '56px', maxWidth: '240px', objectFit: 'contain', display: 'block' }}
              />
            </div>
            <button
              type="button"
              onClick={handleRemoveSignature}
              style={{
                background: 'transparent',
                color: '#dc2626',
                border: '1px solid #dc2626',
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px'
              }}
            >
              <Icon name="trash" size={13} /> Entfernen
            </button>
          </>
        ) : (
          <div style={{ fontSize: '12px', color: '#475569' }}>
            {isOwnerUser
              ? 'Keine abweichende Einzelsignatur hinterlegt (nutzt beim Versand automatisch deine persönliche Standard-Signatur).'
              : 'Noch keine digitale Unterschrift für diese Firma hinterlegt.'}
          </div>
        )}
      </div>

      {mode === 'upload' ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: theme.textMain, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={autoRemoveWhite}
              onChange={(e) => setAutoRemoveWhite(e.target.checked)}
            />
            <span>Weißen Papierhintergrund automatisch transparent freistellen &amp; Rand zuschneiden</span>
          </label>

          <label
            style={{
              background: 'transparent',
              border: `1px dashed ${theme.tresorAccent}`,
              color: theme.tresorAccent,
              borderRadius: '6px',
              padding: '8px 14px',
              fontSize: '12px',
              fontWeight: 'bold',
              cursor: uploading ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Icon name="paperclip" size={14} />
            <span>{uploading ? 'Verarbeite Signatur...' : 'Unterschrifts-Bild wählen (PNG / JPG)'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploading}
              onChange={handleFileSelect}
              style={{ display: 'none' }}
            />
          </label>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <canvas
            ref={canvasRef}
            width={640}
            height={170}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{
              width: '100%',
              maxWidth: '520px',
              height: '135px',
              background: '#ffffff',
              border: `1.5px dashed ${theme.tresorAccent}`,
              borderRadius: '8px',
              cursor: 'crosshair',
              touchAction: 'none'
            }}
          />

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setPenColor('#0b3d91')}
              style={{
                background: penColor === '#0b3d91' ? '#0b3d91' : 'transparent',
                color: penColor === '#0b3d91' ? '#ffffff' : theme.textMain,
                border: '1px solid #0b3d91',
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              Stift Blau
            </button>
            <button
              type="button"
              onClick={() => setPenColor('#0f172a')}
              style={{
                background: penColor === '#0f172a' ? '#0f172a' : 'transparent',
                color: penColor === '#0f172a' ? '#ffffff' : theme.textMain,
                border: `1px solid ${theme.border}`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              Stift Schwarz
            </button>
            <button
              type="button"
              onClick={clearCanvas}
              style={{
                background: 'transparent',
                color: theme.textMuted,
                border: `1px solid ${theme.border}`,
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '11.5px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              Neu ansetzen
            </button>
            <button
              type="button"
              disabled={!hasDrawnStrokes || uploading}
              onClick={handleSaveDrawnSignature}
              style={{
                background: hasDrawnStrokes ? theme.tresorAccent : theme.border,
                color: hasDrawnStrokes ? (theme.bg === '#020617' ? '#000000' : '#ffffff') : theme.textMuted,
                border: 'none',
                borderRadius: '6px',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 800,
                cursor: hasDrawnStrokes && !uploading ? 'pointer' : 'not-allowed',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Icon name="check" size={14} />
              <span>{uploading ? 'Speichere...' : 'Gezeichnete Unterschrift übernehmen'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}