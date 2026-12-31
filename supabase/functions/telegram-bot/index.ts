// Supabase Edge Function: DompetKu Telegram Bot Webhook
// Features:
//   - Natural chat parsing (default expense, masuk/dapat/+, tf/transfer/->, bayar utang)
//   - Slash commands: /hari, /minggu, /budget, /saldo, /networth, /batal, /link, /help
//   - Interactive inline buttons: [↩️ Batal] [💳 Dompet] [🏷️ Kategori] (callback_query)
//   - Automatic budget alerts on text & screenshot expenses
//   - Screenshot / Image OCR:
//       1) Gemini AI (if GEMINI_API_KEY is set: gemini-4-hydrogen retry 1x -> gemini-2.5-flash)
//       2) DeepSeek Vision via Aria Router (if ARIA_ROUTER_API_KEY is set: deepseek-flash -> v4-flash -> v4.1-flash-1017)
//       3) OCR.space Engine 2 non-AI fallback (if OCR_SPACE_API_KEY is set)
//
// Deploy: verify_jwt = false (Telegram webhook authenticates via TELEGRAM_WEBHOOK_SECRET)
// Secrets:
//   TELEGRAM_BOT_TOKEN (required)
//   TELEGRAM_WEBHOOK_SECRET (optional, recommended)
//   OCR_SPACE_API_KEY (optional, free non-AI OCR 25k/mo at ocr.space)
//   GEMINI_API_KEY (optional, AI structured receipt parsing)
//   ARIA_ROUTER_API_KEY (optional, DeepSeek vision fallback via router.ariaseta.com)
//   ARIA_ROUTER_MODEL (optional, default: deepseek-flash)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const TELEGRAM_BOT_TOKEN = (Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '').trim();
const TELEGRAM_WEBHOOK_SECRET = (Deno.env.get('TELEGRAM_WEBHOOK_SECRET') ?? '').trim();
const ALLOWED_CHAT_IDS = new Set(
  (Deno.env.get('ALLOWED_TELEGRAM_CHAT_IDS') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^-?\d+$/.test(s))
);
const GEMINI_API_KEY = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
const ARIA_ROUTER_API_KEY = (Deno.env.get('ARIA_ROUTER_API_KEY') ?? '').trim();
const ARIA_ROUTER_MODEL = (Deno.env.get('ARIA_ROUTER_MODEL') ?? 'deepseek-flash').trim();
const ARIA_ROUTER_BASE_URL = 'https://router.ariaseta.com/v1';
const DEEPSEEK_VISION_MODELS = Array.from(
  new Set([
    ARIA_ROUTER_MODEL || 'deepseek-flash',
    'deepseek-flash',
    'deepseek-v4-flash',
    'deepseek-v4.1-flash-1017',
  ])
);
const OCR_SPACE_API_KEY = (Deno.env.get('OCR_SPACE_API_KEY') ?? '').trim();
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

interface SubCategoryRow { id: string; name: string; }
interface WalletRow { id: string; user_id: string; name: string; kind: 'asset' | 'liability'; sub_type: string; balance: number | string; include_in_net_worth?: boolean | null; archived: boolean; }
interface CategoryRow { id: string; name: string; type: 'expense' | 'income'; sub_categories: SubCategoryRow[] | null; }
interface BudgetRow { id: string; category_id: string; sub_category_id: string | null; month_key: string; limit_amount: number | string; alert_threshold: number | string; notify_telegram: boolean; }
interface SplitGroup { label: string; amount: number; category_id: string | null; sub_category_id: string | null; items_note: string; }
interface SuggestedCategoryMeta {
  mode: 'new_category' | 'new_sub';
  category_id?: string | null;
  category_name: string;
  sub_category_name?: string | null;
  icon?: string;
}
interface ReceiptMeta { fileName?: string; mimeType?: string; summary?: string; split_groups?: SplitGroup[]; suggested_category?: SuggestedCategoryMeta; }
interface TxRow { id: string; user_id: string; type: 'expense' | 'income' | 'transfer' | 'debt_payment'; amount: number | string; wallet_id: string; to_wallet_id: string | null; category_id: string | null; sub_category_id: string | null; tx_date: string; tx_time: string; note: string; merchant: string | null; source: string; receipt_meta?: ReceiptMeta | null; }
interface ReceiptParsed {
  merchant: string;
  total_amount: number;
  date?: string;
  time?: string;
  transaction_type: 'expense' | 'income';
  category_hint?: string;
  payment_method?: string;
  items?: Array<{ name: string; qty: number; price: number; category_hint?: string }>;
  summary_note?: string;
  engineLabel: string;
}

type InlineButton = { text: string; callback_data: string };
type InlineMarkup = { inline_keyboard: InlineButton[][] };
type ReplyMarkup = InlineMarkup | { force_reply: true; selective?: boolean; input_field_placeholder?: string };

const RECEIPT_SCHEMA = {
  type: 'object',
  properties: {
    merchant: { type: 'string' },
    total_amount: { type: 'integer' },
    date: { type: 'string' },
    time: { type: 'string' },
    transaction_type: { type: 'string', enum: ['expense', 'income'] },
    category_hint: { type: 'string' },
    payment_method: { type: 'string' },
    items: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, qty: { type: 'number' }, price: { type: 'integer' }, category_hint: { type: 'string' } }, required: ['name', 'qty', 'price'] } },
    summary_note: { type: 'string' },
  },
  required: ['merchant', 'total_amount', 'transaction_type', 'summary_note'],
};

const KEYWORD_MAP: Array<{ words: string[]; subHints: string[]; catHints: string[]; type: 'expense' | 'income' }> = [
  { words: ['kopi', 'coffee', 'latte', 'es teh', 'boba', 'matcha', 'jajan', 'snack', 'roti', 'kue', 'starbucks', 'fore', 'kenangan', 'tuku'], subHints: ['kopi', 'jajan'], catHints: ['makanan'], type: 'expense' },
  { words: ['makan', 'sarapan', 'lunch', 'dinner', 'nasi', 'mie', 'bakso', 'soto', 'ayam', 'warteg', 'gofood', 'grabfood', 'shopeefood'], subHints: ['makan harian', 'makan'], catHints: ['makanan'], type: 'expense' },
  { words: ['indomaret', 'alfamart', 'supermarket', 'sayur', 'belanja dapur', 'beras', 'galon', 'telur', 'grocer'], subHints: ['dapur'], catHints: ['makanan'], type: 'expense' },
  { words: ['bensin', 'pertamax', 'pertalite', 'shell', 'spbu', 'parkir', 'tol'], subHints: ['bensin', 'parkir'], catHints: ['transport'], type: 'expense' },
  { words: ['ojol', 'gojek', 'goride', 'gocar', 'grab', 'maxim', 'taksi', 'bluebird'], subHints: ['ojol', 'taksi'], catHints: ['transport'], type: 'expense' },
  { words: ['krl', 'mrt', 'lrt', 'transjakarta', 'tj', 'kereta', 'bus', 'jaklingko'], subHints: ['krl', 'transjakarta'], catHints: ['transport'], type: 'expense' },
  { words: ['servis', 'oli', 'bengkel', 'cuci motor', 'cuci mobil', 'ban'], subHints: ['servis'], catHints: ['transport'], type: 'expense' },
  { words: ['listrik', 'pln', 'token'], subHints: ['listrik', 'pln'], catHints: ['tagihan'], type: 'expense' },
  { words: ['wifi', 'indihome', 'biznet', 'internet', 'pulsa', 'paket data', 'kuota', 'telkomsel', 'xl', 'indosat'], subHints: ['internet', 'pulsa'], catHints: ['tagihan'], type: 'expense' },
  { words: ['pdam', 'aetra', 'palyja', 'tirta', 'pam jaya', 'air', 'ipl'], subHints: ['pdam', 'air', 'ipl'], catHints: ['tagihan'], type: 'expense' },
  { words: ['netflix', 'spotify', 'youtube', 'icloud', 'chatgpt', 'langganan', 'subs'], subHints: ['langganan'], catHints: ['tagihan'], type: 'expense' },
  { words: ['obat', 'apotek', 'kimia farma', 'k24', 'vitamin', 'paracetamol'], subHints: ['obat', 'apotek'], catHints: ['kesehatan'], type: 'expense' },
  { words: ['dokter', 'klinik', 'rs', 'rumah sakit', 'gigi', 'lab'], subHints: ['dokter', 'klinik'], catHints: ['kesehatan'], type: 'expense' },
  { words: ['bpjs', 'asuransi'], subHints: ['bpjs', 'asuransi'], catHints: ['kesehatan'], type: 'expense' },
  { words: ['baju', 'celana', 'sepatu', 'kaos', 'fashion', 'uniqlo'], subHints: ['pakaian'], catHints: ['belanja'], type: 'expense' },
  { words: ['nonton', 'bioskop', 'xxi', 'cgv', 'tiket', 'wisata', 'liburan', 'hotel'], subHints: ['nonton', 'wisata'], catHints: ['hiburan'], type: 'expense' },
  { words: ['gym', 'olahraga', 'futsal', 'badminton', 'lari', 'hobi', 'game', 'steam'], subHints: ['hobi', 'olahraga'], catHints: ['hiburan'], type: 'expense' },
  { words: ['donasi', 'sedekah', 'zakat', 'infak', 'hadiah', 'kado'], subHints: ['hadiah', 'donasi'], catHints: ['hiburan'], type: 'expense' },
  { words: ['ortu', 'orang tua', 'ibu', 'ayah', 'mama', 'papa', 'keluarga'], subHints: ['orang tua'], catHints: ['keluarga'], type: 'expense' },
  { words: ['buku', 'kursus', 'kelas', 'udemy', 'sekolah', 'kuliah'], subHints: ['kursus', 'buku'], catHints: ['keluarga'], type: 'expense' },
  { words: ['gaji', 'salary', 'payroll'], subHints: ['gaji'], catHints: ['gaji'], type: 'income' },
  { words: ['bonus', 'thr'], subHints: ['bonus', 'thr'], catHints: ['gaji'], type: 'income' },
  { words: ['tunjangan'], subHints: ['tunjangan'], catHints: ['gaji'], type: 'income' },
  { words: ['freelance', 'proyek', 'project', 'fee', 'komisi', 'klien'], subHints: ['freelance', 'proyek'], catHints: ['usaha', 'freelance'], type: 'income' },
  { words: ['jualan', 'omzet', 'penjualan'], subHints: ['penjualan'], catHints: ['usaha'], type: 'income' },
  { words: ['dividen', 'kupon'], subHints: ['dividen'], catHints: ['investasi'], type: 'income' },
  { words: ['bunga', 'yield', 'return'], subHints: ['bunga'], catHints: ['investasi'], type: 'income' },
  { words: ['cashback', 'refund', 'reimburse'], subHints: ['cashback'], catHints: ['investasi'], type: 'income' },
];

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
  if (/^(?:5G|4G\+?|LTE|3G|WIFI|VOLTE|TELKOMSEL|INDOSAT|XL|TRI|SMARTFREN)[\s\d%•·|]*$/i.test(cleaned)) return true;
  return false;
}

const NOISE_AMOUNT_LINE_RE = /\b(saldo|kembalian|kembali|tunai|cash|limit|diskon|hemat|poin|cashback\s*diperoleh|biaya\s*admin|admin)\b/i;

function getWibNow(): Date { return new Date(Date.now() + 7 * 60 * 60 * 1000); }
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const DAY_NAMES = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
function formatDateID(isoDate: string): string { const [y, m, d] = isoDate.split('-').map(Number); return (!y || !m || !d) ? isoDate : `${d} ${MONTH_NAMES[m - 1] ?? ''} ${y}`; }
function formatMonthID(monthKey: string): string { const [y, m] = monthKey.split('-').map(Number); return (!y || !m) ? monthKey : `${MONTH_NAMES[m - 1] ?? ''} ${y}`; }
function formatIDR(val: number): string { return `Rp ${Math.round(val).toLocaleString('id-ID')}`; }
function escHtml(text: string): string { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function shortLabel(text: string, max = 14): string { return text.length > max ? `${text.slice(0, max - 1)}…` : text; }
function safeCallback(data: string): string | null { return new TextEncoder().encode(data).length <= 64 ? data : null; }
function genTxId(): string { return `tx_${Date.now().toString(36)}${Math.floor(Math.random() * 100).toString(36)}`; }

async function tgCall(method: string, body: Record<string, unknown>) {
  if (!TELEGRAM_BOT_TOKEN) { console.error(`tgCall(${method}): TELEGRAM_BOT_TOKEN is empty`); return null; }
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) { console.error(`Telegram API ${method} failed (${res.status}): ${await res.text().catch(() => '')}`); return null; }
  return res.json().catch(() => null);
}
function sendTelegram(chatId: number, text: string, replyMarkup?: ReplyMarkup) {
  const payload: Record<string, unknown> = { chat_id: chatId, text, parse_mode: 'HTML' };
  if (replyMarkup) {
    if ('inline_keyboard' in replyMarkup) {
      if (replyMarkup.inline_keyboard.length > 0) payload.reply_markup = replyMarkup;
    } else {
      payload.reply_markup = replyMarkup;
    }
  }
  return tgCall('sendMessage', payload);
}
function editTelegram(chatId: number, messageId: number, text: string, replyMarkup?: InlineMarkup) {
  const payload: Record<string, unknown> = { chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML' };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  return tgCall('editMessageText', payload);
}
function answerCallback(callbackId: string, text?: string, showAlert = false) {
  return tgCall('answerCallbackQuery', { callback_query_id: callbackId, ...(text ? { text, show_alert: showAlert } : {}) });
}

function computeWalletDeltas(wallets: WalletRow[], tx: Pick<TxRow, 'type' | 'amount' | 'wallet_id' | 'to_wallet_id'>, direction: 1 | -1) {
  const amount = Math.round(Number(tx.amount) || 0) * direction;
  const updates: Array<{ id: string; balance: number }> = [];
  for (const w of wallets) {
    const bal = Math.round(Number(w.balance) || 0);
    if (tx.type === 'income' && w.id === tx.wallet_id) {
      updates.push({ id: w.id, balance: w.kind === 'liability' ? Math.max(0, bal - amount) : bal + amount });
    } else if (tx.type === 'expense' && w.id === tx.wallet_id) {
      updates.push({ id: w.id, balance: w.kind === 'liability' ? Math.max(0, bal + amount) : bal - amount });
    } else if (tx.type === 'transfer') {
      if (w.id === tx.wallet_id) updates.push({ id: w.id, balance: w.kind === 'liability' ? Math.max(0, bal + amount) : bal - amount });
      else if (w.id === tx.to_wallet_id) updates.push({ id: w.id, balance: w.kind === 'liability' ? Math.max(0, bal - amount) : bal + amount });
    } else if (tx.type === 'debt_payment') {
      if (w.id === tx.wallet_id) updates.push({ id: w.id, balance: w.kind === 'liability' ? Math.max(0, bal - amount) : bal - amount });
      else if (w.id === tx.to_wallet_id) updates.push({ id: w.id, balance: Math.max(0, bal - amount) });
    }
  }
  return updates;
}
async function applyWalletUpdates(updates: Array<{ id: string; balance: number }>, nowIso: string) {
  for (const u of updates) await supabase.from('wallets').update({ balance: u.balance, updated_at: nowIso }).eq('id', u.id);
}

function parseUnitToken(numRaw: string, unitRaw?: string): number {
  const unit = (unitRaw ?? '').toLowerCase();
  const cleaned = numRaw.trim();
  if (unit === 'jt' || unit === 'juta') {
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) return Math.round(Number(cleaned.replace(/[.,]/g, '')) * 1_000_000);
    return Math.round(Number(cleaned.replace(',', '.')) * 1_000_000);
  }
  if (unit === 'k' || unit === 'rb' || unit === 'ribu') {
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) return Math.round(Number(cleaned.replace(/[.,]/g, '')) * 1_000);
    return Math.round(Number(cleaned.replace(',', '.')) * 1_000);
  }
  if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(cleaned)) return Math.round(Number(cleaned.replace(/\./g, '').replace(',', '.')));
  if (/^\d{1,3}(?:,\d{3})+\.\d{1,2}$/.test(cleaned)) return Math.round(Number(cleaned.replace(/,/g, '')));
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) return Math.round(Number(cleaned.replace(/[.,]/g, '')));
  return Math.round(Number(cleaned.replace(',', '.')));
}

function extractAmountsAndCleanText(raw: string): { total: number; cleaned: string } {
  const exprMatch = raw.trim().match(/^(\d+(?:[.,]\d+)?(?:jt|juta|k|rb|ribu)?(?:[+-]\d+(?:[.,]\d+)?(?:jt|juta|k|rb|ribu)?)+)(?:\s+(.*))?$/i);
  if (exprMatch) {
    const parts = exprMatch[1].match(/[+-]?\d+(?:[.,]\d+)?(?:jt|juta|k|rb|ribu)?/gi) ?? [];
    let total = 0;
    for (const part of parts) {
      const sign = part.startsWith('-') ? -1 : 1;
      const m = part.replace(/^[+-]/, '').match(/^(\d+(?:[.,]\d+)?)(jt|juta|k|rb|ribu)?$/i);
      if (m) total += sign * parseUnitToken(m[1], m[2]);
    }
    if (total > 0) return { total, cleaned: (exprMatch[2] ?? '').trim() };
  }
  const tokens: Array<{ start: number; end: number; value: number; hasUnit: boolean }> = [];
  const tokenRe = /(?:rp\.?\s*)?(\d{1,3}(?:\.\d{3})+,\d{1,2}|\d{1,3}(?:,\d{3})+\.\d{1,2}|\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(jt|juta|k|rb|ribu)?\b/gi;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(raw)) !== null) {
    if (/[a-zA-Z]/.test(raw[m.index - 1] ?? ' ')) continue;
    const value = parseUnitToken(m[1], m[2]);
    if (!Number.isFinite(value) || value <= 0) continue;
    tokens.push({ start: m.index, end: m.index + m[0].length, value, hasUnit: Boolean(m[2]) || m[0].toLowerCase().startsWith('rp') || /^\d{1,3}(?:[.,]\d{3})+$/.test(m[1]) || /^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(m[1]) });
  }
  const significant = tokens.filter((t) => t.hasUnit || t.value >= 100);
  const chosen = significant.length > 0 ? significant : tokens;
  if (chosen.length === 0) return { total: 0, cleaned: raw.trim() };
  const total = chosen.reduce((sum, t) => sum + t.value, 0);
  let cleaned = ''; let cursor = 0;
  for (const t of chosen) { cleaned += raw.slice(cursor, t.start) + ' '; cursor = t.end; }
  cleaned += raw.slice(cursor);
  return { total, cleaned: cleaned.replace(/\s*\+\s*/g, ', ').replace(/^[,.\s]+|[,.\s]+$/g, '').replace(/\s{2,}/g, ' ').trim() };
}

// =============================================================================
// Comma-Section Splitter & Structured Intent Helpers (Backward-Compatible)
// =============================================================================

// Matches numeric literals containing commas so internal commas (1,5jt, 12,5rb, 10,5k, 50,000, 1.500,50) are never split
const NUMERIC_COMMA_TOKEN_RE = /^(?:rp\.?\s*)?(?:\d{1,3}(?:\.\d{3})+,\d{1,2}(?!\d)|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?(?!\d)(?:\s*(?:jt|juta|k|rb|ribu)\b)?|\d+(?:,\d{1,3})\s*(?:jt|juta|k|rb|ribu)\b)/i;

function splitMessageSections(raw: string): string[] {
  const input = raw.trim();
  if (!input || !input.includes(',')) return input ? [input] : [];

  const sections: string[] = [];
  let buf = '';
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const prevCh = i > 0 ? input[i - 1] : ' ';
    if ((ch >= '0' && ch <= '9') || ch === 'r' || ch === 'R') {
      if (!/[a-zA-Z0-9]/.test(prevCh) && (prevCh !== ',' || buf.length === 0)) {
        const m = NUMERIC_COMMA_TOKEN_RE.exec(input.slice(i));
        if (m) {
          buf += m[0];
          i += m[0].length;
          continue;
        }
      }
    }

    if (ch === ',') {
      sections.push(buf.trim());
      buf = '';
      i += 1;
      continue;
    }

    buf += ch;
    i += 1;
  }

  sections.push(buf.trim());
  return sections.filter((s) => s.length > 0);
}

