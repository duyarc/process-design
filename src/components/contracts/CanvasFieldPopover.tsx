import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { Check, ChevronLeft, ChevronRight, RotateCcw, Search } from 'lucide-react';
import type {
  ContractFieldDef,
  ContractMasterSlot,
  ContractRecord,
  MasterList,
  MasterRecord
} from '../../types';
import {
  filterSlotRecordsByRelation,
  formatSlotRecordOptionLabel,
  normalizeSearchText,
  sortPeopleForIndividualSlot
} from '../../utils/contractUtils';
import { FormattedNumberInput } from '../form/FormattedNumberInput';
import DateInput from '../common/DateInput';
import { isValidPhoneNumber, sanitizePhoneInput } from '../../utils/formUtils';

export type CanvasPopoverTarget =
  | { kind: 'doc_number' }
  | { kind: 'doc_date' }
  | { kind: 'parent_contract' }
  | { kind: 'slot'; slot: ContractMasterSlot }
  | { kind: 'field'; field: ContractFieldDef }
  | { kind: 'computed'; label: string; expression: string; sourceFields: ContractFieldDef[] };

interface CanvasFieldPopoverProps {
  target: CanvasPopoverTarget;
  navKey: string;
  anchorRect: DOMRect;
  suspendOutsideClose?: boolean;
  stepIndex: number;
  stepTotal: number;
  // Document values
  documentNumber: string;
  manualDocumentNumber: boolean;
  previewAutoNumber: string;
  numberingManualTokens?: Array<{ key: string; label: string; value: string; placeholder?: string }>;
  supportsSeqOverride?: boolean;
  autoNextSeq?: number;
  customSeq?: number | null;
  documentDate: string;
  onChangeDocumentNumber: (val: string, manual: boolean) => void;
  onChangeCustomSeq?: (seq: number | null) => void;
  onChangeDocumentDate: (val: string) => void;
  // Parent contract values
  parentRecordId: string;
  parentCandidateRecords: ContractRecord[];
  usesParentMetaFields: boolean;
  onSelectParentRecord: (id: string) => void;
  // Master slots & records
  activeMasterSlots: ContractMasterSlot[];
  slotSelections: Record<string, string>;
  masterLists: MasterList[];
  recordsByListCode: Record<string, MasterRecord[]>;
  canCreateMaster: boolean;
  onSelectSlotRecord: (slotId: string, recordId: string) => void;
  onOpenNewMasterRecord: (slotId: string, list: MasterList, initialValues?: Record<string, string>) => void;
  // Manual fields
  fieldValues: Record<string, string>;
  onChangeFieldValue: (key: string, val: string) => void;
  // Navigation & Close
  onStep: (delta: -1 | 1) => void;
  onJumpToNavKey: (navKey: string) => void;
  onClose: () => void;
}

/**
 * Inline A4-anchored fill popover supporting all contract chip types with Tab/Shift+Tab/Enter sequential filling.
 */
