import {
  deleteRemoteEntity,
  upsertRemoteEntity,
  type SyncBundle,
  type SyncTable,
} from './supabaseSync';
import type { IntegrationConfig } from '../types/finance';

export interface OfflineQueueItem {
  key: string; // `${table}:${id}`
  table: SyncTable;
  id: string;
  op: 'upsert' | 'delete';
  updatedAt: string;
}

const QUEUE_KEY = 'dompetku_offline_queue_v1';

const UPSERT_ORDER: SyncTable[] = ['wallets', 'categories', 'transactions', 'budgets', 'reminders'];
const DELETE_ORDER: SyncTable[] = ['transactions', 'budgets', 'reminders', 'wallets', 'categories'];

function saveQueue(items: OfflineQueueItem[]) {
  try {
    if (items.length === 0) {
      localStorage.removeItem(QUEUE_KEY);
    } else {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
    }
  } catch {
    // ignore storage errors
  }
}

export function getOfflineQueue(): OfflineQueueItem[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is OfflineQueueItem =>
        Boolean(x && typeof x.key === 'string' && typeof x.table === 'string' && typeof x.id === 'string')
    );
  } catch {
    return [];
  }
}

export function getOfflineQueueCount(): number {
  return getOfflineQueue().length;
}

export function hasPendingOfflineOps(): boolean {
  return getOfflineQueue().length > 0;
}

export function enqueueOfflineOp(table: SyncTable, id: string, op: 'upsert' | 'delete'): number {
  const key = `${table}:${id}`;
  const existing = getOfflineQueue().filter((x) => x.key !== key);
  existing.push({
    key,
    table,
    id,
    op,
    updatedAt: new Date().toISOString(),
  });
  saveQueue(existing);
  return existing.length;
}

export function removeOfflineOp(table: SyncTable, id: string): void {
  const key = `${table}:${id}`;
  const next = getOfflineQueue().filter((x) => x.key !== key);
  saveQueue(next);
}

/**
 * Clears queued upserts after a successful full Push, while preserving any pending deletes
 * (because Push only upserts and does not delete removed remote rows).
 */
export function clearQueuedUpsertsAfterFullPush(): void {
  const remainingDeletes = getOfflineQueue().filter((x) => x.op === 'delete');
  saveQueue(remainingDeletes);
}

export function clearOfflineQueue(): void {
  saveQueue([]);
}

/**
 * Flushes queued offline mutations to Supabase in FK-safe order.
 * Only removes an item from the queue once Supabase confirms success.
 */
export async function flushOfflineQueue(
  config: IntegrationConfig,
  getBundle: () => SyncBundle
): Promise<{ ok: boolean; flushed: number; remaining: number; message?: string }> {
  const queue = getOfflineQueue();
  if (queue.length === 0) {
    return { ok: true, flushed: 0, remaining: 0 };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      flushed: 0,
      remaining: queue.length,
      message: `Sedang offline — ${queue.length} perubahan menunggu koneksi.`,
    };
  }

  const bundle = getBundle();
  const upserts = queue
    .filter((q) => q.op === 'upsert')
    .sort((a, b) => UPSERT_ORDER.indexOf(a.table) - UPSERT_ORDER.indexOf(b.table));
  const deletes = queue
    .filter((q) => q.op === 'delete')
    .sort((a, b) => DELETE_ORDER.indexOf(a.table) - DELETE_ORDER.indexOf(b.table));

  const remaining = new Map<string, OfflineQueueItem>(queue.map((q) => [q.key, q]));
  let flushed = 0;

  for (const item of upserts) {
    const list = bundle[item.table] as Array<{ id: string }>;
    const record = list.find((x) => x.id === item.id);
    if (!record) {
      // No longer exists locally; safe to drop stale upsert
      remaining.delete(item.key);
      continue;
    }
    const res = await upsertRemoteEntity(
      config,
      item.table,
      record as never
    );
    if (!res.ok) {
      saveQueue(Array.from(remaining.values()));
      return {
        ok: false,
        flushed,
        remaining: remaining.size,
        message: res.message || `Gagal sync ${item.table} (${remaining.size} tertunda).`,
      };
    }
    remaining.delete(item.key);
    flushed += 1;
  }

  for (const item of deletes) {
    const res = await deleteRemoteEntity(config, item.table, item.id);
    if (!res.ok) {
      saveQueue(Array.from(remaining.values()));
      return {
        ok: false,
        flushed,
        remaining: remaining.size,
        message: res.message || `Gagal hapus ${item.table} (${remaining.size} tertunda).`,
      };
    }
    remaining.delete(item.key);
    flushed += 1;
  }

  saveQueue(Array.from(remaining.values()));
  return {
    ok: remaining.size === 0,
    flushed,
    remaining: remaining.size,
  };
}
