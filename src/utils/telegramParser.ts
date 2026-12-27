import type { Category, TransactionType, Wallet } from '../types/finance';
import { evaluateNumericExpression } from './calculator';
import { pickDefaultWallet } from './financeCalc';

export interface ParsedTelegramCommand {
  kind: 'transaction' | 'command' | 'invalid';
  command?: 'saldo' | 'networth' | 'budget' | 'ringkasan' | 'help';
  transaction?: {
    type: TransactionType;
    amount: number;
    walletId: string;
    toWalletId?: string;
    categoryId?: string;
    subCategoryId?: string;
    note: string;
  };
  error?: string;
}

function normalize(str: string): string {
  return str.toLowerCase().trim();
}

export function matchWalletByText(text: string, wallets: Wallet[], preferKind?: 'asset' | 'liability'): Wallet | undefined {
  const lower = normalize(text);
  const active = wallets.filter((w) => !w.archived);
  const candidates = preferKind ? active.filter((w) => w.kind === preferKind) : active;

  // Exact or substring match
  for (const w of candidates) {
    const wName = normalize(w.name);
    if (lower.includes(wName)) return w;
    // Match individual keywords like "bca", "gopay", "tunai", "mandiri", "bibit", "motor"
    const words = wName.split(/\s+/).filter((x) => x.length >= 3 && !['bank', 'dompet', 'kartu', 'kredit', 'cicilan'].includes(x));
    if (words.some((word) => lower.includes(word))) return w;
  }

  // Common aliases
  if (lower.includes('cash') || lower.includes('tunai')) {
    return candidates.find((w) => w.subType === 'cash');
  }
  if (lower.includes('cc') || lower.includes('kredit')) {
    return active.find((w) => w.subType === 'credit_card');
  }

  return undefined;
}

export function matchCategoryByText(
  text: string,
  categories: Category[],
  type: 'expense' | 'income'
): { categoryId?: string; subCategoryId?: string } {
  const lower = normalize(text);
  const pool = categories.filter((c) => c.type === type);

  // Check explicit category/subcategory syntax like "makan/kopi"
  for (const cat of pool) {
    for (const sub of cat.subCategories) {
      const subLower = normalize(sub.name);
      const subWords = subLower.split(/[\s/]+/).filter((w) => w.length >= 3);
      if (lower.includes(subLower) || subWords.some((w) => lower.includes(w))) {
        return { categoryId: cat.id, subCategoryId: sub.id };
      }
    }
    const catLower = normalize(cat.name);
    const catWords = catLower.split(/[\s&]+/).filter((w) => w.length >= 3);
    if (lower.includes(catLower) || catWords.some((w) => lower.includes(w))) {
      return { categoryId: cat.id, subCategoryId: cat.subCategories[0]?.id };
    }
  }

  // Smart Indonesian keyword fallback
  const expenseKeywords: Record<string, [string, string?]> = {
    kopi: ['cat_food', 'sub_food_coffee'],
    coffee: ['cat_food', 'sub_food_coffee'],
    fore: ['cat_food', 'sub_food_coffee'],
    tuku: ['cat_food', 'sub_food_coffee'],
    starbucks: ['cat_food', 'sub_food_coffee'],
    kenangan: ['cat_food', 'sub_food_coffee'],
    makan: ['cat_food', 'sub_food_daily'],
    nasi: ['cat_food', 'sub_food_daily'],
    bakso: ['cat_food', 'sub_food_daily'],
    mie: ['cat_food', 'sub_food_daily'],
    indomaret: ['cat_food', 'sub_food_grocery'],
    alfamart: ['cat_food', 'sub_food_grocery'],
    superindo: ['cat_food', 'sub_food_grocery'],
    bensin: ['cat_transport', 'sub_tr_fuel'],
    pertamax: ['cat_transport', 'sub_tr_fuel'],
    pertalite: ['cat_transport', 'sub_tr_fuel'],
    parkir: ['cat_transport', 'sub_tr_fuel'],
    gojek: ['cat_transport', 'sub_tr_ojol'],
    grab: ['cat_transport', 'sub_tr_ojol'],
    listrik: ['cat_bills', 'sub_bill_pln'],
    pln: ['cat_bills', 'sub_bill_pln'],
    aetra: ['cat_bills', 'sub_bill_water'],
    palyja: ['cat_bills', 'sub_bill_water'],
    pdam: ['cat_bills', 'sub_bill_water'],
    tirta: ['cat_bills', 'sub_bill_water'],
    wifi: ['cat_bills', 'sub_bill_inet'],
    pulsa: ['cat_bills', 'sub_bill_inet'],
    shopee: ['cat_shopping', 'sub_shop_home'],
    tokopedia: ['cat_shopping', 'sub_shop_home'],
    obat: ['cat_health', 'sub_hlth_med'],
    apotek: ['cat_health', 'sub_hlth_med'],
    bioskop: ['cat_fun', 'sub_fun_movie'],
  };

  if (type === 'expense') {
    for (const [kw, [catId, subId]] of Object.entries(expenseKeywords)) {
      if (lower.includes(kw)) {
        const foundCat = pool.find((c) => c.id === catId);
        if (foundCat) return { categoryId: foundCat.id, subCategoryId: subId };
      }
    }
  } else {
    if (lower.includes('gaji') || lower.includes('salary')) {
      return { categoryId: 'cat_salary', subCategoryId: 'sub_inc_salary' };
    }
    if (lower.includes('freelance') || lower.includes('proyek') || lower.includes('jual')) {
      return { categoryId: 'cat_side', subCategoryId: 'sub_inc_project' };
    }
  }

  return {
    categoryId: pool[0]?.id,
    subCategoryId: pool[0]?.subCategories[0]?.id,
  };
}

