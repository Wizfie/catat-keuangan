import { callReceiptAiEdge } from '../services/receiptAiClient';
import { formatNumber, getCurrentTimeStr, getTodayDateStr } from './format';
import {
  compressImageForAi,
  extractAmountFromLine,
  extractDateFromText,
  extractTextFromInteraction,
  extractTimeFromText,
  runTesseractOcr,
} from './receiptParser';

export type ThermalPaperWidth = '58' | '80';
export type ThermalFontSize = 'sm' | 'md' | 'lg';
export type ThermalReceiptKind = 'bill' | 'order';

export interface ThermalShopProfile {
  shopName: string;
  address: string;
  phone: string;
  footer: string;
  defaultAdminFee: number;
  includeReceiptAdminInTotal?: boolean;
  ignoreDiscount?: boolean;
  boldAll: boolean;
  showHeader: boolean;
  showPlatform: boolean;
  showOrderMeta: boolean;
  showPaymentMethod: boolean;
  showCustomer: boolean;
  showStatus: boolean;
  showFooter: boolean;
}

export interface ThermalDetailRow {
  id: string;
  label: string;
  value: string;
  bold?: boolean;
}

export interface ThermalReceiptItem {
  id: string;
  name: string;
  qty: number;
  price: number;
  bold?: boolean;
}

export interface ThermalReceiptData {
  kind: ThermalReceiptKind;
  serviceTitle: string;
  platform: string;
  orderNumber: string;
  date: string;
  time: string;
  customerName: string;
  customerAddress: string;
  courier: string;
  paymentMethod: string;
  status: 'LUNAS' | 'COD' | 'SELESAI' | 'PROSES';
  /** Flexible key-value lines for PPOB / Bills (IDPEL, Nama, Periode, etc.) */
  detailRows: ThermalDetailRow[];
  /** Item list for regular marketplace orders */
  items: ThermalReceiptItem[];
  /** Base bill amount (used in `bill` mode) */
  billAmount: number;
  /** Original admin/service fee detected on the scanned receipt (e.g. Shopee/bank fee) */
  receiptAdminFee?: number;
  /** When true, folds `receiptAdminFee` into Tagihan/Subtotal while `adminFee` uses the shop preset */
  includeReceiptAdminInTotal?: boolean;
  /** Admin / Loket fee (editable + quick add) */
  adminFee: number;
  shippingFee: number;
  discount: number;
  /** When true, ignores discount/voucher so it does not reduce TOTAL BAYAR or appear on the printed receipt */
  ignoreDiscount?: boolean;
  manualTotal: number;
  autoTotal: boolean;
  boldTitle: boolean;
  boldTotal: boolean;
  boldAmounts: boolean;
  boldStatus: boolean;
  boldFooter: boolean;
  note: string;
  rawText?: string;
  engine?: 'gemini' | 'deepseek' | 'tesseract-ocr' | 'manual';
  engineLabel?: string;
}

export interface ThermalImageOptions {
  grayscale: boolean;
  contrast: number;
  brightness: number;
  headerText?: string;
  footerText?: string;
}

export interface ThermalHistoryEntry {
  id: string;
  printedAt: string;
  mode: 'text' | 'image';
  paperWidth: ThermalPaperWidth;
  fontSize: ThermalFontSize;
  profileSnapshot: ThermalShopProfile;
  data?: ThermalReceiptData;
  imageDataUrl?: string;
  imageOptions?: ThermalImageOptions;
}

const PROFILE_STORAGE_KEY = 'thermal_shop_profile_v1';
const LEGACY_PROFILE_KEY = 'dompetku_thermal_profile_v1';
const HISTORY_STORAGE_KEY = 'thermal_print_history_v1';
const GEMINI_KEY_STORAGE_KEY = 'thermal_gemini_key_v1';
export const HISTORY_RETENTION_DAYS = 365;
const HISTORY_RETENTION_MS = HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export function pruneExpiredThermalHistory(
  entries: ThermalHistoryEntry[],
  nowMs = Date.now()
): ThermalHistoryEntry[] {
  const cutoff = nowMs - HISTORY_RETENTION_MS;
  return entries.filter((entry) => {
    const ts = Date.parse(entry.printedAt);
    return Number.isNaN(ts) || ts >= cutoff;
  });
}

export const DEFAULT_SHOP_PROFILE: ThermalShopProfile = {
  shopName: 'TOKO SAYA',
  address: '',
  phone: '',
  footer: 'Terima kasih sudah berbelanja!',
  defaultAdminFee: 0,
  includeReceiptAdminInTotal: true,
  ignoreDiscount: true,
  boldAll: true,
  showHeader: true,
  showPlatform: false,
  showOrderMeta: true,
  showPaymentMethod: false,
  showCustomer: true,
  showStatus: true,
  showFooter: true,
};

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createEmptyThermalData(
  kind: ThermalReceiptKind = 'bill',
  defaultAdminFee = 0,
  includeReceiptAdminInTotal = true,
  ignoreDiscount = true
): ThermalReceiptData {
  return {
    kind,
    serviceTitle: kind === 'bill' ? 'PEMBAYARAN TAGIHAN' : '',
    platform: 'Shopee',
    orderNumber: '',
    date: getTodayDateStr(),
    time: getCurrentTimeStr(),
    customerName: '',
    customerAddress: '',
    courier: '',
    paymentMethod: '',
    status: 'LUNAS',
    detailRows:
      kind === 'bill'
        ? [
            { id: makeId('r'), label: 'IDPEL / No. Pel', value: '', bold: true },
            { id: makeId('r'), label: 'Nama', value: '', bold: false },
            { id: makeId('r'), label: 'Periode', value: '', bold: false },
          ]
        : [],
    items:
      kind === 'order'
        ? [{ id: makeId('ti'), name: '', qty: 1, price: 0, bold: false }]
        : [],
    billAmount: 0,
    receiptAdminFee: 0,
    includeReceiptAdminInTotal,
    adminFee: Math.max(0, defaultAdminFee),
    shippingFee: 0,
    discount: 0,
    ignoreDiscount,
    manualTotal: 0,
    autoTotal: true,
    boldTitle: true,
    boldTotal: true,
    boldAmounts: false,
    boldStatus: true,
    boldFooter: false,
    note: '',
    engine: 'manual',
  };
}

/** Normalizes older saved history entries to the latest schema safely. */
export function normalizeThermalData(raw: Partial<ThermalReceiptData>): ThermalReceiptData {
  const base = createEmptyThermalData(raw.kind ?? (raw.items?.length ? 'order' : 'bill'));
  return {
    ...base,
    ...raw,
    kind: raw.kind ?? (raw.detailRows && raw.detailRows.length > 0 ? 'bill' : 'order'),
    detailRows: Array.isArray(raw.detailRows) ? raw.detailRows : base.detailRows,
    items: Array.isArray(raw.items) ? raw.items : base.items,
    billAmount: Number(raw.billAmount) || 0,
    receiptAdminFee: Math.max(0, Number(raw.receiptAdminFee) || 0),
    includeReceiptAdminInTotal: Boolean(raw.includeReceiptAdminInTotal),
    adminFee: Number(raw.adminFee ?? (raw as { serviceFee?: number }).serviceFee) || 0,
    shippingFee: Number(raw.shippingFee) || 0,
    discount: Number(raw.discount) || 0,
    ignoreDiscount: Boolean(raw.ignoreDiscount),
    manualTotal: Number(raw.manualTotal) || 0,
    boldTitle: raw.boldTitle ?? true,
    boldTotal: raw.boldTotal ?? true,
    boldAmounts: raw.boldAmounts ?? true,
    boldStatus: raw.boldStatus ?? true,
    boldFooter: raw.boldFooter ?? true,
  };
}

