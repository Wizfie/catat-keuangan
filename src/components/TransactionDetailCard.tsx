import { Bot, Calendar, Camera, Clock, Receipt, Trash2, Wallet, X } from 'lucide-react';
import { useFinanceStore } from '../store/useFinanceStore';
import { formatDateID, formatIDR } from '../utils/format';
import { IconBadge } from './IconBadge';

export function TransactionDetailCard({ txId, onClose }: { txId: string; onClose: () => void }) {
  const { transactions, wallets, categories, deleteTransaction } = useFinanceStore();
  const tx = transactions.find((t) => t.id === txId);
  if (!tx) return null;

  const wallet = wallets.find((w) => w.id === tx.walletId);
  const toWallet = tx.toWalletId ? wallets.find((w) => w.id === tx.toWalletId) : undefined;
  const cat = tx.categoryId ? categories.find((c) => c.id === tx.categoryId) : undefined;
  const sub = cat?.subCategories.find((s) => s.id === tx.subCategoryId);

  const amountColor =
    tx.type === 'income'
      ? 'text-emerald-600'
      : tx.type === 'expense'
        ? 'text-rose-600'
        : 'text-blue-600';

  const typeLabel =
    tx.type === 'expense'
      ? 'Pengeluaran'
      : tx.type === 'income'
        ? 'Pemasukan'
        : tx.type === 'debt_payment'
          ? 'Bayar Liabilitas'
          : 'Transfer';

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <IconBadge
            name={cat?.icon ?? (tx.type === 'debt_payment' ? 'CreditCard' : 'Wallet')}
            color={cat?.color ?? '#2563eb'}
            size="lg"
          />
          <div className="min-w-0">
            <span className="inline-flex items-center rounded-md border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
              {typeLabel}
            </span>
            <h3 className="mt-1 truncate text-sm font-semibold text-zinc-950">
              {tx.merchant || tx.note || cat?.name}
            </h3>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
          aria-label="Tutup detail"
        >
          <X size={15} />
        </button>
      </div>

      <div className={`mt-4 text-2xl font-semibold tracking-tight tabular-nums ${amountColor}`}>
        {tx.type === 'expense' ? '-' : tx.type === 'income' ? '+' : ''}
        {formatIDR(tx.amount)}
      </div>

      <dl className="mt-4 space-y-2.5 border-t border-zinc-100 pt-3 text-xs">
        <div className="flex items-center justify-between">
          <dt className="inline-flex items-center gap-1.5 text-zinc-500">
            <Wallet size={13} /> Dompet
          </dt>
          <dd className="font-medium text-zinc-900">
            {wallet?.name ?? '-'}
            {toWallet ? ` → ${toWallet.name}` : ''}
          </dd>
        </div>

        {cat && (
          <div className="flex items-center justify-between">
            <dt className="text-zinc-500">Kategori</dt>
            <dd className="font-medium text-zinc-900">
              {cat.name}
              {sub ? ` / ${sub.name}` : ''}
            </dd>
          </div>
        )}

        <div className="flex items-center justify-between">
          <dt className="inline-flex items-center gap-1.5 text-zinc-500">
            <Calendar size={13} /> Waktu
          </dt>
          <dd className="text-zinc-700">
            {formatDateID(tx.date)} · <Clock size={11} className="inline" /> {tx.time}
          </dd>
        </div>

        <div className="flex items-center justify-between">
          <dt className="text-zinc-500">Sumber</dt>
          <dd className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/70 px-2 py-0.5 text-[11px] font-medium text-blue-700">
            {tx.source === 'telegram' ? (
              <>
                <Bot size={11} /> Telegram
              </>
            ) : tx.source === 'receipt' ? (
              <>
                <Camera size={11} /> Scan Struk
              </>
            ) : (
              'Web App'
            )}
          </dd>
        </div>

        {tx.note && (
          <div className="rounded-lg border border-zinc-100 bg-zinc-50 p-2.5 text-zinc-700">
            <span className="mb-0.5 block text-[10px] font-medium uppercase tracking-wider text-zinc-400">
              Catatan
            </span>
            {tx.note}
          </div>
        )}
      </dl>

      {tx.items && tx.items.length > 0 && (
        <div className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50/60 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-700">
            <Receipt size={13} /> Rincian Item Struk
          </p>
          <ul className="space-y-1.5 text-xs">
            {tx.items.map((item, idx) => (
              <li key={idx} className="flex justify-between gap-2 text-zinc-700">
                <span>
                  {item.qty}× {item.name}
                </span>
                <span className="font-medium tabular-nums">{formatIDR(item.price)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 flex justify-end border-t border-zinc-100 pt-3">
        <button
          type="button"
          onClick={() => {
            deleteTransaction(tx.id);
            onClose();
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 text-xs font-medium text-rose-600 transition hover:bg-rose-50"
        >
          <Trash2 size={13} /> Hapus
        </button>
      </div>
    </div>
  );
}
