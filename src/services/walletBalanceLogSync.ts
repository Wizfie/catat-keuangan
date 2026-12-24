import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type WalletBalanceLogSource = 'manual_edit' | 'business_closing';

export interface WalletBalanceLog {
  id: string;
  walletId: string;
  walletName: string;
  previousBalance: number;
  newBalance: number;
  delta: number;
  source: WalletBalanceLogSource;
  note?: string;
  createdAt: string;
}

const LOGS_KEY = 'dompetku_wallet_balance_logs_v1';
const MAX_LOCAL_LOGS = 500;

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

function sortAndTrim(logs: WalletBalanceLog[]): WalletBalanceLog[] {
  const byId = new Map<string, WalletBalanceLog>();
  for (const log of logs) {
    if (!log?.id) continue;
    byId.set(log.id, log);
  }
  return Array.from(byId.values())
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
    .slice(0, MAX_LOCAL_LOGS);
}

export function loadWalletBalanceLogs(): WalletBalanceLog[] {
  try {
    const raw = localStorage.getItem(LOGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortAndTrim(parsed as WalletBalanceLog[]);
  } catch {
    return [];
  }
}

export function saveWalletBalanceLogs(logs: WalletBalanceLog[]): WalletBalanceLog[] {
  const clean = sortAndTrim(logs);
  try {
    localStorage.setItem(LOGS_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
  return clean;
}

function logToRow(log: WalletBalanceLog, userId: string) {
  return {
    id: log.id,
    user_id: userId,
    wallet_id: log.walletId,
    wallet_name: log.walletName,
    previous_balance: Math.round(log.previousBalance),
    new_balance: Math.round(log.newBalance),
    delta: Math.round(log.delta),
    source: log.source,
    note: log.note ?? null,
    created_at: log.createdAt,
  };
}

function rowToLog(row: Record<string, unknown>): WalletBalanceLog | null {
  if (!row.id || !row.wallet_id) return null;
  return {
    id: String(row.id),
    walletId: String(row.wallet_id),
    walletName: String(row.wallet_name || 'Dompet'),
    previousBalance: Number(row.previous_balance) || 0,
    newBalance: Number(row.new_balance) || 0,
    delta: Number(row.delta) || 0,
    source: row.source === 'business_closing' ? 'business_closing' : 'manual_edit',
    note: typeof row.note === 'string' && row.note.trim() ? row.note : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

/**
 * Records a wallet balance override locally immediately, then mirrors to Supabase if logged in.
 * Returns the updated local log list (or existing list if previous === next).
 */
export function recordWalletBalanceLog(input: {
  walletId: string;
  walletName: string;
  previousBalance: number;
  newBalance: number;
  source: WalletBalanceLogSource;
  note?: string;
}): WalletBalanceLog[] {
  const prev = Math.round(Number(input.previousBalance) || 0);
  const next = Math.round(Number(input.newBalance) || 0);
  const existing = loadWalletBalanceLogs();
  if (prev === next) return existing;

  const entry: WalletBalanceLog = {
    id: `wbl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    walletId: input.walletId,
    walletName: input.walletName,
    previousBalance: prev,
    newBalance: next,
    delta: next - prev,
    source: input.source,
    note: input.note?.trim() || undefined,
    createdAt: new Date().toISOString(),
  };

  const saved = saveWalletBalanceLogs([entry, ...existing]);

  // Best-effort async mirror to Supabase
  void (async () => {
    try {
      const client = getClient();
      if (!client) return;
      const { data } = await client.auth.getSession();
      const userId = data.session?.user?.id;
      if (!userId) return;
      await client.from('wallet_balance_logs').insert(logToRow(entry, userId));
    } catch {
      // stay offline-first; will sync on next syncWalletBalanceLogsWithCloud()
    }
  })();

  return saved;
}

export async function deleteWalletBalanceLogFromCloud(id: string): Promise<void> {
  try {
    const client = getClient();
    if (!client) return;
    const { data } = await client.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return;
    await client.from('wallet_balance_logs').delete().eq('id', id).eq('user_id', userId);
  } catch {
    // ignore
  }
}

export async function clearWalletBalanceLogsFromCloud(): Promise<void> {
  try {
    const client = getClient();
    if (!client) return;
    const { data } = await client.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return;
    await client.from('wallet_balance_logs').delete().eq('user_id', userId);
  } catch {
    // ignore
  }
}

export async function syncWalletBalanceLogsWithCloud(
  localLogs?: WalletBalanceLog[]
): Promise<{
  ok: boolean;
  logs: WalletBalanceLog[];
  cloudEmail: string | null;
  message: string;
}> {
  const cleanLocal = sortAndTrim(localLogs ?? loadWalletBalanceLogs());
  const client = getClient();
  if (!client) {
    return {
      ok: false,
      logs: cleanLocal,
      cloudEmail: null,
      message: 'Lokal saja (Supabase belum dikonfigurasi).',
    };
  }
  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) {
    return {
      ok: false,
      logs: cleanLocal,
      cloudEmail: null,
      message: 'Login DompetKu untuk sinkronisasi riwayat saldo.',
    };
  }

  try {
    const { data: rows, error } = await client
      .from('wallet_balance_logs')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);

    const cloudLogs = (rows ?? [])
      .map((r) => rowToLog(r as Record<string, unknown>))
      .filter((x): x is WalletBalanceLog => Boolean(x));

    const cloudIds = new Set(cloudLogs.map((l) => l.id));
    const localOnly = cleanLocal.filter((l) => !cloudIds.has(l.id));
    if (localOnly.length > 0) {
      const { error: upErr } = await client
        .from('wallet_balance_logs')
        .upsert(localOnly.map((l) => logToRow(l, user.id)));
      if (upErr) throw new Error(upErr.message);
    }

    const merged = saveWalletBalanceLogs([...cloudLogs, ...localOnly]);
    return {
      ok: true,
      logs: merged,
      cloudEmail: user.email ?? null,
      message: `Sinkron: ${merged.length} log perubahan saldo.`,
    };
  } catch (err) {
    return {
      ok: false,
      logs: cleanLocal,
      cloudEmail: user.email ?? null,
      message: `Gagal sync log: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
