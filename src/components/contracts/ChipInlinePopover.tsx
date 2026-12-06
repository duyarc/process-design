import { useState, useEffect, useRef, type CSSProperties } from 'react';
import ReactDOM from 'react-dom';
import { ArrowLeftRight, Trash2 } from 'lucide-react';
import type {
  ContractAutoFieldDef,
  ContractFieldDef,
  DateDisplayFormat,
  MasterList,
  ContractMasterSlot,
  NumberingResetCycle,
  NumberingRule,
  TextTransformMode
} from '../../types';
import { formatDocumentNumber, validateNumberingPattern } from '../../utils/numberingUtils';
import {
  evaluateSafeFormula,
  generateUniqueContractKey,
  insertFormulaTokenAtCursor,
  validateFormulaExpression
} from '../../utils/contractUtils';
import { formatIsoNumber } from '../../utils/formUtils';
import type { MergeChipAttrs, MergeChipMarks } from './tiptap/ContractEditorContext';

const PATTERN_TOKENS = ['{SEQ:2}', '{SEQ:3}', '{YYYY}', '{MM}', '{DD}'];
const FORMULA_OPERATORS = ['+', '-', '*', '/', '(', ')'];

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

  const width = 300;
  const top = Math.min(anchorRect.bottom + 6, Math.max(16, window.innerHeight - 280));
  const left = Math.max(12, Math.min(anchorRect.left, window.innerWidth - width - 12));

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
    !isDateField;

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
          padding: '0.85rem',
          zIndex: 9999,
          display: 'flex',
          flexDirection: 'column',
          gap: '0.65rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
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

        {/* Text Case or Date Format */}
        {showTextTransform && (
          <div>
            <label className="form-label" style={{ fontSize: '0.73rem', marginBottom: '0.2rem', display: 'block' }}>Text Case</label>
            <select
              value={textTransform}
              onChange={(e) => {
                const next = e.target.value as TextTransformMode;
                setTextTransform(next);
                onUpdateChipAttrs({ textTransform: next });
              }}
              style={{ fontSize: '0.8rem', padding: '0.32rem 0.45rem' }}
            >
              <option value="normal">Normal</option>
              <option value="uppercase">UPPERCASE</option>
              <option value="title">Title Case</option>
            </select>
          </div>
        )}

        {isDateField && (
          <div>
            <label className="form-label" style={{ fontSize: '0.73rem', marginBottom: '0.2rem', display: 'block' }}>Date Format</label>
            <select
              value={dateFormat}
              onChange={(e) => {
                const next = e.target.value as DateDisplayFormat;
                setDateFormat(next);
                onUpdateChipAttrs({ dateFormat: next });
              }}
              style={{ fontSize: '0.8rem', padding: '0.32rem 0.45rem' }}
            >
              <option value="dd/mm/yyyy">DD/MM/YYYY</option>
              <option value="vn_short">DD tháng MM năm YYYY</option>
              <option value="vn_long">ngày DD tháng MM năm YYYY</option>
              <option value="en_long">Month DD, YYYY</option>
            </select>
          </div>
        )}

        {/* Manual Field Settings */}
        {fieldDef && (
          <>
            {!isBuiltinManualField && (
              <div>
                <label className="form-label" style={{ fontSize: '0.73rem', marginBottom: '0.2rem', display: 'block' }}>Default Value</label>
                <input
                  type="text"
                  value={fieldDef.defaultValue || ''}
                  disabled={fieldDef.type === 'date' && Boolean(fieldDef.defaultToday)}
                  placeholder={fieldDef.type === 'date' && fieldDef.defaultToday ? 'Today' : 'Optional'}
                  onChange={(e) => onUpdateFieldDef(fieldDef.key, { defaultValue: e.target.value })}
                  style={{ fontSize: '0.8rem', padding: '0.35rem 0.5rem' }}
                />
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem', fontSize: '0.77rem', color: 'var(--text-secondary)' }}>
              {!isBuiltinManualField && fieldDef.type === 'date' && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', cursor: 'pointer', margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(fieldDef.defaultToday)}
                    onChange={(e) => onUpdateFieldDef(fieldDef.key, { defaultToday: e.target.checked })}
                    style={{ width: 'auto', margin: 0 }}
                  />
                  <span>Today</span>
                </label>
              )}
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', cursor: 'pointer', margin: 0 }}>
                <input
                  type="checkbox"
                  checked={Boolean(fieldDef.required)}
                  onChange={(e) => onUpdateFieldDef(fieldDef.key, { required: e.target.checked })}
                  style={{ width: 'auto', margin: 0 }}
                />
                <span>Required</span>
              </label>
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
          const previewNum = formatDocumentNumber(numberingRule);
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
                  placeholder="{SEQ:3}/{YYYY}/HD"
                  style={{ fontSize: '0.8rem', padding: '0.35rem 0.5rem', fontFamily: 'monospace' }}
                />
                {patternFocused && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem', marginTop: '0.3rem' }}>
                    {PATTERN_TOKENS.map(tok => (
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
            </div>
          );
        })()}

        <div style={{ borderTop: '1px solid var(--neutral-border)', paddingTop: '0.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
            <button
              type="button"
              onClick={onReplaceChip}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '0.3rem',
                border: 'none', background: 'transparent', color: 'var(--text-secondary)',
                fontSize: '0.78rem', fontWeight: 500, cursor: 'pointer', padding: '0.2rem 0.35rem', margin: 0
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
                border: 'none', background: 'transparent', color: 'var(--danger)',
                fontSize: '0.78rem', fontWeight: 500, cursor: 'pointer', padding: '0.2rem 0.35rem', margin: 0
              }}
            >
              <Trash2 size={13} />
              <span>Remove</span>
            </button>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} style={{ margin: 0 }}>
            Done
          </button>
        </div>
      </div>
    </>,
    document.body
  );
}