function extractExactAmountFromSection(raw: string): number {
  let s = raw.trim().replace(/^(?:nominal|jumlah|jml|sebesar|total)\s*[:=]?\s*/i, '');
  if (!s) return 0;
  s = s.replace(/^[+-]\s*/, '');
  const exprRe = /^(?:rp\.?\s*)?(?:\d{1,3}(?:\.\d{3})+,\d{1,2}|\d{1,3}(?:,\d{3})+\.\d{1,2}|\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(?:jt|juta|k|rb|ribu)?(?:\s*[+-]\s*(?:rp\.?\s*)?(?:\d{1,3}(?:\.\d{3})+,\d{1,2}|\d{1,3}(?:,\d{3})+\.\d{1,2}|\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(?:jt|juta|k|rb|ribu)?)*$/i;
  if (!exprRe.test(s)) return 0;
  const partRe = /([+-]?)\s*(?:rp\.?\s*)?(\d{1,3}(?:\.\d{3})+,\d{1,2}|\d{1,3}(?:,\d{3})+\.\d{1,2}|\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(jt|juta|k|rb|ribu)?/gi;
  let total = 0;
  let pm: RegExpExecArray | null;
  while ((pm = partRe.exec(s)) !== null) {
    const sign = pm[1] === '-' ? -1 : 1;
    total += sign * parseUnitToken(pm[2], pm[3]);
  }
  return total > 0 && Number.isFinite(total) ? total : 0;
}

function parseStandaloneDateSection(raw: string, todayIso: string): string | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  if (s === 'hari ini' || s === 'today') return todayIso;
  if (s === 'kemarin' || s === 'yesterday') return addDaysIso(todayIso, -1);
  if (s === 'besok' || s === 'tomorrow') return addDaysIso(todayIso, 1);
  if (s === 'lusa') return addDaysIso(todayIso, 2);

  const stripped = s.replace(/^(?:tgl\.?|tanggal)\s+/, '');
  const isoM = stripped.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoM) {
    const mo = Number(isoM[2]);
    const dy = Number(isoM[3]);
    if (mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) return isoM[0];
    return null;
  }
  const dmM = stripped.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/);
  if (dmM) {
    const day = Number(dmM[1]);
    const month = Number(dmM[2]);
    const curYear = Number(todayIso.slice(0, 4));
    const year = dmM[3] ? (dmM[3].length === 2 ? 2000 + Number(dmM[3]) : Number(dmM[3])) : curYear;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, maxDay)).padStart(2, '0')}`;
    }
    return null;
  }
  const namedM = stripped.match(/^(\d{1,2})\s+([a-z]{3,10})(?:\s+(\d{2,4}))?$/i);
  if (namedM) {
    const month = RCV_MONTH_MAP[namedM[2].toLowerCase()];
    const day = Number(namedM[1]);
    if (month && day >= 1 && day <= 31) {
      const curYear = Number(todayIso.slice(0, 4));
      const year = namedM[3] ? (namedM[3].length === 2 ? 2000 + Number(namedM[3]) : Number(namedM[3])) : curYear;
      const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, maxDay)).padStart(2, '0')}`;
    }
  }
  const tglOnlyM = s.match(/^(?:tgl\.?|tanggal)\s+(\d{1,2})$/);
  if (tglOnlyM) {
    const day = Number(tglOnlyM[1]);
    if (day >= 1 && day <= 31) {
      const [y, m] = todayIso.split('-').map(Number);
      const maxCur = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, maxCur)).padStart(2, '0')}`;
    }
  }
  return null;
}

function parseDueDateSection(raw: string, todayIso: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const prefixed = parseReceivableDueDate(s, todayIso);
  if (prefixed.dueDate && prefixed.cleaned.replace(/^[,.\s]+|[,.\s]+$/g, '') === '') return prefixed.dueDate;
  const lower = s.toLowerCase().replace(/\s+/g, ' ');
  if (/^(?:akhir\s+bulan|besok|lusa)$/.test(lower) || /^\d{1,3}\s*(?:hari|hr|h|minggu|mgg|pekan|bulan|bln)$/i.test(lower)) {
    return parseReceivableDueDate(`tempo ${s}`, todayIso).dueDate;
  }
  const standalone = parseStandaloneDateSection(s, todayIso);
  if (standalone) {
    if (standalone < todayIso && !/\d{4}/.test(s) && !/kemarin|yesterday/.test(lower)) {
      const hasExplicitYear = /[/-]\d{2,4}$/.test(s) || /\s+\d{2,4}$/.test(s);
      if (!hasExplicitYear) {
        const [y, mo, dy] = standalone.split('-').map(Number);
        const nextMax = new Date(Date.UTC(y + 1, mo, 0)).getUTCDate();
        return `${y + 1}-${String(mo).padStart(2, '0')}-${String(Math.min(dy, nextMax)).padStart(2, '0')}`;
      }
    }
    return standalone;
  }
  return null;
}

function matchExactWalletInSection(raw: string, wallets: WalletRow[]): WalletRow | undefined {
  const cleaned = raw
    .trim()
    .replace(/^(?:dompet|wallet|akun|rekening|dari|ke|pakai|via)\s+/i, '')
    .replace(/^#/, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!cleaned) return undefined;
  const compact = cleaned.replace(/\s+/g, '');
  for (const w of wallets) {
    const terms = walletSearchTerms(w);
    if (terms.some((t) => t === cleaned || t === compact)) return w;
  }
  return undefined;
}

function matchExactCategoryInSection(
  raw: string,
  txType: 'expense' | 'income',
  categories: CategoryRow[]
): { category?: CategoryRow; subCategory?: SubCategoryRow; confident: boolean } | null {
  const cleaned = raw.trim().replace(/^(?:kategori|kat|cat)\s*[:=]?\s*/i, '').trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  const pool = categories.filter((c) => c.type === txType);
  if (pool.length === 0) return null;

  const slashParts = lower.split(/\s*[/>:]\s*/).map((p) => p.trim()).filter(Boolean);
  if (slashParts.length === 2) {
    const cat = pool.find((c) => c.name.toLowerCase() === slashParts[0] || c.name.toLowerCase().includes(slashParts[0]));
    if (cat) {
      const sub = (Array.isArray(cat.sub_categories) ? cat.sub_categories : []).find(
        (s) => s.name.toLowerCase() === slashParts[1] || s.name.toLowerCase().includes(slashParts[1])
      );
      if (sub) return { category: cat, subCategory: sub, confident: true };
    }
  }

  for (const cat of pool) {
    for (const sub of Array.isArray(cat.sub_categories) ? cat.sub_categories : []) {
      if (sub.name.toLowerCase() === lower) return { category: cat, subCategory: sub, confident: true };
    }
  }
  for (const cat of pool) {
    if (cat.name.toLowerCase() === lower) return { category: cat, confident: true };
  }
  // Short 1-2 word section that matches a category/sub/keyword rule
  if (cleaned.split(/\s+/).length <= 2) {
    const matched = matchCategoryAndSub(cleaned, txType, categories);
    if (matched.confident) return matched;
  }
  return null;
}

type CommaIntent =
  | 'expense'
  | 'income'
  | 'transfer'
  | 'debt_payment'
  | 'receivable_create'
  | 'receivable_partial'
  | 'receivable_settle';

function detectCommaIntent(sections: string[]): {
  intent: CommaIntent;
  explicit: boolean;
  receivableKind?: 'business' | 'personal';
  rest: string[];
} | null {
  if (sections.length < 2) return null;
  let head = sections[0].trim();
  let rest = sections.slice(1);
  let norm = head.toLowerCase().replace(/^\/+/, '').replace(/\s+/g, ' ');

  // Support "trx, masuk, ..." / "transaksi, piutang, ..." (only consume second section if it is an intent keyword)
  if ((norm === 'trx' || norm === 'transaksi') && rest.length >= 2) {
    const secondNorm = rest[0].trim().toLowerCase().replace(/^\/+/, '').replace(/\s+/g, ' ');
    if (/^(?:[+-]|masuk|pemasukan|dapat|dpt|terima|income|in|keluar|pengeluaran|beli|belanja|expense|out|tf|transfer|pindah|mutasi|bayar|cicil|cicilan|angsur|lunas|piutang(?:\s+(?:pribadi|usaha|bisnis|#pribadi|#usaha|#bisnis))?|(?:bayar|cicil|angsur|lunas)\s+(?:u|hu)tang|(?:u|hu)tang|(?:cicil|cicilan|bayar|angsur)\s+piutang|lunas\s+piutang|piutang\s+lunas)$/i.test(secondNorm)) {
      head = rest[0].trim();
      rest = rest.slice(1);
      norm = secondNorm;
    } else {
      return { intent: 'expense', explicit: true, rest };
    }
  }

  // Debt payment (checked BEFORE receivable settle/partial so "lunas utang" / "cicil utang" never misroute)
  if (/^(?:(?:bayar|cicil|angsur|lunas)\s+)?(?:u|hu)tang(?:\s+.*)?$/i.test(norm)) {
    const inline = head.replace(/^\/?(?:(?:bayar|cicil|angsur|lunas)\s+)?(?:u|hu)tang\b\s*/i, '').trim();
    return { intent: 'debt_payment', explicit: true, rest: inline ? [inline, ...rest] : rest };
  }

  // Receivable create: "piutang, ...", "piutang pribadi, ...", "piutang 150rb, Budi, ..."
  const rcvCreateM = head.match(/^\/?piutang(?:\s+(pribadi|usaha|bisnis|#pribadi|#usaha|#bisnis))?(?:\s+(.*))?$/i);
  if (rcvCreateM && !/^lunas$/i.test((rcvCreateM[2] ?? '').trim())) {
    let kind: 'business' | 'personal' = 'business';
    const mod = (rcvCreateM[1] ?? '').toLowerCase();
    if (mod.includes('pribadi')) kind = 'personal';
    const inline = (rcvCreateM[2] ?? '').trim();
    const nextRest = inline ? [inline, ...rest] : [...rest];
    if (nextRest.length > 0 && /^(?:#?pribadi|#?usaha|#?bisnis)$/i.test(nextRest[0].trim())) {
      kind = /pribadi/i.test(nextRest[0]) ? 'personal' : 'business';
      nextRest.shift();
    }
    return { intent: 'receivable_create', explicit: true, receivableKind: kind, rest: nextRest };
  }

  // Receivable settle: "lunas, Budi" / "lunas piutang, Budi" / "piutang lunas, Budi"
  const rcvSettleM = head.match(/^\/?(?:lunas(?:\s+piutang)?|piutang\s+lunas|pelunasan\s+piutang)(?:\s+(.*))?$/i);
  if (rcvSettleM) {
    const inline = (rcvSettleM[1] ?? '').trim();
    return { intent: 'receivable_settle', explicit: true, rest: inline ? [inline, ...rest] : rest };
  }

  // Receivable partial: "cicil piutang, 50rb, Budi" / "bayar piutang, 50rb, Budi" / "cicil, 50rb, Budi"
  const rcvPartM = head.match(/^\/?(?:(?:cicil|cicilan|bayar|angsur)\s+piutang|cicil|cicilan)(?:\s+(.*))?$/i);
  if (rcvPartM) {
    const inline = (rcvPartM[1] ?? '').trim();
    return { intent: 'receivable_partial', explicit: true, rest: inline ? [inline, ...rest] : rest };
  }

  // Transfer: "tf, ..." / "transfer, ..." / "pindah, ..." / "mutasi, ..."
  const tfM = head.match(/^\/?(?:tf|transfer|pindah|mutasi)(?:\s+(.*))?$/i);
  if (tfM) {
    const inline = (tfM[1] ?? '').trim();
    return { intent: 'transfer', explicit: true, rest: inline ? [inline, ...rest] : rest };
  }

  // Income: "+, ..." / "masuk, ..." / "pemasukan, ..." / "trx masuk, ..."
  if (head === '+') {
    return { intent: 'income', explicit: true, rest };
  }
  const incM = head.match(/^\/?(?:(?:trx|transaksi)\s+)?(?:masuk|pemasukan|dapat|dpt|terima|income|in)(?:\s+(.*))?$/i);
  if (incM) {
    const inline = (incM[1] ?? '').trim();
    return { intent: 'income', explicit: true, rest: inline ? [inline, ...rest] : rest };
  }

  // Expense: "-, ..." / "keluar, ..." / "pengeluaran, ..." / "beli, ..." / "trx keluar, ..."
  if (head === '-') {
    return { intent: 'expense', explicit: true, rest };
  }
  const expM = head.match(/^\/?(?:(?:trx|transaksi)\s+)?(?:keluar|pengeluaran|beli|belanja|expense|out)(?:\s+(.*))?$/i);
  if (expM) {
    const inline = (expM[1] ?? '').trim();
    return { intent: 'expense', explicit: true, rest: inline ? [inline, ...rest] : rest };
  }

  // Ambiguous "bayar, ..." -> handled by caller (debt_payment if liability wallet matches, else expense)
  const bayarM = head.match(/^\/?bayar(?:\s+(.*))?$/i);
  if (bayarM) {
    const inline = (bayarM[1] ?? '').trim();
    return { intent: 'expense', explicit: false, rest: inline ? [inline, ...rest] : rest };
  }

  // No explicit intent keyword: default to expense (or income if first section starts with '+' or is purely gaji/thr/dividen)
  if (head.startsWith('+')) {
    return { intent: 'income', explicit: false, rest: [head.slice(1).trim(), ...rest].filter(Boolean) };
  }
  if (head.startsWith('-')) {
    return { intent: 'expense', explicit: false, rest: [head.slice(1).trim(), ...rest].filter(Boolean) };
  }
  if (sections.some((s) => s.includes('->') || s.includes('=>'))) {
    return { intent: 'transfer', explicit: false, rest: sections };
  }
  if (/^(?:gaji|thr|dividen)$/i.test(norm)) {
    return { intent: 'income', explicit: false, rest: sections };
  }
  return { intent: 'expense', explicit: false, rest: sections };
}

function parseReceivableCommaSections(
  sections: string[],
  defaultKind: 'business' | 'personal',
  todayIso: string
): { ok: true; kind: 'business' | 'personal'; amount: number; counterparty: string; description: string; dueDate: string | null } | { ok: false; error: string } {
  let kind: 'business' | 'personal' = defaultKind;
  const remaining = sections.map((s) => s.trim()).filter(Boolean);

  // Extract any standalone kind tag section (#pribadi, pribadi, #usaha, bisnis)
  for (let i = remaining.length - 1; i >= 0; i--) {
    if (/^(?:#?pribadi)$/i.test(remaining[i])) {
      kind = 'personal';
      remaining.splice(i, 1);
    } else if (/^(?:#?(?:usaha|bisnis))$/i.test(remaining[i])) {
      kind = 'business';
      remaining.splice(i, 1);
    }
  }

  // 1) Extract explicit amount section (prefer pure amount section)
  let amount = 0;
  let amtIdx = remaining.findIndex((s) => extractExactAmountFromSection(s) > 0);
  if (amtIdx >= 0) {
    amount = extractExactAmountFromSection(remaining[amtIdx]);
    remaining.splice(amtIdx, 1);
  } else {
    // Fallback: inline amount inside first section like "150rb Budi"
    for (let i = 0; i < remaining.length; i++) {
      const ex = extractAmountsAndCleanText(remaining[i]);
      if (ex.total > 0) {
        amount = ex.total;
        if (ex.cleaned) remaining[i] = ex.cleaned;
        else remaining.splice(i, 1);
        break;
      }
    }
  }

  if (amount <= 0) {
    return {
      ok: false,
      error: 'Nominal piutang belum terbaca. Contoh: <code>piutang, 150rb, Pak Budi, token pln, tempo 5 jan</code>.',
    };
  }

  // 2) Extract explicit due date section (prefixed tempo/jt always wins; standalone date only after counterparty slot)
  let dueDate: string | null = null;
  const prefixedDueIdx = remaining.findIndex((s) => /\b(?:jatuh\s+tempo|jtempo|tempo|jt)\s+/i.test(s));
  if (prefixedDueIdx >= 0) {
    const parsedDue = parseReceivableDueDate(remaining[prefixedDueIdx], todayIso);
    if (parsedDue.dueDate) {
      dueDate = parsedDue.dueDate;
      const leftover = parsedDue.cleaned.replace(/^[,.\s]+|[,.\s]+$/g, '').trim();
      if (leftover) remaining[prefixedDueIdx] = leftover;
      else remaining.splice(prefixedDueIdx, 1);
    }
  }
  if (!dueDate && remaining.length >= 2) {
    for (let i = remaining.length - 1; i >= 1; i--) {
      const parsedDue = parseDueDateSection(remaining[i], todayIso);
      if (parsedDue) {
        dueDate = parsedDue;
        remaining.splice(i, 1);
        break;
      }
    }
  }

  if (remaining.length === 0) {
    return {
      ok: false,
      error: 'Nama pelanggan/peminjam belum diisi. Contoh: <code>piutang, 150rb, Pak Budi, token pln</code>.',
    };
  }

  const counterparty = titleCaseName(remaining[0]);
  const description = remaining.length > 1 ? capitalize(remaining.slice(1).join(', ')) : '';
  return { ok: true, kind, amount, counterparty, description, dueDate };
}

function parseReceivablePartialComma(
  sections: string[]
): { ok: true; amount: number; targetName: string } | { ok: false; error: string } {
  const remaining = sections.map((s) => s.trim()).filter(Boolean);
  let amount = 0;
  const amtIdx = remaining.findIndex((s) => extractExactAmountFromSection(s) > 0);
  if (amtIdx >= 0) {
    amount = extractExactAmountFromSection(remaining[amtIdx]);
    remaining.splice(amtIdx, 1);
  } else {
    for (let i = 0; i < remaining.length; i++) {
      const ex = extractAmountsAndCleanText(remaining[i]);
      if (ex.total > 0) {
        amount = ex.total;
        if (ex.cleaned) remaining[i] = ex.cleaned;
        else remaining.splice(i, 1);
        break;
      }
    }
  }
  const targetName = remaining.join(' ').trim();
  if (amount <= 0 || !targetName) {
    return {
      ok: false,
      error: 'Format salah. Contoh: <code>cicil piutang, 50rb, Budi</code> atau <code>cicil piutang 50rb Budi</code>.',
    };
  }
  return { ok: true, amount, targetName };
}

function walletSearchTerms(w: WalletRow): string[] {
  const lower = w.name.toLowerCase();
  const terms = new Set<string>([lower, lower.replace(/\s+/g, '')]);
  const stopWords = new Set(['bank', 'dompet', 'kartu', 'kredit', 'reksa', 'dana', 'rekening', 'e-wallet', 'ewallet', 'tabungan']);
  for (const part of lower.split(/[\s\-/]+/)) if (part.length >= 2 && !stopWords.has(part)) terms.add(part);
  if (w.sub_type === 'cash') { terms.add('tunai'); terms.add('cash'); }
  if (w.sub_type === 'credit_card') { terms.add('cc'); terms.add('kartu kredit'); }
  if (w.sub_type === 'installment') { terms.add('cicilan'); terms.add('paylater'); }
  if (w.sub_type === 'loan') { terms.add('pinjaman'); terms.add('utang'); }
  return Array.from(terms).sort((a, b) => b.length - a.length);
}

function findWalletMatches(text: string, wallets: WalletRow[]): Array<{ wallet: WalletRow; pos: number; matched: string }> {
  const lower = text.toLowerCase();
  const matches: Array<{ wallet: WalletRow; pos: number; matched: string }> = [];
  const usedIds = new Set<string>();
  for (const tag of lower.match(/#[a-z0-9_]+/g) ?? []) {
    const clean = tag.slice(1);
    for (const w of wallets) {
      if (usedIds.has(w.id)) continue;
      if (walletSearchTerms(w).some((t) => t === clean || (clean.length >= 3 && t.includes(clean)))) {
        matches.push({ wallet: w, pos: lower.indexOf(tag), matched: tag }); usedIds.add(w.id); break;
      }
    }
  }
  for (const w of wallets) {
    if (usedIds.has(w.id)) continue;
    for (const term of walletSearchTerms(w)) {
      const m = new RegExp(`(?:^|[^a-z0-9])(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?:$|[^a-z0-9])`, 'i').exec(lower);
      if (m) { matches.push({ wallet: w, pos: m.index + (m[0].length - m[1].length), matched: m[1] }); usedIds.add(w.id); break; }
    }
  }
  return matches.sort((a, b) => a.pos - b.pos);
}

function stripMatchedWord(text: string, matched: string): string {
  return text.replace(new RegExp(`(^|\\s)${matched.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'i'), ' ').replace(/\s{2,}/g, ' ').trim();
}

function matchCategoryAndSub(text: string, txType: 'expense' | 'income', categories: CategoryRow[]): {
  category?: CategoryRow;
  subCategory?: SubCategoryRow;
  confident: boolean;
} {
  const lower = text.toLowerCase();
  const pool = categories.filter((c) => c.type === txType);
  if (pool.length === 0) return { confident: false };
  for (const cat of pool) {
    for (const sub of Array.isArray(cat.sub_categories) ? cat.sub_categories : []) {
      const words = sub.name.toLowerCase().split(/[\s/&]+/).filter((w) => w.length >= 3);
      if (lower.includes(sub.name.toLowerCase()) || words.some((w) => lower.includes(w))) {
        return { category: cat, subCategory: sub, confident: true };
      }
    }
  }
  for (const rule of KEYWORD_MAP) {
    if (rule.type !== txType) continue;
    if (rule.words.some((w) => new RegExp(`(?:^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`, 'i').test(lower))) {
      const cat = pool.find((c) => rule.catHints.some((h) => c.name.toLowerCase().includes(h))) ?? pool[0];
      const sub = (Array.isArray(cat.sub_categories) ? cat.sub_categories : []).find((s) => rule.subHints.some((h) => s.name.toLowerCase().includes(h)));
      return { category: cat, subCategory: sub, confident: true };
    }
  }
  for (const cat of pool) {
    const firstWord = cat.name.toLowerCase().split(/[\s&/]+/)[0];
    if (firstWord && firstWord.length >= 3 && lower.includes(firstWord)) {
      return { category: cat, confident: true };
    }
  }
  return { category: pool[0], confident: false };
}

