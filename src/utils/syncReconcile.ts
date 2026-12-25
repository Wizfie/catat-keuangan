import { DEFAULT_CATEGORIES } from '../data/seedData';
import type { SyncBundle } from '../services/supabaseSync';
import type { Budget, Category, Reminder, Transaction, Wallet } from '../types/finance';

export type InitialSyncDecision =
  | 'auto_push_local'
  | 'auto_pull_remote'
  | 'ask_conflict'
  | 'noop_live';

export interface SyncBundleCounts {
  wallets: number;
  transactions: number;
  budgets: number;
  reminders: number;
  categories: number;
}

export function getBundleCounts(bundle: Partial<SyncBundle>): SyncBundleCounts {
  return {
    wallets: bundle.wallets?.length ?? 0,
    transactions: bundle.transactions?.length ?? 0,
    budgets: bundle.budgets?.length ?? 0,
    reminders: bundle.reminders?.length ?? 0,
    categories: bundle.categories?.length ?? 0,
  };
}

function isOnlyDefaultEmptyWallet(wallets: Wallet[] | undefined): boolean {
  if (!wallets || wallets.length === 0) return true;
  if (wallets.length > 1) return false;
  const w = wallets[0];
  return (
    w.id === 'w_cash_default' &&
    w.name === 'Dompet Tunai' &&
    w.balance === 0 &&
    !w.note
  );
}

function isOnlyDefaultCategories(categories: Category[] | undefined): boolean {
  if (!categories || categories.length === 0) return true;
  if (categories.length !== DEFAULT_CATEGORIES.length) return false;
  const defaultIds = new Set(DEFAULT_CATEGORIES.map((c) => c.id));
  return categories.every((c) => defaultIds.has(c.id));
}

/**
 * Checks whether a bundle contains real user-entered financial data
 * (beyond the untouched fresh-install default empty wallet & default categories).
 */
export function hasMeaningfulData(bundle: Partial<SyncBundle>): boolean {
  if ((bundle.transactions?.length ?? 0) > 0) return true;
  if ((bundle.budgets?.length ?? 0) > 0) return true;
  if ((bundle.reminders?.length ?? 0) > 0) return true;
  if (!isOnlyDefaultEmptyWallet(bundle.wallets)) return true;
  if (!isOnlyDefaultCategories(bundle.categories)) return true;
  return false;
}

/**
 * Determines the safest initial sync action when connecting to Supabase.
 * Guarantees local setup data is NEVER silently overwritten on first login/sync.
 */
export function decideInitialSyncStrategy(
  local: SyncBundle,
  remote: Partial<SyncBundle> | undefined,
  alreadySyncedForThisUser: boolean
): InitialSyncDecision {
  const localHasData = hasMeaningfulData(local);
  const remoteBundle: Partial<SyncBundle> = remote ?? {};
  const remoteHasMeaningful = hasMeaningfulData(remoteBundle);
  const remoteHasAnyRows =
    (remoteBundle.wallets?.length ?? 0) > 0 ||
    (remoteBundle.transactions?.length ?? 0) > 0 ||
    (remoteBundle.budgets?.length ?? 0) > 0 ||
    (remoteBundle.reminders?.length ?? 0) > 0 ||
    (remoteBundle.categories?.length ?? 0) > 0;

  if (!remoteHasMeaningful && !remoteHasAnyRows) {
    return localHasData ? 'auto_push_local' : 'noop_live';
  }

  // Remote only has untouched defaults (e.g. empty default wallet / categories), while local has real setup data
  if (!remoteHasMeaningful && localHasData) {
    return 'auto_push_local';
  }

  // Local is untouched fresh install, remote has real data -> safe to pull
  if (!localHasData && remoteHasAnyRows) {
    return 'auto_pull_remote';
  }

  // Both local and remote have meaningful data
  if (alreadySyncedForThisUser) {
    return 'auto_pull_remote';
  }

  return 'ask_conflict';
}

function parseTs(iso?: string): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

function mergeByIdNewest<T extends { id: string; updatedAt?: string; createdAt?: string }>(
  localList: T[],
  remoteList: T[]
): T[] {
  const map = new Map<string, T>();
  for (const item of remoteList) {
    map.set(item.id, item);
  }
  for (const item of localList) {
    const existing = map.get(item.id);
    if (!existing) {
      map.set(item.id, item);
    } else {
      const localTs = parseTs(item.updatedAt ?? item.createdAt);
      const remoteTs = parseTs(existing.updatedAt ?? existing.createdAt);
      if (localTs >= remoteTs) {
        map.set(item.id, item);
      }
    }
  }
  return Array.from(map.values());
}

function mergeCategories(localCats: Category[], remoteCats: Category[]): Category[] {
  const map = new Map<string, Category>();
  for (const c of remoteCats) map.set(c.id, c);
  for (const c of localCats) {
    const existing = map.get(c.id);
    if (!existing) {
      map.set(c.id, c);
    } else {
      // Union subcategories by id so neither side loses custom sub-categories
      const subMap = new Map(existing.subCategories.map((s) => [s.id, s]));
      for (const s of c.subCategories) {
        if (!subMap.has(s.id)) subMap.set(s.id, s);
      }
      map.set(c.id, { ...existing, subCategories: Array.from(subMap.values()) });
    }
  }
  const merged = Array.from(map.values());
  return merged.length > 0 ? merged : DEFAULT_CATEGORIES;
}

/**
 * Lossless merge of local and remote finance bundles.
 * Drops untouched dummy `w_cash_default` (balance 0) if real wallets exist.
 */
export function mergeSyncBundles(local: SyncBundle, remote: Partial<SyncBundle>): SyncBundle {
  let wallets = mergeByIdNewest<Wallet>(local.wallets, remote.wallets ?? []);
  if (wallets.length > 1) {
    wallets = wallets.filter(
      (w) => !(w.id === 'w_cash_default' && w.balance === 0 && !w.note)
    );
  }

  const categories = mergeCategories(local.categories, remote.categories ?? []);
  const transactions = mergeByIdNewest<Transaction>(
    local.transactions,
    remote.transactions ?? []
  ).sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
  const budgets = mergeByIdNewest<Budget>(local.budgets, remote.budgets ?? []);
  const reminders = mergeByIdNewest<Reminder>(local.reminders, remote.reminders ?? []);

  return {
    wallets,
    categories,
    transactions,
    budgets,
    reminders,
  };
}
