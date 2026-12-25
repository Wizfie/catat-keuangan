import { CloudDownload, CloudUpload, GitMerge, Loader2, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { clearOfflineQueue, clearQueuedUpsertsAfterFullPush } from '../services/offlineSyncQueue';
import { clearRemoteUserData, pushStateToSupabase } from '../services/supabaseSync';
import { useFinanceStore } from '../store/useFinanceStore';
import { getBundleCounts, mergeSyncBundles } from '../utils/syncReconcile';

export function SyncConflictModal() {
  const {
    pendingSyncConflict,
    wallets,
    categories,
    transactions,
    budgets,
    reminders,
    integration,
    replaceAllData,
    updateIntegration,
    setPendingSyncConflict,
    setRealtimeState,
    bumpSyncReconnect,
  } = useFinanceStore();

  const [busy, setBusy] = useState<'merge' | 'local' | 'remote' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!pendingSyncConflict) return null;

  const localBundle = { wallets, categories, transactions, budgets, reminders };
  const localCounts = getBundleCounts(localBundle);
  const remoteCounts = getBundleCounts(pendingSyncConflict.remote);

  const handleResolve = async (choice: 'merge' | 'local' | 'remote') => {
    setBusy(choice);
    setErrorMsg(null);
    const { userId, remote } = pendingSyncConflict;

    try {
      if (choice === 'merge') {
        const merged = mergeSyncBundles(localBundle, remote);
        const pushRes = await pushStateToSupabase(integration, merged);
        if (!pushRes.ok) {
          setErrorMsg(pushRes.message);
          setBusy(null);
          return;
        }
        replaceAllData(merged);
        clearQueuedUpsertsAfterFullPush();
        updateIntegration({
          syncedForUserId: userId,
          lastSyncedAt: new Date().toISOString(),
        });
        setPendingSyncConflict(null);
        setRealtimeState('connecting', 'Data digabungkan. Menyambungkan Realtime...');
        bumpSyncReconnect();
      } else if (choice === 'local') {
        const clearRes = await clearRemoteUserData(integration);
        if (!clearRes.ok) {
          setErrorMsg(clearRes.message);
          setBusy(null);
          return;
        }
        const pushRes = await pushStateToSupabase(integration, localBundle);
        if (!pushRes.ok) {
          setErrorMsg(pushRes.message);
          setBusy(null);
          return;
        }
        clearOfflineQueue();
        updateIntegration({
          syncedForUserId: userId,
          lastSyncedAt: new Date().toISOString(),
        });
        setPendingSyncConflict(null);
        setRealtimeState('connecting', 'Data lokal diunggah. Menyambungkan Realtime...');
        bumpSyncReconnect();
      } else {
        replaceAllData(remote);
        clearOfflineQueue();
        updateIntegration({
          syncedForUserId: userId,
          lastSyncedAt: new Date().toISOString(),
        });
        setPendingSyncConflict(null);
        setRealtimeState('connecting', 'Data cloud diterapkan. Menyambungkan Realtime...');
        bumpSyncReconnect();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyelesaikan sinkronisasi.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 shadow-xl space-y-4">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-600">
            <ShieldAlert size={18} />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-zinc-950">
              Pilih Cara Sinkronisasi Awal
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500 leading-relaxed">
              Perangkat ini dan akun Supabase Anda sama-sama memiliki data. Pilih cara menggabungkannya agar tidak ada data yang hilang.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 space-y-1">
            <p className="font-semibold text-zinc-900">Data Lokal (Perangkat Ini)</p>
            <p className="text-zinc-600 tabular-nums">{localCounts.wallets} dompet</p>
            <p className="text-zinc-600 tabular-nums">{localCounts.transactions} transaksi</p>
            <p className="text-zinc-500 tabular-nums">{localCounts.budgets} budget · {localCounts.reminders} pengingat</p>
          </div>
          <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 space-y-1">
            <p className="font-semibold text-blue-950">Data Cloud (Supabase)</p>
            <p className="text-zinc-700 tabular-nums">{remoteCounts.wallets} dompet</p>
            <p className="text-zinc-700 tabular-nums">{remoteCounts.transactions} transaksi</p>
            <p className="text-zinc-600 tabular-nums">{remoteCounts.budgets} budget · {remoteCounts.reminders} pengingat</p>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}

        <div className="space-y-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleResolve('merge')}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:opacity-50"
          >
            {busy === 'merge' ? <Loader2 size={14} className="animate-spin" /> : <GitMerge size={14} />}
            Gabungkan Keduanya (Aman — Rekomendasi)
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleResolve('local')}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 shadow-2xs transition hover:bg-zinc-50 disabled:opacity-50"
          >
            {busy === 'local' ? <Loader2 size={14} className="animate-spin" /> : <CloudUpload size={14} />}
            Gunakan Data Lokal (Ganti Data Cloud)
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleResolve('remote')}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 shadow-2xs transition hover:bg-zinc-50 disabled:opacity-50"
          >
            {busy === 'remote' ? <Loader2 size={14} className="animate-spin" /> : <CloudDownload size={14} />}
            Gunakan Data Cloud (Timpa Data Lokal)
          </button>
        </div>
      </div>
    </div>
  );
}
