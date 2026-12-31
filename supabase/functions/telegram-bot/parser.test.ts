import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { transformSync } from 'esbuild';
import { describe, expect, it } from 'vitest';

interface SubCategoryRow {
  id: string;
  name: string;
}

interface WalletRow {
  id: string;
  user_id: string;
  name: string;
  kind: 'asset' | 'liability';
  sub_type: string;
  balance: number | string;
  include_in_net_worth?: boolean | null;
  archived?: boolean;
}

interface CategoryRow {
  id: string;
  name: string;
  type: 'expense' | 'income';
  sub_categories: SubCategoryRow[] | null;
}

interface ParsedTx {
  type: 'expense' | 'income' | 'transfer' | 'debt_payment';
  amount: number;
  wallet: WalletRow;
  toWallet?: WalletRow;
  category?: CategoryRow;
  subCategory?: SubCategoryRow;
  categoryConfident?: boolean;
  note: string;
  txDate?: string;
}

interface ParserApi {
  splitMessageSections: (raw: string) => string[];
  extractExactAmountFromSection: (raw: string) => number;
  detectCommaIntent: (sections: string[]) => {
    intent:
      | 'expense'
      | 'income'
      | 'transfer'
      | 'debt_payment'
      | 'receivable_create'
      | 'receivable_partial'
      | 'receivable_settle';
    explicit: boolean;
    receivableKind?: 'business' | 'personal';
    rest: string[];
  } | null;
  parseNaturalMessage: (
    rawText: string,
    wallets: WalletRow[],
    categories: CategoryRow[],
    todayIso?: string
  ) => { ok: true; data: ParsedTx } | { ok: false; error?: string };
  parseCreateReceivableMessage: (
    rawText: string,
    todayIso: string
  ) =>
    | {
        ok: true;
        kind: 'business' | 'personal';
        amount: number;
        counterparty: string;
        description: string;
        dueDate: string | null;
      }
    | { ok: false; error: string };
  parseReceivablePartialComma: (
    sections: string[]
  ) => { ok: true; amount: number; targetName: string } | { ok: false; error: string };
  HELP_TEXT: string;
}

function loadBotParser(): ParserApi {
  const source = readFileSync(resolve(__dirname, 'index.ts'), 'utf8');

  const sliceBetween = (startMarker: string, endMarker: string): string => {
    const start = source.indexOf(startMarker);
    if (start < 0) throw new Error(`Start marker not found: ${startMarker}`);
    const end = source.indexOf(endMarker, start);
    if (end < 0) throw new Error(`End marker not found: ${endMarker}`);
    return source.slice(start, end);
  };

  const tsSnippet = [
    sliceBetween('interface SubCategoryRow', 'interface ReceiptParsed'),
    sliceBetween('const KEYWORD_MAP:', 'const BOILERPLATE_LINE_RE'),
    sliceBetween('function parseUnitToken(', '// Non-AI Indonesian Screenshot Text Parser'),
    sliceBetween('const HELP_TEXT =', 'function formatReceivableCard('),
    `return {
      splitMessageSections,
      extractExactAmountFromSection,
      detectCommaIntent,
      parseNaturalMessage,
      parseCreateReceivableMessage,
      parseReceivablePartialComma,
      HELP_TEXT,
    };`,
  ].join('\n\n');

  const { code } = transformSync(tsSnippet, { loader: 'ts', target: 'es2022' });
  const factory = new Function(code) as () => ParserApi;
  return factory();
}

const parser = loadBotParser();
const TODAY = '2026-12-31';

const WALLETS: WalletRow[] = [
  { id: 'w_cash', user_id: 'u1', name: 'Cash', kind: 'asset', sub_type: 'cash', balance: 500000 },
  { id: 'w_gopay', user_id: 'u1', name: 'GoPay', kind: 'asset', sub_type: 'ewallet', balance: 300000 },
  { id: 'w_bca', user_id: 'u1', name: 'Bank BCA', kind: 'asset', sub_type: 'bank', balance: 10000000 },
  { id: 'w_bibit', user_id: 'u1', name: 'Bibit', kind: 'asset', sub_type: 'investment', balance: 5000000 },
  { id: 'w_cc', user_id: 'u1', name: 'Kartu Kredit', kind: 'liability', sub_type: 'credit_card', balance: 1500000 },
];

