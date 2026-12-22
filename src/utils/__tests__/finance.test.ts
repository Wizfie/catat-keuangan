import { describe, expect, it } from 'vitest';
import { createDemoSeedData } from '../../data/seedData';
import { evaluateNumericExpression } from '../calculator';
import { computeBudgetStatuses, computeNetWorth, computeWeeklySpending } from '../financeCalc';
import { parsePlainTextReceipt } from '../receiptParser';
import { parseTelegramMessage } from '../telegramParser';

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
});