export function loadShopProfile(): ThermalShopProfile {
  try {
    const raw =
      localStorage.getItem(PROFILE_STORAGE_KEY) ?? localStorage.getItem(LEGACY_PROFILE_KEY);
    if (!raw) return DEFAULT_SHOP_PROFILE;
    const parsed = JSON.parse(raw) as Partial<ThermalShopProfile>;
    return { ...DEFAULT_SHOP_PROFILE, ...parsed, boldAll: true };
  } catch {
    return DEFAULT_SHOP_PROFILE;
  }
}

export function saveShopProfile(profile: ThermalShopProfile) {
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage quota errors
  }
}

export function loadThermalGeminiKey(): string {
  try {
    return localStorage.getItem(GEMINI_KEY_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveThermalGeminiKey(key: string) {
  try {
    const trimmed = key.trim();
    if (trimmed) localStorage.setItem(GEMINI_KEY_STORAGE_KEY, trimmed);
    else localStorage.removeItem(GEMINI_KEY_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function getThermalEntryFingerprint(entry: ThermalHistoryEntry): string {
  const norm = (s?: string) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (entry.mode === 'image') {
    const img = entry.imageDataUrl ?? '';
    const imgSig = img ? `${img.length}:${img.slice(0, 64)}:${img.slice(-32)}` : 'noimg';
    const opts = entry.imageOptions;
    return JSON.stringify([
      'image',
      entry.paperWidth,
      opts?.grayscale ?? true,
      opts?.contrast ?? 145,
      opts?.brightness ?? 105,
      norm(opts?.headerText),
      norm(opts?.footerText),
      imgSig,
    ]);
  }
  const d = entry.data ? normalizeThermalData(entry.data) : undefined;
  if (!d) return `empty:${entry.id}`;
  return JSON.stringify([
    'text',
    entry.paperWidth,
    d.kind,
    norm(d.serviceTitle),
    norm(d.platform),
    norm(d.orderNumber),
    norm(d.date),
    norm(d.time),
    norm(d.status),
    norm(d.customerName),
    norm(d.customerAddress),
    norm(d.courier),
    Math.round(d.billAmount || 0),
    Math.round(d.receiptAdminFee || 0),
    Boolean(d.includeReceiptAdminInTotal),
    Math.round(d.adminFee || 0),
    Math.round(d.shippingFee || 0),
    Math.round(d.discount || 0),
    Boolean(d.ignoreDiscount),
    Boolean(d.autoTotal),
    d.autoTotal ? 0 : Math.round(d.manualTotal || 0),
    norm(d.note),
    d.detailRows
      .filter((r) => r.label.trim() || r.value.trim())
      .map((r) => [norm(r.label), norm(r.value)]),
    d.items.map((it) => [norm(it.name), Number(it.qty) || 0, Math.round(it.price || 0)]),
  ]);
}

export function dedupeThermalHistory(entries: ThermalHistoryEntry[]): {
  unique: ThermalHistoryEntry[];
  removedIds: string[];
} {
  const sorted = [...entries].sort(
    (a, b) => (Date.parse(b.printedAt) || 0) - (Date.parse(a.printedAt) || 0)
  );
  const seen = new Set<string>();
  const unique: ThermalHistoryEntry[] = [];
  const removedIds: string[] = [];

  for (const entry of sorted) {
    const fp = getThermalEntryFingerprint(entry);
    if (seen.has(fp)) {
      removedIds.push(entry.id);
      continue;
    }
    seen.add(fp);
    unique.push(entry);
  }
  return { unique, removedIds };
}

export function loadThermalHistory(): ThermalHistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const normalized = (parsed as ThermalHistoryEntry[]).map((entry) => ({
      ...entry,
      profileSnapshot: { ...DEFAULT_SHOP_PROFILE, ...(entry.profileSnapshot ?? {}), boldAll: true },
      data: entry.data ? normalizeThermalData(entry.data) : undefined,
    }));
    const pruned = pruneExpiredThermalHistory(normalized);
    const { unique } = dedupeThermalHistory(pruned);
    if (unique.length !== normalized.length) {
      try {
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(unique));
      } catch {
        // ignore quota errors
      }
    }
    return unique;
  } catch {
    return [];
  }
}

export function saveThermalHistory(entries: ThermalHistoryEntry[]): ThermalHistoryEntry[] {
  const { unique: fresh } = dedupeThermalHistory(pruneExpiredThermalHistory(entries));
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(fresh));
    return fresh;
  } catch {
    // If browser storage quota is tight, strip older image thumbnails first while preserving text receipts
    const lighter = fresh.map((e, idx) =>
      idx >= 5 && e.mode === 'image' && e.imageDataUrl
        ? { ...e, imageDataUrl: undefined }
        : e
    );
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(lighter));
      return lighter;
    } catch {
      const noImages = fresh.map((e) =>
        e.mode === 'image' && e.imageDataUrl ? { ...e, imageDataUrl: undefined } : e
      );
      try {
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(noImages));
        return noImages;
      } catch {
        return fresh;
      }
    }
  }
}

