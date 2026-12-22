import {
  Bot,
  Camera,
  Check,
  CloudDownload,
  CloudUpload,
  Copy,
  Loader2,
  Send,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { InfoTooltip } from '../components/InfoTooltip';
import {
  pullStateFromSupabase,
  pushStateToSupabase,
  sendTelegramDirectMessage,
} from '../services/supabaseSync';
import { useFinanceStore } from '../store/useFinanceStore';
import {
  computeBudgetStatuses,
  computeMonthlySummary,
  computeNetWorth,
  computeWeeklySpending,
} from '../utils/financeCalc';
import { formatCompactIDR, formatIDR, getCurrentTimeStr, getTodayDateStr } from '../utils/format';
import { parseReceiptFile } from '../utils/receiptParser';
import { parseTelegramMessage } from '../utils/telegramParser';

interface ChatMsg {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  time: string;
}

export function TelegramSyncView() {
  const {
    wallets,
    categories,
    transactions,
    budgets,
    reminders,
    selectedMonth,
    integration,
    updateIntegration,
    addTransaction,
    replaceAllData,
    setMobileSheetOpen,
  } = useFinanceStore();

  const weekly = useMemo(() => computeWeeklySpending(transactions), [transactions]);
  const weeklyMax = useMemo(() => Math.max(...weekly.daily.map((d) => d.amount), 1), [weekly]);
  const [widgetTheme, setWidgetTheme] = useState<'light' | 'dark'>('light');

  const [chatInput, setChatInput] = useState('');
  const [chatHistory, setChatHistory] = useState<ChatMsg[]>([
    {
      id: 'm0',
      sender: 'bot',
      time: getCurrentTimeStr(),
      text:
        'Halo, saya Bot DompetKu.\n' +
        'Coba ketik langsung:\n' +
        '• -35000 kopi susu #gopay\n' +
        '• -15k+20k makan siang bca\n' +
        '• +2jt freelance bca\n' +
        '• transfer 500rb bca -> bibit\n' +
        '• /saldo, /networth, /budget, /ringkasan\n' +
        '• Atau klik ikon kamera untuk kirim foto / file PDF struk.',
    },
  ]);

  const [syncBusy, setSyncBusy] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [scanningReceipt, setScanningReceipt] = useState(false);
  const [widgetToken, setWidgetToken] = useState('');
  const [copiedWidget, setCopiedWidget] = useState(false);
  const receiptInputRef = useRef<HTMLInputElement>(null);

  const handleCopyIosWidget = async () => {
    const appOrigin =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname.replace(/\/$/, '')}`
        : 'https://username.github.io/catatan-keuangan';
    const fnBase = integration.supabaseUrl.trim()
      ? `${integration.supabaseUrl.trim().replace(/\/+$/, '')}/functions/v1/widget-summary`
      : 'https://PROJECT_REF.supabase.co/functions/v1/widget-summary';
    const tok = widgetToken.trim() || 'GANTI_DENGAN_WIDGET_TOKEN_ANDA';

    const snippet = `// DompetKu iOS Widget (Scriptable) — Monitor Pengeluaran Minggu Ini + Catat Cepat
const CONFIG = {
  APP_URL: "${appOrigin}",
  WIDGET_API_URL: "${fnBase}",
  WIDGET_TOKEN: "${tok}",
};
// Panduan lengkap & skrip penuh tersedia di file ios-widget/dompetku-widget.js pada repository.`;

    await navigator.clipboard.writeText(snippet);
    setCopiedWidget(true);
    setTimeout(() => setCopiedWidget(false), 2000);
  };

  const pushBotReply = (text: string) => {
    setChatHistory((prev) => [
      ...prev,
      { id: `bot_${Date.now()}_${Math.random()}`, sender: 'bot', text, time: getCurrentTimeStr() },
    ]);
  };

  const handleSimulatedChat = (rawText?: string) => {
    const text = (rawText ?? chatInput).trim();
    if (!text) return;

    setChatHistory((prev) => [
      ...prev,
      { id: `usr_${Date.now()}`, sender: 'user', text, time: getCurrentTimeStr() },
    ]);
    if (!rawText) setChatInput('');

    const parsed = parseTelegramMessage(text, wallets, categories);

    if (parsed.kind === 'invalid') {
      pushBotReply(`Format tidak dikenali: ${parsed.error}`);
      return;
    }

    if (parsed.kind === 'command') {
      if (parsed.command === 'saldo') {
        const lines = wallets
          .filter((w) => !w.archived)
          .map((w) => `• ${w.name}: ${w.kind === 'liability' ? '-' : ''}${formatIDR(w.balance)}`);
        pushBotReply(`Saldo Multi Dompet:\n${lines.join('\n')}`);
        return;
      }
      if (parsed.command === 'networth') {
        const nw = computeNetWorth(wallets);
        pushBotReply(
          `Posisi Net Worth:\n` +
            `• Total Aset: ${formatIDR(nw.totalAssets)}\n` +
            `• Total Liabilitas: -${formatIDR(nw.totalLiabilities)}\n` +
            `• Net Worth: ${formatIDR(nw.netWorth)}\n` +
            `• Rasio Utang: ${nw.debtToAssetRatio}%`
        );
        return;
      }
      if (parsed.command === 'budget') {
        const statuses = computeBudgetStatuses(budgets, transactions, categories, selectedMonth);
        const lines = statuses.map(
          (s) =>
            `[${s.status === 'exceeded' ? 'LEWAT' : s.status === 'warning' ? 'WASPADA' : 'AMAN'}] ${s.categoryName}${
              s.subCategoryName ? ` / ${s.subCategoryName}` : ''
            }: ${formatIDR(s.spent)} / ${formatIDR(s.budget.limit)} (${s.percent}%)`
        );
        pushBotReply(`Status Budget (${selectedMonth}):\n${lines.join('\n') || 'Belum ada budget.'}`);
        return;
      }
      if (parsed.command === 'ringkasan') {
        const sum = computeMonthlySummary(transactions, selectedMonth);
        pushBotReply(
          `Ringkasan ${selectedMonth}:\n` +
            `• Pemasukan: ${formatIDR(sum.income)}\n` +
            `• Pengeluaran: ${formatIDR(sum.expense)}\n` +
            `• Arus Kas Bersih: ${formatIDR(sum.netCashflow, true)}\n` +
            `• Savings Rate: ${sum.savingsRate}%`
        );
        return;
      }
      pushBotReply(
        `Panduan Bot:\n` +
          `• Catat keluar: -25000 kopi #gopay\n` +
          `• Kalkulasi cepat: -15k*2+5k makan bca\n` +
          `• Catat masuk: +5jt gaji bca\n` +
          `• Transfer: transfer 1jt bca -> bibit\n` +
          `• Bayar utang: bayar 800rb bca -> cicilan\n` +
          `• Struk: kirim foto JPG/PNG atau file PDF struk.`
      );
      return;
    }

    if (parsed.kind === 'transaction' && parsed.transaction) {
      const txIn = parsed.transaction;
      const { triggeredAlerts } = addTransaction({
        ...txIn,
        date: getTodayDateStr(),
        time: getCurrentTimeStr(),
        source: 'telegram',
      });

      const w = wallets.find((x) => x.id === txIn.walletId);
      const toW = txIn.toWalletId ? wallets.find((x) => x.id === txIn.toWalletId) : undefined;
      const cat = categories.find((c) => c.id === txIn.categoryId);
      const sub = cat?.subCategories.find((s) => s.id === txIn.subCategoryId);

      let reply =
        `Tercatat ke DompetKu:\n` +
        `• Nominal: ${formatIDR(txIn.amount)}\n` +
        `• Dompet: ${w?.name ?? '-'}${toW ? ` → ${toW.name}` : ''}\n` +
        `${cat ? `• Kategori: ${cat.name}${sub ? ` / ${sub.name}` : ''}\n` : ''}` +
        `• Catatan: ${txIn.note}`;

      if (triggeredAlerts.length > 0) {
        reply += `\n\nALERT BATAS BUDGET:\n${triggeredAlerts[0].title}\n${triggeredAlerts[0].message}`;
      }
      pushBotReply(reply);
    }
  };

  const handleSimulatedReceiptUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setChatHistory((prev) => [
      ...prev,
      {
        id: `usr_file_${Date.now()}`,
        sender: 'user',
        text: `Mengirim struk: ${file.name} (${Math.round(file.size / 1024)} KB)`,
        time: getCurrentTimeStr(),
      },
    ]);

    setScanningReceipt(true);
    try {
      const parsed = await parseReceiptFile(file, {
        geminiApiKey: integration.geminiApiKey,
        wallets,
        categories,
      });

      if (parsed.totalAmount > 0 && parsed.walletId) {
        const { triggeredAlerts } = addTransaction({
          type: parsed.type,
          amount: parsed.totalAmount,
          walletId: parsed.walletId,
          categoryId: parsed.categoryId,
          subCategoryId: parsed.subCategoryId,
          date: parsed.date,
          time: parsed.time,
          note: parsed.note,
          merchant: parsed.merchant,
          items: parsed.items,
          source: 'receipt',
          receiptMeta: { fileName: parsed.fileName, mimeType: parsed.mimeType },
        });

        const cat = categories.find((c) => c.id === parsed.categoryId);
        const sub = cat?.subCategories.find((s) => s.id === parsed.subCategoryId);
        const itemsText = parsed.items.length
          ? `\nItem:\n${parsed.items.map((it) => `  - ${it.qty}× ${it.name} (${formatIDR(it.price)})`).join('\n')}`
          : '';

        let reply =
          `Struk berhasil dibaca (${parsed.engine === 'gemini' ? 'Gemini AI' : 'Parser Lokal'}) & disimpan:\n` +
          `• Merchant: ${parsed.merchant}\n` +
          `• Total: ${formatIDR(parsed.totalAmount)}\n` +
          `• Kategori: ${cat?.name ?? '-'}${sub ? ` / ${sub.name}` : ''}` +
          itemsText;

        if (triggeredAlerts.length > 0) {
          reply += `\n\n${triggeredAlerts[0].title}\n${triggeredAlerts[0].message}`;
        }
        pushBotReply(reply);
      } else {
        pushBotReply(
          `File "${file.name}" diterima, namun nominal belum terbaca otomatis.\n` +
            `Isi Gemini API Key di bawah untuk OCR foto/PDF struk otomatis (gemini-4-hydrogen).`
        );
      }
    } catch (err) {
      pushBotReply(`Gagal membaca struk: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setScanningReceipt(false);
      e.target.value = '';
    }
  };

  const handlePushSupabase = async () => {
    setSyncBusy(true);
    const res = await pushStateToSupabase(integration, {
      wallets,
      categories,
      transactions,
      budgets,
      reminders,
    });
    if (res.ok) updateIntegration({ lastSyncedAt: new Date().toISOString() });
    setSyncStatus(res.message);
    setSyncBusy(false);
  };

  const handlePullSupabase = async () => {
    setSyncBusy(true);
    const res = await pullStateFromSupabase(integration);
    if (res.ok && res.data) {
      replaceAllData(res.data);
      updateIntegration({ lastSyncedAt: new Date().toISOString() });
    }
    setSyncStatus(res.message);
    setSyncBusy(false);
  };

  const handleTestRealTelegram = async () => {
    const res = await sendTelegramDirectMessage(
      integration.telegramBotToken,
      integration.telegramChatId,
      `<b>DompetKu Terhubung</b>\nNotifikasi alert budget, pengingat harian, dan input transaksi/struk siap digunakan.`
    );
    setSyncStatus(res.message);
  };

  const inputCls =
    'h-9 w-full rounded-md border border-zinc-200 bg-white px-3 text-xs text-zinc-900 shadow-2xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15';

  return (
    <div className="space-y-4">
      {/* Live Bot Simulator */}
      <section className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xs">
        <div className="flex items-center justify-between border-b border-zinc-200 bg-white px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-600">
              <Bot size={16} />
            </span>
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-semibold text-zinc-950">Simulator Bot Telegram</h2>
              <InfoTooltip
                align="left"
                text="Uji input chat cepat (-25000 kopi #gopay, /saldo, /networth) atau unggah foto/PDF struk lewat ikon kamera."
              />
            </div>
          </div>
          <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700">
            Live Test
          </span>
        </div>

        <div className="h-72 space-y-2.5 overflow-y-auto bg-zinc-50/70 p-3.5">
          {chatHistory.map((m) => (
            <div key={m.id} className={`flex ${m.sender === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[85%] whitespace-pre-line rounded-xl px-3 py-2 text-xs leading-relaxed ${
                  m.sender === 'user'
                    ? 'bg-blue-600 text-white'
                    : 'border border-zinc-200 bg-white text-zinc-800 shadow-2xs'
                }`}
              >
                <p>{m.text}</p>
                <span
                  className={`mt-1 block text-right text-[10px] ${
                    m.sender === 'user' ? 'text-blue-100' : 'text-zinc-400'
                  }`}
                >
                  {m.time}
                </span>
              </div>
            </div>
          ))}
        </div>

        <div className="flex gap-1.5 overflow-x-auto border-t border-zinc-100 bg-white px-3 py-2">
          {['-35000 kopi susu #gopay', '-15k+20k makan siang bca', '/saldo', '/networth', '/budget'].map(
            (sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => handleSimulatedChat(sample)}
                className="shrink-0 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-medium text-zinc-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
              >
                {sample}
              </button>
            )
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSimulatedChat();
          }}
          className="flex items-center gap-2 border-t border-zinc-200 bg-white p-2.5"
        >
          <button
            type="button"
            disabled={scanningReceipt}
            onClick={() => receiptInputRef.current?.click()}
            title="Kirim Foto Struk (JPG/PNG) atau File PDF Struk"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-white text-blue-600 shadow-2xs hover:bg-blue-50"
          >
            {scanningReceipt ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />}
          </button>
          <input
            ref={receiptInputRef}
            type="file"
            accept="image/*,application/pdf,.txt,.json"
            onChange={handleSimulatedReceiptUpload}
            className="hidden"
          />

          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder="Ketik -25000 makan bca atau kirim foto/PDF struk..."
            className={inputCls}
          />
          <button
            type="submit"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-blue-600 text-white shadow-2xs hover:bg-blue-700"
          >
            <Send size={14} />
          </button>
        </form>
      </section>

      {/* Integrations Config */}
      <section className="rounded-xl border border-zinc-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold text-zinc-950">Integrasi & Cloud Sync</h3>
          <InfoTooltip
            align="left"
            text="Opsional. Kredensial disimpan lokal di browser. File webhook backend tersedia di supabase/schema.sql, supabase/functions/telegram-bot, dan cloudflare-worker/."
          />
        </div>

        <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3.5 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
            <Sparkles size={14} className="text-blue-600" /> AI Baca Struk (Gemini API)
            <InfoTooltip
              align="left"
              text="Model gemini-4-hydrogen untuk membaca foto & PDF struk di browser. Untuk Bot Telegram produksi, pasang GEMINI_API_KEY di Edge Function / Cloudflare Worker."
            />
          </div>
          <input
            type="password"
            value={integration.geminiApiKey}
            onChange={(e) => updateIntegration({ geminiApiKey: e.target.value })}
            placeholder="AIza... (Opsional untuk OCR struk di browser)"
            className={inputCls}
          />
        </div>

        <div className="space-y-2.5">
          <h4 className="text-xs font-semibold text-zinc-700">1. Supabase Cloud Sync</h4>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              value={integration.supabaseUrl}
              onChange={(e) => updateIntegration({ supabaseUrl: e.target.value })}
              placeholder="Supabase URL (https://xxx.supabase.co)"
              className={inputCls}
            />
            <input
              type="password"
              value={integration.supabaseAnonKey}
              onChange={(e) => updateIntegration({ supabaseAnonKey: e.target.value })}
              placeholder="Supabase Publishable / Anon Key"
              className={inputCls}
            />
            <input
              value={integration.supabaseUserId}
              onChange={(e) => updateIntegration({ supabaseUserId: e.target.value })}
              placeholder="User UUID (dari Supabase Auth)"
              className={`${inputCls} sm:col-span-2`}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncBusy}
              onClick={handlePushSupabase}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-medium text-white shadow-2xs hover:bg-blue-700 disabled:opacity-50"
            >
              <CloudUpload size={13} /> Push ke Supabase
            </button>
            <button
              type="button"
              disabled={syncBusy}
              onClick={handlePullSupabase}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 shadow-2xs hover:bg-zinc-50 disabled:opacity-50"
            >
              <CloudDownload size={13} /> Pull dari Supabase
            </button>
            {integration.lastSyncedAt && (
              <span className="text-[11px] text-zinc-400">
                Terakhir sync: {new Date(integration.lastSyncedAt).toLocaleString('id-ID')}
              </span>
            )}
          </div>
        </div>

        <div className="space-y-2.5 border-t border-zinc-100 pt-4">
          <h4 className="text-xs font-semibold text-zinc-700">2. Bot Telegram (Alert & Webhook)</h4>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="password"
              value={integration.telegramBotToken}
              onChange={(e) => updateIntegration({ telegramBotToken: e.target.value })}
              placeholder="Telegram Bot Token (@BotFather)"
              className={inputCls}
            />
            <input
              value={integration.telegramChatId}
              onChange={(e) => updateIntegration({ telegramChatId: e.target.value })}
              placeholder="Telegram Chat ID (@userinfobot)"
              className={inputCls}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-600">
              <input
                type="checkbox"
                checked={integration.telegramAlertOnBudget}
                onChange={(e) => updateIntegration({ telegramAlertOnBudget: e.target.checked })}
              />
              Alert Telegram otomatis saat budget terlampaui
            </label>
            <button
              type="button"
              onClick={handleTestRealTelegram}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-blue-600 shadow-2xs hover:bg-blue-50"
            >
              <Send size={12} /> Test Kirim
            </button>
          </div>
        </div>

        <div className="space-y-3 border-t border-zinc-100 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700">
                <Smartphone size={13} className="text-blue-600" /> 3. iOS Home Screen Widget (Scriptable)
              </h4>
              <InfoTooltip
                align="left"
                text="Widget iPhone menampilkan Monitor Pengeluaran Minggu Ini (Sen–Min) & tombol Catat Cepat (?action=add). Deploy Edge Function supabase/functions/widget-summary lalu tempel ios-widget/dompetku-widget.js di app Scriptable."
              />
            </div>
            <div className="inline-flex rounded-md bg-zinc-100 p-0.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setWidgetTheme('light')}
                className={`rounded-sm px-2 py-0.5 ${
                  widgetTheme === 'light' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
                }`}
              >
                Light
              </button>
              <button
                type="button"
                onClick={() => setWidgetTheme('dark')}
                className={`rounded-sm px-2 py-0.5 ${
                  widgetTheme === 'dark' ? 'bg-white text-zinc-950 shadow-2xs' : 'text-zinc-500'
                }`}
              >
                Dark
              </button>
            </div>
          </div>

          {/* Live Preview of Small & Medium iOS Widgets */}
          <div
            data-preserve-theme="true"
            className={`flex flex-wrap items-start gap-3 rounded-xl border p-3.5 transition-colors ${
              widgetTheme === 'dark'
                ? 'border-zinc-800 bg-zinc-900'
                : 'border-zinc-200 bg-zinc-100/80'
            }`}
          >
            {/* Small Widget Preview */}
            <button
              type="button"
              onClick={() => setMobileSheetOpen(true)}
              className={`flex h-[156px] w-[156px] flex-col justify-between rounded-[22px] border p-3 text-left shadow-xs transition active:scale-[0.98] ${
                widgetTheme === 'dark'
                  ? 'border-zinc-800 bg-zinc-950 text-zinc-50'
                  : 'border-zinc-200 bg-white text-zinc-950'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-semibold text-blue-600">DompetKu</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    widgetTheme === 'dark' ? 'bg-zinc-900 text-zinc-400' : 'bg-zinc-100 text-zinc-500'
                  }`}
                >
                  Mgg Ini
                </span>
              </div>
              <div>
                <p className="text-lg font-bold tracking-tight tabular-nums">
                  {formatCompactIDR(weekly.thisWeekTotal)}
                </p>
                <p
                  className={`mt-0.5 text-[10px] font-medium ${
                    weekly.deltaPercent !== null && weekly.deltaPercent > 0
                      ? 'text-rose-500'
                      : 'text-emerald-600'
                  }`}
                >
                  {weekly.deltaPercent !== null
                    ? `${weekly.deltaPercent > 0 ? '+' : ''}${weekly.deltaPercent}% vs mgg lalu`
                    : `${weekly.txCount} transaksi`}
                </p>
              </div>
              <div
                className={`w-full rounded-md py-1 text-center text-[11px] font-semibold text-blue-600 ${
                  widgetTheme === 'dark' ? 'bg-blue-950' : 'bg-blue-50'
                }`}
              >
                + Catat Cepat
              </div>
            </button>

            {/* Medium Widget Preview */}
            <div
              onClick={() => setMobileSheetOpen(true)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && setMobileSheetOpen(true)}
              className={`flex h-[156px] w-full max-w-[324px] cursor-pointer flex-col justify-between rounded-[22px] border p-3.5 shadow-xs transition active:scale-[0.99] ${
                widgetTheme === 'dark'
                  ? 'border-zinc-800 bg-zinc-950 text-zinc-50'
                  : 'border-zinc-200 bg-white text-zinc-950'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-blue-600">DompetKu</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      widgetTheme === 'dark' ? 'bg-zinc-900 text-zinc-400' : 'bg-zinc-100 text-zinc-500'
                    }`}
                  >
                    Minggu Ini
                  </span>
                </div>
                <span className="rounded-md bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                  + Catat Cepat
                </span>
              </div>

              <div className="flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <p className={`text-[10px] ${widgetTheme === 'dark' ? 'text-zinc-400' : 'text-zinc-500'}`}>
                    Pengeluaran
                  </p>
                  <p className="text-lg font-bold tracking-tight tabular-nums">
                    {formatIDR(weekly.thisWeekTotal)}
                  </p>
                  <p className="text-[10px] font-medium">
                    <span
                      className={
                        weekly.deltaPercent !== null && weekly.deltaPercent > 0
                          ? 'text-rose-500'
                          : 'text-emerald-600'
                      }
                    >
                      {weekly.deltaPercent !== null
                        ? `${weekly.deltaPercent > 0 ? '+' : ''}${weekly.deltaPercent}% vs mgg lalu`
                        : `${weekly.txCount} trx`}
                    </span>
                  </p>
                </div>

                <div className="flex items-end gap-1.5 shrink-0">
                  {weekly.daily.map((d) => {
                    const h = d.amount > 0 ? Math.max(8, Math.round((d.amount / weeklyMax) * 34)) : 6;
                    const barLabel =
                      d.amount === 0
                        ? ''
                        : d.amount >= 1_000_000
                          ? `${(d.amount / 1_000_000).toFixed(1).replace('.0', '')}jt`
                          : d.amount >= 1_000
                            ? `${Math.round(d.amount / 1_000)}k`
                            : String(Math.round(d.amount));
                    return (
                      <div key={d.date} className="flex flex-col items-center gap-0.5">
                        {barLabel && (
                          <span
                            className={`text-[8px] leading-none tabular-nums ${
                              d.isToday
                                ? 'font-bold text-blue-600'
                                : widgetTheme === 'dark'
                                  ? 'text-zinc-400'
                                  : 'text-zinc-500'
                            }`}
                          >
                            {barLabel}
                          </span>
                        )}
                        <div
                          className={`w-3 rounded-[3px] ${
                            d.isToday
                              ? 'bg-blue-600'
                              : widgetTheme === 'dark'
                                ? 'bg-blue-950'
                                : 'bg-blue-100'
                          }`}
                          style={{ height: `${h}px` }}
                        />
                        <span
                          className={`text-[9px] leading-none ${
                            d.isToday
                              ? 'font-bold text-blue-600'
                              : widgetTheme === 'dark'
                                ? 'text-zinc-500'
                                : 'text-zinc-400'
                          }`}
                        >
                          {d.dayLabel.slice(0, 2)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              type="password"
              value={widgetToken}
              onChange={(e) => setWidgetToken(e.target.value)}
              placeholder="WIDGET_TOKEN (opsional, untuk pre-fill config)"
              className="h-9 flex-1 min-w-[200px] rounded-md border border-zinc-200 bg-white px-3 text-xs text-zinc-900 shadow-2xs outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
            />
            <button
              type="button"
              onClick={handleCopyIosWidget}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 shadow-2xs hover:bg-zinc-50"
            >
              {copiedWidget ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
              {copiedWidget ? 'Tersalin' : 'Copy Config Widget iOS'}
            </button>
          </div>
        </div>

        {syncStatus && (
          <div className="rounded-lg border border-zinc-200 bg-zinc-900 px-3 py-2 text-xs font-medium text-white">
            {syncStatus}
          </div>
        )}
      </section>
    </div>
  );
}
