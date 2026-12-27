import { callReceiptAiEdge } from '../services/receiptAiClient';
import type { Category, IntegrationConfig, ReceiptItem, Wallet } from '../types/finance';
import { pickDefaultWallet } from './financeCalc';
import { getCurrentTimeStr, getTodayDateStr } from './format';
import { matchCategoryByText, matchWalletByText } from './telegramParser';

export interface ParsedReceiptResult {
  merchant: string;
  totalAmount: number;
  date: string;
  time: string;
  type: 'expense' | 'income';
  walletId?: string;
  categoryId?: string;
  subCategoryId?: string;
  note: string;
  items: ReceiptItem[];
  fileName: string;
  mimeType: string;
  engine: 'gemini' | 'deepseek' | 'tesseract-ocr' | 'local-parser';
  engineLabel?: string;
  rawText?: string;
}

export const RECEIPT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    merchant: { type: 'string', description: 'Nama toko, restoran, atau penerima di screenshot.' },
    total_amount: { type: 'integer', description: 'Total akhir pembayaran dalam Rupiah (bilangan bulat).' },
    date: { type: 'string', description: 'Tanggal transaksi format YYYY-MM-DD jika terbaca, kosong jika tidak ada.' },
    time: { type: 'string', description: 'Jam transaksi format HH:mm jika terbaca, kosong jika tidak ada.' },
    transaction_type: { type: 'string', enum: ['expense', 'income'], description: 'expense untuk struk belanja/bayar, income untuk bukti transfer masuk.' },
    category_hint: { type: 'string', description: 'Kategori pengeluaran/pemasukan yang paling cocok dalam Bahasa Indonesia.' },
    payment_method: { type: 'string', description: 'Metode pembayaran jika tertera (misal: BCA, GoPay, QRIS, Tunai, Kartu Kredit).' },
    items: {
      type: 'array',
      description: 'Daftar item pada struk jika ada.',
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
    summary_note: { type: 'string', description: 'Catatan ringkas 1 baris tentang transaksi.' },
  },
  required: ['merchant', 'total_amount', 'transaction_type', 'summary_note'],
};

const MONTH_MAP: Record<string, string> = {
  jan: '01', januari: '01', january: '01',
  feb: '02', februari: '02', february: '02',
  mar: '03', maret: '03', march: '03',
  apr: '04', april: '04',
  mei: '05', may: '05',
  jun: '06', juni: '06', june: '06',
  jul: '07', juli: '07', july: '07',
  agu: '08', agustus: '08', aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  okt: '10', oktober: '10', oct: '10', october: '10',
  nov: '11', november: '11',
  des: '12', desember: '12', dec: '12', december: '12',
};

const BOILERPLATE_LINE_RE =
  /^(pembayaran|transaksi|transfer|status|berhasil|sukses|success|completed|detail|rincian|bukti|resi|struk|no\.?\s*ref|id\s*transaksi|tanggal|waktu|metode|sumber|rp\.?\s*[\d.,]+|\d{1,2}[:.]\d{2}|wib|wita|wit|selesai|terima kasih|m-transfer|qris|halo|hai)/i;

const STATUS_BAR_LINE_RE =
  /^(?:[•·|lI\s]*\d{1,2}[:.]\d{2}\s*)?(?:(?:5G|4G\+?|LTE|3G|H\+?|E|VoLTE|Wi-?Fi)\b[\s\d%•·|]*){1,}$|^(?:[•·|]+\s*)+$|^\d{1,3}\s*%$/i;

function isNoiseMerchantLine(line: string): boolean {
  const cleaned = line.trim();
  if (cleaned.length < 3 || cleaned.length > 48) return true;
  if (BOILERPLATE_LINE_RE.test(cleaned)) return true;
  if (STATUS_BAR_LINE_RE.test(cleaned)) return true;
  if (/^[\d\s.,:/%|-]+$/.test(cleaned)) return true;
  // Pure carrier/signal tokens like "5G 36", "4G LTE 85"
  if (/^(?:5G|4G\+?|LTE|3G|WIFI|VOLTE|TELKOMSEL|INDOSAT|XL|TRI|SMARTFREN)[\s\d%•·|]*$/i.test(cleaned)) return true;
  return false;
}

const NOISE_AMOUNT_LINE_RE = /\b(saldo|kembalian|kembali|tunai|cash|limit|diskon|hemat|poin|cashback\s*diperoleh|biaya\s*admin|admin)\b/i;

