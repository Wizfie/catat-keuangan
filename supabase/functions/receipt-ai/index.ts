// Supabase Edge Function: DompetKu Receipt AI Proxy (Authenticated)
// Used by the Web App (Quick Entry & Thermal Print) so API keys stay ONLY in Supabase Secrets.
//
// Fallback chain (tuned for low-latency receipt / PPOB extraction):
//   1) Gemini AI (GEMINI_API_KEY) via /v1beta/interactions:
//        a) gemini-3.5-flash-lite with thinking_level="minimal" (ultra-fast ~1-3s, 12s timeout)
//        b) gemini-4-carbon with thinking_level="low" (fast fallback, 15s timeout)
//   2) DeepSeek via Aria Router (ARIA_ROUTER_API_KEY):
//        top 2 vision models with 15s timeout each
//   3) If all AI providers fail or are not configured, returns HTTP 503 with fallbackToLocalOcr: true
//      so the browser cleanly runs free local Tesseract.js OCR.
//
// Deploy: verify_jwt = true
// Secrets:
//   GEMINI_API_KEY (optional)
//   ARIA_ROUTER_API_KEY (optional)
//   ARIA_ROUTER_MODEL (optional, default: deepseek-flash)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const GEMINI_API_KEY = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
const ARIA_ROUTER_API_KEY = (Deno.env.get('ARIA_ROUTER_API_KEY') ?? '').trim();
const ARIA_ROUTER_MODEL = (Deno.env.get('ARIA_ROUTER_MODEL') ?? 'deepseek-flash').trim();
const ARIA_ROUTER_BASE_URL = 'https://router.ariaseta.com/v1';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const ALLOWED_WEB_ORIGINS = new Set([
  'https://wallet.wizion.id',
  'https://dompetku-app.pages.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BASE64_LENGTH = 8_500_000; // ~6 MB decoded

const DEEPSEEK_VISION_MODELS = Array.from(
  new Set([
    ARIA_ROUTER_MODEL || 'deepseek-flash',
    'deepseek-flash',
    'deepseek-v4-flash',
    'deepseek-v4.1-flash-1017',
  ])
);

const EXPENSE_SCHEMA = {
  type: 'object',
  properties: {
    merchant: { type: 'string' },
    total_amount: { type: 'integer' },
    date: { type: 'string' },
    time: { type: 'string' },
    transaction_type: { type: 'string', enum: ['expense', 'income'] },
    category_hint: { type: 'string' },
    payment_method: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          qty: { type: 'number' },
          price: { type: 'integer' },
          category_hint: { type: 'string' },
        },
        required: ['name', 'qty', 'price'],
      },
    },
    summary_note: { type: 'string' },
  },
  required: ['merchant', 'total_amount', 'transaction_type', 'summary_note'],
};

const THERMAL_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['bill', 'order'] },
    service_title: { type: 'string' },
    platform: { type: 'string' },
    order_number: { type: 'string' },
    date: { type: 'string' },
    time: { type: 'string' },
    customer_name: { type: 'string' },
    customer_address: { type: 'string' },
    courier: { type: 'string' },
    payment_method: { type: 'string' },
    status: { type: 'string', enum: ['LUNAS', 'COD', 'SELESAI', 'PROSES'] },
    detail_rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['label', 'value'],
      },
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          qty: { type: 'number' },
          price: { type: 'integer' },
        },
        required: ['name', 'qty', 'price'],
      },
    },
    bill_amount: { type: 'integer' },
    admin_fee: { type: 'integer' },
    shipping_fee: { type: 'integer' },
    discount: { type: 'integer' },
    total_amount: { type: 'integer' },
  },
  required: ['kind', 'platform', 'total_amount'],
};

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = (req.headers.get('origin') ?? '').trim();
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && ALLOWED_WEB_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonLoose(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const parsed = JSON.parse(unfenced);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Model tidak mengembalikan objek JSON valid.');
  }
  return parsed as Record<string, unknown>;
}