export function compressImageForHistory(dataUrl: string, maxWidth = 480): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const ratio = img.width > maxWidth ? maxWidth / img.width : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * ratio));
      canvas.height = Math.max(1, Math.round(img.height * ratio));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function computeThermalTotals(data: ThermalReceiptData) {
  const baseSubtotal =
    data.kind === 'bill'
      ? Math.max(0, data.billAmount)
      : data.items.reduce(
          (sum, item) => sum + Math.max(0, item.qty) * Math.max(0, item.price),
          0
        );
  const includedReceiptAdmin = data.includeReceiptAdminInTotal
    ? Math.max(0, Math.round(data.receiptAdminFee || 0))
    : 0;
  const subtotal = baseSubtotal + includedReceiptAdmin;
  const effectiveDiscount = data.ignoreDiscount ? 0 : Math.max(0, data.discount);
  const computed = Math.max(
    0,
    subtotal + Math.max(0, data.adminFee) + Math.max(0, data.shippingFee) - effectiveDiscount
  );
  const grandTotal = data.autoTotal ? computed : Math.max(0, data.manualTotal);
  return { subtotal, baseSubtotal, includedReceiptAdmin, effectiveDiscount, grandTotal, computed };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function detectPlatform(text: string): string {
  const lower = text.toLowerCase();
  if (/shopee|shopeepay|spaylater|spx|salin/.test(lower)) return 'Shopee';
  if (/tokopedia|gopay\s*coins|bebas\s*ongkir/.test(lower)) return 'Tokopedia';
  if (/tiktok\s*shop|tiktok/.test(lower)) return 'TikTok Shop';
  if (/lazada/.test(lower)) return 'Lazada';
  if (/gofood|gojek/.test(lower)) return 'GoFood';
  if (/grabfood|grab/.test(lower)) return 'Grab';
  if (/qris/.test(lower)) return 'QRIS';
  if (/bca|mandiri|bri|bni|bsi|jago|seabank/.test(lower)) return 'Transfer Bank';
  return 'Lainnya';
}

function detectPaymentMethod(text: string): string {
  const lower = text.toLowerCase();
  if (/\bcod\b|bayar\s*di\s*tempat|cash\s*on\s*delivery/.test(lower)) return 'COD';
  if (/spaylater|shopee\s*paylater/.test(lower)) return 'SPayLater';
  if (/saldo\s*shopeepay|shopeepay/.test(lower)) return 'ShopeePay';
  if (/gopay/.test(lower)) return 'GoPay';
  if (/\bovo\b/.test(lower)) return 'OVO';
  if (/\bdana\b/.test(lower)) return 'DANA';
  if (/qris/.test(lower)) return 'QRIS';
  if (/seabank/.test(lower)) return 'SeaBank';
  if (/bca/.test(lower)) return 'Transfer BCA';
  if (/mandiri/.test(lower)) return 'Transfer Mandiri';
  if (/\bbri\b/.test(lower)) return 'Transfer BRI';
  if (/\bbni\b/.test(lower)) return 'Transfer BNI';
  if (/tunai|cash/.test(lower)) return 'Tunai';
  return '';
}

function detectCourier(text: string): string {
  const lower = text.toLowerCase();
  if (/spx\s*express|shopee\s*express|\bspx\b/.test(lower)) return 'SPX Express';
  if (/j&t\s*cargo/.test(lower)) return 'J&T Cargo';
  if (/j&t|jnt/.test(lower)) return 'J&T Express';
  if (/\bjne\b/.test(lower)) return 'JNE';
  if (/sicepat/.test(lower)) return 'SiCepat';
  if (/anteraja/.test(lower)) return 'AnterAja';
  if (/gosend/.test(lower)) return 'GoSend';
  if (/grabexpress|grab\s*express/.test(lower)) return 'GrabExpress';
  return '';
}

function cleanOrderNumber(raw: string): string {
  return raw
    .replace(/\b(salin|copy)\b/gi, '')
    .replace(/[^\w/-]/g, '')
    .trim();
}

const STOP_LABEL_RE =
  /^(no\.?\s*pelanggan|idpel|nama(?:\s*pelanggan)?|periode(?:\s*tagihan)?|bl\s*\/\s*th|total(?:\s*lembar|\s*tagihan|\s*pembayaran)?|rp\s*tag|informasi\s*pembayaran|deskripsi\s*tagihan|metode\s*pembayaran|tagihan|biaya\s*admin|no\.?\s*pesanan|waktu\s*pemesanan|saldo|salin)$/i;

function extractLabeledField(lines: string[], labelRe: RegExp, allowMultiline = false): string {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(labelRe);
    if (!m) continue;
    let val = (m[1] ?? '').replace(/^[\s:=-]+/, '').trim();
    // Drop trailing OCR button text like "SALIN"
    val = val.replace(/\s+\b(SALIN|COPY)\b$/i, '').trim();

    if (!val && i + 1 < lines.length && !STOP_LABEL_RE.test(lines[i + 1].trim())) {
      val = lines[i + 1].replace(/\s+\b(SALIN|COPY)\b$/i, '').trim();
      if (allowMultiline && i + 2 < lines.length) {
        const next2 = lines[i + 2].trim();
        if (
          next2.length >= 2 &&
          next2.length <= 28 &&
          !STOP_LABEL_RE.test(next2) &&
          !/(rp\.?\s*\d|\d{6,}|total|tagihan|lembar|bl\/th|periode)/i.test(next2)
        ) {
          val = `${val} ${next2}`.replace(/-\s+/, '-');
        }
      }
    } else if (allowMultiline && val.endsWith('-') && i + 1 < lines.length) {
      const next1 = lines[i + 1].trim();
      if (!STOP_LABEL_RE.test(next1) && !/rp\.?\s*\d/i.test(next1)) {
        val = `${val}${next1}`;
      }
    }

    if (val.length >= 1) return val.slice(0, 64);
  }
  return '';
}

function extractAmountByLabel(lines: string[], labelRe: RegExp, excludeRe?: RegExp): number {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (excludeRe?.test(line)) continue;
    if (!labelRe.test(line)) continue;
    let val = extractAmountFromLine(line);
    if (val === 0 && i + 1 < lines.length && !excludeRe?.test(lines[i + 1])) {
      val = extractAmountFromLine(lines[i + 1]);
    }
    if (val > 0) return val;
  }
  return 0;
}

function isBillReceipt(rawText: string): boolean {
  return /\b(aetra|palyja|pdam|pam\s*jaya|tirta|tagihan\s*pln|rp\s*tag\s*pln|idpel|bl\s*\/\s*th|periode\s*tagihan|no\.?\s*pelanggan|total\s*lembar\s*tagihan|bpjs|indihome|biznet|myrepublic|telkom|gas\s*negara|pgn|pbb|token\s*listrik|pln\s*pascabayar)\b/i.test(
    rawText
  );
}

function detectBillServiceTitle(lines: string[], rawText: string): string {
  const known = rawText.match(
    /\b(AETRA\s+TANGERANG|AETRA\s+JAKARTA|PALYJA|PAM\s+JAYA|TAGIHAN\s+PLN|LISTRIK\s+PLN|PLN\s+PASCABAYAR|PDAM\s+[A-Z ]{2,20}|BPJS\s+KESEHATAN|BPJS\s+KETENAGAKERJAAN|INDIHOME|BIZNET|MYREPUBLIC|TELKOMSEL\s+HALO|FIRST\s+MEDIA)\b/i
  );
  if (known) {
    return known[1].replace(/\s+/g, ' ').trim().toUpperCase();
  }
  // Fallback: first clean non-status-bar header line
  for (const line of lines.slice(0, 5)) {
    const cleaned = line.replace(/^[^\p{L}\p{N}]+/u, '').trim();
    if (
      cleaned.length >= 3 &&
      cleaned.length <= 36 &&
      !/^(no\.?|idpel|nama|periode|bl\/th|rp|total|informasi|deskripsi|metode|waktu|5G|4G|\d{1,2}[:.]\d{2})/i.test(
        cleaned
      )
    ) {
      return cleaned.toUpperCase();
    }
  }
  return 'PEMBAYARAN TAGIHAN';
}

const SUMMARY_SKIP_RE =
  /^(subtotal|sub\s*total|total|grand\s*total|ongkir|ongkos\s*kirim|biaya|diskon|voucher|koin|promo|potongan|saldo|kembalian|cashback|no\.?\s*pesanan|order\s*id|tanggal|waktu|metode|pembayaran|kurir|pengiriman|status|alamat|penerima|pembeli|catatan|pesan|terima\s*kasih|salin)/i;

