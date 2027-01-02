import { describe, expect, it } from 'vitest';
import { createDemoSeedData } from '../../data/seedData';
import { evaluateNumericExpression } from '../calculator';
import {
  computeBudgetStatuses,
  computeMonthlySummary,
  computeNetWorth,
  computeWeeklySpending,
  pickDefaultWallet,
  sortWalletsForSelect,
} from '../financeCalc';
import {
  formatExpressionForDisplay,
  formatIDR,
  formatThousandDots,
  getPeriodMonthKey,
  getPeriodRange,
  isDateInPeriod,
  parseExpressionFromDisplay,
  parseThousandDots,
} from '../format';
import {
  DEFAULT_SHOP_PROFILE,
  computeThermalTotals,
  parseMarketplaceTextToThermal,
  pruneExpiredThermalHistory,
  type ThermalHistoryEntry,
} from '../thermalReceipt';
import { parsePlainTextReceipt } from '../receiptParser';
import { parseTelegramMessage } from '../telegramParser';
import {
  computeReceivablesSummary,
  computeReceivableStatus,
  type ReceivableItem,
} from '../../services/receivablesSync';
import { computeBusinessReview } from '../businessReview';

describe('Calculated Numeric Input', () => {
  it('evaluates basic math with operator precedence', () => {
    expect(evaluateNumericExpression('15000 + 25000 × 2')).toEqual({
      valid: true,
      value: 65000,
      hasOperator: true,
    });
    expect(evaluateNumericExpression('(100000 - 20000) ÷ 4')).toEqual({
      valid: true,
      value: 20000,
      hasOperator: true,
    });
  });

  it('supports percentages and Indonesian suffixes (k/rb/jt)', () => {
    expect(evaluateNumericExpression('100000-10%').value).toBe(90000);
    expect(evaluateNumericExpression('25k+15rb').value).toBe(40000);
    expect(evaluateNumericExpression('1.5jt').value).toBe(1500000);
  });

  it('handles division by zero and trailing operator gracefully', () => {
    expect(evaluateNumericExpression('50000/0').valid).toBe(false);
    expect(evaluateNumericExpression('50000+').value).toBe(50000);
  });
});

describe('Net Worth & Budgets', () => {
  const seed = createDemoSeedData();

  it('computes Net Worth = Total Assets - Total Liabilities', () => {
    const nw = computeNetWorth(seed.wallets);
    expect(nw.totalAssets).toBe(850_000 + 14_750_000 + 1_240_000 + 28_500_000);
    expect(nw.totalLiabilities).toBe(2_350_000 + 6_400_000);
    expect(nw.netWorth).toBe(nw.totalAssets - nw.totalLiabilities);
  });

  it('detects exceeded and warning budgets including sub-category rules', () => {
    const curMonth = seed.transactions[0].date.slice(0, 7);
    const statuses = computeBudgetStatuses(seed.budgets, seed.transactions, seed.categories, curMonth);
    const coffee = statuses.find((s) => s.budget.id === 'b_coffee');
    expect(coffee?.status).toBe('exceeded');
    expect(coffee?.percent).toBe(115);

    const food = statuses.find((s) => s.budget.id === 'b_food');
    expect(food?.status).toBe('warning');
  });

  it('computes Monday-Sunday weekly spending and comparison vs last week', () => {
    const sampleTxs = [
      { ...seed.transactions[2], id: 'w1', type: 'expense' as const, amount: 100_000, date: '2026-12-21' }, // Mon
      { ...seed.transactions[2], id: 'w2', type: 'expense' as const, amount: 50_000, date: '2026-12-22' },  // Tue
      { ...seed.transactions[2], id: 'p1', type: 'expense' as const, amount: 100_000, date: '2026-12-16' }, // Prev Wed
    ];
    const weekly = computeWeeklySpending(sampleTxs, new Date(2026, 11, 22));
    expect(weekly.weekStart).toBe('2026-12-21');
    expect(weekly.weekEnd).toBe('2026-12-27');
    expect(weekly.thisWeekTotal).toBe(150_000);
    expect(weekly.lastWeekTotal).toBe(100_000);
    expect(weekly.deltaPercent).toBe(50);
    expect(weekly.daily).toHaveLength(7);
    expect(weekly.daily[1].isToday).toBe(true);
  });
});

