import React, { useEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { useSettings } from '../../context/SettingsContext';
import {
  autoMaskDateInput,
  formatDateBySetting,
  parseDisplayDateToIso
} from '../../utils/dateFormatUtils';

export interface DateInputProps {
  value?: string | null;
  onChange: (isoValue: string) => void;
  placeholder?: string;
  style?: React.CSSProperties;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  ariaLabel?: string;
  onFocus?: React.FocusEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
}

/**
 * Locale-independent date input storing ISO `YYYY-MM-DD` while displaying/typing
 * in the workspace's configured `dateFormat` alongside a calendar picker button.
 */
export const DateInput: React.FC<DateInputProps> = ({
  value,
  onChange,
  placeholder,
  style,
  className,
  disabled = false,
  required = false,
  id,
  ariaLabel,
  onFocus,
  onBlur
}) => {
  const { dateFormat } = useSettings();
  const nativePickerRef = useRef<HTMLInputElement>(null);
  const [textVal, setTextVal] = useState<string>(() => formatDateBySetting(value, dateFormat));
  const [hasInvalid, setHasInvalid] = useState(false);

  const normalizedIso = value && /^\d{4}-\d{2}-\d{2}/.test(String(value).trim())
    ? String(value).trim().slice(0, 10)
    : '';

  useEffect(() => {
    setTextVal(formatDateBySetting(normalizedIso, dateFormat));
    setHasInvalid(false);
  }, [normalizedIso, dateFormat]);

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const masked = autoMaskDateInput(e.target.value, dateFormat);
    setTextVal(masked);

    if (!masked.trim()) {
      setHasInvalid(false);
      if (normalizedIso) onChange('');
      return;
    }

    if (masked.length === 10) {
      const iso = parseDisplayDateToIso(masked, dateFormat);
      if (iso) {
        setHasInvalid(false);
        if (iso !== normalizedIso) onChange(iso);
      } else {
        setHasInvalid(true);
      }
    } else {
      setHasInvalid(false);
    }
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    const clean = textVal.trim();
    if (!clean) {
      setHasInvalid(false);
      if (normalizedIso) onChange('');
    } else {
      const iso = parseDisplayDateToIso(clean, dateFormat);
      if (iso) {
        setTextVal(formatDateBySetting(iso, dateFormat));
        setHasInvalid(false);
        if (iso !== normalizedIso) onChange(iso);
      } else {
        setTextVal(formatDateBySetting(normalizedIso, dateFormat));
        setHasInvalid(false);
      }
    }
    onBlur?.(e);
  };

  const openNativePicker = () => {
    if (disabled || !nativePickerRef.current) return;
    const picker = nativePickerRef.current as HTMLInputElement & { showPicker?: () => void };
    if (typeof picker.showPicker === 'function') {
      try {
        picker.showPicker();
        return;
      } catch {
        // Fallback when browser denies showPicker outside direct gesture
      }
    }
    picker.focus();
    picker.click();
  };

  return (
    <div
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        width: style?.width || '100%',
        minWidth: 0
      }}
    >
      <input
        id={id}
        type="text"
        inputMode="numeric"
        value={textVal}
        disabled={disabled}
        required={required}
        aria-label={ariaLabel}
        placeholder={placeholder || dateFormat}
        className={className}
        onFocus={onFocus}
        onChange={handleTextChange}
        onBlur={handleBlur}
        style={{
          fontVariantNumeric: 'tabular-nums',
          boxSizing: 'border-box',
          ...style,
          width: '100%',
          paddingRight: '1.9rem',
          ...(hasInvalid ? { borderColor: 'var(--danger)' } : {})
        }}
      />

      <input
        ref={nativePickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled}
        value={normalizedIso}
        onChange={(e) => {
          const picked = e.target.value;
          setHasInvalid(false);
          setTextVal(formatDateBySetting(picked, dateFormat));
          onChange(picked);
        }}
        style={{
          position: 'absolute',
          right: '4px',
          top: '50%',
          transform: 'translateY(-50%)',
          width: '22px',
          height: '22px',
          opacity: 0,
          pointerEvents: 'none',
          margin: 0,
          padding: 0,
          border: 'none'
        }}
      />

      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        aria-label="Open calendar"
        onClick={openNativePicker}
        style={{
          position: 'absolute',
          right: '5px',
          top: '50%',
          transform: 'translateY(-50%)',
          width: '22px',
          height: '22px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          border: 'none',
          background: 'transparent',
          color: 'var(--text-muted)',
          cursor: disabled ? 'not-allowed' : 'pointer',
          padding: 0,
          margin: 0,
          borderRadius: '4px'
        }}
      >
        <Calendar size={14} />
      </button>
    </div>
  );
};

export default DateInput;
