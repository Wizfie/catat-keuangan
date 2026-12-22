import { useEffect } from 'react';
import {
  getSupabaseClient,
  pullStateFromSupabase,
  subscribeToRealtimeChanges,
} from '../services/supabaseSync';
import { useFinanceStore } from '../store/useFinanceStore';

/**
 * Keeps Supabase Auth session state, initial pull, and Realtime postgres_changes
 * subscriptions synchronized with the local-first Zustand store.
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

    const teardownRealtime = () => {
      if (unsubscribeRealtime) {
        unsubscribeRealtime();
        unsubscribeRealtime = null;
      }
    };

    const connectForUser = async (userId: string, email: string | null) => {
      if (cancelled) return;
      setAuthEmail(email);
      if (useFinanceStore.getState().integration.supabaseUserId !== userId) {
        updateIntegration({ supabaseUserId: userId });
      }

      teardownRealtime();

      if (!syncEnabled) {
        setRealtimeState('idle', null);
        return;
      }

      setRealtimeState('syncing', 'Menarik data terbaru...');
      const latestConfig = useFinanceStore.getState().integration;
      const pull = await pullStateFromSupabase(latestConfig);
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
        teardownRealtime();
        setAuthEmail(null);
        setRealtimeState('idle', null);
      }
    });

    return () => {
      cancelled = true;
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
