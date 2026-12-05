import { useId, useState, type ChangeEvent, type KeyboardEvent } from 'react';

export interface NumericInputProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  fallback?: number;
  label?: string;
  unit?: string;
  id?: string;
  name?: string;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
}

function inferDecimals(decimals?: number, step?: number): number {
  if (decimals !== undefined && Number.isInteger(decimals) && decimals >= 0) {
    return decimals;
  }
  if (step !== undefined && Number.isFinite(step) && step > 0 && step < 1) {
    const str = String(step);
    const dot = str.indexOf('.');
    if (dot >= 0) return str.length - dot - 1;
  }
  return 0;
}

function clampAndRound(val: number, min: number | undefined, max: number | undefined, decimals: number): number {
  let clamped = val;
  if (min !== undefined && clamped < min) clamped = min;
  if (max !== undefined && clamped > max) clamped = max;
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
}

function formatDisplay(val: number, decimals: number): string {
  if (!Number.isFinite(val)) return '';
  if (decimals <= 0) return String(Math.round(val));
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(val * factor) / factor;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(decimals);
}

export function NumericInput({
  value,
  onChange,
  min,
  max,
  step,
  decimals,
  fallback,
  label,
  unit,
  id,
  name,
  ariaLabel,
  placeholder,
  disabled = false,
  className = '',
  inputClassName = '',
}: NumericInputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const resolvedDecimals = inferDecimals(decimals, step);

  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');

  const displayValue = focused ? draft : formatDisplay(value, resolvedDecimals);
  const inputMode =
    resolvedDecimals > 0 || (step !== undefined && step < 1) ? 'decimal' : 'numeric';

  const commitDraft = (raw: string): void => {
    const trimmed = raw.trim();
    const parsed = trimmed === '' ? Number.NaN : Number(trimmed);
    const base = Number.isFinite(parsed) ? parsed : (fallback ?? min ?? value);
    const committed = clampAndRound(base, min, max, resolvedDecimals);
    onChange(committed);
  };

  const handleFocus = (): void => {
    setFocused(true);
    setDraft(Number.isFinite(value) ? String(value) : '');
  };

  const handleChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const raw = e.target.value;
    setDraft(raw);

    const trimmed = raw.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;

    const minBound = min ?? -Infinity;
    const maxBound = max ?? Infinity;
    if (parsed >= minBound && parsed <= maxBound) {
      onChange(clampAndRound(parsed, min, max, resolvedDecimals));
    }
  };

  const handleBlur = (): void => {
    setFocused(false);
    commitDraft(draft);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  return (
    <div className={`flex flex-col gap-1.5 min-w-0 ${className}`}>
      {label ? (
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-[#94A3B8] tracking-wide truncate"
        >
          {label}
        </label>
      ) : null}
      <div
        className={`min-h-[44px] w-full rounded-xl bg-[#17202D] border border-[#263449] focus-within:border-[#38BDF8] focus-within:ring-1 focus-within:ring-[#38BDF8]/40 flex items-center px-3 gap-2 transition-colors ${
          disabled ? 'opacity-50 cursor-not-allowed' : ''
        }`}
      >
        <input
          id={inputId}
          name={name}
          type="text"
          inputMode={inputMode}
          aria-label={ariaLabel ?? label}
          value={displayValue}
          placeholder={placeholder}
          disabled={disabled}
          onFocus={handleFocus}
          onChange={handleChange}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className={`w-full min-w-0 bg-transparent text-[#F8FAFC] font-mono-num text-base md:text-sm font-semibold outline-none placeholder:text-[#64748B] ${inputClassName}`}
        />
        {unit ? (
          <span className="text-xs font-mono-num text-[#94A3B8] select-none shrink-0">
            {unit}
          </span>
        ) : null}
      </div>
    </div>
  );
}
