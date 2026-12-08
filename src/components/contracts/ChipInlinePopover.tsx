import { useState, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import ReactDOM from 'react-dom';
import {
  AlignLeft,
  ArrowLeftRight,
  Asterisk,
  Calendar,
  Hash,
  List,
  Trash2,
  Type
} from 'lucide-react';
import type {
  ContractAutoFieldDef,
  ContractFieldDef,
  ContractManualFieldType,
  DateDisplayFormat,
  MasterList,
  ContractMasterSlot,
  NumberingResetCycle,
  NumberingRule,
  TextTransformMode
} from '../../types';
import { formatDocumentNumber, sanitizeSeriesKey, validateNumberingPattern } from '../../utils/numberingUtils';
import {
  evaluateSafeFormula,
  generateUniqueContractKey,
  insertFormulaTokenAtCursor,
  validateFormulaExpression
} from '../../utils/contractUtils';
import { formatIsoNumber } from '../../utils/formUtils';
import type { MergeChipAttrs, MergeChipMarks } from './tiptap/ContractEditorContext';

const PATTERN_TOKENS = ['{SEQ:3}', '{SEQ}', '{YYYY}', '{YY}', '{MM}', '{DD}'];
const FORMULA_OPERATORS = ['+', '-', '*', '/', '(', ')'];

const FIELD_TYPE_ITEMS: Array<{ value: ContractManualFieldType; label: string; icon: ReactNode }> = [
  { value: 'text', label: 'Text', icon: <Type size={13} /> },
  { value: 'currency', label: 'Currency', icon: <span style={{ fontSize: '0.78rem', fontWeight: 600, lineHeight: 1 }}>₫</span> },
  { value: 'number', label: 'Number', icon: <Hash size={13} /> },
  { value: 'date', label: 'Date', icon: <Calendar size={13} /> },
  { value: 'textarea', label: 'Textarea', icon: <AlignLeft size={13} /> },
  { value: 'select', label: 'Select', icon: <List size={13} /> }
];

const TEXT_CASE_ITEMS: Array<{ value: TextTransformMode; code: string; label: string }> = [
  { value: 'normal', code: 'Aa', label: 'Normal' },
  { value: 'uppercase', code: 'AA', label: 'UPPERCASE' },
  { value: 'title', code: 'Ab', label: 'Title Case' }
];

interface ChipInlinePopoverProps {
  isOpen: boolean;
  anchorRect: DOMRect | null;
  chipAttrs: MergeChipAttrs | null;
  chipMarks: MergeChipMarks;
  masterLists: MasterList[];
  masterSlots: ContractMasterSlot[];
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
  numericVars: Record<string, number>;
  numberingRule: NumberingRule;
  isChildTemplate?: boolean;
  parentPreviewNumber?: string;
  onClose: () => void;
  onUpdateChipAttrs: (patch: Partial<MergeChipAttrs>) => void;
  onToggleMark: (mark: 'bold' | 'italic' | 'underline') => void;
  onUpdateFieldDef: (key: string, patch: Partial<ContractFieldDef>) => void;
  onUpdateAutoFieldDef: (key: string, patch: Partial<ContractAutoFieldDef>) => void;
  onRenameLabel: (newLabel: string) => void;
  onChangeNumbering: (rule: NumberingRule) => void;
  onReplaceChip: () => void;
  onRemoveChip: () => void;
}

/**
 * Compact inline popover anchored to a clicked merge chip for adjusting formatting, defaults, formulas, numbering rule, or removing the chip.
 */
export default function ChipInlinePopover({
  isOpen,
  anchorRect,
  chipAttrs,
  chipMarks,
  masterLists,
  masterSlots,
  fields,
  autoFields,
  numericVars,
  numberingRule,
  isChildTemplate = false,
  parentPreviewNumber,
  onClose,
  onUpdateChipAttrs,
  onToggleMark,
  onUpdateFieldDef,
  onUpdateAutoFieldDef,
  onRenameLabel,
  onChangeNumbering,
  onReplaceChip,
  onRemoveChip
}: ChipInlinePopoverProps) {
  const exprInputRef = useRef<HTMLInputElement | null>(null);
  const [textTransform, setTextTransform] = useState<TextTransformMode>('normal');
  const [dateFormat, setDateFormat] = useState<DateDisplayFormat>('dd/mm/yyyy');
  const [patternFocused, setPatternFocused] = useState(false);
  const [exprFocused, setExprFocused] = useState(false);
  const [labelDraft, setLabelDraft] = useState('');
  const [labelFocused, setLabelFocused] = useState(false);
  const [optionsDraft, setOptionsDraft] = useState('');

  const fieldDef = chipAttrs?.source === 'field' ? fields.find(f => f.key === chipAttrs.fieldKey) : undefined;
  const isBuiltinManualField =
    fieldDef?.key === 'expiry_date' ||
    fieldDef?.key === 'parent_document_number' ||
    fieldDef?.key === 'parent_document_date';
  const autoDef = (chipAttrs?.source === 'formula' || chipAttrs?.source === 'currency_words' || chipAttrs?.source === 'auto_number')
    ? autoFields.find(a => a.key === chipAttrs.fieldKey)
    : undefined;
  const currentLabel = fieldDef?.label || autoDef?.label || chipAttrs?.label || '';

  useEffect(() => {
    if (!isOpen || !chipAttrs) return;
    setTextTransform(chipAttrs.textTransform || 'normal');
    setDateFormat(chipAttrs.dateFormat || 'dd/mm/yyyy');
    setPatternFocused(false);
    setExprFocused(false);
    setLabelDraft(currentLabel);
    setLabelFocused(false);
  }, [isOpen, chipAttrs, currentLabel]);

  useEffect(() => {
    if (!isOpen || !chipAttrs) return;
    setOptionsDraft((fieldDef?.options || []).join(', '));
  }, [isOpen, chipAttrs?.chipId, fieldDef?.key]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !labelFocused) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, labelFocused, onClose]);

  if (!isOpen || !anchorRect || !chipAttrs) return null;

  const canRenameLabel =
    (chipAttrs.source === 'field' && Boolean(fieldDef) && !isBuiltinManualField) ||
    ((chipAttrs.source === 'formula' || chipAttrs.source === 'currency_words') && Boolean(autoDef));

  const commitLabelRename = () => {
    const trimmed = labelDraft.trim();
    if (!trimmed) {
      setLabelDraft(currentLabel);
      return;
    }
    const allKeys = [...fields.map(f => f.key), ...autoFields.map(a => a.key)];
    const expectedKey = generateUniqueContractKey(trimmed, allKeys, chipAttrs.fieldKey);
    if (trimmed !== currentLabel || expectedKey !== chipAttrs.fieldKey) {
      onRenameLabel(trimmed);
    }
  };

  const handleInsertFormulaToken = (token: string) => {
    if (!autoDef) return;
    const input = exprInputRef.current;
    const next = insertFormulaTokenAtCursor(
      autoDef.expression || '',
      token,
      input?.selectionStart ?? null,
      input?.selectionEnd ?? null
    );
    onUpdateAutoFieldDef(autoDef.key, { expression: next.value });
    requestAnimationFrame(() => {
      if (exprInputRef.current) {
        exprInputRef.current.focus();
        exprInputRef.current.setSelectionRange(next.cursorPos, next.cursorPos);
      }
    });
  };

  const width = 296;
  const top = Math.min(anchorRect.bottom + 6, Math.max(16, window.innerHeight - 260));
  const left = Math.max(12, Math.min(anchorRect.left, window.innerWidth - width - 12));

  const isNumericField = fieldDef?.type === 'number' || fieldDef?.type === 'currency';
  let isDateField = fieldDef?.type === 'date' || chipAttrs.source === 'auto_date';
  if (chipAttrs.source === 'master' && chipAttrs.slotId) {
    const slot = masterSlots.find(s => s.id === chipAttrs.slotId);
    const list = slot ? masterLists.find(l => l.code.toLowerCase() === slot.listCode.toLowerCase()) : undefined;
    const mField = list?.fields.find(f => f.key === chipAttrs.fieldKey);
    if (mField?.type === 'date') isDateField = true;
  }

  const numericVariables = [
    ...fields.filter(f => f.type === 'number' || f.type === 'currency'),
    ...autoFields.filter(a => a.kind === 'formula' && a.key !== chipAttrs.fieldKey)
  ];

  const showTextTransform =
    (chipAttrs.source === 'master' || chipAttrs.source === 'field' || chipAttrs.source === 'currency_words') &&
    !isDateField &&
    !isNumericField;

  const markButtonStyle = (active: boolean): CSSProperties => ({
    width: '24px',
    height: '24px',
    borderRadius: '5px',
    border: `1px solid ${active ? 'var(--text-primary)' : 'var(--neutral-border)'}`,
    background: active ? 'var(--neutral-bg)' : 'transparent',
    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
    fontSize: '0.76rem',
    cursor: 'pointer',
    margin: 0,
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  });

  return ReactDOM.createPortal(
    <>
      <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9998 }} />
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: `${top}px`,
          left: `${left}px`,
          width: `${width}px`,
          background: 'var(--neutral-card)',
          borderRadius: '10px',
          border: '1px solid var(--neutral-border)',
          boxShadow: '0 14px 30px -6px rgba(15, 23, 42, 0.18)',
          padding: '0.75rem 0.85rem',
          zIndex: 9999,
          display: 'flex',
          flexDirection: 'column',
          gap: '0.55rem'
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
            paddingBottom: '0.5rem',
            borderBottom: '1px solid var(--neutral-border)'
          }}
        >
          {canRenameLabel ? (
            <input
              type="text"
              aria-label="Field name"
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              onFocus={() => setLabelFocused(true)}
              onBlur={() => {
                setLabelFocused(false);
                commitLabelRename();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  e.stopPropagation();
                  setLabelDraft(currentLabel);
                  e.currentTarget.blur();
                }
              }}
              onMouseEnter={(e) => {
                if (!labelFocused) e.currentTarget.style.borderColor = 'var(--neutral-border)';
              }}
              onMouseLeave={(e) => {
                if (!labelFocused) e.currentTarget.style.borderColor = 'transparent';
              }}
              style={{
                flex: 1,
                minWidth: 0,
                width: '100%',
                fontSize: '0.85rem',
                fontWeight: 600,
                color: 'var(--text-primary)',
                padding: '0.16rem 0.32rem',
                margin: '0 0 0 -0.32rem',
                borderRadius: '5px',
                border: labelFocused ? '1px solid var(--primary)' : '1px solid transparent',
                background: labelFocused ? '#ffffff' : 'transparent',
                boxShadow: 'none'
              }}
            />
          ) : (
            <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {chipAttrs.label}
            </span>
          )}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', flexShrink: 0 }}>
            <button
              type="button"
              aria-label="Bold"
              aria-pressed={chipMarks.bold}
              onClick={() => onToggleMark('bold')}
              style={{ ...markButtonStyle(chipMarks.bold), fontWeight: 700 }}
            >
              B
            </button>
            <button
              type="button"
              aria-label="Italic"
              aria-pressed={chipMarks.italic}
              onClick={() => onToggleMark('italic')}
              style={{ ...markButtonStyle(chipMarks.italic), fontStyle: 'italic', fontFamily: 'serif' }}
            >
              I
            </button>
            <button
              type="button"
              aria-label="Underline"
              aria-pressed={chipMarks.underline}
              onClick={() => onToggleMark('underline')}
              style={{ ...markButtonStyle(chipMarks.underline), textDecoration: 'underline' }}
            >
              U
            </button>
          </div>
        </div>

        {/* Row 1: 6-Icon Type Segmented Tray + Required (*) Toggle */}
        {fieldDef && (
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
                  const isActive = fieldDef.type === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      title={item.label}
                      aria-label={item.label}
                      aria-pressed={isActive}
                      onClick={() =>
                        onUpdateFieldDef(fieldDef.key, {
                          type: item.value,
                          ...(item.value !== 'date' ? { defaultToday: false } : {})
                        })
                      }
                      style={{
                        width: '28px',
                        height: '24px',
                        borderRadius: '5px',
                        border: 'none',
                        background: isActive ? '#ffffff' : 'transparent',
                        color: isActive ? 'var(--text-primary)' : 'var(--text-muted)',
                        boxShadow: isActive ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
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
              aria-pressed={Boolean(fieldDef.required)}
              aria-label={fieldDef.required ? 'Required' : 'Optional'}
              title={fieldDef.required ? 'Required' : 'Optional'}
              onClick={() => onUpdateFieldDef(fieldDef.key, { required: !fieldDef.required })}
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '6px',
                border: `1px solid ${fieldDef.required ? 'rgba(220, 38, 38, 0.3)' : 'var(--neutral-border)'}`,
                background: fieldDef.required ? 'rgba(220, 38, 38, 0.08)' : 'transparent',
                color: fieldDef.required ? 'var(--danger)' : 'var(--text-muted)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                padding: 0,
                margin: 0,
                flexShrink: 0
              }}
            >
              <Asterisk size={13} />
            </button>
          </div>
        )}

        {/* Row 2: Segmented Text Case or Compact Date Format */}
        {showTextTransform && (
          <div
            role="group"
            aria-label="Text case"
            style={{
              background: 'var(--neutral-bg)',
              padding: '2px',
              borderRadius: '7px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '2px',
              alignSelf: 'flex-start'
            }}
          >
            {TEXT_CASE_ITEMS.map(item => {
              const isActive = textTransform === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  title={item.label}
                  aria-label={item.label}
                  aria-pressed={isActive}
                  onClick={() => {
                    setTextTransform(item.value);
                    onUpdateChipAttrs({ textTransform: item.value });
                  }}
                  style={{
                    height: '24px',
                    padding: '0 0.6rem',
                    borderRadius: '5px',
                    border: 'none',
                    background: isActive ? '#ffffff' : 'transparent',
                    color: isActive ? 'var(--text-primary)' : 'var(--text-muted)',
                    boxShadow: isActive ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
                    fontSize: '0.74rem',
                    fontWeight: isActive ? 600 : 500,
                    cursor: 'pointer',
                    margin: 0
                  }}
                >
                  {item.code}
                </button>
              );
            })}
          </div>
        )}

        {isDateField && (
          <select
            aria-label="Date Format"
            value={dateFormat}
            onChange={(e) => {
              const next = e.target.value as DateDisplayFormat;
              setDateFormat(next);
              onUpdateChipAttrs({ dateFormat: next });
            }}
            style={{ height: '30px', fontSize: '0.78rem', padding: '0 0.45rem' }}
          >
            <option value="dd/mm/yyyy">DD/MM/YYYY</option>
            <option value="vn_short">DD tháng MM năm YYYY</option>
            <option value="vn_long">ngày DD tháng MM năm YYYY</option>
            <option value="en_long">Month DD, YYYY</option>
          </select>
        )}

        {/* Row 3: Select Options & Flat Default Value (+ Today for Date) */}
        {fieldDef && !isBuiltinManualField && (
          <>
            {fieldDef.type === 'select' && (
              <input
                type="text"
                aria-label="Options"
                value={optionsDraft}
                placeholder="Options: Option 1, Option 2..."
                onChange={(e) => {
                  const val = e.target.value;
                  setOptionsDraft(val);
                  onUpdateFieldDef(fieldDef.key, {
                    options: val.split(',').map(s => s.trim()).filter(Boolean)
                  });
                }}
                style={{ height: '32px', fontSize: '0.79rem', padding: '0 0.5rem', boxSizing: 'border-box' }}
              />
            )}

            <div style={{ position: 'relative' }}>
              <input
                type="text"
                aria-label="Default Value"
                value={fieldDef.defaultValue || ''}
                disabled={fieldDef.type === 'date' && Boolean(fieldDef.defaultToday)}
                placeholder={fieldDef.type === 'date' && fieldDef.defaultToday ? 'Today' : 'Optional'}
                onChange={(e) => onUpdateFieldDef(fieldDef.key, { defaultValue: e.target.value })}
                style={{
                  height: '32px',
                  boxSizing: 'border-box',
                  fontSize: '0.79rem',
                  padding: fieldDef.type === 'date' ? '0 3.4rem 0 0.5rem' : '0 3.5rem 0 0.5rem'
                }}
              />
              {fieldDef.type === 'date' ? (
                <button
                  type="button"
                  aria-pressed={Boolean(fieldDef.defaultToday)}
                  onClick={() => onUpdateFieldDef(fieldDef.key, { defaultToday: !fieldDef.defaultToday })}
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
                    background: fieldDef.defaultToday ? 'rgba(16, 163, 163, 0.12)' : 'var(--neutral-bg)',
                    color: fieldDef.defaultToday ? 'var(--primary)' : 'var(--text-muted)',
                    cursor: 'pointer',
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

        {/* Formula Settings */}
        {chipAttrs.source === 'formula' && autoDef && (() => {
          const expr = autoDef.expression || '';
          const formulaError = validateFormulaExpression(expr, numericVariables.map(v => v.key));
          const liveVal =
            !formulaError && expr.trim()
              ? evaluateSafeFormula(expr, numericVars)
              : null;
          return (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.2rem', gap: '0.5rem' }}>
                <label className="form-label" style={{ fontSize: '0.73rem', margin: 0 }}>Expression</label>
                {liveVal !== null && (
                  <span style={{ fontSize: '0.76rem', fontWeight: 600, fontFamily: 'monospace', color: 'var(--text-primary)' }}>
                    = {formatIsoNumber(String(Math.round(liveVal)))}
                  </span>
                )}
              </div>
              <input
                ref={exprInputRef}
                type="text"
                value={expr}
                onFocus={() => setExprFocused(true)}
                onBlur={() => setExprFocused(false)}
                onChange={(e) => onUpdateAutoFieldDef(autoDef.key, { expression: e.target.value })}
                placeholder="e.g. area_ha * unit_price * 12"
                style={{ fontSize: '0.8rem', padding: '0.35rem 0.5rem', fontFamily: 'monospace' }}
              />

              {numericVariables.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '0.35rem' }}>
                  {numericVariables.map(v => (
                    <button
                      key={v.key}
                      type="button"
                      title={`${v.label} (${v.key})`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleInsertFormulaToken(v.key)}
                      style={{
                        fontSize: '0.71rem',
                        padding: '0.12rem 0.4rem',
                        borderRadius: '4px',
                        border: 'none',
                        background: 'var(--neutral-bg)',
                        color: 'var(--text-secondary)',
                        cursor: 'pointer',
                        fontFamily: 'monospace',
                        margin: 0
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--primary)'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-secondary)'; }}
                    >
                      {v.key}
                    </button>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.3rem' }}>
                  No number/currency fields yet
                </div>
              )}

              {exprFocused && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', marginTop: '0.3rem' }}>
                  {FORMULA_OPERATORS.map(op => (
                    <button
                      key={op}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleInsertFormulaToken(op)}
                      style={{
                        fontSize: '0.74rem',
                        padding: 0,
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--text-muted)',
                        cursor: 'pointer',
                        fontFamily: 'monospace',
                        margin: 0
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--text-primary)'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                    >
                      {op}
                    </button>
                  ))}
                </div>
              )}

              {formulaError && (formulaError.startsWith('Unknown field:') || !exprFocused) && (
                <div style={{ fontSize: '0.72rem', color: 'var(--danger)', marginTop: '0.2rem' }}>
                  {formulaError}
                </div>
              )}
            </div>
          );
        })()}

        {/* Currency Words Settings */}
        {chipAttrs.source === 'currency_words' && autoDef && (
          <div>
            <label className="form-label" style={{ fontSize: '0.73rem', marginBottom: '0.2rem', display: 'block' }}>Source Amount Field</label>
            <select
              value={autoDef.sourceKey || ''}
              onChange={(e) => onUpdateAutoFieldDef(autoDef.key, { sourceKey: e.target.value })}
              style={{ fontSize: '0.8rem', padding: '0.35rem 0.5rem' }}
            >
              <option value="">— Select —</option>
              {numericVariables.map(v => (
                <option key={v.key} value={v.key}>{v.label}</option>
              ))}
            </select>
          </div>
        )}

        {/* Inline Auto-Numbering Rule (PA 1) */}
        {chipAttrs.source === 'auto_number' && (() => {
          const patternError = validateNumberingPattern(numberingRule.pattern);
          const previewNum = formatDocumentNumber(numberingRule, undefined, new Date(), {
            parentDocumentNumber: parentPreviewNumber || '001/2026/HD'
          });
          const tokens = isChildTemplate ? [...PATTERN_TOKENS, '{PARENT_NO}'] : PATTERN_TOKENS;
          const activeSeries = sanitizeSeriesKey(numberingRule.seriesKey);
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.2rem', gap: '0.5rem' }}>
                  <label className="form-label" style={{ fontSize: '0.73rem', margin: 0 }}>Pattern</label>
                  <span style={{ fontSize: '0.76rem', fontWeight: 600, fontFamily: 'monospace', color: 'var(--text-primary)' }}>
                    {previewNum}
                  </span>
                </div>
                <input
                  type="text"
                  value={numberingRule.pattern}
                  onFocus={() => setPatternFocused(true)}
                  onBlur={() => setPatternFocused(false)}
                  onChange={(e) => onChangeNumbering({ ...numberingRule, pattern: e.target.value })}
                  placeholder={isChildTemplate ? '{SEQ}' : '{SEQ:3}/{YYYY}/HD'}
                  style={{ fontSize: '0.8rem', padding: '0.35rem 0.5rem', fontFamily: 'monospace' }}
                />
                {patternFocused && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem', marginTop: '0.3rem' }}>
                    {tokens.map(tok => (
                      <button
                        key={tok}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onChangeNumbering({ ...numberingRule, pattern: `${numberingRule.pattern}${tok}` })}
                        style={{
                          fontSize: '0.7rem', padding: 0, border: 'none', background: 'transparent',
                          color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'monospace', margin: 0
                        }}
                        onMouseEnter={e => { e.currentTarget.style.color = 'var(--text-primary)'; }}
                        onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                      >
                        {tok}
                      </button>
                    ))}
                  </div>
                )}
                {patternError && (
                  <div style={{ fontSize: '0.72rem', color: 'var(--danger)', marginTop: '0.2rem' }}>{patternError}</div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 84px', gap: '0.45rem' }}>
                <div>
                  <label className="form-label" style={{ fontSize: '0.73rem', marginBottom: '0.2rem', display: 'block' }}>Reset</label>
                  <select
                    value={numberingRule.resetCycle}
                    onChange={(e) => onChangeNumbering({ ...numberingRule, resetCycle: e.target.value as NumberingResetCycle })}
                    style={{ fontSize: '0.78rem', padding: '0.32rem 0.45rem' }}
                  >
                    {(isChildTemplate || numberingRule.resetCycle === 'per_parent') && (
                      <option value="per_parent">Per parent</option>
                    )}
                    <option value="yearly">Yearly</option>
                    <option value="monthly">Monthly</option>
                    <option value="never">Never</option>
                  </select>
                </div>
                <div>
                  <label className="form-label" style={{ fontSize: '0.73rem', marginBottom: '0.2rem', display: 'block' }}>Start</label>
                  <input
                    type="number"
                    min={1}
                    value={numberingRule.nextSeq ?? 1}
                    onChange={(e) => onChangeNumbering({ ...numberingRule, nextSeq: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                    style={{ fontSize: '0.8rem', padding: '0.32rem 0.45rem' }}
                  />
                </div>
              </div>

              {numberingRule.resetCycle === 'per_parent' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.2rem', gap: '0.5rem' }}>
                    <label className="form-label" style={{ fontSize: '0.73rem', margin: 0 }}>Series</label>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.55rem' }}>
                      {(['PL', 'BB'] as const).map(code => {
                        const isActive = activeSeries === code;
                        return (
                          <button
                            key={code}
                            type="button"
                            onClick={() => onChangeNumbering({ ...numberingRule, seriesKey: code })}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              fontFamily: 'monospace',
                              fontSize: '0.72rem',
                              fontWeight: isActive ? 600 : 500,
                              color: isActive ? 'var(--text-primary)' : 'var(--text-muted)',
                              cursor: 'pointer',
                              padding: 0,
                              margin: 0
                            }}
                            onMouseEnter={e => { e.currentTarget.style.color = 'var(--text-primary)'; }}
                            onMouseLeave={e => {
                              e.currentTarget.style.color = isActive ? 'var(--text-primary)' : 'var(--text-muted)';
                            }}
                          >
                            {code}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={numberingRule.seriesKey || ''}
                    onChange={(e) => onChangeNumbering({ ...numberingRule, seriesKey: sanitizeSeriesKey(e.target.value) })}
                    placeholder="Own"
                    maxLength={12}
                    style={{ fontSize: '0.8rem', padding: '0.32rem 0.5rem', fontFamily: 'monospace' }}
                  />
                </div>
              )}
            </div>
          );
        })()}

        <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.45rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <button
            type="button"
            onClick={onReplaceChip}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '0.3rem',
              border: 'none', background: 'transparent', color: 'var(--text-secondary)',
              fontSize: '0.77rem', fontWeight: 500, cursor: 'pointer', padding: '0.2rem 0.25rem', margin: 0
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--text-primary)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-secondary)'; }}
          >
            <ArrowLeftRight size={13} />
            <span>Replace</span>
          </button>
          <button
            type="button"
            onClick={onRemoveChip}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '0.3rem',
              border: 'none', background: 'transparent', color: 'var(--text-muted)',
              fontSize: '0.77rem', fontWeight: 500, cursor: 'pointer', padding: '0.2rem 0.25rem', margin: 0
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--danger)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
          >
            <Trash2 size={13} />
            <span>Remove</span>
          </button>
        </div>
      </div>
    </>,
    document.body
  );
}