function capitalize(str: string): string { const s = str.trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

interface ParsedTx { type: 'expense' | 'income' | 'transfer' | 'debt_payment'; amount: number; wallet: WalletRow; toWallet?: WalletRow; category?: CategoryRow; subCategory?: SubCategoryRow; categoryConfident?: boolean; note: string; txDate?: string; }

function pickDefaultAssetWallet(wallets: WalletRow[]): WalletRow | undefined {
  const assets = wallets.filter((w) => w.kind === 'asset');
  return (
    assets.find((w) => w.sub_type === 'cash' && w.include_in_net_worth !== false) ??
    assets.find((w) => w.sub_type === 'cash') ??
    assets.find((w) => w.sub_type !== 'investment' && /tunai|cash|pribadi/i.test(w.name)) ??
    assets.find(
      (w) => w.include_in_net_worth !== false && w.sub_type !== 'investment' && w.sub_type !== 'savings'
    ) ??
    assets.find((w) => w.sub_type !== 'investment') ??
    assets[0] ??
    wallets[0]
  );
}

function parseCommaTransaction(
  rawText: string,
  wallets: WalletRow[],
  categories: CategoryRow[],
  todayIso?: string
): { ok: true; data: ParsedTx } | { ok: false; error?: string } | null {
  const sections = splitMessageSections(rawText);
  if (sections.length < 2) return null;
  const detected = detectCommaIntent(sections);
  if (!detected) return null;
  if (
    detected.intent === 'receivable_create' ||
    detected.intent === 'receivable_partial' ||
    detected.intent === 'receivable_settle'
  ) {
    return null;
  }

  const defaultAsset = pickDefaultAssetWallet(wallets) ?? wallets[0];
  const remaining = detected.rest.map((s) => s.trim()).filter(Boolean);
  const headLower = sections[0].trim().toLowerCase().replace(/^\/+/, '');

  // 1) Extract nominal section (prefer pure nominal section so digits in notes never pollute amount)
  let amount = 0;
  const amtIdx = remaining.findIndex((s) => extractExactAmountFromSection(s) > 0);
  if (amtIdx >= 0) {
    amount = extractExactAmountFromSection(remaining[amtIdx]);
    remaining.splice(amtIdx, 1);
  } else {
    for (let i = 0; i < remaining.length; i++) {
      const ex = extractAmountsAndCleanText(remaining[i]);
      if (ex.total > 0) {
        amount = ex.total;
        if (ex.cleaned) remaining[i] = ex.cleaned;
        else remaining.splice(i, 1);
        break;
      }
    }
  }
  if (amount <= 0) {
    return detected.explicit
      ? { ok: false, error: 'Nominal belum terbaca. Contoh: <code>keluar, 50rb, cash, makan</code> atau <code>masuk, 1,5jt, bca, gaji</code>.' }
      : { ok: false };
  }

  // 2) Extract optional standalone transaction date section
  let txDate: string | undefined;
  if (todayIso) {
    for (let i = remaining.length - 1; i >= 0; i--) {
      const parsedDate = parseStandaloneDateSection(remaining[i], todayIso);
      if (parsedDate) {
        txDate = parsedDate;
        remaining.splice(i, 1);
        break;
      }
    }
  }

  // 3) Check "bayar, ..." with a liability wallet -> upgrade to debt_payment
  let intent = detected.intent;
  if (/^bayar\b/i.test(headLower) && !detected.explicit) {
    const hasLiab = remaining.some((s) => matchExactWalletInSection(s, wallets)?.kind === 'liability');
    if (hasLiab) intent = 'debt_payment';
  }

  // 4) Transfer
  if (intent === 'transfer') {
    let fromWallet: WalletRow | undefined;
    let toWallet: WalletRow | undefined;
    const noteParts: string[] = [];

    for (const s of remaining) {
      if ((!fromWallet || !toWallet) && /(?:->|=>|\bke\b)/i.test(s)) {
        const arrowParts = s.split(/\s*(?:->|=>|\bke\b)\s*/i);
        if (arrowParts.length >= 2) {
          const fw = findWalletMatches(arrowParts[0], wallets)[0]?.wallet;
          const tw = findWalletMatches(arrowParts[1], wallets)[0]?.wallet;
          if (fw && tw && fw.id !== tw.id) {
            fromWallet = fw;
            toWallet = tw;
            continue;
          }
        }
      }
      const exactW = matchExactWalletInSection(s, wallets);
      if (exactW && !fromWallet) {
        fromWallet = exactW;
      } else if (exactW && !toWallet && exactW.id !== fromWallet.id) {
        toWallet = exactW;
      } else {
        noteParts.push(s);
      }
    }

    if (!fromWallet || !toWallet || fromWallet.id === toWallet.id) {
      return { ok: false, error: 'Dompet asal dan tujuan transfer belum lengkap/berbeda. Contoh: <code>tf, 500rb, bca, bibit, nabung</code>.' };
    }
    const isDebt = toWallet.kind === 'liability' && fromWallet.kind === 'asset';
    const note = noteParts.length > 0 ? capitalize(noteParts.join(', ')) : (isDebt ? `Bayar ${toWallet.name}` : `Transfer ke ${toWallet.name}`);
    return { ok: true, data: { type: isDebt ? 'debt_payment' : 'transfer', amount, wallet: fromWallet, toWallet, note, txDate } };
  }

  // 5) Debt Payment (utang / hutang / bayar utang / cicil utang / lunas utang)
  if (intent === 'debt_payment') {
    let assetWallet: WalletRow | undefined;
    let liabWallet: WalletRow | undefined;
    const noteParts: string[] = [];

    for (const s of remaining) {
      const exactW = matchExactWalletInSection(s, wallets);
      if (exactW?.kind === 'liability' && !liabWallet) {
        liabWallet = exactW;
      } else if (exactW?.kind === 'asset' && !assetWallet) {
        assetWallet = exactW;
      } else {
        noteParts.push(s);
      }
    }
    const chosenAsset = assetWallet ?? defaultAsset;
    if (!liabWallet || !chosenAsset || chosenAsset.id === liabWallet.id) {
      return {
        ok: false,
        error: 'Dompet utang/liabilitas (mis. CC/Paylater/Pinjaman) belum ditemukan. Contoh: <code>utang, 500rb, bca, cc</code>.\nKalau orang lain yang berutang ke Anda, gunakan: <code>piutang, 150rb, Nama, ket</code>.',
      };
    }
    const note = noteParts.length > 0 ? capitalize(noteParts.join(', ')) : `Bayar ${liabWallet.name}`;
    return { ok: true, data: { type: 'debt_payment', amount, wallet: chosenAsset, toWallet: liabWallet, note, txDate } };
  }

  // 6) Expense / Income
  const txType: 'expense' | 'income' = intent === 'income' ? 'income' : 'expense';
  let chosenWallet: WalletRow | undefined;
  const contentParts: string[] = [];

  for (const s of remaining) {
    const exactW = matchExactWalletInSection(s, wallets);
    if (exactW && !chosenWallet) {
      chosenWallet = exactW;
    } else {
      contentParts.push(s);
    }
  }
  const finalWallet = chosenWallet ?? defaultAsset;

  let matchedCat: CategoryRow | undefined;
  let matchedSub: SubCategoryRow | undefined;
  let confident = false;
  let noteParts = [...contentParts];

  if (contentParts.length >= 2) {
    // Prefer a dedicated category/sub-category section when multiple text sections exist
    const catIdx = contentParts.findIndex((s) => matchExactCategoryInSection(s, txType, categories) !== null);
    if (catIdx >= 0) {
      const catMatch = matchExactCategoryInSection(contentParts[catIdx], txType, categories)!;
      matchedCat = catMatch.category;
      matchedSub = catMatch.subCategory;
      confident = catMatch.confident;
      noteParts.splice(catIdx, 1);
    } else {
      const joined = contentParts.join(' ');
      const m = matchCategoryAndSub(joined, txType, categories);
      matchedCat = m.category;
      matchedSub = m.subCategory;
      confident = m.confident;
    }
  } else if (contentParts.length === 1) {
    const exactCat = matchExactCategoryInSection(contentParts[0], txType, categories);
    if (exactCat) {
      matchedCat = exactCat.category;
      matchedSub = exactCat.subCategory;
      confident = exactCat.confident;
    } else {
      const m = matchCategoryAndSub(contentParts[0], txType, categories);
      matchedCat = m.category;
      matchedSub = m.subCategory;
      confident = m.confident;
    }
  } else {
    const m = matchCategoryAndSub('', txType, categories);
    matchedCat = m.category;
    matchedSub = m.subCategory;
    confident = m.confident;
  }

  let note = noteParts.join(', ').trim();
  if (!note) note = matchedSub?.name ?? matchedCat?.name ?? (txType === 'income' ? 'Pemasukan' : 'Pengeluaran');
  return { ok: true, data: { type: txType, amount, wallet: finalWallet, category: matchedCat, subCategory: matchedSub, categoryConfident: confident, note: capitalize(note), txDate } };
}

function parseNaturalMessage(rawText: string, wallets: WalletRow[], categories: CategoryRow[], todayIso?: string): { ok: true; data: ParsedTx } | { ok: false; error?: string } {
  const text = rawText.trim();
  if (!text || wallets.length === 0) return { ok: false };
  const commaRes = parseCommaTransaction(text, wallets, categories, todayIso);
  if (commaRes !== null) return commaRes;
  const defaultAsset = pickDefaultAssetWallet(wallets) ?? wallets[0];
  const lower = text.toLowerCase();

  if (/^(tf|transfer)\b/i.test(text) || text.includes('->') || text.includes('=>')) {
    const { total, cleaned } = extractAmountsAndCleanText(text.replace(/^(tf|transfer)\b/i, '').trim());
    if (total <= 0) return { ok: false };
    let fromWallet: WalletRow | undefined; let toWallet: WalletRow | undefined;
    const arrowSplit = cleaned.split(/\s*(?:->|=>|\bke\b)\s*/i);
    if (arrowSplit.length >= 2) {
      fromWallet = findWalletMatches(arrowSplit[0], wallets)[0]?.wallet;
      toWallet = findWalletMatches(arrowSplit[1], wallets)[0]?.wallet;
    }
    if (!fromWallet || !toWallet) {
      const all = findWalletMatches(cleaned, wallets);
      fromWallet = fromWallet ?? all[0]?.wallet;
      toWallet = toWallet ?? all.find((m) => m.wallet.id !== fromWallet?.id)?.wallet;
    }
    if (fromWallet && toWallet && fromWallet.id !== toWallet.id) {
      const isDebt = toWallet.kind === 'liability' && fromWallet.kind === 'asset';
      return { ok: true, data: { type: isDebt ? 'debt_payment' : 'transfer', amount: total, wallet: fromWallet, toWallet, note: isDebt ? `Bayar ${toWallet.name}` : `Transfer ke ${toWallet.name}` } };
    }
    return { ok: false };
  }

  if (/^bayar\b/i.test(text)) {
    const { total, cleaned } = extractAmountsAndCleanText(text.replace(/^bayar\b/i, '').trim());
    if (total > 0) {
      const matches = findWalletMatches(cleaned, wallets);
      const liab = matches.find((m) => m.wallet.kind === 'liability');
      if (liab) {
        const asset = matches.find((m) => m.wallet.kind === 'asset') ?? { wallet: defaultAsset };
        if (asset.wallet.id !== liab.wallet.id) return { ok: true, data: { type: 'debt_payment', amount: total, wallet: asset.wallet, toWallet: liab.wallet, note: `Bayar ${liab.wallet.name}` } };
      }
    }
  }

  let txType: 'expense' | 'income' = 'expense'; let body = text;
  if (text.startsWith('+')) { txType = 'income'; body = text.slice(1).trim(); }
  else if (text.startsWith('-')) { txType = 'expense'; body = text.slice(1).trim(); }
  else if (/^(masuk|dapat|dpt|terima|income|in)\b/i.test(text)) { txType = 'income'; body = text.replace(/^(masuk|dapat|dpt|terima|income|in)\b/i, '').trim(); }
  else if (/^(keluar|beli|out)\b/i.test(text)) { txType = 'expense'; body = text.replace(/^(keluar|beli|out)\b/i, '').trim(); }
  else if (/\b(gaji|thr|dividen)\b/i.test(lower)) { txType = 'income'; }

  const { total, cleaned } = extractAmountsAndCleanText(body);
  if (total <= 0) return { ok: false };
  const walletMatches = findWalletMatches(cleaned, wallets);
  const chosenWallet = walletMatches[0]?.wallet ?? defaultAsset;
  let note = walletMatches[0] ? stripMatchedWord(cleaned, walletMatches[0].matched) : cleaned;
  note = note.replace(/\b(dari|pakai|via|di|ke)\s*$/i, '').trim();
  const { category, subCategory, confident } = matchCategoryAndSub(note || cleaned, txType, categories);
  if (!note) note = subCategory?.name ?? category?.name ?? (txType === 'income' ? 'Pemasukan' : 'Pengeluaran');
  return { ok: true, data: { type: txType, amount: total, wallet: chosenWallet, category, subCategory, categoryConfident: confident, note: capitalize(note) } };
}

// =============================================================================
// Non-AI Indonesian Screenshot Text Parser (for OCR.space output)
// =============================================================================

function parseIdrNumber(raw: string): number {
  const clean = raw.trim().replace(/\s+/g, '').replace(/[.,]\d{2}$/, '');
  const val = Number(clean.replace(/[.,]/g, ''));
  return Number.isFinite(val) && val > 0 && val <= 10_000_000_000 ? Math.round(val) : 0;
}

function extractAmountFromLine(line: string): number {
  const rp = line.match(/(?:rp\.?|idr)\s*([0-9][0-9.,\s]{2,})/i);
  if (rp) { const v = parseIdrNumber(rp[1]); if (v > 0) return v; }
  const th = line.match(/\b(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?)\b/);
  if (th) { const v = parseIdrNumber(th[1]); if (v > 0) return v; }
  const pl = line.match(/\b(\d{4,9})\b/);
  if (pl) { const v = Number(pl[1]); if (v > 0 && v < 10_000_000_000) return v; }
  return 0;
}

function parseOcrTextScreenshot(rawText: string, caption: string, defaultDate: string, defaultTime: string): ReceiptParsed {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const lower = rawText.toLowerCase();
  const txType: 'expense' | 'income' = /\b(uang masuk|transfer masuk|dana diterima|pembayaran diterima|terima dana|dana masuk)\b/i.test(lower) ? 'income' : 'expense';

  let merchant = 'Screenshot Struk';
  const labelRe = /^(?:merchant|nama\s*merchant|penerima|kepada|tujuan|bayar\s*ke|pembayaran\s*ke|toko|outlet|store|ke)\s*[:=-]?\s*(.*)$/i;
  let foundMerchant = false;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(labelRe);
    if (!m) continue;
    const inline = m[1].trim();
    if (inline.length >= 2 && !/^rp\.?\s*\d/i.test(inline) && !isNoiseMerchantLine(inline)) { merchant = inline.slice(0, 48); foundMerchant = true; break; }
    const next = lines[i + 1]?.trim();
    if (next && next.length >= 2 && !isNoiseMerchantLine(next) && !/^rp\.?\s*\d/i.test(next)) { merchant = next.slice(0, 48); foundMerchant = true; break; }
  }
  if (!foundMerchant) {
    for (const line of lines.slice(0, 12)) {
      const cleaned = line.replace(/^[^\p{L}\p{N}]+/u, '').trim();
      if (!isNoiseMerchantLine(cleaned)) {
        merchant = cleaned; break;
      }
    }
  }

  const totalLabelRe = /(?:grand\s*total|total\s*bayar|total\s*pembayaran|total\s*transaksi|total\s*tagihan|nominal\s*transfer|jumlah\s*bayar|total\s*harga|total|nominal|jumlah)/i;
  let totalAmount = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (NOISE_AMOUNT_LINE_RE.test(line) || !totalLabelRe.test(line)) continue;
    let cand = extractAmountFromLine(line);
    if (cand === 0 && i + 1 < lines.length && !NOISE_AMOUNT_LINE_RE.test(lines[i + 1])) cand = extractAmountFromLine(lines[i + 1]);
    if (cand > 0) { totalAmount = cand; break; }
  }
  if (totalAmount === 0) {
    for (const line of lines) {
      if (NOISE_AMOUNT_LINE_RE.test(line) || !/(?:rp\.?|idr)/i.test(line)) continue;
      const v = extractAmountFromLine(line);
      if (v > totalAmount) totalAmount = v;
    }
  }
  if (totalAmount === 0) {
    for (const line of lines) {
      if (NOISE_AMOUNT_LINE_RE.test(line)) continue;
      for (const n of line.match(/\b\d{1,3}(?:[.,]\d{3})+\b/g) ?? []) {
        const v = parseIdrNumber(n);
        if (v > totalAmount) totalAmount = v;
      }
    }
  }

  let date = defaultDate;
  const iso = rawText.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])\b/);
  const dmy = rawText.match(/\b(0?[1-9]|[12]\d|3[01])[-/](0?[1-9]|1[0-2])[-/](20\d{2})\b/);
  const mon = rawText.match(/\b(0?[1-9]|[12]\d|3[01])\s+([A-Za-z]{3,9})\.?\s+(20\d{2})\b/);
  if (iso) date = `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  else if (dmy) date = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  else if (mon && MONTH_MAP[mon[2].toLowerCase()]) date = `${mon[3]}-${MONTH_MAP[mon[2].toLowerCase()]}-${mon[1].padStart(2, '0')}`;

  let time = defaultTime;
  const tzMatch = rawText.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)(?:[:.]\d{2})?\s*(?:wib|wita|wit)\b/i);
  if (tzMatch) {
    time = `${tzMatch[1].padStart(2, '0')}:${tzMatch[2]}`;
  } else {
    let foundOnDateLine = false;
    for (const line of lines) {
      if (/(20\d{2}|\b[A-Za-z]{3,9}\.?\s+20\d{2}\b|\d{1,2}[-/]\d{1,2}[-/]20\d{2})/.test(line)) {
        const tm = line.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
        if (tm) { time = `${tm[1].padStart(2, '0')}:${tm[2]}`; foundOnDateLine = true; break; }
      }
    }
    if (!foundOnDateLine) {
      const body = lines.length > 1 && /^\d{1,2}[:.]\d{2}\b/.test(lines[0]) ? lines.slice(1).join('\n') : rawText;
      const tm = body.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/);
      if (tm) time = `${tm[1].padStart(2, '0')}:${tm[2]}`;
    }
  }

  return {
    merchant,
    total_amount: Math.round(totalAmount),
    date,
    time,
    transaction_type: txType,
    category_hint: `${merchant} ${caption} ${rawText.slice(0, 300)}`,
    payment_method: `${caption} ${rawText.slice(0, 500)}`,
    summary_note: `Screenshot ${merchant}`,
    items: [],
    engineLabel: 'OCR.space',
  };
}

async function extractWithOcrSpace(base64: string, mimeType: string, caption: string, defaultDate: string, defaultTime: string): Promise<ReceiptParsed> {
  const form = new FormData();
  form.append('apikey', OCR_SPACE_API_KEY);
  form.append('base64Image', `data:${mimeType};base64,${base64}`);
  form.append('OCREngine', '2');
  form.append('isTable', 'true');
  form.append('scale', 'true');
  form.append('detectOrientation', 'true');

  const res = await fetchWithTimeout('https://api.ocr.space/parse/image', { method: 'POST', body: form }, 20_000);
  if (!res.ok) throw new Error(`OCR.space gagal (${res.status}).`);
  const json = (await res.json()) as {
    IsErroredOnProcessing?: boolean;
    ErrorMessage?: string[] | string;
    ParsedResults?: Array<{ ParsedText?: string; ErrorMessage?: string }>;
  };
  if (json.IsErroredOnProcessing) {
    const msg = Array.isArray(json.ErrorMessage) ? json.ErrorMessage.join('; ') : String(json.ErrorMessage ?? 'OCR error');
    throw new Error(`OCR.space: ${msg}`);
  }
  const text = (json.ParsedResults ?? []).map((r) => r.ParsedText ?? '').join('\n').trim();
  if (!text) throw new Error('OCR.space tidak menemukan teks di gambar ini.');
  return parseOcrTextScreenshot(text, caption, defaultDate, defaultTime);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 18_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function makeTelegramTxId(chatId: number, messageId?: number): string {
  if (typeof messageId === 'number' && Number.isFinite(messageId) && messageId > 0) {
    const c = Math.abs(Math.trunc(chatId)).toString(36);
    const m = Math.abs(Math.trunc(messageId)).toString(36);
    return `tx_m${c}_${m}`;
  }
  return genTxId();
}

const seenUpdateIds = new Set<number>();

/**
 * Atomically claims a Telegram webhook update_id so Telegram's automatic retries
 * (which fire ~60s later on slow responses) can NEVER process the same message twice.
 */
async function claimTelegramUpdate(update: Record<string, unknown>): Promise<boolean> {
  const updateId = typeof update?.update_id === 'number' ? update.update_id : null;
  if (updateId === null) return true;

  if (seenUpdateIds.has(updateId)) {
    return false;
  }
  seenUpdateIds.add(updateId);
  if (seenUpdateIds.size > 500) {
    const oldest = seenUpdateIds.values().next().value;
    if (typeof oldest === 'number') seenUpdateIds.delete(oldest);
  }

  const msg = (update.message ?? (update.callback_query as Record<string, unknown> | undefined)?.message) as
    | { chat?: { id?: number }; message_id?: number }
    | undefined;
  const chatId = typeof msg?.chat?.id === 'number' ? msg.chat.id : 0;
  const messageId = typeof msg?.message_id === 'number' ? msg.message_id : null;

  const { error } = await supabase
    .from('telegram_processed_updates')
    .insert({ update_id: updateId, chat_id: chatId, message_id: messageId });

  if (!error) return true;
  // 23505 = unique_violation -> already claimed/processed by another isolate or earlier retry!
  if (error.code === '23505' || /duplicate key/i.test(error.message)) {
    return false;
  }
  // If table does not exist yet, fall back gracefully to in-memory + deterministic txId dedup
  console.warn('telegram_processed_updates insert warning:', error.message);
  return true;
}

function parseJsonLoose(raw: string): Record<string, unknown> {
  const unfenced = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const parsed = JSON.parse(unfenced);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Respon model bukan objek JSON.');
  }
  return parsed as Record<string, unknown>;
}

async function extractWithGemini(base64: string, mimeType: string, categoryNames: string[], caption = ''): Promise<ReceiptParsed> {
  const prompt = `Ekstrak data screenshot struk/bukti pembayaran ini dalam Rupiah bulat. Setiap item sertakan: name, qty, price (harga TOTAL baris dalam Rupiah bulat, bukan harga satuan), dan category_hint (pilih yang paling sesuai dari kategori tersedia). Caption pengguna: "${caption}". Kategori tersedia: ${categoryNames.join(', ')}.`;

  const callInteraction = async (model: string, thinkingLevel: 'minimal' | 'low', label: string, timeoutMs: number): Promise<ReceiptParsed> => {
    const res = await fetchWithTimeout('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY, 'Api-Revision': '2026-05-20' },
      body: JSON.stringify({
        model,
        input: [
          { type: 'image', data: base64, mime_type: mimeType },
          { type: 'text', text: prompt },
        ],
        generation_config: { thinking_level: thinkingLevel },
        response_format: { type: 'text', mime_type: 'application/json', schema: RECEIPT_SCHEMA },
      }),
    }, timeoutMs);
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`${model} (${res.status}): ${errText.slice(0, 220)}`);
    }
    const data = (await res.json()) as { output_text?: string; steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> };
    let rawJson = data.output_text ?? '';
    if (!rawJson && Array.isArray(data.steps)) {
      for (let i = data.steps.length - 1; i >= 0; i--) {
        const step = data.steps[i];
        if (step?.type === 'model_output' && Array.isArray(step.content)) {
          rawJson = step.content.filter((c) => c.type === 'text' && c.text).map((c) => c.text).join('\n');
          if (rawJson) break;
        }
      }
    }
    const parsed = parseJsonLoose(rawJson) as unknown as ReceiptParsed;
    return { ...parsed, transaction_type: parsed.transaction_type === 'income' ? 'income' : 'expense', engineLabel: label };
  };

  // 1a) Fast primary: gemini-3.5-flash-lite with thinking_level="minimal" (~1-3s)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await callInteraction('gemini-3.5-flash-lite', 'minimal', 'Gemini AI (3.5-flash-lite)', 12_000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt === 0 && /\((503|429)\)/.test(msg)) {
        console.warn(`gemini-3.5-flash-lite retry: ${msg}`);
        await sleep(500);
        continue;
      }
      console.error(`gemini-3.5-flash-lite failed: ${msg}`);
      break;
    }
  }

  // 1b) Fast fallback: gemini-4-carbon with thinking_level="low"
  return await callInteraction('gemini-4-carbon', 'low', 'Gemini AI (4-carbon)', 15_000);
}

async function extractWithAriaDeepSeek(base64: string, mimeType: string, categoryNames: string[], caption = ''): Promise<ReceiptParsed> {
  const prompt = `Ekstrak data screenshot struk/bukti pembayaran ini dalam Rupiah bulat. Setiap item sertakan: name, qty, price (harga TOTAL baris dalam Rupiah bulat, bukan harga satuan), dan category_hint (pilih yang paling sesuai dari kategori tersedia). Caption pengguna: "${caption}". Kategori tersedia: ${categoryNames.join(', ')}.\n\nIkuti struktur JSON ini:\n${JSON.stringify(RECEIPT_SCHEMA)}`;
  let lastErr: unknown = new Error('DeepSeek Aria Router gagal.');

  for (const model of DEEPSEEK_VISION_MODELS.slice(0, 2)) {
    try {
      const res = await fetchWithTimeout(`${ARIA_ROUTER_BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ARIA_ROUTER_API_KEY}` },
        body: JSON.stringify({
          model,
          reasoning_effort: 'low',
          max_tokens: 1500,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'Kamu adalah ekstraktor data struk Indonesia yang akurat. Balas HANYA satu objek JSON valid tanpa markdown.' },
            { role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64}` } }] },
          ],
        }),
      }, 18_000);
      if (!res.ok) {
        const errText = await res.text();
        lastErr = new Error(`${model} (${res.status}): ${errText.slice(0, 220)}`);
        console.error('Aria Router failed:', lastErr);
        if (res.status === 401 || res.status === 402) throw lastErr;
        continue;
      }
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }> };
      const rawContent = data.choices?.[0]?.message?.content;
      const contentStr = Array.isArray(rawContent) ? rawContent.map((p) => p.text ?? '').join('\n') : String(rawContent ?? '');
      const parsed = parseJsonLoose(contentStr) as unknown as ReceiptParsed;
      return { ...parsed, transaction_type: parsed.transaction_type === 'income' ? 'income' : 'expense', engineLabel: `DeepSeek AI (${model})` };
    } catch (err) {
      lastErr = err;
      if (err instanceof Error && /\((401|402)\)/.test(err.message)) throw err;
    }
  }
  throw lastErr;
}

const AVAILABLE_CATEGORY_ICONS = [
  'Utensils', 'Car', 'Zap', 'ShoppingBag', 'HeartPulse', 'Gamepad2', 'GraduationCap',
  'Briefcase', 'Laptop', 'TrendingUp', 'Banknote', 'Landmark', 'Smartphone',
  'CreditCard', 'Receipt', 'Wallet', 'PiggyBank', 'Home', 'Tag',
] as const;

const TEXT_CATEGORY_SCHEMA = {
  type: 'object',
  properties: {
    category_id: { type: 'string' },
    sub_category_id: { type: 'string' },
    suggest_new: { type: 'string', enum: ['none', 'new_sub', 'new_category'] },
    suggested_category_name: { type: 'string' },
    suggested_sub_name: { type: 'string' },
    suggested_icon: { type: 'string', enum: [...AVAILABLE_CATEGORY_ICONS] },
  },
  required: ['category_id', 'suggest_new'],
};

