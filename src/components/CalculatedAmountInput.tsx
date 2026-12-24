import { Calculator, Delete, Equal } from 'lucide-react';
import { useState } from 'react';
import { evaluateNumericExpression } from '../utils/calculator';
import {
  formatExpressionForDisplay,
  formatIDR,
  parseExpressionFromDisplay,
} from '../utils/format';
import { InfoTooltip } from './InfoTooltip';

interface CalculatedAmountInputProps {
  expression: string;
  onChangeExpression: (expr: string) => void;
  accentClass?: string;
  defaultOpenKeypad?: boolean;
}

const KEY_ROWS: Array<Array<{ label: string; value: string; kind?: 'op' | 'fn' | 'eq' }>> = [
  [
    { label: 'C', value: 'CLEAR', kind: 'fn' },
    { label: '÷', value: '÷', kind: 'op' },
    { label: '×', value: '×', kind: 'op' },
    { label: '⌫', value: 'BACK', kind: 'fn' },
  ],
  [
    { label: '7', value: '7' },
    { label: '8', value: '8' },
    { label: '9', value: '9' },
    { label: '-', value: '-', kind: 'op' },
  ],
  [
    { label: '4', value: '4' },
    { label: '5', value: '5' },
    { label: '6', value: '6' },
    { label: '+', value: '+', kind: 'op' },
  ],
  [
    { label: '1', value: '1' },
    { label: '2', value: '2' },
    { label: '3', value: '3' },
    { label: '%', value: '%', kind: 'op' },
  ],
  [
    { label: '0', value: '0' },
    { label: '000', value: '000' },
    { label: '.', value: '.' },
    { label: '=', value: 'EVAL', kind: 'eq' },
  ],
];

export function CalculatedAmountInput({
  expression,
  onChangeExpression,
  accentClass = 'text-zinc-950',
  defaultOpenKeypad = true,
}: CalculatedAmountInputProps) {
  const [showKeypad, setShowKeypad] = useState(defaultOpenKeypad);
  const evalResult = evaluateNumericExpression(expression);

  const handleKeyPress = (val: string) => {
    if (val === 'CLEAR') {
      onChangeExpression('');
      return;
    }
    if (val === 'BACK') {
      onChangeExpression(expression.slice(0, -1));
      return;
    }
    if (val === 'EVAL') {
      if (evalResult.valid && evalResult.value >= 0) {
        onChangeExpression(String(evalResult.value));
      }
      return;
    }

    const isOp = ['+', '-', '×', '÷', '*', '/'].includes(val);
    const lastChar = expression.slice(-1);
    if (isOp && ['+', '-', '×', '÷', '*', '/'].includes(lastChar)) {
      onChangeExpression(expression.slice(0, -1) + val);
      return;
    }
    onChangeExpression(expression + val);
  };

  return (
    <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500">
          Nominal
          <InfoTooltip
            align="left"
            text="Kalkulator aktif: ketik ekspresi seperti 25k+15k×2, 100000-10%, atau 1.5jt."
          />
        </span>
        <button
          type="button"
          onClick={() => setShowKeypad((v) => !v)}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-[11px] font-medium text-zinc-600 shadow-2xs transition hover:bg-zinc-100 hover:text-zinc-900"
        >
          <Calculator size={12} />
          {showKeypad ? 'Sembunyikan' : 'Keypad'}
        </button>
      </div>

      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="text-base font-medium text-zinc-400">Rp</span>
        <input
          type="text"
          inputMode="text"
          value={formatExpressionForDisplay(expression)}
          onChange={(e) => onChangeExpression(parseExpressionFromDisplay(e.target.value, expression))}
          placeholder="0 atau 25k+15k×2"
          aria-label="Input nominal kalkulator"
          className={`w-full bg-transparent text-2xl font-semibold tracking-tight outline-none tabular-nums placeholder:text-zinc-300 ${accentClass}`}
        />
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
        {evalResult.valid ? (
          <span className="font-medium text-zinc-600 tabular-nums">
            {evalResult.hasOperator ? `= ${formatIDR(evalResult.value)}` : formatIDR(evalResult.value)}
          </span>
        ) : expression.trim() ? (
          <span className="text-rose-600">Ekspresi belum lengkap</span>
        ) : (
          <span className="text-[11px] text-zinc-400 tabular-nums">Rp 0</span>
        )}

        <div className="flex gap-1">
          {[10000, 50000, 100000].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                const nextVal = (evalResult.valid ? evalResult.value : 0) + preset;
                onChangeExpression(String(nextVal));
              }}
              className="rounded-md border border-zinc-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-zinc-600 transition hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
            >
              +{preset / 1000}k
            </button>
          ))}
        </div>
      </div>

      {showKeypad && (
        <div className="mt-2.5 grid grid-cols-4 gap-1.5 border-t border-zinc-200/80 pt-2.5">
          {KEY_ROWS.flat().map((key) => {
            const cls =
              key.kind === 'eq'
                ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                : key.kind === 'op'
                  ? 'border-blue-200/80 bg-blue-50/70 text-blue-700 hover:bg-blue-100/80'
                  : key.kind === 'fn'
                    ? 'border-zinc-200 bg-zinc-100 text-zinc-700 hover:bg-zinc-200/70'
                    : 'border-zinc-200 bg-white text-zinc-900 hover:bg-zinc-50';

            return (
              <button
                key={key.label}
                type="button"
                onClick={() => handleKeyPress(key.value)}
                className={`flex h-9 items-center justify-center rounded-md border text-sm font-medium shadow-2xs transition active:scale-[0.98] ${cls}`}
              >
                {key.value === 'BACK' ? (
                  <Delete size={15} />
                ) : key.value === 'EVAL' ? (
                  <Equal size={15} />
                ) : (
                  key.label
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