function extractItemsFromLines(lines: string[]): ThermalReceiptItem[] {
  const items: ThermalReceiptItem[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (SUMMARY_SKIP_RE.test(line)) continue;

    const qtyPrefix = line.match(/^(\d{1,3})\s*[x×]\s+(.+?)\s+(?:rp\.?\s*)?([0-9][0-9.,]{2,})$/i);
    if (qtyPrefix) {
      const qty = Math.max(1, Number(qtyPrefix[1]) || 1);
      const name = qtyPrefix[2].trim();
      const linePrice = extractAmountFromLine(qtyPrefix[3]);
      if (name.length >= 2 && linePrice > 0) {
        items.push({ id: makeId('ti'), name, qty, price: linePrice });
        continue;
      }
    }

    const qtyMid = line.match(/^(.+?)\s+[x×]\s*(\d{1,3})\s+(?:rp\.?\s*)?([0-9][0-9.,]{2,})$/i);
    if (qtyMid) {
      const name = qtyMid[1].trim();
      const qty = Math.max(1, Number(qtyMid[2]) || 1);
      const linePrice = extractAmountFromLine(qtyMid[3]);
      if (name.length >= 2 && linePrice > 0) {
        items.push({ id: makeId('ti'), name, qty, price: linePrice });
        continue;
      }
    }
  }
  return items.slice(0, 30);
}

export function parseMarketplaceTextToThermal(
  rawText: string,
  fileName = '',
  defaultAdminFee = 0,
  includeReceiptAdminInTotal = false,
  ignoreDiscount = false
): ThermalReceiptData {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const platform = detectPlatform(`${rawText} ${fileName}`);
  const paymentMethod = detectPaymentMethod(rawText);
  const courier = detectCourier(rawText);
  const status: ThermalReceiptData['status'] =
    paymentMethod === 'COD'
      ? 'COD'
      : /\b(selesai|completed|diterima)\b/i.test(rawText)
        ? 'SELESAI'
        : /\b(menunggu|pending|belum\s*bayar)\b/i.test(rawText)
          ? 'PROSES'
          : 'LUNAS';

  const rawOrder = extractLabeledField(
    lines,
    /(?:no\.?\s*pesanan|order\s*(?:id|no\.?)|invoice|no\.?\s*transaksi|no\.?\s*ref(?:erensi)?)\s*[:=#-]?\s*(.*)$/i
  );
  const orderNumber =
    cleanOrderNumber(rawOrder) ||
    (rawText.match(/\b(INV\/\d[\w/-]{4,}|\d{15,20})\b/)?.[1] ?? '');

  // Shared bill/order amounts — preset defaultAdminFee always overrides receipt's admin fee when set (> 0)
  const parsedAdmin = extractAmountByLabel(
    lines,
    /\b(?:biaya\s*admin|biaya\s*layanan|biaya\s*penanganan|admin)\b/i
  );
  const presetAdmin = Math.max(0, Math.round(defaultAdminFee));
  const parsedDiscount = extractAmountByLabel(lines, /(?:voucher|diskon|potongan|hemat|koin\s*shopee|promo)/i);
  const resolveEffectiveAdmin = (receiptAdmin: number) =>
    presetAdmin > 0 ? presetAdmin : includeReceiptAdminInTotal ? 0 : receiptAdmin;

  // PPOB / Bill Mode (AETRA, PDAM, PLN, BPJS, Internet, etc.) — deduplicates redundant rows!
  if (isBillReceipt(rawText)) {
    const serviceTitle = detectBillServiceTitle(lines, rawText);
    const idpel = extractLabeledField(
      lines,
      /(?:no\.?\s*pelanggan|id\s*pelanggan|idpel|no\.?\s*meter|no\.?\s*rekening|no\.?\s*tagihan|nomor\s*pelanggan)\s*[:=#-]?\s*(.*)$/i
    ).replace(/\s+/g, '');
    const customerName = extractLabeledField(
      lines,
      /^(?:nama\s*pelanggan|nama)\s*[:=-]?\s*(.*)$/i,
      true
    );
    const periode = extractLabeledField(
      lines,
      /^(?:periode\s*tagihan|bl\s*\/\s*th|bulan\s*\/?\s*tahun|periode)\s*[:=-]?\s*(.*)$/i
    );
    const lembar = extractLabeledField(
      lines,
      /^(?:total\s*lembar\s*tagihan|jml\s*lembar|lembar)\s*[:=-]?\s*(.*)$/i
    );

    // Base bill: prefer "RP TAG PLN" or plain "Tagihan" (exclude "Total Tagihan" / "Lembar Tagihan" / "Periode Tagihan")
    let billAmount =
      extractAmountByLabel(lines, /\brp\.?\s*tag(?:\s*pln)?\b/i) ||
      extractAmountByLabel(
        lines,
        /^(?:tagihan\s*pokok|tagihan|nominal\s*tagihan|jumlah\s*tagihan)\s*:?/i,
        /total\s*tagihan|lembar|periode|deskripsi/i
      );

    // Total payment on receipt (only for fallback deduction if base bill wasn't matched)
    let printedTotal = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (/(?:total\s*pembayaran|total\s*tagihan|total\s*bayar|grand\s*total)/i.test(lines[i])) {
        const val =
          extractAmountFromLine(lines[i]) ||
          (i + 1 < lines.length ? extractAmountFromLine(lines[i + 1]) : 0);
        if (val > 0) {
          printedTotal = val;
          break;
        }
      }
    }

    if (billAmount === 0 && printedTotal > 0) {
      billAmount = parsedAdmin > 0 && printedTotal > parsedAdmin ? printedTotal - parsedAdmin : printedTotal;
    }

    const receiptAdminFee =
      parsedAdmin > 0
        ? parsedAdmin
        : billAmount > 0 && printedTotal > billAmount && printedTotal - billAmount <= 50_000
          ? printedTotal - billAmount
          : 0;
    const adminFee = resolveEffectiveAdmin(receiptAdminFee);
    const includedReceiptAdmin = includeReceiptAdminInTotal ? receiptAdminFee : 0;

    const detailRows: ThermalDetailRow[] = [];
    if (idpel) {
      const label = /\bpln\b|idpel/i.test(rawText) ? 'IDPEL' : 'No. Pelanggan';
      detailRows.push({ id: makeId('r'), label, value: idpel, bold: true });
    }
    if (customerName) {
      detailRows.push({ id: makeId('r'), label: 'Nama', value: customerName, bold: true });
    }
    if (periode) {
      const pLabel = /bl\s*\/\s*th/i.test(rawText) ? 'BL/TH' : 'Periode';
      detailRows.push({ id: makeId('r'), label: pLabel, value: periode.replace(/\s+/g, ''), bold: false });
    }
    if (lembar && /^\d+$/.test(lembar) && lembar !== '1') {
      detailRows.push({ id: makeId('r'), label: 'Jml Lembar', value: `${lembar} bulan`, bold: false });
    }
    if (detailRows.length === 0) {
      detailRows.push(
        { id: makeId('r'), label: 'No. Pelanggan', value: '', bold: true },
        { id: makeId('r'), label: 'Nama', value: '', bold: true },
        { id: makeId('r'), label: 'Periode', value: '', bold: false }
      );
    }

    return {
      kind: 'bill',
      serviceTitle,
      platform,
      orderNumber,
      date: extractDateFromText(rawText),
      time: extractTimeFromText(rawText),
      customerName,
      customerAddress: '',
      courier: '',
      paymentMethod,
      status,
      detailRows,
      items: [],
      billAmount,
      receiptAdminFee,
      includeReceiptAdminInTotal,
      adminFee,
      shippingFee: 0,
      discount: parsedDiscount,
      ignoreDiscount,
      manualTotal:
        presetAdmin > 0 || includeReceiptAdminInTotal || ignoreDiscount
          ? Math.max(0, billAmount + includedReceiptAdmin + adminFee - (ignoreDiscount ? 0 : parsedDiscount))
          : printedTotal || Math.max(0, billAmount + adminFee - parsedDiscount),
      autoTotal: true,
      boldTitle: true,
      boldTotal: true,
      boldAmounts: false,
      boldStatus: true,
      boldFooter: false,
      note: '',
      rawText,
      engine: 'tesseract-ocr',
    };
  }

  // Regular Marketplace Order Mode
  const customerName = extractLabeledField(
    lines,
    /(?:nama\s*penerima|penerima|pembeli|buyer|dikirim\s*ke|kepada)\s*[:=-]?\s*(.*)$/i
  );
  const shippingFee = extractAmountByLabel(lines, /(?:subtotal\s*pengiriman|ongkos\s*kirim|ongkir|biaya\s*kirim)/i);
  const discount = parsedDiscount;

  let totalAmount = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!/(?:total\s*pembayaran|total\s*pesanan|grand\s*total|total\s*bayar|total\s*belanja|total)/i.test(lines[i])) {
      continue;
    }
    if (/subtotal\s*pengiriman|subtotal\s*produk/i.test(lines[i])) continue;
    let val = extractAmountFromLine(lines[i]);
    if (val === 0 && i + 1 < lines.length) val = extractAmountFromLine(lines[i + 1]);
    if (val > 0) {
      totalAmount = val;
      break;
    }
  }

  const parsedItems = extractItemsFromLines(lines);
  const items: ThermalReceiptItem[] =
    parsedItems.length > 0
      ? parsedItems
      : [
          {
            id: makeId('ti'),
            name: orderNumber ? `Pesanan ${platform}` : `Produk (${platform})`,
            qty: 1,
            price: totalAmount > 0 ? Math.max(0, totalAmount - parsedAdmin - shippingFee + discount) : 0,
            bold: false,
          },
        ];

  const orderAdminFee = resolveEffectiveAdmin(parsedAdmin);
  const orderIncludedAdmin = includeReceiptAdminInTotal ? parsedAdmin : 0;
  const effectiveDiscount = ignoreDiscount ? 0 : discount;
  const itemsSum = items.reduce((s, it) => s + it.qty * it.price, 0);
  const computed = Math.max(0, itemsSum + orderIncludedAdmin + orderAdminFee + shippingFee - effectiveDiscount);

  return {
    kind: 'order',
    serviceTitle: '',
    platform,
    orderNumber,
    date: extractDateFromText(rawText),
    time: extractTimeFromText(rawText),
    customerName,
    customerAddress: '',
    courier,
    paymentMethod,
    status,
    detailRows: [],
    items,
    billAmount: 0,
    receiptAdminFee: parsedAdmin,
    includeReceiptAdminInTotal,
    adminFee: orderAdminFee,
    shippingFee,
    discount,
    ignoreDiscount,
    manualTotal: presetAdmin > 0 || includeReceiptAdminInTotal || ignoreDiscount ? computed : (totalAmount || computed),
    autoTotal: true,
    boldTitle: true,
    boldTotal: true,
    boldAmounts: false,
    boldStatus: true,
    boldFooter: false,
    note: '',
    rawText,
    engine: 'tesseract-ocr',
  };
}

