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
}

/**
 * Numeric text input that displays Indonesian "." thousand separators (e.g. 1.500.000)
 * while emitting clean digit-only strings on change.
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
}: CurrencyInputProps) {
  const normalizedInput =
    zeroAsEmpty && (value === 0 || value === '0') ? '' : value;
  const displayValue = formatThousandDots(normalizedInput);

  return (
    <input
      id={id}
      name={name}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      required={required}
      disabled={disabled}
      aria-label={ariaLabel}
      value={displayValue}
      placeholder={placeholder}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, '');
        if (!digits) {
          onChangeDigits('');
          return;
        }
        const stripped = digits.replace(/^0+(?=\d)/, '');
        onChangeDigits(stripped);
      }}
      className={className}
    />
  );
}
