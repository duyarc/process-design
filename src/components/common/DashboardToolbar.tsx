import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { Check, ListFilter, Search, X } from 'lucide-react';

export interface DashboardToolbarFilterOption {
  value: string;
  label: string;
}

export interface DashboardToolbarFilterConfig {
  value: string;
  allValue?: string;
  allLabel: string;
  ariaLabel: string;
  options: DashboardToolbarFilterOption[];
  onChange: (value: string) => void;
}

export interface DashboardToolbarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  placeholder?: string;
  leading?: React.ReactNode;
  filter?: DashboardToolbarFilterConfig;
  utilityActions?: React.ReactNode;
  actions?: React.ReactNode;
  embedded?: boolean;
  bare?: boolean;
  searchWidth?: string;
  searchPlacement?: 'left' | 'right';
  hideSearch?: boolean;
}

export default function DashboardToolbar({
  searchQuery,
  onSearchChange,
  placeholder = 'Search',
  leading,
  filter,
  utilityActions,
  actions,
  embedded = false,
  bare = false,
  searchWidth,
  searchPlacement = 'left',
  hideSearch = false
}: DashboardToolbarProps) {
  const queryRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; right: number } | null>(null);

  useEffect(() => {
    if (!filter) {
      setPopoverPos(null);
    }
  }, [filter]);

  useEffect(() => {
    if (!popoverPos) return;
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (queryRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setPopoverPos(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPopoverPos(null);
      }
    };
    const handleClose = () => setPopoverPos(null);

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleClose, true);
    window.addEventListener('resize', handleClose);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleClose, true);
      window.removeEventListener('resize', handleClose);
    };
  }, [popoverPos]);

  const togglePopover = () => {
    if (popoverPos) {
      setPopoverPos(null);
      return;
    }
    const el = queryRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPopoverPos({
      top: rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right)
    });
  };

  const allValue = filter?.allValue ?? 'ALL';
  const activeOption = filter && filter.value !== allValue
    ? filter.options.find(o => o.value === filter.value)
    : undefined;
  const isFilterActive = Boolean(activeOption);

  const searchNode = !hideSearch ? (
    <div
      ref={queryRef}
      className={bare ? 'dashboard-toolbar-query' : 'dashboard-toolbar-query dashboard-toolbar-query--embedded'}
      style={{ width: searchWidth || (bare ? '260px' : '300px') }}
    >
      <Search
        size={15}
        style={{
          color: 'var(--text-muted)',
          flexShrink: 0,
          pointerEvents: 'none'
        }}
      />
      <input
        type="text"
        className="dashboard-toolbar-search"
        placeholder={placeholder}
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (searchQuery) {
              e.preventDefault();
              onSearchChange('');
            } else {
              e.currentTarget.blur();
            }
          }
        }}
      />
      {searchQuery && (
        <button
          type="button"
          className="dashboard-toolbar-clear-btn"
          onClick={() => onSearchChange('')}
          title="Clear"
          aria-label="Clear search"
        >
          <X size={13} />
        </button>
      )}
      {filter && (
        <>
          <span className="dashboard-toolbar-filter-divider" aria-hidden="true" />
          {isFilterActive && activeOption ? (
            <div className="dashboard-toolbar-filter-chip">
              <button
                type="button"
                className="dashboard-toolbar-filter-chip-label"
                onClick={togglePopover}
                title={activeOption.label}
                aria-label={filter.ariaLabel}
                aria-expanded={Boolean(popoverPos)}
                aria-haspopup="listbox"
              >
                {activeOption.label}
              </button>
              <button
                type="button"
                className="dashboard-toolbar-filter-chip-clear"
                onClick={(e) => {
                  e.stopPropagation();
                  setPopoverPos(null);
                  filter.onChange(allValue);
                }}
                title="Clear"
                aria-label="Clear filter"
              >
                <X size={11} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="dashboard-toolbar-filter-trigger"
              onClick={togglePopover}
              title="Filter"
              aria-label={filter.ariaLabel}
              aria-expanded={Boolean(popoverPos)}
              aria-haspopup="listbox"
            >
              <ListFilter size={14} />
            </button>
          )}
        </>
      )}
    </div>
  ) : null;

  const hasRightControls = (searchPlacement === 'right' && Boolean(searchNode)) || Boolean(actions);

  return (
    <div
      className={embedded || bare ? undefined : 'paper-card'}
      style={{
        padding: bare ? 0 : '0.75rem 1rem',
        minHeight: bare ? '36px' : '60px',
        boxSizing: 'border-box',
        display: 'flex',
        gap: bare ? '0.6rem' : '0.75rem',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        background: bare ? 'transparent' : embedded ? 'var(--neutral-card)' : undefined,
        borderBottom: embedded && !bare ? '1px solid var(--neutral-border)' : undefined,
        marginBottom: embedded && !bare ? 0 : '0.85rem'
      }}
    >
      <div style={{ display: 'flex', gap: bare ? '0.6rem' : '0.75rem', flex: 1, minWidth: '280px', flexWrap: 'wrap', alignItems: 'center' }}>
        {leading}
        {searchPlacement === 'left' && searchNode}
      </div>

      {(utilityActions || hasRightControls) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0, marginLeft: 'auto', flexWrap: 'wrap' }}>
          {utilityActions && (
            <div style={{ display: 'inline-flex', alignItems: 'center', marginRight: hasRightControls ? '0.35rem' : 0 }}>
              {utilityActions}
            </div>
          )}
          {searchPlacement === 'right' && searchNode}
          {actions}
        </div>
      )}

      {popoverPos && filter && ReactDOM.createPortal(
        <div
          ref={popoverRef}
          role="listbox"
          aria-label={filter.ariaLabel}
          className="dashboard-toolbar-filter-popover"
          style={{
            position: 'fixed',
            top: popoverPos.top,
            right: popoverPos.right,
            zIndex: 1200
          }}
        >
          {[{ value: allValue, label: filter.allLabel }, ...filter.options].map(opt => {
            const isSelected = filter.value === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={isSelected ? 'dashboard-toolbar-filter-option is-selected' : 'dashboard-toolbar-filter-option'}
                onClick={() => {
                  filter.onChange(opt.value);
                  setPopoverPos(null);
                }}
              >
                {isSelected ? (
                  <Check size={13} style={{ flexShrink: 0 }} />
                ) : (
                  <span style={{ width: '13px', flexShrink: 0 }} />
                )}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>,
        document.body
      )}
    </div>
  );
}