export default function CanvasFieldPopover({
  target,
  navKey,
  anchorRect,
  suspendOutsideClose = false,
  stepIndex,
  stepTotal,
  documentNumber,
  manualDocumentNumber,
  previewAutoNumber,
  numberingManualTokens,
  supportsSeqOverride = false,
  autoNextSeq,
  customSeq = null,
  documentDate,
  onChangeDocumentNumber,
  onChangeCustomSeq,
  onChangeDocumentDate,
  parentRecordId,
  parentCandidateRecords,
  usesParentMetaFields,
  onSelectParentRecord,
  activeMasterSlots,
  slotSelections,
  masterLists,
  recordsByListCode,
  canCreateMaster,
  onSelectSlotRecord,
  onOpenNewMasterRecord,
  fieldValues,
  onChangeFieldValue,
  onStep,
  onJumpToNavKey,
  onClose
}: CanvasFieldPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [slotQuery, setSlotQuery] = useState('');
  const [slotActiveIdx, setSlotActiveIdx] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number }>({
    top: anchorRect.bottom + 8,
    left: Math.min(Math.max(12, anchorRect.left), Math.max(12, window.innerWidth - 308))
  });

  useEffect(() => {
    setSlotQuery('');
    setSlotActiveIdx(0);
  }, [navKey]);

  useEffect(() => {
    const timer = requestAnimationFrame(() => {
      const el = popoverRef.current?.querySelector(
        'input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
      ) as HTMLElement | null;
      if (el) {
        el.focus();
        if (el instanceof HTMLInputElement && (el.type === 'text' || el.type === 'search')) {
          el.select();
        }
      }
    });
    return () => cancelAnimationFrame(timer);
  }, [navKey]);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const width = 296;
    const height = el.offsetHeight || 160;
    const left = Math.min(Math.max(12, anchorRect.left), Math.max(12, window.innerWidth - width - 12));
    const fitsBelow = anchorRect.bottom + 8 + height <= window.innerHeight - 12;
    const top = fitsBelow
      ? anchorRect.bottom + 8
      : Math.max(12, anchorRect.top - 8 - height);
    setPos({ top, left });
  }, [anchorRect, navKey, target.kind, slotQuery, parentRecordId]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (suspendOutsideClose) return;
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [suspendOutsideClose, onClose]);

  const slotData = useMemo(() => {
    if (target.kind !== 'slot') return null;
    const slot = target.slot;
    const list = masterLists.find(l => l.code.toLowerCase() === slot.listCode.toLowerCase()) || null;
    const filtered = filterSlotRecordsByRelation(slot, activeMasterSlots, slotSelections, masterLists, recordsByListCode);
    const curVal = slotSelections[slot.id] ?? slot.defaultRecordId ?? '';
    const isDetachedExternalPeople =
      slot.listCode.toLowerCase() === 'people' && !filtered.parentSlot && slot.roleScope === 'external';
    const orgTitleById = new Map<string, string>(
      (recordsByListCode['organizations'] || []).map(o => [o.id, o.title])
    );
    const q = normalizeSearchText(slotQuery);
    const matchesQuery = (r: MasterRecord) => {
      if (!q) return true;
      const optLabel = formatSlotRecordOptionLabel(r, list);
      if (normalizeSearchText(optLabel).includes(q)) return true;
      const orgId = (r.data?.organization || '').trim();
      const orgName = orgId ? (orgTitleById.get(orgId) || '') : '';
      return Boolean(orgName && normalizeSearchText(orgName).includes(q));
    };
    const matched = filtered.records.filter(matchesQuery);
    if (isDetachedExternalPeople) {
      const partitioned = sortPeopleForIndividualSlot(matched);
      return {
        slot,
        list,
        ...filtered,
        curVal,
        items: partitioned.ordered,
        splitIndex: partitioned.independent.length,
        isDetachedExternalPeople: true,
        orgTitleById
      };
    }
    return {
      slot,
      list,
      ...filtered,
      curVal,
      items: matched,
      splitIndex: -1,
      isDetachedExternalPeople: false,
      orgTitleById
    };
  }, [target, masterLists, activeMasterSlots, slotSelections, recordsByListCode, slotQuery]);

  useEffect(() => {
    setSlotActiveIdx(0);
  }, [slotQuery, navKey]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      onStep(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.key === 'Enter') {
      const el = e.target as HTMLElement;
      if (el.tagName === 'TEXTAREA' || el.tagName === 'BUTTON' || el.tagName === 'SELECT') return;
      if (target.kind === 'slot') return;
      e.preventDefault();
      e.stopPropagation();
      onStep(1);
    }
  };

  const renderSlotBody = () => {
    if (!slotData) return null;
    const { slot, list, parentSlot, relationFieldKey, parentSelectedId, curVal, items, splitIndex, isDetachedExternalPeople, orgTitleById } = slotData;
    const awaitingParent = Boolean(parentSlot && !parentSelectedId);
    const showGroupDivider = isDetachedExternalPeople && splitIndex > 0 && splitIndex < items.length;

    return (
      <>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.45rem' }}>
          <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-primary)' }}>
            {slot.label} <span style={{ color: 'var(--danger)' }}>*</span>
          </span>
          {list && canCreateMaster && (
            <button
              type="button"
              disabled={awaitingParent}
              onClick={() => {
                const initVals: Record<string, string> = {};
                if (relationFieldKey && parentSelectedId) {
                  initVals[relationFieldKey] = parentSelectedId;
                } else if (slot.listCode.toLowerCase() === 'organizations') {
                  if (slot.roleScope === 'internal') initVals.org_type = 'Internal';
                  else if (slot.roleScope === 'external') initVals.org_type = 'Customer';
                }
                onOpenNewMasterRecord(
                  slot.id,
                  list,
                  Object.keys(initVals).length > 0 ? initVals : undefined
                );
              }}
              style={{
                border: 'none',
                background: 'transparent',
                color: awaitingParent ? 'var(--text-muted)' : 'var(--primary)',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: awaitingParent ? 'not-allowed' : 'pointer',
                padding: 0,
                margin: 0
              }}
            >
              + New
            </button>
          )}
        </div>

        {awaitingParent ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', padding: '0.25rem 0' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
              Select <strong>{parentSlot!.label}</strong> first.
            </div>
            <button
              type="button"
              onClick={() => onJumpToNavKey(`slot:${parentSlot!.id}`)}
              style={{
                alignSelf: 'flex-start',
                border: '1px solid var(--neutral-border)',
                background: 'var(--neutral-bg)',
                color: 'var(--text-primary)',
                fontSize: '0.75rem',
                fontWeight: 500,
                padding: '0.28rem 0.55rem',
                borderRadius: '6px',
                cursor: 'pointer',
                margin: 0
              }}
            >
              Go to {parentSlot!.label}
            </button>
          </div>
        ) : (
          <>
            <div style={{ position: 'relative', marginBottom: '0.35rem' }}>
              <Search
                size={13}
                style={{
                  position: 'absolute',
                  left: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                  pointerEvents: 'none'
                }}
              />
              <input
                type="text"
                value={slotQuery}
                onChange={(e) => setSlotQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSlotActiveIdx(prev => (items.length > 0 ? Math.min(items.length - 1, prev + 1) : 0));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSlotActiveIdx(prev => Math.max(0, prev - 1));
                  } else if (e.key === 'Enter' && items.length > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    const picked = items[Math.min(slotActiveIdx, items.length - 1)];
                    if (picked) {
                      onSelectSlotRecord(slot.id, picked.id);
                      if (stepTotal > 1) onStep(1);
                      else onClose();
                    }
                  }
                }}
                placeholder={`Search ${slot.label.toLowerCase()}...`}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  fontSize: '0.8rem',
                  padding: '0.36rem 0.55rem 0.36rem 1.7rem',
                  height: '32px'
                }}
              />
            </div>

            <div style={{ maxHeight: '192px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '2px' }}>
              {items.length === 0 ? (
                <div style={{ fontSize: '0.77rem', color: 'var(--text-muted)', padding: '0.45rem 0.35rem' }}>
                  No matching records.
                </div>
              ) : (
                items.map((r, idx) => {
                  const selected = curVal === r.id;
                  const active = idx === slotActiveIdx;
                  const orgId = (r.data?.organization || '').trim();
                  const orgTitle = isDetachedExternalPeople && orgId ? (orgTitleById.get(orgId) || '') : '';
                  const posText = (r.data?.position || '').trim();
                  const externalSubtitle = orgTitle ? [posText, orgTitle].filter(Boolean).join(' · ') : '';
                  const label = externalSubtitle ? r.title : formatSlotRecordOptionLabel(r, list);
                  return (
                    <React.Fragment key={r.id}>
                      {showGroupDivider && idx === splitIndex && (
                        <div
                          style={{
                            borderTop: '1px dashed var(--neutral-border)',
                            margin: '0.22rem 0.25rem'
                          }}
                        />
                      )}
                      <button
                        type="button"
                        onMouseEnter={() => setSlotActiveIdx(idx)}
                        onClick={() => {
                          onSelectSlotRecord(slot.id, r.id);
                          if (stepTotal > 1) onStep(1);
                          else onClose();
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '0.4rem',
                          width: '100%',
                          padding: '0.36rem 0.45rem',
                          margin: 0,
                          border: 'none',
                          borderRadius: '6px',
                          background: selected
                            ? 'rgba(15, 118, 110, 0.08)'
                            : active
                              ? 'var(--neutral-bg)'
                              : 'transparent',
                          color: 'var(--text-primary)',
                          fontSize: '0.79rem',
                          fontWeight: selected ? 600 : 400,
                          textAlign: 'left',
                          cursor: 'pointer'
                        }}
                      >
                        <span style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column' }}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {label}
                          </span>
                          {externalSubtitle && (
                            <span
                              style={{
                                fontSize: '0.71rem',
                                fontWeight: 400,
                                color: 'var(--text-muted)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {externalSubtitle}
                            </span>
                          )}
                        </span>
                        {selected && <Check size={13} style={{ color: 'var(--primary)', flexShrink: 0 }} />}
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>
          </>
        )}
      </>
    );
  };

  const renderFieldBody = (field: ContractFieldDef) => {
    const val = fieldValues[field.key] ?? '';
    return (
      <>
        <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.42rem' }}>
          {field.label}
          {field.required && <span style={{ color: 'var(--danger)' }}> *</span>}
        </div>
        {field.type === 'number' || field.type === 'currency' ? (
          <FormattedNumberInput
            value={val}
            onChange={(nextVal) => onChangeFieldValue(field.key, nextVal)}
            placeholder={field.defaultValue || ''}
            style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.82rem', padding: '0.4rem 0.55rem' }}
          />
        ) : field.type === 'select' ? (
          <select
            value={val}
            onChange={(e) => onChangeFieldValue(field.key, e.target.value)}
            style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.82rem', padding: '0.4rem 0.55rem' }}
          >
            <option value="">— Select —</option>
            {(field.options || []).map(opt => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        ) : field.type === 'textarea' ? (
          <textarea
            rows={3}
            value={val}
            onChange={(e) => onChangeFieldValue(field.key, e.target.value)}
            placeholder={field.defaultValue || ''}
            style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.82rem', padding: '0.4rem 0.55rem', resize: 'vertical' }}
          />
        ) : field.type === 'date' ? (
          <DateInput
            value={val}
            onChange={(iso) => onChangeFieldValue(field.key, iso)}
            style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.82rem', padding: '0.4rem 0.55rem' }}
          />
        ) : field.type === 'phone' ? (() => {
          const isInvalidPhone = Boolean(val.trim() && !isValidPhoneNumber(val));
          return (
            <div>
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={val}
                onChange={(e) => onChangeFieldValue(field.key, sanitizePhoneInput(e.target.value))}
                placeholder={field.defaultValue || 'e.g. 0901 234 567'}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  fontSize: '0.82rem',
                  padding: '0.4rem 0.55rem',
                  borderColor: isInvalidPhone ? 'var(--danger)' : undefined
                }}
              />
              {isInvalidPhone && (
                <div style={{ fontSize: '0.72rem', color: 'var(--danger)', marginTop: '0.25rem' }}>
                  Invalid phone number (7–15 digits).
                </div>
              )}
            </div>
          );
        })() : (
          <input
            type="text"
            value={val}
            onChange={(e) => onChangeFieldValue(field.key, e.target.value)}
            placeholder={field.defaultValue || ''}
            style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.82rem', padding: '0.4rem 0.55rem' }}
          />
        )}
      </>
    );
  };

  const renderBody = () => {
    if (target.kind === 'doc_number') {
      return (
        <>
          <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.42rem' }}>
            Document Number
          </div>
          {!manualDocumentNumber && numberingManualTokens && numberingManualTokens.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.42rem', marginBottom: '0.5rem' }}>
              {numberingManualTokens.map(tok => (
                <div key={tok.key}>
                  <label className="form-label" style={{ fontSize: '0.72rem', marginBottom: '0.18rem', display: 'block' }}>
                    {tok.label} <span style={{ color: 'var(--danger)' }}>*</span>
                  </label>
                  <input
                    type="text"
                    value={tok.value}
                    onChange={(e) => onChangeFieldValue(tok.key, e.target.value)}
                    placeholder={tok.placeholder || ''}
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      height: '32px',
                      fontSize: '0.8rem',
                      padding: '0 0.55rem'
                    }}
                  />
                </div>
              ))}
            </div>
          )}
          <div className="doc-number-unified">
            {supportsSeqOverride && !manualDocumentNumber && onChangeCustomSeq && (
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  width: '58px',
                  flexShrink: 0,
                  height: '100%',
                  background: '#f8fafc',
                  borderRight: '1px solid var(--neutral-border)',
                  padding: '0 0.35rem 0 0.45rem',
                  gap: '0.2rem'
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    fontSize: '0.74rem',
                    color: 'var(--text-muted)',
                    fontFamily: 'monospace',
                    userSelect: 'none'
                  }}
                >
                  #
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Sequence number"
                  className="doc-number-unified-input"
                  value={customSeq != null ? String(customSeq) : ''}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D+/g, '');
                    if (!digits) {
                      onChangeCustomSeq(null);
                      return;
                    }
                    const parsed = Math.min(999999, Math.max(1, parseInt(digits, 10) || 1));
                    onChangeCustomSeq(parsed);
                  }}
                  placeholder={String(autoNextSeq ?? 1)}
                  style={{
                    width: '100%',
                    minWidth: 0,
                    padding: 0,
                    fontVariantNumeric: 'tabular-nums'
                  }}
                />
              </div>
            )}
            <div style={{ position: 'relative', flex: 1, minWidth: 0, height: '100%', display: 'flex', alignItems: 'center' }}>
              <input
                type="text"
                aria-label="Document number"
                className="doc-number-unified-input"
                value={manualDocumentNumber ? documentNumber : ''}
                onChange={(e) => {
                  const val = e.target.value;
                  onChangeDocumentNumber(val, Boolean(val.trim()));
                }}
                placeholder={previewAutoNumber}
                style={{
                  width: '100%',
                  minWidth: 0,
                  padding: '0 2.35rem 0 0.55rem'
                }}
              />
              {manualDocumentNumber || customSeq != null ? (
                <button
                  type="button"
                  title="Reset to auto"
                  aria-label="Reset to auto"
                  onClick={() => {
                    onChangeDocumentNumber('', false);
                    onChangeCustomSeq?.(null);
                  }}
                  style={{
                    position: 'absolute',
                    right: '5px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    width: '22px',
                    height: '22px',
                    borderRadius: '5px',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-muted)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    padding: 0,
                    margin: 0
                  }}
                >
                  <RotateCcw size={12} />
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
                    pointerEvents: 'none'
                  }}
                >
                  Auto
                </span>
              )}
            </div>
          </div>
        </>
      );
    }

    if (target.kind === 'doc_date') {
      return (
        <>
          <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.42rem' }}>
            Document Date
          </div>
          <DateInput
            value={documentDate}
            onChange={(iso) => onChangeDocumentDate(iso)}
            style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.82rem', padding: '0.4rem 0.55rem' }}
          />
        </>
      );
    }

    if (target.kind === 'parent_contract') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <div>
            <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.42rem' }}>
              Contract <span style={{ color: 'var(--danger)' }}>*</span>
            </div>
            <select
              value={parentRecordId}
              onChange={(e) => onSelectParentRecord(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.8rem', padding: '0.4rem 0.55rem' }}
            >
              <option value="">— Select parent contract —</option>
              {parentCandidateRecords.map(pr => (
                <option key={pr.id} value={pr.id}>
                  {[pr.documentNumber || 'Draft', pr.counterpartyName || pr.title].filter(Boolean).join(' · ')}
                </option>
              ))}
              <option value="__external__">External contract</option>
            </select>
          </div>
          {parentRecordId === '__external__' && usesParentMetaFields && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem' }}>
              <div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: '0.2rem' }}>Parent No.</div>
                <input
                  type="text"
                  value={fieldValues.parent_document_number || ''}
                  onChange={(e) => onChangeFieldValue('parent_document_number', e.target.value)}
                  placeholder="01/2026/HĐ"
                  style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.78rem', padding: '0.34rem 0.45rem' }}
                />
              </div>
              <div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginBottom: '0.2rem' }}>Parent Date</div>
                <DateInput
                  value={fieldValues.parent_document_date || ''}
                  onChange={(iso) => onChangeFieldValue('parent_document_date', iso)}
                  style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.78rem', padding: '0.34rem 0.4rem' }}
                />
              </div>
            </div>
          )}
        </div>
      );
    }

    if (target.kind === 'slot') return renderSlotBody();
    if (target.kind === 'field') return renderFieldBody(target.field);

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
        <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-primary)' }}>
          {target.label}
        </div>
        <div style={{ fontSize: '0.74rem', fontFamily: 'monospace', color: 'var(--text-muted)', wordBreak: 'break-word' }}>
          Calculated · {target.expression || 'auto'}
        </div>
        {target.sourceFields.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginTop: '0.15rem' }}>
            {target.sourceFields.map(sf => (
              <button
                key={sf.key}
                type="button"
                onClick={() => onJumpToNavKey(`field:${sf.key}`)}
                style={{
                  border: '1px solid var(--neutral-border)',
                  background: 'var(--neutral-bg)',
                  color: 'var(--text-primary)',
                  fontSize: '0.74rem',
                  fontWeight: 500,
                  padding: '0.22rem 0.5rem',
                  borderRadius: '5px',
                  cursor: 'pointer',
                  margin: 0
                }}
              >
                {sf.label}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return ReactDOM.createPortal(
    <div
      ref={popoverRef}
      className="no-print"
      onKeyDown={handleKeyDown}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        top: pos.top,
        left: pos.left,
        width: '296px',
        background: '#ffffff',
        border: '1px solid var(--neutral-border)',
        borderRadius: '10px',
        boxShadow: '0 10px 28px rgba(15, 23, 42, 0.14)',
        padding: '0.7rem 0.75rem',
        zIndex: 1200
      }}
    >
      {renderBody()}

      {target.kind !== 'computed' && stepTotal > 1 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: '0.6rem',
            paddingTop: '0.45rem',
            borderTop: '1px solid var(--neutral-border)'
          }}
        >
          <button
            type="button"
            onClick={() => onStep(-1)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.2rem',
              border: 'none',
              background: 'transparent',
              color: 'var(--text-secondary)',
              fontSize: '0.74rem',
              fontWeight: 500,
              padding: '0.15rem 0.25rem',
              margin: 0,
              cursor: 'pointer'
            }}
          >
            <ChevronLeft size={13} />
            <span>Prev</span>
          </button>

          <span style={{ fontSize: '0.71rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
            {stepIndex >= 0 ? `${stepIndex + 1} / ${stepTotal}` : `${stepTotal}`}
          </span>

          <button
            type="button"
            onClick={() => onStep(1)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.2rem',
              border: 'none',
              background: 'transparent',
              color: 'var(--text-primary)',
              fontSize: '0.74rem',
              fontWeight: 600,
              padding: '0.15rem 0.25rem',
              margin: 0,
              cursor: 'pointer'
            }}
          >
            <span>Next</span>
            <ChevronRight size={13} />
          </button>
        </div>
      )}
    </div>,
    document.body
  );
}
