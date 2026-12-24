import { useEffect } from 'react';
import {
  flushOfflineQueue,
  getOfflineQueueCount,
  hasPendingOfflineOps,
} from '../services/offlineSyncQueue';
import {
  getSupabaseClient,
  pullStateFromSupabase,
  subscribeToRealtimeChanges,
} from '../services/supabaseSync';
import { useFinanceStore } from '../store/useFinanceStore';

/**
 * Keeps Supabase Auth session state, offline queue flush, initial pull,
 * and Realtime postgres_changes subscriptions synchronized with the local-first store.
 */
export function useSupabaseRealtime() {
  const supabaseUrl = useFinanceStore((s) => s.integration.supabaseUrl);
  const supabaseAnonKey = useFinanceStore((s) => s.integration.supabaseAnonKey);
  const syncEnabled = useFinanceStore((s) => s.integration.syncEnabled);
  const setRealtimeState = useFinanceStore((s) => s.setRealtimeState);
  const setAuthEmail = useFinanceStore((s) => s.setAuthEmail);
  const updateIntegration = useFinanceStore((s) => s.updateIntegration);
  const replaceAllData = useFinanceStore((s) => s.replaceAllData);
  const applyRemoteUpsert = useFinanceStore((s) => s.applyRemoteUpsert);
  const applyRemoteDelete = useFinanceStore((s) => s.applyRemoteDelete);

  useEffect(() => {
    const config = useFinanceStore.getState().integration;
    const client = getSupabaseClient(config);

    if (!client) {
      setAuthEmail(null);
      setRealtimeState('idle', null);
      return;
    }

    let cancelled = false;
    let unsubscribeRealtime: (() => void) | null = null;
    let currentUserId = '';

    const teardownRealtime = () => {
      if (unsubscribeRealtime) {
        unsubscribeRealtime();
        unsubscribeRealtime = null;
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

    const connectForUser = async (userId: string, email: string | null) => {
      if (cancelled) return;
      currentUserId = userId;
      setAuthEmail(email);
      if (useFinanceStore.getState().integration.supabaseUserId !== userId) {
        updateIntegration({ supabaseUserId: userId });
      }

      teardownRealtime();

      if (!syncEnabled) {
        const pending = getOfflineQueueCount();
        setRealtimeState('idle', pending > 0 ? `${pending} perubahan offline belum disinkronkan.` : null);
        return;
      }

      const latestConfig = useFinanceStore.getState().integration;

      // Always flush queued offline mutations BEFORE pulling, so local offline data is NEVER overwritten!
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

      setRealtimeState('syncing', 'Menarik data terbaru...');
      const pull = await pullStateFromSupabase(useFinanceStore.getState().integration);
      if (cancelled) return;

      if (!pull.ok) {
        setRealtimeState('error', pull.message);
        return;
      }

      if (pull.hasRemoteData && pull.data) {
        replaceAllData(pull.data);
        updateIntegration({ lastSyncedAt: new Date().toISOString() });
      }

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
      if (session?.user) {
        const key = `${session.user.id}:${syncEnabled}`;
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
        setRealtimeState('idle', null);
      }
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
    setRealtimeState,
    setAuthEmail,
    updateIntegration,
    replaceAllData,
    applyRemoteUpsert,
    applyRemoteDelete,
  ]);
}