describe('Telegram Bot & Receipt Parser', () => {
  const seed = createDemoSeedData();

  it('parses expense with calculated amount and #wallet tag', () => {
    const res = parseTelegramMessage('-15k+20k kopi susu #gopay', seed.wallets, seed.categories);
    expect(res.kind).toBe('transaction');
    expect(res.transaction?.type).toBe('expense');
    expect(res.transaction?.amount).toBe(35000);
    expect(res.transaction?.walletId).toBe('w_gopay');
    expect(res.transaction?.subCategoryId).toBe('sub_food_coffee');
  });

  it('parses transfer and debt payment commands', () => {
    const tf = parseTelegramMessage('transfer 1jt bca -> bibit', seed.wallets, seed.categories);
    expect(tf.transaction?.type).toBe('transfer');
    expect(tf.transaction?.amount).toBe(1_000_000);
    expect(tf.transaction?.walletId).toBe('w_bca');
    expect(tf.transaction?.toWalletId).toBe('w_bibit');

    const pay = parseTelegramMessage('bayar 800rb bca -> motor', seed.wallets, seed.categories);
    expect(pay.transaction?.type).toBe('debt_payment');
    expect(pay.transaction?.toWalletId).toBe('w_loan_motor');
  });

  it('parses plain text receipt files offline', () => {
    const receiptText = `KOPI KENANGAN JAKARTA\nEs Kopi Susu 22.000\nRoti Bakar 18.000\nGrand Total: Rp 40.000\nBayar: GoPay`;
    const parsed = parsePlainTextReceipt(
      receiptText,
      'struk.txt',
      'text/plain',
      seed.wallets,
      seed.categories
    );
    expect(parsed.merchant).toContain('KOPI KENANGAN');
    expect(parsed.totalAmount).toBe(40000);
    expect(parsed.walletId).toBe('w_gopay');
    expect(parsed.subCategoryId).toBe('sub_food_coffee');
  });

  it('parses GoPay/QRIS & BCA mobile screenshot OCR text without AI', () => {
    const qrisText = `Pembayaran Berhasil\n22 Des 2026 14:35 WIB\nMerchant:\nFore Coffee Sudirman\nTotal Bayar\nRp 38.000\nMetode Pembayaran: GoPay\nSaldo tersisa Rp 1.202.000`;
    const qris = parsePlainTextReceipt(qrisText, 'ss.png', 'image/png', seed.wallets, seed.categories);
    expect(qris.type).toBe('expense');
    expect(qris.merchant).toBe('Fore Coffee Sudirman');
    expect(qris.totalAmount).toBe(38000);
    expect(qris.date).toBe('2026-12-22');
    expect(qris.time).toBe('14:35');
    expect(qris.walletId).toBe('w_gopay');
    expect(qris.subCategoryId).toBe('sub_food_coffee');

    const incomingText = `Transfer Masuk Berhasil\n22/12/2026 09:10\nNominal\nRp 2.500.000,00\nBank BCA`;
    const inc = parsePlainTextReceipt(incomingText, 'bca.png', 'image/png', seed.wallets, seed.categories);
    expect(inc.type).toBe('income');
    expect(inc.totalAmount).toBe(2500000);
    expect(inc.date).toBe('2026-12-22');
    expect(inc.time).toBe('09:10');
    expect(inc.walletId).toBe('w_bca');

    const pdamText = `10:09\n5G 36\nPembayaran Berhasil\nAETRA TANGERANG\n19 Des 2026 17:47 WIB\nTotal Bayar Rp 83.730`;
    const pdam = parsePlainTextReceipt(pdamText, 'aetra.png', 'image/png', seed.wallets, seed.categories);
    expect(pdam.merchant).toBe('AETRA TANGERANG');
    expect(pdam.totalAmount).toBe(83730);
    expect(pdam.date).toBe('2026-12-19');
    expect(pdam.time).toBe('17:47');
    expect(pdam.subCategoryId).toBe('sub_bill_water');
  });
});

