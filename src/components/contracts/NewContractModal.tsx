import { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import ReactDOM from 'react-dom';
import { ArrowUpRight, ChevronRight, Search, X } from 'lucide-react';
import type { ContractTemplate } from '../../types';
import { buildContractTemplateTree, normalizeSearchText } from '../../utils/contractUtils';
import { getAuthHeaders } from '../../utils/authHeaders';

const ContractTemplatePreviewModal = lazy(() => import('./ContractTemplatePreviewModal'));
const SWR_TEMPLATES_LIST_KEY = 'swr_contract_templates_list';

interface NewContractModalProps {
  isOpen: boolean;
  canDesignTemplates: boolean;
  parentTemplateIdFilter?: string | null;
  parentRecordLabel?: string | null;
  onClose: () => void;
  onSelectTemplate: (templateId: string) => void;
  onOpenDraftTemplate?: (templateId: string, version?: string) => void;
  onGoToTemplates?: () => void;
}

interface FlatItem {
  tpl: ContractTemplate;
  isChild: boolean;
  isDraftOnly: boolean;
  parentName?: string;
  parentSlotSummary?: string;
}

function getSlotLabelsText(tpl: ContractTemplate): string {
  return (tpl.masterSlots || []).map(s => s.label).filter(Boolean).join(', ');
}

function splitTemplatesForModal(data: ContractTemplate[]) {
  const actives = data.filter(t => t.status === 'ACTIVE');
  const activeIds = new Set(actives.map(t => t.templateId));
  const seenDraftIds = new Set<string>();
  const draftsOnly: ContractTemplate[] = [];
  for (const t of data) {
    if (t.status === 'DRAFT' && !activeIds.has(t.templateId) && !seenDraftIds.has(t.templateId)) {
      seenDraftIds.add(t.templateId);
      draftsOnly.push(t);
    }
  }
  return { actives, draftsOnly };
}

/**
 * 1-click Command-Palette modal for launching a new contract from any published ACTIVE template.
 */
export default function NewContractModal({
  isOpen,
  canDesignTemplates,
  parentTemplateIdFilter = null,
  parentRecordLabel = null,
  onClose,
  onSelectTemplate,
  onOpenDraftTemplate,
  onGoToTemplates
}: NewContractModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [activeTemplates, setActiveTemplates] = useState<ContractTemplate[]>([]);
  const [draftOnlyTemplates, setDraftOnlyTemplates] = useState<ContractTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [previewTemplate, setPreviewTemplate] = useState<ContractTemplate | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setPreviewTemplate(null);
      return;
    }
    setQuery('');
    setActiveIdx(0);
    setPreviewTemplate(null);

    let hasCachedList = false;
    try {
      const cached = sessionStorage.getItem(SWR_TEMPLATES_LIST_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          const { actives, draftsOnly } = splitTemplatesForModal(parsed);
          setActiveTemplates(actives);
          setDraftOnlyTemplates(draftsOnly);
          hasCachedList = true;
        }
      }
    } catch {
      // ignore storage errors
    }

    let active = true;
    const loadActiveTemplates = async () => {
      try {
        if (!hasCachedList) setLoading(true);
        const res = await fetch('/api/contracts/templates?fields=list', { headers: getAuthHeaders() });
        if (!res.ok) return;
        const data: ContractTemplate[] = await res.json();
        if (!active || !Array.isArray(data)) return;
        const { actives, draftsOnly } = splitTemplatesForModal(data);
        setActiveTemplates(actives);
        setDraftOnlyTemplates(draftsOnly);
        try {
          sessionStorage.setItem(SWR_TEMPLATES_LIST_KEY, JSON.stringify(data));
        } catch {
          // ignore storage quota
        }
      } catch {
        // silent fallback to empty list
      } finally {
        if (active) setLoading(false);
      }
    };
    loadActiveTemplates();
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      active = false;
      clearTimeout(focusTimer);
    };
  }, [isOpen]);

  const sourceTemplates = useMemo(() => {
    if (parentTemplateIdFilter) {
      return activeTemplates
        .filter(t => t.parentTemplateId === parentTemplateIdFilter)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.templateId.localeCompare(b.templateId));
    }
    return canDesignTemplates ? [...activeTemplates, ...draftOnlyTemplates] : activeTemplates;
  }, [activeTemplates, draftOnlyTemplates, canDesignTemplates, parentTemplateIdFilter]);

  const tree = useMemo(() => buildContractTemplateTree(sourceTemplates), [sourceTemplates]);

  const flatRows = useMemo<FlatItem[]>(() => {
    const q = normalizeSearchText(query);
    if (parentTemplateIdFilter) {
      return sourceTemplates
        .filter(tpl =>
          !q ||
          normalizeSearchText(tpl.name).includes(q) ||
          normalizeSearchText(tpl.templateId).includes(q) ||
          normalizeSearchText(getSlotLabelsText(tpl)).includes(q)
        )
        .map(tpl => ({ tpl, isChild: false, isDraftOnly: false }));
    }

    if (!q) {
      const list: FlatItem[] = [];
      for (const branch of tree) {
        const pSlots = getSlotLabelsText(branch.parent);
        list.push({ tpl: branch.parent, isChild: false, isDraftOnly: branch.parent.status !== 'ACTIVE' });
        for (const child of branch.children) {
          list.push({
            tpl: child,
            isChild: true,
            isDraftOnly: child.status !== 'ACTIVE',
            parentName: branch.parent.name,
            parentSlotSummary: pSlots
          });
        }
      }
      return list;
    }

    const matches: FlatItem[] = [];
    for (const branch of tree) {
      const pSlots = getSlotLabelsText(branch.parent);
      const pMatch =
        normalizeSearchText(branch.parent.name).includes(q) ||
        normalizeSearchText(branch.parent.templateId).includes(q) ||
        normalizeSearchText(pSlots).includes(q);
      if (pMatch) {
        matches.push({ tpl: branch.parent, isChild: false, isDraftOnly: branch.parent.status !== 'ACTIVE' });
      }
      for (const child of branch.children) {
        const cMatch =
          normalizeSearchText(child.name).includes(q) ||
          normalizeSearchText(child.templateId).includes(q) ||
          normalizeSearchText(branch.parent.name).includes(q) ||
          normalizeSearchText(getSlotLabelsText(child)).includes(q);
        if (cMatch) {
          matches.push({
            tpl: child,
            isChild: true,
            isDraftOnly: child.status !== 'ACTIVE',
            parentName: branch.parent.name,
            parentSlotSummary: pSlots
          });
        }
      }
    }
    return matches;
  }, [parentTemplateIdFilter, sourceTemplates, tree, query]);

  useEffect(() => {
    if (activeIdx >= flatRows.length) {
      setActiveIdx(Math.max(0, flatRows.length - 1));
    }
  }, [flatRows.length, activeIdx]);

  useEffect(() => {
    if (!isOpen || previewTemplate) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown' && flatRows.length > 0) {
        e.preventDefault();
        setActiveIdx(idx => (idx + 1) % flatRows.length);
      } else if (e.key === 'ArrowUp' && flatRows.length > 0) {
        e.preventDefault();
        setActiveIdx(idx => (idx - 1 + flatRows.length) % flatRows.length);
      } else if (e.key === 'Enter' && flatRows[activeIdx]) {
        e.preventDefault();
        const item = flatRows[activeIdx];
        if (item.isDraftOnly) {
          onOpenDraftTemplate?.(item.tpl.templateId, item.tpl.version);
        } else {
          setPreviewTemplate(item.tpl);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, previewTemplate, flatRows, activeIdx, onClose, onOpenDraftTemplate]);

  if (!isOpen) return null;

  const isFiltered = Boolean(query.trim());

  return (
    <>
      {ReactDOM.createPortal(
        <div
          onClick={onClose}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.35)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            paddingTop: '12vh',
            zIndex: 2500
          }}
        >
          <style>{`
            .new-contract-search-input,
            .new-contract-search-input:focus {
              border: none !important;
              outline: none !important;
              box-shadow: none !important;
              background: transparent !important;
              border-radius: 0 !important;
            }
            .new-contract-search-input::placeholder {
              font-style: normal !important;
              color: var(--text-muted) !important;
              opacity: 0.85 !important;
            }
            .new-contract-spine {
              position: relative;
              padding: 10px 0 10px 20px;
            }
            .new-contract-spine::before {
              content: '';
              position: absolute;
              left: 7px;
              top: 0;
              bottom: 0;
              width: 1px;
              background-color: #cbd5e1;
              transition: background-color 0.14s ease;
            }
            .new-contract-spine.is-first::before {
              top: 14px;
            }
            .new-contract-spine.is-last::before {
              bottom: 14px;
            }
            .new-contract-row:hover .new-contract-spine::before,
            .new-contract-row[aria-selected="true"] .new-contract-spine::before {
              background-color: var(--border-focus);
            }
          `}</style>
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '660px',
              margin: '0 1rem',
              background: '#ffffff',
              borderRadius: '12px',
              border: '1px solid var(--neutral-border)',
              boxShadow: '0 16px 40px rgba(15, 23, 42, 0.16)',
              overflow: 'hidden'
            }}
          >
        {/* Top Command-Palette Search Bar */}
        <div
          style={{
            height: '48px',
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            gap: '0.55rem',
            padding: '0 16px',
            borderBottom: '1px solid var(--neutral-border)'
          }}
        >
          <Search size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <input
            ref={inputRef}
            type="text"
            className="new-contract-search-input"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActiveIdx(0); }}
            placeholder={
              parentTemplateIdFilter
                ? (parentRecordLabel ? `Add document to ${parentRecordLabel}...` : 'Search document template...')
                : 'Search by template name or ID...'
            }
            style={{
              flex: 1,
              border: 'none',
              outline: 'none',
              boxShadow: 'none',
              background: 'transparent',
              fontSize: '0.88rem',
              color: 'var(--text-primary)',
              padding: 0,
              margin: 0
            }}
          />
          {query && (
            <button
              type="button"
              onClick={() => { setQuery(''); inputRef.current?.focus(); }}
              title="Clear"
              style={{
                border: 'none', background: 'transparent', color: 'var(--text-muted)',
                cursor: 'pointer', padding: '2px', display: 'flex', margin: 0
              }}
            >
              <X size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{
              border: 'none', background: 'transparent', color: 'var(--text-muted)',
              cursor: 'pointer', padding: '2px', display: 'flex', margin: 0
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Template List */}
        <div role="listbox" style={{ maxHeight: '54vh', overflowY: 'auto', paddingBottom: '4px' }}>
          {loading ? (
            <div style={{ padding: '2.5rem 1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
              Loading templates...
            </div>
          ) : sourceTemplates.length === 0 ? (
            <div style={{ padding: '2.75rem 1.25rem', textAlign: 'center' }}>
              <div style={{ fontSize: '0.9rem', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '0.45rem' }}>
                No published templates yet
              </div>
              {canDesignTemplates && onGoToTemplates && (
                <button
                  type="button"
                  onClick={() => { onClose(); onGoToTemplates(); }}
                  style={{
                    border: 'none', background: 'transparent', color: 'var(--primary)',
                    fontSize: '0.84rem', fontWeight: 600, cursor: 'pointer', padding: '0.2rem 0.4rem', margin: 0
                  }}
                >
                  Go to Templates →
                </button>
              )}
            </div>
          ) : flatRows.length === 0 ? (
            <div style={{ padding: '2.5rem 1.25rem', textAlign: 'center' }}>
              <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>
                No matching templates
              </div>
              <button
                type="button"
                onClick={() => setQuery('')}
                style={{
                  border: 'none', background: 'transparent', color: 'var(--primary)',
                  fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer', padding: '0.2rem 0.4rem', margin: 0
                }}
              >
                Clear
              </button>
            </div>
          ) : (
            flatRows.map((item, idx) => {
              const { tpl, isChild, isDraftOnly, parentName, parentSlotSummary } = item;
              const isActive = idx === activeIdx;
              const isIndentedChild = !isFiltered && isChild;
              const nextIsSiblingChild = !isFiltered && idx + 1 < flatRows.length && flatRows[idx + 1].isChild;
              const isFirstChild = isIndentedChild && (idx === 0 || !flatRows[idx - 1].isChild);
              const isLastChild = isIndentedChild && !nextIsSiblingChild;
              const showGroupDivider = idx < flatRows.length - 1 && !nextIsSiblingChild;
              const slotSummary = getSlotLabelsText(tpl);
              const showSlots = Boolean(slotSummary) && (isFiltered || !isChild || slotSummary !== parentSlotSummary);
              const metaParts: string[] = [];
              if (isFiltered && isChild && parentName) metaParts.push(`↳ ${parentName}`);
              if (showSlots) metaParts.push(slotSummary);

              return (
                <button
                  key={`${tpl.templateId}-${tpl.version}`}
                  type="button"
                  role="option"
                  className="new-contract-row"
                  aria-selected={isActive}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => (isDraftOnly ? onOpenDraftTemplate?.(tpl.templateId, tpl.version) : setPreviewTemplate(tpl))}
                  style={{
                    width: '100%',
                    minHeight: '58px',
                    display: 'flex',
                    alignItems: isIndentedChild ? 'stretch' : 'center',
                    gap: '0.6rem',
                    padding: isIndentedChild ? '0 16px' : '10px 16px',
                    border: 'none',
                    borderBottom: showGroupDivider ? '1px solid var(--neutral-border)' : 'none',
                    background: isActive ? '#f8fafc' : '#ffffff',
                    cursor: 'pointer',
                    textAlign: 'left',
                    margin: 0,
                    fontFamily: 'inherit',
                    appearance: 'none',
                    boxShadow: 'none',
                    boxSizing: 'border-box'
                  }}
                >
                  <span
                    style={{
                      fontFamily: 'monospace',
                      fontSize: '0.73rem',
                      fontWeight: isIndentedChild ? 400 : 600,
                      color: 'var(--text-muted)',
                      opacity: isIndentedChild ? 0.85 : 1,
                      width: '68px',
                      flexShrink: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      display: isIndentedChild ? 'inline-flex' : 'inline-block',
                      alignItems: 'center',
                      padding: isIndentedChild ? '10px 0' : 0
                    }}
                  >
                    {tpl.templateId}
                  </span>

                  <div
                    className={
                      isIndentedChild
                        ? `new-contract-spine${isFirstChild ? ' is-first' : ''}${isLastChild ? ' is-last' : ''}`
                        : undefined
                    }
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center'
                    }}
                  >
                    <div
                      style={{
                        fontSize: isIndentedChild ? '0.84rem' : '0.88rem',
                        lineHeight: '20px',
                        fontWeight: isDraftOnly || isIndentedChild ? 400 : 600,
                        color: isDraftOnly
                          ? 'var(--text-muted)'
                          : isIndentedChild
                            ? (isActive ? 'var(--text-primary)' : 'var(--text-secondary)')
                            : 'var(--text-primary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {tpl.name}
                    </div>
                    {metaParts.length > 0 && (
                      <div
                        style={{
                          fontSize: '0.73rem',
                          lineHeight: '16px',
                          color: 'var(--text-muted)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          marginTop: '2px'
                        }}
                      >
                        {metaParts.join(' · ')}
                      </div>
                    )}
                  </div>

                  {isDraftOnly ? (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.32rem',
                        fontSize: '0.73rem',
                        color: 'var(--text-muted)',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                        padding: isIndentedChild ? '10px 0' : 0
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: '6px',
                          height: '6px',
                          borderRadius: '50%',
                          border: '1.5px solid var(--warning)',
                          background: 'transparent',
                          display: 'inline-block',
                          flexShrink: 0
                        }}
                      />
                      <span>Draft · Publish</span>
                      <ArrowUpRight
                        size={13}
                        style={{
                          color: isActive ? 'var(--primary)' : 'var(--text-muted)',
                          flexShrink: 0
                        }}
                      />
                    </span>
                  ) : (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                        flexShrink: 0,
                        padding: isIndentedChild ? '10px 0' : 0
                      }}
                    >
                      <span
                        style={{
                          fontSize: '0.74rem',
                          color: 'var(--text-muted)',
                          fontVariantNumeric: 'tabular-nums',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {tpl.version}
                      </span>

                      <ChevronRight
                        size={15}
                        style={{
                          color: 'var(--primary)',
                          flexShrink: 0,
                          opacity: isActive ? 1 : 0,
                          transition: 'opacity 0.1s ease'
                        }}
                      />
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body
      )}
      {previewTemplate && (
        <Suspense
          fallback={
            <div
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 2600,
                background: 'var(--neutral-bg)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-secondary)',
                fontSize: '0.88rem'
              }}
            >
              Loading preview...
            </div>
          }
        >
          <ContractTemplatePreviewModal
            template={previewTemplate}
            onBack={() => {
              setPreviewTemplate(null);
              setTimeout(() => inputRef.current?.focus(), 20);
            }}
            onCreate={(tplId) => {
              setPreviewTemplate(null);
              onSelectTemplate(tplId);
            }}
          />
        </Suspense>
      )}
    </>
  );
}
