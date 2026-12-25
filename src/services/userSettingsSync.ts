import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  loadBusinessReviewSettings,
  saveBusinessReviewSettings,
  type BusinessReviewSettings,
} from '../utils/businessReview';
import { clampCutoffDay } from '../utils/format';
import {
  DEFAULT_SHOP_PROFILE,
  loadShopProfile,
  saveShopProfile,
  type ThermalShopProfile,
} from '../utils/thermalReceipt';
import { getSharedSupabaseClient } from './supabaseSync';

export interface CloudUserSettings {
  monthCutoffDay: number;
  businessSettings: BusinessReviewSettings;
  thermalProfile: ThermalShopProfile;
  updatedAt?: string;
}

export const USER_SETTINGS_UPDATED_EVENT = 'dompetku:user-settings-updated';

function readLocalCutoffFallback(): number {
  try {
    const raw = localStorage.getItem('dompetku_local_v1');
    if (raw) {
      const parsed = JSON.parse(raw) as { state?: { monthCutoffDay?: number } };
      if (typeof parsed?.state?.monthCutoffDay === 'number') {
        return clampCutoffDay(parsed.state.monthCutoffDay);
      }
    }
  } catch {
    // ignore
  }
  return 1;
}

function rowToSettings(row: Record<string, unknown>): CloudUserSettings {
  const bizRaw =
    row.business_settings && typeof row.business_settings === 'object'
      ? (row.business_settings as Partial<BusinessReviewSettings>)
      : {};
  const thermalRaw =
    row.thermal_profile && typeof row.thermal_profile === 'object'
      ? (row.thermal_profile as Partial<ThermalShopProfile>)
      : {};

  const localBiz = loadBusinessReviewSettings();
  const localThermal = loadShopProfile();

  return {
    monthCutoffDay:
      typeof row.month_cutoff_day === 'number'
        ? clampCutoffDay(row.month_cutoff_day)
        : readLocalCutoffFallback(),
    businessSettings: {
      businessWalletId:
        typeof bizRaw.businessWalletId === 'string' && bizRaw.businessWalletId
          ? bizRaw.businessWalletId
          : localBiz.businessWalletId,
      personalWalletId:
        typeof bizRaw.personalWalletId === 'string' && bizRaw.personalWalletId
          ? bizRaw.personalWalletId
          : localBiz.personalWalletId,
      lastSalaryAmount:
        typeof bizRaw.lastSalaryAmount === 'number' && Number.isFinite(bizRaw.lastSalaryAmount)
          ? Math.round(bizRaw.lastSalaryAmount)
          : localBiz.lastSalaryAmount,
    },
    thermalProfile:
      Object.keys(thermalRaw).length > 0
        ? { ...DEFAULT_SHOP_PROFILE, ...thermalRaw, boldAll: true }
        : localThermal,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  };
}

function hasCustomLocalSettings(localCutoff: number): boolean {
  if (localCutoff !== 1) return true;
  const biz = loadBusinessReviewSettings();
  if (biz.businessWalletId || biz.personalWalletId || biz.lastSalaryAmount !== 5_500_000) return true;
  const prof = loadShopProfile();
  if (
    prof.shopName !== DEFAULT_SHOP_PROFILE.shopName ||
    prof.address !== DEFAULT_SHOP_PROFILE.address ||
    prof.phone !== DEFAULT_SHOP_PROFILE.phone ||
    prof.footer !== DEFAULT_SHOP_PROFILE.footer ||
    prof.defaultAdminFee !== DEFAULT_SHOP_PROFILE.defaultAdminFee
  ) {
    return true;
  }
  return false;
}

function applyNonStoreSettingsLocally(settings: CloudUserSettings) {
  saveBusinessReviewSettings(settings.businessSettings);
  saveShopProfile(settings.thermalProfile);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<CloudUserSettings>(USER_SETTINGS_UPDATED_EVENT, { detail: settings })
    );
  }
}

export async function pullUserSettingsFromCloud(): Promise<{
  ok: boolean;
  exists: boolean;
  data?: CloudUserSettings;
  message?: string;
}> {
  const client = getSharedSupabaseClient();
  if (!client) return { ok: false, exists: false, message: 'Supabase belum dikonfigurasi.' };
  const { data: sessionData } = await client.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return { ok: false, exists: false, message: 'Belum login Supabase.' };

  const { data, error } = await client
    .from('user_settings')
    .select('month_cutoff_day, business_settings, thermal_profile, updated_at')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) return { ok: false, exists: false, message: error.message };
  if (!data) return { ok: true, exists: false };

  return { ok: true, exists: true, data: rowToSettings(data as Record<string, unknown>) };
}

export async function upsertUserSettingsToCloud(
  patch?: Partial<Pick<CloudUserSettings, 'monthCutoffDay' | 'businessSettings' | 'thermalProfile'>>
): Promise<{ ok: boolean; message?: string }> {
  const client = getSharedSupabaseClient();
  if (!client) return { ok: false, message: 'Supabase belum dikonfigurasi.' };
  const { data: sessionData } = await client.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return { ok: false, message: 'Belum login Supabase.' };

  const cutoff = clampCutoffDay(patch?.monthCutoffDay ?? readLocalCutoffFallback());
  const biz = patch?.businessSettings ?? loadBusinessReviewSettings();
  const thermal = patch?.thermalProfile ?? loadShopProfile();

  const { error } = await client.from('user_settings').upsert(
    {
      user_id: userId,
      month_cutoff_day: cutoff,
      business_settings: biz,
      thermal_profile: thermal,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' }
  );

  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

export async function syncUserSettingsOnConnect(
  localMonthCutoffDay: number,
  applyRemoteCutoff: (day: number) => void
): Promise<void> {
  const res = await pullUserSettingsFromCloud();
  if (!res.ok) return;

  if (res.exists && res.data) {
    applyRemoteCutoff(res.data.monthCutoffDay);
    applyNonStoreSettingsLocally(res.data);
  } else if (hasCustomLocalSettings(localMonthCutoffDay)) {
    // Cloud has no settings row yet and this device has customized settings -> seed cloud!
    await upsertUserSettingsToCloud({ monthCutoffDay: localMonthCutoffDay });
  }
}

export function subscribeUserSettingsRealtime(
  userId: string,
  applyRemoteCutoff: (day: number) => void
): () => void {
  const client = getSharedSupabaseClient();
  if (!client || !userId) return () => {};

  const channel: RealtimeChannel = client
    .channel(`dompetku-user-settings-${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'user_settings',
        filter: `user_id=eq.${userId}`,
      },
      (payload) => {
        if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
          const row = payload.new as Record<string, unknown>;
          if (!row) return;
          const settings = rowToSettings(row);
          applyRemoteCutoff(settings.monthCutoffDay);
          applyNonStoreSettingsLocally(settings);
        }
      }
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}
