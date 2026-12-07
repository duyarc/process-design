import { useState } from 'react';
import { ArrowUp, ArrowDown, Plus, Trash2 } from 'lucide-react';
import type {
  ContractAutoFieldDef,
  ContractFieldDef,
  ContractMasterSlot,
  MasterList,
  MasterRecord
} from '../../types';
import {
  formatSlotRecordOptionLabel,
  sortContractMasterSlots,
  type ExtractedMergeChip
} from '../../utils/contractUtils';

interface ContractFieldsDrawerProps {
  isOpen: boolean;
  readOnly?: boolean;
  masterLists: MasterList[];
  recordsByListCode: Record<string, MasterRecord[]>;
  masterSlots: ContractMasterSlot[];
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
  usedChips: ExtractedMergeChip[];
  unmappedPlaceholders: string[];
  onClose?: () => void;
  onAddSlot: (list: MasterList) => void;
  onUpdateSlot: (slotId: string, patch: Partial<ContractMasterSlot>) => void;
  onRemoveSlot: (slotId: string) => void;
  onMoveField: (index: number, delta: -1 | 1) => void;
  onDeleteField: (fieldId: string) => void;
  onDeleteAutoField: (autoId: string) => void;
  onFocusChip: (matchKey: string) => void;
  onJumpToPlaceholder: (placeholderText: string) => void;
}

/**
 * Docked 340px Left Rail for ContractBuilder mirroring ContractFiller's Document -> Parties -> Details structure.
 */
