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
      ? 'text-income'
      : tx.type === 'expense'
        ? 'text-expense'
        : 'text-primary';

  const typeLabel =
    tx.type === 'expense'
      ? 'Pengeluaran'
      : tx.type === 'income'
        ? 'Pemasukan'
        : tx.type === 'debt_payment'
          ? 'Bayar Liabilitas'
          : 'Transfer';

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-2xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <IconBadge
            name={cat?.icon ?? (tx.type === 'debt_payment' ? 'CreditCard' : 'Wallet')}
            color={cat?.color ?? '#2563eb'}
            size="lg"
          />
          <div className="min-w-0">
            <span className="inline-flex items-center rounded-md border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {typeLabel}
            </span>
            <h3 className="mt-1 truncate text-sm font-semibold text-foreground">
              {tx.merchant || tx.note || cat?.name}
            </h3>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-subtle-foreground transition hover:bg-muted hover:text-card-foreground"
          aria-label="Tutup detail"
        >
          <X size={15} />
        </button>
      </div>

      <div className={`mt-4 text-2xl font-semibold tracking-tight tabular-nums ${amountColor}`}>
        {tx.type === 'expense' ? '-' : tx.type === 'income' ? '+' : ''}
        {formatIDR(tx.amount)}
      </div>

      <dl className="mt-4 space-y-2.5 border-t border-border-subtle pt-3 text-xs">
        <div className="flex items-center justify-between">
          <dt className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Wallet size={13} /> Dompet
          </dt>
          <dd className="font-medium text-foreground">
            {wallet?.name ?? '-'}
            {toWallet ? ` → ${toWallet.name}` : ''}
          </dd>
        </div>

        {cat && (
          <div className="flex items-center justify-between">
            <dt className="text-muted-foreground">Kategori</dt>
            <dd className="font-medium text-foreground">
              {cat.name}
              {sub ? ` / ${sub.name}` : ''}
            </dd>
          </div>
        )}

        <div className="flex items-center justify-between">
          <dt className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Calendar size={13} /> Waktu
          </dt>
          <dd className="text-card-foreground">
            {formatDateID(tx.date)} · <Clock size={11} className="inline" /> {tx.time}
          </dd>
        </div>

        <div className="flex items-center justify-between">
          <dt className="text-muted-foreground">Sumber</dt>
          <dd className="inline-flex items-center gap-1 rounded-md border border-info-border bg-info-soft px-2 py-0.5 text-[11px] font-medium text-info-soft-foreground">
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
          <div className="rounded-lg border border-border-subtle bg-muted p-2.5 text-card-foreground">
            <span className="mb-0.5 block text-[10px] font-medium uppercase tracking-wider text-subtle-foreground">
              Catatan
            </span>
            {tx.note}
          </div>
        )}
      </dl>

      {tx.items && tx.items.length > 0 && (
        <div className="mt-3 rounded-lg border border-border bg-muted/60 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-card-foreground">
            <Receipt size={13} /> Rincian Item Struk
          </p>
          <ul className="space-y-1.5 text-xs">
            {tx.items.map((item, idx) => (
              <li key={idx} className="flex justify-between gap-2 text-card-foreground">
                <span>
                  {item.qty}× {item.name}
                </span>
                <span className="font-medium tabular-nums">{formatIDR(item.price)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 flex justify-end border-t border-border-subtle pt-3">
        <button
          type="button"
          onClick={() => {
            deleteTransaction(tx.id);
            onClose();
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-expense-border bg-card px-3 text-xs font-medium text-expense transition hover:bg-expense-soft"
        >
          <Trash2 size={13} /> Hapus
        </button>
      </div>
    </div>
  );
}
