import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORIES } from '../../data/seedData';
import type { SyncBundle } from '../../services/supabaseSync';
import {
  decideInitialSyncStrategy,
  hasMeaningfulData,
  mergeSyncBundles,
} from '../syncReconcile';

function makeEmptyBundle(): SyncBundle {
  const iso = '2026-12-25T00:00:00.000Z';
  return {
    wallets: [
      {
        id: 'w_cash_default',
        name: 'Dompet Tunai',
        kind: 'asset',
        subType: 'cash',
        balance: 0,
        color: '#10b981',
        icon: 'Banknote',
        createdAt: iso,
        updatedAt: iso,
      },
    ],
    categories: DEFAULT_CATEGORIES,
    transactions: [],
    budgets: [],
    reminders: [],
  };
}

describe('First-Sync Reconciliation & Lossless Merge', () => {
  it('treats untouched fresh install as non-meaningful data', () => {
    expect(hasMeaningfulData(makeEmptyBundle())).toBe(false);
  });

  it('auto-pushes local setup wallets when cloud is empty OR only has default categories', () => {
    const local = makeEmptyBundle();
    local.wallets.push({
      id: 'w_bca',
      name: 'Bank BCA',
      kind: 'asset',
      subType: 'bank',
      balance: 5_000_000,
      color: '#2563eb',
      icon: 'Landmark',
      createdAt: '2026-12-25T01:00:00.000Z',
      updatedAt: '2026-12-25T01:00:00.000Z',
    });

    // Cloud completely empty
    expect(decideInitialSyncStrategy(local, undefined, false)).toBe('auto_push_local');

    // Cloud only has default categories & empty wallets (exact bug case!)
    expect(
      decideInitialSyncStrategy(
        local,
        {
          wallets: [],
          categories: DEFAULT_CATEGORIES,
          transactions: [],
          budgets: [],
          reminders: [],
        },
        false
      )
    ).toBe('auto_push_local');
  });

  it('auto-pulls remote data on a fresh device', () => {
    const local = makeEmptyBundle();
    const remote: SyncBundle = {
      ...makeEmptyBundle(),
      wallets: [
        {
          id: 'w_bca',
          name: 'Bank BCA',
          kind: 'asset',
          subType: 'bank',
          balance: 10_000_000,
          color: '#2563eb',
          icon: 'Landmark',
          createdAt: '2026-12-20T00:00:00.000Z',
          updatedAt: '2026-12-20T00:00:00.000Z',
        },
      ],
    };

    expect(decideInitialSyncStrategy(local, remote, false)).toBe('auto_pull_remote');
  });

  it('asks conflict resolution instead of overwriting when both local & cloud have real data on first sync', () => {
    const local = makeEmptyBundle();
    local.wallets[0].balance = 500_000;

    const remote = makeEmptyBundle();
    remote.wallets = [
      {
        id: 'w_mandiri',
        name: 'Mandiri',
        kind: 'asset',
        subType: 'bank',
        balance: 3_000_000,
        color: '#2563eb',
        icon: 'Landmark',
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
    ];

    expect(decideInitialSyncStrategy(local, remote, false)).toBe('ask_conflict');
    // Returning synced device pulls automatically (after offline queue flush)
    expect(decideInitialSyncStrategy(local, remote, true)).toBe('auto_pull_remote');
  });

  it('merges local and remote bundles without losing wallets or transactions and drops untouched dummy wallet', () => {
    const local = makeEmptyBundle();
    local.wallets.push({
      id: 'w_local_ewallet',
      name: 'GoPay',
      kind: 'asset',
      subType: 'ewallet',
      balance: 250_000,
      color: '#0284c7',
      icon: 'Smartphone',
      createdAt: '2026-12-25T02:00:00.000Z',
      updatedAt: '2026-12-25T02:00:00.000Z',
    });

    const remote: Partial<SyncBundle> = {
      wallets: [
        {
          id: 'w_remote_bca',
          name: 'BCA',
          kind: 'asset',
          subType: 'bank',
          balance: 4_000_000,
          color: '#2563eb',
          icon: 'Landmark',
          createdAt: '2026-12-24T00:00:00.000Z',
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
      ],
      categories: DEFAULT_CATEGORIES,
      transactions: [],
      budgets: [],
      reminders: [],
    };

    const merged = mergeSyncBundles(local, remote);
    const ids = merged.wallets.map((w) => w.id);
    expect(ids).toContain('w_local_ewallet');
    expect(ids).toContain('w_remote_bca');
    expect(ids).not.toContain('w_cash_default');
  });
});
