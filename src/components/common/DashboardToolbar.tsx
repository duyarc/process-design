import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { Check, ChevronLeft, ChevronRight, ListFilter, Search, X } from 'lucide-react';

export interface DashboardToolbarFilterOption {
  value: string;
  label: string;
}

export interface DashboardToolbarFilterConfig {
  key?: string;
  label?: string;
  value: string;
  allValue?: string;
  allLabel?: string;
  defaultValue?: string;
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
  filterGroups?: DashboardToolbarFilterConfig[];
  utilityActions?: React.ReactNode;
  actions?: React.ReactNode;
  embedded?: boolean;
  bare?: boolean;
  searchWidth?: string;
  searchPlacement?: 'left' | 'right';
  hideSearch?: boolean;
}

function getGroupOptions(group: DashboardToolbarFilterConfig): DashboardToolbarFilterOption[] {
  const allVal = group.allValue ?? 'ALL';
  if (group.allLabel && !group.options.some((o) => o.value === allVal)) {
    return [{ value: allVal, label: group.allLabel }, ...group.options];
  }
  return group.options;
}

function getGroupDefault(group: DashboardToolbarFilterConfig): string {
  return group.defaultValue ?? group.allValue ?? 'ALL';
}

export default function DashboardToolbar({
  searchQuery,
  onSearchChange,
  placeholder = 'Search',
  leading,
  filter,
  filterGroups,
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
  const [activeGroupIdx, setActiveGroupIdx] = useState<number | null>(null);
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  const normalizedGroups =
    filterGroups && filterGroups.length > 0 ? filterGroups : filter ? [filter] : [];
  const hasFilter = normalizedGroups.length > 0;
  const isMultiGroup = normalizedGroups.length > 1;

  useEffect(() => {
    if (!hasFilter) {
      setPopoverPos(null);
      setActiveGroupIdx(null);
    }
  }, [hasFilter]);

  useEffect(() => {
    if (!popoverPos) return;
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (queryRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setPopoverPos(null);
      setActiveGroupIdx(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isMultiGroup && isNarrowViewport && activeGroupIdx !== null) {
          setActiveGroupIdx(null);
        } else {
          setPopoverPos(null);
          setActiveGroupIdx(null);
        }
      }
    };
    const handleClose = () => {
      setPopoverPos(null);
      setActiveGroupIdx(null);
    };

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
  }, [popoverPos, isMultiGroup, isNarrowViewport, activeGroupIdx]);

  const openPopoverForGroup = (groupIdx?: number) => {
    const el = queryRef.current;
    if (!el) return;
    setIsNarrowViewport(window.innerWidth < 640);
    const rect = el.getBoundingClientRect();
    setPopoverPos({
      top: rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right)
    });
    setActiveGroupIdx(typeof groupIdx === 'number' ? groupIdx : null);
  };

  const togglePopover = () => {
    if (popoverPos) {
      setPopoverPos(null);
      setActiveGroupIdx(null);
      return;
    }
    openPopoverForGroup();
  };

  const singleGroup = !isMultiGroup ? normalizedGroups[0] : undefined;
  const singleAllValue = singleGroup ? getGroupDefault(singleGroup) : 'ALL';
  const singleOptions = singleGroup ? getGroupOptions(singleGroup) : [];
  const singleActiveOption =
    singleGroup && singleGroup.value !== singleAllValue
      ? singleOptions.find((o) => o.value === singleGroup.value)
      : undefined;
  const isSingleFilterActive = Boolean(singleActiveOption);

  const activeChips = isMultiGroup
    ? normalizedGroups
        .map((group, groupIndex) => {
          const defaultVal = getGroupDefault(group);
          if (group.value === defaultVal) return null;
          const matched = getGroupOptions(group).find((o) => o.value === group.value);
          if (!matched) return null;
          return {
            groupIndex,
            key: group.key || group.label || String(groupIndex),
            groupLabel: group.label || group.ariaLabel,
            defaultValue: defaultVal,
            option: matched,
            onChange: group.onChange
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
    : [];

  const externalChipsNode =
    !hideSearch && isMultiGroup && activeChips.length > 0 ? (
      <div className="dashboard-toolbar-active-chips">
        {activeChips.map((chip) => (
          <div key={chip.key} className="dashboard-toolbar-external-chip">
            <button
              type="button"
              className="dashboard-toolbar-filter-chip-label"
              onClick={() => openPopoverForGroup(chip.groupIndex)}
              title={`${chip.groupLabel}: ${chip.option.label}`}
              aria-label={`Change ${chip.groupLabel} filter (${chip.option.label})`}
            >
              {chip.option.label}
            </button>
            <button
              type="button"
              className="dashboard-toolbar-filter-chip-clear"
              onClick={(e) => {
                e.stopPropagation();
                chip.onChange(chip.defaultValue);
              }}
              title={`Reset ${chip.groupLabel}`}
              aria-label={`Reset ${chip.groupLabel} filter`}
            >
              <X size={11} />
            </button>
          </div>
        ))}
      </div>
    ) : null;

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
      {hasFilter && (
        <>
          <span className="dashboard-toolbar-filter-divider" aria-hidden="true" />
          {!isMultiGroup && singleGroup && isSingleFilterActive && singleActiveOption ? (
            <div className="dashboard-toolbar-filter-chip">
              <button
                type="button"
                className="dashboard-toolbar-filter-chip-label"
                onClick={togglePopover}
                title={singleActiveOption.label}
                aria-label={singleGroup.ariaLabel}
                aria-expanded={Boolean(popoverPos)}
                aria-haspopup="listbox"
              >
                {singleActiveOption.label}
              </button>
              <button
                type="button"
                className="dashboard-toolbar-filter-chip-clear"
                onClick={(e) => {
                  e.stopPropagation();
                  setPopoverPos(null);
                  singleGroup.onChange(singleAllValue);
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
              className={
                isMultiGroup && activeChips.length > 0
                  ? 'dashboard-toolbar-filter-trigger is-active'
                  : 'dashboard-toolbar-filter-trigger'
              }
              onClick={togglePopover}
              title="Filter"
              aria-label={singleGroup?.ariaLabel || 'Filter'}
              aria-expanded={Boolean(popoverPos)}
              aria-haspopup={isMultiGroup ? 'menu' : 'listbox'}
            >
              <ListFilter size={14} />
            </button>
          )}
        </>
      )}
    </div>
  ) : null;

  const hasRightControls = (searchPlacement === 'right' && Boolean(searchNode)) || Boolean(actions);
  const activeSubmenuGroup =
    isMultiGroup && activeGroupIdx !== null ? normalizedGroups[activeGroupIdx] : undefined;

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
        {searchPlacement === 'left' && externalChipsNode}
      </div>

      {(utilityActions || hasRightControls) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0, marginLeft: 'auto', flexWrap: 'wrap' }}>
          {utilityActions && (
            <div style={{ display: 'inline-flex', alignItems: 'center', marginRight: hasRightControls ? '0.35rem' : 0 }}>
              {utilityActions}
            </div>
          )}
          {searchPlacement === 'right' && externalChipsNode}
          {searchPlacement === 'right' && searchNode}
          {actions}
        </div>
      )}

      {popoverPos && !isMultiGroup && singleGroup && ReactDOM.createPortal(
        <div
          ref={popoverRef}
          role="listbox"
          aria-label={singleGroup.ariaLabel}
          className="dashboard-toolbar-filter-popover"
          style={{
            position: 'fixed',
            top: popoverPos.top,
            right: popoverPos.right,
            zIndex: 1200
          }}
        >
          {singleOptions.map((opt) => {
            const isSelected = singleGroup.value === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={isSelected ? 'dashboard-toolbar-filter-option is-selected' : 'dashboard-toolbar-filter-option'}
                onClick={() => {
                  singleGroup.onChange(opt.value);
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

      {popoverPos && isMultiGroup && ReactDOM.createPortal(
        <div
          ref={popoverRef}
          className="dashboard-toolbar-submenu-anchor"
          style={{
            top: popoverPos.top,
            right: popoverPos.right
          }}
        >
          {isNarrowViewport && activeSubmenuGroup ? (
            <div className="dashboard-toolbar-filter-popover" role="listbox" aria-label={activeSubmenuGroup.ariaLabel}>
              <button
                type="button"
                className="dashboard-toolbar-filter-back"
                onClick={() => setActiveGroupIdx(null)}
              >
                <ChevronLeft size={13} />
                <span>{activeSubmenuGroup.label || activeSubmenuGroup.ariaLabel}</span>
              </button>
              {getGroupOptions(activeSubmenuGroup).map((opt) => {
                const isSelected = activeSubmenuGroup.value === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={isSelected ? 'dashboard-toolbar-filter-option is-selected' : 'dashboard-toolbar-filter-option'}
                    onClick={() => {
                      activeSubmenuGroup.onChange(opt.value);
                      setActiveGroupIdx(null);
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
            </div>
          ) : (
            <>
              <div className="dashboard-toolbar-filter-popover" role="menu" aria-label="Filter criteria">
                {normalizedGroups.map((group, idx) => {
                  const defaultVal = getGroupDefault(group);
                  const isNonDefault = group.value !== defaultVal;
                  const currentLabel =
                    getGroupOptions(group).find((o) => o.value === group.value)?.label ?? group.value;
                  const isOpen = activeGroupIdx === idx;

                  return (
                    <button
                      key={group.key || group.label || idx}
                      type="button"
                      role="menuitem"
                      aria-haspopup="listbox"
                      aria-expanded={isOpen}
                      className={isOpen ? 'dashboard-toolbar-filter-group-row is-open' : 'dashboard-toolbar-filter-group-row'}
                      onMouseEnter={() => setActiveGroupIdx(idx)}
                      onClick={() => setActiveGroupIdx((prev) => (prev === idx ? null : idx))}
                    >
                      <span style={{ fontWeight: 500 }}>{group.label || group.ariaLabel}</span>
                      <span
                        className={
                          isNonDefault
                            ? 'dashboard-toolbar-filter-group-value is-active'
                            : 'dashboard-toolbar-filter-group-value'
                        }
                      >
                        <span>{currentLabel}</span>
                        <ChevronRight size={13} style={{ flexShrink: 0 }} />
                      </span>
                    </button>
                  );
                })}
              </div>

              {!isNarrowViewport && activeSubmenuGroup && (
                <div
                  className="dashboard-toolbar-filter-submenu"
                  role="listbox"
                  aria-label={activeSubmenuGroup.ariaLabel}
                >
                  {getGroupOptions(activeSubmenuGroup).map((opt) => {
                    const isSelected = activeSubmenuGroup.value === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={isSelected ? 'dashboard-toolbar-filter-option is-selected' : 'dashboard-toolbar-filter-option'}
                        onClick={() => activeSubmenuGroup.onChange(opt.value)}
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
                </div>
              )}
            </>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
