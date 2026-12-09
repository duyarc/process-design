import { useEffect, useRef } from 'react';
import type {
  ContractAutoFieldDef,
  ContractFieldDef,
  ContractMasterSlot,
  MasterList
} from '../../types';
import {
  groupChipsIntoNavigatorRuns,
  type ExtractedMergeChip,
  type NavigatorChipItem
} from '../../utils/contractUtils';

interface ContractFieldsDrawerProps {
  isOpen: boolean;
  masterLists: MasterList[];
  masterSlots: ContractMasterSlot[];
  fields: ContractFieldDef[];
  autoFields: ContractAutoFieldDef[];
  usedChips: ExtractedMergeChip[];
  unmappedPlaceholders: string[];
  activeNavKey?: string | null;
  onSelectChip: (item: NavigatorChipItem) => void;
  onJumpToPlaceholder: (placeholderText: string) => void;
}

/**
 * Pure 210px Document Navigator for ContractBuilder grouping contiguous Master Slot chips
 * in exact top-to-bottom document order alongside conditional Unmapped placeholders.
 */
export default function ContractFieldsDrawer({
  isOpen,
  masterLists,
  masterSlots,
  fields,
  autoFields,
  usedChips,
  unmappedPlaceholders,
  activeNavKey = null,
  onSelectChip,
  onJumpToPlaceholder
}: ContractFieldsDrawerProps) {
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!activeNavKey) return;
    itemRefs.current[activeNavKey]?.scrollIntoView({ block: 'nearest' });
  }, [activeNavKey]);

  if (!isOpen) return null;

  const runs = groupChipsIntoNavigatorRuns(usedChips, masterSlots, masterLists, fields, autoFields);

  const renderNavButton = (item: NavigatorChipItem, indented: boolean) => {
    const isActive = activeNavKey === item.navKey;
    return (
      <button
        key={item.navKey}
        ref={(el) => { itemRefs.current[item.navKey] = el; }}
        type="button"
        title={item.fullLabel}
        onClick={() => onSelectChip(item)}
        style={{
          height: '26px',
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          padding: indented ? '0 0.45rem 0 0.85rem' : '0 0.45rem',
          margin: 0,
          border: 'none',
          borderLeft: isActive ? '2px solid var(--primary)' : '2px solid transparent',
          borderRadius: '0 5px 5px 0',
          background: isActive ? 'var(--neutral-bg)' : 'transparent',
          cursor: 'pointer',
          textAlign: 'left',
          transition: 'background 0.12s ease'
        }}
        onMouseEnter={(e) => {
          if (!isActive) e.currentTarget.style.background = 'rgba(241, 245, 249, 0.7)';
        }}
        onMouseLeave={(e) => {
          if (!isActive) e.currentTarget.style.background = 'transparent';
        }}
      >
        <span
          style={{
            fontSize: '0.77rem',
            fontWeight: isActive ? 600 : 400,
            color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            minWidth: 0,
            flex: 1
          }}
        >
          {item.fieldLabel}
        </span>
      </button>
    );
  };

  return (
    <aside
      className="no-print"
      style={{
        width: '210px',
        flexShrink: 0,
        background: '#ffffff',
        borderRight: '1px solid var(--neutral-border)',
        overflowY: 'auto',
        padding: '0.75rem 0.55rem 1.5rem 0.55rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.65rem'
      }}
    >
      {runs.length === 0 && unmappedPlaceholders.length === 0 ? (
        <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)', padding: '0.25rem 0.45rem' }}>
          No fields mapped yet.
        </p>
      ) : (
        <>
          {runs.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.1rem' }}>
              {runs.map(run =>
                run.kind === 'standalone' ? (
                  renderNavButton(run.item, false)
                ) : (
                  <div key={run.runKey} style={{ display: 'flex', flexDirection: 'column', gap: '0.08rem', marginTop: '0.2rem' }}>
                    <div
                      title={run.groupLabel}
                      style={{
                        fontSize: '0.64rem',
                        fontWeight: 700,
                        letterSpacing: '0.05em',
                        textTransform: 'uppercase',
                        color: 'var(--text-muted)',
                        padding: '0.35rem 0.45rem 0.12rem 0.45rem',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {run.groupLabel}
                    </div>
                    {run.items.map(item => renderNavButton(item, true))}
                  </div>
                )
              )}
            </div>
          )}

          {unmappedPlaceholders.length > 0 && (
            <section style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem', paddingTop: '0.7rem', borderTop: '1px solid var(--neutral-border)' }}>
              <div
                style={{
                  fontSize: '0.64rem',
                  fontWeight: 700,
                  color: 'var(--warning)',
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  padding: '0 0.45rem 0.15rem 0.45rem',
                  fontVariantNumeric: 'tabular-nums'
                }}
              >
                Unmapped · {unmappedPlaceholders.length}
              </div>
              {unmappedPlaceholders.map((ph, idx) => (
                <button
                  key={`${ph}_${idx}`}
                  type="button"
                  title={ph}
                  onClick={() => onJumpToPlaceholder(ph)}
                  style={{
                    height: '26px',
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.42rem',
                    padding: '0 0.45rem',
                    borderRadius: '5px',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-primary)',
                    fontSize: '0.77rem',
                    textAlign: 'left',
                    cursor: 'pointer',
                    margin: 0
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(241, 245, 249, 0.7)'; }}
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
            </section>
          )}
        </>
      )}
    </aside>
  );
}
