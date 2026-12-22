// Supabase Edge Function: Telegram Bot Webhook + Receipt Image/PDF Reader (Gemini Interactions API)
// Deploy: supabase functions deploy telegram-bot --no-verify-jwt
// Required Secrets:
//   TELEGRAM_BOT_TOKEN
//   TELEGRAM_WEBHOOK_SECRET (optional but recommended)
//   GEMINI_API_KEY (for reading receipt photos & PDF files via gemini-4-hydrogen)
//   SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY (auto-provided in Supabase Edge Functions)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const TELEGRAM_BOT_TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
const TELEGRAM_WEBHOOK_SECRET = Deno.env.get('TELEGRAM_WEBHOOK_SECRET') ?? '';
const GEMINI_API_KEY = Deno.env.get('GEMINI_API_KEY') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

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

function formatIDR(val: number): string {
  return `Rp ${Math.round(val).toLocaleString('id-ID')}`;
}

async function sendTelegram(chatId: number, text: string) {
  await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
  });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function downloadTelegramFile(fileId: string): Promise<{ base64: string; filePath: string }> {
  const metaRes = await fetch(
    `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`
  );
  const meta = (await metaRes.json()) as { ok: boolean; result?: { file_path: string } };
  if (!meta.ok || !meta.result?.file_path) {
    throw new Error('Gagal mengambil metadata file dari Telegram.');
  }
  const filePath = meta.result.file_path;
  const binRes = await fetch(`https://api.telegram.org/file/bot${TELEGRAM_BOT_TOKEN}/${filePath}`);
  if (!binRes.ok) throw new Error('Gagal mengunduh file struk dari Telegram.');
  const buf = await binRes.arrayBuffer();
  return { base64: arrayBufferToBase64(buf), filePath };
}

async function extractReceiptWithGemini(
  base64: string,
  mimeType: string,
  categoryNames: string[],
  caption = ''
) {
  if (!GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi di server Edge Function.');
  }

  const isPdf = mimeType === 'application/pdf';
  const mediaPart = isPdf
    ? { type: 'document', data: base64, mime_type: 'application/pdf' }
    : { type: 'image', data: base64, mime_type: mimeType };

  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': GEMINI_API_KEY,
      'Api-Revision': '2026-05-20',
    },
    body: JSON.stringify({
      model: 'gemini-4-hydrogen',
      input: [
        mediaPart,
        {
          type: 'text',
          text:
            `Ekstrak data struk/bukti pembayaran ini dalam Rupiah bulat. ` +
            `Caption pengguna: "${caption}". ` +
            `Kategori tersedia: ${categoryNames.join(', ')}.`,
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: RECEIPT_SCHEMA,
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`Gemini Interactions API error (${res.status}): ${await res.text()}`);
  }

  const data = (await res.json()) as {
    output_text?: string;
    steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  };

  let rawJson = data.output_text ?? '';
  if (!rawJson && Array.isArray(data.steps)) {
    for (let i = data.steps.length - 1; i >= 0; i--) {
      const step = data.steps[i];
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        rawJson = step.content
          .filter((c) => c.type === 'text' && c.text)
          .map((c) => c.text)
          .join('\n');
        if (rawJson) break;
      }
    }
  }
  return JSON.parse(rawJson);
}

