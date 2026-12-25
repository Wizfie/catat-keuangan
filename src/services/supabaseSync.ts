import { createClient, type RealtimeChannel, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type { Budget, Category, IntegrationConfig, Reminder, Transaction, Wallet } from '../types/finance';

export type SyncTable = 'wallets' | 'categories' | 'transactions' | 'budgets' | 'reminders';
export type RealtimeConnectionStatus = 'idle' | 'connecting' | 'live' | 'syncing' | 'error';

const ENV_SUPABASE_URL =
  typeof import.meta !== 'undefined'
    ? ((import.meta.env?.VITE_SUPABASE_URL as string | undefined) ?? '').trim()
    : '';
const ENV_SUPABASE_ANON =
  typeof import.meta !== 'undefined'
    ? ((import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '').trim()
    : '';

let cachedClient: { key: string; client: SupabaseClient } | null = null;

export function readPersistedSupabaseConfig(): { url: string; anon: string } | null {
  if (ENV_SUPABASE_URL && ENV_SUPABASE_ANON) {
    return { url: ENV_SUPABASE_URL, anon: ENV_SUPABASE_ANON };
  }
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

/**
 * Shared singleton SupabaseClient across the entire application so Auth sessions,
 * token refresh, and Realtime share one GoTrueClient instance.
 */
export function getSharedSupabaseClient(
  config?: Partial<Pick<IntegrationConfig, 'supabaseUrl' | 'supabaseAnonKey'>>
): SupabaseClient | null {
  const fallback = readPersistedSupabaseConfig();
  const url = (config?.supabaseUrl || fallback?.url || '').trim();
  const anon = (config?.supabaseAnonKey || fallback?.anon || '').trim();
  if (!url || !anon) return null;

  const cacheKey = `${url}::${anon}`;
  if (cachedClient && cachedClient.key === cacheKey) {
    return cachedClient.client;
  }
  const client = createClient(url, anon, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: {
      params: { eventsPerSecond: 10 },
      timeout: 30000,
    },
  });
  cachedClient = { key: cacheKey, client };
  return client;
}

export function getSupabaseClient(config: IntegrationConfig): SupabaseClient | null {
  return getSharedSupabaseClient(config);
}

export interface SyncBundle {
  wallets: Wallet[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  reminders: Reminder[];
}

export type SyncEntityMap = {
  wallets: Wallet;
  categories: Category;
  transactions: Transaction;
  budgets: Budget;
  reminders: Reminder;
};

// =============================================================================
// Shared Row Mappers
// =============================================================================

export function walletToRow(w: Wallet, userId: string) {
  return {
    id: w.id,
    user_id: userId,
    name: w.name,
    kind: w.kind,
    sub_type: w.subType,
    balance: w.kind === 'liability' ? Math.max(0, Math.round(w.balance)) : Math.round(w.balance),
    include_in_net_worth: w.includeInNetWorth !== false,
    credit_limit: w.creditLimit ?? null,
    due_day: w.dueDay ?? null,
    color: w.color,
    icon: w.icon,
    note: w.note ?? null,
    archived: Boolean(w.archived),
    updated_at: w.updatedAt,
  };
}

export function rowToWallet(row: Record<string, any>): Wallet {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    subType: row.sub_type,
    balance: Number(row.balance) || 0,
    includeInNetWorth:
      row.include_in_net_worth === undefined ? true : Boolean(row.include_in_net_worth),
    creditLimit: row.credit_limit ? Number(row.credit_limit) : undefined,
    dueDay: row.due_day ?? undefined,
    color: row.color || '#2563eb',
    icon: row.icon || 'Wallet',
    note: row.note ?? undefined,
    archived: Boolean(row.archived),
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

export function categoryToRow(c: Category, userId: string) {
  return {
    id: c.id,
    user_id: userId,
    name: c.name,
    type: c.type,
    icon: c.icon,
    color: c.color,
    sub_categories: c.subCategories,
  };
}

export function rowToCategory(row: Record<string, any>): Category {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    icon: row.icon || 'Tag',
    color: row.color || '#2563eb',
    subCategories: Array.isArray(row.sub_categories) ? row.sub_categories : [],
  };
}

export function transactionToRow(t: Transaction, userId: string) {
  return {
    id: t.id,
    user_id: userId,
    type: t.type,
    amount: Math.max(1, Math.round(t.amount)),
    wallet_id: t.walletId,
    to_wallet_id: t.toWalletId ?? null,
    category_id: t.categoryId ?? null,
    sub_category_id: t.subCategoryId ?? null,
    tx_date: t.date,
    tx_time: t.time,
    note: t.note,
    merchant: t.merchant ?? null,
    items: t.items ?? null,
    source: t.source,
    receipt_meta: t.receiptMeta ?? null,
    updated_at: t.updatedAt,
  };
}

export function rowToTransaction(row: Record<string, any>): Transaction {
  return {
    id: row.id,
    type: row.type,
    amount: Number(row.amount) || 0,
    walletId: row.wallet_id,
    toWalletId: row.to_wallet_id ?? undefined,
    categoryId: row.category_id ?? undefined,
    subCategoryId: row.sub_category_id ?? undefined,
    date: row.tx_date,
    time: row.tx_time || '00:00',
    note: row.note || '',
    merchant: row.merchant ?? undefined,
    items: Array.isArray(row.items) ? row.items : undefined,
    source: row.source || 'web',
    receiptMeta: row.receipt_meta ?? undefined,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

export function budgetToRow(b: Budget, userId: string) {
  return {
    id: b.id,
    user_id: userId,
    category_id: b.categoryId,
    sub_category_id: b.subCategoryId ?? null,
    month_key: b.month,
    limit_amount: Math.max(1, Math.round(b.limit)),
    alert_threshold: b.alertThreshold,
    notify_telegram: b.notifyTelegram,
  };
}

export function rowToBudget(row: Record<string, any>): Budget {
  return {
    id: row.id,
    categoryId: row.category_id,
    subCategoryId: row.sub_category_id ?? undefined,
    month: row.month_key || 'monthly',
    limit: Number(row.limit_amount) || 0,
    alertThreshold: Number(row.alert_threshold) || 80,
    notifyTelegram: Boolean(row.notify_telegram),
    createdAt: row.created_at || new Date().toISOString(),
  };
}

export function reminderToRow(r: Reminder, userId: string) {
  return {
    id: r.id,
    user_id: userId,
    title: r.title,
    type: r.type,
    remind_time: r.time,
    day_of_month: r.dayOfMonth ?? null,
    amount: r.amount ?? null,
    wallet_id: r.walletId ?? null,
    category_id: r.categoryId ?? null,
    enabled: r.enabled,
    notify_browser: r.notifyBrowser,
    notify_telegram: r.notifyTelegram,
    last_completed_month: r.lastCompletedMonth ?? null,
  };
}

export function rowToReminder(row: Record<string, any>): Reminder {
  return {
    id: row.id,
    title: row.title,
    type: row.type,
    time: row.remind_time || '20:00',
    dayOfMonth: row.day_of_month ?? undefined,
    amount: row.amount ? Number(row.amount) : undefined,
    walletId: row.wallet_id ?? undefined,
    categoryId: row.category_id ?? undefined,
    enabled: Boolean(row.enabled),
    notifyBrowser: Boolean(row.notify_browser),
    notifyTelegram: Boolean(row.notify_telegram),
    lastCompletedMonth: row.last_completed_month ?? undefined,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function entityToRow<T extends SyncTable>(
  table: T,
  item: SyncEntityMap[T],
  userId: string
): Record<string, unknown> {
  switch (table) {
    case 'wallets':
      return walletToRow(item as Wallet, userId);
    case 'categories':
      return categoryToRow(item as Category, userId);
    case 'transactions':
      return transactionToRow(item as Transaction, userId);
    case 'budgets':
      return budgetToRow(item as Budget, userId);
    case 'reminders':
      return reminderToRow(item as Reminder, userId);
  }
}

function rowToEntity<T extends SyncTable>(table: T, row: Record<string, any>): SyncEntityMap[T] {
  switch (table) {
    case 'wallets':
      return rowToWallet(row) as SyncEntityMap[T];
    case 'categories':
      return rowToCategory(row) as SyncEntityMap[T];
    case 'transactions':
      return rowToTransaction(row) as SyncEntityMap[T];
    case 'budgets':
      return rowToBudget(row) as SyncEntityMap[T];
    case 'reminders':
      return rowToReminder(row) as SyncEntityMap[T];
  }
}

// =============================================================================
// Auth Helpers
// =============================================================================

export async function getSupabaseSession(config: IntegrationConfig): Promise<Session | null> {
  const client = getSupabaseClient(config);
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session ?? null;
}

export async function signInSupabase(
  config: IntegrationConfig,
  email: string,
  password: string
): Promise<{ ok: boolean; session?: Session; rateLimited?: boolean; message: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, message: 'Konfigurasi Supabase belum tersedia.' };

  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, message: 'Format email tidak valid.' };
  }
  if (!password || password.length < 6) {
    return { ok: false, message: 'Email atau password salah.' };
  }

  const { data, error } = await client.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });
  if (error || !data.session) {
    const raw = (error?.message ?? '').toLowerCase();
    if (error?.status === 429 || raw.includes('rate limit') || raw.includes('too many')) {
      return {
        ok: false,
        rateLimited: true,
        message: 'Terlalu banyak percobaan login. Tunggu sebentar lalu coba lagi.',
      };
    }
    if (raw.includes('email not confirmed')) {
      return {
        ok: false,
        message: 'Email belum diverifikasi. Periksa inbox atau konfirmasi akun di Supabase Dashboard.',
      };
    }
    // Generic message to prevent account enumeration
    return { ok: false, message: 'Email atau password salah.' };
  }
  return { ok: true, session: data.session, message: `Berhasil masuk sebagai ${data.session.user.email}.` };
}

export async function signUpSupabase(
  config: IntegrationConfig,
  email: string,
  password: string
): Promise<{ ok: boolean; session?: Session | null; message: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, message: 'URL atau Publishable/Anon Key Supabase belum diisi.' };

  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
    options:
      typeof window !== 'undefined'
        ? { emailRedirectTo: window.location.origin }
        : undefined,
  });
  if (error) {
    return { ok: false, message: error.message };
  }
  if (!data.session) {
    return {
      ok: true,
      session: null,
      message: 'Akun dibuat. Cek email Anda untuk verifikasi sebelum login.',
    };
  }
  return { ok: true, session: data.session, message: `Akun aktif & masuk sebagai ${data.session.user.email}.` };
}

