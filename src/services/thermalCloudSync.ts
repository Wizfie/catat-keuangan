import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_SHOP_PROFILE,
  HISTORY_RETENTION_DAYS,
  dedupeThermalHistory,
  getThermalEntryFingerprint,
  normalizeThermalData,
  pruneExpiredThermalHistory,
  saveThermalHistory,
  type ThermalFontSize,
  type ThermalHistoryEntry,
  type ThermalPaperWidth,
  type ThermalReceiptData,
  type ThermalShopProfile,
} from '../utils/thermalReceipt';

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

function getThermalSupabaseClient(): SupabaseClient | null {
  const cfg = readSupabaseConfig();
  if (!cfg) return null;
  const key = `${cfg.url}::${cfg.anon}`;
  if (cached && cached.key === key) return cached.client;
  const client = createClient(cfg.url, cfg.anon, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  cached = { key, client };
  return client;
}

function entryToRow(entry: ThermalHistoryEntry, userId: string) {
  if (entry.mode !== 'text' || !entry.data) return null;
  const cleanData: ThermalReceiptData = {
    ...entry.data,
    rawText: undefined,
    detailRows: entry.data.detailRows.map((r) => ({ ...r })),
    items: entry.data.items.map((it) => ({ ...it })),
  };
  return {
    id: entry.id,
    user_id: userId,
    printed_at: entry.printedAt,
    paper_width: entry.paperWidth,
    font_size: entry.fontSize,
    profile_snapshot: entry.profileSnapshot,
    receipt_data: cleanData,
  };
}

function rowToEntry(row: Record<string, unknown>): ThermalHistoryEntry | null {
  if (!row.id || !row.receipt_data || typeof row.receipt_data !== 'object') return null;
  const paperWidth: ThermalPaperWidth = row.paper_width === '80' ? '80' : '58';
  const fontSize: ThermalFontSize =
    row.font_size === 'sm' || row.font_size === 'lg' ? row.font_size : 'md';
  return {
    id: String(row.id),
    printedAt: String(row.printed_at || new Date().toISOString()),
    mode: 'text',
    paperWidth,
    fontSize,
    profileSnapshot: {
      ...DEFAULT_SHOP_PROFILE,
      ...((row.profile_snapshot as Partial<ThermalShopProfile> | null) ?? {}),
      boldAll: true,
    },
    data: normalizeThermalData(row.receipt_data as Partial<ThermalReceiptData>),
  };
}

export async function getThermalCloudSession(): Promise<{
  userId: string;
  email: string | null;
} | null> {
  const client = getThermalSupabaseClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  const user = data.session?.user;
  if (!user) return null;
  return { userId: user.id, email: user.email ?? null };
}

export async function upsertThermalHistoryToCloud(
  entry: ThermalHistoryEntry
): Promise<{ ok: boolean; skipped?: boolean; message?: string }> {
  if (entry.mode !== 'text' || !entry.data) {
    return { ok: true, skipped: true };
  }
  const client = getThermalSupabaseClient();
  if (!client) return { ok: false, message: 'Supabase belum dikonfigurasi.' };
  const { data } = await client.auth.getSession();
  const userId = data.session?.user?.id;
  if (!userId) return { ok: false, message: 'Belum login Supabase.' };

  const row = entryToRow(entry, userId);
  if (!row) return { ok: true, skipped: true };
  const { error } = await client.from('thermal_print_history').upsert(row);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function deleteThermalHistoryFromCloud(
  id: string
): Promise<{ ok: boolean; message?: string }> {
  const client = getThermalSupabaseClient();
  if (!client) return { ok: false, message: 'Supabase belum dikonfigurasi.' };
  const { data } = await client.auth.getSession();
  const userId = data.session?.user?.id;
  if (!userId) return { ok: false, message: 'Belum login Supabase.' };

  const { error } = await client
    .from('thermal_print_history')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function clearThermalHistoryFromCloud(): Promise<{
  ok: boolean;
  message?: string;
}> {
  const client = getThermalSupabaseClient();
  if (!client) return { ok: false, message: 'Supabase belum dikonfigurasi.' };
  const { data } = await client.auth.getSession();
  const userId = data.session?.user?.id;
  if (!userId) return { ok: false, message: 'Belum login Supabase.' };

  const { error } = await client
    .from('thermal_print_history')
    .delete()
    .eq('user_id', userId);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

/**
 * Two-way text-only sync:
 * - Prunes cloud rows older than HISTORY_RETENTION_DAYS (365 days)
 * - Pulls all cloud text receipts
 * - Uploads any local-only text receipts (never uploads images!)
 * - Merges & saves locally while preserving local-only image thumbnails
 */
export async function syncThermalHistoryWithCloud(
  localEntries: ThermalHistoryEntry[]
): Promise<{
  ok: boolean;
  entries: ThermalHistoryEntry[];
  cloudEmail: string | null;
  uploaded: number;
  message: string;
}> {
  const freshLocal = pruneExpiredThermalHistory(localEntries);
  const client = getThermalSupabaseClient();
  if (!client) {
    return {
      ok: false,
      entries: freshLocal,
      cloudEmail: null,
      uploaded: 0,
      message: 'Supabase belum dikonfigurasi (mode lokal).',
    };
  }

  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) {
    return {
      ok: false,
      entries: freshLocal,
      cloudEmail: null,
      uploaded: 0,
      message: 'Login DompetKu terlebih dahulu untuk sinkronisasi riwayat struk.',
    };
  }

  try {
    const cutoffIso = new Date(
      Date.now() - HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();

    // Auto-delete expired rows (> 1 year) on Supabase
    await client
      .from('thermal_print_history')
      .delete()
      .eq('user_id', user.id)
      .lt('printed_at', cutoffIso);

    const { data: rows, error } = await client
      .from('thermal_print_history')
      .select('id, printed_at, paper_width, font_size, profile_snapshot, receipt_data')
      .eq('user_id', user.id)
      .order('printed_at', { ascending: false })
      .limit(1000);

    if (error) throw new Error(error.message);

    const rawCloudEntries = (rows ?? [])
      .map((r) => rowToEntry(r as Record<string, unknown>))
      .filter((x): x is ThermalHistoryEntry => Boolean(x));

    // Remove duplicate cloud entries with identical content (keeps newest)
    const { unique: cloudEntries, removedIds: duplicateCloudIds } =
      dedupeThermalHistory(rawCloudEntries);
    if (duplicateCloudIds.length > 0) {
      await client
        .from('thermal_print_history')
        .delete()
        .eq('user_id', user.id)
        .in('id', duplicateCloudIds);
    }

    const cloudIds = new Set(cloudEntries.map((e) => e.id));
    const cloudFingerprints = new Set(cloudEntries.map((e) => getThermalEntryFingerprint(e)));
    const localOnlyText = freshLocal.filter(
      (e) =>
        e.mode === 'text' &&
        e.data &&
        !cloudIds.has(e.id) &&
        !cloudFingerprints.has(getThermalEntryFingerprint(e))
    );

    let uploaded = 0;
    if (localOnlyText.length > 0) {
      const { unique: dedupedUpload } = dedupeThermalHistory(localOnlyText);
      const payload = dedupedUpload
        .map((e) => entryToRow(e, user.id))
        .filter((r): r is NonNullable<typeof r> => Boolean(r));
      if (payload.length > 0) {
        const { error: upErr } = await client.from('thermal_print_history').upsert(payload);
        if (upErr) throw new Error(upErr.message);
        uploaded = payload.length;
      }
    }

    // Merge: cloud text + local-only text + local-only images, deduped by id & fingerprint
    const mergedMap = new Map<string, ThermalHistoryEntry>();
    for (const e of cloudEntries) mergedMap.set(e.id, e);
    for (const e of freshLocal) {
      if (!mergedMap.has(e.id)) mergedMap.set(e.id, e);
    }

    const { unique: merged } = dedupeThermalHistory(
      pruneExpiredThermalHistory(Array.from(mergedMap.values()))
    );
    const saved = saveThermalHistory(merged);

    return {
      ok: true,
      entries: saved,
      cloudEmail: user.email ?? null,
      uploaded,
      message:
        uploaded > 0
          ? `Sinkron: ${cloudEntries.length} dari cloud + ${uploaded} diunggah (teks saja).`
          : `Sinkron: ${cloudEntries.length} struk teks tersimpan di cloud.`,
    };
  } catch (err) {
    return {
      ok: false,
      entries: freshLocal,
      cloudEmail: user.email ?? null,
      uploaded: 0,
      message: `Gagal sync riwayat: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
