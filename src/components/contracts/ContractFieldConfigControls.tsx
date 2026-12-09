import type { ReactNode } from 'react';
import {
  AlignLeft,
  Asterisk,
  Calendar,
  Hash,
  List,
  Phone,
  Type
} from 'lucide-react';
import type { ContractManualFieldType } from '../../types';
import { sanitizePhoneInput } from '../../utils/formUtils';

export const FIELD_TYPE_ITEMS: Array<{ value: ContractManualFieldType; label: string; icon: ReactNode }> = [
  { value: 'text', label: 'Text', icon: <Type size={13} /> },
  { value: 'phone', label: 'Phone', icon: <Phone size={13} /> },
  { value: 'currency', label: 'Currency', icon: <span style={{ fontSize: '0.78rem', fontWeight: 600, lineHeight: 1 }}>₫</span> },
  { value: 'number', label: 'Number', icon: <Hash size={13} /> },
  { value: 'date', label: 'Date', icon: <Calendar size={13} /> },
  { value: 'textarea', label: 'Textarea', icon: <AlignLeft size={13} /> },
  { value: 'select', label: 'Select', icon: <List size={13} /> }
];

export interface ContractFieldConfigControlsProps {
  type: ContractManualFieldType;
  required: boolean;
  defaultValue: string;
  defaultToday?: boolean;
  optionsText: string;
  isBuiltinManualField?: boolean;
  readOnly?: boolean;
  betweenSlot?: ReactNode;
  onChangeType: (nextType: ContractManualFieldType) => void;
  onToggleRequired: () => void;
  onChangeDefaultValue: (val: string) => void;
  onToggleDefaultToday: () => void;
  onChangeOptionsText: (val: string) => void;
}

/**
 * Shared compact icon-first configuration controls for both creating (SmartFieldPicker)
 * and editing (ChipInlinePopover) template-local manual Contract fields.
 */
export default function ContractFieldConfigControls({
  type,
  required,
  defaultValue,
  defaultToday = false,
  optionsText,
  isBuiltinManualField = false,
  readOnly = false,
  betweenSlot,
  onChangeType,
  onToggleRequired,
  onChangeDefaultValue,
  onToggleDefaultToday,
  onChangeOptionsText
}: ContractFieldConfigControlsProps) {
  return (
    <>
      {/* Row 1: 7-Icon Type Segmented Tray + Required (*) Toggle */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
        {!isBuiltinManualField ? (
          <div
            role="group"
            aria-label="Field type"
            style={{
              background: 'var(--neutral-bg)',
              padding: '2px',
              borderRadius: '7px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '2px'
            }}
          >
            {FIELD_TYPE_ITEMS.map(item => {
              const isActive = type === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  title={item.label}
                  aria-label={item.label}
                  aria-pressed={isActive}
                  onClick={readOnly ? undefined : () => onChangeType(item.value)}
                  style={{
                    width: '26px',
                    height: '24px',
                    borderRadius: '5px',
                    border: 'none',
                    background: isActive ? '#ffffff' : 'transparent',
                    color: isActive ? 'var(--text-primary)' : 'var(--text-muted)',
                    boxShadow: isActive ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: readOnly ? 'default' : 'pointer',
                    padding: 0,
                    margin: 0
                  }}
                >
                  {item.icon}
                </button>
              );
            })}
          </div>
        ) : (
          <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Required</span>
        )}

        <button
          type="button"
          aria-pressed={required}
          aria-label={required ? 'Required' : 'Optional'}
          title={required ? 'Required' : 'Optional'}
          onClick={readOnly ? undefined : onToggleRequired}
          style={{
            width: '28px',
            height: '28px',
            borderRadius: '6px',
            border: `1px solid ${required ? 'rgba(220, 38, 38, 0.3)' : 'var(--neutral-border)'}`,
            background: required ? 'rgba(220, 38, 38, 0.08)' : 'transparent',
            color: required ? 'var(--danger)' : 'var(--text-muted)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: readOnly ? 'default' : 'pointer',
            padding: 0,
            margin: 0,
            flexShrink: 0
          }}
        >
          <Asterisk size={13} />
        </button>
      </div>

      {betweenSlot}

      {/* Conditional Select Options + Flat Default Value (+ Today for Date) */}
      {!isBuiltinManualField && (
        <>
          {type === 'select' && (
            <input
              type="text"
              aria-label="Options"
              readOnly={readOnly}
              value={optionsText}
              placeholder={readOnly ? 'None' : 'Options: Option 1, Option 2...'}
              onChange={readOnly ? undefined : (e) => onChangeOptionsText(e.target.value)}
              style={{
                width: '100%',
                height: '32px',
                fontSize: '0.79rem',
                padding: '0 0.5rem',
                boxSizing: 'border-box',
                ...(readOnly ? { background: 'var(--neutral-bg)' } : {})
              }}
            />
          )}

          <div style={{ position: 'relative' }}>
            <input
              type={type === 'phone' ? 'tel' : 'text'}
              inputMode={type === 'phone' ? 'tel' : undefined}
              aria-label="Default Value"
              readOnly={readOnly}
              value={defaultValue}
              disabled={!readOnly && type === 'date' && defaultToday}
              placeholder={type === 'date' && defaultToday ? 'Today' : readOnly ? 'None' : 'Optional'}
              onChange={
                readOnly
                  ? undefined
                  : (e) =>
                      onChangeDefaultValue(type === 'phone' ? sanitizePhoneInput(e.target.value) : e.target.value)
              }
              style={{
                width: '100%',
                height: '32px',
                boxSizing: 'border-box',
                fontSize: '0.79rem',
                padding: type === 'date' ? '0 3.4rem 0 0.5rem' : '0 3.5rem 0 0.5rem',
                ...(readOnly ? { background: 'var(--neutral-bg)' } : {})
              }}
            />
            {type === 'date' ? (
              <button
                type="button"
                aria-pressed={defaultToday}
                onClick={readOnly ? undefined : onToggleDefaultToday}
                style={{
                  position: 'absolute',
                  right: '5px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  fontSize: '0.68rem',
                  fontWeight: 600,
                  padding: '2px 6px',
                  borderRadius: '4px',
                  border: 'none',
                  background: defaultToday ? 'rgba(16, 163, 163, 0.12)' : 'var(--neutral-bg)',
                  color: defaultToday ? 'var(--primary)' : 'var(--text-muted)',
                  cursor: readOnly ? 'default' : 'pointer',
                  margin: 0
                }}
              >
                Today
              </button>
            ) : (
              <span
                style={{
                  position: 'absolute',
                  right: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  fontSize: '0.68rem',
                  color: 'var(--text-muted)',
                  pointerEvents: 'none',
                  userSelect: 'none'
                }}
              >
                Default
              </span>
            )}
          </div>
        </>
      )}
    </>
  );
}