export function parseIdrNumber(raw: string): number {
  let clean = raw.trim().replace(/\s+/g, '');
  // Drop trailing decimals like ",00" or ".00"
  clean = clean.replace(/[.,]\d{2}$/, '');
  const digits = clean.replace(/[.,]/g, '');
  const val = Number(digits);
  if (!Number.isFinite(val) || val <= 0 || val > 10_000_000_000) return 0;
  return Math.round(val);
}

export function extractAmountFromLine(line: string): number {
  const rpMatch = line.match(/(?:rp\.?|idr)\s*([0-9][0-9.,\s]{2,})/i);
  if (rpMatch) {
    const val = parseIdrNumber(rpMatch[1]);
    if (val > 0) return val;
  }
  const thousandMatch = line.match(/\b(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?)\b/);
  if (thousandMatch) {
    const val = parseIdrNumber(thousandMatch[1]);
    if (val > 0) return val;
  }
  const plainMatch = line.match(/\b(\d{4,9})\b/);
  if (plainMatch) {
    const val = Number(plainMatch[1]);
    if (val > 0 && val < 10_000_000_000) return val;
  }
  return 0;
}

export function extractDateFromText(text: string): string {
  // YYYY-MM-DD
  const iso = text.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])\b/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = text.match(/\b(0?[1-9]|[12]\d|3[01])[-/](0?[1-9]|1[0-2])[-/](20\d{2})\b/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  // DD Mon YYYY (e.g. 22 Des 2026, 22 December 2026)
  const mon = text.match(/\b(0?[1-9]|[12]\d|3[01])\s+([A-Za-z]{3,9})\.?\s+(20\d{2})\b/);
  if (mon) {
    const mm = MONTH_MAP[mon[2].toLowerCase()];
    if (mm) return `${mon[3]}-${mm}-${mon[1].padStart(2, '0')}`;
  }
  return getTodayDateStr();
}

export function extractTimeFromText(text: string): string {
  // Priority 1: timestamp explicitly tagged with WIB/WITA/WIT (avoids phone status bar clock)
  const tzMatch = text.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)(?:[:.]\d{2})?\s*(?:wib|wita|wit)\b/i);
  if (tzMatch) {
    return `${tzMatch[1].padStart(2, '0')}:${tzMatch[2]}`;
  }
  // Priority 2: timestamp on the same line as a date
  for (const line of text.split(/\r?\n/)) {
    if (/(20\d{2}|\b[A-Za-z]{3,9}\.?\s+20\d{2}\b|\d{1,2}[-/]\d{1,2}[-/]20\d{2})/.test(line)) {
      const m = line.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
      if (m) return `${m[1].padStart(2, '0')}:${m[2]}`;
    }
  }
  // Priority 3: skip top status bar line when falling back to bare HH:mm
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const body = lines.length > 1 && /^\d{1,2}[:.]\d{2}\b/.test(lines[0]) ? lines.slice(1).join('\n') : text;
  const m = body.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
  if (m) {
    return `${m[1].padStart(2, '0')}:${m[2]}`;
  }
  return getCurrentTimeStr();
}

function extractMerchantFromLines(lines: string[], fallbackName: string): string {
  const labelRe = /^(?:merchant|nama\s*merchant|penerima|kepada|tujuan|bayar\s*ke|pembayaran\s*ke|toko|outlet|store|ke)\s*[:=-]?\s*(.*)$/i;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(labelRe);
    if (!m) continue;
    const inline = m[1].trim();
    if (inline.length >= 2 && !/^rp\.?\s*\d/i.test(inline) && !isNoiseMerchantLine(inline)) {
      return inline.slice(0, 48);
    }
    const next = lines[i + 1]?.trim();
    if (next && next.length >= 2 && !isNoiseMerchantLine(next) && !/^rp\.?\s*\d/i.test(next)) {
      return next.slice(0, 48);
    }
  }

  for (const line of lines.slice(0, 12)) {
    const cleaned = line.replace(/^[^\p{L}\p{N}]+/u, '').trim();
    if (isNoiseMerchantLine(cleaned)) continue;
    return cleaned;
  }

  return fallbackName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Screenshot Struk';
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Downscales large Retina/desktop screenshots to a crisp JPEG (max 1280px) before sending
 * to Vision AI, reducing 3-5 MB PNG uploads down to ~100-180 KB for much lower latency.
 */
