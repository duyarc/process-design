import { useEffect, useRef } from 'react';
import { Trash2 } from 'lucide-react';

export interface FillNavItem {
  key: string;
  section: 'document' | 'parties' | 'details';
  label: string;
  missing: boolean;
  chipMatchKey: string;
  navType: 'doc_number' | 'doc_date' | 'parent_contract' | 'slot' | 'field';
  slotId?: string;
  fieldKey?: string;
}

interface ContractFillNavigatorProps {
  items: FillNavItem[];
  activeNavKey: string | null;
  canDeleteDraft: boolean;
  disabled?: boolean;
  onSelectItem: (item: FillNavItem, itemRect: DOMRect) => void;
  onDeleteDraft: () => void;
}

const SECTION_LABELS: Array<{ id: FillNavItem['section']; title: string }> = [
  { id: 'document', title: 'Document' },
  { id: 'parties', title: 'Parties' },
  { id: 'details', title: 'Details' }
];

/**
 * Slim 200px 1-line Left Rail Navigator for ContractFiller: shows jump targets without repeating canvas values.
 */
export default function ContractFillNavigator({
  items,
  activeNavKey,
  canDeleteDraft,
  disabled = false,
  onSelectItem,
  onDeleteDraft
}: ContractFillNavigatorProps) {
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!activeNavKey) return;
    itemRefs.current[activeNavKey]?.scrollIntoView({ block: 'nearest' });
  }, [activeNavKey]);

  return (
    <aside
      className="no-print"
      style={{
        width: '200px',
        flexShrink: 0,
        background: '#ffffff',
        borderRight: '1px solid var(--neutral-border)',
        overflowY: 'auto',
        padding: '0.85rem 0.6rem 1.25rem 0.6rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.85rem'
      }}
    >
      {SECTION_LABELS.map(sec => {
        const secItems = items.filter(it => it.section === sec.id);
        if (secItems.length === 0) return null;
        return (
          <section key={sec.id} style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
            <div
              style={{
                fontSize: '0.66rem',
                fontWeight: 700,
                color: 'var(--text-muted)',
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                padding: '0 0.45rem 0.2rem 0.55rem'
              }}
            >
              {sec.title}
            </div>
            {secItems.map(item => {
              const isActive = activeNavKey === item.key;
              return (
                <button
                  key={item.key}
                  ref={(el) => { itemRefs.current[item.key] = el; }}
                  type="button"
                  title={item.label}
                  onClick={(e) => onSelectItem(item, e.currentTarget.getBoundingClientRect())}
                  style={{
                    height: '28px',
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.42rem',
                    padding: '0 0.45rem',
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
                    aria-hidden="true"
                    style={{
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      flexShrink: 0,
                      border: item.missing ? '1.5px solid var(--warning)' : 'none',
                      background: 'transparent'
                    }}
                  />
                  <span
                    style={{
                      fontSize: '0.78rem',
                      fontWeight: isActive ? 600 : item.missing ? 500 : 400,
                      color: isActive || item.missing ? 'var(--text-primary)' : 'var(--text-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      flex: 1,
                      minWidth: 0
                    }}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </section>
        );
      })}

      {canDeleteDraft && (
        <div style={{ marginTop: 'auto', paddingTop: '0.7rem', borderTop: '1px solid var(--neutral-border)' }}>
          <button
            type="button"
            disabled={disabled}
            onClick={onDeleteDraft}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              border: 'none',
              background: 'transparent',
              color: 'var(--text-muted)',
              fontSize: '0.76rem',
              fontWeight: 500,
              padding: '0.2rem 0.45rem',
              margin: 0,
              cursor: disabled ? 'not-allowed' : 'pointer',
              transition: 'color 0.15s ease'
            }}
            onMouseEnter={(e) => { if (!disabled) e.currentTarget.style.color = 'var(--danger)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
          >
            <Trash2 size={13} />
            <span>Delete draft</span>
          </button>
        </div>
      )}
    </aside>
  );
}