describe('Monthly Cutoff Period', () => {
  it('computes calendar ranges when cutoff is 1 and shifted cycles when cutoff > 1', () => {
    expect(getPeriodRange('2026-12', 1)).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(getPeriodRange('2026-12', 25)).toEqual({ start: '2026-11-25', end: '2026-12-24' });
    expect(getPeriodRange('2027-01', 25)).toEqual({ start: '2026-12-25', end: '2027-01-24' });

    expect(getPeriodMonthKey('2026-11-24', 25)).toBe('2026-11');
    expect(getPeriodMonthKey('2026-11-25', 25)).toBe('2026-12');
    expect(getPeriodMonthKey('2026-12-24', 25)).toBe('2026-12');
    expect(getPeriodMonthKey('2026-12-25', 25)).toBe('2027-01');

    expect(isDateInPeriod('2026-11-25', '2026-12', 25)).toBe(true);
    expect(isDateInPeriod('2026-12-24', '2026-12', 25)).toBe(true);
    expect(isDateInPeriod('2026-12-25', '2026-12', 25)).toBe(false);
  });

  it('aggregates monthly summary strictly within the configured cutoff cycle', () => {
    const txs = [
      { id: '1', type: 'expense' as const, amount: 100000, walletId: 'w_bca', date: '2026-11-24', time: '08:00', note: '', source: 'web' as const, createdAt: '', updatedAt: '' },
      { id: '2', type: 'expense' as const, amount: 250000, walletId: 'w_bca', date: '2026-11-25', time: '08:00', note: '', source: 'web' as const, createdAt: '', updatedAt: '' },
      { id: '3', type: 'income' as const, amount: 1000000, walletId: 'w_bca', date: '2026-12-24', time: '08:00', note: '', source: 'web' as const, createdAt: '', updatedAt: '' },
      { id: '4', type: 'expense' as const, amount: 50000, walletId: 'w_bca', date: '2026-12-25', time: '08:00', note: '', source: 'web' as const, createdAt: '', updatedAt: '' },
    ];
    const dec = computeMonthlySummary(txs, '2026-12', 25);
    expect(dec.income).toBe(1000000);
    expect(dec.expense).toBe(250000);
    expect(dec.transactionCount).toBe(2);
  });
});

