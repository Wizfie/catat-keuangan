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
  accentClass = 'text-foreground',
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
    <div className="rounded-lg border border-border bg-muted/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
          Nominal
          <InfoTooltip
            align="left"
            text="Kalkulator aktif: ketik ekspresi seperti 25k+15k×2, 100000-10%, atau 1.5jt."
          />
        </span>
        <button
          type="button"
          onClick={() => setShowKeypad((v) => !v)}
          className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] font-medium text-card-foreground shadow-2xs transition hover:bg-muted hover:text-foreground"
        >
          <Calculator size={12} />
          {showKeypad ? 'Sembunyikan' : 'Keypad'}
        </button>
      </div>

      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="text-base font-medium text-subtle-foreground">Rp</span>
        <input
          type="text"
          inputMode="text"
          value={formatExpressionForDisplay(expression)}
          onChange={(e) => onChangeExpression(parseExpressionFromDisplay(e.target.value, expression))}
          placeholder="0 atau 25k+15k×2"
          aria-label="Input nominal kalkulator"
          className={`w-full bg-transparent text-2xl font-semibold tracking-tight outline-none tabular-nums placeholder:text-subtle-foreground/70 ${accentClass}`}
        />
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
        {evalResult.valid ? (
          <span className="font-medium text-card-foreground tabular-nums">
            {evalResult.hasOperator ? `= ${formatIDR(evalResult.value)}` : formatIDR(evalResult.value)}
          </span>
        ) : expression.trim() ? (
          <span className="text-expense">Ekspresi belum lengkap</span>
        ) : (
          <span className="text-[11px] text-subtle-foreground tabular-nums">Rp 0</span>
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
              className="rounded-md border border-border bg-card px-1.5 py-0.5 text-[11px] font-medium text-card-foreground transition hover:border-primary-soft-border hover:bg-primary-soft hover:text-primary-soft-foreground"
            >
              +{preset / 1000}k
            </button>
          ))}
        </div>
      </div>

      {showKeypad && (
        <div className="mt-2.5 grid grid-cols-4 gap-1.5 border-t border-border/80 pt-2.5">
          {KEY_ROWS.flat().map((key) => {
            const cls =
              key.kind === 'eq'
                ? 'border-primary bg-primary text-primary-foreground hover:bg-primary-hover'
                : key.kind === 'op'
                  ? 'border-primary-soft-border/80 bg-primary-soft/70 text-primary-soft-foreground hover:bg-primary-soft'
                  : key.kind === 'fn'
                    ? 'border-border bg-muted text-card-foreground hover:bg-muted/70'
                    : 'border-border bg-card text-foreground hover:bg-muted/70';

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
