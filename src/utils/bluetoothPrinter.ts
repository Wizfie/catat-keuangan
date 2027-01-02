import { formatNumber } from './format';
import {
  buildThermalFilename,
  computeThermalTotals,
  type ThermalFontSize,
  type ThermalPaperWidth,
  type ThermalReceiptData,
  type ThermalShopProfile,
} from './thermalReceipt';

// Minimal Web Bluetooth typings (avoids adding @types/web-bluetooth dependency)
interface BleCharacteristic {
  properties: { write?: boolean; writeWithoutResponse?: boolean };
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue: (value: BufferSource) => Promise<void>;
}

interface BleService {
  uuid: string;
  getCharacteristics: () => Promise<BleCharacteristic[]>;
}

interface BleGattServer {
  connected: boolean;
  connect: () => Promise<BleGattServer>;
  disconnect: () => void;
  getPrimaryServices: () => Promise<BleService[]>;
}

interface BleDevice {
  name?: string;
  gatt?: BleGattServer;
  addEventListener: (event: string, cb: () => void) => void;
}

interface NavigatorWithBluetooth {
  bluetooth?: {
    requestDevice: (options: {
      acceptAllDevices?: boolean;
      optionalServices?: string[];
    }) => Promise<BleDevice>;
  };
}

// Common GATT service UUIDs used by generic 58mm/80mm portable ESC/POS printers
// (RPP02N, MTP-II, PT-210, EPPOS, Panda, VSC, iWare, JieLi, ISSC, Nordic UART)
const COMMON_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
];

let cachedDevice: BleDevice | null = null;
let cachedCharacteristic: BleCharacteristic | null = null;
let disconnectListeners = new Set<() => void>();

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as NavigatorWithBluetooth).bluetooth);
}

export function getConnectedPrinterName(): string | null {
  if (cachedDevice?.gatt?.connected && cachedCharacteristic) {
    return cachedDevice.name || 'Printer Thermal BLE';
  }
  return null;
}

export function onPrinterDisconnect(cb: () => void): () => void {
  disconnectListeners.add(cb);
  return () => disconnectListeners.delete(cb);
}

export function disconnectBluetoothPrinter() {
  try {
    cachedDevice?.gatt?.disconnect();
  } catch {
    // ignore
  }
  cachedDevice = null;
  cachedCharacteristic = null;
  disconnectListeners.forEach((cb) => cb());
}

export async function connectBluetoothPrinter(): Promise<string> {
  const bt = (navigator as NavigatorWithBluetooth).bluetooth;
  if (!bt) {
    throw new Error(
      'Browser ini belum mendukung Bluetooth langsung. Di iPhone, buka lewat app gratis "Bluefy (Web BLE Browser)", atau gunakan Chrome/Edge di Android/Windows.'
    );
  }

  const device = await bt.requestDevice({
    acceptAllDevices: true,
    optionalServices: COMMON_PRINTER_SERVICES,
  });

  if (!device.gatt) {
    throw new Error('Perangkat ini tidak mendukung koneksi GATT BLE.');
  }

  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();

  let chosenChar: BleCharacteristic | null = null;
  for (const svc of services) {
    try {
      const chars = await svc.getCharacteristics();
      // Prefer writeWithoutResponse for smoother, faster ESC/POS streaming
      const fastWrite = chars.find((c) => c.properties?.writeWithoutResponse);
      const normalWrite = chars.find((c) => c.properties?.write);
      if (fastWrite) {
        chosenChar = fastWrite;
        break;
      }
      if (normalWrite && !chosenChar) {
        chosenChar = normalWrite;
      }
    } catch {
      // skip unreadable service
    }
  }

  if (!chosenChar) {
    try {
      server.disconnect();
    } catch {
      // ignore
    }
    throw new Error(
      'Printer terhubung, namun layanan cetak BLE (ESC/POS) tidak ditemukan. Pastikan printer mendukung BLE (bukan Classic-only).'
    );
  }

  device.addEventListener('gattserverdisconnected', () => {
    cachedDevice = null;
    cachedCharacteristic = null;
    disconnectListeners.forEach((cb) => cb());
  });

  cachedDevice = device;
  cachedCharacteristic = chosenChar;
  return device.name || 'Printer Thermal BLE';
}