export default function ContractFieldsDrawer({
  isOpen,
  readOnly = false,
  masterLists,
  recordsByListCode,
  masterSlots,
  fields,
  autoFields,
  usedChips,
  unmappedPlaceholders,
  onAddSlot,
  onUpdateSlot,
  onRemoveSlot,
  onMoveField,
  onDeleteField,
  onDeleteAutoField,
  onFocusChip,
  onJumpToPlaceholder
}: ContractFieldsDrawerProps) {
  const [addingSlotListCode, setAddingSlotListCode] = useState('');

  if (!isOpen) return null;

  const countForSlot = (slotId: string) => usedChips.filter(c => c.source === 'master' && c.slotId === slotId).length;
  const countForField = (key: string) => usedChips.filter(c => c.source === 'field' && c.fieldKey === key).length;
  const countForAuto = (key: string, kind: ContractAutoFieldDef['kind']) => {
    const src =
      kind === 'auto_number'
        ? 'auto_number'
        : kind === 'auto_date'
          ? 'auto_date'
          : kind === 'formula'
            ? 'formula'
            : 'currency_words';
    return usedChips.filter(c => c.source === src && c.fieldKey === key).length;
  };

  const activeCodes = new Set(masterLists.map(l => l.code.toLowerCase()));
  const visibleSlots = sortContractMasterSlots(
    masterSlots.filter(
      slot => countForSlot(slot.id) > 0 || activeCodes.has(slot.listCode.toLowerCase())
    ),
    usedChips,
    masterLists
  );

  return (
    <aside
      className="no-print"
      style={{
        width: '340px',
        flexShrink: 0,
        background: '#ffffff',
        borderRight: '1px solid var(--neutral-border)',
        overflowY: 'auto',
        padding: '1rem 1.15rem 2.5rem 1.15rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '1.15rem'
      }}
    >
      {/* 1. DOCUMENT (Auto Fields) */}
      {autoFields.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', paddingBottom: '1rem', borderBottom: '1px solid var(--neutral-border)' }}>
          <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: '0.15rem' }}>
            Document
          </div>
          {autoFields.map(af => {
            const usedCount = countForAuto(af.key, af.kind);
            const src =
              af.kind === 'auto_number'
                ? 'auto_number'
                : af.kind === 'auto_date'
                  ? 'auto_date'
                  : af.kind === 'formula'
                    ? 'formula'
                    : 'currency_words';
            const kindLabel =
              af.kind === 'formula'
                ? '='
                : af.kind === 'currency_words'
                  ? 'Words'
                  : af.kind === 'auto_date'
                    ? 'Date'
                    : 'Auto';
            return (
              <div
                key={af.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.4rem',
                  padding: '0.32rem 0.35rem',
                  borderRadius: '6px'
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--neutral-bg)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >
                <button
                  type="button"
                  onClick={() => onFocusChip(`${src}::${af.key}`)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    background: 'transparent',
                    border: 'none',
                    textAlign: 'left',
                    padding: 0,
                    margin: 0,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem'
                  }}
                >
                  <span style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {af.label}
                  </span>
                  <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                    {kindLabel} · {usedCount}
                  </span>
                </button>

                {!readOnly && usedCount === 0 && (
                  <button
                    type="button"
                    onClick={() => onDeleteAutoField(af.id)}
                    title="Delete"
                    aria-label="Delete"
                    style={{ background: 'transparent', border: 'none', padding: '2px', cursor: 'pointer', color: 'var(--text-muted)', margin: 0, display: 'inline-flex', flexShrink: 0 }}
                    onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--danger)'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* 2. PARTIES (Master Data Slots) */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', paddingBottom: '1rem', borderBottom: '1px solid var(--neutral-border)' }}>
        <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
          Parties
        </div>

        {visibleSlots.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            No Master Data linked yet.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {visibleSlots.map(slot => {
              const chipCount = countForSlot(slot.id);
              const list = masterLists.find(l => l.code.toLowerCase() === slot.listCode.toLowerCase()) || null;
              const recs = recordsByListCode[slot.listCode.toLowerCase()] || [];
              const defaultRec = slot.defaultRecordId ? recs.find(r => r.id === slot.defaultRecordId) || null : null;
              const defaultLabel = defaultRec ? formatSlotRecordOptionLabel(defaultRec, list) : '';
              return (
                <div key={slot.id} style={{ display: 'flex', flexDirection: 'column', gap: '0.28rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', minWidth: 0 }}>
                      <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {slot.label}
                      </span>
                      <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                        · {chipCount}
                      </span>
                    </div>
                    {!readOnly && chipCount === 0 && (
                      <button
                        type="button"
                        onClick={() => onRemoveSlot(slot.id)}
                        title="Delete"
                        aria-label="Delete"
                        style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px', margin: 0, display: 'inline-flex', flexShrink: 0 }}
                        onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--danger)'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>

                  {readOnly ? (
                    <div
                      title={defaultLabel ? `Default: ${defaultLabel}` : 'Default: Pick on fill'}
                      style={{
                        fontSize: '0.76rem',
                        color: defaultLabel ? 'var(--text-secondary)' : 'var(--text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        paddingLeft: '0.05rem'
                      }}
                    >
                      {defaultLabel ? `Default: ${defaultLabel}` : 'Default: Pick on fill'}
                    </div>
                  ) : (
                    <select
                      value={slot.defaultRecordId || ''}
                      onChange={(e) => onUpdateSlot(slot.id, { defaultRecordId: e.target.value || null })}
                      style={{ fontSize: '0.8rem', padding: '0.36rem 0.5rem', background: '#ffffff' }}
                    >
                      <option value="">Default: None (Pick on fill)</option>
                      {recs.map(r => (
                        <option key={r.id} value={r.id}>{formatSlotRecordOptionLabel(r, list)}</option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {!readOnly && masterLists.length > 0 && (
          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginTop: '0.1rem' }}>
            <select
              value={addingSlotListCode}
              onChange={(e) => setAddingSlotListCode(e.target.value)}
              style={{ fontSize: '0.78rem', padding: '0.34rem 0.45rem', flex: 1, minWidth: 0 }}
            >
              <option value="">Add Master Data...</option>
              {masterLists.map(l => (
                <option key={l.id} value={l.code}>{l.name}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={!addingSlotListCode}
              className="btn btn-secondary btn-sm"
              onClick={() => {
                const target = masterLists.find(l => l.code === addingSlotListCode);
                if (target) {
                  onAddSlot(target);
                  setAddingSlotListCode('');
                }
              }}
              style={{ margin: 0, flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: '0.2rem', height: '30px', padding: '0 0.55rem', fontSize: '0.76rem' }}
            >
              <Plus size={13} />
              <span>Add</span>
            </button>
          </div>
        )}
      </section>

      {/* 3. DETAILS (Manual Fields) */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
        <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: '0.15rem' }}>
          Details
        </div>
        {fields.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            {readOnly ? 'No manual fields.' : 'Select text on the page to add fields.'}
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            {fields.map((f, idx) => {
              const usedCount = countForField(f.key);
              return (
                <div
                  key={f.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.4rem',
                    padding: '0.32rem 0.35rem',
                    borderRadius: '6px'
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--neutral-bg)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                >
                  <button
                    type="button"
                    onClick={() => onFocusChip(`field::${f.key}`)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      background: 'transparent',
                      border: 'none',
                      textAlign: 'left',
                      padding: 0,
                      margin: 0,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.45rem'
                    }}
                  >
                    <span style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {f.label}
                    </span>
                    <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                      {f.type} · {usedCount}
                    </span>
                  </button>

                  {!readOnly && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => onMoveField(idx, -1)}
                        title="Move up"
                        aria-label="Move up"
                        style={{ background: 'transparent', border: 'none', padding: '2px', cursor: idx === 0 ? 'default' : 'pointer', color: idx === 0 ? '#cbd5e1' : 'var(--text-muted)', margin: 0, display: 'inline-flex' }}
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === fields.length - 1}
                        onClick={() => onMoveField(idx, 1)}
                        title="Move down"
                        aria-label="Move down"
                        style={{ background: 'transparent', border: 'none', padding: '2px', cursor: idx === fields.length - 1 ? 'default' : 'pointer', color: idx === fields.length - 1 ? '#cbd5e1' : 'var(--text-muted)', margin: 0, display: 'inline-flex' }}
                      >
                        <ArrowDown size={12} />
                      </button>
                      {usedCount === 0 && (
                        <button
                          type="button"
                          onClick={() => onDeleteField(f.id)}
                          title="Delete"
                          aria-label="Delete"
                          style={{ background: 'transparent', border: 'none', padding: '2px', cursor: 'pointer', color: 'var(--text-muted)', margin: 0, display: 'inline-flex' }}
                          onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--danger)'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. UNMAPPED · N (Silent when 0) */}
      {unmappedPlaceholders.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', paddingTop: '1rem', borderTop: '1px solid var(--neutral-border)' }}>
          <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--warning)', letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: '0.15rem', fontVariantNumeric: 'tabular-nums' }}>
            Unmapped · {unmappedPlaceholders.length}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            {unmappedPlaceholders.map((ph, idx) => (
              <button
                key={`${ph}_${idx}`}
                type="button"
                onClick={() => onJumpToPlaceholder(ph)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  padding: '0.34rem 0.4rem',
                  borderRadius: '6px',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-primary)',
                  fontSize: '0.8rem',
                  textAlign: 'left',
                  cursor: 'pointer',
                  margin: 0
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--neutral-bg)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    border: '1.5px solid var(--warning)',
                    background: 'transparent',
                    flexShrink: 0
                  }}
                />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ph}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </aside>
  );
}
