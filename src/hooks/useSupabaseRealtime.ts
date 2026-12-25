import { useEffect } from 'react';
import {
  clearQueuedUpsertsAfterFullPush,
  flushOfflineQueue,
  getOfflineQueueCount,
  hasPendingOfflineOps,
} from '../services/offlineSyncQueue';
import { loadReceivables, syncReceivablesWithCloud } from '../services/receivablesSync';
import { syncBusinessClosingsWithCloud } from '../services/businessReviewSync';
import {
  getSupabaseClient,
  pullStateFromSupabase,
  pushStateToSupabase,
  subscribeToRealtimeChanges,
} from '../services/supabaseSync';
import {
  subscribeUserSettingsRealtime,
  syncUserSettingsOnConnect,
} from '../services/userSettingsSync';
import { loadWalletBalanceLogs, syncWalletBalanceLogsWithCloud } from '../services/walletBalanceLogSync';
import { useFinanceStore } from '../store/useFinanceStore';
import { loadBusinessClosings } from '../utils/businessReview';
import { decideInitialSyncStrategy } from '../utils/syncReconcile';

/**
 * Keeps Supabase Auth session state, offline queue flush, safe initial reconciliation,
 * and Realtime postgres_changes subscriptions synchronized automatically on app open & login.
 */
export function useSupabaseRealtime() {
  const supabaseUrl = useFinanceStore((s) => s.integration.supabaseUrl);
  const supabaseAnonKey = useFinanceStore((s) => s.integration.supabaseAnonKey);
  const syncEnabled = useFinanceStore((s) => s.integration.syncEnabled);
  const syncReconnectNonce = useFinanceStore((s) => s.syncReconnectNonce);
  const setRealtimeState = useFinanceStore((s) => s.setRealtimeState);
  const setAuthEmail = useFinanceStore((s) => s.setAuthEmail);
  const setAuthReady = useFinanceStore((s) => s.setAuthReady);
  const setPendingSyncConflict = useFinanceStore((s) => s.setPendingSyncConflict);
  const updateIntegration = useFinanceStore((s) => s.updateIntegration);
  const replaceAllData = useFinanceStore((s) => s.replaceAllData);
  const applyRemoteUpsert = useFinanceStore((s) => s.applyRemoteUpsert);
  const applyRemoteDelete = useFinanceStore((s) => s.applyRemoteDelete);
  const applyRemoteMonthCutoffDay = useFinanceStore((s) => s.applyRemoteMonthCutoffDay);

  useEffect(() => {
    const config = useFinanceStore.getState().integration;
    const client = getSupabaseClient(config);

    if (!client) {
      setAuthEmail(null);
      setPendingSyncConflict(null);
      setRealtimeState('idle', null);
      setAuthReady(true);
      return;
    }

    let cancelled = false;
    let unsubscribeRealtime: (() => void) | null = null;
    let unsubscribeSettings: (() => void) | null = null;
    let currentUserId = '';

    const teardownRealtime = () => {
      if (unsubscribeRealtime) {
        unsubscribeRealtime();
        unsubscribeRealtime = null;
      }
      if (unsubscribeSettings) {
        unsubscribeSettings();
        unsubscribeSettings = null;
      }
    };

    const getBundle = () => {
      const s = useFinanceStore.getState();
      return {
        wallets: s.wallets,
        categories: s.categories,
        transactions: s.transactions,
        budgets: s.budgets,
        reminders: s.reminders,
      };
    };

    const startRealtimeSubscription = (userId: string) => {
      unsubscribeRealtime = subscribeToRealtimeChanges(
        useFinanceStore.getState().integration,
        userId,
        {
          onUpsert: (table, record) => applyRemoteUpsert(table, record),
          onDelete: (table, id) => applyRemoteDelete(table, id),
          onStatusChange: (status, message) => {
            if (!cancelled) setRealtimeState(status, message ?? null);
          },
        }
      );
      unsubscribeSettings = subscribeUserSettingsRealtime(userId, applyRemoteMonthCutoffDay);
    };

    const connectForUser = async (userId: string, email: string | null) => {
      if (cancelled) return;
      currentUserId = userId;
      setAuthEmail(email);

      const curIntegration = useFinanceStore.getState().integration;
      if (curIntegration.supabaseUserId !== userId) {
        updateIntegration({ supabaseUserId: userId });
      }

      teardownRealtime();

      if (!syncEnabled) {
        const pending = getOfflineQueueCount();
        setRealtimeState('idle', pending > 0 ? `${pending} perubahan offline belum disinkronkan.` : null);
        return;
      }

      const latestConfig = useFinanceStore.getState().integration;

      // 1) Always flush queued offline mutations BEFORE pulling, so local offline edits are NEVER overwritten!
      if (hasPendingOfflineOps()) {
        const pending = getOfflineQueueCount();
        setRealtimeState('syncing', `Mengirim ${pending} perubahan offline...`);
        const flushRes = await flushOfflineQueue(latestConfig, getBundle);
        if (cancelled) return;
        if (!flushRes.ok) {
          setRealtimeState(
            'error',
            `${flushRes.message ?? 'Offline.'} Data lokal aman & tidak ditimpa.`
          );
          return;
        }
        updateIntegration({ lastSyncedAt: new Date().toISOString() });
      }

      // 2) Pull remote snapshot & reconcile safely against local data
      setRealtimeState('syncing', 'Memeriksa sinkronisasi cloud...');
      const pull = await pullStateFromSupabase(useFinanceStore.getState().integration);
      if (cancelled) return;

      if (!pull.ok) {
        setRealtimeState('error', pull.message);
        return;
      }

      const freshIntegration = useFinanceStore.getState().integration;
      const alreadySyncedForThisUser =
        freshIntegration.syncedForUserId === userId && Boolean(freshIntegration.lastSyncedAt);

      const decision = decideInitialSyncStrategy(
        getBundle(),
        pull.data,
        alreadySyncedForThisUser
      );

      if (decision === 'ask_conflict' && pull.data) {
        // NEVER overwrite local setup data silently — let the user pick Merge / Local / Cloud!
        setPendingSyncConflict({ userId, remote: pull.data });
        setRealtimeState('idle', 'Data lokal & cloud sama-sama berisi data. Pilih cara sinkronisasi.');
        return;
      }

      setPendingSyncConflict(null);

      if (decision === 'auto_push_local') {
        setRealtimeState('syncing', 'Mengunggah data setup lokal ke Supabase...');
        const pushRes = await pushStateToSupabase(
          useFinanceStore.getState().integration,
          getBundle()
        );
        if (cancelled) return;
        if (!pushRes.ok) {
          setRealtimeState('error', pushRes.message);
          return;
        }
        clearQueuedUpsertsAfterFullPush();
        updateIntegration({
          syncedForUserId: userId,
          lastSyncedAt: new Date().toISOString(),
        });
      } else if (decision === 'auto_pull_remote' && pull.data) {
        replaceAllData(pull.data);
        updateIntegration({
          syncedForUserId: userId,
          lastSyncedAt: new Date().toISOString(),
        });
      } else {
        // noop_live: both local & cloud are fresh
        updateIntegration({
          syncedForUserId: userId,
          lastSyncedAt: new Date().toISOString(),
        });
      }

      startRealtimeSubscription(userId);
      // Background-sync all secondary cross-platform datasets so Web, iPhone, and Telegram stay 100% consistent
      void syncUserSettingsOnConnect(
        useFinanceStore.getState().monthCutoffDay,
        applyRemoteMonthCutoffDay
      );
      void syncReceivablesWithCloud(loadReceivables()).then((res) => {
        if (res.ok && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('dompetku:receivables-synced'));
        }
      });
      void syncBusinessClosingsWithCloud(loadBusinessClosings());
      void syncWalletBalanceLogsWithCloud(loadWalletBalanceLogs());
    };

    const handleOnline = () => {
      if (cancelled || !syncEnabled || !currentUserId) return;
      void connectForUser(currentUserId, useFinanceStore.getState().authEmail);
    };

    const handleOffline = () => {
      if (cancelled || !syncEnabled) return;
      const pending = getOfflineQueueCount();
      setRealtimeState(
        'error',
        pending > 0
          ? `Offline — ${pending} perubahan menunggu koneksi.`
          : 'Offline — perubahan akan otomatis dikirim saat online.'
      );
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    let activeUserKey = '';

    const { data: authSub } = client.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      setAuthReady(true);
      if (session?.user) {
        const key = `${session.user.id}:${syncEnabled}:${syncReconnectNonce}`;
        if (event === 'TOKEN_REFRESHED' && activeUserKey === key) {
          void client.realtime.setAuth(session.access_token);
          return;
        }
        if (activeUserKey === key) return;
        activeUserKey = key;
        void connectForUser(session.user.id, session.user.email ?? null);
      } else {
        activeUserKey = '';
        currentUserId = '';
        teardownRealtime();
        setAuthEmail(null);
        setPendingSyncConflict(null);
        setRealtimeState('idle', null);
      }
    });

    // Safety fallback so authReady always resolves promptly even if storage is empty
    void client.auth.getSession().finally(() => {
      if (!cancelled) setAuthReady(true);
    });

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      teardownRealtime();
      authSub.subscription.unsubscribe();
    };
  }, [
    supabaseUrl,
    supabaseAnonKey,
    syncEnabled,
    syncReconnectNonce,
    setRealtimeState,
    setAuthEmail,
    setAuthReady,
    setPendingSyncConflict,
    updateIntegration,
    replaceAllData,
    applyRemoteUpsert,
    applyRemoteDelete,
    applyRemoteMonthCutoffDay,
  ]);
}
