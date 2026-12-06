import { useState, useEffect } from 'react';
import ReactDOM from 'react-dom';
import { X, ArrowUp, ArrowDown, Plus, Trash2, Database, Type, Hash, AlertCircle } from 'lucide-react';
import type {
  ContractAutoFieldDef,
  ContractFieldDef,
  ContractMasterSlot,
  MasterList,
  MasterRecord
} from '../../types';
import type { ExtractedMergeChip } from '../../utils/contractUtils';

interface ContractFieldsDrawerProps {
  isOpen: boolean;
  masterLists: MasterList[];
  recordsByListCode: Record<string, MasterRecord[]>;
  masterSlots: ContractMasterSlot[];
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
  usedChips: ExtractedMergeChip[];
  unmappedPlaceholders: string[];
  onClose: () => void;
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
 * Collapsible Template Fields Outline Drawer displaying Master Data slots, Fields, Auto Fields, and unmapped placeholders.
 */
export default function ContractFieldsDrawer({
  isOpen,
  masterLists,
  recordsByListCode,
  masterSlots,
  fields,
  autoFields,
  usedChips,
  unmappedPlaceholders,
  onClose,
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

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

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

  return ReactDOM.createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.25)',
        display: 'flex',
        justifyContent: 'flex-end',
        zIndex: 9990
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '380px',
          height: '100%',
          background: '#ffffff',
          boxShadow: '-8px 0 28px rgba(15, 23, 42, 0.14)',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.9rem 1.15rem', borderBottom: '1px solid var(--neutral-border)', background: '#fafbfc' }}>
          <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>
            Fields ({usedChips.length})
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '0.2rem', display: 'flex' }}
          >
            <X size={17} />
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '1rem 1.15rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {/* 1. Master Data */}
          <section>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>
              Master Data
            </div>

            {(() => {
              const activeCodes = new Set(masterLists.map(l => l.code.toLowerCase()));
              const visibleSlots = masterSlots.filter(
                slot => countForSlot(slot.id) > 0 || activeCodes.has(slot.listCode.toLowerCase())
              );
              if (visibleSlots.length === 0) {
                return (
                  <p style={{ margin: '0 0 0.5rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    No Master Data linked yet.
                  </p>
                );
              }
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '0.5rem' }}>
                  {visibleSlots.map(slot => {
                    const chipCount = countForSlot(slot.id);
                    const recs = recordsByListCode[slot.listCode.toLowerCase()] || [];
                    return (
                      <div
                        key={slot.id}
                        style={{
                          border: '1px solid var(--neutral-border)',
                          borderRadius: '8px',
                          padding: '0.6rem 0.7rem',
                          background: '#fafbfc',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '0.45rem'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', minWidth: 0 }}>
                            <Database size={13} style={{ color: '#4f46e5', flexShrink: 0 }} />
                            <span style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-primary)' }}>{slot.label}</span>
                            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>· {chipCount}</span>
                          </div>
                          {chipCount === 0 && (
                            <button
                              type="button"
                              onClick={() => onRemoveSlot(slot.id)}
                              title="Remove"
                              style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px', margin: 0 }}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                          <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>Default:</span>
                          <select
                            value={slot.defaultRecordId || ''}
                            onChange={(e) => onUpdateSlot(slot.id, { defaultRecordId: e.target.value || null })}
                            style={{ fontSize: '0.78rem', padding: '0.28rem 0.45rem', background: '#fff' }}
                          >
                            <option value="">None (Pick on fill)</option>
                            {recs.map(r => (
                              <option key={r.id} value={r.id}>{r.title}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {masterLists.length > 0 && (
              <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                <select
                  value={addingSlotListCode}
                  onChange={(e) => setAddingSlotListCode(e.target.value)}
                  style={{ fontSize: '0.78rem', padding: '0.32rem 0.45rem' }}
                >
                  <option value="">Add Master Data list...</option>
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
                  style={{ margin: 0, flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}
                >
                  <Plus size={13} />
                  <span>Add</span>
                </button>
              </div>
            )}
          </section>

          {/* 2. Fields (Manual inputs) */}
          <section>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>
              Fields
            </div>
            {fields.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                No manual fields yet. Select text in the document to create one.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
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
                        padding: '0.45rem 0.55rem',
                        border: '1px solid var(--neutral-border)',
                        borderRadius: '6px',
                        background: '#ffffff'
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => onFocusChip(`field::${f.key}`)}
                        style={{
                          flex: 1, minWidth: 0, background: 'transparent', border: 'none',
                          textAlign: 'left', padding: 0, margin: 0, cursor: 'pointer',
                          display: 'flex', alignItems: 'center', gap: '0.4rem'
                        }}
                      >
                        <Type size={13} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                        <span style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {f.label}
                        </span>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', flexShrink: 0 }}>
                          {f.type} · {usedCount}
                        </span>
                      </button>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMoveField(idx, -1)}
                          title="Move up"
                          style={{ background: 'transparent', border: 'none', padding: '3px', cursor: idx === 0 ? 'default' : 'pointer', color: idx === 0 ? '#cbd5e1' : 'var(--text-secondary)', margin: 0 }}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === fields.length - 1}
                          onClick={() => onMoveField(idx, 1)}
                          title="Move down"
                          style={{ background: 'transparent', border: 'none', padding: '3px', cursor: idx === fields.length - 1 ? 'default' : 'pointer', color: idx === fields.length - 1 ? '#cbd5e1' : 'var(--text-secondary)', margin: 0 }}
                        >
                          <ArrowDown size={12} />
                        </button>
                        {usedCount === 0 && (
                          <button
                            type="button"
                            onClick={() => onDeleteField(f.id)}
                            title="Delete"
                            style={{ background: 'transparent', border: 'none', padding: '3px', cursor: 'pointer', color: 'var(--danger)', margin: 0 }}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 3. Auto Fields */}
          <section>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>
              Auto Fields
            </div>
            {autoFields.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                No auto fields inserted yet.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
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
                  return (
                    <div
                      key={af.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.4rem',
                        padding: '0.45rem 0.55rem',
                        border: '1px solid var(--neutral-border)',
                        borderRadius: '6px',
                        background: '#ffffff'
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => onFocusChip(`${src}::${af.key}`)}
                        style={{
                          flex: 1, minWidth: 0, background: 'transparent', border: 'none',
                          textAlign: 'left', padding: 0, margin: 0, cursor: 'pointer',
                          display: 'flex', alignItems: 'center', gap: '0.4rem'
                        }}
                      >
                        <Hash size={13} style={{ color: '#d97706', flexShrink: 0 }} />
                        <span style={{ fontSize: '0.82rem', fontWeight: 500, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {af.label}
                        </span>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', flexShrink: 0 }}>
                          {af.kind === 'formula' ? '= ' : af.kind === 'currency_words' ? 'Words' : af.kind === 'auto_date' ? 'Date' : 'Auto'} · {usedCount}
                        </span>
                      </button>

                      {usedCount === 0 && (
                        <button
                          type="button"
                          onClick={() => onDeleteAutoField(af.id)}
                          title="Delete"
                          style={{ background: 'transparent', border: 'none', padding: '3px', cursor: 'pointer', color: 'var(--danger)', margin: 0 }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 4. Unmapped [...] */}
          <section>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)', marginBottom: '0.5rem' }}>
              Unmapped Placeholders ({unmappedPlaceholders.length})
            </div>
            {unmappedPlaceholders.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.8rem', color: '#059669', fontWeight: 500 }}>
                All [...] placeholders mapped.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                {unmappedPlaceholders.map((ph, idx) => (
                  <button
                    key={`${ph}_${idx}`}
                    type="button"
                    onClick={() => onJumpToPlaceholder(ph)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '0.4rem',
                      padding: '0.38rem 0.55rem', borderRadius: '6px',
                      border: '1px solid #fde68a', background: '#fffbeb',
                      color: '#92400e', fontSize: '0.8rem', textAlign: 'left',
                      cursor: 'pointer', margin: 0
                    }}
                  >
                    <AlertCircle size={13} style={{ flexShrink: 0 }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ph}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>,
    document.body
  );
}