export async function signOutSupabase(config: IntegrationConfig): Promise<{ ok: boolean; message: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, message: 'Supabase belum dikonfigurasi.' };
  const { error } = await client.auth.signOut();
  if (error) return { ok: false, message: error.message };
  return { ok: true, message: 'Berhasil keluar dari sesi Supabase.' };
}

async function resolveUserId(client: SupabaseClient, config: IntegrationConfig): Promise<string | null> {
  const { data } = await client.auth.getSession();
  if (data.session?.user?.id) return data.session.user.id;
  return config.supabaseUserId.trim() || null;
}

// =============================================================================
// Full Push / Pull Sync
// =============================================================================

async function upsertWalletRowsWithFallback(
  client: SupabaseClient,
  rows: Record<string, unknown>[]
) {
  const res = await client.from('wallets').upsert(rows);
  if (res.error && /include_in_net_worth/i.test(res.error.message)) {
    // Graceful fallback if user has not yet run the ALTER TABLE migration in Supabase
    const stripped = rows.map(({ include_in_net_worth: _omit, ...rest }) => rest);
    return client.from('wallets').upsert(stripped);
  }
  return res;
}

export async function pushStateToSupabase(
  config: IntegrationConfig,
  bundle: SyncBundle
): Promise<{ ok: boolean; message: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, message: 'URL atau Anon/Publishable Key Supabase belum diisi.' };

  const userId = await resolveUserId(client, config);
  if (!userId) {
    return { ok: false, message: 'Silakan login Supabase terlebih dahulu (atau isi User UUID).' };
  }

  try {
    // Upsert parents first to satisfy FK constraints (transactions -> wallets, categories)
    if (bundle.wallets.length > 0) {
      const { error } = await upsertWalletRowsWithFallback(
        client,
        bundle.wallets.map((w) => walletToRow(w, userId))
      );
      if (error) throw error;
    }

    if (bundle.categories.length > 0) {
      const { error } = await client
        .from('categories')
        .upsert(bundle.categories.map((c) => categoryToRow(c, userId)));
      if (error) throw error;
    }

    if (bundle.transactions.length > 0) {
      const { error } = await client
        .from('transactions')
        .upsert(bundle.transactions.map((t) => transactionToRow(t, userId)));
      if (error) throw error;
    }

    if (bundle.budgets.length > 0) {
      const { error } = await client
        .from('budgets')
        .upsert(bundle.budgets.map((b) => budgetToRow(b, userId)));
      if (error) throw error;
    }

    if (bundle.reminders.length > 0) {
      const { error } = await client
        .from('reminders')
        .upsert(bundle.reminders.map((r) => reminderToRow(r, userId)));
      if (error) throw error;
    }

    return { ok: true, message: `Sinkronisasi ke Supabase berhasil (${bundle.transactions.length} transaksi).` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Gagal sync Supabase: ${msg}` };
  }
}

export async function clearRemoteUserData(
  config: IntegrationConfig
): Promise<{ ok: boolean; message: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, message: 'URL atau Anon/Publishable Key Supabase belum diisi.' };

  const { data } = await client.auth.getSession();
  const userId = data.session?.user?.id;
  if (!userId) {
    return { ok: false, message: 'Sesi login Supabase tidak ditemukan. Silakan login ulang.' };
  }

  // Delete children before parents to satisfy FK constraints.
  // Does not touch auth.users or telegram_links.
  const orderedTables: SyncTable[] = [
    'transactions',
    'budgets',
    'reminders',
    'wallets',
    'categories',
  ];

  try {
    for (const table of orderedTables) {
      const { error } = await client.from(table).delete().eq('user_id', userId);
      if (error) throw new Error(`[${table}] ${error.message}`);
    }
    return { ok: true, message: 'Data keuangan lama di Supabase berhasil dihapus.' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Gagal menghapus data Supabase: ${msg}` };
  }
}