export async function compressImageForAi(
  file: File,
  maxDimension = 1280,
  quality = 0.82
): Promise<{ base64: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' }> {
  const rawMime = (file.type || (file.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg')).toLowerCase();
  const fallbackMime: 'image/jpeg' | 'image/png' | 'image/webp' =
    rawMime === 'image/png' || rawMime === 'image/webp' ? rawMime : 'image/jpeg';

  // Skip canvas work if already small JPEG/WebP (< 220 KB) or no browser DOM
  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    (file.size > 0 && file.size <= 220_000 && fallbackMime !== 'image/png')
  ) {
    return { base64: await fileToBase64(file), mimeType: fallbackMime };
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Gagal decode gambar'));
        el.src = objectUrl;
      });
      const longest = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
      const scale = longest > maxDimension ? maxDimension / longest : 1;
      const targetW = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      const targetH = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { base64: await fileToBase64(file), mimeType: fallbackMime };
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const commaIdx = dataUrl.indexOf(',');
      const compressedBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      if (compressedBase64.length > 0) {
        return { base64: compressedBase64, mimeType: 'image/jpeg' };
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    // Fallback to raw base64
  }

  return { base64: await fileToBase64(file), mimeType: fallbackMime };
}

export function extractTextFromInteraction(payload: Record<string, unknown>): string {
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text;
  }
  const steps = Array.isArray(payload.steps) ? payload.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i] as { type?: string; content?: Array<{ type?: string; text?: string }> };
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      const texts = step.content
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text!);
      if (texts.length > 0) return texts.join('\n');
    }
  }
  const outputs = Array.isArray(payload.outputs) ? payload.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i--) {
    const out = outputs[i] as { type?: string; text?: string };
    if (out?.type === 'text' && typeof out.text === 'string') return out.text;
  }
  throw new Error('Respon Gemini tidak berisi teks JSON struk.');
}

interface TesseractLoggerMsg {
  status?: string;
  progress?: number;
}

interface TesseractWorker {
  recognize: (image: File) => Promise<{ data?: { text?: string } }>;
  terminate: () => Promise<void>;
}

interface TesseractModule {
  createWorker: (
    lang: string,
    oem?: number,
    options?: { logger?: (m: TesseractLoggerMsg) => void }
  ) => Promise<TesseractWorker>;
}

const TESSERACT_CDN_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js';

async function loadTesseract(): Promise<TesseractModule> {
  const mod = (await import(/* @vite-ignore */ TESSERACT_CDN_URL)) as TesseractModule & {
    default?: TesseractModule;
  };
  const api = typeof mod.createWorker === 'function' ? mod : mod.default;
  if (!api || typeof api.createWorker !== 'function') {
    throw new Error('Gagal memuat library OCR Tesseract.js.');
  }
  return api;
}

export async function runTesseractOcr(
  file: File,
  onProgress?: (pct: number, status: string) => void
): Promise<string> {
  onProgress?.(5, 'Memuat OCR lokal...');
  const { createWorker } = await loadTesseract();
  const worker = await createWorker('eng', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(Math.round(m.progress * 100), 'Membaca teks screenshot...');
      } else if (m.status === 'loading language traineddata') {
        onProgress?.(10, 'Menyiapkan data OCR...');
      }
    },
  });

  try {
    const { data } = await worker.recognize(file);
    return data?.text ?? '';
  } finally {
    await worker.terminate();
  }
}

/**
 * Parses a receipt/transfer screenshot image (PNG/JPG/WebP).
 * - If Gemini API Key is set: uses Gemini AI for structured JSON extraction.
 * - Otherwise (default, 100% open-source & private): runs local Tesseract.js OCR right in the browser!
 */