describe('Thermal PPOB / Bill Parser', () => {
  it('parses AETRA Tangerang Shopee screenshot without redundant rows or SALIN noise', () => {
    const ocr = `
      AETRA TANGERANG
      No. Pelanggan
      6312959124
      Nama Pelanggan
      MUCHAMAD MASDUKI
      Periode Tagihan
      202612
      Total Tagihan
      Rp191.717
      Informasi Pembayaran
      Metode Pembayaran
      Saldo ShopeePay
      Tagihan
      Rp190.717
      Biaya Admin
      Rp1.000
      Total Pembayaran
      Rp191.717
      No. Pesanan 2797735509256527276 SALIN
      Waktu Pemesanan 20 Des 2026 09:58
    `;
    const res = parseMarketplaceTextToThermal(ocr, 'aetra.jpg', 2500);
    expect(res.kind).toBe('bill');
    expect(res.serviceTitle).toBe('AETRA TANGERANG');
    expect(res.orderNumber).toBe('2797735509256527276');
    expect(res.date).toBe('2026-12-20');
    expect(res.time).toBe('09:58');
    expect(res.billAmount).toBe(190717);
    // Preset defaultAdminFee (2500) overrides receipt's admin fee (1000)
    expect(res.adminFee).toBe(2500);
    expect(computeThermalTotals(res).grandTotal).toBe(193217);
    expect(res.detailRows.map((r) => [r.label, r.value])).toEqual([
      ['No. Pelanggan', '6312959124'],
      ['Nama', 'MUCHAMAD MASDUKI'],
      ['Periode', '202612'],
    ]);

    // When defaultAdminFee is 0 (not set), keeps parsed admin fee from receipt
    const resNoDefault = parseMarketplaceTextToThermal(ocr, 'aetra.jpg', 0);
    expect(resNoDefault.adminFee).toBe(1000);
    expect(computeThermalTotals(resNoDefault).grandTotal).toBe(191717);

    // When includeReceiptAdminInTotal is checked: receipt admin (1.000) folds into Tagihan (191.717),
    // and Biaya Admin takes preset defaultAdminFee (2.500) -> Total = 194.217
    const resIncluded = parseMarketplaceTextToThermal(ocr, 'aetra.jpg', 2500, true);
    expect(resIncluded.billAmount).toBe(190717);
    expect(resIncluded.receiptAdminFee).toBe(1000);
    expect(resIncluded.adminFee).toBe(2500);
    expect(computeThermalTotals(resIncluded).subtotal).toBe(191717);
    expect(computeThermalTotals(resIncluded).grandTotal).toBe(194217);

    // When defaultAdminFee is 0 AND includeReceiptAdminInTotal is true -> no double-counting
    const resIncludedZeroDefault = parseMarketplaceTextToThermal(ocr, 'aetra.jpg', 0, true);
    expect(resIncludedZeroDefault.adminFee).toBe(0);
    expect(computeThermalTotals(resIncludedZeroDefault).subtotal).toBe(191717);
    expect(computeThermalTotals(resIncludedZeroDefault).grandTotal).toBe(191717);
  });

  it('parses Tagihan PLN with wrapped name and applies default admin fee if missing', () => {
    const ocr = `
      Tagihan PLN
      IDPEL
      546401484816
      Nama
      MUSHOLLA AL-
      ISTIQOMAH
      Total Lembar Tagihan
      1
      BL/TH
      DES26
      RP TAG PLN
      Rp68.886
      Total Tagihan
      Rp69.886
      Deskripsi Tagihan (1 Bulan)
      Tagihan:
      Rp68.886
      BL/TH:
      DES26
    `;
    const res = parseMarketplaceTextToThermal(ocr, 'pln.jpg', 2500);
    expect(res.kind).toBe('bill');
    expect(res.serviceTitle).toBe('TAGIHAN PLN');
    expect(res.billAmount).toBe(68886);
    expect(res.adminFee).toBe(2500);
    expect(computeThermalTotals(res).grandTotal).toBe(71386);
    expect(res.detailRows.map((r) => [r.label, r.value])).toEqual([
      ['IDPEL', '546401484816'],
      ['Nama', 'MUSHOLLA AL-ISTIQOMAH'],
      ['BL/TH', 'DES26'],
    ]);

    // When includeReceiptAdminInTotal is true, infers the Rp 1.000 receipt admin gap (69.886 - 68.886)
    const resIncluded = parseMarketplaceTextToThermal(ocr, 'pln.jpg', 2500, true);
    expect(resIncluded.receiptAdminFee).toBe(1000);
    expect(resIncluded.adminFee).toBe(2500);
    expect(computeThermalTotals(resIncluded).subtotal).toBe(69886);
    expect(computeThermalTotals(resIncluded).grandTotal).toBe(72386);

    // When ignoreDiscount is true, voucher/discount does not reduce grandTotal
    const ocrWithVoucher = `${ocr}\nVoucher Shopee\nRp5.000`;
    const resWithDiscount = parseMarketplaceTextToThermal(ocrWithVoucher, 'pln.jpg', 2500, true, false);
    expect(resWithDiscount.discount).toBe(5000);
    expect(computeThermalTotals(resWithDiscount).effectiveDiscount).toBe(5000);
    expect(computeThermalTotals(resWithDiscount).grandTotal).toBe(67386);

    const resIgnoreDiscount = parseMarketplaceTextToThermal(ocrWithVoucher, 'pln.jpg', 2500, true, true);
    expect(resIgnoreDiscount.discount).toBe(5000);
    expect(computeThermalTotals(resIgnoreDiscount).effectiveDiscount).toBe(0);
    expect(computeThermalTotals(resIgnoreDiscount).grandTotal).toBe(72386);
  });

  it('auto-prunes thermal receipt history older than 1 year (365 days)', () => {
    const now = Date.parse('2026-12-22T08:00:00Z');
    const mk = (id: string, daysAgo: number): ThermalHistoryEntry => ({
      id,
      printedAt: new Date(now - daysAgo * 24 * 60 * 60 * 1000).toISOString(),
      mode: 'text',
      paperWidth: '58',
      fontSize: 'md',
      profileSnapshot: DEFAULT_SHOP_PROFILE,
    });
    const result = pruneExpiredThermalHistory([mk('recent', 10), mk('edge', 364), mk('expired', 366)], now);
    expect(result.map((r) => r.id)).toEqual(['recent', 'edge']);
  });
});