export async function pullStateFromSupabase(
  config: IntegrationConfig
): Promise<{ ok: boolean; data?: Partial<SyncBundle>; hasRemoteData?: boolean; message: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, message: 'URL atau Anon/Publishable Key Supabase belum diisi.' };

  try {
    const [wRes, cRes, tRes, bRes, rRes] = await Promise.all([
      client.from('wallets').select('*'),
      client.from('categories').select('*'),
      client.from('transactions').select('*').order('tx_date', { ascending: false }).limit(1000),
      client.from('budgets').select('*'),
      client.from('reminders').select('*'),
    ]);

    if (wRes.error) throw wRes.error;
    if (cRes.error) throw cRes.error;
    if (tRes.error) throw tRes.error;
    if (bRes.error) throw bRes.error;
    if (rRes.error) throw rRes.error;

    const wallets = (wRes.data ?? []).map(rowToWallet);
    const categories = (cRes.data ?? []).map(rowToCategory);
    const transactions = (tRes.data ?? []).map(rowToTransaction);
    const budgets = (bRes.data ?? []).map(rowToBudget);
    const reminders = (rRes.data ?? []).map(rowToReminder);

    const hasRemoteData =
      wallets.length > 0 ||
      categories.length > 0 ||
      transactions.length > 0 ||
      budgets.length > 0 ||
      reminders.length > 0;

    return {
      ok: true,
      hasRemoteData,
      data: hasRemoteData
        ? {
            wallets,
            categories,
            transactions,
            budgets,
            reminders,
          }
        : undefined,
      message: hasRemoteData
        ? `Data terbaru ditarik dari Supabase (${transactions.length} transaksi, ${wallets.length} dompet).`
        : 'Database Supabase masih kosong. Klik "Push ke Supabase" untuk mengunggah data lokal Anda.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Gagal tarik data Supabase: ${msg}` };
  }
}

