import { formatThousandDots } from '../utils/format';

interface CurrencyInputProps {
  value: number | string | null | undefined;
  onChangeDigits: (digits: string) => void;
  placeholder?: string;
  className?: string;
  required?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  id?: string;
  name?: string;
  zeroAsEmpty?: boolean;
  allowNegative?: boolean;
}

/**
 * Numeric text input that displays Indonesian "." thousand separators (e.g. 1.500.000)
 * while emitting clean digit strings (with optional leading "-" when allowNegative=true).
 */
export function CurrencyInput({
  value,
  onChangeDigits,
  placeholder = '0',
  className = '',
  required,
  disabled,
  ariaLabel,
  id,
  name,
  zeroAsEmpty = false,
  allowNegative = false,
}: CurrencyInputProps) {
  const normalizedInput =
    zeroAsEmpty && (value === 0 || value === '0') ? '' : value;

  let displayValue = '';
  if (allowNegative && normalizedInput === '-') {
    displayValue = '-';
  } else if (
    allowNegative &&
    normalizedInput !== null &&
    normalizedInput !== undefined &&
    String(normalizedInput).trim().startsWith('-')
  ) {
    const absFormatted = formatThousandDots(String(normalizedInput).replace('-', ''));
    displayValue = absFormatted ? `-${absFormatted}` : '-';
  } else {
    displayValue = formatThousandDots(normalizedInput);
  }

  return (
    <input
      id={id}
      name={name}
      type="text"
      inputMode={allowNegative ? 'text' : 'numeric'}
      autoComplete="off"
      required={required}
      disabled={disabled}
      aria-label={ariaLabel}
      value={displayValue}
      placeholder={placeholder}
      onChange={(e) => {
        const raw = e.target.value;
        const isNeg = allowNegative && raw.trimStart().startsWith('-');
        const digits = raw.replace(/\D/g, '');
        if (!digits) {
          onChangeDigits(isNeg ? '-' : '');
          return;
        }
        const stripped = digits.replace(/^0+(?=\d)/, '');
        onChangeDigits(isNeg && stripped !== '0' ? `-${stripped}` : stripped);
      }}
      className={className}
    />
  );
}