/** Converts arbitrary Unicode to safe printable ASCII for generic ESC/POS printers. */
function toAscii(text: string): string {
  return text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function wrapText(text: string, maxLen: number): string[] {
  const clean = toAscii(text).trim();
  if (!clean) return [''];
  if (clean.length <= maxLen) return [clean];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word.slice(0, maxLen);
      let rest = word.slice(maxLen);
      while (rest.length > 0) {
        lines.push(current);
        current = rest.slice(0, maxLen);
        rest = rest.slice(maxLen);
      }
    } else if (current.length + 1 + word.length <= maxLen) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word.slice(0, maxLen);
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatPairLines(left: string, right: string, cols: number): string[] {
  const l = toAscii(left).trim();
  const r = toAscii(right).trim();
  if (l.length + 1 + r.length <= cols) {
    return [`${l}${' '.repeat(cols - l.length - r.length)}${r}`];
  }
  const maxRight = Math.max(10, Math.floor(cols * 0.6));
  const rLines = wrapText(r, maxRight);
  const out: string[] = [];
  const firstGap = cols - l.length - rLines[0].length;
  if (firstGap >= 1) {
    out.push(`${l}${' '.repeat(firstGap)}${rLines[0]}`);
  } else {
    out.push(l.slice(0, cols));
    out.push(`${' '.repeat(Math.max(0, cols - rLines[0].length))}${rLines[0]}`);
  }
  for (let i = 1; i < rLines.length; i++) {
    out.push(`${' '.repeat(Math.max(0, cols - rLines[i].length))}${rLines[i]}`);
  }
  return out;
}

export function encodeThermalEscPos(
  profile: ThermalShopProfile,
  data: ThermalReceiptData,
  width: ThermalPaperWidth,
  fontSize: ThermalFontSize = 'md'
): Uint8Array {
  const cols = width === '58' ? 32 : 48;
  const sep = '-'.repeat(cols);
  const dbl = '='.repeat(cols);
  const { subtotal, effectiveDiscount, grandTotal } = computeThermalTotals(data);
  const bAll = profile.boldAll;
  const encoder = new TextEncoder();
  const bytes: number[] = [];

  const pushCmd = (...cmds: number[]) => bytes.push(...cmds);
  const pushText = (s: string) => bytes.push(...encoder.encode(`${s}\n`));
  const setAlign = (align: 0 | 1 | 2) => pushCmd(0x1b, 0x61, align);
  const setBold = (on: boolean) => pushCmd(0x1b, 0x45, on ? 1 : 0);
  const setSize = (doubleHeight: boolean, doubleWidth = false) => {
    const n = (doubleHeight ? 0x01 : 0x00) | (doubleWidth ? 0x10 : 0x00);
    pushCmd(0x1d, 0x21, n);
  };

  // Init printer + default font
  pushCmd(0x1b, 0x40);
  // Select Font B (smaller) if 'sm' chosen, else Font A
  pushCmd(0x1b, 0x4d, fontSize === 'sm' ? 1 : 0);

  if (profile.showHeader) {
    setAlign(1);
    if (profile.shopName.trim()) {
      setBold(true);
      setSize(fontSize === 'lg', false);
      for (const l of wrapText(profile.shopName.toUpperCase(), cols)) pushText(l);
      setSize(false, false);
    }
    setBold(bAll);
    if (profile.address.trim()) {
      for (const l of wrapText(profile.address, cols)) pushText(l);
    }
    if (profile.phone.trim()) {
      for (const l of wrapText(`Telp/WA: ${profile.phone.trim()}`, cols)) pushText(l);
    }
    pushText(dbl);
  }

  if (data.kind === 'bill' && data.serviceTitle.trim()) {
    setAlign(1);
    setBold(data.boldTitle || bAll);
    for (const l of wrapText(data.serviceTitle.toUpperCase(), cols)) pushText(l);
    setBold(bAll);
    setAlign(0);
    pushText(sep);
  } else {
    setAlign(0);
  }

  if (profile.showOrderMeta) {
    setBold(bAll);
    if (profile.showPlatform && data.platform) {
      for (const l of formatPairLines('Platform', data.platform, cols)) pushText(l);
    }
    if (data.orderNumber) {
      for (const l of formatPairLines('No. Ref', data.orderNumber, cols)) pushText(l);
    }
    for (const l of formatPairLines('Tanggal', `${data.date} ${data.time}`, cols)) pushText(l);
    if (data.kind === 'order' && data.courier) {
      for (const l of formatPairLines('Kurir', data.courier, cols)) pushText(l);
    }
    if (profile.showPaymentMethod && data.paymentMethod) {
      for (const l of formatPairLines('Bayar', data.paymentMethod, cols)) pushText(l);
    }
    pushText(sep);
  }

  if (data.kind === 'bill') {
    for (const row of data.detailRows) {
      if (!row.label.trim() && !row.value.trim()) continue;
      setBold(Boolean(row.bold) || bAll);
      for (const l of formatPairLines(row.label, row.value, cols)) pushText(l);
    }
    setBold(bAll);
    pushText(sep);
    setBold(data.boldAmounts || bAll);
    for (const l of formatPairLines('Tagihan', `Rp${formatNumber(subtotal)}`, cols)) pushText(l);
  } else {
    if (profile.showCustomer && (data.customerName.trim() || data.customerAddress.trim())) {
      setBold(bAll);
      if (data.customerName.trim()) {
        for (const l of wrapText(`Penerima: ${data.customerName}`, cols)) pushText(l);
      }
      if (data.customerAddress.trim()) {
        for (const l of wrapText(data.customerAddress, cols)) pushText(l);
      }
      pushText(sep);
    }
    for (const item of data.items) {
      setBold(Boolean(item.bold) || bAll);
      for (const l of wrapText(item.name || 'Item', cols)) pushText(l);
      const qty = Math.max(0, item.qty);
      const price = Math.max(0, item.price);
      for (const l of formatPairLines(`  ${qty} x ${formatNumber(price)}`, `Rp${formatNumber(qty * price)}`, cols)) {
        pushText(l);
      }
    }
    setBold(bAll);
    pushText(sep);
    setBold(data.boldAmounts || bAll);
    for (const l of formatPairLines('Subtotal', `Rp${formatNumber(subtotal)}`, cols)) pushText(l);
  }

  setBold(data.boldAmounts || bAll);
  if (data.shippingFee > 0) {
    for (const l of formatPairLines('Ongkir', `Rp${formatNumber(data.shippingFee)}`, cols)) pushText(l);
  }
  if (data.adminFee > 0) {
    for (const l of formatPairLines('Biaya Admin', `Rp${formatNumber(data.adminFee)}`, cols)) pushText(l);
  }
  if (effectiveDiscount > 0) {
    for (const l of formatPairLines('Diskon/Voucher', `-Rp${formatNumber(effectiveDiscount)}`, cols)) pushText(l);
  }

  setBold(bAll);
  pushText(dbl);
  setBold(data.boldTotal || bAll);
  setSize(true, false);
  for (const l of formatPairLines('TOTAL BAYAR', `Rp${formatNumber(grandTotal)}`, cols)) pushText(l);
  setSize(false, false);
  setBold(bAll);
  pushText(dbl);

  if (profile.showStatus) {
    setAlign(1);
    setBold(data.boldStatus || bAll);
    pushText(`[ ${data.status} ]`);
    setBold(bAll);
  }

  if (data.note.trim()) {
    setAlign(0);
    setBold(bAll);
    for (const l of wrapText(`Catatan: ${data.note}`, cols)) pushText(l);
  }

  if (profile.showFooter && profile.footer.trim()) {
    pushCmd(0x0a);
    setAlign(1);
    setBold(data.boldFooter || bAll);
    for (const l of wrapText(profile.footer, cols)) pushText(l);
  }

  // Feed paper past tear bar
  setAlign(0);
  setBold(false);
  pushCmd(0x0a, 0x0a, 0x0a, 0x0a);

  return new Uint8Array(bytes);
}

async function writeBytesChunked(char: BleCharacteristic, data: Uint8Array) {
  const CHUNK = 100; // safe packet size across iOS Bluefy & cheap 58mm BLE modules
  for (let i = 0; i < data.length; i += CHUNK) {
    const slice = data.slice(i, i + CHUNK);
    if (char.properties?.writeWithoutResponse && typeof char.writeValueWithoutResponse === 'function') {
      await char.writeValueWithoutResponse(slice);
    } else {
      await char.writeValue(slice);
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

export async function printViaBluetooth(
  profile: ThermalShopProfile,
  data: ThermalReceiptData,
  width: ThermalPaperWidth,
  fontSize: ThermalFontSize
): Promise<string> {
  if (!cachedDevice?.gatt?.connected || !cachedCharacteristic) {
    await connectBluetoothPrinter();
  }
  if (!cachedCharacteristic) {
    throw new Error('Printer Bluetooth belum terhubung.');
  }
  const bytes = encodeThermalEscPos(profile, data, width, fontSize);
  await writeBytesChunked(cachedCharacteristic, bytes);
  return cachedDevice?.name || 'Printer Thermal BLE';
}

/**
 * Renders a sharp 203-DPI black-on-white thermal receipt onto an offscreen canvas.
 */
function renderThermalPngCanvas(
  profile: ThermalShopProfile,
  data: ThermalReceiptData,
  width: ThermalPaperWidth,
  fontSize: ThermalFontSize
): { canvas: HTMLCanvasElement; filename: string } {
  const pxW = width === '58' ? 384 : 576;
  const padX = 18;
  const baseFont = width === '58'
    ? fontSize === 'sm' ? 17 : fontSize === 'lg' ? 23 : 20
    : fontSize === 'sm' ? 19 : fontSize === 'lg' ? 25 : 22;
  const lineH = Math.round(baseFont * 1.4);
  const bAll = profile.boldAll;
  const { subtotal, effectiveDiscount, grandTotal } = computeThermalTotals(data);

  type DrawOp =
    | { type: 'text'; text: string; align: 'left' | 'center'; bold: boolean; size?: number }
    | { type: 'pair'; left: string; right: string; bold: boolean; size?: number }
    | { type: 'hr'; solid?: boolean }
    | { type: 'badge'; text: string; bold: boolean }
    | { type: 'space'; h: number };

  const ops: DrawOp[] = [];
  if (profile.showHeader) {
    if (profile.shopName.trim()) {
      ops.push({ type: 'text', text: profile.shopName.toUpperCase(), align: 'center', bold: true, size: baseFont + 5 });
    }
    if (profile.address.trim()) {
      ops.push({ type: 'text', text: profile.address, align: 'center', bold: bAll });
    }
    if (profile.phone.trim()) {
      ops.push({ type: 'text', text: `Telp/WA: ${profile.phone.trim()}`, align: 'center', bold: bAll });
    }
    ops.push({ type: 'hr', solid: true });
  }

  if (data.kind === 'bill' && data.serviceTitle.trim()) {
    ops.push({ type: 'text', text: data.serviceTitle.toUpperCase(), align: 'center', bold: data.boldTitle || bAll, size: baseFont + 2 });
    ops.push({ type: 'hr' });
  }

  if (profile.showOrderMeta) {
    if (profile.showPlatform && data.platform) ops.push({ type: 'pair', left: 'Platform', right: data.platform, bold: bAll });
    if (data.orderNumber) ops.push({ type: 'pair', left: 'No. Ref', right: data.orderNumber, bold: bAll });
    ops.push({ type: 'pair', left: 'Tanggal', right: `${data.date} ${data.time}`, bold: bAll });
    if (data.kind === 'order' && data.courier) ops.push({ type: 'pair', left: 'Kurir', right: data.courier, bold: bAll });
    if (profile.showPaymentMethod && data.paymentMethod) ops.push({ type: 'pair', left: 'Bayar', right: data.paymentMethod, bold: bAll });
    ops.push({ type: 'hr' });
  }

  if (data.kind === 'bill') {
    for (const r of data.detailRows) {
      if (!r.label.trim() && !r.value.trim()) continue;
      ops.push({ type: 'pair', left: r.label, right: r.value, bold: Boolean(r.bold) || bAll });
    }
    ops.push({ type: 'hr' });
    ops.push({ type: 'pair', left: 'Tagihan', right: `Rp${formatNumber(subtotal)}`, bold: data.boldAmounts || bAll });
  } else {
    if (profile.showCustomer && (data.customerName.trim() || data.customerAddress.trim())) {
      if (data.customerName.trim()) ops.push({ type: 'text', text: `Penerima: ${data.customerName}`, align: 'left', bold: bAll });
      if (data.customerAddress.trim()) ops.push({ type: 'text', text: data.customerAddress, align: 'left', bold: bAll });
      ops.push({ type: 'hr' });
    }
    for (const it of data.items) {
      const qty = Math.max(0, it.qty);
      const price = Math.max(0, it.price);
      ops.push({ type: 'text', text: it.name || 'Item', align: 'left', bold: Boolean(it.bold) || bAll });
      ops.push({ type: 'pair', left: `${qty} x ${formatNumber(price)}`, right: `Rp${formatNumber(qty * price)}`, bold: Boolean(it.bold) || bAll });
    }
    ops.push({ type: 'hr' });
    ops.push({ type: 'pair', left: 'Subtotal', right: `Rp${formatNumber(subtotal)}`, bold: data.boldAmounts || bAll });
  }

  if (data.shippingFee > 0) ops.push({ type: 'pair', left: 'Ongkir', right: `Rp${formatNumber(data.shippingFee)}`, bold: data.boldAmounts || bAll });
  if (data.adminFee > 0) ops.push({ type: 'pair', left: 'Biaya Admin', right: `Rp${formatNumber(data.adminFee)}`, bold: data.boldAmounts || bAll });
  if (effectiveDiscount > 0) ops.push({ type: 'pair', left: 'Diskon/Voucher', right: `-Rp${formatNumber(effectiveDiscount)}`, bold: data.boldAmounts || bAll });

  ops.push({ type: 'hr', solid: true });
  ops.push({ type: 'pair', left: 'TOTAL BAYAR', right: `Rp${formatNumber(grandTotal)}`, bold: data.boldTotal || bAll, size: baseFont + 4 });
  ops.push({ type: 'hr', solid: true });

  if (profile.showStatus) ops.push({ type: 'badge', text: data.status, bold: data.boldStatus || bAll });
  if (data.note.trim()) ops.push({ type: 'text', text: `Catatan: ${data.note}`, align: 'left', bold: bAll, size: baseFont - 2 });
  if (profile.showFooter && profile.footer.trim()) {
    ops.push({ type: 'space', h: 10 });
    ops.push({ type: 'text', text: profile.footer, align: 'center', bold: data.boldFooter || bAll, size: baseFont - 2 });
  }

  // Measure height pass
  const maxTextW = pxW - padX * 2;

  let totalH = 28;
  for (const op of ops) {
    if (op.type === 'hr') totalH += 16;
    else if (op.type === 'space') totalH += op.h;
    else if (op.type === 'badge') totalH += lineH + 16;
    else if (op.type === 'text') {
      const sz = op.size ?? baseFont;
      const chars = Math.max(12, Math.floor(maxTextW / (sz * 0.62)));
      totalH += wrapText(op.text, chars).length * Math.round(sz * 1.38);
    } else if (op.type === 'pair') {
      const sz = op.size ?? baseFont;
      const rW = op.right.length * sz * 0.62;
      const lW = op.left.length * sz * 0.62;
      totalH += (rW + lW + 14 > maxTextW ? 2 : 1) * Math.round(sz * 1.38);
    }
  }
  totalH += 28;

  const canvas = document.createElement('canvas');
  canvas.width = pxW;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, pxW, totalH);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';

  let y = 20;
  for (const op of ops) {
    if (op.type === 'space') {
      y += op.h;
    } else if (op.type === 'hr') {
      y += 6;
      ctx.beginPath();
      ctx.lineWidth = op.solid ? 3 : 1.5;
      ctx.strokeStyle = '#000000';
      if (!op.solid) ctx.setLineDash([6, 4]);
      else ctx.setLineDash([]);
      ctx.moveTo(padX, y);
      ctx.lineTo(pxW - padX, y);
      ctx.stroke();
      ctx.setLineDash([]);
      y += 10;
    } else if (op.type === 'badge') {
      y += 6;
      ctx.font = `${op.bold ? '800' : '500'} ${baseFont}px "Courier New", Courier, monospace`;
      const bw = ctx.measureText(op.text).width + 24;
      const bh = baseFont + 12;
      const bx = (pxW - bw) / 2;
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#000000';
      ctx.strokeRect(bx, y, bw, bh);
      ctx.textAlign = 'center';
      ctx.fillText(op.text, pxW / 2, y + 6);
      y += bh + 10;
    } else if (op.type === 'text') {
      const sz = op.size ?? baseFont;
      ctx.font = `${op.bold ? '800' : '500'} ${sz}px "Courier New", Courier, monospace`;
      const chars = Math.max(12, Math.floor(maxTextW / (sz * 0.62)));
      const lines = wrapText(op.text, chars);
      ctx.textAlign = op.align;
      for (const l of lines) {
        ctx.fillText(l, op.align === 'center' ? pxW / 2 : padX, y);
        y += Math.round(sz * 1.38);
      }
    } else if (op.type === 'pair') {
      const sz = op.size ?? baseFont;
      ctx.font = `${op.bold ? '800' : '500'} ${sz}px "Courier New", Courier, monospace`;
      const lw = ctx.measureText(op.left).width;
      const rw = ctx.measureText(op.right).width;
      if (lw + rw + 14 <= maxTextW) {
        ctx.textAlign = 'left';
        ctx.fillText(op.left, padX, y);
        ctx.textAlign = 'right';
        ctx.fillText(op.right, pxW - padX, y);
        y += Math.round(sz * 1.38);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(op.left, padX, y);
        y += Math.round(sz * 1.38);
        ctx.textAlign = 'right';
        ctx.fillText(op.right, pxW - padX, y);
        y += Math.round(sz * 1.38);
      }
    }
  }

  const filename = buildThermalFilename(data, 'png');
  return { canvas, filename };
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Gagal membuat gambar PNG struk.'));
    }, 'image/png');
  });
}