const HISTORY_STOP_WORDS = new Set([
  'beli', 'bayar', 'uang', 'untuk', 'buat', 'dari', 'yang', 'dan', 'atau', 'dengan', 'pakai',
  'via', 'di', 'ke', 'sama', 'tadi', 'hari', 'ini', 'bulan', 'kemarin', 'pengeluaran', 'pemasukan', 'transaksi',
]);

function extractMeaningfulTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !HISTORY_STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

async function matchCategoryFromHistory(
  userId: string,
  note: string,
  txType: 'expense' | 'income',
  categories: CategoryRow[]
): Promise<{ category: CategoryRow; subCategory?: SubCategoryRow } | null> {
  const normNote = note.trim().toLowerCase();
  const queryTokens = extractMeaningfulTokens(note);
  if (!normNote || queryTokens.length === 0) return null;

  const pool = categories.filter((c) => c.type === txType);
  if (pool.length === 0) return null;

  const { data: recentRows } = await supabase
    .from('transactions')
    .select('note, merchant, category_id, sub_category_id')
    .eq('user_id', userId)
    .eq('type', txType)
    .not('category_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(80);

  const rows = (recentRows ?? []) as Array<{
    note?: string | null;
    merchant?: string | null;
    category_id?: string | null;
    sub_category_id?: string | null;
  }>;

  let bestRow: (typeof rows)[number] | null = null;
  let bestScore = 0;

  for (const row of rows) {
    const cat = pool.find((c) => c.id === row.category_id);
    if (!cat) continue;
    const rowNote = (row.note ?? '').trim().toLowerCase();
    const rowMerch = (row.merchant ?? '').trim().toLowerCase();
    if (rowNote === normNote || (rowMerch && rowMerch === normNote)) {
      bestRow = row;
      bestScore = 100;
      break;
    }
    const rowTokens = new Set(extractMeaningfulTokens(`${rowNote} ${rowMerch}`));
    if (rowTokens.size === 0) continue;
    let overlap = 0;
    for (const tok of queryTokens) {
      if (rowTokens.has(tok)) overlap++;
    }
    if (overlap === 0) continue;
    const ratio = overlap / Math.max(queryTokens.length, 1);
    const score = overlap >= 2 || ratio >= 0.6 ? overlap * 10 + ratio * 10 : 0;
    if (score > bestScore) {
      bestScore = score;
      bestRow = row;
    }
  }

  if (!bestRow || bestScore < 10) return null;
  const cat = pool.find((c) => c.id === bestRow!.category_id);
  if (!cat) return null;
  const sub = bestRow.sub_category_id
    ? (Array.isArray(cat.sub_categories) ? cat.sub_categories : []).find((s) => s.id === bestRow!.sub_category_id)
    : undefined;
  return { category: cat, subCategory: sub };
}

async function classifyTransactionWithAi(
  note: string,
  amount: number,
  txType: 'expense' | 'income',
  categories: CategoryRow[]
): Promise<{
  category?: CategoryRow;
  subCategory?: SubCategoryRow;
  suggested?: SuggestedCategoryMeta;
  usedAi: boolean;
}> {
  const pool = categories.filter((c) => c.type === txType);
  if (pool.length === 0 || (!GEMINI_API_KEY && !ARIA_ROUTER_API_KEY)) {
    return { usedAi: false };
  }

  const catalogLines = pool
    .map((c) => {
      const subs = (Array.isArray(c.sub_categories) ? c.sub_categories : [])
        .map((s) => `${s.id}:${s.name}`)
        .join(', ');
      return `- ${c.id} | ${c.name}${subs ? ` [sub: ${subs}]` : ''}`;
    })
    .join('\n');

  const prompt =
    `Klasifikasikan transaksi ${txType === 'income' ? 'PEMASUKAN' : 'PENGELUARAN'} berikut ke daftar kategori user:\n` +
    `Catatan: "${note}" | Nominal: Rp ${amount}\n\n` +
    `Daftar kategori user (format id | nama [sub: id:nama]):\n${catalogLines}\n\n` +
    `Aturan:\n` +
    `1. Wajib isi category_id dengan ID kategori user yang PALING mendekati (harus persis dari daftar di atas).\n` +
    `2. Isi sub_category_id jika ada sub-kategori yang benar-benar cocok (kosongkan "" jika tidak ada yang pas).\n` +
    `3. Isi suggest_new:\n` +
    `   - "none" jika kategori & sub-kategori yang ada sudah pas.\n` +
    `   - "new_sub" jika kategori induk cocok tapi belum ada sub-kategori yang pas (isi suggested_sub_name singkat 1-3 kata Bahasa Indonesia).\n` +
    `   - "new_category" HANYA jika tidak ada kategori user yang cocok secara topik (isi suggested_category_name 1-3 kata, opsional suggested_sub_name 1-2 kata, dan suggested_icon).\n` +
    `4. Jangan rekomendasikan nama kategori/sub yang sudah ada di daftar user.`;

  let rawResult: Record<string, unknown> | null = null;

  if (GEMINI_API_KEY) {
    try {
      const res = await fetchWithTimeout(
        'https://generativelanguage.googleapis.com/v1beta/interactions',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': GEMINI_API_KEY,
            'Api-Revision': '2026-05-20',
          },
          body: JSON.stringify({
            model: 'gemini-3.5-flash-lite',
            input: prompt,
            generation_config: { thinking_level: 'minimal' },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: TEXT_CATEGORY_SCHEMA,
            },
          }),
        },
        4_500
      );
      if (res.ok) {
        const data = (await res.json()) as {
          output_text?: string;
          steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
        };
        let rawJson = data.output_text ?? '';
        if (!rawJson && Array.isArray(data.steps)) {
          for (let i = data.steps.length - 1; i >= 0; i--) {
            const step = data.steps[i];
            if (step?.type === 'model_output' && Array.isArray(step.content)) {
              rawJson = step.content.filter((c) => c.type === 'text' && c.text).map((c) => c.text).join('\n');
              if (rawJson) break;
            }
          }
        }
        if (rawJson.trim()) rawResult = parseJsonLoose(rawJson);
      }
    } catch (err) {
      console.warn('AI text categorize (Gemini) skipped:', err instanceof Error ? err.message : err);
    }
  }

  if (!rawResult && ARIA_ROUTER_API_KEY) {
    try {
      const res = await fetchWithTimeout(
        `${ARIA_ROUTER_BASE_URL}/chat/completions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ARIA_ROUTER_API_KEY}` },
          body: JSON.stringify({
            model: ARIA_ROUTER_MODEL || 'deepseek-flash',
            reasoning_effort: 'low',
            max_tokens: 250,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: 'Klasifikasikan transaksi Indonesia. Balas HANYA satu objek JSON valid.' },
              { role: 'user', content: `${prompt}\n\nJSON Schema:\n${JSON.stringify(TEXT_CATEGORY_SCHEMA)}` },
            ],
          }),
        },
        5_500
      );
      if (res.ok) {
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const str = String(data.choices?.[0]?.message?.content ?? '').trim();
        if (str) rawResult = parseJsonLoose(str);
      }
    } catch (err) {
      console.warn('AI text categorize (DeepSeek) skipped:', err instanceof Error ? err.message : err);
    }
  }

  if (!rawResult) return { usedAi: false };

  const catId = String(rawResult.category_id ?? '').trim();
  const subId = String(rawResult.sub_category_id ?? '').trim();
  const matchedCat =
    pool.find((c) => c.id === catId) ??
    pool.find((c) => c.name.toLowerCase() === catId.toLowerCase()) ??
    pool[0];
  const matchedSub =
    matchedCat && subId
      ? (Array.isArray(matchedCat.sub_categories) ? matchedCat.sub_categories : []).find(
          (s) => s.id === subId || s.name.toLowerCase() === subId.toLowerCase()
        )
      : undefined;

  const suggestMode = String(rawResult.suggest_new ?? 'none').trim();
  const rawCatName = titleCaseName(String(rawResult.suggested_category_name ?? '').slice(0, 28));
  const rawSubName = titleCaseName(String(rawResult.suggested_sub_name ?? '').slice(0, 28));
  const rawIcon = String(rawResult.suggested_icon ?? 'Tag').trim();
  const safeIcon = (AVAILABLE_CATEGORY_ICONS as readonly string[]).includes(rawIcon) ? rawIcon : 'Tag';

  let suggested: SuggestedCategoryMeta | undefined;
  if (suggestMode === 'new_sub' && matchedCat && rawSubName) {
    const existingSubs = Array.isArray(matchedCat.sub_categories) ? matchedCat.sub_categories : [];
    const dupSub = existingSubs.some((s) => s.name.toLowerCase() === rawSubName.toLowerCase());
    if (!dupSub) {
      suggested = {
        mode: 'new_sub',
        category_id: matchedCat.id,
        category_name: matchedCat.name,
        sub_category_name: rawSubName,
      };
    }
  } else if (suggestMode === 'new_category' && rawCatName) {
    const dupCat = pool.find((c) => c.name.toLowerCase() === rawCatName.toLowerCase());
    if (!dupCat) {
      suggested = {
        mode: 'new_category',
        category_name: rawCatName,
        sub_category_name: rawSubName || null,
        icon: safeIcon,
      };
    } else if (rawSubName) {
      const existingSubs = Array.isArray(dupCat.sub_categories) ? dupCat.sub_categories : [];
      if (!existingSubs.some((s) => s.name.toLowerCase() === rawSubName.toLowerCase())) {
        suggested = {
          mode: 'new_sub',
          category_id: dupCat.id,
          category_name: dupCat.name,
          sub_category_name: rawSubName,
        };
      }
    }
  }

  return { category: matchedCat, subCategory: matchedSub, suggested, usedAi: true };
}

function genCatId(): string {
  return `cat_${Date.now().toString(36)}${Math.floor(Math.random() * 100).toString(36)}`;
}

function genSubId(): string {
  return `sub_${Date.now().toString(36)}${Math.floor(Math.random() * 100).toString(36)}`;
}

async function extractScreenshotSmart(base64: string, mimeType: string, categoryNames: string[], caption: string, defaultDate: string, defaultTime: string): Promise<ReceiptParsed> {
  if (!GEMINI_API_KEY && !ARIA_ROUTER_API_KEY && !OCR_SPACE_API_KEY) {
    throw new Error('Isi salah satu secret di Supabase Edge Functions: GEMINI_API_KEY, ARIA_ROUTER_API_KEY, atau OCR_SPACE_API_KEY.');
  }
  if (GEMINI_API_KEY) {
    try {
      return await extractWithGemini(base64, mimeType, categoryNames, caption);
    } catch (err) {
      console.error('Gemini failed, trying next fallback:', err);
      if (!ARIA_ROUTER_API_KEY && !OCR_SPACE_API_KEY) throw err;
    }
  }
  if (ARIA_ROUTER_API_KEY) {
    try {
      return await extractWithAriaDeepSeek(base64, mimeType, categoryNames, caption);
    } catch (err) {
      console.error('Aria DeepSeek failed, falling back to OCR.space:', err);
      if (!OCR_SPACE_API_KEY) throw err;
    }
  }
  return await extractWithOcrSpace(base64, mimeType, caption, defaultDate, defaultTime);
}

function clampCutoffDay(day: number | null | undefined): number {
  const n = Math.round(Number(day) || 1);
  return Math.min(28, Math.max(1, n));
}

function getPeriodMonthKeyForDate(isoDate: string, cutoffDay: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate.slice(0, 7);
  const c = clampCutoffDay(cutoffDay);
  if (c <= 1 || d < c) return `${y}-${String(m).padStart(2, '0')}`;
  const next = new Date(Date.UTC(y, m, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getPeriodRangeForMonth(monthKey: string, cutoffDay: number): { start: string; end: string } {
  const [y, m] = monthKey.split('-').map(Number);
  const c = clampCutoffDay(cutoffDay);
  if (!y || !m || c <= 1) {
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      start: `${y}-${String(m).padStart(2, '0')}-01`,
      end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  const prev = new Date(Date.UTC(y, m - 2, c));
  const end = new Date(Date.UTC(y, m - 1, c - 1));
  return {
    start: prev.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
  };
}

async function computeBudgetAlertsText(userId: string, monthKey: string, budgets: BudgetRow[], categories: CategoryRow[], categoryId?: string | null, subCategoryId?: string | null, cutoffDay = 1) {
  if (!budgets.length) return '';
  const relevant = budgets.filter((b) => (b.month_key === 'monthly' || b.month_key === monthKey) && (b.category_id === 'ALL' || (categoryId && b.category_id === categoryId && (!b.sub_category_id || b.sub_category_id === subCategoryId))));
  if (!relevant.length) return '';
  const range = getPeriodRangeForMonth(monthKey, cutoffDay);
  const { data: monthTxs } = await supabase.from('transactions').select('amount, category_id, sub_category_id').eq('user_id', userId).eq('type', 'expense').gte('tx_date', range.start).lte('tx_date', range.end);
  const lines: string[] = [];
  for (const b of relevant) {
    const spent = (monthTxs ?? []).filter((t) => b.category_id === 'ALL' || (t.category_id === b.category_id && (!b.sub_category_id || t.sub_category_id === b.sub_category_id))).reduce((s, t) => s + Number(t.amount), 0);
    const limit = Number(b.limit_amount) || 0;
    if (limit <= 0) continue;
    const pct = Math.round((spent / limit) * 100);
    const cat = categories.find((c) => c.id === b.category_id);
    const sub = b.sub_category_id ? (cat?.sub_categories ?? []).find((s) => s.id === b.sub_category_id) : undefined;
    const label = b.category_id === 'ALL' ? 'Total Bulanan' : sub ? `${cat?.name ?? b.category_id} / ${sub.name}` : (cat?.name ?? b.category_id);
    if (pct >= 100) lines.push(`\n🚨 <b>Budget ${escHtml(label)} terlampaui:</b> ${formatIDR(spent)} / ${formatIDR(limit)} (${pct}%)`);
    else if (pct >= Number(b.alert_threshold || 80)) lines.push(`\n⚠️ <b>Mendekati batas ${escHtml(label)}:</b> ${pct}% (${formatIDR(spent)} / ${formatIDR(limit)})`);
  }
  return lines.join('\n');
}

function buildAutoSplitGroups(
  parsed: ReceiptParsed,
  txType: 'expense' | 'income',
  totalAmount: number,
  categories: CategoryRow[]
): SplitGroup[] {
  const rawItems = Array.isArray(parsed.items)
    ? parsed.items.filter((i) => i && String(i.name ?? '').trim() && Number(i.price) > 0)
    : [];
  if (rawItems.length < 2 || totalAmount <= 0) return [];

  // Decide whether item.price represents line total or unit price
  const sumAsTotal = rawItems.reduce((s, i) => s + Math.max(0, Number(i.price) || 0), 0);
  const sumAsUnit = rawItems.reduce(
    (s, i) => s + Math.max(0, Number(i.price) || 0) * Math.max(1, Number(i.qty) || 1),
    0
  );
  const useQtyMultiply =
    sumAsUnit > 0 &&
    Math.abs(sumAsUnit - totalAmount) < Math.abs(sumAsTotal - totalAmount);

  const buckets = new Map<
    string,
    { label: string; rawSum: number; category_id: string | null; sub_category_id: string | null; names: string[] }
  >();

  for (const item of rawItems) {
    const qty = Math.max(1, Number(item.qty) || 1);
    const lineAmt = Math.max(1, Math.round((Number(item.price) || 0) * (useQtyMultiply ? qty : 1)));
    const hint = `${item.category_hint ?? ''} ${item.name}`.trim();
    const { category, subCategory } = matchCategoryAndSub(hint, txType, categories);
    const key = `${category?.id ?? 'none'}::${subCategory?.id ?? 'none'}`;
    const label = category
      ? `${category.name}${subCategory ? ` / ${subCategory.name}` : ''}`
      : 'Lainnya';
    const existing = buckets.get(key);
    if (existing) {
      existing.rawSum += lineAmt;
      existing.names.push(String(item.name).trim());
    } else {
      buckets.set(key, {
        label,
        rawSum: lineAmt,
        category_id: category?.id ?? null,
        sub_category_id: subCategory?.id ?? null,
        names: [String(item.name).trim()],
      });
    }
  }

  if (buckets.size < 2 || totalAmount < buckets.size) return [];

  const entries = Array.from(buckets.values()).sort((a, b) => b.rawSum - a.rawSum);
  const rawTotal = entries.reduce((s, e) => s + e.rawSum, 0);
  if (rawTotal <= 0) return [];

  // Scale proportionally so groups sum strictly to totalAmount (handles tax/discount/rounding)
  const scaled = entries.map((e) => Math.max(1, Math.round((e.rawSum / rawTotal) * totalAmount)));
  const diff = totalAmount - scaled.reduce((s, v) => s + v, 0);
  scaled[0] = Math.max(1, scaled[0] + diff);

  return entries.map((e, idx) => ({
    label: e.label,
    amount: scaled[idx],
    category_id: e.category_id,
    sub_category_id: e.sub_category_id,
    items_note: e.names.slice(0, 4).join(', ').slice(0, 90),
  }));
}

function parseManualSplitLines(
  rawText: string,
  totalAmount: number,
  txType: 'expense' | 'income',
  categories: CategoryRow[]
): { ok: true; groups: SplitGroup[] } | { ok: false; error: string } {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/^(?:[-•*]\s+|\d+[.)]\s+)/, '').trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { ok: false, error: 'Masukkan minimal 2 baris (1 baris per bagian). Contoh:\n<code>150k belanja dapur\nobat flu</code>' };
  }
  if (lines.length > 10) {
    return { ok: false, error: 'Maksimal 10 bagian split per transaksi.' };
  }

  const parsedLines = lines.map((line) => {
    const { total, cleaned } = extractAmountsAndCleanText(line);
    const note = cleaned.replace(/^[-:,;\s]+|[-:,;\s]+$/g, '').trim();
    return { raw: line, amount: total, note };
  });

  const missingIndexes = parsedLines
    .map((l, idx) => (l.amount <= 0 ? idx : -1))
    .filter((idx) => idx >= 0);

  if (missingIndexes.length > 1) {
    return { ok: false, error: 'Hanya 1 baris (biasanya baris terakhir) yang boleh tanpa nominal untuk mengambil sisa otomatis.' };
  }

  const explicitSum = parsedLines.reduce((s, l) => s + (l.amount > 0 ? l.amount : 0), 0);
  if (missingIndexes.length === 1) {
    const rem = totalAmount - explicitSum;
    if (rem <= 0) {
      return { ok: false, error: `Total nominal yang diketik (${formatIDR(explicitSum)}) harus lebih kecil dari ${formatIDR(totalAmount)} agar sisa baris terakhir positif.` };
    }
    parsedLines[missingIndexes[0]].amount = rem;
  } else if (explicitSum !== totalAmount) {
    const delta = totalAmount - explicitSum;
    const hint = delta > 0
      ? `kurang <b>${formatIDR(delta)}</b>`
      : `lebih <b>${formatIDR(Math.abs(delta))}</b>`;
    return { ok: false, error: `Total pecahan (${formatIDR(explicitSum)}) tidak sama dengan ${formatIDR(totalAmount)} — ${hint}. <i>(Tip: kosongkan nominal baris terakhir agar dihitung otomatis.)</i>` };
  }

  const groups: SplitGroup[] = parsedLines.map((l) => {
    const { category, subCategory } = matchCategoryAndSub(l.note || l.raw, txType, categories);
    const label = category
      ? `${category.name}${subCategory ? ` / ${subCategory.name}` : ''}`
      : 'Lainnya';
    const itemsNote = capitalize(l.note || subCategory?.name || category?.name || 'Split transaksi').slice(0, 100);
    return {
      label,
      amount: Math.round(l.amount),
      category_id: category?.id ?? null,
      sub_category_id: subCategory?.id ?? null,
      items_note: itemsNote,
    };
  });

  return { ok: true, groups };
}

async function executeSplitTransaction(
  originalTx: TxRow,
  groups: SplitGroup[],
  userId: string,
  walletList: WalletRow[],
  catList: CategoryRow[],
  budgetList: BudgetRow[],
  nowIso: string
): Promise<string> {
  const originalAmount = Math.round(Number(originalTx.amount) || 0);
  const sum = groups.reduce((s, g) => s + Math.round(Number(g.amount) || 0), 0);
  if (groups.length < 2 || sum !== originalAmount) {
    throw new Error(`Total split (${formatIDR(sum)}) tidak cocok dengan nominal transaksi (${formatIDR(originalAmount)}).`);
  }

  const prefix = originalTx.merchant ? `${originalTx.merchant} — ` : '';
  const insertedIds: string[] = [];
  const rowsToInsert = groups.map((g, i) => {
    const newId = `${genTxId()}s${i}`;
    insertedIds.push(newId);
    return {
      id: newId,
      user_id: userId,
      type: originalTx.type,
      amount: Math.round(Number(g.amount)),
      wallet_id: originalTx.wallet_id,
      to_wallet_id: originalTx.to_wallet_id ?? null,
      category_id: g.category_id,
      sub_category_id: g.sub_category_id,
      tx_date: originalTx.tx_date,
      tx_time: originalTx.tx_time,
      note: `${prefix}${g.items_note}`.slice(0, 120),
      merchant: originalTx.merchant ?? null,
      source: originalTx.source,
      updated_at: nowIso,
    };
  });

  // Insert all split rows FIRST so a failure never loses the original transaction
  const { error: insErr } = await supabase.from('transactions').insert(rowsToInsert);
  if (insErr) throw new Error(insErr.message);

  const { error: delErr } = await supabase
    .from('transactions')
    .delete()
    .eq('id', originalTx.id)
    .eq('user_id', userId);
  if (delErr) {
    // Best-effort rollback of newly inserted rows
    await supabase.from('transactions').delete().in('id', insertedIds).eq('user_id', userId);
    throw new Error(delErr.message);
  }

  const walletName = walletList.find((w) => w.id === originalTx.wallet_id)?.name ?? '-';
  const lines = rowsToInsert.map((r) => {
    const cat = r.category_id ? catList.find((c) => c.id === r.category_id) : undefined;
    const sub = r.sub_category_id ? (cat?.sub_categories ?? []).find((s) => s.id === r.sub_category_id) : undefined;
    const catLabel = cat ? `${escHtml(cat.name)}${sub ? ` / ${escHtml(sub.name)}` : ''}` : '-';
    return `• <b>${formatIDR(Number(r.amount))}</b> — ${escHtml(r.note)} <i>(${catLabel})</i>`;
  });

  let alertBlock = '';
  if (originalTx.type === 'expense') {
    const seen = new Set<string>();
    const alerts: string[] = [];
    for (const r of rowsToInsert) {
      const k = `${r.category_id ?? ''}::${r.sub_category_id ?? ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const a = await computeBudgetAlertsText(userId, originalTx.tx_date.slice(0, 7), budgetList, catList, r.category_id, r.sub_category_id);
      if (a) alerts.push(a);
    }
    alertBlock = alerts.join('');
  }

  return (
    `✂️ <b>Transaksi Dipecah jadi ${rowsToInsert.length} Bagian</b>\n` +
    `Total tetap: <b>${formatIDR(originalAmount)}</b> · Dompet: ${escHtml(walletName)} <i>(saldo tidak berubah)</i>\n\n` +
    lines.join('\n') +
    (alertBlock ? `\n${alertBlock}` : '')
  );
}

function buildTxKeyboard(tx: Pick<TxRow, 'id' | 'type' | 'receipt_meta'>): InlineMarkup {
  const row1: InlineButton[] = [];
  const row2: InlineButton[] = [];
  const row3: InlineButton[] = [];
  const u = safeCallback(`u:${tx.id}`); if (u) row1.push({ text: '↩️ Batal', callback_data: u });
  const mn = safeCallback(`mn:${tx.id}`);
  if (tx.type === 'expense' || tx.type === 'income') {
    const mw = safeCallback(`mw:${tx.id}`); if (mw) row1.push({ text: '💳 Dompet', callback_data: mw });
    const mc = safeCallback(`mc:${tx.id}`); if (mc) row2.push({ text: '🏷️ Kategori', callback_data: mc });
    if (mn) row2.push({ text: '✏️ Catatan', callback_data: mn });
    const autoCount = Array.isArray(tx.receipt_meta?.split_groups) ? tx.receipt_meta!.split_groups!.length : 0;
    const sp = safeCallback(`sp:${tx.id}`);
    if (sp) row3.push({ text: autoCount >= 2 ? `✂️ Split (${autoCount})` : '✂️ Split', callback_data: sp });
  } else if (mn) {
    row1.push({ text: '✏️ Catatan', callback_data: mn });
  }
  const rows: InlineButton[][] = [];
  if (tx.type === 'expense' || tx.type === 'income') {
    const sug = tx.receipt_meta?.suggested_category;
    if (sug) {
      const ac = safeCallback(`ac:${tx.id}`);
      if (ac) {
        const sugLabel =
          sug.mode === 'new_sub' && sug.sub_category_name
            ? `${shortLabel(sug.category_name, 10)}/${shortLabel(sug.sub_category_name, 12)}`
            : sug.sub_category_name
              ? `${shortLabel(sug.category_name, 12)}/${shortLabel(sug.sub_category_name, 10)}`
              : shortLabel(sug.category_name, 18);
        rows.push([{ text: `➕ Buat Kategori: ${sugLabel}`, callback_data: ac }]);
      }
    }
  }
  if (row1.length) rows.push(row1);
  if (row2.length) rows.push(row2);
  if (row3.length) rows.push(row3);
  return { inline_keyboard: rows };
}
function buildTwoColKeyboard(items: InlineButton[], backData?: string): InlineMarkup {
  const rows: InlineButton[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  if (backData) rows.push([{ text: '← Kembali', callback_data: backData }]);
  return { inline_keyboard: rows };
}

function formatTxDisplayNote(tx: Pick<TxRow, 'merchant' | 'note'>): string {
  const merchant = (tx.merchant ?? '').trim();
  const note = (tx.note ?? '').trim();
  if (!merchant) return note || '-';
  if (!note) return merchant;
  const ml = merchant.toLowerCase();
  const nl = note.toLowerCase();
  if (ml === nl) return note;
  if (nl === `screenshot ${ml}` || nl === `struk ${ml}` || nl.includes(ml)) {
    return nl === `screenshot ${ml}` || nl === `struk ${ml}` ? merchant : note;
  }
  return `${merchant} — ${note}`;
}

function formatTxCard(tx: TxRow, wallets: WalletRow[], categories: CategoryRow[], budgetAlert = '', heading?: string): string {
  const wallet = wallets.find((w) => w.id === tx.wallet_id);
  const toWallet = tx.to_wallet_id ? wallets.find((w) => w.id === tx.to_wallet_id) : undefined;
  const cat = tx.category_id ? categories.find((c) => c.id === tx.category_id) : undefined;
  const sub = tx.sub_category_id ? (cat?.sub_categories ?? []).find((s) => s.id === tx.sub_category_id) : undefined;
  const amount = Number(tx.amount) || 0;
  if (tx.type === 'transfer') return `🔄 <b>${heading ?? 'Transfer Tercatat'}</b>\n• Nominal: <b>${formatIDR(amount)}</b>\n• Rute: ${escHtml(wallet?.name ?? '-')} → ${escHtml(toWallet?.name ?? '-')}\n• Tanggal: ${formatDateID(tx.tx_date)} ${tx.tx_time}`;
  if (tx.type === 'debt_payment') return `💳 <b>${heading ?? 'Pembayaran Liabilitas'}</b>\n• Nominal: <b>${formatIDR(amount)}</b>\n• Rute: ${escHtml(wallet?.name ?? '-')} → ${escHtml(toWallet?.name ?? '-')}\n• Sisa utang: ${formatIDR(toWallet ? Number(toWallet.balance) : 0)}`;
  const balLabel = wallet ? (wallet.kind === 'liability' ? `utang ${formatIDR(Number(wallet.balance))}` : `sisa ${formatIDR(Number(wallet.balance))}`) : '';
  const catLabel = cat ? `${escHtml(cat.name)}${sub ? ` / ${escHtml(sub.name)}` : ''}` : '-';
  const sug = tx.receipt_meta?.suggested_category;
  const sugLine = sug
    ? `\n💡 <i>Saran ${sug.mode === 'new_sub' ? 'sub-kategori' : 'kategori'} baru: <b>${escHtml(sug.category_name)}${sug.sub_category_name ? ` / ${escHtml(sug.sub_category_name)}` : ''}</b></i>`
    : '';
  return `${tx.type === 'income' ? '📈' : '✅'} <b>${heading ?? (tx.type === 'income' ? 'Pemasukan Tercatat' : 'Pengeluaran Tercatat')}</b>\n• Nominal: <b>${formatIDR(amount)}</b>\n• Catatan: ${escHtml(formatTxDisplayNote(tx))}\n• Dompet: ${escHtml(wallet?.name ?? '-')}${balLabel ? ` <i>(${balLabel})</i>` : ''}\n• Kategori: ${catLabel}${sugLine}${budgetAlert ? `\n${budgetAlert}` : ''}`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer); let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
async function downloadTelegramFile(fileId: string): Promise<{ base64: string; filePath: string }> {
  const meta = (await (await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`)).json()) as { ok: boolean; result?: { file_path: string } };
  if (!meta.ok || !meta.result?.file_path) throw new Error('Gagal mengambil metadata file dari Telegram.');
  const binRes = await fetch(`https://api.telegram.org/file/bot${TELEGRAM_BOT_TOKEN}/${meta.result.file_path}`);
  if (!binRes.ok) throw new Error('Gagal mengunduh gambar dari Telegram.');
  return { base64: arrayBufferToBase64(await binRes.arrayBuffer()), filePath: meta.result.file_path };
}