function extractTextFromInteraction(data: {
  output_text?: string;
  steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
}): string {
  if (data.output_text?.trim()) return data.output_text;
  if (Array.isArray(data.steps)) {
    for (let i = data.steps.length - 1; i >= 0; i--) {
      const step = data.steps[i];
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        const txt = step.content
          .filter((c) => c.type === 'text' && c.text)
          .map((c) => c.text)
          .join('\n')
          .trim();
        if (txt) return txt;
      }
    }
  }
  throw new Error('Respon Gemini interactions tidak berisi teks JSON.');
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function callGeminiInteraction(params: {
  model: string;
  thinkingLevel: 'minimal' | 'low';
  label: string;
  timeoutMs: number;
  base64: string;
  mimeType: string;
  prompt: string;
  schema: Record<string, unknown>;
}): Promise<{ parsed: Record<string, unknown>; engine: 'gemini'; engineLabel: string }> {
  const res = await fetchWithTimeout(
    'https://generativelanguage.googleapis.com/v1beta/interactions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': GEMINI_API_KEY,
        'Api-Revision': '2026-05-20',
      },
      body: JSON.stringify({
        model: params.model,
        input: [
          { type: 'image', data: params.base64, mime_type: params.mimeType },
          { type: 'text', text: params.prompt },
        ],
        generation_config: {
          thinking_level: params.thinkingLevel,
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: params.schema,
        },
      }),
    },
    params.timeoutMs
  );
  if (!res.ok) {
    const errBody = await res.text();
    throw new HttpError(res.status, `${params.model} (${res.status}): ${errBody.slice(0, 220)}`);
  }
  const json = await res.json();
  return {
    parsed: parseJsonLoose(extractTextFromInteraction(json)),
    engine: 'gemini',
    engineLabel: params.label,
  };
}

async function callGemini(
  base64: string,
  mimeType: string,
  prompt: string,
  schema: Record<string, unknown>
): Promise<{ parsed: Record<string, unknown>; engine: 'gemini'; engineLabel: string }> {
  // 1a) Fast primary: gemini-3.5-flash-lite with thinking_level="minimal" (near-off thinking, ~1-3s)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await callGeminiInteraction({
        model: 'gemini-3.5-flash-lite',
        thinkingLevel: 'minimal',
        label: 'Gemini AI (3.5-flash-lite)',
        timeoutMs: 12_000,
        base64,
        mimeType,
        prompt,
        schema,
      });
    } catch (err) {
      if (attempt === 0 && err instanceof HttpError && (err.status === 503 || err.status === 429)) {
        console.warn(`gemini-3.5-flash-lite ${err.status}, retrying once...`);
        await sleep(500);
        continue;
      }
      console.error('gemini-3.5-flash-lite failed:', err instanceof Error ? err.message : err);
      break;
    }
  }

  // 1b) Fast fallback: gemini-4-carbon with thinking_level="low"
  return await callGeminiInteraction({
    model: 'gemini-4-carbon',
    thinkingLevel: 'low',
    label: 'Gemini AI (4-carbon)',
    timeoutMs: 15_000,
    base64,
    mimeType,
    prompt,
    schema,
  });
}

