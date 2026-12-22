// Cloudflare Worker alternative for DompetKu Telegram Bot + Photo/PDF Receipt Reader (Gemini Interactions API)
// Deploy: npx wrangler deploy (inside cloudflare-worker/)
// Set secrets:
//   wrangler secret put TELEGRAM_BOT_TOKEN
//   wrangler secret put TELEGRAM_WEBHOOK_SECRET
//   wrangler secret put GEMINI_API_KEY
//   wrangler secret put SUPABASE_URL
//   wrangler secret put SUPABASE_SERVICE_ROLE_KEY

export interface Env {
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  ALLOWED_TELEGRAM_CHAT_IDS?: string;
  GEMINI_API_KEY: string;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

function escHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

const RECEIPT_SCHEMA = {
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
        },
        required: ['name', 'qty', 'price'],
      },
    },
    summary_note: { type: 'string' },
  },
  required: ['merchant', 'total_amount', 'transaction_type', 'summary_note'],
};

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function sendTelegram(env: Env, chatId: number, text: string) {
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
  });
}

async function supabaseRest(env: Env, path: string, method = 'GET', body?: unknown) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'POST') {
      return new Response('DompetKu Cloudflare Telegram Worker Ready');
    }

    if (!env.TELEGRAM_WEBHOOK_SECRET) {
      return new Response('Webhook secret not configured', { status: 500 });
    }
    const provided = request.headers.get('x-telegram-bot-api-secret-token') ?? '';
    if (!timingSafeEqualStr(provided, env.TELEGRAM_WEBHOOK_SECRET)) {
      return new Response('Unauthorized', { status: 401 });
    }

    const update = (await request.json()) as { message?: Record<string, unknown> };
    const msg = update.message as {
      chat?: { id: number };
      text?: string;
      caption?: string;
      photo?: Array<{ file_id: string }>;
      document?: { file_id: string; mime_type?: string; file_name?: string };
    };
    if (!msg?.chat?.id) return new Response('ok');

    const chatId = msg.chat.id;
    const allowedSet = new Set(
      (env.ALLOWED_TELEGRAM_CHAT_IDS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^-?\d+$/.test(s))
    );
    if (allowedSet.size > 0 && !allowedSet.has(String(chatId))) {
      return new Response('ok');
    }
    const text = (msg.text ?? msg.caption ?? '').trim();

    if (text.startsWith('/link ')) {
      const userId = text.replace('/link ', '').trim();
      if (!/^[0-9a-f-]{32,36}$/i.test(userId)) {
        await sendTelegram(env, chatId, '❌ Format UUID tidak valid.');
        return new Response('ok');
      }
      const existing = (await supabaseRest(
        env,
        `telegram_links?user_id=eq.${encodeURIComponent(userId)}&select=telegram_chat_id`
      )) as Array<{ telegram_chat_id: number }>;
      const otherLinked = Array.isArray(existing) && existing.some((r) => Number(r.telegram_chat_id) !== chatId);
      if (otherLinked && !allowedSet.has(String(chatId))) {
        await sendTelegram(env, chatId, '⛔ Akun ini sudah tertaut ke Chat ID lain.');
        return new Response('ok');
      }
      await supabaseRest(env, 'telegram_links', 'POST', { telegram_chat_id: chatId, user_id: userId });
      await sendTelegram(env, chatId, `✅ Chat ID <code>${chatId}</code> tertaut ke DompetKu!`);
      return new Response('ok');
    }

    const links = (await supabaseRest(
      env,
      `telegram_links?telegram_chat_id=eq.${chatId}&select=user_id`
    )) as Array<{ user_id: string }>;
    const userId = links?.[0]?.user_id;
    if (!userId) {
      await sendTelegram(env, chatId, `Tautkan akun dulu: <code>/link UUID_USER_ANDA</code> (Chat ID: ${chatId})`);
      return new Response('ok');
    }

    const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
    const doc = msg.document;
    const isSupportedDoc =
      Boolean(doc?.file_id) &&
      Boolean(doc?.mime_type?.startsWith('image/') || doc?.mime_type === 'application/pdf');

    if (hasPhoto || isSupportedDoc) {
      const fileId = hasPhoto ? msg.photo![msg.photo!.length - 1].file_id : doc!.file_id;
      const mimeType = hasPhoto ? 'image/jpeg' : doc!.mime_type!;
      const fileMeta = (await (
        await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${fileId}`)
      ).json()) as { result?: { file_path: string } };

      const fileBuf = await (
        await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${fileMeta.result?.file_path}`)
      ).arrayBuffer();

      const mediaPart =
        mimeType === 'application/pdf'
          ? { type: 'document', data: toBase64(fileBuf), mime_type: 'application/pdf' }
          : { type: 'image', data: toBase64(fileBuf), mime_type: mimeType };

      const gemRes = (await (
        await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': env.GEMINI_API_KEY,
            'Api-Revision': '2026-05-20',
          },
          body: JSON.stringify({
            model: 'gemini-4-hydrogen',
            input: [
              mediaPart,
              { type: 'text', text: `Baca struk ini & ekstrak nominal IDR bulat. Caption: "${text}"` },
            ],
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: RECEIPT_SCHEMA,
            },
          }),
        })
      ).json()) as {
        output_text?: string;
        steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
      };

      const rawText =
        gemRes.output_text ??
        gemRes.steps
          ?.findLast((s) => s.type === 'model_output')
          ?.content?.find((c) => c.type === 'text')?.text ??
        '{}';
      const parsed = JSON.parse(rawText);

      const wallets = (await supabaseRest(
        env,
        `wallets?user_id=eq.${userId}&archived=eq.false`
      )) as Array<{ id: string; name: string; balance: number; kind: string }>;
      const w = wallets[0];

      if (w && Number(parsed.total_amount) > 0) {
        const amount = Math.round(Number(parsed.total_amount));
        await supabaseRest(env, 'transactions', 'POST', {
          id: `tx_cf_${Date.now()}`,
          user_id: userId,
          type: parsed.transaction_type === 'income' ? 'income' : 'expense',
          amount,
          wallet_id: w.id,
          tx_date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.date ?? '')
            ? parsed.date
            : new Date().toISOString().slice(0, 10),
          tx_time: new Date().toISOString().slice(11, 16),
          note: parsed.summary_note || `Struk ${parsed.merchant}`,
          merchant: parsed.merchant,
          items: parsed.items ?? [],
          source: 'receipt',
        });

        await sendTelegram(
          env,
          chatId,
          `✅ Struk <b>${escHtml(String(parsed.merchant ?? 'Struk'))}</b> sebesar <b>Rp ${amount.toLocaleString('id-ID')}</b> berhasil disimpan ke ${escHtml(w.name)}!`
        );
      }
      return new Response('ok');
    }

    await sendTelegram(
      env,
      chatId,
      `Kirim foto/PDF struk atau gunakan format <code>-25000 makan bca</code>.`
    );
    return new Response('ok');
  },
};