const HELP_TEXT =
  `🤖 <b>DompetKu Bot</b>\n\n` +
  `<b>Format Koma (disarankan, anti ketukar):</b>\n` +
  `• Keluar: <code>keluar, 50rb, cash, makan, warteg</code>\n` +
  `• Masuk: <code>masuk, 1,5jt, bca, gaji, bonus</code>\n` +
  `• Transfer: <code>tf, 500rb, bca, bibit, nabung</code>\n` +
  `• Bayar utang: <code>utang, 1jt, bca, cc, cicilan</code>\n` +
  `• Piutang usaha: <code>piutang, 150rb, Pak Budi, token pln, tempo 5 jan</code>\n` +
  `• Piutang pribadi: <code>piutang pribadi, 100rb, Andi, makan, 7 hari</code>\n` +
  `• Cicil / Lunas: <code>cicil piutang, 50rb, Budi</code> · <code>lunas, Budi</code>\n` +
  `<i>Koma di dalam angka (<code>1,5jt</code>, <code>12,5rb</code>, <code>50,000</code>, <code>10,5k</code>) aman &amp; tidak terpotong. Tanggal opsional (mis. <code>kemarin</code>, <code>5 jan</code>).</i>\n\n` +
  `<b>Format Cepat (tanpa koma):</b>\n` +
  `• <code>kopi 18k gopay</code> · <code>masuk 5jt gaji bca</code>\n` +
  `• <code>tf 500k bca ke bibit</code> · <code>piutang 150rb Budi pln</code>\n\n` +
  `<b>Menu:</b>\n` +
  `/hari · /minggu · /budget · /piutang\n` +
  `/saldo · /networth · /batal\n\n` +
  `📸 Kirim screenshot struk untuk catat otomatis.`;

interface ReceivablePayment {
  id: string;
  date: string;
  amount: number;
  note?: string;
}

interface ReceivableRow {
  id: string;
  kind: 'personal' | 'business';
  counterparty: string;
  description: string;
  amount: number | string;
  paid_amount: number | string;
  payments?: ReceivablePayment[] | null;
  status: 'open' | 'partial' | 'settled';
  start_date?: string;
  due_date: string | null;
}