function parseSimpleAmount(expr: string): number {
  let clean = expr.toLowerCase().trim().replace(/,/g, '.');
  clean = clean.replace(/(\d+(?:\.\d+)?)(jt|juta)/g, (_, n) => String(Number(n) * 1_000_000));
  clean = clean.replace(/(\d+(?:\.\d+)?)(k|rb|ribu)/g, (_, n) => String(Number(n) * 1_000));
  // Safe additive expression fallback (a+b-c)
  const parts = clean.match(/[+-]?\d+(?:\.\d+)?/g);
  if (!parts) return 0;
  return Math.round(parts.reduce((acc, p) => acc + Number(p), 0));
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('DompetKu Telegram Bot Webhook OK', { status: 200 });
  }

  if (TELEGRAM_WEBHOOK_SECRET) {
    const token = req.headers.get('x-telegram-bot-api-secret-token');
    if (token !== TELEGRAM_WEBHOOK_SECRET) {
      return new Response('Unauthorized', { status: 401 });
    }
  }

  const update = await req.json();
  const msg = update?.message;
  if (!msg?.chat?.id) return new Response('ok');

  const chatId: number = msg.chat.id;
  const text: string = (msg.text ?? msg.caption ?? '').trim();

  // Command: /link <supabase-user-uuid>
  if (text.startsWith('/link ')) {
    const userId = text.replace('/link ', '').trim();
    const { error } = await supabase.from('telegram_links').upsert({
      telegram_chat_id: chatId,
      user_id: userId,
      username: msg.from?.username ?? null,
    });
    await sendTelegram(
      chatId,
      error
        ? `❌ Gagal menautkan akun: ${error.message}`
        : `✅ Chat ID <code>${chatId}</code> berhasil ditautkan ke akun DompetKu!\nSekarang Anda bisa catat transaksi lewat chat atau kirim <b>Foto / File PDF Struk</b>.`
    );
    return new Response('ok');
  }

  // Lookup linked user
  const { data: linkRow } = await supabase
    .from('telegram_links')
    .select('user_id')
    .eq('telegram_chat_id', chatId)
    .maybeSingle();

  if (!linkRow?.user_id) {
    await sendTelegram(
      chatId,
      `👋 Halo! Chat ID Anda: <code>${chatId}</code>\nTautkan dulu ke akun Supabase Anda dengan perintah:\n<code>/link UUID_USER_ANDA</code>`
    );
    return new Response('ok');
  }

  const userId: string = linkRow.user_id;
  const [{ data: wallets }, { data: categories }, { data: budgets }] = await Promise.all([
    supabase.from('wallets').select('*').eq('user_id', userId).eq('archived', false),
    supabase.from('categories').select('*').eq('user_id', userId),
    supabase.from('budgets').select('*').eq('user_id', userId),
  ]);

  const walletList = wallets ?? [];
  const catList = categories ?? [];
  const today = new Date().toISOString().slice(0, 10);
  const monthKey = today.slice(0, 7);
  const nowTime = new Date().toISOString().slice(11, 16);

  // 1) PHOTO or DOCUMENT (Image / PDF Receipt Reader!)
  const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
  const doc = msg.document as { file_id?: string; mime_type?: string; file_name?: string } | undefined;
  const supportedDoc =
    doc?.file_id &&
    doc.mime_type &&
    (doc.mime_type.startsWith('image/') || doc.mime_type === 'application/pdf');

  if (hasPhoto || supportedDoc) {
    try {
      await sendTelegram(chatId, '🔍 Membaca struk dengan AI Gemini...');
      const fileId = hasPhoto ? msg.photo[msg.photo.length - 1].file_id : doc!.file_id!;
      const mimeType = hasPhoto ? 'image/jpeg' : doc!.mime_type!;
      const fileName = hasPhoto ? `struk-${Date.now()}.jpg` : (doc!.file_name ?? 'struk.pdf');

      const { base64 } = await downloadTelegramFile(fileId);
      const parsed = await extractReceiptWithGemini(
        base64,
        mimeType,
        catList.map((c) => c.name),
        text
      );

      const amount = Math.max(0, Math.round(Number(parsed.total_amount) || 0));
      if (amount <= 0) {
        await sendTelegram(chatId, '❌ Total nominal tidak terbaca dari struk. Coba foto lebih jelas.');
        return new Response('ok');
      }

      const txType = parsed.transaction_type === 'income' ? 'income' : 'expense';
      const hint = `${text} ${parsed.payment_method ?? ''}`.toLowerCase();
      const matchedWallet =
        walletList.find((w) => hint.includes(w.name.toLowerCase())) ??
        walletList.find((w) => w.kind === 'asset') ??
        walletList[0];

      const catHint = `${parsed.category_hint ?? ''} ${parsed.merchant ?? ''}`.toLowerCase();
      const matchedCat =
        catList.find((c) => c.type === txType && catHint.includes(c.name.toLowerCase().split(' ')[0])) ??
        catList.find((c) => c.type === txType);

      const txId = `tx_tg_${Date.now()}`;
      const txDate = /^\d{4}-\d{2}-\d{2}$/.test(parsed.date ?? '') ? parsed.date : today;
      const txTime = /^\d{2}:\d{2}$/.test(parsed.time ?? '') ? parsed.time : nowTime;

      await supabase.from('transactions').insert({
        id: txId,
        user_id: userId,
        type: txType,
        amount,
        wallet_id: matchedWallet.id,
        category_id: matchedCat?.id ?? null,
        tx_date: txDate,
        tx_time: txTime,
        note: parsed.summary_note || `Struk ${parsed.merchant}`,
        merchant: parsed.merchant,
        items: parsed.items ?? [],
        source: 'receipt',
        receipt_meta: { fileName, mimeType },
      });

      // Update wallet balance
      const nextBalance =
        txType === 'expense'
          ? matchedWallet.kind === 'liability'
            ? Number(matchedWallet.balance) + amount
            : Number(matchedWallet.balance) - amount
          : Number(matchedWallet.balance) + amount;
      await supabase.from('wallets').update({ balance: Math.max(0, nextBalance) }).eq('id', matchedWallet.id);

      // Check budget limit alert
      let budgetAlert = '';
      if (txType === 'expense' && matchedCat && budgets?.length) {
        const { data: monthTxs } = await supabase
          .from('transactions')
          .select('amount, category_id')
          .eq('user_id', userId)
          .eq('type', 'expense')
          .like('tx_date', `${monthKey}%`);

        for (const b of budgets) {
          if (b.category_id !== 'ALL' && b.category_id !== matchedCat.id) continue;
          const spent = (monthTxs ?? [])
            .filter((t) => b.category_id === 'ALL' || t.category_id === b.category_id)
            .reduce((s, t) => s + Number(t.amount), 0);
          const pct = Math.round((spent / Number(b.limit_amount)) * 100);
          if (pct >= 100) {
            budgetAlert += `\n\n🚨 <b>MELAMPAUI BATAS BUDGET!</b>\nKategori ${matchedCat.name}: ${formatIDR(spent)} / ${formatIDR(b.limit_amount)} (${pct}%)`;
          } else if (pct >= Number(b.alert_threshold)) {
            budgetAlert += `\n\n⚠️ <b>Mendekati batas budget:</b> ${pct}% terpakai.`;
          }
        }
      }

      const itemsLines = Array.isArray(parsed.items) && parsed.items.length
        ? `\n\n🧾 <b>Rincian Item:</b>\n${parsed.items
            .slice(0, 10)
            .map((i: { qty: number; name: string; price: number }) => `• ${i.qty}× ${i.name} — ${formatIDR(i.price)}`)
            .join('\n')}`
        : '';

      await sendTelegram(
        chatId,
        `✅ <b>Struk Berhasil Dicatat!</b>\n` +
          `🏪 Merchant: <b>${parsed.merchant}</b>\n` +
          `💰 Total: <b>${formatIDR(amount)}</b>\n` +
          `💳 Dompet: ${matchedWallet.name}\n` +
          `🏷️ Kategori: ${matchedCat?.name ?? '-'}\n` +
          `📅 Tanggal: ${txDate} ${txTime}` +
          itemsLines +
          budgetAlert
      );
    } catch (err) {
      await sendTelegram(
        chatId,
        `❌ Gagal membaca struk: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    return new Response('ok');
  }

  // 2) TEXT COMMANDS
  if (text.startsWith('/saldo')) {
    const lines = walletList.map(
      (w) => `• ${w.name}: ${w.kind === 'liability' ? '-' : ''}${formatIDR(Number(w.balance))}`
    );
    await sendTelegram(chatId, `💼 <b>Saldo Multi Dompet</b>\n${lines.join('\n')}`);
    return new Response('ok');
  }

  if (text.startsWith('/networth')) {
    const assets = walletList.filter((w) => w.kind === 'asset').reduce((s, w) => s + Number(w.balance), 0);
    const liab = walletList.filter((w) => w.kind === 'liability').reduce((s, w) => s + Number(w.balance), 0);
    await sendTelegram(
      chatId,
      `📊 <b>Net Worth Anda</b>\n• Total Aset: ${formatIDR(assets)}\n• Total Liabilitas: -${formatIDR(liab)}\n• <b>Net Worth: ${formatIDR(assets - liab)}</b>`
    );
    return new Response('ok');
  }

  // 3) QUICK TEXT ENTRY: -25000 kopi #gopay / +5jt gaji bca
  if (text.startsWith('-') || text.startsWith('+')) {
    const txType = text.startsWith('+') ? 'income' : 'expense';
    const body = text.slice(1).trim();
    const [amountExpr, ...restParts] = body.split(/\s+/);
    const amount = parseSimpleAmount(amountExpr);
    const note = restParts.join(' ').trim() || 'Transaksi via Telegram';

    if (amount <= 0) {
      await sendTelegram(chatId, '❌ Format nominal tidak valid. Contoh: <code>-25000 kopi bca</code>');
      return new Response('ok');
    }

    const lower = note.toLowerCase();
    const matchedWallet =
      walletList.find((w) => lower.includes(w.name.toLowerCase())) ??
      walletList.find((w) => w.kind === 'asset') ??
      walletList[0];
    const matchedCat =
      catList.find((c) => c.type === txType && lower.includes(c.name.toLowerCase().split(' ')[0])) ??
      catList.find((c) => c.type === txType);

    await supabase.from('transactions').insert({
      id: `tx_tg_${Date.now()}`,
      user_id: userId,
      type: txType,
      amount,
      wallet_id: matchedWallet.id,
      category_id: matchedCat?.id ?? null,
      tx_date: today,
      tx_time: nowTime,
      note,
      source: 'telegram',
    });

    const nextBalance =
      txType === 'expense'
        ? matchedWallet.kind === 'liability'
          ? Number(matchedWallet.balance) + amount
          : Number(matchedWallet.balance) - amount
        : Number(matchedWallet.balance) + amount;
    await supabase.from('wallets').update({ balance: Math.max(0, nextBalance) }).eq('id', matchedWallet.id);

    await sendTelegram(
      chatId,
      `✅ <b>Tercatat!</b>\n${txType === 'expense' ? '📉 Pengeluaran' : '📈 Pemasukan'}: <b>${formatIDR(amount)}</b>\n💳 ${matchedWallet.name} • 🏷️ ${matchedCat?.name ?? '-'}\n📝 ${note}`
    );
    return new Response('ok');
  }

  await sendTelegram(
    chatId,
    `🤖 <b>DompetKu Bot</b>\n` +
      `• Catat cepat: <code>-25000 kopi gopay</code> atau <code>+5jt gaji bca</code>\n` +
      `• Cek saldo: /saldo • /networth\n` +
      `• <b>Scan Struk:</b> Kirim langsung foto struk (JPG/PNG) atau dokumen PDF struk ke chat ini!`
  );
  return new Response('ok');
});
