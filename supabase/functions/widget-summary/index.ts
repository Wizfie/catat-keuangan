// Supabase Edge Function: iOS Widget Summary (GET) & Apple Shortcuts Catat Cepat (POST)
// Deploy: supabase functions deploy widget-summary --no-verify-jwt
// Required Secrets:
//   WIDGET_TOKEN       -> token rahasia buatan Anda sendiri (misal: acak 32 karakter)
//   WIDGET_USER_ID     -> UUID user Supabase Anda (auth.users.id)
//   SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY (otomatis tersedia di Supabase)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const WIDGET_TOKEN = Deno.env.get('WIDGET_TOKEN') ?? '';
const WIDGET_USER_ID = Deno.env.get('WIDGET_USER_ID') ?? '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-widget-token',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

function toDateStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function getWibNow(): Date {
  // WIB = UTC+7
  const now = new Date();
  return new Date(now.getTime() + 7 * 60 * 60 * 1000);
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  const token = req.headers.get('x-widget-token') ?? '';

  if (!WIDGET_TOKEN || !timingSafeEqualStr(token, WIDGET_TOKEN)) {
    return new Response(JSON.stringify({ error: 'Unauthorized widget token' }), {
      status: 401,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  if (!WIDGET_USER_ID) {
    return new Response(JSON.stringify({ error: 'WIDGET_USER_ID belum disetel' }), {
      status: 500,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  // POST: Catat cepat langsung dari Apple Shortcuts (iOS Back Tap / Action Button / Lock Screen)
  if (req.method === 'POST') {
    try {
      const body = (await req.json()) as {
        amount?: number | string;
        note?: string;
        wallet?: string;
        type?: 'expense' | 'income';
      };
      const amount = Math.round(Number(String(body.amount ?? 0).replace(/[^0-9]/g, '')) || 0);
      if (amount <= 0 || amount > 10_000_000_000) {
        return new Response(JSON.stringify({ error: 'Nominal tidak valid' }), {
          status: 400,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const txType = body.type === 'income' ? 'income' : 'expense';
      const note = (body.note ?? '').trim() || 'Catat cepat iOS';
      const walletHint = (body.wallet ?? '').toLowerCase();

      const [{ data: wallets }, { data: categories }] = await Promise.all([
        supabase.from('wallets').select('*').eq('user_id', WIDGET_USER_ID).eq('archived', false),
        supabase.from('categories').select('*').eq('user_id', WIDGET_USER_ID).eq('type', txType),
      ]);

      const walletList = wallets ?? [];
      const wallet =
        walletList.find((w) => walletHint && w.name.toLowerCase().includes(walletHint)) ??
        walletList.find((w) => w.kind === 'asset') ??
        walletList[0];

      if (!wallet) {
        return new Response(JSON.stringify({ error: 'Belum ada dompet di Supabase' }), {
          status: 400,
          headers: { ...CORS, 'Content-Type': 'application/json' },
        });
      }

      const lowerNote = note.toLowerCase();
      const cat =
        (categories ?? []).find((c) => lowerNote.includes(c.name.toLowerCase().split(' ')[0])) ??
        categories?.[0];

      const wib = getWibNow();
      const txDate = toDateStr(wib);
      const txTime = wib.toISOString().slice(11, 16);

      const { error: insErr } = await supabase.from('transactions').insert({
        id: `tx_ios_${Date.now()}`,
        user_id: WIDGET_USER_ID,
        type: txType,
        amount,
        wallet_id: wallet.id,
        category_id: cat?.id ?? null,
        tx_date: txDate,
        tx_time: txTime,
        note,
        source: 'web',
      });
      if (insErr) throw new Error(insErr.message);

      const nextBalance =
        txType === 'expense'
          ? wallet.kind === 'liability'
            ? Number(wallet.balance) + amount
            : Number(wallet.balance) - amount
          : wallet.kind === 'liability'
            ? Number(wallet.balance) - amount
            : Number(wallet.balance) + amount;

      const finalBalance =
        wallet.kind === 'liability' ? Math.max(0, Math.round(nextBalance)) : Math.round(nextBalance);

      const { error: updErr } = await supabase
        .from('wallets')
        .update({ balance: finalBalance, updated_at: new Date().toISOString() })
        .eq('id', wallet.id)
        .eq('user_id', WIDGET_USER_ID);
      if (updErr) throw new Error(updErr.message);

      return new Response(
        JSON.stringify({
          ok: true,
          message: `Tercatat Rp ${amount.toLocaleString('id-ID')} (${wallet.name})`,
        }),
        { headers: { ...CORS, 'Content-Type': 'application/json' } }
      );
    } catch (err) {
      return new Response(
        JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
        { status: 500, headers: { ...CORS, 'Content-Type': 'application/json' } }
      );
    }
  }

  // GET: Monitor Pengeluaran Minggu Ini (Senin–Minggu) untuk iOS Scriptable Widget
  const wib = getWibNow();
  const today = new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate()));
  const dow = today.getUTCDay();
  const diffToMon = dow === 0 ? -6 : 1 - dow;

  const monday = new Date(today);
  monday.setUTCDate(today.getUTCDate() + diffToMon);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  const prevMonday = new Date(monday);
  prevMonday.setUTCDate(monday.getUTCDate() - 7);
  const prevSunday = new Date(monday);
  prevSunday.setUTCDate(monday.getUTCDate() - 1);

  const weekStart = toDateStr(monday);
  const weekEnd = toDateStr(sunday);
  const prevStart = toDateStr(prevMonday);
  const prevEnd = toDateStr(prevSunday);
  const todayStr = toDateStr(today);

  const { data: txs, error } = await supabase
    .from('transactions')
    .select('amount, tx_date, type, category_id')
    .eq('user_id', WIDGET_USER_ID)
    .eq('type', 'expense')
    .gte('tx_date', prevStart)
    .lte('tx_date', weekEnd);

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }

  const dayLabels = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
  const dailyMap = new Map<string, number>();
  const dailyDates: string[] = [];

  for (let i = 0; i < 7; i++) {
    const cur = new Date(monday);
    cur.setUTCDate(monday.getUTCDate() + i);
    const iso = toDateStr(cur);
    dailyDates.push(iso);
    dailyMap.set(iso, 0);
  }

  let thisWeekTotal = 0;
  let lastWeekTotal = 0;
  let txCount = 0;

  for (const t of txs ?? []) {
    const amt = Number(t.amount) || 0;
    if (t.tx_date >= weekStart && t.tx_date <= weekEnd) {
      thisWeekTotal += amt;
      txCount++;
      dailyMap.set(t.tx_date, (dailyMap.get(t.tx_date) ?? 0) + amt);
    } else if (t.tx_date >= prevStart && t.tx_date <= prevEnd) {
      lastWeekTotal += amt;
    }
  }

  const deltaPercent =
    lastWeekTotal > 0 ? Math.round(((thisWeekTotal - lastWeekTotal) / lastWeekTotal) * 100) : null;

  return new Response(
    JSON.stringify({
      weekStart,
      weekEnd,
      thisWeekTotal,
      lastWeekTotal,
      deltaPercent,
      txCount,
      updatedAt: new Date().toISOString(),
      daily: dailyDates.map((date, i) => ({
        day: dayLabels[i],
        date,
        amount: dailyMap.get(date) ?? 0,
        isToday: date === todayStr,
      })),
    }),
    {
      headers: {
        ...CORS,
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    }
  );
});