describe('Indonesian Thousand Separator Formatting', () => {
  it('formats IDR and digit strings with dot separators', () => {
    expect(formatIDR(1500000)).toBe('Rp 1.500.000');
    expect(formatIDR(-250000)).toBe('-Rp 250.000');
    expect(formatThousandDots(0)).toBe('0');
    expect(formatThousandDots('001500000')).toBe('1.500.000');
    expect(formatThousandDots('')).toBe('');
    expect(parseThousandDots('Rp 1.500.000')).toBe(1500000);
    expect(parseThousandDots('')).toBe(0);
  });

  it('formats calculator expressions with dots without breaking decimals or shorthands', () => {
    expect(formatExpressionForDisplay('50000')).toBe('50.000');
    expect(formatExpressionForDisplay('1500000+25000×2')).toBe('1.500.000+25.000×2');
    expect(formatExpressionForDisplay('1.5jt')).toBe('1.5jt');
    expect(formatExpressionForDisplay('25k+15000')).toBe('25k+15.000');
    expect(formatExpressionForDisplay('100000-10%')).toBe('100.000-10%');

    // Typing "0" at end of formatted "50.000"
    expect(parseExpressionFromDisplay('50.0000', '50000')).toBe('500000');
    // Backspace from "50.000" -> "50.00"
    expect(parseExpressionFromDisplay('50.00', '50000')).toBe('5000');
    // Typing decimal shorthand "1" -> "1." -> "1.5" -> "1.25"
    expect(parseExpressionFromDisplay('1.', '1')).toBe('1.');
    expect(parseExpressionFromDisplay('1.5', '1.')).toBe('1.5');
    expect(parseExpressionFromDisplay('1.25', '1.2')).toBe('1.25');
    // Non-dotted token before decimal token does not shift index
    expect(parseExpressionFromDisplay('25k+1.50', '25k+1.5')).toBe('25k+1.50');
    // Pasting formatted Indonesian numbers
    expect(parseExpressionFromDisplay('1.500.000', '')).toBe('1500000');
    expect(parseExpressionFromDisplay('50.000', '')).toBe('50000');
  });
});

describe('Receivables (Piutang) Helpers', () => {
  it('computes open, partial, settled, overdue, and business totals accurately', () => {
    const items: ReceivableItem[] = [
      {
        id: 'r1',
        kind: 'business',
        counterparty: 'Toko A',
        description: 'Token PLN',
        amount: 500_000,
        paidAmount: 200_000,
        payments: [],
        status: computeReceivableStatus(500_000, 200_000),
        startDate: '2026-12-01',
        dueDate: '2026-12-10',
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'r2',
        kind: 'personal',
        counterparty: 'Andi',
        description: 'Pinjam makan',
        amount: 100_000,
        paidAmount: 0,
        payments: [],
        status: computeReceivableStatus(100_000, 0),
        startDate: '2026-12-20',
        dueDate: '2026-12-30',
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'r3',
        kind: 'business',
        counterparty: 'Toko B',
        description: 'PDAM',
        amount: 150_000,
        paidAmount: 150_000,
        payments: [],
        status: computeReceivableStatus(150_000, 150_000),
        startDate: '2026-12-01',
        createdAt: '',
        updatedAt: '',
      },
    ];

    expect(items[0].status).toBe('partial');
    expect(items[1].status).toBe('open');
    expect(items[2].status).toBe('settled');

    const summary = computeReceivablesSummary(items, '2026-12-24');
    expect(summary.totalOpen).toBe(400_000);
    expect(summary.businessOpen).toBe(300_000);
    expect(summary.businessOpenCount).toBe(1);
    expect(summary.personalOpen).toBe(100_000);
    expect(summary.personalOpenCount).toBe(1);
    expect(summary.openCount).toBe(2);
    expect(summary.overdueCount).toBe(1);
    expect(summary.settledCount).toBe(1);
  });
});

