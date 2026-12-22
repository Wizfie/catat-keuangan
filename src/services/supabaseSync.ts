import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Budget, Category, IntegrationConfig, Reminder, Transaction, Wallet } from '../types/finance';

let cachedClient: { key: string; client: SupabaseClient } | null = null;

export function getSupabaseClient(config: IntegrationConfig): SupabaseClient | null {
  const url = config.supabaseUrl.trim();
  const anon = config.supabaseAnonKey.trim();
  if (!url || !anon) return null;

  const cacheKey = `${url}::${anon}`;
  if (cachedClient && cachedClient.key === cacheKey) {
    return cachedClient.client;
  }
  const client = createClient(url, anon);
  cachedClient = { key: cacheKey, client };
  return client;
}

export interface SyncBundle {
  wallets: Wallet[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  reminders: Reminder[];
}

export async function pushStateToSupabase(
  config: IntegrationConfig,
  bundle: SyncBundle
): Promise<{ ok: boolean; message: string }> {
  const client = getSupabaseClient(config);
  if (!client) return { ok: false, message: 'URL atau Anon/Publishable Key Supabase belum diisi.' };

  const userId = config.supabaseUserId.trim();
  if (!userId) return { ok: false, message: 'User ID Supabase belum diisi (login atau masukkan UUID user).' };

  try {
    // Upsert wallets
    if (bundle.wallets.length > 0) {
      const { error } = await client.from('wallets').upsert(
        bundle.wallets.map((w) => ({
          id: w.id,
          user_id: userId,
          name: w.name,
          kind: w.kind,
          sub_type: w.subType,
          balance: Math.round(w.balance),
          credit_limit: w.creditLimit ?? null,
          due_day: w.dueDay ?? null,
          color: w.color,
          icon: w.icon,
          note: w.note ?? null,
          archived: Boolean(w.archived),
          updated_at: w.updatedAt,
        }))
      );
      if (error) throw error;
    }

    // Upsert categories
    if (bundle.categories.length > 0) {
      const { error } = await client.from('categories').upsert(
        bundle.categories.map((c) => ({
          id: c.id,
          user_id: userId,
          name: c.name,
          type: c.type,
          icon: c.icon,
          color: c.color,
          sub_categories: c.subCategories,
        }))
      );
      if (error) throw error;
    }

    // Upsert transactions
    if (bundle.transactions.length > 0) {
      const { error } = await client.from('transactions').upsert(
        bundle.transactions.map((t) => ({
          id: t.id,
          user_id: userId,
          type: t.type,
          amount: Math.round(t.amount),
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
        }))
      );
      if (error) throw error;
    }

    // Upsert budgets
    if (bundle.budgets.length > 0) {
      const { error } = await client.from('budgets').upsert(
        bundle.budgets.map((b) => ({
          id: b.id,
          user_id: userId,
          category_id: b.categoryId,
          sub_category_id: b.subCategoryId ?? null,
          month_key: b.month,
          limit_amount: Math.round(b.limit),
          alert_threshold: b.alertThreshold,
          notify_telegram: b.notifyTelegram,
        }))
      );
      if (error) throw error;
    }

    // Upsert reminders
    if (bundle.reminders.length > 0) {
      const { error } = await client.from('reminders').upsert(
        bundle.reminders.map((r) => ({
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
        }))
      );
      if (error) throw error;
    }

    return { ok: true, message: `Sinkronisasi ke Supabase berhasil (${bundle.transactions.length} transaksi).` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Gagal sync Supabase: ${msg}` };
  }
}

export async function pullStateFromSupabase(
  config: IntegrationConfig
): Promise<{ ok: boolean; data?: Partial<SyncBundle>; message: string }> {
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

    const wallets: Wallet[] = (wRes.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      subType: row.sub_type,
      balance: Number(row.balance) || 0,
      creditLimit: row.credit_limit ? Number(row.credit_limit) : undefined,
      dueDay: row.due_day ?? undefined,
      color: row.color || '#2563eb',
      icon: row.icon || 'Wallet',
      note: row.note ?? undefined,
      archived: Boolean(row.archived),
      createdAt: row.created_at || new Date().toISOString(),
      updatedAt: row.updated_at || new Date().toISOString(),
    }));

    const categories: Category[] = (cRes.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      icon: row.icon || 'Tag',
      color: row.color || '#2563eb',
      subCategories: Array.isArray(row.sub_categories) ? row.sub_categories : [],
    }));

    const transactions: Transaction[] = (tRes.data ?? []).map((row) => ({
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
    }));

    const budgets: Budget[] = (bRes.data ?? []).map((row) => ({
      id: row.id,
      categoryId: row.category_id,
      subCategoryId: row.sub_category_id ?? undefined,
      month: row.month_key || 'monthly',
      limit: Number(row.limit_amount) || 0,
      alertThreshold: Number(row.alert_threshold) || 80,
      notifyTelegram: Boolean(row.notify_telegram),
      createdAt: row.created_at || new Date().toISOString(),
    }));

    const reminders: Reminder[] = (rRes.data ?? []).map((row) => ({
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
    }));

    return {
      ok: true,
      data: {
        ...(wallets.length ? { wallets } : {}),
        ...(categories.length ? { categories } : {}),
        ...(transactions.length ? { transactions } : {}),
        ...(budgets.length ? { budgets } : {}),
        ...(reminders.length ? { reminders } : {}),
      },
      message: `Data terbaru ditarik dari Supabase (${transactions.length} transaksi, ${wallets.length} dompet).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `Gagal tarik data Supabase: ${msg}` };
  }
}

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