// =============================================================================
// Incremental Mutation Sync (for Auto-Sync Realtime)
// =============================================================================

export async function upsertRemoteEntity<T extends SyncTable>(
  config: IntegrationConfig,
  table: T,
  item: SyncEntityMap[T]
): Promise<{ ok: boolean; message?: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, message: 'Supabase belum dikonfigurasi.' };
  const userId = await resolveUserId(client, config);
  if (!userId) return { ok: false, message: 'Belum login ke Supabase Auth.' };

  const row = entityToRow(table, item, userId);
  const { error } =
    table === 'wallets'
      ? await upsertWalletRowsWithFallback(client, [row])
      : await client.from(table).upsert(row);
  if (error) return { ok: false, message: `[${table}] ${error.message}` };
  return { ok: true };
}

export async function deleteRemoteEntity(
  config: IntegrationConfig,
  table: SyncTable,
  id: string
): Promise<{ ok: boolean; message?: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, message: 'Supabase belum dikonfigurasi.' };
  const userId = await resolveUserId(client, config);
  if (!userId) return { ok: false, message: 'Belum login ke Supabase Auth.' };

  const { error } = await client.from(table).delete().eq('id', id).eq('user_id', userId);
  if (error) return { ok: false, message: `[${table}] ${error.message}` };
  return { ok: true };
}