describe('Asset Checklist Toggle, Negative Balance & Rekap Usaha', () => {
  it('excludes hidden asset wallets from Net Worth and preserves negative asset balances', () => {
    const iso = '2026-12-25T00:00:00Z';
    const nw = computeNetWorth([
      {
        id: 'w_biz',
        name: 'BUSSINES',
        kind: 'asset',
        subType: 'bank',
        balance: 17_000_000,
        includeInNetWorth: true,
        color: '#2563eb',
        icon: 'Landmark',
        createdAt: iso,
        updatedAt: iso,
      },
      {
        id: 'w_cash',
        name: 'Cash',
        kind: 'asset',
        subType: 'cash',
        balance: -500_000,
        includeInNetWorth: true,
        color: '#10b981',
        icon: 'Banknote',
        createdAt: iso,
        updatedAt: iso,
      },
      {
        id: 'w_savings',
        name: 'Tabungan Darurat',
        kind: 'asset',
        subType: 'savings',
        balance: 10_000_000,
        includeInNetWorth: false,
        color: '#6366f1',
        icon: 'PiggyBank',
        createdAt: iso,
        updatedAt: iso,
      },
    ]);

    expect(nw.totalAssets).toBe(16_500_000);
    expect(nw.excludedAssets).toBe(10_000_000);
    expect(nw.netWorth).toBe(16_500_000);
    expect(nw.includedAssetWallets).toHaveLength(2);
    expect(nw.excludedAssetWallets).toHaveLength(1);
  });

  it('computes Rekap Usaha accurately with pending tgl 26 salary, separate supplier debt, and negative Cash', () => {
    // Case 1: Pending tgl 26 salary (5.5jt) in bank, not yet added to Cash (2.5jt)
    const c1 = computeBusinessReview({
      periodKey: '2026-12',
      totalCash: 24_000_000,
      remainingPersonalBalance: 2_500_000,
      pendingSalary: 5_500_000,
      receivables: 1_000_000,
      ccDue: 0,
      businessDebt: 0,
      priorCapital: 15_000_000,
    });
    expect(c1.pureBusinessCash).toBe(16_000_000);
    expect(c1.netBusinessPosition).toBe(17_000_000);
    expect(c1.profit).toBe(2_000_000);
    expect(c1.readyToClose).toBe(true);

    // Case 2: Continue-minus personal Cash (-500rb) + CC (300rb) + separate Supplier Debt (200rb) + Receivables (1jt)
    const c2 = computeBusinessReview({
      periodKey: '2026-12',
      totalCash: 16_000_000,
      remainingPersonalBalance: -500_000,
      pendingSalary: 0,
      receivables: 1_000_000,
      ccDue: 300_000,
      businessDebt: 200_000,
      priorCapital: 15_000_000,
    });
    expect(c2.pureBusinessCash).toBe(16_500_000);
    expect(c2.totalLiabilities).toBe(500_000);
    expect(c2.netBusinessPosition).toBe(17_000_000);
    expect(c2.personalDeficit).toBe(500_000);
    expect(c2.profit).toBe(2_000_000);
    expect(c2.readyToClose).toBe(true);
  });

  it('prioritizes Cash/Tunai wallet over Investment as default and in dropdown ordering', () => {
    const iso = '2026-12-27T00:00:00Z';
    const wallets = [
      {
        id: 'w_inv',
        name: 'Bibit Reksadana',
        kind: 'asset' as const,
        subType: 'investment' as const,
        balance: 50_000_000,
        includeInNetWorth: false,
        color: '#8b5cf6',
        icon: 'TrendingUp',
        createdAt: iso,
        updatedAt: iso,
      },
      {
        id: 'w_biz',
        name: 'BUSSINES',
        kind: 'asset' as const,
        subType: 'bank' as const,
        balance: 15_000_000,
        color: '#2563eb',
        icon: 'Landmark',
        createdAt: iso,
        updatedAt: iso,
      },
      {
        id: 'w_cash',
        name: 'Dompet Tunai',
        kind: 'asset' as const,
        subType: 'cash' as const,
        balance: 2_500_000,
        color: '#10b981',
        icon: 'Banknote',
        createdAt: iso,
        updatedAt: iso,
      },
    ];

    expect(pickDefaultWallet(wallets)?.id).toBe('w_cash');
    expect(sortWalletsForSelect(wallets).map((w) => w.id)).toEqual(['w_cash', 'w_biz', 'w_inv']);
  });
});