export async function parseReceiptFile(
  file: File,
  options: {
    geminiApiKey?: string;
    integration?: IntegrationConfig;
    wallets: Wallet[];
    categories: Category[];
    onProgress?: (pct: number, status: string) => void;
  }
): Promise<ParsedReceiptResult> {
  const mime = file.type || (file.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
  const isPdf = mime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  const isImage = mime.startsWith('image/');
  const isText = mime.startsWith('text/') || file.name.endsWith('.txt') || file.name.endsWith('.json');

  if (isPdf) {
    throw new Error('Fokus saat ini khusus gambar/screenshot (PNG, JPG, WebP). Silakan screenshot bukti pembayarannya lalu unggah.');
  }

  // Plain text receipt (100% offline)
  if (isText) {
    const textContent = await file.text();
    return parsePlainTextReceipt(textContent, file.name, mime, options.wallets, options.categories);
  }

  const mapStructuredReceipt = (
    parsed: {
      merchant?: string;
      total_amount?: number;
      date?: string;
      time?: string;
      transaction_type?: 'expense' | 'income';
      category_hint?: string;
      payment_method?: string;
      items?: ReceiptItem[];
      summary_note?: string;
    },
    engine: 'gemini' | 'deepseek',
    engineLabel?: string
  ): ParsedReceiptResult => {
    const txType = parsed.transaction_type === 'income' ? 'income' : 'expense';
    const matchedCat = matchCategoryByText(
      `${parsed.category_hint ?? ''} ${parsed.merchant ?? ''} ${parsed.summary_note ?? ''}`,
      options.categories,
      txType
    );
    const matchedWallet =
      matchWalletByText(parsed.payment_method ?? '', options.wallets) ??
      pickDefaultWallet(options.wallets);

    return {
      merchant: parsed.merchant || 'Merchant Struk',
      totalAmount: Math.max(0, Math.round(Number(parsed.total_amount) || 0)),
      date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.date ?? '') ? parsed.date! : getTodayDateStr(),
      time: /^\d{2}:\d{2}$/.test(parsed.time ?? '') ? parsed.time! : getCurrentTimeStr(),
      type: txType,
      walletId: matchedWallet?.id,
      categoryId: matchedCat.categoryId,
      subCategoryId: matchedCat.subCategoryId,
      note: parsed.summary_note || `Struk ${parsed.merchant || file.name}`,
      items: Array.isArray(parsed.items) ? parsed.items : [],
      fileName: file.name,
      mimeType: mime,
      engine,
      engineLabel,
    };
  };

  // 1) Preferred secure path: Supabase Edge Function `receipt-ai`
  //    Uses server-side GEMINI_API_KEY -> ARIA_ROUTER_API_KEY (DeepSeek Vision) with zero exposed browser keys!
  if (isImage) {
    const categoryList = options.categories
      .map((c) => `${c.name} (${c.subCategories.map((s) => s.name).join(', ')})`)
      .join('; ');
    options.onProgress?.(15, 'Mengompresi & membaca dengan AI server...');
    const prepared = await compressImageForAi(file, 1280, 0.82);
    const edgeRes = await callReceiptAiEdge({
      mode: 'expense',
      base64: prepared.base64,
      mimeType: prepared.mimeType,
      categoryList,
      integration: options.integration,
    });
    if (edgeRes.ok) {
      return mapStructuredReceipt(edgeRes.data as Parameters<typeof mapStructuredReceipt>[0], edgeRes.engine, edgeRes.engineLabel);
    }
    if (edgeRes.error !== 'Belum login Supabase' && edgeRes.error !== 'Offline') {
      console.warn('receipt-ai fallback ke OCR lokal:', edgeRes.error);
    }
  }

  // 2) Legacy optional browser Gemini key fallback
  const apiKey = options.geminiApiKey?.trim();
  if (apiKey && isImage) {
    options.onProgress?.(25, 'Membaca dengan AI Gemini...');
    const prepared = await compressImageForAi(file, 1280, 0.82);
    const categoryList = options.categories
      .map((c) => `${c.name} (${c.subCategories.map((s) => s.name).join(', ')})`)
      .join('; ');

    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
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
            text: `Baca screenshot struk / bukti transfer ini secara akurat. Ekstrak merchant, total akhir pembayaran (IDR bulat), tanggal (YYYY-MM-DD), jam (HH:mm), metode pembayaran, daftar item (jika ada), dan pilih kategori terbaik dari: ${categoryList}.`,
          },
        ],
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RECEIPT_JSON_SCHEMA,
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Gemini API gagal (${response.status}): ${errText.slice(0, 180)}`);
    }

    const payload = (await response.json()) as Record<string, unknown>;
    const rawJsonText = extractTextFromInteraction(payload);
    const parsed = JSON.parse(rawJsonText) as Parameters<typeof mapStructuredReceipt>[0];
    return mapStructuredReceipt(parsed, 'gemini', 'Gemini AI');
  }

  // Default: 100% open-source, private, offline-capable Tesseract.js OCR right in browser!
  if (isImage) {
    const ocrText = await runTesseractOcr(file, options.onProgress);
    if (!ocrText.trim()) {
      return parseFilenameFallback(file.name, mime, options.wallets, options.categories);
    }
    const parsed = parsePlainTextReceipt(ocrText, file.name, mime, options.wallets, options.categories);
    return {
      ...parsed,
      engine: 'tesseract-ocr',
      rawText: ocrText,
    };
  }

  return parseFilenameFallback(file.name, mime, options.wallets, options.categories);
}

/**
 * Parses raw OCR or plain-text receipt/screenshot content (GoPay, OVO, DANA, QRIS,
 * BCA/Mandiri transfer proofs, Grab/Gojek, Indomaret/Alfamart) with zero AI calls.
 */
export function parsePlainTextReceipt(
  text: string,
  fileName: string,
  mimeType: string,
  wallets: Wallet[],
  categories: Category[]
): ParsedReceiptResult {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const lower = text.toLowerCase();
  const txType: 'expense' | 'income' =
    /\b(uang masuk|transfer masuk|dana diterima|pembayaran diterima|terima dana|dana masuk)\b/i.test(lower)
      ? 'income'
      : 'expense';

  const merchant = extractMerchantFromLines(lines, fileName);

  // Priority 1: Explicit total / nominal labels (including value placed on the next line!)
  const totalLabelRe =
    /(?:grand\s*total|total\s*bayar|total\s*pembayaran|total\s*transaksi|total\s*tagihan|nominal\s*transfer|jumlah\s*bayar|total\s*harga|total|nominal|jumlah)/i;
  let totalAmount = 0;

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (NOISE_AMOUNT_LINE_RE.test(line)) continue;
    if (!totalLabelRe.test(line)) continue;

    let candidate = extractAmountFromLine(line);
    if (candidate === 0 && i + 1 < lines.length && !NOISE_AMOUNT_LINE_RE.test(lines[i + 1])) {
      candidate = extractAmountFromLine(lines[i + 1]);
    }
    if (candidate > 0) {
      totalAmount = candidate;
      break;
    }
  }

  // Priority 2: Largest Rp/IDR-looking figure on a non-noise line
  if (totalAmount === 0) {
    for (const line of lines) {
      if (NOISE_AMOUNT_LINE_RE.test(line)) continue;
      if (!/(?:rp\.?|idr)/i.test(line)) continue;
      const val = extractAmountFromLine(line);
      if (val > totalAmount) totalAmount = val;
    }
  }

  // Priority 3: Largest thousand-formatted IDR amount anywhere on a non-noise line
  if (totalAmount === 0) {
    for (const line of lines) {
      if (NOISE_AMOUNT_LINE_RE.test(line)) continue;
      const matches = line.match(/\b\d{1,3}(?:[.,]\d{3})+\b/g) ?? [];
      for (const n of matches) {
        const val = parseIdrNumber(n);
        if (val > totalAmount) totalAmount = val;
      }
    }
  }

  const matchedCat = matchCategoryByText(`${merchant} ${text}`, categories, txType);
  const matchedWallet =
    matchWalletByText(`${text} ${fileName}`, wallets) ??
    pickDefaultWallet(wallets);

  return {
    merchant,
    totalAmount: Math.round(totalAmount),
    date: extractDateFromText(text),
    time: extractTimeFromText(text),
    type: txType,
    walletId: matchedWallet?.id,
    categoryId: matchedCat.categoryId,
    subCategoryId: matchedCat.subCategoryId,
    note: `Struk ${merchant}`,
    items: [],
    fileName,
    mimeType,
    engine: 'local-parser',
  };
}

function parseFilenameFallback(
  fileName: string,
  mimeType: string,
  wallets: Wallet[],
  categories: Category[]
): ParsedReceiptResult {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  const numMatch = base.match(/(\d{4,9})/);
  const totalAmount = numMatch ? Number(numMatch[1]) : 0;
  const matchedCat = matchCategoryByText(base, categories, 'expense');
  const matchedWallet =
    matchWalletByText(base, wallets) ?? pickDefaultWallet(wallets);

  return {
    merchant: base || 'Screenshot Struk',
    totalAmount,
    date: getTodayDateStr(),
    time: getCurrentTimeStr(),
    type: 'expense',
    walletId: matchedWallet?.id,
    categoryId: matchedCat.categoryId,
    subCategoryId: matchedCat.subCategoryId,
    note: `Lampiran screenshot (${fileName}) — teks tidak terbaca jelas, silakan cek nominal.`,
    items: [],
    fileName,
    mimeType,
    engine: 'local-parser',
  };
}