const CATEGORIES: CategoryRow[] = [
  {
    id: 'c_food',
    name: 'Makanan & Minuman',
    type: 'expense',
    sub_categories: [
      { id: 's_eat', name: 'Makan' },
      { id: 's_coffee', name: 'Kopi' },
    ],
  },
  {
    id: 'c_shop',
    name: 'Belanja',
    type: 'expense',
    sub_categories: [{ id: 's_groc', name: 'Sembako' }],
  },
  {
    id: 'c_bill',
    name: 'Tagihan',
    type: 'expense',
    sub_categories: [{ id: 's_pln', name: 'Listrik' }],
  },
  {
    id: 'c_salary',
    name: 'Gaji',
    type: 'income',
    sub_categories: [],
  },
  {
    id: 'c_freelance',
    name: 'Freelance',
    type: 'income',
    sub_categories: [],
  },
];

describe('telegram-bot comma section parser', () => {
  describe('splitMessageSections & numeric commas', () => {
    it('keeps commas inside numeric literals intact', () => {
      expect(parser.splitMessageSections('masuk, 1,5jt, bca, gaji, bonus')).toEqual([
        'masuk',
        '1,5jt',
        'bca',
        'gaji',
        'bonus',
      ]);
      expect(parser.splitMessageSections('keluar, 50,000, gopay, makan')).toEqual([
        'keluar',
        '50,000',
        'gopay',
        'makan',
      ]);
      expect(parser.splitMessageSections('piutang, 12,5rb, Pak Budi, token pln')).toEqual([
        'piutang',
        '12,5rb',
        'Pak Budi',
        'token pln',
      ]);
      expect(parser.splitMessageSections('kopi, 10,5k, gopay')).toEqual([
        'kopi',
        '10,5k',
        'gopay',
      ]);
      expect(parser.splitMessageSections('keluar,50,000,gopay,makan')).toEqual([
        'keluar',
        '50,000',
        'gopay',
        'makan',
      ]);
      expect(parser.splitMessageSections('keluar, 1,250,000, bca, belanja')).toEqual([
        'keluar',
        '1,250,000',
        'bca',
        'belanja',
      ]);
      expect(parser.splitMessageSections('keluar, 1.500,50, gopay, kopi')).toEqual([
        'keluar',
        '1.500,50',
        'gopay',
        'kopi',
      ]);
    });

    it('keeps legacy single-section messages with only numeric commas unsplit', () => {
      expect(parser.splitMessageSections('kopi 1,5jt gopay')).toEqual(['kopi 1,5jt gopay']);
      expect(parser.splitMessageSections('kopi 50,000 gopay')).toEqual(['kopi 50,000 gopay']);
      expect(parser.splitMessageSections('kopi 18k gopay')).toEqual(['kopi 18k gopay']);
    });

    it('extracts exact numeric amounts accurately', () => {
      expect(parser.extractExactAmountFromSection('1,5jt')).toBe(1_500_000);
      expect(parser.extractExactAmountFromSection('12,5rb')).toBe(12_500);
      expect(parser.extractExactAmountFromSection('10,5k')).toBe(10_500);
      expect(parser.extractExactAmountFromSection('50,000')).toBe(50_000);
      expect(parser.extractExactAmountFromSection('Rp 1,250,000')).toBe(1_250_000);
      expect(parser.extractExactAmountFromSection('1.500,50')).toBe(1_501);
      expect(parser.extractExactAmountFromSection('beli 2 roti')).toBe(0);
    });
  });

  describe('transactions with comma separator', () => {
    it('parses expense with wallet, category, note, and optional date', () => {
      const res = parser.parseNaturalMessage('keluar, 50,000, gopay, makan, warteg bu sri, kemarin', WALLETS, CATEGORIES, TODAY);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.type).toBe('expense');
        expect(res.data.amount).toBe(50_000);
        expect(res.data.wallet.id).toBe('w_gopay');
        expect(res.data.category?.id).toBe('c_food');
        expect(res.data.subCategory?.id).toBe('s_eat');
        expect(res.data.note).toBe('Warteg bu sri');
        expect(res.data.txDate).toBe('2026-12-30');
      }
    });

    it('does not flip explicit expense into income when note contains "gaji"', () => {
      const res = parser.parseNaturalMessage('keluar, 50rb, cash, buat gaji tim', WALLETS, CATEGORIES, TODAY);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.type).toBe('expense');
        expect(res.data.amount).toBe(50_000);
        expect(res.data.wallet.id).toBe('w_cash');
        expect(res.data.note).toBe('Buat gaji tim');
      }
    });

    it('does not add numbers inside note when pure nominal section exists', () => {
      const res = parser.parseNaturalMessage('keluar, 50rb, gopay, beli 2 roti', WALLETS, CATEGORIES, TODAY);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.amount).toBe(50_000);
        expect(res.data.note).toBe('Beli 2 roti');
      }
    });

    it('parses income with 1,5jt decimal comma', () => {
      const res = parser.parseNaturalMessage('masuk, 1,5jt, bca, freelance, klien Budi', WALLETS, CATEGORIES, TODAY);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.type).toBe('income');
        expect(res.data.amount).toBe(1_500_000);
        expect(res.data.wallet.id).toBe('w_bca');
        expect(res.data.category?.id).toBe('c_freelance');
        expect(res.data.note).toBe('Klien Budi');
      }
    });

    it('handles "trx, masuk, ..." and "trx, 50rb, cash, makan"', () => {
      const inc = parser.parseNaturalMessage('trx, masuk, 5jt, bca, gaji', WALLETS, CATEGORIES, TODAY);
      expect(inc.ok).toBe(true);
      if (inc.ok) {
        expect(inc.data.type).toBe('income');
        expect(inc.data.amount).toBe(5_000_000);
      }

      const exp = parser.parseNaturalMessage('trx, 50rb, cash, makan', WALLETS, CATEGORIES, TODAY);
      expect(exp.ok).toBe(true);
      if (exp.ok) {
        expect(exp.data.type).toBe('expense');
        expect(exp.data.amount).toBe(50_000);
        expect(exp.data.wallet.id).toBe('w_cash');
      }
    });

    it('parses transfer and auto-upgrades asset->liability transfer to debt_payment', () => {
      const tf = parser.parseNaturalMessage('tf, 500rb, bca, bibit, nabung bulanan', WALLETS, CATEGORIES, TODAY);
      expect(tf.ok).toBe(true);
      if (tf.ok) {
        expect(tf.data.type).toBe('transfer');
        expect(tf.data.amount).toBe(500_000);
        expect(tf.data.wallet.id).toBe('w_bca');
        expect(tf.data.toWallet?.id).toBe('w_bibit');
        expect(tf.data.note).toBe('Nabung bulanan');
      }

      const cc = parser.parseNaturalMessage('tf, 1jt, bca, cc', WALLETS, CATEGORIES, TODAY);
      expect(cc.ok).toBe(true);
      if (cc.ok) {
        expect(cc.data.type).toBe('debt_payment');
        expect(cc.data.wallet.id).toBe('w_bca');
        expect(cc.data.toWallet?.id).toBe('w_cc');
      }
    });

    it('parses debt payment (utang/bayar utang/lunas utang) and rejects missing liability wallet', () => {
      const debt = parser.parseNaturalMessage('utang, 1,5jt, bca, cc, cicilan januari', WALLETS, CATEGORIES, TODAY);
      expect(debt.ok).toBe(true);
      if (debt.ok) {
        expect(debt.data.type).toBe('debt_payment');
        expect(debt.data.amount).toBe(1_500_000);
        expect(debt.data.wallet.id).toBe('w_bca');
        expect(debt.data.toWallet?.id).toBe('w_cc');
        expect(debt.data.note).toBe('Cicilan januari');
      }

      const debtOnlyLiab = parser.parseNaturalMessage('bayar utang, 300rb, cc', WALLETS, CATEGORIES, TODAY);
      expect(debtOnlyLiab.ok).toBe(true);
      if (debtOnlyLiab.ok) {
        expect(debtOnlyLiab.data.type).toBe('debt_payment');
        expect(debtOnlyLiab.data.wallet.id).toBe('w_cash');
        expect(debtOnlyLiab.data.toWallet?.id).toBe('w_cc');
      }

      // Must NOT misroute "utang, 500rb, bca, Budi" into expense
      const bad = parser.parseNaturalMessage('utang, 500rb, bca, Budi', WALLETS, CATEGORIES, TODAY);
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.error).toContain('piutang');

      // "lunas utang, ..." must classify as debt_payment, NOT receivable_settle
      expect(parser.detectCommaIntent(parser.splitMessageSections('lunas utang, 1jt, bca, cc'))?.intent).toBe(
        'debt_payment'
      );
    });
  });

  describe('receivables (piutang) with comma separator', () => {
    it('defaults to business kind and keeps multi-word names and due dates accurate', () => {
      const res = parser.parseCreateReceivableMessage(
        'piutang, 150rb, Pak Budi Santoso, token pln, tempo 5 jan',
        TODAY
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.kind).toBe('business');
        expect(res.amount).toBe(150_000);
        expect(res.counterparty).toBe('Pak Budi Santoso');
        expect(res.description).toBe('Token pln');
        expect(res.dueDate).toBe('2027-01-05');
      }
    });

    it('supports personal kind, decimal amounts, standalone date, and comma descriptions', () => {
      const res = parser.parseCreateReceivableMessage(
        'piutang, pribadi, 12,5rb, Andi, pinjam makan, kopi, 7 hari',
        TODAY
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.kind).toBe('personal');
        expect(res.amount).toBe(12_500);
        expect(res.counterparty).toBe('Andi');
        expect(res.description).toBe('Pinjam makan, kopi');
        expect(res.dueDate).toBe('2027-01-07');
      }
    });

    it('routes cicil piutang and lunas with comma separator', () => {
      const cicil = parser.detectCommaIntent(parser.splitMessageSections('cicil piutang, 50rb, Budi'));
      expect(cicil?.intent).toBe('receivable_partial');
      if (cicil) {
        expect(parser.parseReceivablePartialComma(cicil.rest)).toEqual({
          ok: true,
          amount: 50_000,
          targetName: 'Budi',
        });
      }

      const cicilReversed = parser.detectCommaIntent(parser.splitMessageSections('cicil piutang, Pak Budi, 12,5rb'));
      expect(cicilReversed?.intent).toBe('receivable_partial');
      if (cicilReversed) {
        expect(parser.parseReceivablePartialComma(cicilReversed.rest)).toEqual({
          ok: true,
          amount: 12_500,
          targetName: 'Pak Budi',
        });
      }

      const lunas = parser.detectCommaIntent(parser.splitMessageSections('lunas, Budi'));
      expect(lunas?.intent).toBe('receivable_settle');
      expect(lunas?.rest).toEqual(['Budi']);
    });
  });

  describe('backward compatibility (legacy messages without section commas)', () => {
    it('parses legacy expense, income, transfer, debt, and numeric-comma messages', () => {
      const e1 = parser.parseNaturalMessage('kopi 18k gopay', WALLETS, CATEGORIES, TODAY);
      expect(e1.ok && e1.data.type === 'expense' && e1.data.amount === 18_000 && e1.data.wallet.id === 'w_gopay').toBe(true);

      const e2 = parser.parseNaturalMessage('kopi 10,5k gopay', WALLETS, CATEGORIES, TODAY);
      expect(e2.ok && e2.data.type === 'expense' && e2.data.amount === 10_500 && e2.data.wallet.id === 'w_gopay').toBe(true);

      const e3 = parser.parseNaturalMessage('makan 50,000 cash', WALLETS, CATEGORIES, TODAY);
      expect(e3.ok && e3.data.type === 'expense' && e3.data.amount === 50_000 && e3.data.wallet.id === 'w_cash').toBe(true);

      const i1 = parser.parseNaturalMessage('masuk 1,5jt gaji bca', WALLETS, CATEGORIES, TODAY);
      expect(i1.ok && i1.data.type === 'income' && i1.data.amount === 1_500_000 && i1.data.wallet.id === 'w_bca').toBe(true);

      const t1 = parser.parseNaturalMessage('tf 500k bca ke bibit', WALLETS, CATEGORIES, TODAY);
      expect(t1.ok && t1.data.type === 'transfer' && t1.data.amount === 500_000 && t1.data.toWallet?.id === 'w_bibit').toBe(true);

      const d1 = parser.parseNaturalMessage('bayar 1jt bca ke cc', WALLETS, CATEGORIES, TODAY);
      expect(d1.ok && d1.data.type === 'debt_payment' && d1.data.amount === 1_000_000 && d1.data.toWallet?.id === 'w_cc').toBe(true);

      const r1 = parser.parseCreateReceivableMessage('piutang 150rb Pak Budi token pln tempo 5 jan', TODAY);
      expect(r1.ok).toBe(true);
      if (r1.ok) {
        expect(r1.kind).toBe('business');
        expect(r1.amount).toBe(150_000);
        expect(r1.counterparty).toBe('Pak Budi');
        expect(r1.dueDate).toBe('2027-01-05');
      }
    });

    it('documents comma format and numeric comma safety in HELP_TEXT', () => {
      expect(parser.HELP_TEXT).toContain('Format Koma');
      expect(parser.HELP_TEXT).toContain('keluar, 50rb, cash, makan, warteg');
      expect(parser.HELP_TEXT).toContain('piutang, 150rb, Pak Budi');
      expect(parser.HELP_TEXT).toContain('1,5jt');
      expect(parser.HELP_TEXT).toContain('50,000');
    });
  });
});