const THERMAL_AI_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['bill', 'order'], description: 'bill untuk tagihan PPOB seperti PLN/PDAM/AETRA/BPJS/Internet; order untuk belanja barang.' },
    service_title: { type: 'string', description: 'Nama layanan tagihan (misal AETRA TANGERANG, TAGIHAN PLN) jika kind=bill.' },
    platform: { type: 'string' },
    order_number: { type: 'string', description: 'Nomor pesanan / referensi tanpa teks SALIN.' },
    date: { type: 'string' },
    time: { type: 'string' },
    customer_name: { type: 'string' },
    customer_address: { type: 'string' },
    courier: { type: 'string' },
    payment_method: { type: 'string' },
    status: { type: 'string', enum: ['LUNAS', 'COD', 'SELESAI', 'PROSES'] },
    detail_rows: {
      type: 'array',
      description: 'Baris unik tanpa duplikat untuk kind=bill (IDPEL/No. Pelanggan, Nama, Periode/BL-TH). Jangan masukkan Total Tagihan, Tagihan, atau Biaya Admin di sini.',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['label', 'value'],
      },
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          qty: { type: 'number' },
          price: { type: 'integer' },
        },
        required: ['name', 'qty', 'price'],
      },
    },
    bill_amount: { type: 'integer', description: 'Tagihan pokok sebelum biaya admin (untuk kind=bill).' },
    admin_fee: { type: 'integer', description: 'Biaya admin jika tertera (0 jika tidak ada).' },
    shipping_fee: { type: 'integer' },
    discount: { type: 'integer' },
    total_amount: { type: 'integer' },
  },
  required: ['kind', 'platform', 'total_amount'],
};

