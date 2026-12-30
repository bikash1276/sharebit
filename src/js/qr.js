import QRCode from 'qrcode';
import { Html5Qrcode } from 'html5-qrcode';
import { QR_URI_PREFIX } from './config.js';

export function buildQrPayload(reservationId, qrToken) {
  return `${QR_URI_PREFIX}?rid=${encodeURIComponent(reservationId)}&tok=${encodeURIComponent(qrToken)}`;
}

export function parseQrPayload(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return { reservationId: null, token: '' };

  if (text.includes('tok=')) {
    try {
      const normalized = text.startsWith('sharebite://')
        ? text.replace('sharebite://', 'https://sharebite.local/')
        : text;
      const url = new URL(normalized);
      const token = (url.searchParams.get('tok') || '').trim();
      const reservationId = (url.searchParams.get('rid') || '').trim() || null;
      return { reservationId, token };
    } catch {
      const tokMatch = text.match(/tok=([^&\s]+)/);
      const ridMatch = text.match(/rid=([^&\s]+)/);
      return {
        reservationId: ridMatch ? decodeURIComponent(ridMatch[1]) : null,
        token: tokMatch ? decodeURIComponent(tokMatch[1]) : text
      };
    }
  }

  // Manual 6-char code or raw hex token
  return { reservationId: null, token: text };
}

export async function generateQrDataUrl(payload, width = 260) {
  return QRCode.toDataURL(payload, {
    width,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#1e4d3b',
      light: '#ffffff'
    }
  });
}

let activeScanner = null;

export async function startQrScanner(elementId, { onDecode, onError } = {}) {
  await stopQrScanner();
  const el = document.getElementById(elementId);
  if (!el) throw new Error('QR scanner container not found.');

  const scanner = new Html5Qrcode(elementId);
  activeScanner = scanner;

  try {
    await scanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 220, height: 220 } },
      (decodedText) => {
        if (onDecode) onDecode(decodedText);
      },
      () => {
        // Ignore continuous frame-level decode misses
      }
    );
    return scanner;
  } catch (err) {
    activeScanner = null;
    if (onError) onError(err);
    throw err;
  }
}

export async function scanQrImageFile(file) {
  const tmpId = 'qr-file-scan-temp';
  let tmpEl = document.getElementById(tmpId);
  if (!tmpEl) {
    tmpEl = document.createElement('div');
    tmpEl.id = tmpId;
    tmpEl.style.display = 'none';
    document.body.appendChild(tmpEl);
  }
  const scanner = new Html5Qrcode(tmpId);
  try {
    const decoded = await scanner.scanFile(file, false);
    return decoded;
  } finally {
    try {
      await scanner.clear();
    } catch {
      // ignore cleanup
    }
  }
}

export async function stopQrScanner() {
  if (!activeScanner) return;
  const instance = activeScanner;
  activeScanner = null;
  try {
    if (instance.isScanning) {
      await instance.stop();
    }
  } catch {
    // ignore stop error
  }
  try {
    await instance.clear();
  } catch {
    // ignore clear error
  }
}