// =============================================================================
// Supabase Realtime Subscription
// =============================================================================

export interface RealtimeHandlers {
  onUpsert: <T extends SyncTable>(table: T, record: SyncEntityMap[T]) => void;
  onDelete: (table: SyncTable, id: string) => void;
  onStatusChange: (status: RealtimeConnectionStatus, message?: string) => void;
}

const SYNC_TABLES: SyncTable[] = ['wallets', 'categories', 'transactions', 'budgets', 'reminders'];

export function subscribeToRealtimeChanges(
  config: IntegrationConfig,
  userId: string,
  handlers: RealtimeHandlers
): () => void {
  const client = getSupabaseClient(config);
  if (!client || !userId) {
    handlers.onStatusChange('idle');
    return () => {};
  }

  let active = true;
  let retryCount = 0;
  let retryTimer: number | null = null;
  let currentChannel: RealtimeChannel | null = null;

  const startChannel = async () => {
    if (!active) return;
    handlers.onStatusChange('connecting');

    const { data } = await client.auth.getSession();
    if (!active) return;
    if (data.session?.access_token) {
      await client.realtime.setAuth(data.session.access_token);
    }

    const topic = `dompetku-realtime-${userId}-${Date.now().toString(36)}`;
    let channel: RealtimeChannel = client.channel(topic);
    currentChannel = channel;

    for (const table of SYNC_TABLES) {
      channel = channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table,
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as Record<string, any> | undefined)?.id;
            if (typeof oldId === 'string' && oldId) {
              handlers.onDelete(table, oldId);
            }
            return;
          }
          const rec = payload.new as Record<string, any> | undefined;
          if (rec && typeof rec.id === 'string') {
            handlers.onUpsert(table, rowToEntity(table, rec));
          }
        }
      );
    }

    channel.subscribe((status, err) => {
      if (!active || currentChannel !== channel) return;
      if (status === 'SUBSCRIBED') {
        retryCount = 0;
        handlers.onStatusChange('live');
      } else if (status === 'TIMED_OUT' && retryCount < 2) {
        retryCount += 1;
        handlers.onStatusChange('connecting', `Koneksi Realtime lambat, mencoba ulang (${retryCount}/2)...`);
        void client.removeChannel(channel);
        retryTimer = window.setTimeout(() => {
          void startChannel();
        }, 1500);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        handlers.onStatusChange(
          'error',
          err?.message || `Realtime ${status.toLowerCase()}. Periksa koneksi internet atau refresh halaman.`
        );
      } else if (status === 'CLOSED') {
        handlers.onStatusChange('idle');
      }
    }, 30000);
  };

  void startChannel();

  return () => {
    active = false;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (currentChannel) {
      const ch = currentChannel;
      currentChannel = null;
      void client.removeChannel(ch);
    }
  };
}

// =============================================================================
// Direct Telegram & Browser Notification Helpers
// =============================================================================

export async function sendTelegramDirectMessage(
  botToken: string,
  chatId: string,
  text: string
): Promise<{ ok: boolean; message: string }> {
  if (!botToken.trim() || !chatId.trim()) {
    return { ok: false, message: 'Bot Token dan Chat ID belum diisi.' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId.trim(),
        text,
        parse_mode: 'HTML',
      }),
    });
    const json = (await res.json()) as { ok?: boolean; description?: string };
    if (!json.ok) {
      return { ok: false, message: json.description || 'Telegram API menolak pesan.' };
    }
    return { ok: true, message: 'Notifikasi terkirim ke Telegram.' };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Gagal menghubungi Telegram API.' };
  }
}

export function triggerBrowserNotification(title: string, body: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    new Notification(title, { body, icon: './icon.svg' });
  }
}
