import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getTodayDateStr } from '../utils/format';

export type ReceivableKind = 'personal' | 'business';
export type ReceivableStatus = 'open' | 'partial' | 'settled';

export interface ReceivablePayment {
  id: string;
  date: string;
  amount: number;
  walletId?: string;
  walletName?: string;
  note?: string;
}

export interface ReceivableItem {
  id: string;
  kind: ReceivableKind;
  counterparty: string;
  description: string;
  amount: number;
  paidAmount: number;
  payments: ReceivablePayment[];
  status: ReceivableStatus;
  startDate: string;
  dueDate?: string;
  walletId?: string;
  createdAt: string;
  updatedAt: string;
}

const STORAGE_KEY = 'dompetku_receivables_v1';

const ENV_URL =
  typeof import.meta !== 'undefined'
    ? ((import.meta.env?.VITE_SUPABASE_URL as string | undefined) ?? '').trim()
    : '';
const ENV_ANON =
  typeof import.meta !== 'undefined'
    ? ((import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '').trim()
    : '';

let cached: { key: string; client: SupabaseClient } | null = null;

function readSupabaseConfig(): { url: string; anon: string } | null {
  if (ENV_URL && ENV_ANON) return { url: ENV_URL, anon: ENV_ANON };
  try {
    const raw = localStorage.getItem('dompetku_local_v1');
    if (raw) {
      const parsed = JSON.parse(raw) as {
        state?: { integration?: { supabaseUrl?: string; supabaseAnonKey?: string } };
      };
      const url = (parsed?.state?.integration?.supabaseUrl ?? '').trim();
      const anon = (parsed?.state?.integration?.supabaseAnonKey ?? '').trim();
      if (url && anon) return { url, anon };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function getClient(): SupabaseClient | null {
  const cfg = readSupabaseConfig();
  if (!cfg) return null;
  const key = `${cfg.url}::${cfg.anon}`;
  if (cached && cached.key === key) return cached.client;
  const client = createClient(cfg.url, cfg.anon, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  cached = { key, client };
  return client;
}

export function computeReceivableStatus(amount: number, paidAmount: number): ReceivableStatus {
  const safeAmt = Math.max(0, Math.round(amount));
  const safePaid = Math.max(0, Math.round(paidAmount));
  if (safePaid >= safeAmt && safeAmt > 0) return 'settled';
  if (safePaid > 0) return 'partial';
  return 'open';
}

export function getReceivableRemaining(item: Pick<ReceivableItem, 'amount' | 'paidAmount'>): number {
  return Math.max(0, Math.round(item.amount) - Math.round(item.paidAmount));
}

export function isReceivableOverdue(
  item: Pick<ReceivableItem, 'status' | 'dueDate'>,
  todayStr = getTodayDateStr()
): boolean {
  return item.status !== 'settled' && Boolean(item.dueDate && item.dueDate < todayStr);
}

export function computeReceivablesSummary(items: ReceivableItem[], todayStr = getTodayDateStr()) {
  let totalOpen = 0;
  let businessOpen = 0;
  let personalOpen = 0;
  let openCount = 0;
  let businessOpenCount = 0;
  let personalOpenCount = 0;
  let overdueCount = 0;
  let settledCount = 0;

  for (const item of items) {
    const rem = getReceivableRemaining(item);
    if (item.status === 'settled' || rem <= 0) {
      settledCount += 1;
      continue;
    }
    totalOpen += rem;
    openCount += 1;
    if (item.kind === 'business') {
      businessOpen += rem;
      businessOpenCount += 1;
    } else {
      personalOpen += rem;
      personalOpenCount += 1;
    }
    if (isReceivableOverdue(item, todayStr)) overdueCount += 1;
  }

  return {
    totalOpen,
    businessOpen,
    personalOpen,
    openCount,
    businessOpenCount,
    personalOpenCount,
    overdueCount,
    settledCount,
  };
}

function sortReceivables(items: ReceivableItem[]): ReceivableItem[] {
  const byId = new Map<string, ReceivableItem>();
  for (const item of items) {
    if (!item?.id) continue;
    const prev = byId.get(item.id);
    if (!prev || (item.updatedAt || '') >= (prev.updatedAt || '')) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const aSettled = a.status === 'settled' ? 1 : 0;
    const bSettled = b.status === 'settled' ? 1 : 0;
    if (aSettled !== bSettled) return aSettled - bSettled;
    // Open items with earliest dueDate first
    if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
    if (a.dueDate && !b.dueDate) return -1;
    if (!a.dueDate && b.dueDate) return 1;
    return (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt);
  });
}

export function loadReceivables(): ReceivableItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? sortReceivables(parsed) : [];
  } catch {
    return [];
  }
}

export function saveReceivables(items: ReceivableItem[]): ReceivableItem[] {
  const sorted = sortReceivables(items);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sorted));
  } catch {
    // ignore storage errors
  }
  return sorted;
}