export async function parseScreenshotForThermal(
  file: File,
  options: {
    geminiApiKey?: string;
    defaultAdminFee?: number;
    includeReceiptAdminInTotal?: boolean;
    ignoreDiscount?: boolean;
    onProgress?: (pct: number, status: string) => void;
  }
): Promise<ThermalReceiptData> {
  const mime = file.type || (file.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
  if (mime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    throw new Error('Gunakan gambar/screenshot (PNG, JPG, WebP).');
  }

  const fallbackAdmin = Math.max(0, options.defaultAdminFee ?? 0);
  const includeReceiptAdmin = Boolean(options.includeReceiptAdminInTotal);
  const ignoreDiscount = Boolean(options.ignoreDiscount);
  const mapParsedThermal = (
    parsed: {
      kind?: ThermalReceiptKind;
      service_title?: string;
      platform?: string;
      order_number?: string;
      date?: string;
      time?: string;
      customer_name?: string;
      customer_address?: string;
      courier?: string;
      payment_method?: string;
      status?: ThermalReceiptData['status'];
      detail_rows?: Array<{ label: string; value: string }>;
      items?: Array<{ name: string; qty: number; price: number }>;
      bill_amount?: number;
      admin_fee?: number;
      shipping_fee?: number;
      discount?: number;
      total_amount?: number;
    },
    engine: 'gemini' | 'deepseek',
    engineLabel?: string
  ): ThermalReceiptData => {
    const parsedAdmin = Math.max(0, Math.round(Number(parsed.admin_fee) || 0));
    const shippingFee = Math.max(0, Math.round(Number(parsed.shipping_fee) || 0));
    const discount = Math.max(0, Math.round(Number(parsed.discount) || 0));
    const parsedTotal = Math.max(0, Math.round(Number(parsed.total_amount) || 0));
    const kind: ThermalReceiptKind = parsed.kind === 'order' ? 'order' : 'bill';
    const detailRows: ThermalDetailRow[] = (parsed.detail_rows ?? []).map((r) => ({
      id: makeId('r'),
      label: r.label,
      value: r.value,
      bold: /idpel|pelanggan|nama/i.test(r.label),
    }));
    const rawBillAmount = Math.max(0, Math.round(Number(parsed.bill_amount) || 0));
    const billAmount =
      rawBillAmount > 0
        ? rawBillAmount
        : kind === 'bill' && parsedTotal > 0
          ? parsedAdmin > 0 && parsedTotal > parsedAdmin
            ? parsedTotal - parsedAdmin
            : parsedTotal
          : 0;
    const receiptAdminFee =
      parsedAdmin > 0
        ? parsedAdmin
        : kind === 'bill' && billAmount > 0 && parsedTotal > billAmount && parsedTotal - billAmount <= 50_000
          ? parsedTotal - billAmount
          : 0;
    const effectiveAdmin =
      fallbackAdmin > 0 ? fallbackAdmin : includeReceiptAdmin ? 0 : receiptAdminFee;
    const includedReceiptAdmin = includeReceiptAdmin ? receiptAdminFee : 0;
    const parsedItems: ThermalReceiptItem[] = (parsed.items ?? []).map((it, idx) => ({
      id: makeId('ti'),
      name: it.name || `Item ${idx + 1}`,
      qty: Math.max(1, Number(it.qty) || 1),
      price: Math.max(0, Math.round(Number(it.price) || 0)),
      bold: false,
    }));
    const items: ThermalReceiptItem[] =
      kind === 'order' && parsedItems.length === 0
        ? [
            {
              id: makeId('ti'),
              name: 'Pesanan',
              qty: 1,
              price: Math.max(0, parsedTotal - parsedAdmin - shippingFee + discount),
              bold: false,
            },
          ]
        : parsedItems;
    const subtotal =
      (kind === 'bill'
        ? billAmount
        : items.reduce((s, it) => s + Math.max(0, it.qty) * Math.max(0, it.price), 0)) +
      includedReceiptAdmin;
    const effectiveDiscount = ignoreDiscount ? 0 : discount;
    const computedTotal = Math.max(0, subtotal + effectiveAdmin + shippingFee - effectiveDiscount);

    return {
      kind,
      serviceTitle: parsed.service_title || (kind === 'bill' ? 'PEMBAYARAN TAGIHAN' : ''),
      platform: parsed.platform || 'Shopee',
      orderNumber: cleanOrderNumber(parsed.order_number || ''),
      date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.date ?? '') ? parsed.date! : getTodayDateStr(),
      time: /^\d{2}:\d{2}$/.test(parsed.time ?? '') ? parsed.time! : getCurrentTimeStr(),
      customerName: parsed.customer_name || '',
      customerAddress: parsed.customer_address || '',
      courier: parsed.courier || '',
      paymentMethod: parsed.payment_method || '',
      status: parsed.status ?? 'LUNAS',
      detailRows:
        kind === 'bill' && detailRows.length === 0
          ? [{ id: makeId('r'), label: 'No. Pelanggan', value: '', bold: true }]
          : detailRows,
      items,
      billAmount,
      receiptAdminFee,
      includeReceiptAdminInTotal: includeReceiptAdmin,
      adminFee: effectiveAdmin,
      shippingFee,
      discount,
      ignoreDiscount,
      manualTotal:
        fallbackAdmin > 0 || includeReceiptAdmin || ignoreDiscount
          ? computedTotal
          : parsedTotal || computedTotal,
      autoTotal: true,
      boldTitle: true,
      boldTotal: true,
      boldAmounts: false,
      boldStatus: true,
      boldFooter: false,
      note: '',
      engine,
      engineLabel,
    };
  };

  // 1) Preferred secure path: Supabase Edge Function `receipt-ai` (Gemini Flash-Lite -> Carbon -> DeepSeek)
  if (mime.startsWith('image/')) {
    options.onProgress?.(15, 'Mengompresi & membaca dengan AI server...');
    const prepared = await compressImageForAi(file, 1280, 0.82);
    const edgeRes = await callReceiptAiEdge({
      mode: 'thermal',
      base64: prepared.base64,
      mimeType: prepared.mimeType,
    });
    if (edgeRes.ok) {
      return mapParsedThermal(edgeRes.data as Parameters<typeof mapParsedThermal>[0], edgeRes.engine, edgeRes.engineLabel);
    }
    if (edgeRes.error !== 'Belum login Supabase' && edgeRes.error !== 'Offline') {
      console.warn('receipt-ai thermal fallback ke OCR lokal:', edgeRes.error);
    }
  }

  // 2) Legacy optional browser Gemini key fallback
  const apiKey = options.geminiApiKey?.trim();
  if (apiKey && mime.startsWith('image/')) {
    options.onProgress?.(25, 'Membaca dengan AI Gemini...');
    const prepared = await compressImageForAi(file, 1280, 0.82);
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'Api-Revision': '2026-05-20',
      },
      body: JSON.stringify({
        model: 'gemini-3.5-flash-lite',
        input: [
          { type: 'image', data: prepared.base64, mime_type: prepared.mimeType },
          {
            type: 'text',
            text: 'Ekstrak screenshot tagihan/struk (PLN, PDAM, AETRA, BPJS, atau pesanan Shopee/Tokopedia) untuk cetak thermal. Hapus informasi duplikat (misal Total Tagihan muncul dua kali, Tagihan diulang di Deskripsi, atau tombol SALIN). Untuk tagihan PPOB set kind=bill, masukkan field unik ke detail_rows (IDPEL/No. Pelanggan, Nama, Periode/BL/TH), taruh tagihan pokok di bill_amount, biaya admin di admin_fee.',
          },
        ],
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: THERMAL_AI_SCHEMA,
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini gagal (${res.status}). Kosongkan API key untuk pakai OCR lokal gratis.`);
    }
    const payload = (await res.json()) as Record<string, unknown>;
    const parsed = JSON.parse(extractTextFromInteraction(payload)) as Parameters<typeof mapParsedThermal>[0];
    return mapParsedThermal(parsed, 'gemini', 'Gemini AI');
  }

  const ocrText = await runTesseractOcr(file, options.onProgress);
  return parseMarketplaceTextToThermal(ocrText, file.name, fallbackAdmin, includeReceiptAdmin, ignoreDiscount);
}

function padPair(left: string, right: string, cols: number): string {
  const maxLeft = Math.max(4, cols - right.length - 1);
  const clippedLeft = left.length > maxLeft ? left.slice(0, maxLeft) : left;
  return `${clippedLeft}${' '.repeat(Math.max(1, cols - clippedLeft.length - right.length))}${right}`;
}

function centerLine(text: string, cols: number): string {
  const s = text.slice(0, cols);
  const pad = Math.max(0, Math.floor((cols - s.length) / 2));
  return `${' '.repeat(pad)}${s}`;
}

export function formatThermalPlainText(
  profile: ThermalShopProfile,
  data: ThermalReceiptData,
  width: ThermalPaperWidth
): string {
  const cols = width === '58' ? 32 : 48;
  const sep = '-'.repeat(cols);
  const dbl = '='.repeat(cols);
  const { subtotal, effectiveDiscount, grandTotal } = computeThermalTotals(data);
  const lines: string[] = [];

  if (profile.showHeader) {
    if (profile.shopName.trim()) lines.push(centerLine(profile.shopName.trim().toUpperCase(), cols));
    if (profile.address.trim()) lines.push(centerLine(profile.address.trim(), cols));
    if (profile.phone.trim()) lines.push(centerLine(`Telp/WA: ${profile.phone.trim()}`, cols));
    lines.push(dbl);
  }

  if (data.kind === 'bill' && data.serviceTitle.trim()) {
    lines.push(centerLine(data.serviceTitle.trim().toUpperCase(), cols));
    lines.push(sep);
  }

  if (profile.showOrderMeta) {
    if (profile.showPlatform && data.platform) lines.push(padPair('Platform', data.platform, cols));
    if (data.orderNumber) lines.push(padPair('No. Ref', data.orderNumber, cols));
    lines.push(padPair('Tanggal', `${data.date} ${data.time}`, cols));
    if (data.kind === 'order' && data.courier) lines.push(padPair('Kurir', data.courier, cols));
    if (profile.showPaymentMethod && data.paymentMethod) {
      lines.push(padPair('Bayar', data.paymentMethod, cols));
    }
    lines.push(sep);
  }

  if (data.kind === 'bill') {
    for (const row of data.detailRows) {
      if (!row.label.trim() && !row.value.trim()) continue;
      lines.push(padPair(row.label.trim(), row.value.trim(), cols));
    }
    lines.push(sep);
    lines.push(padPair('Tagihan', `Rp${formatNumber(subtotal)}`, cols));
  } else {
    if (profile.showCustomer && (data.customerName.trim() || data.customerAddress.trim())) {
      if (data.customerName.trim()) lines.push(`Penerima: ${data.customerName.trim()}`);
      if (data.customerAddress.trim()) lines.push(data.customerAddress.trim());
      lines.push(sep);
    }
    for (const item of data.items) {
      const name = item.name.trim() || 'Item';
      const qty = Math.max(0, item.qty);
      const price = Math.max(0, item.price);
      lines.push(name.slice(0, cols));
      lines.push(padPair(`  ${qty} x ${formatNumber(price)}`, `Rp${formatNumber(qty * price)}`, cols));
    }
    lines.push(sep);
    lines.push(padPair('Subtotal', `Rp${formatNumber(subtotal)}`, cols));
  }

  if (data.shippingFee > 0) lines.push(padPair('Ongkir', `Rp${formatNumber(data.shippingFee)}`, cols));
  if (data.adminFee > 0) lines.push(padPair('Biaya Admin', `Rp${formatNumber(data.adminFee)}`, cols));
  if (effectiveDiscount > 0) lines.push(padPair('Diskon/Voucher', `-Rp${formatNumber(effectiveDiscount)}`, cols));
  lines.push(dbl);
  lines.push(padPair('TOTAL BAYAR', `Rp${formatNumber(grandTotal)}`, cols));
  lines.push(dbl);

  if (profile.showStatus) lines.push(centerLine(`[ ${data.status} ]`, cols));
  if (data.note.trim()) lines.push(`Catatan: ${data.note.trim()}`);
  if (profile.showFooter && profile.footer.trim()) {
    lines.push('');
    lines.push(centerLine(profile.footer.trim(), cols));
  }

  return lines.join('\n');
}

function buildFontPx(fontSize: ThermalFontSize, width: ThermalPaperWidth): number {
  if (width === '80') return fontSize === 'sm' ? 11 : fontSize === 'lg' ? 14 : 12.5;
  return fontSize === 'sm' ? 9.5 : fontSize === 'lg' ? 12.5 : 11;
}

export function buildThermalFilename(data: ThermalReceiptData, ext = 'png'): string {
  const sanitize = (s: string) =>
    s
      .replace(/[<>:"/\\|?*\x00-\x1F]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s.-]+|[\s.-]+$/g, '');

  const rawTitle = (data.kind === 'bill' ? data.serviceTitle : data.platform) || 'Struk';
  let prefix = sanitize(rawTitle);
  if (/pln/i.test(prefix)) {
    prefix = /token/i.test(prefix) ? 'Token PLN' : 'PLN';
  } else if (prefix.length > 26) {
    prefix = prefix.slice(0, 26).trim();
  }

  let subject = '';
  if (data.kind === 'bill') {
    const nameRow = data.detailRows.find(
      (r) =>
        /nama(\s*pelanggan)?|atas\s*nama|pemilik|penerima/i.test(r.label) &&
        r.value.trim()
    );
    const idRow = data.detailRows.find(
      (r) =>
        /id\s*pel|no\.?\s*pel|nomor\s*pel|no\.?\s*meter|no\.?\s*rekening|id\s*tagihan|no\.?\s*kontrak|no\.?\s*va/i.test(
          r.label
        ) && r.value.trim()
    );
    subject = sanitize(nameRow?.value || idRow?.value || data.orderNumber || '');
  } else {
    subject = sanitize(data.customerName || data.orderNumber || '');
  }

  if (subject.length > 40) subject = subject.slice(0, 40).trim();
  const datePart = sanitize((data.date || '').replace(/\//g, '-'));
  const main = subject ? `${prefix || 'Struk'} - ${subject}` : prefix || 'Struk';
  const base = sanitize(datePart ? `${main} ${datePart}` : main) || 'Struk-Thermal';
  const cleanExt = ext.replace(/^\.+/, '').trim();
  return cleanExt ? `${base}.${cleanExt}` : base;
}

export function printThermalTextReceipt(
  profile: ThermalShopProfile,
  data: ThermalReceiptData,
  width: ThermalPaperWidth,
  fontSize: ThermalFontSize
) {
  const { subtotal, effectiveDiscount, grandTotal } = computeThermalTotals(data);
  const mm = width === '58' ? '58mm' : '80mm';
  const bodyMm = width === '58' ? '52mm' : '72mm';
  const px = buildFontPx(fontSize, width);
  const bAll = profile.boldAll;

  const detailRowsHtml = data.detailRows
    .filter((r) => r.label.trim() || r.value.trim())
    .map(
      (r) => `<div class="row${r.bold || bAll ? ' bold' : ''}">
        <span>${escapeHtml(r.label)}</span>
        <span class="val-wrap">${escapeHtml(r.value)}</span>
      </div>`
    )
    .join('');

  const itemsHtml = data.items
    .map((it) => {
      const qty = Math.max(0, it.qty);
      const price = Math.max(0, it.price);
      const cls = it.bold || bAll ? ' bold' : '';
      return `<div class="item${cls}">
        <div class="item-name">${escapeHtml(it.name || 'Item')}</div>
        <div class="row"><span>${qty} x ${formatNumber(price)}</span><span>Rp${formatNumber(qty * price)}</span></div>
      </div>`;
    })
    .join('');

  const amtCls = data.boldAmounts || bAll ? ' bold' : '';
  const html = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(buildThermalFilename(data, ''))}</title>
<style>
  @page { size: ${mm} auto; margin: 0; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 3mm 3mm 6mm;
    width: ${mm};
    font-family: 'Courier New', Courier, monospace;
    font-size: ${px}px;
    font-weight: ${bAll ? '700' : '400'};
    line-height: 1.38;
    color: #000;
    background: #fff;
  }
  .wrap { width: ${bodyMm}; margin: 0 auto; }
  .center { text-align: center; }
  .bold { font-weight: 800; }
  .shop { font-size: ${px + 2}px; font-weight: 800; letter-spacing: 0.3px; }
  .service { font-size: ${px + 0.5}px; margin: 3px 0; letter-spacing: 0.3px; }
  .hr { border-top: 1px dashed #000; margin: 5px 0; }
  .hr-dbl { border-top: 2px solid #000; margin: 5px 0; }
  .row { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
  .row span:last-child { text-align: right; }
  .val-wrap { word-break: break-word; max-width: 62%; }
  .item { margin-bottom: 4px; }
  .item-name { word-break: break-word; }
  .total { font-size: ${px + 1.5}px; }
  .status { margin: 6px 0; padding: 2px 8px; border: 1.5px solid #000; display: inline-block; }
  .note { margin-top: 5px; font-size: ${Math.max(8.5, px - 0.5)}px; word-break: break-word; }
</style>
</head>
<body>
  <div class="wrap">
    ${
      profile.showHeader
        ? `<div class="center">
            ${profile.shopName ? `<div class="shop">${escapeHtml(profile.shopName.toUpperCase())}</div>` : ''}
            ${profile.address ? `<div>${escapeHtml(profile.address)}</div>` : ''}
            ${profile.phone ? `<div>Telp/WA: ${escapeHtml(profile.phone)}</div>` : ''}
           </div><div class="hr-dbl"></div>`
        : ''
    }
    ${
      data.kind === 'bill' && data.serviceTitle.trim()
        ? `<div class="center service${data.boldTitle || bAll ? ' bold' : ''}">${escapeHtml(data.serviceTitle.toUpperCase())}</div><div class="hr"></div>`
        : ''
    }
    ${
      profile.showOrderMeta
        ? `${profile.showPlatform && data.platform ? `<div class="row"><span>Platform</span><span>${escapeHtml(data.platform)}</span></div>` : ''}
           ${data.orderNumber ? `<div class="row"><span>No. Ref</span><span class="val-wrap">${escapeHtml(data.orderNumber)}</span></div>` : ''}
           <div class="row"><span>Tanggal</span><span>${escapeHtml(data.date)} ${escapeHtml(data.time)}</span></div>
           ${data.kind === 'order' && data.courier ? `<div class="row"><span>Kurir</span><span>${escapeHtml(data.courier)}</span></div>` : ''}
           ${profile.showPaymentMethod && data.paymentMethod ? `<div class="row"><span>Bayar</span><span>${escapeHtml(data.paymentMethod)}</span></div>` : ''}
           <div class="hr"></div>`
        : ''
    }
    ${
      data.kind === 'bill'
        ? `${detailRowsHtml}<div class="hr"></div>
           <div class="row${amtCls}"><span>Tagihan</span><span>Rp${formatNumber(subtotal)}</span></div>`
        : `${
            profile.showCustomer && (data.customerName || data.customerAddress)
              ? `<div class="note">
                  ${data.customerName ? `<div><strong>Penerima:</strong> ${escapeHtml(data.customerName)}</div>` : ''}
                  ${data.customerAddress ? `<div>${escapeHtml(data.customerAddress)}</div>` : ''}
                 </div><div class="hr"></div>`
              : ''
          }
          ${itemsHtml}<div class="hr"></div>
          <div class="row${amtCls}"><span>Subtotal</span><span>Rp${formatNumber(subtotal)}</span></div>`
    }
    ${data.shippingFee > 0 ? `<div class="row${amtCls}"><span>Ongkir</span><span>Rp${formatNumber(data.shippingFee)}</span></div>` : ''}
    ${data.adminFee > 0 ? `<div class="row${amtCls}"><span>Biaya Admin</span><span>Rp${formatNumber(data.adminFee)}</span></div>` : ''}
    ${effectiveDiscount > 0 ? `<div class="row${amtCls}"><span>Diskon/Voucher</span><span>-Rp${formatNumber(effectiveDiscount)}</span></div>` : ''}
    <div class="hr-dbl"></div>
    <div class="row total${data.boldTotal || bAll ? ' bold' : ''}"><span>TOTAL BAYAR</span><span>Rp${formatNumber(grandTotal)}</span></div>
    <div class="hr-dbl"></div>
    ${profile.showStatus ? `<div class="center"><span class="status${data.boldStatus || bAll ? ' bold' : ''}">${escapeHtml(data.status)}</span></div>` : ''}
    ${data.note ? `<div class="note"><strong>Catatan:</strong> ${escapeHtml(data.note)}</div>` : ''}
    ${profile.showFooter && profile.footer ? `<div class="center note${data.boldFooter || bAll ? ' bold' : ''}" style="margin-top:8px;">${escapeHtml(profile.footer)}</div>` : ''}
  </div>
  <script>window.onload = function() { setTimeout(function(){ window.print(); }, 180); };</script>
</body>
</html>`;

  const win = window.open('', '_blank', 'width=420,height=680');
  if (win) {
    win.document.open();
    win.document.write(html);
    win.document.close();
  }
}

export function printThermalImage(
  imageDataUrl: string,
  options: {
    width: ThermalPaperWidth;
    grayscale: boolean;
    contrast: number;
    brightness: number;
    headerText?: string;
    footerText?: string;
  }
) {
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(imageDataUrl)) {
    return;
  }
  const mm = options.width === '58' ? '58mm' : '80mm';
  const contrast = Math.min(300, Math.max(50, Math.round(options.contrast)));
  const brightness = Math.min(200, Math.max(50, Math.round(options.brightness)));
  const filter = `${options.grayscale ? 'grayscale(100%) ' : ''}contrast(${contrast}%) brightness(${brightness}%)`;

  const html = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>Cetak Gambar Thermal ${mm}</title>
<style>
  @page { size: ${mm} auto; margin: 0; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 2mm 2mm 5mm;
    width: ${mm};
    background: #fff;
    color: #000;
    font-family: 'Courier New', Courier, monospace;
    font-size: 10px;
    text-align: center;
  }
  img { width: 100%; height: auto; display: block; filter: ${filter}; }
  .txt { margin: 4px 0; font-weight: 700; word-break: break-word; }
</style>
</head>
<body>
  ${options.headerText ? `<div class="txt">${escapeHtml(options.headerText)}</div>` : ''}
  <img src="${imageDataUrl}" alt="Struk" />
  ${options.footerText ? `<div class="txt">${escapeHtml(options.footerText)}</div>` : ''}
  <script>window.onload = function() { setTimeout(function(){ window.print(); }, 220); };</script>
</body>
</html>`;

  const win = window.open('', '_blank', 'width=420,height=680');
  if (win) {
    win.document.open();
    win.document.write(html);
    win.document.close();
  }
}
