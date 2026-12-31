import { Bell, BellRing, Bot, CalendarClock, CheckCircle2, CreditCard, Plus, Receipt, Send, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { CurrencyInput } from '../components/CurrencyInput';
import { InfoTooltip } from '../components/InfoTooltip';
import { Select, type SelectOption } from '../components/Select';
import { SwipeableRow } from '../components/SwipeableRow';
import { sendTelegramDirectMessage, triggerBrowserNotification } from '../services/supabaseSync';
import { useFinanceStore } from '../store/useFinanceStore';
import type { ReminderType } from '../types/finance';
import { formatIDR, getCurrentMonthKey } from '../utils/format';

export function RemindersView() {
  const {
    reminders,
    integration,
    isMobileLayout,
    addReminder,
    updateReminder,
    deleteReminder,
    markReminderDoneThisMonth,
  } = useFinanceStore();

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [type, setType] = useState<ReminderType>('bill');
  const [time, setTime] = useState('20:00');
  const [dayOfMonth, setDayOfMonth] = useState('25');
  const [amount, setAmount] = useState('');
  const [notifyBrowser, setNotifyBrowser] = useState(true);
  const [notifyTelegram, setNotifyTelegram] = useState(true);
  const [notifStatus, setNotifStatus] = useState<string>(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [testMsg, setTestMsg] = useState<string | null>(null);

  const curMonth = getCurrentMonthKey();

  const requestNotif = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setTestMsg('Browser ini tidak mendukung Web Notification.');
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifStatus(perm);
    if (perm === 'granted') {
      triggerBrowserNotification('DompetKu Pengingat Aktif', 'Anda akan menerima notifikasi catatan & tagihan.');
      setTestMsg('Notifikasi browser aktif.');
    }
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    addReminder({
      title: title.trim(),
      type,
      time,
      dayOfMonth: type === 'daily_log' ? undefined : Math.min(31, Math.max(1, Number(dayOfMonth) || 1)),
      amount: amount ? Math.round(Number(amount)) : undefined,
      enabled: true,
      notifyBrowser,
      notifyTelegram,
    });
    setTitle('');
    setAmount('');
    setShowForm(false);
  };

  const handleTestTelegram = async (rTitle: string, rAmount?: number) => {
    const res = await sendTelegramDirectMessage(
      integration.telegramBotToken,
      integration.telegramChatId,
      `⏰ <b>Pengingat DompetKu</b>\n${rTitle}${rAmount ? `\nEstimasi: ${formatIDR(rAmount)}` : ''}`
    );
    setTestMsg(res.message);
  };

  const reminderTypeOptions: SelectOption<ReminderType>[] = [
    {
      value: 'daily_log',
      label: 'Pengingat Catat Harian',
      description: 'Setiap hari pada jam pilihan',
      icon: <CalendarClock size={14} className="text-primary" />,
    },
    {
      value: 'bill',
      label: 'Tagihan Bulanan',
      description: 'Berulang tiap tanggal tertentu',
      icon: <Receipt size={14} className="text-warning" />,
    },
    {
      value: 'debt_due',
      label: 'Jatuh Tempo Liabilitas',
      description: 'Bayar kartu kredit, pinjaman, cicilan',
      icon: <CreditCard size={14} className="text-expense" />,
    },
    {
      value: 'custom',
      label: 'Lainnya',
      description: 'Pengingat jadwal kustom',
      icon: <BellRing size={14} className="text-muted-foreground" />,
    },
  ];

  const inputCls =
    'h-9 w-full rounded-md border border-input bg-card px-3 text-xs font-medium text-foreground shadow-2xs outline-none focus:border-primary focus:ring-2 focus:ring-ring/15';

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border bg-card p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <h2 className="text-base font-semibold tracking-tight text-foreground">Pengingat</h2>
            <InfoTooltip
              align="left"
              text="Atur pengingat catat harian dan jatuh tempo tagihan/cicilan melalui notifikasi browser atau Telegram."
            />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={requestNotif}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground shadow-2xs hover:bg-muted"
            >
              <Bell size={13} />
              {notifStatus === 'granted' ? 'Notif Aktif' : 'Notif Browser'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-2xs hover:bg-primary-hover"
            >
              <Plus size={14} /> Pengingat
            </button>
          </div>
        </div>

        {testMsg && (
          <div className="mt-3 rounded-lg border border-primary-soft-border bg-primary-soft/70 px-3 py-2 text-xs font-medium text-primary-soft-foreground">
            {testMsg}
          </div>
        )}
      </section>

      {showForm && (
        <form onSubmit={handleAdd} className="rounded-xl border border-border bg-card p-4 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-border-subtle pb-2">
            <h3 className="text-sm font-semibold text-foreground">Pengingat Baru</h3>
            <button type="button" onClick={() => setShowForm(false)} className="text-subtle-foreground hover:text-foreground">
              <X size={15} />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Judul (misal: Catat harian / Bayar Listrik)"
              className={inputCls}
            />
            <Select
              value={type}
              onChange={setType}
              options={reminderTypeOptions}
              ariaLabel="Jenis pengingat"
              menuMinWidth={250}
            />

            <div className="min-w-0">
              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Jam</label>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${inputCls} min-w-0 max-w-full appearance-none`} />
            </div>

            {type !== 'daily_log' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Tanggal (1-31)</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={dayOfMonth}
                    onChange={(e) => setDayOfMonth(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Estimasi (Rp)</label>
                  <CurrencyInput
                    value={amount}
                    onChangeDigits={setAmount}
                    placeholder="Opsional"
                    className={`${inputCls} tabular-nums`}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex gap-4 text-xs text-muted-foreground">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={notifyBrowser}
                  onChange={(e) => setNotifyBrowser(e.target.checked)}
                />
                Browser
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={notifyTelegram}
                  onChange={(e) => setNotifyTelegram(e.target.checked)}
                />
                Telegram
              </label>
            </div>
            <button
              type="submit"
              className="h-8 rounded-md bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
            >
              Simpan
            </button>
          </div>
        </form>
      )}

      <div className="space-y-2.5">
        {reminders.map((rem) => {
          const doneThisMonth = rem.lastCompletedMonth === curMonth;
          return (
            <SwipeableRow
              key={rem.id}
              enabled={isMobileLayout}
              itemLabel={rem.title}
              onDelete={() => deleteReminder(rem.id)}
              className={`border shadow-2xs ${rem.enabled ? 'border-border' : 'border-border-subtle opacity-60'}`}
            >
              <div className="group flex flex-wrap items-center justify-between gap-3 bg-card p-4">
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                      rem.type === 'daily_log'
                        ? 'border-primary-soft-border bg-primary-soft text-primary'
                        : rem.type === 'debt_due'
                          ? 'border-expense-border bg-expense-soft text-expense'
                          : 'border-warning-border bg-warning-soft text-warning'
                    }`}
                  >
                    <BellRing size={16} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-foreground">{rem.title}</h3>
                      {doneThisMonth && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-income-border bg-income-soft px-1.5 py-0.5 text-[10px] font-medium text-income-soft-foreground">
                          <CheckCircle2 size={10} /> Selesai
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {rem.type === 'daily_log'
                        ? `Setiap hari · ${rem.time}`
                        : `Setiap tgl ${rem.dayOfMonth ?? 1} · ${rem.time}`}
                      {rem.amount ? ` · ${formatIDR(rem.amount)}` : ''}
                    </p>
                    <div className="mt-1 flex gap-2 text-[11px] text-subtle-foreground">
                      {rem.notifyBrowser && <span>Browser</span>}
                      {rem.notifyTelegram && (
                        <span className="inline-flex items-center gap-0.5 text-primary">
                          <Bot size={11} /> Telegram
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div
                  className="flex items-center gap-1.5"
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                >
                  {rem.type !== 'daily_log' && !doneThisMonth && (
                    <button
                      type="button"
                      onClick={() => markReminderDoneThisMonth(rem.id)}
                      className="h-7 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-muted"
                    >
                      Selesai
                    </button>
                  )}
                  {rem.notifyTelegram && (
                    <button
                      type="button"
                      onClick={() => handleTestTelegram(rem.title, rem.amount)}
                      title="Kirim pengingat ke Telegram"
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-card text-primary hover:bg-primary-soft"
                    >
                      <Send size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => updateReminder(rem.id, { enabled: !rem.enabled })}
                    className={`h-7 rounded-md border px-2.5 text-xs font-medium ${
                      rem.enabled
                        ? 'border-primary-soft-border bg-primary-soft text-primary-soft-foreground'
                        : 'border-border bg-muted text-muted-foreground'
                    }`}
                  >
                    {rem.enabled ? 'Aktif' : 'Nonaktif'}
                  </button>
                  {!isMobileLayout && (
                    <button
                      type="button"
                      onClick={() => deleteReminder(rem.id)}
                      className="rounded-md p-1.5 text-subtle-foreground opacity-0 transition group-hover:opacity-100 hover:bg-expense-soft hover:text-expense"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            </SwipeableRow>
          );
        })}
      </div>
    </div>
  );
}