function toDbRow(item: ReceivableItem, userId: string) {
  return {
    id: item.id,
    user_id: userId,
    kind: item.kind,
    counterparty: item.counterparty,
    description: item.description,
    amount: Math.round(item.amount),
    paid_amount: Math.round(item.paidAmount),
    payments: item.payments ?? [],
    status: item.status,
    start_date: item.startDate,
    due_date: item.dueDate || null,
    wallet_id: item.walletId || null,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
  };
}

function fromDbRow(row: Record<string, unknown>): ReceivableItem {
  const amount = Math.max(0, Math.round(Number(row.amount) || 0));
  const paidAmount = Math.max(0, Math.round(Number(row.paid_amount) || 0));
  const payments = Array.isArray(row.payments) ? (row.payments as ReceivablePayment[]) : [];
  const kind: ReceivableKind = row.kind === 'business' ? 'business' : 'personal';
  return {
    id: String(row.id),
    kind,
    counterparty: String(row.counterparty ?? ''),
    description: String(row.description ?? ''),
    amount,
    paidAmount,
    payments,
    status: computeReceivableStatus(amount, paidAmount),
    startDate: String(row.start_date ?? getTodayDateStr()),
    dueDate: row.due_date ? String(row.due_date) : undefined,
    walletId: row.wallet_id ? String(row.wallet_id) : undefined,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}

export async function upsertReceivableToCloud(item: ReceivableItem): Promise<boolean> {
  const client = getClient();
  if (!client) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const { data: sessionData } = await client.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return false;
  const { error } = await client.from('receivables').upsert(toDbRow(item, userId), { onConflict: 'id' });
  return !error;
}

export async function deleteReceivableFromCloud(id: string): Promise<boolean> {
  const client = getClient();
  if (!client) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const { data: sessionData } = await client.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return false;
  const { error } = await client.from('receivables').delete().eq('id', id).eq('user_id', userId);
  return !error;
}

export async function syncReceivablesWithCloud(localItems: ReceivableItem[]): Promise<{
  ok: boolean;
  items: ReceivableItem[];
  cloudEmail: string | null;
}> {
  const client = getClient();
  if (!client) return { ok: false, items: localItems, cloudEmail: null };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, items: localItems, cloudEmail: null };
  }

  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { ok: false, items: localItems, cloudEmail: null };

  const { data: remoteRows, error } = await client
    .from('receivables')
    .select('*')
    .eq('user_id', user.id);

  if (error) {
    return { ok: false, items: localItems, cloudEmail: user.email ?? null };
  }

  const remoteItems = (remoteRows ?? []).map((r) => fromDbRow(r as Record<string, unknown>));
  const remoteMap = new Map<string, ReceivableItem>(remoteItems.map((r) => [r.id, r]));
  const localMap = new Map<string, ReceivableItem>(localItems.map((l) => [l.id, l]));

  const toPush: ReceivableItem[] = [];
  const merged = new Map<string, ReceivableItem>();

  for (const [id, r] of remoteMap) {
    const l = localMap.get(id);
    if (!l || (r.updatedAt || '') >= (l.updatedAt || '')) {
      merged.set(id, r);
    } else {
      merged.set(id, l);
      toPush.push(l);
    }
  }
  for (const [id, l] of localMap) {
    if (!remoteMap.has(id)) {
      merged.set(id, l);
      toPush.push(l);
    }
  }

  if (toPush.length > 0) {
    await client
      .from('receivables')
      .upsert(toPush.map((item) => toDbRow(item, user.id)), { onConflict: 'id' });
  }

  const next = saveReceivables(Array.from(merged.values()));
  return { ok: true, items: next, cloudEmail: user.email ?? null };
}

export async function sendReceivablesTelegramAlert(receivableId?: string): Promise<{
  ok: boolean;
  message: string;
}> {
  const cfg = readSupabaseConfig();
  const client = getClient();
  if (!cfg || !client) {
    return { ok: false, message: 'Konfigurasi Supabase belum tersedia.' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, message: 'Sedang offline — tidak bisa kirim ke Telegram.' };
  }
  const { data: sessionData } = await client.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) {
    return { ok: false, message: 'Login Supabase terlebih dahulu untuk mengirim alert Telegram.' };
  }
  try {
    const res = await fetch(`${cfg.url.replace(/\/+$/, '')}/functions/v1/telegram-bot`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: cfg.anon,
      },
      body: JSON.stringify({
        action: 'send_receivables_alert',
        ...(receivableId ? { receivableId } : {}),
      }),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (!res.ok || !json?.ok) {
      return { ok: false, message: json?.error ?? `Gagal kirim alert (${res.status}).` };
    }
    return {
      ok: true,
      message: receivableId
        ? 'Pengingat tagihan terkirim ke Telegram!'
        : 'Ringkasan semua piutang aktif terkirim ke Telegram!',
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Gagal menghubungi bot.' };
  }
}