/**
 * Generates a sharp 203-DPI black-on-white PNG receipt (384px for 58mm, 576px for 80mm) and triggers download.
 */
export function downloadThermalPng(
  profile: ThermalShopProfile,
  data: ThermalReceiptData,
  width: ThermalPaperWidth,
  fontSize: ThermalFontSize
): string {
  const { canvas, filename } = renderThermalPngCanvas(profile, data, width, fontSize);
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return filename;
}

/**
 * Generates a PNG File object of the thermal receipt ready for Web Share API (WhatsApp, etc.).
 */
export async function createThermalPngFile(
  profile: ThermalShopProfile,
  data: ThermalReceiptData,
  width: ThermalPaperWidth,
  fontSize: ThermalFontSize
): Promise<{ file: File; blob: Blob; filename: string }> {
  const { canvas, filename } = renderThermalPngCanvas(profile, data, width, fontSize);
  const blob = await canvasToPngBlob(canvas);
  const file = new File([blob], filename, { type: 'image/png' });
  return { file, blob, filename };
}

/**
 * Renders an uploaded receipt screenshot (with grayscale/contrast/brightness & optional header/footer)
 * into a shareable PNG File object.
 */
export async function createFilteredImagePngFile(
  imageDataUrl: string,
  options: {
    width: ThermalPaperWidth;
    grayscale: boolean;
    contrast: number;
    brightness: number;
    headerText?: string;
    footerText?: string;
  },
  filename = `Struk-${new Date().toISOString().slice(0, 10)}.png`
): Promise<{ file: File; blob: Blob; filename: string }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Gagal memuat gambar struk.'));
    el.src = imageDataUrl;
  });

  const pxW = options.width === '58' ? 384 : 576;
  const padX = 14;
  const drawW = pxW - padX * 2;
  const drawH = Math.max(1, Math.round((img.height / Math.max(1, img.width)) * drawW));
  const headerH = options.headerText?.trim() ? 32 : 0;
  const footerH = options.footerText?.trim() ? 32 : 0;

  const canvas = document.createElement('canvas');
  canvas.width = pxW;
  canvas.height = 16 + headerH + drawH + footerH + 16;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let y = 16;
  ctx.fillStyle = '#000000';
  ctx.font = '700 18px "Courier New", Courier, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';

  if (options.headerText?.trim()) {
    ctx.fillText(options.headerText.trim(), pxW / 2, y);
    y += headerH;
  }

  const contrast = Math.min(300, Math.max(50, Math.round(options.contrast)));
  const brightness = Math.min(200, Math.max(50, Math.round(options.brightness)));
  ctx.filter = `${options.grayscale ? 'grayscale(100%) ' : ''}contrast(${contrast}%) brightness(${brightness}%)`;
  ctx.drawImage(img, padX, y, drawW, drawH);
  ctx.filter = 'none';
  y += drawH;

  if (options.footerText?.trim()) {
    ctx.fillText(options.footerText.trim(), pxW / 2, y + 8);
  }

  const blob = await canvasToPngBlob(canvas);
  const file = new File([blob], filename, { type: 'image/png' });
  return { file, blob, filename };
}