async function callAriaDeepSeek(
  base64: string,
  mimeType: string,
  prompt: string,
  schema: Record<string, unknown>
): Promise<{ parsed: Record<string, unknown>; engine: 'deepseek'; engineLabel: string }> {
  let lastErr: unknown = new Error('Tidak ada model DeepSeek yang merespon.');

  for (const model of DEEPSEEK_VISION_MODELS.slice(0, 2)) {
    try {
      const res = await fetchWithTimeout(
        `${ARIA_ROUTER_BASE_URL}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ARIA_ROUTER_API_KEY}`,
          },
          body: JSON.stringify({
            model,
            reasoning_effort: 'low',
            max_tokens: 1200,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content:
                  'Kamu adalah ekstraktor data struk Indonesia yang akurat. Balas HANYA satu objek JSON valid tanpa markdown atau penjelasan tambahan.',
              },
              {
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: `${prompt}\n\nIkuti struktur JSON ini (semua nominal Rupiah bilangan bulat):\n${JSON.stringify(schema)}`,
                  },
                  {
                    type: 'image_url',
                    image_url: { url: `data:${mimeType};base64,${base64}` },
                  },
                ],
              },
            ],
          }),
        },
        15_000
      );

      if (!res.ok) {
        const errBody = await res.text();
        lastErr = new HttpError(res.status, `${model} (${res.status}): ${errBody.slice(0, 220)}`);
        console.error(`Aria Router ${model} failed:`, lastErr);
        // Stop immediately on auth / credit exhaustion
        if (res.status === 401 || res.status === 402) throw lastErr;
        continue;
      }

      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      };
      const rawContent = json.choices?.[0]?.message?.content;
      const contentStr = Array.isArray(rawContent)
        ? rawContent.map((p) => p.text ?? '').join('\n')
        : String(rawContent ?? '');
      if (!contentStr.trim()) {
        throw new Error(`${model} mengembalikan konten kosong.`);
      }
      return {
        parsed: parseJsonLoose(contentStr),
        engine: 'deepseek',
        engineLabel: `DeepSeek AI (${model})`,
      };
    } catch (err) {
      lastErr = err;
      if (err instanceof HttpError && (err.status === 401 || err.status === 402)) {
        throw err;
      }
      console.error(`Aria Router ${model} exception:`, err instanceof Error ? err.message : err);
    }
  }

  throw lastErr;
}

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  // Authenticate caller (fail-closed)
  const authHeader = req.headers.get('authorization') ?? '';
  const jwt = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  if (!jwt || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (req.method === 'GET') {
    return new Response(
      JSON.stringify({
        ok: true,
        geminiApiKey: Boolean(GEMINI_API_KEY),
        ariaRouterApiKey: Boolean(ARIA_ROUTER_API_KEY),
        ariaRouterModel: ARIA_ROUTER_MODEL || 'deepseek-flash',
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      }
    );
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  let body: {
    mode?: string;
    base64?: string;
    mimeType?: string;
    categoryList?: string;
  };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Body JSON tidak valid.' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const mode = body.mode === 'thermal' ? 'thermal' : 'expense';
  const mimeType = String(body.mimeType ?? '').trim().toLowerCase();
  const base64 = String(body.base64 ?? '').replace(/^data:[^;]+;base64,/i, '').trim();

  if (!ALLOWED_MIMES.has(mimeType)) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Format gambar harus PNG, JPG, atau WebP.' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
  if (!base64 || base64.length > MAX_BASE64_LENGTH) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Ukuran gambar terlalu besar atau kosong (maks ~6 MB).' }),
      { status: 413, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  if (!GEMINI_API_KEY && !ARIA_ROUTER_API_KEY) {
    return new Response(
      JSON.stringify({
        ok: false,
        fallbackToLocalOcr: true,
        error: 'Belum ada secret AI (GEMINI_API_KEY / ARIA_ROUTER_API_KEY) di Supabase.',
      }),
      { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const safeCategoryList = String(body.categoryList ?? '').slice(0, 1500);
  const prompt =
    mode === 'thermal'
      ? 'Ekstrak screenshot tagihan/struk (PLN, PDAM, AETRA, BPJS, Internet, atau pesanan Shopee/Tokopedia) untuk cetak thermal. Hapus informasi duplikat (misal Total Tagihan muncul dua kali, Tagihan diulang di Deskripsi, atau tombol SALIN). Untuk tagihan PPOB set kind="bill", masukkan field unik ke detail_rows (IDPEL/No. Pelanggan, Nama, Periode/BL/TH), taruh tagihan pokok di bill_amount, biaya admin di admin_fee. Semua nominal Rupiah bilangan bulat.'
      : `Baca screenshot struk / bukti transfer Indonesia ini secara akurat. Ekstrak merchant, total_amount (total akhir pembayaran dalam Rupiah bulat), date (YYYY-MM-DD jika terbaca, kosong jika tidak), time (HH:mm jika terbaca, kosong jika tidak), transaction_type ("expense" untuk belanja/bayar, "income" untuk transfer masuk), payment_method, items (jika ada, price = total harga baris bulat), category_hint, dan summary_note 1 baris. Kategori tersedia: ${safeCategoryList}.`;

  const schema = mode === 'thermal' ? THERMAL_SCHEMA : EXPENSE_SCHEMA;
  const errors: string[] = [];
  const startedAt = Date.now();

  // 1) Try Gemini AI first (fast flash-lite minimal -> carbon low)
  if (GEMINI_API_KEY) {
    try {
      const result = await callGemini(base64, mimeType, prompt, schema);
      console.log(`receipt-ai ok mode=${mode} engine=${result.engineLabel} ms=${Date.now() - startedAt} b64=${base64.length}`);
      return new Response(
        JSON.stringify({ ok: true, mode, engine: result.engine, engineLabel: result.engineLabel, data: result.parsed }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`Gemini: ${msg}`);
      console.error('Gemini failed, falling back to Aria DeepSeek:', msg);
    }
  }

  // 2) Fallback: DeepSeek via Aria Router (vision-capable models only)
  if (ARIA_ROUTER_API_KEY) {
    try {
      const result = await callAriaDeepSeek(base64, mimeType, prompt, schema);
      console.log(`receipt-ai ok mode=${mode} engine=${result.engineLabel} ms=${Date.now() - startedAt} b64=${base64.length}`);
      return new Response(
        JSON.stringify({ ok: true, mode, engine: result.engine, engineLabel: result.engineLabel, data: result.parsed }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`DeepSeek: ${msg}`);
      console.error('Aria DeepSeek failed:', msg);
    }
  }

  return new Response(
    JSON.stringify({
      ok: false,
      fallbackToLocalOcr: true,
      error: errors.join(' | ').slice(0, 300),
    }),
    { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
});
