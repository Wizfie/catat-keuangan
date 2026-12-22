import type { Category, ReceiptItem, Wallet } from '../types/finance';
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
  engine: 'gemini' | 'local-parser';
}

export const RECEIPT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    merchant: { type: 'string', description: 'Nama toko, restoran, atau pengirim di struk.' },
    total_amount: { type: 'integer', description: 'Total akhir pembayaran dalam Rupiah (bilangan bulat).' },
    date: { type: 'string', description: 'Tanggal transaksi format YYYY-MM-DD jika terbaca, kosong jika tidak ada.' },
    time: { type: 'string', description: 'Jam transaksi format HH:mm jika terbaca, kosong jika tidak ada.' },
    transaction_type: { type: 'string', enum: ['expense', 'income'], description: 'expense untuk struk belanja/bayar, income untuk bukti transfer masuk.' },
    category_hint: { type: 'string', description: 'Kategori pengeluaran/pemasukan yang paling cocok dalam Bahasa Indonesia.' },
    payment_method: { type: 'string', description: 'Metode pembayaran jika tertera (misal: BCA, GoPay, QRIS, Tunai, Kartu Kredit).' },
    items: {
      type: 'array',
      description: 'Daftar item pada struk.',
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

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file struk.'));
    reader.readAsDataURL(file);
  });
}

function extractTextFromInteraction(payload: Record<string, unknown>): string {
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
  // Fallback for outputs array if present
  const outputs = Array.isArray(payload.outputs) ? payload.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i--) {
    const out = outputs[i] as { type?: string; text?: string };
    if (out?.type === 'text' && typeof out.text === 'string') return out.text;
  }
  throw new Error('Respon Gemini tidak berisi teks JSON struk.');
}

/**
 * Parses a receipt image (JPG/PNG/WebP) or PDF document using Gemini Interactions API (gemini-4-hydrogen).
 * For text/CSV/JSON receipt files, or if no Gemini API key is configured, falls back to local text/filename parser.
 */
export async function parseReceiptFile(
  file: File,
  options: {
    geminiApiKey?: string;
    wallets: Wallet[];
    categories: Category[];
  }
): Promise<ParsedReceiptResult> {
  const mime = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
  const isPdf = mime === 'application/pdf';
  const isImage = mime.startsWith('image/');
  const isText = mime.startsWith('text/') || file.name.endsWith('.txt') || file.name.endsWith('.json');

  // Text receipt parsing (works 100% offline)
  if (isText) {
    const textContent = await file.text();
    return parsePlainTextReceipt(textContent, file.name, mime, options.wallets, options.categories);
  }

  const apiKey = options.geminiApiKey?.trim();
  if (apiKey && (isImage || isPdf)) {
    const base64Data = await fileToBase64(file);
    const categoryList = options.categories
      .map((c) => `${c.name} (${c.subCategories.map((s) => s.name).join(', ')})`)
      .join('; ');

    const contentBlock = isPdf
      ? { type: 'document', data: base64Data, mime_type: 'application/pdf' }
      : { type: 'image', data: base64Data, mime_type: mime };

    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'Api-Revision': '2026-05-20',
      },
      body: JSON.stringify({
        model: 'gemini-4-hydrogen',
        input: [
          contentBlock,
          {
            type: 'text',
            text: `Baca struk / bukti transaksi ini secara akurat. Ekstrak merchant, total akhir pembayaran (IDR bulat), tanggal (YYYY-MM-DD), jam (HH:mm), metode pembayaran, daftar item, dan pilih kategori terbaik dari: ${categoryList}.`,
          },
        ],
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
    const parsed = JSON.parse(rawJsonText) as {
      merchant: string;
      total_amount: number;
      date?: string;
      time?: string;
      transaction_type?: 'expense' | 'income';
      category_hint?: string;
      payment_method?: string;
      items?: ReceiptItem[];
      summary_note?: string;
    };

    const txType = parsed.transaction_type === 'income' ? 'income' : 'expense';
    const matchedCat = matchCategoryByText(
      `${parsed.category_hint ?? ''} ${parsed.merchant ?? ''} ${parsed.summary_note ?? ''}`,
      options.categories,
      txType
    );
    const matchedWallet =
      matchWalletByText(parsed.payment_method ?? '', options.wallets) ??
      options.wallets.find((w) => !w.archived && w.kind === 'asset');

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
      engine: 'gemini',
    };
  }

  // Fallback when no Gemini API key is set in browser:
  // Provide clear structured preview extracted from filename hints so user can review & save immediately
  return parseFilenameFallback(file.name, mime, options.wallets, options.categories);
}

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

  const merchant = lines[0]?.slice(0, 40) || fileName.replace(/\.[^.]+$/, '');
  const totalRegex = /(?:grand\s*total|total\s*bayar|total|jumlah|tagihan)\s*[:=]?\s*(?:rp\.?\s*)?([0-9][0-9.,]*)/i;
  let totalAmount = 0;

  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(totalRegex);
    if (m) {
      totalAmount = Number(m[1].replace(/[.,](?=\d{3}\b)/g, '').replace(/,/g, '.')) || 0;
      break;
    }
  }

  if (totalAmount === 0) {
    // Take largest IDR-looking number in document
    const nums = text.match(/\b\d{1,3}(?:[.,]\d{3})+\b|\b\d{4,9}\b/g) ?? [];
    for (const n of nums) {
      const v = Number(n.replace(/[.,]/g, ''));
      if (v > totalAmount && v < 1_000_000_000) totalAmount = v;
    }
  }

  const matchedCat = matchCategoryByText(`${merchant} ${text}`, categories, 'expense');
  const matchedWallet =
    matchWalletByText(text, wallets) ?? wallets.find((w) => !w.archived && w.kind === 'asset');

  return {
    merchant,
    totalAmount: Math.round(totalAmount),
    date: getTodayDateStr(),
    time: getCurrentTimeStr(),
    type: 'expense',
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
    matchWalletByText(base, wallets) ?? wallets.find((w) => !w.archived && w.kind === 'asset');

  return {
    merchant: base || 'Struk Upload',
    totalAmount,
    date: getTodayDateStr(),
    time: getCurrentTimeStr(),
    type: 'expense',
    walletId: matchedWallet?.id,
    categoryId: matchedCat.categoryId,
    subCategoryId: matchedCat.subCategoryId,
    note: `Lampiran struk (${fileName}) — lengkapi nominal atau isi Gemini API Key di tab Bot/Sync untuk OCR otomatis`,
    items: [],
    fileName,
    mimeType,
    engine: 'local-parser',
  };
}