function genRcvId(): string {
  return `rcv_${Date.now().toString(36)}${Math.floor(Math.random() * 1000).toString(36)}`;
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function addMonthsIso(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const targetMonthIdx = m - 1 + months;
  const targetYear = y + Math.floor(targetMonthIdx / 12);
  const normMonth = ((targetMonthIdx % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, normMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, maxDay);
  return `${targetYear}-${String(normMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function endOfMonthIso(isoDate: string): string {
  const [y, m] = isoDate.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

const RCV_MONTH_MAP: Record<string, number> = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2,
  mar: 3, maret: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  agu: 8, agt: 8, agustus: 8, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10,
  nov: 11, november: 11,
  des: 12, desember: 12, dec: 12, december: 12,
};

function parseReceivableDueDate(text: string, todayIso: string): { dueDate: string | null; cleaned: string } {
  const strip = (matched: string) =>
    text.replace(matched, ' ').replace(/\s{2,}/g, ' ').trim();
  const prefix = '(?:jatuh\\s+tempo|jtempo|tempo|jt)';

  // 1) tempo YYYY-MM-DD
  const isoMatch = text.match(new RegExp(`\\b${prefix}\\s+(?:tgl\\.?\\s+)?(\\d{4}-\\d{2}-\\d{2})\\b`, 'i'));
  if (isoMatch) {
    return { dueDate: isoMatch[1], cleaned: strip(isoMatch[0]) };
  }

  // 2) tempo DD/MM or DD-MM (optional /YYYY or /YY)
  const dmMatch = text.match(
    new RegExp(`\\b${prefix}\\s+(?:tgl\\.?\\s+)?(\\d{1,2})[/-](\\d{1,2})(?:[/-](\\d{2,4}))?\\b`, 'i')
  );
  if (dmMatch) {
    const day = Number(dmMatch[1]);
    const month = Number(dmMatch[2]);
    const curYear = Number(todayIso.slice(0, 4));
    const year = dmMatch[3]
      ? dmMatch[3].length === 2
        ? 2000 + Number(dmMatch[3])
        : Number(dmMatch[3])
      : curYear;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const clampedDay = Math.min(day, maxDay);
      let candidate = `${year}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
      if (!dmMatch[3] && candidate < todayIso) {
        const nextMaxDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate();
        candidate = `${year + 1}-${String(month).padStart(2, '0')}-${String(Math.min(day, nextMaxDay)).padStart(2, '0')}`;
      }
      return { dueDate: candidate, cleaned: strip(dmMatch[0]) };
    }
  }

  // 3) tempo 5 jan / tempo 5 januari / tempo 5 jan 2027
  const namedMonthMatch = text.match(
    new RegExp(`\\b${prefix}\\s+(?:tgl\\.?\\s+)?(\\d{1,2})\\s+([a-z]{3,10})(?:\\s+(\\d{2,4}))?\\b`, 'i')
  );
  if (namedMonthMatch) {
    const month = RCV_MONTH_MAP[namedMonthMatch[2].toLowerCase()];
    const day = Number(namedMonthMatch[1]);
    if (month && day >= 1 && day <= 31) {
      const curYear = Number(todayIso.slice(0, 4));
      const year = namedMonthMatch[3]
        ? namedMonthMatch[3].length === 2
          ? 2000 + Number(namedMonthMatch[3])
          : Number(namedMonthMatch[3])
        : curYear;
      const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      let candidate = `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, maxDay)).padStart(2, '0')}`;
      if (!namedMonthMatch[3] && candidate < todayIso) {
        const nextMaxDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate();
        candidate = `${year + 1}-${String(month).padStart(2, '0')}-${String(Math.min(day, nextMaxDay)).padStart(2, '0')}`;
      }
      return { dueDate: candidate, cleaned: strip(namedMonthMatch[0]) };
    }
  }

  // 4) tempo 5 hari / 5hr / 5h | 2 minggu / 2mgg | 1 bulan / 1bln
  const relDaysMatch = text.match(new RegExp(`\\b${prefix}\\s+(\\d{1,3})\\s*(?:hari|hr|h)\\b`, 'i'));
  if (relDaysMatch) {
    const days = Math.max(0, Number(relDaysMatch[1]) || 0);
    return { dueDate: addDaysIso(todayIso, days), cleaned: strip(relDaysMatch[0]) };
  }
  const relWeeksMatch = text.match(new RegExp(`\\b${prefix}\\s+(\\d{1,2})\\s*(?:minggu|mgg|pekan)\\b`, 'i'));
  if (relWeeksMatch) {
    const weeks = Math.max(1, Number(relWeeksMatch[1]) || 1);
    return { dueDate: addDaysIso(todayIso, weeks * 7), cleaned: strip(relWeeksMatch[0]) };
  }
  const relMonthsMatch = text.match(new RegExp(`\\b${prefix}\\s+(\\d{1,2})\\s*(?:bulan|bln)\\b`, 'i'));
  if (relMonthsMatch) {
    const months = Math.max(1, Number(relMonthsMatch[1]) || 1);
    return { dueDate: addMonthsIso(todayIso, months), cleaned: strip(relMonthsMatch[0]) };
  }

  // 5) tempo besok / lusa / akhir bulan
  const keywordMatch = text.match(new RegExp(`\\b${prefix}\\s+(besok|lusa|akhir\\s+bulan)\\b`, 'i'));
  if (keywordMatch) {
    const kw = keywordMatch[1].toLowerCase().replace(/\s+/g, ' ');
    const dueDate =
      kw === 'besok'
        ? addDaysIso(todayIso, 1)
        : kw === 'lusa'
          ? addDaysIso(todayIso, 2)
          : endOfMonthIso(todayIso);
    return { dueDate, cleaned: strip(keywordMatch[0]) };
  }

  // 6) tempo tgl 5 / tempo 5 / jt 25 (day-of-month, rolls to next month if already past)
  const dayOnlyMatch = text.match(new RegExp(`\\b${prefix}\\s+(?:tgl\\.?\\s+)?(\\d{1,2})(?!\\s*(?:rb|ribu|k|jt|juta|%|\\d))\\b`, 'i'));
  if (dayOnlyMatch) {
    const day = Number(dayOnlyMatch[1]);
    if (day >= 1 && day <= 31) {
      const [y, m] = todayIso.split('-').map(Number);
      const maxCur = new Date(Date.UTC(y, m, 0)).getUTCDate();
      let candidate = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, maxCur)).padStart(2, '0')}`;
      if (candidate < todayIso) {
        const nextY = m === 12 ? y + 1 : y;
        const nextM = m === 12 ? 1 : m + 1;
        const maxNext = new Date(Date.UTC(nextY, nextM, 0)).getUTCDate();
        candidate = `${nextY}-${String(nextM).padStart(2, '0')}-${String(Math.min(day, maxNext)).padStart(2, '0')}`;
      }
      return { dueDate: candidate, cleaned: strip(dayOnlyMatch[0]) };
    }
  }

  return { dueDate: null, cleaned: text };
}

function titleCaseName(raw: string): string {
  const acronyms = new Set(['pt', 'cv', 'ud', 'tb', 'pd', 'rs', 'rt', 'rw']);
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const low = w.toLowerCase().replace(/\.$/, '');
      if (acronyms.has(low)) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
}

const RCV_DESC_KEYWORDS = new Set([
  'pln', 'token', 'listrik', 'pdam', 'aetra', 'air', 'bpjs', 'pulsa', 'kuota', 'paket', 'data',
  'topup', 'voucher', 'wifi', 'indihome', 'internet', 'barang', 'pinjam', 'pinjaman', 'utang',
  'hutang', 'bayar', 'tagihan', 'beli', 'order', 'pesanan', 'makan', 'kopi', 'rokok', 'galon',
  'gas', 'transfer', 'tf', 'tarik', 'tunai', 'cash', 'jasa', 'servis', 'service', 'ongkir',
  'cicil', 'dp', 'sisa', 'sewa', 'kredit', 'bon', 'kasbon', 'belanja', 'sembako', 'beras',
  'bensin', 'bbm', 'untuk', 'buat', 'keperluan', 'ket',
]);

function splitCounterpartyAndDesc(raw: string): { counterparty: string; description: string } {
  const clean = raw.trim();
  if (!clean) return { counterparty: '', description: '' };

  // 1) Explicit separator ("Budi Santoso - token pln" / "Budi Santoso, pulsa" / "Budi Santoso: pln")
  const sepMatch = clean.match(/^(.+?)\s*(?:-|:|,)\s*(.+)$/);
  if (sepMatch) {
    return { counterparty: titleCaseName(sepMatch[1]), description: capitalize(sepMatch[2]) };
  }

  const words = clean.split(/\s+/);
  const honorifics = new Set(['pak', 'bpk', 'bp', 'bu', 'ibu', 'mas', 'mba', 'mbak', 'bang', 'kak', 'om', 'tante', 'toko', 'warung', 'pt', 'cv', 'ud', 'bengkel', 'kios']);
  const startsWithHonorific = words.length >= 2 && honorifics.has(words[0].toLowerCase().replace(/\.$/, ''));

  // 2) Detect first description keyword after the name (supports 1, 2, or 3+ word customer names!)
  const searchStart = startsWithHonorific ? 2 : 1;
  for (let i = searchStart; i < words.length; i++) {
    const token = words[i].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (RCV_DESC_KEYWORDS.has(token)) {
      const descWords = token === 'untuk' || token === 'buat' || token === 'ket' ? words.slice(i + 1) : words.slice(i);
      return {
        counterparty: titleCaseName(words.slice(0, i).join(' ')),
        description: capitalize(descWords.join(' ')),
      };
    }
  }

  // 3) No separator & no description keyword:
  //    Keep 1-3 word customer names intact (e.g. "Budi Santoso", "Pak Budi Santoso", "Toko Maju Jaya")
  if (words.length <= 3) {
    return { counterparty: titleCaseName(words.join(' ')), description: '' };
  }

  // Longer free text without separator: take 3 words if honorific prefix, else 2 words as name
  const nameLen = startsWithHonorific ? 3 : 2;
  return {
    counterparty: titleCaseName(words.slice(0, nameLen).join(' ')),
    description: capitalize(words.slice(nameLen).join(' ')),
  };
}

function parseCreateReceivableMessage(
  rawText: string,
  todayIso: string
): { ok: true; kind: 'business' | 'personal'; amount: number; counterparty: string; description: string; dueDate: string | null } | { ok: false; error: string } {
  const commaSections = splitMessageSections(rawText);
  if (commaSections.length >= 2) {
    const detected = detectCommaIntent(commaSections);
    if (detected && detected.intent === 'receivable_create') {
      return parseReceivableCommaSections(detected.rest, detected.receivableKind ?? 'business', todayIso);
    }
  }

  let body = rawText.replace(/^(?:\/)?piutang\b/i, '').trim();
  let kind: 'business' | 'personal' = 'business';

  if (/#pribadi\b/i.test(body) || /^pribadi\b/i.test(body) || /\bpribadi$/i.test(body)) {
    kind = 'personal';
    body = body.replace(/#pribadi\b/gi, ' ').replace(/^pribadi\b/i, ' ').replace(/\bpribadi$/i, ' ').replace(/\s{2,}/g, ' ').trim();
  } else if (/#(?:usaha|bisnis)\b/i.test(body) || /^(?:usaha|bisnis)\b/i.test(body)) {
    kind = 'business';
    body = body.replace(/#(?:usaha|bisnis)\b/gi, ' ').replace(/^(?:usaha|bisnis)\b/i, ' ').replace(/\s{2,}/g, ' ').trim();
  }

  const { dueDate, cleaned: withoutDue } = parseReceivableDueDate(body, todayIso);
  const { total, cleaned } = extractAmountsAndCleanText(withoutDue);
  if (total <= 0) {
    return {
      ok: false,
      error: 'Nominal piutang belum terbaca. Contoh: <code>piutang 150rb Pak Budi token pln</code> atau <code>piutang pribadi 100rb Andi pinjam makan</code>.',
    };
  }

  const { counterparty, description } = splitCounterpartyAndDesc(cleaned);
  if (!counterparty) {
    return {
      ok: false,
      error: 'Nama pelanggan/peminjam belum diisi. Contoh: <code>piutang 150rb Pak Budi token pln</code>.',
    };
  }

  return { ok: true, kind, amount: total, counterparty, description, dueDate };
}

function appendReceivableDescription(prev: string, extra: string): string {
  const p = prev.trim();
  const e = extra.trim();
  if (!e) return p;
  if (!p) return e;
  if (p.toLowerCase().includes(e.toLowerCase())) return p;
  return `${p} · ${e}`.slice(0, 220);
}

function formatReceivableCard(r: ReceivableRow, heading?: string): string {
  const amt = Math.round(Number(r.amount) || 0);
  const paid = Math.round(Number(r.paid_amount) || 0);
  const rem = Math.max(0, amt - paid);
  const kindLabel = r.kind === 'business' ? 'Usaha (masuk Rekap Usaha)' : 'Pribadi (di luar Rekap Usaha)';
  const statusLabel = r.status === 'settled' || rem <= 0 ? '✅ Lunas' : paid > 0 ? `⏳ Cicilan (sisa ${formatIDR(rem)})` : '🧾 Belum Lunas';
  return (
    `🧾 <b>${heading ?? 'Piutang Tercatat'}</b>\n` +
    `• Nama: <b>${escHtml(r.counterparty)}</b>\n` +
    `• Nominal: <b>${formatIDR(amt)}</b>${paid > 0 && rem > 0 ? ` <i>(dibayar ${formatIDR(paid)})</i>` : ''}\n` +
    `• Jenis: ${kindLabel}\n` +
    `• Status: ${statusLabel}` +
    (r.description ? `\n• Keterangan: ${escHtml(r.description)}` : '') +
    (r.due_date ? `\n• Jatuh Tempo: ${formatDateID(r.due_date)}` : '')
  );
}

function buildReceivableKeyboard(r: ReceivableRow): InlineMarkup {
  const rows: InlineButton[][] = [];
  const topRow: InlineButton[] = [];
  if (r.status !== 'settled') {
    const toggleCb = safeCallback(`rk:${r.id}`);
    if (toggleCb) {
      topRow.push({
        text: r.kind === 'business' ? '🔄 Pribadi' : '🔄 Usaha',
        callback_data: toggleCb,
      });
    }
    const dueCb = safeCallback(`rt:${r.id}`);
    if (dueCb) topRow.push({ text: '📅 Tempo', callback_data: dueCb });
    const settleCb = safeCallback(`rs:${r.id}`);
    if (settleCb) topRow.push({ text: '✅ Lunas', callback_data: settleCb });
  }
  if (topRow.length > 0) rows.push(topRow);
  const delCb = safeCallback(`rd:${r.id}`);
  if (delCb) rows.push([{ text: '↩️ Hapus Piutang', callback_data: delCb }]);
  return { inline_keyboard: rows };
}

function buildReceivableDueKeyboard(r: ReceivableRow): InlineMarkup {
  const rows: InlineButton[][] = [
    [
      { text: 'Besok (+1hr)', callback_data: `rtd:${r.id}:1d` },
      { text: '+3 Hari', callback_data: `rtd:${r.id}:3d` },
    ],
    [
      { text: '+7 Hari', callback_data: `rtd:${r.id}:7d` },
      { text: '+14 Hari', callback_data: `rtd:${r.id}:14d` },
    ],
    [
      { text: '+30 Hari', callback_data: `rtd:${r.id}:30d` },
      { text: 'Akhir Bulan', callback_data: `rtd:${r.id}:eom` },
    ],
  ];
  const footer: InlineButton[] = [];
  if (r.due_date) footer.push({ text: '❌ Hapus Tempo', callback_data: `rtd:${r.id}:none` });
  footer.push({ text: '⬅️ Kembali', callback_data: `rb:${r.id}` });
  rows.push(footer);
  return { inline_keyboard: rows };
}

function buildReceivablesListKeyboard(rows: ReceivableRow[]): InlineMarkup | undefined {
  const openRows = rows
    .filter((r) => {
      const rem = Math.max(0, Math.round(Number(r.amount) || 0) - Math.round(Number(r.paid_amount) || 0));
      return r.status !== 'settled' && rem > 0;
    })
    .slice(0, 6);
  if (openRows.length === 0) return undefined;
  const buttons: InlineButton[] = [];
  for (const r of openRows) {
    const rem = Math.max(0, Math.round(Number(r.amount) || 0) - Math.round(Number(r.paid_amount) || 0));
    const cb = safeCallback(`rs:${r.id}`);
    if (cb) {
      const compact = rem >= 1_000_000 ? `${(rem / 1_000_000).toFixed(1).replace('.0', '')}jt` : rem >= 1_000 ? `${Math.round(rem / 1_000)}rb` : String(rem);
      buttons.push({ text: `✅ ${shortLabel(r.counterparty, 11)} (${compact})`, callback_data: cb });
    }
  }
  return buttons.length > 0 ? buildTwoColKeyboard(buttons) : undefined;
}

function daysDiffIso(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const a = Date.UTC(fy, fm - 1, fd);
  const b = Date.UTC(ty, tm - 1, td);
  return Math.round((b - a) / 86_400_000);
}

function buildReceivablesAlertMessage(rows: ReceivableRow[], todayIso: string, isSingle = false): string {
  const openRows = rows.filter((r) => {
    const rem = Math.max(0, Math.round(Number(r.amount) || 0) - Math.round(Number(r.paid_amount) || 0));
    return r.status !== 'settled' && rem > 0;
  });

  if (openRows.length === 0) {
    return '✅ <b>Tidak ada piutang aktif</b> — semua tagihan pelanggan & pribadi sudah lunas.';
  }

  const fmtLine = (r: ReceivableRow) => {
    const rem = Math.max(0, Math.round(Number(r.amount) || 0) - Math.round(Number(r.paid_amount) || 0));
    const kindLabel = r.kind === 'business' ? 'Usaha' : 'Pribadi';
    const dueInfo = r.due_date
      ? (() => {
          const diff = daysDiffIso(todayIso, r.due_date);
          if (diff < 0) return ` · <i>lewat ${Math.abs(diff)} hr</i>`;
          if (diff === 0) return ` · <i>jatuh tempo hari ini</i>`;
          return ` · <i>${formatDateID(r.due_date)} (${diff} hr lagi)</i>`;
        })()
      : '';
    const desc = r.description?.trim() ? `\n  <i>${escHtml(r.description.trim())}</i>` : '';
    return `• <b>${escHtml(r.counterparty)}</b> (${kindLabel}) — <b>${formatIDR(rem)}</b>${dueInfo}${desc}`;
  };

  if (isSingle && openRows.length === 1) {
    const r = openRows[0];
    const isOverdue = Boolean(r.due_date && r.due_date < todayIso);
    const title = isOverdue ? '🚨 <b>Pengingat Tagih Piutang (Lewat Tempo)</b>' : '⏰ <b>Pengingat Tagih Piutang</b>';
    return `${title}\n\n${fmtLine(r)}`;
  }

  const overdue: ReceivableRow[] = [];
  const dueSoon: ReceivableRow[] = [];
  const others: ReceivableRow[] = [];

  for (const r of openRows) {
    if (r.due_date) {
      const diff = daysDiffIso(todayIso, r.due_date);
      if (diff < 0) { overdue.push(r); continue; }
      if (diff <= 3) { dueSoon.push(r); continue; }
    }
    others.push(r);
  }

  const bizTotal = openRows
    .filter((r) => r.kind === 'business')
    .reduce((s, r) => s + Math.max(0, Math.round(Number(r.amount) || 0) - Math.round(Number(r.paid_amount) || 0)), 0);
  const perTotal = openRows
    .filter((r) => r.kind !== 'business')
    .reduce((s, r) => s + Math.max(0, Math.round(Number(r.amount) || 0) - Math.round(Number(r.paid_amount) || 0)), 0);

  const sections: string[] = ['🧾 <b>Pengingat Tagih Piutang</b>'];
  if (overdue.length) sections.push(`\n🚨 <b>Lewat Jatuh Tempo (${overdue.length}):</b>\n${overdue.map(fmtLine).join('\n')}`);
  if (dueSoon.length) sections.push(`\n⏰ <b>Jatuh Tempo ≤ 3 Hari (${dueSoon.length}):</b>\n${dueSoon.map(fmtLine).join('\n')}`);
  if (others.length) sections.push(`\n📋 <b>Aktif Lainnya (${others.length}):</b>\n${others.map(fmtLine).join('\n')}`);
  sections.push(
    `\n<b>Total Belum Lunas: ${formatIDR(bizTotal + perTotal)}</b>\n` +
      `• Usaha: ${formatIDR(bizTotal)} · Pribadi: ${formatIDR(perTotal)}`
  );
  return sections.join('\n');
}

async function undoTransaction(tx: TxRow, userId: string, wallets: WalletRow[], nowIso: string): Promise<string> {
  const { error: delErr } = await supabase.from('transactions').delete().eq('id', tx.id).eq('user_id', userId);
  if (delErr) throw new Error(delErr.message);
  await applyWalletUpdates(computeWalletDeltas(wallets, tx, -1), nowIso);
  return `↩️ <b>Transaksi Dibatalkan</b>\n${escHtml(tx.merchant || tx.note || 'Transaksi')} — <b>${formatIDR(Number(tx.amount))}</b> sudah dihapus & saldo <b>${escHtml(wallets.find((w) => w.id === tx.wallet_id)?.name ?? 'dompet')}</b> dikembalikan.`;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function isChatAllowed(chatId: number): boolean {
  return ALLOWED_CHAT_IDS.size === 0 || ALLOWED_CHAT_IDS.has(String(chatId));
}

const ALLOWED_WEB_ORIGINS = new Set([
  'https://wallet.wizion.id',
  'https://dompetku-app.pages.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function getStatusCorsHeaders(req: Request): Record<string, string> {
  const origin = (req.headers.get('origin') ?? '').trim();
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && ALLOWED_WEB_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

Deno.serve(async (req) => {
  const statusCors = getStatusCorsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: statusCors });
  }
  if (req.method === 'GET') {
    const authHeader = req.headers.get('authorization') ?? '';
    const jwt = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    if (!jwt) {
      return new Response('DompetKu Telegram Bot Webhook OK', { status: 200 });
    }
    const { data: userData, error: userErr } = await supabase.auth.getUser(jwt);
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...statusCors, 'Content-Type': 'application/json' },
      });
    }
    const { data: linkRow } = await supabase
      .from('telegram_links')
      .select('telegram_chat_id, username')
      .eq('user_id', userData.user.id)
      .maybeSingle();

    return new Response(
      JSON.stringify({
        telegramBotToken: Boolean(TELEGRAM_BOT_TOKEN),
        telegramWebhookSecret: Boolean(TELEGRAM_WEBHOOK_SECRET),
        allowedChatIds: ALLOWED_CHAT_IDS.size > 0,
        geminiApiKey: Boolean(GEMINI_API_KEY),
        ariaRouterApiKey: Boolean(ARIA_ROUTER_API_KEY),
        ocrSpaceApiKey: Boolean(OCR_SPACE_API_KEY),
        linked: Boolean(linkRow?.telegram_chat_id),
        linkedChatId: linkRow?.telegram_chat_id ? String(linkRow.telegram_chat_id) : null,
        linkedUsername: linkRow?.username ?? null,
      }),
      {
        status: 200,
        headers: { ...statusCors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      }
    );
  }
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

  // Authenticated Web App action (e.g. send receivables reminder to owner's linked Telegram)
  const postAuthHeader = req.headers.get('authorization') ?? '';
  const postJwt = postAuthHeader.toLowerCase().startsWith('bearer ') ? postAuthHeader.slice(7).trim() : '';
  if (postJwt) {
    const { data: userData, error: userErr } = await supabase.auth.getUser(postJwt);
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
        status: 401,
        headers: { ...statusCors, 'Content-Type': 'application/json' },
      });
    }
    const payload = (await req.json().catch(() => ({}))) as {
      action?: string;
      receivableId?: string;
    };
    if (payload.action === 'send_receivables_alert') {
      const { data: linkRow } = await supabase
        .from('telegram_links')
        .select('telegram_chat_id')
        .eq('user_id', userData.user.id)
        .maybeSingle();
      if (!linkRow?.telegram_chat_id) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Telegram belum tertaut. Kirim /link ke bot terlebih dulu.' }),
          { status: 400, headers: { ...statusCors, 'Content-Type': 'application/json' } }
        );
      }
      let q = supabase
        .from('receivables')
        .select('id, kind, counterparty, description, amount, paid_amount, status, due_date')
        .eq('user_id', userData.user.id)
        .neq('status', 'settled')
        .order('due_date', { ascending: true, nullsFirst: false });
      if (payload.receivableId) {
        q = q.eq('id', String(payload.receivableId));
      }
      const { data: rcvRows, error: rcvErr } = await q;
      if (rcvErr) {
        return new Response(JSON.stringify({ ok: false, error: rcvErr.message }), {
          status: 500,
          headers: { ...statusCors, 'Content-Type': 'application/json' },
        });
      }
      const todayIso = getWibNow().toISOString().slice(0, 10);
      const alertMsg = buildReceivablesAlertMessage(
        (rcvRows ?? []) as ReceivableRow[],
        todayIso,
        Boolean(payload.receivableId)
      );
      const tgRes = await sendTelegram(Number(linkRow.telegram_chat_id), alertMsg);
      if (!tgRes) {
        return new Response(JSON.stringify({ ok: false, error: 'Gagal mengirim pesan ke Telegram.' }), {
          status: 502,
          headers: { ...statusCors, 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, count: (rcvRows ?? []).length }), {
        status: 200,
        headers: { ...statusCors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }
    return new Response(JSON.stringify({ ok: false, error: 'Unknown action' }), {
      status: 400,
      headers: { ...statusCors, 'Content-Type': 'application/json' },
    });
  }

  if (!TELEGRAM_WEBHOOK_SECRET) {
    console.error('TELEGRAM_WEBHOOK_SECRET is not configured — rejecting webhook request (fail-closed)');
    return new Response('Webhook secret not configured', { status: 500 });
  }
  const providedSecret = req.headers.get('x-telegram-bot-api-secret-token') ?? '';
  if (!timingSafeEqualStr(providedSecret, TELEGRAM_WEBHOOK_SECRET)) {
    return new Response('Unauthorized', { status: 401 });
  }

  const update = await req.json();
  const nowIso = new Date().toISOString();

  // Deduplicate Telegram webhook retries immediately before doing any work
  const claimed = await claimTelegramUpdate(update as Record<string, unknown>);
  if (!claimed) {
    console.log(`Skipping duplicate Telegram update_id=${update?.update_id}`);
    return new Response('ok');
  }

  if (update?.callback_query) {
    const cq = update.callback_query;
    const callbackId: string = cq.id;
    const data: string = String(cq.data ?? '');
    const chatId: number | undefined = cq.message?.chat?.id;
    const messageId: number | undefined = cq.message?.message_id;
    if (!chatId || !messageId) { await answerCallback(callbackId); return new Response('ok'); }
    if (!isChatAllowed(chatId)) { await answerCallback(callbackId, 'Akses ditolak.', true); return new Response('ok'); }

    const { data: linkRow } = await supabase.from('telegram_links').select('user_id').eq('telegram_chat_id', chatId).maybeSingle();
    if (!linkRow?.user_id) { await answerCallback(callbackId, 'Akun belum ditautkan.', true); return new Response('ok'); }
    const userId: string = linkRow.user_id;
    const [action, txId, targetId] = data.split(':');

    // Receivable inline actions: rk (toggle kind), rt (due picker), rtd (set due), rb (back), rs (settle), rd (delete)
    if (action === 'rk' || action === 'rt' || action === 'rtd' || action === 'rb' || action === 'rs' || action === 'rd') {
      const rcvId = txId;
      const { data: rcvRow } = await supabase
        .from('receivables')
        .select('id, kind, counterparty, description, amount, paid_amount, payments, status, start_date, due_date')
        .eq('id', rcvId)
        .eq('user_id', userId)
        .maybeSingle();

      if (!rcvRow) {
        await answerCallback(callbackId, 'Piutang sudah tidak ada atau sudah dihapus.', true);
        await editTelegram(chatId, messageId, 'ℹ️ <i>Data piutang ini sudah dihapus sebelumnya.</i>');
        return new Response('ok');
      }

      const rcv = rcvRow as ReceivableRow;
      try {
        if (action === 'rt') {
          await answerCallback(callbackId, 'Pilih jatuh tempo');
          await editTelegram(
            chatId,
            messageId,
            `${formatReceivableCard(rcv, 'Atur Jatuh Tempo')}\n\n📅 Pilih tanggal jatuh tempo:`,
            buildReceivableDueKeyboard(rcv)
          );
        } else if (action === 'rtd') {
          const todayIso = getWibNow().toISOString().slice(0, 10);
          let nextDue: string | null = null;
          if (targetId === '1d') nextDue = addDaysIso(todayIso, 1);
          else if (targetId === '3d') nextDue = addDaysIso(todayIso, 3);
          else if (targetId === '7d') nextDue = addDaysIso(todayIso, 7);
          else if (targetId === '14d') nextDue = addDaysIso(todayIso, 14);
          else if (targetId === '30d') nextDue = addDaysIso(todayIso, 30);
          else if (targetId === 'eom') nextDue = endOfMonthIso(todayIso);
          else if (targetId === 'none') nextDue = null;

          const { error: updErr } = await supabase
            .from('receivables')
            .update({ due_date: nextDue, updated_at: nowIso })
            .eq('id', rcv.id)
            .eq('user_id', userId);
          if (updErr) throw new Error(updErr.message);
          const updated: ReceivableRow = { ...rcv, due_date: nextDue };
          await answerCallback(callbackId, nextDue ? `Tempo → ${formatDateID(nextDue)}` : 'Tempo dihapus');
          await editTelegram(
            chatId,
            messageId,
            formatReceivableCard(updated, nextDue ? 'Jatuh Tempo Diperbarui' : 'Jatuh Tempo Dihapus'),
            buildReceivableKeyboard(updated)
          );
        } else if (action === 'rb') {
          await answerCallback(callbackId, 'Kembali');
          await editTelegram(chatId, messageId, formatReceivableCard(rcv), buildReceivableKeyboard(rcv));
        } else if (action === 'rk') {
          const nextKind: 'business' | 'personal' = rcv.kind === 'business' ? 'personal' : 'business';
          const { error: updErr } = await supabase
            .from('receivables')
            .update({ kind: nextKind, updated_at: nowIso })
            .eq('id', rcv.id)
            .eq('user_id', userId);
          if (updErr) throw new Error(updErr.message);
          const updated: ReceivableRow = { ...rcv, kind: nextKind };
          await answerCallback(callbackId, `Jenis → ${nextKind === 'business' ? 'Usaha' : 'Pribadi'}`);
          await editTelegram(
            chatId,
            messageId,
            formatReceivableCard(updated, `Piutang Diubah ke ${nextKind === 'business' ? 'Usaha' : 'Pribadi'}`),
            buildReceivableKeyboard(updated)
          );
        } else if (action === 'rs') {
          const amt = Math.round(Number(rcv.amount) || 0);
          const paid = Math.round(Number(rcv.paid_amount) || 0);
          const rem = Math.max(0, amt - paid);
          const todayIso = getWibNow().toISOString().slice(0, 10);
          const prevPayments = Array.isArray(rcv.payments) ? rcv.payments : [];
          const nextPayments: ReceivablePayment[] =
            rem > 0
              ? [...prevPayments, { id: `pay_${Date.now().toString(36)}`, date: todayIso, amount: rem, note: 'Lunas via Telegram' }]
              : prevPayments;
          const { error: updErr } = await supabase
            .from('receivables')
            .update({ paid_amount: amt, payments: nextPayments, status: 'settled', updated_at: nowIso })
            .eq('id', rcv.id)
            .eq('user_id', userId);
          if (updErr) throw new Error(updErr.message);
          const updated: ReceivableRow = { ...rcv, paid_amount: amt, payments: nextPayments, status: 'settled' };
          await answerCallback(callbackId, `Piutang ${rcv.counterparty} lunas!`);
          await editTelegram(chatId, messageId, formatReceivableCard(updated, 'Piutang Lunas'));
        } else if (action === 'rd') {
          const { error: delErr } = await supabase
            .from('receivables')
            .delete()
            .eq('id', rcv.id)
            .eq('user_id', userId);
          if (delErr) throw new Error(delErr.message);
          await answerCallback(callbackId, 'Piutang dihapus');
          await editTelegram(
            chatId,
            messageId,
            `↩️ <b>Piutang Dihapus</b>\n${escHtml(rcv.counterparty)} — <b>${formatIDR(Number(rcv.amount))}</b> sudah dihapus.`
          );
        }
      } catch (err) {
        await answerCallback(callbackId, err instanceof Error ? err.message : 'Terjadi kesalahan', true);
      }
      return new Response('ok');
    }

    const [{ data: txRow }, { data: wallets }, { data: categories }, { data: budgets }] = await Promise.all([
      supabase.from('transactions').select('*').eq('id', txId).eq('user_id', userId).maybeSingle(),
      supabase.from('wallets').select('*').eq('user_id', userId).eq('archived', false),
      supabase.from('categories').select('*').eq('user_id', userId),
      supabase.from('budgets').select('*').eq('user_id', userId),
    ]);
    if (!txRow) {
      await answerCallback(callbackId, 'Transaksi sudah tidak ada atau sudah dihapus.', true);
      await editTelegram(chatId, messageId, 'ℹ️ <i>Transaksi ini sudah dihapus atau dibatalkan sebelumnya.</i>');
      return new Response('ok');
    }

    const tx = txRow as TxRow; const walletList = (wallets ?? []) as WalletRow[]; const catList = (categories ?? []) as CategoryRow[]; const budgetList = (budgets ?? []) as BudgetRow[];
    try {
      if (action === 'u') {
        const msgText = await undoTransaction(tx, userId, walletList, nowIso);
        await answerCallback(callbackId, 'Transaksi dibatalkan');
        await editTelegram(chatId, messageId, msgText);
      } else if (action === 'mw') {
        const items: InlineButton[] = [];
        for (const w of walletList) { const cb = safeCallback(`sw:${tx.id}:${w.id}`); if (cb) items.push({ text: `${w.id === tx.wallet_id ? '✓ ' : ''}${shortLabel(w.name, 14)}`, callback_data: cb }); }
        await answerCallback(callbackId);
        await editTelegram(chatId, messageId, `💳 <b>Pilih dompet</b> untuk <i>${escHtml(tx.note)} — ${formatIDR(Number(tx.amount))}</i>:`, buildTwoColKeyboard(items, safeCallback(`bk:${tx.id}`) ?? `u:${tx.id}`));
      } else if (action === 'sw' && targetId) {
        const nextWallet = walletList.find((w) => w.id === targetId);
        if (!nextWallet) { await answerCallback(callbackId, 'Dompet tidak ditemukan.', true); return new Response('ok'); }
        if (tx.wallet_id !== nextWallet.id) {
          const reverted = computeWalletDeltas(walletList, tx, -1);
          const merged = walletList.map((w) => { const u = reverted.find((r) => r.id === w.id); return u ? { ...w, balance: u.balance } : w; });
          const updatedTx: TxRow = { ...tx, wallet_id: nextWallet.id };
          const applied = computeWalletDeltas(merged, updatedTx, 1);
          const finalMap = new Map<string, number>();
          for (const u of reverted) finalMap.set(u.id, u.balance);
          for (const u of applied) finalMap.set(u.id, u.balance);
          await applyWalletUpdates(Array.from(finalMap.entries()).map(([id, balance]) => ({ id, balance })), nowIso);
          await supabase.from('transactions').update({ wallet_id: nextWallet.id, updated_at: nowIso }).eq('id', tx.id).eq('user_id', userId);
          const refreshed = walletList.map((w) => (finalMap.has(w.id) ? { ...w, balance: finalMap.get(w.id)! } : w));
          await answerCallback(callbackId, `Dompet → ${nextWallet.name}`);
          await editTelegram(chatId, messageId, formatTxCard(updatedTx, refreshed, catList, '', `Dompet → ${escHtml(nextWallet.name)}`), buildTxKeyboard(updatedTx));
        } else {
          await answerCallback(callbackId, 'Dompet sama.');
          await editTelegram(chatId, messageId, formatTxCard(tx, walletList, catList), buildTxKeyboard(tx));
        }
      } else if (action === 'mc') {
        const items: InlineButton[] = [];
        for (const c of catList.filter((x) => x.type === (tx.type === 'income' ? 'income' : 'expense'))) {
          const cb = safeCallback(`sc:${tx.id}:${c.id}`); if (cb) items.push({ text: `${c.id === tx.category_id ? '✓ ' : ''}${shortLabel(c.name, 14)}`, callback_data: cb });
        }
        await answerCallback(callbackId);
        await editTelegram(chatId, messageId, `🏷️ <b>Pilih kategori</b> untuk <i>${escHtml(tx.note)} — ${formatIDR(Number(tx.amount))}</i>:`, buildTwoColKeyboard(items, safeCallback(`bk:${tx.id}`) ?? `u:${tx.id}`));
      } else if (action === 'sc' && targetId) {
        const nextCat = catList.find((c) => c.id === targetId);
        if (!nextCat) { await answerCallback(callbackId, 'Kategori tidak ditemukan.', true); return new Response('ok'); }
        const strippedMeta: ReceiptMeta | null = tx.receipt_meta ? { ...tx.receipt_meta } : null;
        if (strippedMeta) delete strippedMeta.suggested_category;
        const cleanMeta = strippedMeta && Object.keys(strippedMeta).length > 0 ? strippedMeta : null;
        await supabase.from('transactions').update({ category_id: nextCat.id, sub_category_id: null, receipt_meta: cleanMeta, updated_at: nowIso }).eq('id', tx.id).eq('user_id', userId);
        const updatedTx: TxRow = { ...tx, category_id: nextCat.id, sub_category_id: null, receipt_meta: cleanMeta };
        const subs = Array.isArray(nextCat.sub_categories) ? nextCat.sub_categories : [];
        if (subs.length > 0) {
          const items: InlineButton[] = [];
          for (const s of subs) {
            const cb = safeCallback(`ss:${tx.id}:${s.id}`);
            if (cb) items.push({ text: shortLabel(s.name, 14), callback_data: cb });
          }
          const noneCb = safeCallback(`ss:${tx.id}:-`);
          if (noneCb) items.push({ text: 'Tanpa sub', callback_data: noneCb });
          await answerCallback(callbackId, `Kategori → ${nextCat.name}`);
          await editTelegram(
            chatId,
            messageId,
            `🏷️ <b>Pilih sub-kategori</b> untuk <b>${escHtml(nextCat.name)}</b>\n<i>${escHtml(tx.note)} — ${formatIDR(Number(tx.amount))}</i>:`,
            buildTwoColKeyboard(items, safeCallback(`bk:${tx.id}`) ?? `u:${tx.id}`)
          );
        } else {
          const alertText = updatedTx.type === 'expense' ? await computeBudgetAlertsText(userId, updatedTx.tx_date.slice(0, 7), budgetList, catList, nextCat.id, null) : '';
          await answerCallback(callbackId, `Kategori → ${nextCat.name}`);
          await editTelegram(chatId, messageId, formatTxCard(updatedTx, walletList, catList, alertText, `Kategori → ${escHtml(nextCat.name)}`), buildTxKeyboard(updatedTx));
        }
      } else if (action === 'ss' && targetId) {
        const curCat = catList.find((c) => c.id === tx.category_id);
        let nextSubId: string | null = null;
        let subLabel = '';
        if (targetId !== '-') {
          const foundSub = (curCat?.sub_categories ?? []).find((s) => s.id === targetId);
          if (!foundSub) { await answerCallback(callbackId, 'Sub-kategori tidak ditemukan.', true); return new Response('ok'); }
          nextSubId = foundSub.id;
          subLabel = foundSub.name;
        }
        await supabase.from('transactions').update({ sub_category_id: nextSubId, updated_at: nowIso }).eq('id', tx.id).eq('user_id', userId);
        const updatedTx: TxRow = { ...tx, sub_category_id: nextSubId };
        const alertText = updatedTx.type === 'expense' ? await computeBudgetAlertsText(userId, updatedTx.tx_date.slice(0, 7), budgetList, catList, updatedTx.category_id, nextSubId) : '';
        const heading = subLabel
          ? `Kategori → ${escHtml(curCat?.name ?? '')} / ${escHtml(subLabel)}`
          : `Kategori → ${escHtml(curCat?.name ?? '-')}`;
        await answerCallback(callbackId, subLabel ? `Sub → ${subLabel}` : 'Tanpa sub-kategori');
        await editTelegram(chatId, messageId, formatTxCard(updatedTx, walletList, catList, alertText, heading), buildTxKeyboard(updatedTx));
      } else if (action === 'sp') {
        const autoGroups = Array.isArray(tx.receipt_meta?.split_groups) ? tx.receipt_meta!.split_groups! : [];
        if (autoGroups.length >= 2) {
          const preview = autoGroups
            .map((g) => `• <b>${formatIDR(g.amount)}</b> — ${escHtml(g.label)}\n  <i>${escHtml(g.items_note)}</i>`)
            .join('\n');
          const rows: InlineButton[][] = [];
          const sa = safeCallback(`sa:${tx.id}`); if (sa) rows.push([{ text: `✂️ Pecah jadi ${autoGroups.length} Transaksi`, callback_data: sa }]);
          const sm = safeCallback(`sm:${tx.id}`); if (sm) rows.push([{ text: '✏️ Split Manual (Custom)', callback_data: sm }]);
          rows.push([{ text: '← Kembali', callback_data: safeCallback(`bk:${tx.id}`) ?? `u:${tx.id}` }]);
          await answerCallback(callbackId);
          await editTelegram(
            chatId,
            messageId,
            `✂️ <b>Auto-Split Terdeteksi (${autoGroups.length} Kategori)</b>\nTotal struk: <b>${formatIDR(Number(tx.amount))}</b>\n\n${preview}`,
            { inline_keyboard: rows }
          );
        } else {
          await answerCallback(callbackId, 'Balas pesan dengan rincian split');
          await sendTelegram(
            chatId,
            `✂️ <b>Split Transaksi Manual</b> — Total: <b>${formatIDR(Number(tx.amount))}</b>\n` +
              `Saat ini: <i>${escHtml(tx.merchant || tx.note)}</i>\n\n` +
              `Balas pesan ini (1 baris per bagian). <i>Baris terakhir boleh tanpa nominal agar mengambil sisa otomatis.</i>\n` +
              `Contoh:\n<code>150k belanja dapur\nobat flu</code>\n<code>[#split:${tx.id}]</code>`,
            { force_reply: true, selective: true, input_field_placeholder: '150k makanan (Enter) obat' }
          );
        }
      } else if (action === 'sa') {
        const autoGroups = Array.isArray(tx.receipt_meta?.split_groups) ? tx.receipt_meta!.split_groups! : [];
        if (autoGroups.length < 2) { await answerCallback(callbackId, 'Tidak ada grup auto-split.', true); return new Response('ok'); }
        const summaryMsg = await executeSplitTransaction(tx, autoGroups, userId, walletList, catList, budgetList, nowIso);
        await answerCallback(callbackId, `Dipecah jadi ${autoGroups.length} transaksi!`);
        await editTelegram(chatId, messageId, summaryMsg);
      } else if (action === 'sm') {
        await answerCallback(callbackId, 'Balas pesan dengan rincian split');
        await sendTelegram(
          chatId,
          `✂️ <b>Split Transaksi Manual</b> — Total: <b>${formatIDR(Number(tx.amount))}</b>\n` +
            `Saat ini: <i>${escHtml(tx.merchant || tx.note)}</i>\n\n` +
            `Balas pesan ini (1 baris per bagian). <i>Baris terakhir boleh tanpa nominal agar mengambil sisa otomatis.</i>\n` +
            `Contoh:\n<code>150k belanja dapur\nobat flu</code>\n<code>[#split:${tx.id}]</code>`,
          { force_reply: true, selective: true, input_field_placeholder: '150k makanan (Enter) obat' }
        );
      } else if (action === 'mn') {
        await answerCallback(callbackId, 'Balas pesan untuk ubah catatan');
        await sendTelegram(
          chatId,
          `✏️ <b>Ubah catatan / merchant</b> untuk transaksi <b>${formatIDR(Number(tx.amount))}</b>\n` +
            `Saat ini: <i>${escHtml(tx.merchant || tx.note)}</i>\n\n` +
            `Ketik catatan baru dengan membalas pesan ini:\n<code>[#${tx.id}]</code>`,
          { force_reply: true, selective: true, input_field_placeholder: 'Contoh: Token Listrik PLN' }
        );
      } else if (action === 'ac') {
        const sug = tx.receipt_meta?.suggested_category;
        if (!sug || (tx.type !== 'expense' && tx.type !== 'income')) {
          await answerCallback(callbackId, 'Saran kategori sudah tidak berlaku.', true);
          return new Response('ok');
        }
        const txKind: 'expense' | 'income' = tx.type;
        let finalCatId: string | null = null;
        let finalSubId: string | null = null;
        let finalLabel = sug.category_name;
        let updatedCats = [...catList];

        if (sug.mode === 'new_sub' && sug.sub_category_name) {
          const parent =
            catList.find((c) => c.id === sug.category_id && c.type === txKind) ??
            catList.find((c) => c.name.toLowerCase() === sug.category_name.toLowerCase() && c.type === txKind);
          if (!parent) {
            await answerCallback(callbackId, 'Kategori induk tidak ditemukan.', true);
            return new Response('ok');
          }
          const curSubs = Array.isArray(parent.sub_categories) ? parent.sub_categories : [];
          const existingSub = curSubs.find((s) => s.name.toLowerCase() === sug.sub_category_name!.toLowerCase());
          if (existingSub) {
            finalCatId = parent.id;
            finalSubId = existingSub.id;
          } else {
            const newSub: SubCategoryRow = { id: genSubId(), name: sug.sub_category_name };
            const nextSubs = [...curSubs, newSub];
            const { error: cErr } = await supabase
              .from('categories')
              .update({ sub_categories: nextSubs })
              .eq('id', parent.id)
              .eq('user_id', userId);
            if (cErr) throw new Error(cErr.message);
            finalCatId = parent.id;
            finalSubId = newSub.id;
            updatedCats = catList.map((c) => (c.id === parent.id ? { ...c, sub_categories: nextSubs } : c));
          }
          finalLabel = `${parent.name} / ${sug.sub_category_name}`;
        } else {
          // mode === 'new_category'
          const existingCat = catList.find(
            (c) => c.name.toLowerCase() === sug.category_name.toLowerCase() && c.type === txKind
          );
          if (existingCat) {
            finalCatId = existingCat.id;
            if (sug.sub_category_name) {
              const curSubs = Array.isArray(existingCat.sub_categories) ? existingCat.sub_categories : [];
              const exSub = curSubs.find((s) => s.name.toLowerCase() === sug.sub_category_name!.toLowerCase());
              if (exSub) {
                finalSubId = exSub.id;
              } else {
                const newSub: SubCategoryRow = { id: genSubId(), name: sug.sub_category_name };
                const nextSubs = [...curSubs, newSub];
                const { error: cErr } = await supabase
                  .from('categories')
                  .update({ sub_categories: nextSubs })
                  .eq('id', existingCat.id)
                  .eq('user_id', userId);
                if (cErr) throw new Error(cErr.message);
                finalSubId = newSub.id;
                updatedCats = catList.map((c) => (c.id === existingCat.id ? { ...c, sub_categories: nextSubs } : c));
              }
              finalLabel = `${existingCat.name} / ${sug.sub_category_name}`;
            } else {
              finalLabel = existingCat.name;
            }
          } else {
            const newCatId = genCatId();
            const newSub = sug.sub_category_name ? { id: genSubId(), name: sug.sub_category_name } : null;
            const newSubList = newSub ? [newSub] : [];
            const { error: insCatErr } = await supabase.from('categories').insert({
              id: newCatId,
              user_id: userId,
              name: sug.category_name,
              type: txKind,
              icon: sug.icon || 'Tag',
              color: txKind === 'income' ? '#10b981' : '#2563eb',
              sub_categories: newSubList,
            });
            if (insCatErr) throw new Error(insCatErr.message);
            finalCatId = newCatId;
            finalSubId = newSub?.id ?? null;
            updatedCats = [
              ...catList,
              { id: newCatId, name: sug.category_name, type: txKind, sub_categories: newSubList },
            ];
            finalLabel = newSub ? `${sug.category_name} / ${newSub.name}` : sug.category_name;
          }
        }

        const nextMeta: ReceiptMeta | null = tx.receipt_meta ? { ...tx.receipt_meta } : null;
        if (nextMeta) delete nextMeta.suggested_category;
        const cleanMeta = nextMeta && Object.keys(nextMeta).length > 0 ? nextMeta : null;

        await supabase
          .from('transactions')
          .update({
            category_id: finalCatId,
            sub_category_id: finalSubId,
            receipt_meta: cleanMeta,
            updated_at: nowIso,
          })
          .eq('id', tx.id)
          .eq('user_id', userId);

        const updatedTx: TxRow = {
          ...tx,
          category_id: finalCatId,
          sub_category_id: finalSubId,
          receipt_meta: cleanMeta,
        };
        const alertText =
          updatedTx.type === 'expense'
            ? await computeBudgetAlertsText(userId, updatedTx.tx_date.slice(0, 7), budgetList, updatedCats, finalCatId, finalSubId)
            : '';
        await answerCallback(callbackId, `Dibuat: ${finalLabel}`);
        await editTelegram(
          chatId,
          messageId,
          formatTxCard(updatedTx, walletList, updatedCats, alertText, `Kategori Baru → ${escHtml(finalLabel)}`),
          buildTxKeyboard(updatedTx)
        );
      } else if (action === 'bk') {
        await answerCallback(callbackId);
        await editTelegram(chatId, messageId, formatTxCard(tx, walletList, catList), buildTxKeyboard(tx));
      } else {
        await answerCallback(callbackId);
      }
    } catch (err) {
      await answerCallback(callbackId, err instanceof Error ? err.message : 'Terjadi kesalahan', true);
    }
    return new Response('ok');
  }

  const msg = update?.message;
  if (!msg?.chat?.id) return new Response('ok');
  const chatId: number = msg.chat.id;
  if (!isChatAllowed(chatId)) {
    return new Response('ok');
  }
  const text: string = (msg.text ?? msg.caption ?? '').trim();
  const cmd = text.split(/\s+/)[0]?.toLowerCase().replace(/@\w+$/, '') ?? '';

  if (cmd === '/link') {
    const userId = text.split(/\s+/)[1]?.trim() ?? '';
    if (!/^[0-9a-f-]{32,36}$/i.test(userId)) { await sendTelegram(chatId, '❌ Format salah. Contoh: <code>/link UUID_USER_ANDA</code>'); return new Response('ok'); }
    // Prevent another Telegram chat from hijacking an already-linked account
    const { data: existingOwners } = await supabase
      .from('telegram_links')
      .select('telegram_chat_id')
      .eq('user_id', userId);
    const otherLinked = (existingOwners ?? []).some((row) => Number(row.telegram_chat_id) !== chatId);
    if (otherLinked && !ALLOWED_CHAT_IDS.has(String(chatId))) {
      await sendTelegram(chatId, '⛔ Akun ini sudah tertaut ke Chat ID lain. Putuskan tautan lama di database atau tambahkan Chat ID ke <code>ALLOWED_TELEGRAM_CHAT_IDS</code>.');
      return new Response('ok');
    }
    const { error } = await supabase.from('telegram_links').upsert({ telegram_chat_id: chatId, user_id: userId, username: msg.from?.username ?? null });
    await sendTelegram(chatId, error ? `❌ Gagal menautkan akun: ${escHtml(error.message)}` : `✅ Chat ID <code>${chatId}</code> berhasil ditautkan ke DompetKu!\n\n${HELP_TEXT}`);
    return new Response('ok');
  }

  const { data: linkRow } = await supabase.from('telegram_links').select('user_id').eq('telegram_chat_id', chatId).maybeSingle();
  if (!linkRow?.user_id) {
    await sendTelegram(chatId, `👋 Halo! Chat ID Anda: <code>${chatId}</code>\nTautkan dulu ke akun Supabase Anda:\n<code>/link UUID_USER_ANDA</code>`);
    return new Response('ok');
  }

  const userId: string = linkRow.user_id;
  const [{ data: wallets }, { data: categories }, { data: budgets }, { data: userSettingsRow }] = await Promise.all([
    supabase.from('wallets').select('*').eq('user_id', userId).eq('archived', false),
    supabase.from('categories').select('*').eq('user_id', userId),
    supabase.from('budgets').select('*').eq('user_id', userId),
    supabase.from('user_settings').select('month_cutoff_day').eq('user_id', userId).maybeSingle(),
  ]);
  const walletList = (wallets ?? []) as WalletRow[]; const catList = (categories ?? []) as CategoryRow[]; const budgetList = (budgets ?? []) as BudgetRow[];
  const cutoffDay = clampCutoffDay((userSettingsRow as { month_cutoff_day?: number } | null)?.month_cutoff_day);
  const wibNow = getWibNow(); const today = wibNow.toISOString().slice(0, 10); const monthKey = getPeriodMonthKeyForDate(today, cutoffDay); const nowTime = wibNow.toISOString().slice(11, 16);

  // Reply handler for [✂️ Split] ForceReply prompt
  const replyText: string = String(msg.reply_to_message?.text ?? '');
  const splitMatch = replyText.match(/\[#split:(tx_[a-z0-9_]+)\]/i);
  if (splitMatch && text && !text.startsWith('/')) {
    const targetTxId = splitMatch[1];
    const { data: existingRow } = await supabase
      .from('transactions')
      .select('*')
      .eq('id', targetTxId)
      .eq('user_id', userId)
      .maybeSingle();

    if (!existingRow) {
      await sendTelegram(chatId, 'ℹ️ Transaksi sudah dihapus atau tidak ditemukan.');
      return new Response('ok');
    }

    const existingTx = existingRow as TxRow;
    if (existingTx.type !== 'expense' && existingTx.type !== 'income') {
      await sendTelegram(chatId, 'ℹ️ Split hanya tersedia untuk transaksi pengeluaran / pemasukan.');
      return new Response('ok');
    }

    const splitParsed = parseManualSplitLines(text, Math.round(Number(existingTx.amount) || 0), existingTx.type, catList);
    if (!splitParsed.ok) {
      await sendTelegram(
        chatId,
        `❌ ${splitParsed.error}\n\nBalas lagi pesan ini untuk mencoba ulang:\n<code>[#split:${existingTx.id}]</code>`,
        { force_reply: true, selective: true, input_field_placeholder: '150k makanan (Enter) obat' }
      );
      return new Response('ok');
    }

    try {
      const summaryMsg = await executeSplitTransaction(existingTx, splitParsed.groups, userId, walletList, catList, budgetList, nowIso);
      await sendTelegram(chatId, summaryMsg);
    } catch (err) {
      await sendTelegram(chatId, `❌ Gagal split transaksi: ${escHtml(err instanceof Error ? err.message : String(err))}`);
    }
    return new Response('ok');
  }

  // Reply handler for [✏️ Catatan] ForceReply prompt
  const editNoteMatch = replyText.match(/\[#(tx_[a-z0-9_]+)\]/i);
  if (editNoteMatch && text && !text.startsWith('/')) {
    const targetTxId = editNoteMatch[1];
    const { data: existingRow } = await supabase
      .from('transactions')
      .select('*')
      .eq('id', targetTxId)
      .eq('user_id', userId)
      .maybeSingle();

    if (!existingRow) {
      await sendTelegram(chatId, 'ℹ️ Transaksi sudah dihapus atau tidak ditemukan.');
      return new Response('ok');
    }

    const existingTx = existingRow as TxRow;
    const cleanNote = text.trim().slice(0, 120);
    const updatePatch: Record<string, unknown> = { note: cleanNote, updated_at: nowIso };
    if (existingTx.source === 'receipt') {
      updatePatch.merchant = cleanNote;
    }

    const { error: updErr } = await supabase
      .from('transactions')
      .update(updatePatch)
      .eq('id', targetTxId)
      .eq('user_id', userId);

    if (updErr) {
      await sendTelegram(chatId, `❌ Gagal mengubah catatan: ${escHtml(updErr.message)}`);
      return new Response('ok');
    }

    const updatedTx: TxRow = {
      ...existingTx,
      note: cleanNote,
      merchant: existingTx.source === 'receipt' ? cleanNote : existingTx.merchant,
    };
    await sendTelegram(
      chatId,
      formatTxCard(updatedTx, walletList, catList, '', 'Catatan Diperbarui'),
      buildTxKeyboard(updatedTx)
    );
    return new Response('ok');
  }

  const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
  const doc = msg.document as { file_id?: string; mime_type?: string; file_name?: string } | undefined;
  if (doc?.file_id && doc.mime_type === 'application/pdf') {
    await sendTelegram(chatId, 'ℹ️ Saat ini bot fokus pada <b>gambar / screenshot</b> bukti pembayaran (PNG/JPG). Silakan kirim screenshot-nya ya.');
    return new Response('ok');
  }
  const supportedDoc = doc?.file_id && doc.mime_type && doc.mime_type.startsWith('image/');

  if (hasPhoto || supportedDoc) {
    const txId = makeTelegramTxId(chatId, typeof msg.message_id === 'number' ? msg.message_id : undefined);
    // Secondary idempotency guard: if this Telegram message was already recorded (even after split), skip!
    const { data: existingDup } = await supabase
      .from('transactions')
      .select('id')
      .eq('user_id', userId)
      .in('id', [txId, `${txId}s0`])
      .limit(1);
    if (existingDup && existingDup.length > 0) {
      console.log(`Skipping already-recorded receipt message ${txId}`);
      return new Response('ok');
    }

    const fileId = hasPhoto ? msg.photo[msg.photo.length - 1].file_id : doc!.file_id!;
    const mimeType = hasPhoto ? 'image/jpeg' : doc!.mime_type!;
    const fileName = hasPhoto ? `screenshot-${Date.now()}.jpg` : (doc!.file_name ?? 'screenshot.png');

    const processPhotoJob = async () => {
      try {
        const waitMsg = GEMINI_API_KEY
          ? '🔍 Membaca screenshot (Gemini AI)...'
          : ARIA_ROUTER_API_KEY
            ? '🔍 Membaca screenshot (DeepSeek AI)...'
            : '🔍 Membaca screenshot (OCR.space)...';
        await sendTelegram(chatId, waitMsg);
        const { base64 } = await downloadTelegramFile(fileId);
        const parsed = await extractScreenshotSmart(base64, mimeType, catList.map((c) => c.name), text, today, nowTime);
        const amount = Math.max(0, Math.round(Number(parsed.total_amount) || 0));
        if (amount <= 0) {
          await sendTelegram(chatId, `❌ Total nominal belum terbaca (${escHtml(parsed.engineLabel)}). Coba kirim screenshot yang lebih tajam atau ketik langsung mis. <code>kopi 18k gopay</code>.`);
          return;
        }
        const txType: 'expense' | 'income' = parsed.transaction_type === 'income' ? 'income' : 'expense';
        const matchedWallet = findWalletMatches(`${text} ${parsed.payment_method ?? ''}`, walletList)[0]?.wallet ?? pickDefaultAssetWallet(walletList);
        if (!matchedWallet) { await sendTelegram(chatId, '❌ Belum ada dompet aktif. Tambahkan dompet dulu di web app.'); return; }
        const { category: matchedCat, subCategory: matchedSub } = matchCategoryAndSub(`${parsed.category_hint ?? ''} ${parsed.merchant ?? ''} ${parsed.summary_note ?? ''}`, txType, catList);
        const txDate = /^\d{4}-\d{2}-\d{2}$/.test(parsed.date ?? '') ? parsed.date! : today;
        const txTime = /^\d{2}:\d{2}$/.test(parsed.time ?? '') ? parsed.time! : nowTime;
        const autoSplitGroups = buildAutoSplitGroups(parsed, txType, amount, catList);
        const receiptMeta: ReceiptMeta = {
          fileName,
          mimeType,
          summary: parsed.engineLabel,
          ...(autoSplitGroups.length >= 2 ? { split_groups: autoSplitGroups } : {}),
        };
        const { error: txErr } = await supabase.from('transactions').insert({
          id: txId, user_id: userId, type: txType, amount, wallet_id: matchedWallet.id, category_id: matchedCat?.id ?? null, sub_category_id: matchedSub?.id ?? null,
          tx_date: txDate, tx_time: txTime, note: parsed.summary_note || `Screenshot ${parsed.merchant}`, merchant: parsed.merchant, items: parsed.items ?? [],
          source: 'receipt', receipt_meta: receiptMeta, updated_at: nowIso,
        });
        if (txErr) {
          if (txErr.code === '23505' || /duplicate key/i.test(txErr.message)) {
            console.log(`Duplicate receipt insert blocked by PK: ${txId}`);
            return;
          }
          throw new Error(txErr.message);
        }
        // Re-fetch latest wallet balance right before applying delta so concurrent ops never drift
        const { data: freshWallets } = await supabase.from('wallets').select('*').eq('user_id', userId).eq('archived', false);
        const activeWallets = ((freshWallets ?? walletList) as WalletRow[]);
        const updates = computeWalletDeltas(activeWallets, { type: txType, amount, wallet_id: matchedWallet.id, to_wallet_id: null }, 1);
        await applyWalletUpdates(updates, nowIso);
        const refreshed = activeWallets.map((w) => { const u = updates.find((x) => x.id === w.id); return u ? { ...w, balance: u.balance } : w; });
        const alertText = txType === 'expense' ? await computeBudgetAlertsText(userId, getPeriodMonthKeyForDate(txDate, cutoffDay), budgetList, catList, matchedCat?.id, matchedSub?.id, cutoffDay) : '';
        const itemsLines = Array.isArray(parsed.items) && parsed.items.length ? `\n\n🧾 <b>Rincian Item:</b>\n${parsed.items.slice(0, 10).map((i) => `• ${i.qty}× ${escHtml(i.name)} — ${formatIDR(i.price)}`).join('\n')}` : '';
        const splitHint = autoSplitGroups.length >= 2
          ? `\n\n✂️ <i>Terdeteksi ${autoSplitGroups.length} kategori berbeda. Tekan <b>Split (${autoSplitGroups.length})</b> untuk memecah otomatis.</i>`
          : '';
        const txObj: TxRow = { id: txId, user_id: userId, type: txType, amount, wallet_id: matchedWallet.id, to_wallet_id: null, category_id: matchedCat?.id ?? null, sub_category_id: matchedSub?.id ?? null, tx_date: txDate, tx_time: txTime, note: parsed.summary_note || `Screenshot ${parsed.merchant}`, merchant: parsed.merchant, source: 'receipt', receipt_meta: receiptMeta };
        await sendTelegram(chatId, formatTxCard(txObj, refreshed, catList, alertText, `Screenshot Dicatat (${parsed.engineLabel})`) + itemsLines + splitHint, buildTxKeyboard(txObj));
      } catch (err) {
        await sendTelegram(chatId, `❌ Gagal membaca screenshot: ${escHtml(err instanceof Error ? err.message : String(err))}`);
      }
    };

    // Return 200 OK to Telegram immediately via EdgeRuntime.waitUntil so Telegram NEVER times out & retries!
    const edgeRuntime = (globalThis as unknown as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
    if (edgeRuntime?.waitUntil) {
      edgeRuntime.waitUntil(processPhotoJob());
      return new Response('ok');
    }
    await processPhotoJob();
    return new Response('ok');
  }

  if (cmd === '/start' || cmd === '/help') { await sendTelegram(chatId, HELP_TEXT); return new Response('ok'); }
  if (cmd === '/saldo') {
    const assets = walletList.filter((w) => w.kind === 'asset'); const liabs = walletList.filter((w) => w.kind === 'liability');
    await sendTelegram(chatId, ['💼 <b>Saldo Multi Dompet</b>', ...assets.map((w) => `• ${escHtml(w.name)}: <b>${formatIDR(Number(w.balance))}</b>${w.include_in_net_worth === false ? ' <i>(di luar aset)</i>' : ''}`), ...(liabs.length ? ['', '💳 <b>Liabilitas</b>', ...liabs.map((w) => `• ${escHtml(w.name)}: -${formatIDR(Number(w.balance))}`)] : [])].join('\n'));
    return new Response('ok');
  }
  if (cmd === '/networth') {
    const includedAssets = walletList.filter((w) => w.kind === 'asset' && w.include_in_net_worth !== false).reduce((s, w) => s + Number(w.balance), 0);
    const liab = walletList.filter((w) => w.kind === 'liability').reduce((s, w) => s + Number(w.balance), 0);
    await sendTelegram(chatId, `📊 <b>Net Worth Anda</b>\n• Total Aset: ${formatIDR(includedAssets)}\n• Total Liabilitas: -${formatIDR(liab)}\n• <b>Net Worth: ${formatIDR(includedAssets - liab)}</b>`);
    return new Response('ok');
  }
  if (cmd === '/hari') {
    const { data: dayTxs } = await supabase.from('transactions').select('type, amount, note, wallet_id, tx_time').eq('user_id', userId).eq('tx_date', today).order('tx_time', { ascending: false });
    const list = dayTxs ?? []; const expList = list.filter((t) => t.type === 'expense'); const incList = list.filter((t) => t.type === 'income');
    const recent = list.slice(0, 3).map((t) => `• ${t.type === 'income' ? '+' : t.type === 'expense' ? '-' : '⇄ '}${formatIDR(Number(t.amount))} ${escHtml(t.note || '')} (${escHtml(walletList.find((x) => x.id === t.wallet_id)?.name ?? '-')})`);
    await sendTelegram(chatId, `📅 <b>Rekap Hari Ini (${formatDateID(today)})</b>\n• Pengeluaran: <b>${formatIDR(expList.reduce((s, t) => s + Number(t.amount), 0))}</b> (${expList.length} tx)\n• Pemasukan: <b>${formatIDR(incList.reduce((s, t) => s + Number(t.amount), 0))}</b> (${incList.length} tx)${recent.length ? `\n\n<b>Terakhir:</b>\n${recent.join('\n')}` : '\n\n<i>Belum ada transaksi hari ini.</i>'}`);
    return new Response('ok');
  }
  if (cmd === '/minggu') {
    const monday = new Date(wibNow.getTime() - ((wibNow.getUTCDay() + 6) % 7) * 86_400_000);
    const dates = Array.from({ length: 7 }, (_, i) => new Date(monday.getTime() + i * 86_400_000).toISOString().slice(0, 10));
    const { data: weekTxs } = await supabase.from('transactions').select('tx_date, amount').eq('user_id', userId).eq('type', 'expense').gte('tx_date', dates[0]).lte('tx_date', dates[6]);
    const totals = new Map<string, number>(dates.map((d) => [d, 0]));
    for (const t of weekTxs ?? []) totals.set(t.tx_date, (totals.get(t.tx_date) ?? 0) + Number(t.amount));
    await sendTelegram(chatId, `📊 <b>Pengeluaran Minggu Ini (Sen–Min)</b>\n${dates.map((d, i) => `• ${DAY_NAMES[i]}: ${formatIDR(totals.get(d) ?? 0)}${d === today ? ' 👈' : ''}`).join('\n')}\n\n<b>Total: ${formatIDR(Array.from(totals.values()).reduce((s, v) => s + v, 0))}</b>`);
    return new Response('ok');
  }
  if (cmd === '/piutang' && text.trim().toLowerCase() === '/piutang') {
    const { data: rcvRows } = await supabase
      .from('receivables')
      .select('id, kind, counterparty, description, amount, paid_amount, status, due_date')
      .eq('user_id', userId)
      .neq('status', 'settled')
      .order('due_date', { ascending: true, nullsFirst: false });
    const list = (rcvRows ?? []) as ReceivableRow[];
    await sendTelegram(chatId, buildReceivablesAlertMessage(list, today), buildReceivablesListKeyboard(list));
    return new Response('ok');
  }

  const commaIntent = detectCommaIntent(splitMessageSections(text));

  // Create or Merge Receivable via chat: "piutang, 150rb, Pak Budi, token pln" or "piutang 150rb Pak Budi token pln"
  if (commaIntent?.intent === 'receivable_create' || /^(?:\/)?piutang\b\s+.+/i.test(text)) {
    const parsedRcv = parseCreateReceivableMessage(text, today);
    if (!parsedRcv.ok) {
      await sendTelegram(chatId, `❌ ${parsedRcv.error}`);
      return new Response('ok');
    }

    // Check existing active receivable with the same kind and customer name (case-insensitive)
    const normName = parsedRcv.counterparty.trim().toLowerCase();
    const { data: existingRows } = await supabase
      .from('receivables')
      .select('id, kind, counterparty, description, amount, paid_amount, payments, status, start_date, due_date')
      .eq('user_id', userId)
      .eq('kind', parsedRcv.kind)
      .neq('status', 'settled')
      .order('updated_at', { ascending: false });

    const existingMatch = ((existingRows ?? []) as ReceivableRow[]).find(
      (r) => r.counterparty.trim().toLowerCase() === normName
    );

    if (existingMatch) {
      const prevAmt = Math.max(0, Math.round(Number(existingMatch.amount) || 0));
      const prevPaid = Math.max(0, Math.round(Number(existingMatch.paid_amount) || 0));
      const nextAmt = prevAmt + parsedRcv.amount;
      const nextDesc = appendReceivableDescription(existingMatch.description ?? '', parsedRcv.description);
      const nextDueDate = parsedRcv.dueDate || existingMatch.due_date || null;
      const nextStatus: 'open' | 'partial' | 'settled' =
        prevPaid >= nextAmt && nextAmt > 0 ? 'settled' : prevPaid > 0 ? 'partial' : 'open';

      const { error: updErr } = await supabase
        .from('receivables')
        .update({
          amount: nextAmt,
          description: nextDesc,
          due_date: nextDueDate,
          status: nextStatus,
          updated_at: nowIso,
        })
        .eq('id', existingMatch.id)
        .eq('user_id', userId);

      if (updErr) {
        await sendTelegram(chatId, `❌ Gagal menambah piutang: ${escHtml(updErr.message)}`);
        return new Response('ok');
      }

      const merged: ReceivableRow = {
        ...existingMatch,
        amount: nextAmt,
        description: nextDesc,
        due_date: nextDueDate,
        status: nextStatus,
      };
      await sendTelegram(
        chatId,
        formatReceivableCard(merged, `Piutang Ditambah +${formatIDR(parsedRcv.amount)}`),
        buildReceivableKeyboard(merged)
      );
      return new Response('ok');
    }

    const rcvId = genRcvId();
    const { error: insErr } = await supabase.from('receivables').insert({
      id: rcvId,
      user_id: userId,
      kind: parsedRcv.kind,
      counterparty: parsedRcv.counterparty,
      description: parsedRcv.description,
      amount: parsedRcv.amount,
      paid_amount: 0,
      payments: [],
      status: 'open',
      start_date: today,
      due_date: parsedRcv.dueDate,
      created_at: nowIso,
      updated_at: nowIso,
    });
    if (insErr) {
      await sendTelegram(chatId, `❌ Gagal menyimpan piutang: ${escHtml(insErr.message)}`);
      return new Response('ok');
    }
    const created: ReceivableRow = {
      id: rcvId,
      kind: parsedRcv.kind,
      counterparty: parsedRcv.counterparty,
      description: parsedRcv.description,
      amount: parsedRcv.amount,
      paid_amount: 0,
      payments: [],
      status: 'open',
      start_date: today,
      due_date: parsedRcv.dueDate,
    };
    await sendTelegram(chatId, formatReceivableCard(created), buildReceivableKeyboard(created));
    return new Response('ok');
  }

  // Settle Receivable via chat: "lunas, Budi" or "lunas piutang, Budi" or "lunas Budi"
  const settleCommaQuery =
    commaIntent?.intent === 'receivable_settle'
      ? commaIntent.rest.filter((s) => !/^piutang$/i.test(s.trim())).join(' ').trim()
      : '';
  const settleMatch = text.match(/^(?:\/)?lunas(?:\s+piutang)?\s+(.+)$/i);
  const settleTargetRaw = commaIntent?.intent === 'receivable_settle'
    ? settleCommaQuery
    : (settleMatch && !/^(?:u|hu)tang\b/i.test(settleMatch[1].trim()) ? settleMatch[1].trim() : '');
  if (commaIntent?.intent === 'receivable_settle' || settleTargetRaw) {
    if (!settleTargetRaw) {
      await sendTelegram(chatId, '❌ Nama pelanggan belum diisi. Contoh: <code>lunas, Budi</code> atau <code>lunas piutang, Pak Budi</code>.');
      return new Response('ok');
    }
    const query = settleTargetRaw.toLowerCase();
    const { data: openRows } = await supabase
      .from('receivables')
      .select('id, kind, counterparty, description, amount, paid_amount, payments, status, start_date, due_date')
      .eq('user_id', userId)
      .neq('status', 'settled')
      .order('created_at', { ascending: false });
    const matches = ((openRows ?? []) as ReceivableRow[]).filter((r) =>
      r.counterparty.toLowerCase().includes(query)
    );
    if (matches.length === 0) {
      await sendTelegram(chatId, `ℹ️ Piutang aktif atas nama <b>${escHtml(settleTargetRaw)}</b> tidak ditemukan. Ketik /piutang untuk melihat daftar.`);
      return new Response('ok');
    }
    if (matches.length > 1) {
      await sendTelegram(
        chatId,
        `Ditemukan ${matches.length} piutang yang cocok. Pilih yang mau dilunasi:`,
        buildReceivablesListKeyboard(matches)
      );
      return new Response('ok');
    }
    const rcv = matches[0];
    const amt = Math.round(Number(rcv.amount) || 0);
    const paid = Math.round(Number(rcv.paid_amount) || 0);
    const rem = Math.max(0, amt - paid);
    const prevPayments = Array.isArray(rcv.payments) ? rcv.payments : [];
    const nextPayments: ReceivablePayment[] =
      rem > 0
        ? [...prevPayments, { id: `pay_${Date.now().toString(36)}`, date: today, amount: rem, note: 'Lunas via Telegram' }]
        : prevPayments;
    const { error: updErr } = await supabase
      .from('receivables')
      .update({ paid_amount: amt, payments: nextPayments, status: 'settled', updated_at: nowIso })
      .eq('id', rcv.id)
      .eq('user_id', userId);
    if (updErr) {
      await sendTelegram(chatId, `❌ Gagal melunasi piutang: ${escHtml(updErr.message)}`);
      return new Response('ok');
    }
    await sendTelegram(
      chatId,
      formatReceivableCard({ ...rcv, paid_amount: amt, payments: nextPayments, status: 'settled' }, 'Piutang Lunas')
    );
    return new Response('ok');
  }

  // Partial payment on Receivable via chat: "cicil piutang, 50rb, Budi" or "cicil piutang 50rb Budi"
  const partialRcvMatch = text.match(/^(?:\/)?(?:cicil|bayar)\s+piutang\s+(.+)$/i);
  if (commaIntent?.intent === 'receivable_partial' || partialRcvMatch) {
    const partialParsed = commaIntent?.intent === 'receivable_partial'
      ? parseReceivablePartialComma(commaIntent.rest)
      : (() => {
        const { total, cleaned } = extractAmountsAndCleanText(partialRcvMatch![1]);
        return total > 0 && cleaned.trim()
          ? { ok: true as const, amount: total, targetName: cleaned.trim() }
          : { ok: false as const, error: 'Format salah. Contoh: <code>cicil piutang 50rb Budi</code> atau <code>cicil piutang, 50rb, Budi</code>.' };
      })();
    if (!partialParsed.ok) {
      await sendTelegram(chatId, `❌ ${partialParsed.error}`);
      return new Response('ok');
    }
    const payAmt = partialParsed.amount;
    const targetName = partialParsed.targetName;
    const query = targetName.trim().toLowerCase();
    const { data: openRows } = await supabase
      .from('receivables')
      .select('id, kind, counterparty, description, amount, paid_amount, payments, status, start_date, due_date')
      .eq('user_id', userId)
      .neq('status', 'settled')
      .order('created_at', { ascending: false });
    const matches = ((openRows ?? []) as ReceivableRow[]).filter((r) =>
      r.counterparty.toLowerCase().includes(query)
    );
    if (matches.length === 0) {
      await sendTelegram(chatId, `ℹ️ Piutang aktif atas nama <b>${escHtml(targetName.trim())}</b> tidak ditemukan. Ketik /piutang untuk melihat daftar.`);
      return new Response('ok');
    }
    const rcv = matches[0];
    const amt = Math.round(Number(rcv.amount) || 0);
    const prevPaid = Math.round(Number(rcv.paid_amount) || 0);
    const appliedPay = Math.min(Math.max(0, amt - prevPaid), payAmt);
    const nextPaid = prevPaid + appliedPay;
    const nextStatus: 'open' | 'partial' | 'settled' = nextPaid >= amt ? 'settled' : nextPaid > 0 ? 'partial' : 'open';
    const prevPayments = Array.isArray(rcv.payments) ? rcv.payments : [];
    const nextPayments: ReceivablePayment[] = [
      ...prevPayments,
      { id: `pay_${Date.now().toString(36)}`, date: today, amount: appliedPay, note: 'Cicilan via Telegram' },
    ];
    const { error: updErr } = await supabase
      .from('receivables')
      .update({ paid_amount: nextPaid, payments: nextPayments, status: nextStatus, updated_at: nowIso })
      .eq('id', rcv.id)
      .eq('user_id', userId);
    if (updErr) {
      await sendTelegram(chatId, `❌ Gagal mencatat cicilan piutang: ${escHtml(updErr.message)}`);
      return new Response('ok');
    }
    const updated: ReceivableRow = { ...rcv, paid_amount: nextPaid, payments: nextPayments, status: nextStatus };
    await sendTelegram(
      chatId,
      formatReceivableCard(updated, nextStatus === 'settled' ? 'Piutang Lunas' : `Cicilan +${formatIDR(appliedPay)} Dicatat`),
      nextStatus === 'settled' ? undefined : buildReceivableKeyboard(updated)
    );
    return new Response('ok');
  }
  if (cmd === '/budget') {
    const activeBudgets = budgetList.filter((b) => b.month_key === 'monthly' || b.month_key === monthKey);
    if (!activeBudgets.length) { await sendTelegram(chatId, '🎯 Belum ada aturan budget. Tambahkan di tab <b>Budget & Alert</b> pada web app.'); return new Response('ok'); }
    const range = getPeriodRangeForMonth(monthKey, cutoffDay);
    const { data: monthTxs } = await supabase.from('transactions').select('amount, category_id, sub_category_id').eq('user_id', userId).eq('type', 'expense').gte('tx_date', range.start).lte('tx_date', range.end);
    const lines = activeBudgets.map((b) => {
      const spent = (monthTxs ?? []).filter((t) => b.category_id === 'ALL' || (t.category_id === b.category_id && (!b.sub_category_id || t.sub_category_id === b.sub_category_id))).reduce((s, t) => s + Number(t.amount), 0);
      const limit = Number(b.limit_amount) || 1; const pct = Math.round((spent / limit) * 100); const rem = limit - spent;
      const cat = catList.find((c) => c.id === b.category_id); const sub = b.sub_category_id ? (cat?.sub_categories ?? []).find((s) => s.id === b.sub_category_id) : undefined;
      const label = b.category_id === 'ALL' ? 'Total Bulanan' : sub ? `${cat?.name ?? b.category_id} / ${sub.name}` : (cat?.name ?? b.category_id);
      return `${pct >= 100 ? '🚨' : pct >= Number(b.alert_threshold || 80) ? '⚠️' : '✅'} <b>${escHtml(label)}</b>: ${pct}% <i>(${rem < 0 ? `lebih ${formatIDR(Math.abs(rem))}` : `sisa ${formatIDR(rem)}`})</i>`;
    });
    const rangeNote = cutoffDay > 1 ? ` <i>(${formatDateID(range.start)} – ${formatDateID(range.end)})</i>` : '';
    await sendTelegram(chatId, `🎯 <b>Status Budget ${formatMonthID(monthKey)}</b>${rangeNote}\n${lines.join('\n')}`);
    return new Response('ok');
  }
  if (cmd === '/batal' || cmd === '/undo') {
    const { data: latest } = await supabase.from('transactions').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!latest) { await sendTelegram(chatId, 'ℹ️ Tidak ada transaksi untuk dibatalkan.'); return new Response('ok'); }
    try { await sendTelegram(chatId, await undoTransaction(latest as TxRow, userId, walletList, nowIso)); }
    catch (err) { await sendTelegram(chatId, `❌ Gagal membatalkan: ${escHtml(err instanceof Error ? err.message : String(err))}`); }
    return new Response('ok');
  }

  const parsedRes = parseNaturalMessage(text, walletList, catList, today);
  if (parsedRes.ok) {
    const p = parsedRes.data;
    const txDate = p.txDate && /^\d{4}-\d{2}-\d{2}$/.test(p.txDate) ? p.txDate : today;
    const txMonthKey = getPeriodMonthKeyForDate(txDate, cutoffDay);
    let finalCat = p.category;
    let finalSub = p.subCategory;
    let suggestedCat: SuggestedCategoryMeta | undefined;
    let aiTagged = false;

    // Hybrid 3-tier categorization for expense/income when local keywords didn't confidently match:
    // 1) Learn from user's own recent history (0ms AI cost)
    // 2) Fast AI text classification + optional new category/sub suggestion (~0.5-1s)
    if ((p.type === 'expense' || p.type === 'income') && !p.categoryConfident && p.note) {
      const fromHist = await matchCategoryFromHistory(userId, p.note, p.type, catList);
      if (fromHist) {
        finalCat = fromHist.category;
        finalSub = fromHist.subCategory;
      } else {
        const aiCls = await classifyTransactionWithAi(p.note, p.amount, p.type, catList);
        if (aiCls.usedAi && aiCls.category) {
          finalCat = aiCls.category;
          finalSub = aiCls.subCategory;
          suggestedCat = aiCls.suggested;
          aiTagged = true;
        }
      }
    }

    const receiptMeta: ReceiptMeta | null = suggestedCat ? { suggested_category: suggestedCat } : null;
    const txId = makeTelegramTxId(chatId, typeof msg.message_id === 'number' ? msg.message_id : undefined);
    const { error: txErr } = await supabase.from('transactions').insert({
      id: txId, user_id: userId, type: p.type, amount: p.amount, wallet_id: p.wallet.id, to_wallet_id: p.toWallet?.id ?? null,
      category_id: finalCat?.id ?? null, sub_category_id: finalSub?.id ?? null, tx_date: txDate, tx_time: nowTime, note: p.note, source: 'telegram', receipt_meta: receiptMeta, updated_at: nowIso,
    });
    if (txErr) {
      if (txErr.code === '23505' || /duplicate key/i.test(txErr.message)) {
        return new Response('ok');
      }
      await sendTelegram(chatId, `❌ Gagal menyimpan transaksi: ${escHtml(txErr.message)}`);
      return new Response('ok');
    }
    const updates = computeWalletDeltas(walletList, { type: p.type, amount: p.amount, wallet_id: p.wallet.id, to_wallet_id: p.toWallet?.id ?? null }, 1);
    await applyWalletUpdates(updates, nowIso);
    const refreshed = walletList.map((w) => { const u = updates.find((x) => x.id === w.id); return u ? { ...w, balance: u.balance } : w; });
    const alertText = p.type === 'expense' ? await computeBudgetAlertsText(userId, txMonthKey, budgetList, catList, finalCat?.id, finalSub?.id, cutoffDay) : '';
    const txObj: TxRow = { id: txId, user_id: userId, type: p.type, amount: p.amount, wallet_id: p.wallet.id, to_wallet_id: p.toWallet?.id ?? null, category_id: finalCat?.id ?? null, sub_category_id: finalSub?.id ?? null, tx_date: txDate, tx_time: nowTime, note: p.note, merchant: null, source: 'telegram', receipt_meta: receiptMeta };
    const heading = aiTagged
      ? (p.type === 'income' ? 'Pemasukan Tercatat (AI)' : 'Pengeluaran Tercatat (AI)')
      : undefined;
    await sendTelegram(chatId, formatTxCard(txObj, refreshed, catList, alertText, heading), buildTxKeyboard(txObj));
    return new Response('ok');
  }

  if (parsedRes.error) {
    await sendTelegram(chatId, `❌ ${parsedRes.error}`);
    return new Response('ok');
  }

  await sendTelegram(chatId, HELP_TEXT);
  return new Response('ok');
});
