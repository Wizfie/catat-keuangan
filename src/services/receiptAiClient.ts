import { createClient } from '@supabase/supabase-js';
import type { IntegrationConfig } from '../types/finance';
import { getSupabaseSession } from './supabaseSync';

export interface ReceiptAiResponse {
  ok: true;
  engine: 'gemini' | 'deepseek';
  engineLabel: string;
  data: Record<string, unknown>;
}

export interface ReceiptAiError {
  ok: false;
  fallbackToLocalOcr: boolean;
  error: string;
}

const ENV_URL =
  typeof import.meta !== 'undefined'
    ? ((import.meta.env?.VITE_SUPABASE_URL as string | undefined) ?? '').trim()
    : '';
const ENV_ANON =
  typeof import.meta !== 'undefined'
    ? ((import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '').trim()
    : '';

function readFallbackSupabaseConfig(): { url: string; anon: string } | null {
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

async function resolveAuthAndEndpoint(integration?: IntegrationConfig): Promise<{
  url: string;
  anonKey: string;
  accessToken: string;
} | null> {
  if (integration) {
    const url = (integration.supabaseUrl || ENV_URL).trim().replace(/\/+$/, '');
    const anonKey = (integration.supabaseAnonKey || ENV_ANON).trim();
    if (!url || !anonKey) return null;
    const session = await getSupabaseSession(integration);
    if (!session?.access_token) return null;
    return { url, anonKey, accessToken: session.access_token };
  }

  // Standalone entry point (e.g. /thermal.html)
  const cfg = readFallbackSupabaseConfig();
  if (!cfg) return null;
  const client = createClient(cfg.url, cfg.anon, {
    auth: { persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data } = await client.auth.getSession();
  const accessToken = data.session?.access_token;
  if (!accessToken) return null;
  return {
    url: cfg.url.replace(/\/+$/, ''),
    anonKey: cfg.anon,
    accessToken,
  };
}

/**
 * Invokes the authenticated `receipt-ai` Supabase Edge Function proxy.
 * Keys (GEMINI_API_KEY / ARIA_ROUTER_API_KEY) remain strictly on the server.
 * Falls back cleanly with `fallbackToLocalOcr: true` if offline, unauthenticated, or AI unavailable.
 */
export async function callReceiptAiEdge(params: {
  mode: 'expense' | 'thermal';
  base64: string;
  mimeType: string;
  categoryList?: string;
  integration?: IntegrationConfig;
}): Promise<ReceiptAiResponse | ReceiptAiError> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, fallbackToLocalOcr: true, error: 'Offline' };
  }

  const auth = await resolveAuthAndEndpoint(params.integration);
  if (!auth) {
    return { ok: false, fallbackToLocalOcr: true, error: 'Belum login Supabase' };
  }

  try {
    const res = await fetch(`${auth.url}/functions/v1/receipt-ai`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.accessToken}`,
        apikey: auth.anonKey,
      },
      body: JSON.stringify({
        mode: params.mode,
        base64: params.base64,
        mimeType: params.mimeType,
        categoryList: params.categoryList ?? '',
      }),
    });

    const json = (await res.json().catch(() => null)) as
      | {
          ok?: boolean;
          engine?: 'gemini' | 'deepseek';
          engineLabel?: string;
          data?: Record<string, unknown>;
          fallbackToLocalOcr?: boolean;
          error?: string;
        }
      | null;

    if (!res.ok || !json?.ok || !json.data) {
      return {
        ok: false,
        fallbackToLocalOcr: json?.fallbackToLocalOcr ?? true,
        error: json?.error ?? `HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      engine: json.engine === 'deepseek' ? 'deepseek' : 'gemini',
      engineLabel: json.engineLabel ?? (json.engine === 'deepseek' ? 'DeepSeek AI' : 'Gemini AI'),
      data: json.data,
    };
  } catch (err) {
    return {
      ok: false,
      fallbackToLocalOcr: true,
      error: err instanceof Error ? err.message : 'Gagal menghubungi server AI',
    };
  }
}
