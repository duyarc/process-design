import { useState, useEffect, useRef, type CSSProperties } from 'react';
import ReactDOM from 'react-dom';
import {
  ArrowLeftRight,
  Trash2
} from 'lucide-react';
import type {
  ContractAutoFieldDef,
  ContractFieldDef,
  DateDisplayFormat,
  MasterList,
  MasterRecord,
  ContractMasterSlot,
  NumberingResetCycle,
  NumberingRule,
  TextTransformMode
} from '../../types';
import {
  extractNumberingDynamicTokens,
  formatDocumentNumber,
  sanitizeSeriesKey,
  validateNumberingPattern
} from '../../utils/numberingUtils';
import {
  evaluateSafeFormula,
  filterSlotRecordsByRelation,
  formatSlotRecordOptionLabel,
  generateUniqueContractKey,
  getSlotRolePreset,
  insertFormulaTokenAtCursor,
  matchesSlotRoleScope,
  validateFormulaExpression,
  type MasterChipRolePreset
} from '../../utils/contractUtils';
import { formatIsoNumber } from '../../utils/formUtils';
import type { MergeChipAttrs, MergeChipMarks } from './tiptap/ContractEditorContext';
import ContractFieldConfigControls from './ContractFieldConfigControls';

const DATE_PATTERN_TOKENS = ['{YYYY}', '{YY}', '{MM}', '{DD}'];
const FORMULA_OPERATORS = ['+', '-', '*', '/', '(', ')'];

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
  recordsByListCode?: Record<string, MasterRecord[]>;
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
  numericVars: Record<string, number>;
  numberingRule: NumberingRule;
  isChildTemplate?: boolean;
  parentPreviewNumber?: string;
  readOnly?: boolean;
  onClose: () => void;
  onUpdateChipAttrs: (patch: Partial<MergeChipAttrs>) => void;
  onToggleMark: (mark: 'bold' | 'italic' | 'underline') => void;
  onUpdateFieldDef: (key: string, patch: Partial<ContractFieldDef>) => void;
  onUpdateAutoFieldDef: (key: string, patch: Partial<ContractAutoFieldDef>) => void;
  onRenameLabel: (newLabel: string) => void;
  onChangeNumbering: (rule: NumberingRule) => void;
  onCreateNumberingField?: (label: string) => ContractFieldDef | null;
  onSelectSlotPreset?: (preset: MasterChipRolePreset) => void;
  onUpdateSlot?: (slotId: string, patch: Partial<ContractMasterSlot>) => void;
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
  recordsByListCode,
  fields,
  autoFields,
  numericVars,
  numberingRule,
  isChildTemplate = false,
  parentPreviewNumber,
  readOnly = false,
  onClose,
  onUpdateChipAttrs,
  onToggleMark,
  onUpdateFieldDef,
  onUpdateAutoFieldDef,
  onRenameLabel,
  onChangeNumbering,
  onCreateNumberingField,
  onSelectSlotPreset,
  onUpdateSlot,
  onReplaceChip,
  onRemoveChip
}: ChipInlinePopoverProps) {
  const exprInputRef = useRef<HTMLInputElement | null>(null);
  const patternInputRef = useRef<HTMLInputElement | null>(null);
  const patternSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const newPatternInputRef = useRef<HTMLInputElement | null>(null);
  const [textTransform, setTextTransform] = useState<TextTransformMode>('normal');
  const [dateFormat, setDateFormat] = useState<DateDisplayFormat>('dd/mm/yyyy');
  const [patternFocused, setPatternFocused] = useState(false);
  const [addingPatternInput, setAddingPatternInput] = useState(false);
  const [patternInputDraft, setPatternInputDraft] = useState('');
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
    setAddingPatternInput(false);
    setPatternInputDraft('');
    patternSelectionRef.current = null;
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
      if (e.key === 'Escape' && !labelFocused && !addingPatternInput) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, labelFocused, addingPatternInput, onClose]);

  if (!isOpen || !anchorRect || !chipAttrs) return null;

  const canRenameLabel =
    !readOnly &&
    ((chipAttrs.source === 'field' && Boolean(fieldDef) && !isBuiltinManualField) ||
      ((chipAttrs.source === 'formula' || chipAttrs.source === 'currency_words') && Boolean(autoDef)));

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

  const syncPatternSelection = () => {
    const input = patternInputRef.current;
    if (!input) return;
    if (typeof input.selectionStart === 'number' && typeof input.selectionEnd === 'number') {
      patternSelectionRef.current = { start: input.selectionStart, end: input.selectionEnd };
    }
  };

  const insertPatternToken = (token: string) => {
    const pattern = numberingRule.pattern || '';
    const input = patternInputRef.current;
    const hasLiveSelection =
      input &&
      document.activeElement === input &&
      typeof input.selectionStart === 'number' &&
      typeof input.selectionEnd === 'number';
    const rawStart = hasLiveSelection
      ? (input.selectionStart as number)
      : (patternSelectionRef.current?.start ?? pattern.length);
    const rawEnd = hasLiveSelection
      ? (input.selectionEnd as number)
      : (patternSelectionRef.current?.end ?? pattern.length);
    const start = Math.max(0, Math.min(pattern.length, rawStart));
    const end = Math.max(start, Math.min(pattern.length, rawEnd));
    const nextPattern = pattern.slice(0, start) + token + pattern.slice(end);
    const nextCursor = start + token.length;
    onChangeNumbering({ ...numberingRule, pattern: nextPattern });
    patternSelectionRef.current = { start: nextCursor, end: nextCursor };
    requestAnimationFrame(() => {
      if (patternInputRef.current) {
        patternInputRef.current.focus();
        patternInputRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const commitNewPatternInput = () => {
    const trimmed = patternInputDraft.trim();
    setAddingPatternInput(false);
    setPatternInputDraft('');
    if (!trimmed || !onCreateNumberingField) {
      requestAnimationFrame(() => patternInputRef.current?.focus());
      return;
    }
    const created = onCreateNumberingField(trimmed);
    if (created?.key) {
      insertPatternToken(`{${created.key}}`);
    } else {
      requestAnimationFrame(() => patternInputRef.current?.focus());
    }
  };

  const width = 296;
  const top = Math.min(anchorRect.bottom + 6, Math.max(16, window.innerHeight - 260));
  const left = Math.max(12, Math.min(anchorRect.left, window.innerWidth - width - 12));

  const isNumericField = fieldDef?.type === 'number' || fieldDef?.type === 'currency';
  let isDateField = fieldDef?.type === 'date' || chipAttrs.source === 'auto_date';
  let isPhoneField = fieldDef?.type === 'phone';
  const masterSlot =
    chipAttrs.source === 'master' && chipAttrs.slotId
      ? masterSlots.find(s => s.id === chipAttrs.slotId)
      : undefined;
  if (masterSlot) {
    const list = masterLists.find(l => l.code.toLowerCase() === masterSlot.listCode.toLowerCase());
    const mField = list?.fields.find(f => f.key === chipAttrs.fieldKey);
    if (mField?.type === 'date') isDateField = true;
    if (mField?.type === 'phone') isPhoneField = true;
  }
  const slotListCode = masterSlot?.listCode.toLowerCase() || '';
  const rolePresetItems: Array<{ value: Exclude<MasterChipRolePreset, 'all'>; label: string }> =
    onSelectSlotPreset && masterSlot
      ? slotListCode === 'people'
        ? [
            { value: 'company', label: 'Company' },
            { value: 'partner', label: 'Partner' },
            { value: 'individual', label: 'Individual' }
          ]
        : slotListCode === 'organizations'
          ? [
              { value: 'company', label: 'Company' },
              { value: 'partner', label: 'Partner' }
            ]
          : []
      : [];
  const activeRolePreset = masterSlot ? getSlotRolePreset(masterSlot, masterSlots) : 'all';

  const numericVariables = [
    ...fields.filter(f => f.type === 'number' || f.type === 'currency'),
    ...autoFields.filter(a => a.kind === 'formula' && a.key !== chipAttrs.fieldKey)
  ];

  const showTextTransform =
    (chipAttrs.source === 'master' || chipAttrs.source === 'field' || chipAttrs.source === 'currency_words') &&
    !isDateField &&
    !isNumericField &&
    !isPhoneField;

  const markButtonStyle = (active: boolean): CSSProperties => ({
    width: '24px',
    height: '24px',
    borderRadius: '5px',
    border: `1px solid ${active ? 'var(--text-primary)' : 'var(--neutral-border)'}`,
    background: active ? 'var(--neutral-bg)' : 'transparent',
    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
    fontSize: '0.76rem',
    cursor: readOnly ? 'default' : 'pointer',
    margin: 0,
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  });

  const chipFormatControls = (showTextTransform || isDateField) ? (
    <>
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
                onClick={
                  readOnly
                    ? undefined
                    : () => {
                        setTextTransform(item.value);
                        onUpdateChipAttrs({ textTransform: item.value });
                      }
                }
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
                  cursor: readOnly ? 'default' : 'pointer',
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
          disabled={readOnly}
          value={dateFormat}
          onChange={
            readOnly
              ? undefined
              : (e) => {
                  const next = e.target.value as DateDisplayFormat;
                  setDateFormat(next);
                  onUpdateChipAttrs({ dateFormat: next });
                }
          }
          style={{
            height: '30px',
            fontSize: '0.78rem',
            padding: '0 0.45rem',
            ...(readOnly
              ? {
                  background: 'var(--neutral-bg)',
                  color: 'var(--text-primary)',
                  opacity: 1,
                  cursor: 'default'
                }
              : {})
          }}
        >
          <option value="dd/mm/yyyy">DD/MM/YYYY</option>
          <option value="vn_short">DD tháng MM năm YYYY</option>
          <option value="vn_long">ngày DD tháng MM năm YYYY</option>
          <option value="en_long">Month DD, YYYY</option>
        </select>
      )}
    </>
  ) : null;

  const isMasterChip = chipAttrs.source === 'master';

  const markControls = (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', flexShrink: 0 }}>
      <button
        type="button"
        aria-label="Bold"
        aria-pressed={chipMarks.bold}
        onClick={readOnly ? undefined : () => onToggleMark('bold')}
        style={{ ...markButtonStyle(chipMarks.bold), fontWeight: 700 }}
      >
        B
      </button>
      <button
        type="button"
        aria-label="Italic"
        aria-pressed={chipMarks.italic}
        onClick={readOnly ? undefined : () => onToggleMark('italic')}
        style={{ ...markButtonStyle(chipMarks.italic), fontStyle: 'italic', fontFamily: 'serif' }}
      >
        I
      </button>
      <button
        type="button"
        aria-label="Underline"
        aria-pressed={chipMarks.underline}
        onClick={readOnly ? undefined : () => onToggleMark('underline')}
        style={{ ...markButtonStyle(chipMarks.underline), textDecoration: 'underline' }}
      >
        U
      </button>
    </div>
  );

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
        {!isMasterChip && (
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
            {markControls}
          </div>
        )}

        {/* Shared Field Config Controls (Type + Required + Per-Chip Formatting + Options + Default) */}
        {fieldDef ? (
          <ContractFieldConfigControls
            type={fieldDef.type}
            required={Boolean(fieldDef.required)}
            defaultValue={fieldDef.defaultValue || ''}
            defaultToday={Boolean(fieldDef.defaultToday)}
            optionsText={optionsDraft}
            isBuiltinManualField={isBuiltinManualField}
            readOnly={readOnly}
            betweenSlot={chipFormatControls}
            onChangeType={(nextType) =>
              onUpdateFieldDef(fieldDef.key, {
                type: nextType,
                ...(nextType !== 'date' ? { defaultToday: false } : {})
              })
            }
            onToggleRequired={() => onUpdateFieldDef(fieldDef.key, { required: !fieldDef.required })}
            onChangeDefaultValue={(val) => onUpdateFieldDef(fieldDef.key, { defaultValue: val })}
            onToggleDefaultToday={() => onUpdateFieldDef(fieldDef.key, { defaultToday: !fieldDef.defaultToday })}
            onChangeOptionsText={(val) => {
              setOptionsDraft(val);
              onUpdateFieldDef(fieldDef.key, {
                options: val.split(',').map(s => s.trim()).filter(Boolean)
              });
            }}
          />
        ) : (
          <>
            {rolePresetItems.length > 0 && onSelectSlotPreset && (
              <div
                role="group"
                aria-label="Master role"
                style={{
                  background: 'var(--neutral-bg)',
                  padding: '2px',
                  borderRadius: '7px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '2px'
                }}
              >
                {rolePresetItems.map(item => {
                  const isActive = activeRolePreset === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={isActive}
                      onClick={readOnly ? undefined : () => onSelectSlotPreset(isActive ? 'all' : item.value)}
                      style={{
                        flex: 1,
                        height: '24px',
                        padding: '0 0.45rem',
                        borderRadius: '5px',
                        border: 'none',
                        background: isActive ? '#ffffff' : 'transparent',
                        color: isActive ? 'var(--text-primary)' : 'var(--text-muted)',
                        boxShadow: isActive ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
                        fontSize: '0.73rem',
                        fontWeight: isActive ? 600 : 500,
                        cursor: readOnly ? 'default' : 'pointer',
                        margin: 0
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            )}
            {isMasterChip && masterSlot && recordsByListCode && (readOnly || onUpdateSlot) && (() => {
              const masterList =
                masterLists.find(l => l.code.toLowerCase() === masterSlot.listCode.toLowerCase()) || null;
              const recs = recordsByListCode[masterSlot.listCode.toLowerCase()] || [];
              if (readOnly) {
                const selectedRec = masterSlot.defaultRecordId
                  ? recs.find(r => r.id === masterSlot.defaultRecordId) || null
                  : null;
                const defaultLabel = selectedRec ? formatSlotRecordOptionLabel(selectedRec, masterList) : '';
                return (
                  <div
                    aria-label={`Default record for ${masterSlot.label}`}
                    style={{
                      width: '100%',
                      minHeight: '30px',
                      fontSize: '0.78rem',
                      padding: '0.32rem 0.5rem',
                      borderRadius: '6px',
                      border: '1px solid var(--neutral-border)',
                      background: 'var(--neutral-bg)',
                      color: defaultLabel ? 'var(--text-primary)' : 'var(--text-muted)',
                      display: 'flex',
                      alignItems: 'center',
                      boxSizing: 'border-box',
                      userSelect: 'text'
                    }}
                  >
                    {defaultLabel ? `Default: ${defaultLabel}` : 'Default: None'}
                  </div>
                );
              }
              const defaultFilter = filterSlotRecordsByRelation(
                masterSlot,
                masterSlots,
                {},
                masterLists,
                recordsByListCode
              );
              const defaultCandidates =
                defaultFilter.parentSlot && !defaultFilter.parentSelectedId
                  ? recs.filter(r =>
                      matchesSlotRoleScope(r, masterSlot.listCode, masterSlot.roleScope, recordsByListCode)
                    )
                  : defaultFilter.records;
              return (
                <select
                  aria-label={`Default record for ${masterSlot.label}`}
                  value={masterSlot.defaultRecordId || ''}
                  onChange={(e) => onUpdateSlot?.(masterSlot.id, { defaultRecordId: e.target.value || null })}
                  style={{
                    width: '100%',
                    height: '30px',
                    fontSize: '0.78rem',
                    padding: '0 0.45rem',
                    background: '#ffffff'
                  }}
                >
                  <option value="">Default: None</option>
                  {defaultCandidates.map(r => (
                    <option key={r.id} value={r.id}>
                      {formatSlotRecordOptionLabel(r, masterList)}
                    </option>
                  ))}
                </select>
              );
            })()}
            {isMasterChip ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                {markControls}
                {chipFormatControls}
              </div>
            ) : (
              chipFormatControls
            )}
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
                readOnly={readOnly}
                value={expr}
                onFocus={readOnly ? undefined : () => setExprFocused(true)}
                onBlur={readOnly ? undefined : () => setExprFocused(false)}
                onChange={readOnly ? undefined : (e) => onUpdateAutoFieldDef(autoDef.key, { expression: e.target.value })}
                placeholder="e.g. area_ha * unit_price * 12"
                style={{
                  fontSize: '0.8rem',
                  padding: '0.35rem 0.5rem',
                  fontFamily: 'monospace',
                  ...(readOnly ? { background: 'var(--neutral-bg)' } : {})
                }}
              />

              {!readOnly && (numericVariables.length > 0 ? (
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
              ))}

              {!readOnly && exprFocused && (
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
            {readOnly ? (
              <div
                style={{
                  fontSize: '0.8rem',
                  padding: '0.35rem 0.5rem',
                  borderRadius: '6px',
                  border: '1px solid var(--neutral-border)',
                  background: 'var(--neutral-bg)',
                  color: 'var(--text-primary)',
                  userSelect: 'text'
                }}
              >
                {numericVariables.find(v => v.key === autoDef.sourceKey)?.label || '—'}
              </div>
            ) : (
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
            )}
          </div>
        )}

        {/* Inline Auto-Numbering Rule (PA 1) */}
        {chipAttrs.source === 'auto_number' && (() => {
          const patternError = validateNumberingPattern(numberingRule.pattern);
          const sampleTokenValues: Record<string, string> = {};
          for (const tok of extractNumberingDynamicTokens(numberingRule.pattern)) {
            const matchedDef = fields.find(f => f.key === tok.fieldKey);
            const sampleVal = (matchedDef?.defaultValue || '').trim() || tok.fieldKey.toUpperCase().slice(0, 10) || 'CODE';
            sampleTokenValues[tok.raw] = sampleVal;
            sampleTokenValues[tok.raw.toLowerCase()] = sampleVal;
          }
          const previewNum = formatDocumentNumber(numberingRule, undefined, new Date(), {
            parentDocumentNumber: parentPreviewNumber || '001/2026/HD',
            tokenValues: sampleTokenValues
          });
          const dynamicFieldTokens = fields
            .filter(
              f =>
                f.key !== 'parent_document_number' &&
                f.key !== 'parent_document_date' &&
                f.key !== 'expiry_date' &&
                f.type !== 'textarea'
            )
            .slice(0, 6)
            .map(f => `{${f.key}}`);
          const masterCodeTokens: string[] = [];
          for (const slot of masterSlots) {
            const list = masterLists.find(l => l.code.toLowerCase() === slot.listCode.toLowerCase());
            if (!list) continue;
            for (const mf of list.fields) {
              if (
                /(code|short|abbr|symbol|viet_tat)/i.test(mf.key) ||
                /(code|short|abbr|viết tắt)/i.test(mf.label || '')
              ) {
                const tok = `{${list.code}.${mf.key}}`;
                if (!masterCodeTokens.includes(tok)) masterCodeTokens.push(tok);
              }
              if (masterCodeTokens.length >= 4) break;
            }
            if (masterCodeTokens.length >= 4) break;
          }
          const baseSeqToken = isChildTemplate ? '{SEQ}' : '{SEQ:3}';
          const tokens = [
            baseSeqToken,
            ...DATE_PATTERN_TOKENS,
            ...(isChildTemplate ? ['{PARENT_NO}'] : []),
            ...masterCodeTokens,
            ...dynamicFieldTokens
          ];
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
                  ref={patternInputRef}
                  type="text"
                  readOnly={readOnly}
                  value={numberingRule.pattern}
                  onFocus={
                    readOnly
                      ? undefined
                      : () => {
                          setPatternFocused(true);
                          syncPatternSelection();
                        }
                  }
                  onSelect={readOnly ? undefined : syncPatternSelection}
                  onClick={readOnly ? undefined : syncPatternSelection}
                  onKeyUp={readOnly ? undefined : syncPatternSelection}
                  onBlur={
                    readOnly
                      ? undefined
                      : () => {
                          syncPatternSelection();
                          setPatternFocused(false);
                        }
                  }
                  onChange={
                    readOnly
                      ? undefined
                      : (e) => {
                          syncPatternSelection();
                          onChangeNumbering({ ...numberingRule, pattern: e.target.value });
                        }
                  }
                  placeholder={isChildTemplate ? '{SEQ}' : '{SEQ:3}/{YYYY}/HD'}
                  style={{
                    fontSize: '0.8rem',
                    padding: '0.35rem 0.5rem',
                    fontFamily: 'monospace',
                    ...(readOnly ? { background: 'var(--neutral-bg)' } : {})
                  }}
                />
                {!readOnly && (patternFocused || addingPatternInput) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem', marginTop: '0.3rem', alignItems: 'center' }}>
                    {tokens.map(tok => (
                      <button
                        key={tok}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => insertPatternToken(tok)}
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
                    {onCreateNumberingField && !addingPatternInput && (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          syncPatternSelection();
                          setAddingPatternInput(true);
                          setPatternInputDraft('');
                          requestAnimationFrame(() => newPatternInputRef.current?.focus());
                        }}
                        style={{
                          fontSize: '0.7rem',
                          fontWeight: 600,
                          padding: 0,
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--primary)',
                          cursor: 'pointer',
                          margin: 0
                        }}
                      >
                        + Input
                      </button>
                    )}
                  </div>
                )}
                {addingPatternInput && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginTop: '0.35rem' }}>
                    <input
                      ref={newPatternInputRef}
                      type="text"
                      aria-label="Dynamic input label"
                      value={patternInputDraft}
                      onChange={(e) => setPatternInputDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitNewPatternInput();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setAddingPatternInput(false);
                          setPatternInputDraft('');
                          requestAnimationFrame(() => patternInputRef.current?.focus());
                        }
                      }}
                      placeholder="Label (e.g. Mã đối tác)..."
                      style={{ flex: 1, minWidth: 0, fontSize: '0.76rem', padding: '0.24rem 0.45rem' }}
                    />
                    <button
                      type="button"
                      disabled={!patternInputDraft.trim()}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={commitNewPatternInput}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: patternInputDraft.trim() ? 'var(--primary)' : 'var(--text-muted)',
                        fontSize: '0.74rem',
                        fontWeight: 600,
                        cursor: patternInputDraft.trim() ? 'pointer' : 'default',
                        padding: '0.15rem 0.25rem',
                        margin: 0,
                        flexShrink: 0
                      }}
                    >
                      Add
                    </button>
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
                    disabled={readOnly}
                    value={numberingRule.resetCycle}
                    onChange={readOnly ? undefined : (e) => onChangeNumbering({ ...numberingRule, resetCycle: e.target.value as NumberingResetCycle })}
                    style={{
                      fontSize: '0.78rem',
                      padding: '0.32rem 0.45rem',
                      ...(readOnly
                        ? {
                            background: 'var(--neutral-bg)',
                            color: 'var(--text-primary)',
                            opacity: 1,
                            cursor: 'default'
                          }
                        : {})
                    }}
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
                    readOnly={readOnly}
                    value={numberingRule.nextSeq ?? 1}
                    onChange={readOnly ? undefined : (e) => onChangeNumbering({ ...numberingRule, nextSeq: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                    style={{
                      fontSize: '0.8rem',
                      padding: '0.32rem 0.45rem',
                      ...(readOnly ? { background: 'var(--neutral-bg)' } : {})
                    }}
                  />
                </div>
              </div>

              {numberingRule.resetCycle === 'per_parent' && (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.2rem', gap: '0.5rem' }}>
                    <label className="form-label" style={{ fontSize: '0.73rem', margin: 0 }}>Series</label>
                    {!readOnly && (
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
                    )}
                  </div>
                  <input
                    type="text"
                    readOnly={readOnly}
                    value={numberingRule.seriesKey || ''}
                    onChange={readOnly ? undefined : (e) => onChangeNumbering({ ...numberingRule, seriesKey: sanitizeSeriesKey(e.target.value) })}
                    placeholder="Own"
                    maxLength={12}
                    style={{
                      fontSize: '0.8rem',
                      padding: '0.32rem 0.5rem',
                      fontFamily: 'monospace',
                      ...(readOnly ? { background: 'var(--neutral-bg)' } : {})
                    }}
                  />
                </div>
              )}
            </div>
          );
        })()}

        {!readOnly && (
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
        )}
      </div>
    </>,
    document.body
  );
}
