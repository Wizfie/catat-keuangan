import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  dedupeClosings,
  saveBusinessClosings,
  type BusinessClosingRecord,
} from '../utils/businessReview';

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
    // ignore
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

function recordToRow(r: BusinessClosingRecord, userId: string) {
  return {
    id: r.id,
    user_id: userId,
    period_key: r.periodKey,
    total_cash: Math.round(r.totalCash),
    salary_income: Math.round(r.salaryIncome),
    initial_personal_balance: Math.round(r.initialPersonalBalance),
    personal_expense: Math.round(r.personalExpense),
    personal_budget_available: Math.round(r.personalBudgetAvailable),
    remaining_personal_balance: Math.round(r.remainingPersonalBalance),
    pure_business_cash: Math.round(r.pureBusinessCash),
    receivables: Math.round(r.receivables),
    business_debt: Math.round(r.businessDebt),
    cc_due: Math.round(r.ccDue),
    cc_after_cutoff: Math.round(r.ccAfterCutoff),
    total_liabilities: Math.round(r.totalLiabilities),
    net_business_position: Math.round(r.netBusinessPosition),
    prior_capital: Math.round(r.priorCapital),
    prive: Math.round(r.prive),
    profit: Math.round(r.profit),
    closed_at: r.closedAt,
  };
}

function rowToRecord(row: Record<string, unknown>): BusinessClosingRecord | null {
  if (!row.id || typeof row.period_key !== 'string') return null;
  return {
    id: String(row.id),
    periodKey: row.period_key,
    totalCash: Number(row.total_cash) || 0,
    salaryIncome: Number(row.salary_income) || 0,
    initialPersonalBalance: Number(row.initial_personal_balance) || 0,
    personalExpense: Number(row.personal_expense) || 0,
    personalBudgetAvailable: Number(row.personal_budget_available) || 0,
    remainingPersonalBalance: Number(row.remaining_personal_balance) || 0,
    pureBusinessCash: Number(row.pure_business_cash) || 0,
    receivables: Number(row.receivables) || 0,
    businessDebt: Number(row.business_debt) || 0,
    ccDue: Number(row.cc_due) || 0,
    ccAfterCutoff: Number(row.cc_after_cutoff) || 0,
    totalLiabilities: Number(row.total_liabilities) || 0,
    netBusinessPosition: Number(row.net_business_position) || 0,
    priorCapital: Number(row.prior_capital) || 0,
    prive: Number(row.prive) || 0,
    profit: Number(row.profit) || 0,
    closedAt: String(row.closed_at || new Date().toISOString()),
  };
}

export async function upsertBusinessClosingToCloud(
  record: BusinessClosingRecord
): Promise<{ ok: boolean; message?: string }> {
  const client = getClient();
  if (!client) return { ok: false, message: 'Supabase belum dikonfigurasi.' };
  const { data } = await client.auth.getSession();
  const userId = data.session?.user?.id;
  if (!userId) return { ok: false, message: 'Belum login Supabase.' };

  const { error } = await client
    .from('business_closings')
    .upsert(recordToRow(record, userId), { onConflict: 'user_id,period_key' });
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function deleteBusinessClosingFromCloud(
  id: string
): Promise<{ ok: boolean; message?: string }> {
  const client = getClient();
  if (!client) return { ok: false, message: 'Supabase belum dikonfigurasi.' };
  const { data } = await client.auth.getSession();
  const userId = data.session?.user?.id;
  if (!userId) return { ok: false, message: 'Belum login Supabase.' };

  const { error } = await client
    .from('business_closings')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function syncBusinessClosingsWithCloud(
  localRecords: BusinessClosingRecord[]
): Promise<{
  ok: boolean;
  records: BusinessClosingRecord[];
  cloudEmail: string | null;
  message: string;
}> {
  const cleanLocal = dedupeClosings(localRecords);
  const client = getClient();
  if (!client) {
    return {
      ok: false,
      records: cleanLocal,
      cloudEmail: null,
      message: 'Supabase belum dikonfigurasi (mode lokal).',
    };
  }
  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) {
    return {
      ok: false,
      records: cleanLocal,
      cloudEmail: null,
      message: 'Login DompetKu terlebih dahulu untuk sinkronisasi cloud.',
    };
  }

  try {
    const { data: rows, error } = await client
      .from('business_closings')
      .select('*')
      .eq('user_id', user.id)
      .order('period_key', { ascending: false })
      .limit(120);
    if (error) throw new Error(error.message);

    const cloudRecords = dedupeClosings(
      (rows ?? [])
        .map((r) => rowToRecord(r as Record<string, unknown>))
        .filter((x): x is BusinessClosingRecord => Boolean(x))
    );
    const cloudPeriods = new Set(cloudRecords.map((r) => r.periodKey));
    const localOnly = cleanLocal.filter((r) => !cloudPeriods.has(r.periodKey));

    if (localOnly.length > 0) {
      const { error: upErr } = await client
        .from('business_closings')
        .upsert(
          localOnly.map((r) => recordToRow(r, user.id)),
          { onConflict: 'user_id,period_key' }
        );
      if (upErr) throw new Error(upErr.message);
    }

    const merged = saveBusinessClosings([...cloudRecords, ...localOnly]);
    return {
      ok: true,
      records: merged,
      cloudEmail: user.email ?? null,
      message:
        localOnly.length > 0
          ? `Sinkron: ${cloudRecords.length} dari cloud + ${localOnly.length} diunggah.`
          : `Sinkron: ${cloudRecords.length} arsip tutup buku.`,
    };
  } catch (err) {
    return {
      ok: false,
      records: cleanLocal,
      cloudEmail: user.email ?? null,
      message: `Gagal sync: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