/**
 * Parses natural Indonesian finance messages sent to the Telegram Bot.
 * Examples:
 * - "-25000 kopi susu #gopay"
 * - "-15k+10k makan siang bca"
 * - "/keluar 50000 bensin tunai"
 * - "+5jt gaji bulanan bca"
 * - "/masuk 500rb freelance bca"
 * - "transfer 1000000 bca -> bibit"
 * - "bayar 800rb bca -> cicilan motor"
 * - "/saldo", "/networth", "/budget", "/ringkasan", "/help"
 */
export function parseTelegramMessage(
  rawText: string,
  wallets: Wallet[],
  categories: Category[]
): ParsedTelegramCommand {
  const text = rawText.trim();
  if (!text) return { kind: 'invalid', error: 'Pesan kosong.' };

  const lower = text.toLowerCase();

  // Standard slash commands
  if (/^\/(saldo|dompet|wallet)\b/.test(lower)) return { kind: 'command', command: 'saldo' };
  if (/^\/(networth|kekayaan|aset)\b/.test(lower)) return { kind: 'command', command: 'networth' };
  if (/^\/(budget|anggaran)\b/.test(lower)) return { kind: 'command', command: 'budget' };
  if (/^\/(ringkasan|laporan|report|summary)\b/.test(lower)) return { kind: 'command', command: 'ringkasan' };
  if (/^\/(start|help|bantuan)\b/.test(lower)) return { kind: 'command', command: 'help' };

  const activeWallets = wallets.filter((w) => !w.archived);
  const defaultAssetWallet = pickDefaultWallet(activeWallets);
  if (!defaultAssetWallet) {
    return { kind: 'invalid', error: 'Belum ada dompet yang tersedia.' };
  }

  // Transfer or Debt Payment: "transfer 500000 bca -> gopay" or "bayar 800rb bca -> cc"
  const transferMatch = text.match(/^(?:\/)?(transfer|tf|bayar|cicil)\s+([^\s]+)\s+(.+?)\s*(?:->|=>|ke)\s*(.+)$/i);
  if (transferMatch) {
    const [, action, amountExpr, fromText, toText] = transferMatch;
    const calc = evaluateNumericExpression(amountExpr);
    if (!calc.valid || calc.value <= 0) {
      return { kind: 'invalid', error: `Nominal "${amountExpr}" tidak valid.` };
    }
    const fromWallet = matchWalletByText(fromText, activeWallets) ?? defaultAssetWallet;
    const toWallet = matchWalletByText(toText, activeWallets);
    if (!toWallet || toWallet.id === fromWallet.id) {
      return { kind: 'invalid', error: `Dompet tujuan "${toText}" tidak ditemukan.` };
    }
    const isDebtPay =
      action.toLowerCase() === 'bayar' ||
      action.toLowerCase() === 'cicil' ||
      toWallet.kind === 'liability';

    return {
      kind: 'transaction',
      transaction: {
        type: isDebtPay ? 'debt_payment' : 'transfer',
        amount: calc.value,
        walletId: fromWallet.id,
        toWalletId: toWallet.id,
        note: `${isDebtPay ? 'Bayar' : 'Transfer'} ${fromWallet.name} → ${toWallet.name}`,
      },
    };
  }

  // Expense or Income
  let type: 'expense' | 'income' | null = null;
  let body = text;

  if (/^\/(keluar|out|expense)\s+/i.test(text)) {
    type = 'expense';
    body = text.replace(/^\/(keluar|out|expense)\s+/i, '');
  } else if (/^\/(masuk|in|income)\s+/i.test(text)) {
    type = 'income';
    body = text.replace(/^\/(masuk|in|income)\s+/i, '');
  } else if (text.startsWith('-')) {
    type = 'expense';
    body = text.slice(1).trim();
  } else if (text.startsWith('+')) {
    type = 'income';
    body = text.slice(1).trim();
  }

  if (!type) {
    return {
      kind: 'invalid',
      error:
        'Format tidak dikenali. Contoh: "-25000 kopi #gopay", "+5jt gaji bca", "transfer 500rb bca -> bibit", atau kirim foto/PDF struk!',
    };
  }

  // Extract first token as numeric/calculated expression
  const firstSpace = body.indexOf(' ');
  const amountExpr = firstSpace === -1 ? body : body.slice(0, firstSpace);
  const rest = firstSpace === -1 ? '' : body.slice(firstSpace + 1).trim();

  const calc = evaluateNumericExpression(amountExpr);
  if (!calc.valid || calc.value <= 0) {
    return { kind: 'invalid', error: `Nominal "${amountExpr}" tidak dapat dihitung.` };
  }

  // Check explicit #wallet hashtag first, then scan rest text
  const hashMatch = rest.match(/#([a-zA-Z0-9_-]+)/);
  const wallet =
    (hashMatch ? matchWalletByText(hashMatch[1], activeWallets) : undefined) ??
    matchWalletByText(rest, activeWallets) ??
    defaultAssetWallet;

  const cleanNote = rest.replace(/#[a-zA-Z0-9_-]+/g, '').trim() || (type === 'expense' ? 'Pengeluaran via Telegram' : 'Pemasukan via Telegram');
  const { categoryId, subCategoryId } = matchCategoryByText(cleanNote, categories, type);

  return {
    kind: 'transaction',
    transaction: {
      type,
      amount: calc.value,
      walletId: wallet.id,
      categoryId,
      subCategoryId,
      note: cleanNote,
    },
  };
}
