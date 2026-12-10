import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { ArrowLeft, Check, Plus, Search, X } from 'lucide-react';
import type { StepDocumentRef, StepDocumentType } from '../../types';
import { normalizeCompactFormVersion } from '../../utils/formUtils';
import { normalizeSearchText } from '../../utils/searchUtils';

export interface FormOptionItem {
  form_id: string;
  form_title?: string;
  form_name?: string;
  version?: string;
  status?: string;
  updated_at?: string;
}

export interface ReportOptionItem {
  reportId: string;
  reportTitle?: string;
  linkedFormId?: string;
  version?: string;
  status?: string;
  updatedAt?: string;
}

export interface ContractOptionItem {
  templateId: string;
  name?: string;
  parentTemplateId?: string | null;
  version?: string;
  status?: string;
  updatedAt?: string;
}

interface StepDocumentPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableForms: FormOptionItem[];
  availableReports: ReportOptionItem[];
  availableContracts: ContractOptionItem[];
  trashedFormIds?: string[];
  linkedDocuments: StepDocumentRef[];
  canViewContracts: boolean;
  canDesignContracts: boolean;
  canDesignDocument: boolean;
  onToggleDocument: (ref: StepDocumentRef, currentlyLinked: boolean) => void;
  onCreateForm: (formId: string, formTitle: string) => void;
  onCreateReport?: () => void;
  onCreateContractTemplate?: () => void;
}

interface NormalizedRow {
  type: StepDocumentType;
  id: string;
  title: string;
  subtitle: string;
  version: string;
  isActive: boolean;
  searchBlob: string;
}

/**
 * Unified 3-tab modal picker for linking Forms, Reports, and Contract Templates
 * to a Process Work Step while preserving calm monochrome hierarchy.
 */
export default function StepDocumentPickerModal({
  isOpen,
  onClose,
  availableForms,
  availableReports,
  availableContracts,
  trashedFormIds = [],
  linkedDocuments,
  canViewContracts,
  canDesignContracts,
  canDesignDocument,
  onToggleDocument,
  onCreateForm,
  onCreateReport,
  onCreateContractTemplate
}: StepDocumentPickerModalProps) {
  const [activeTab, setActiveTab] = useState<StepDocumentType>('form');
  const [mode, setMode] = useState<'browse' | 'create_form'>('browse');
  const [searchTerm, setSearchTerm] = useState('');

  const [newFormId, setNewFormId] = useState('');
  const [newFormTitle, setNewFormTitle] = useState('');
  const [formError, setFormError] = useState('');

  const searchInputRef = useRef<HTMLInputElement>(null);
  const idInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab('form');
      setMode('browse');
      setSearchTerm('');
      setNewFormId('');
      setNewFormTitle('');
      setFormError('');
      setTimeout(() => searchInputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (mode === 'create_form') {
      setTimeout(() => idInputRef.current?.focus(), 50);
    } else {
      setTimeout(() => searchInputRef.current?.focus(), 50);
    }
  }, [isOpen, mode, activeTab]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (mode === 'create_form') {
          setMode('browse');
          setFormError('');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, mode, onClose]);

  const linkedKeys = useMemo(
    () => new Set(linkedDocuments.map((d) => `${d.type}:${d.id}`)),
    [linkedDocuments]
  );

  const formRows = useMemo<NormalizedRow[]>(() => {
    const byId = new Map<string, FormOptionItem>();
    for (const f of availableForms) {
      if (!f?.form_id) continue;
      const prev = byId.get(f.form_id);
      if (!prev) {
        byId.set(f.form_id, f);
      } else {
        const rank = (s?: string) => (s === 'ACTIVE' ? 1 : s === 'DRAFT' ? 2 : 3);
        const rNext = rank(f.status);
        const rPrev = rank(prev.status);
        if (rNext < rPrev || (rNext === rPrev && (f.updated_at || '') > (prev.updated_at || ''))) {
          byId.set(f.form_id, f);
        }
      }
    }
    return Array.from(byId.values()).map((f) => {
      const title = (f.form_title || f.form_name || f.form_id).trim();
      return {
        type: 'form',
        id: f.form_id,
        title,
        subtitle: f.form_id,
        version: normalizeCompactFormVersion(f.version || 'v0.1'),
        isActive: f.status === 'ACTIVE',
        searchBlob: normalizeSearchText(`${f.form_id} ${title}`)
      };
    });
  }, [availableForms]);

  const reportRows = useMemo<NormalizedRow[]>(() => {
    const byId = new Map<string, ReportOptionItem>();
    for (const r of availableReports) {
      if (!r?.reportId) continue;
      const prev = byId.get(r.reportId);
      if (!prev) {
        byId.set(r.reportId, r);
      } else {
        const rank = (s?: string) => (s === 'ACTIVE' ? 1 : s === 'DRAFT' ? 2 : 3);
        const rNext = rank(r.status);
        const rPrev = rank(prev.status);
        if (rNext < rPrev || (rNext === rPrev && (r.updatedAt || '') > (prev.updatedAt || ''))) {
          byId.set(r.reportId, r);
        }
      }
    }
    return Array.from(byId.values()).map((r) => {
      const title = (r.reportTitle || r.reportId).trim();
      const subtitle = r.linkedFormId ? `${r.reportId} · ${r.linkedFormId}` : r.reportId;
      return {
        type: 'report',
        id: r.reportId,
        title,
        subtitle,
        version: normalizeCompactFormVersion(r.version || 'v1.0'),
        isActive: r.status === 'ACTIVE',
        searchBlob: normalizeSearchText(`${r.reportId} ${title} ${r.linkedFormId || ''}`)
      };
    });
  }, [availableReports]);

  const contractRows = useMemo<NormalizedRow[]>(() => {
    const byId = new Map<string, ContractOptionItem>();
    for (const c of availableContracts) {
      if (!c?.templateId) continue;
      const prev = byId.get(c.templateId);
      if (!prev) {
        byId.set(c.templateId, c);
      } else {
        const rank = (s?: string) => (s === 'ACTIVE' ? 1 : s === 'DRAFT' ? 2 : 3);
        const rNext = rank(c.status);
        const rPrev = rank(prev.status);
        if (rNext < rPrev || (rNext === rPrev && (c.updatedAt || '') > (prev.updatedAt || ''))) {
          byId.set(c.templateId, c);
        }
      }
    }
    const nameMap = new Map(Array.from(byId.values()).map((c) => [c.templateId, c.name || c.templateId]));
    return Array.from(byId.values()).map((c) => {
      const title = (c.name || c.templateId).trim();
      const parentName = c.parentTemplateId ? nameMap.get(c.parentTemplateId) || c.parentTemplateId : null;
      const subtitle = parentName ? `${c.templateId} · ${parentName}` : c.templateId;
      return {
        type: 'contract',
        id: c.templateId,
        title,
        subtitle,
        version: normalizeCompactFormVersion(c.version || 'v0.1'),
        isActive: c.status === 'ACTIVE',
        searchBlob: normalizeSearchText(`${c.templateId} ${title} ${parentName || ''}`)
      };
    });
  }, [availableContracts]);

  const currentTabRows = useMemo(() => {
    const base =
      activeTab === 'report'
        ? reportRows
        : activeTab === 'contract'
        ? contractRows
        : formRows;
    const normTerm = normalizeSearchText(searchTerm);
    if (!normTerm) return base;
    return base.filter((row) => row.searchBlob.includes(normTerm));
  }, [activeTab, formRows, reportRows, contractRows, searchTerm]);

  const handleCreateFormSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmedId = newFormId.trim();
    const trimmedTitle = newFormTitle.trim();

    if (!trimmedId) {
      setFormError('Please enter a Form ID.');
      return;
    }
    if (!/^[a-zA-Z0-9_\-/]+$/.test(trimmedId)) {
      setFormError('Form ID may only contain letters, numbers, hyphens (-), underscores (_), and slashes (/).');
      return;
    }
    if (availableForms.some((f) => f.form_id.toLowerCase() === trimmedId.toLowerCase())) {
      setFormError(`ID "${trimmedId}" already exists.`);
      return;
    }
    if (trashedFormIds.some((id) => id.toLowerCase() === trimmedId.toLowerCase())) {
      setFormError(`ID "${trimmedId}" is in Trash. Choose another ID or restore it.`);
      return;
    }
    if (!trimmedTitle) {
      setFormError('Please enter a form title.');
      return;
    }

    onCreateForm(trimmedId, trimmedTitle);
    onClose();
  };

  if (!isOpen) return null;

  const tabs: Array<{ id: StepDocumentType; label: string; count: number }> = [
    { id: 'form', label: 'Forms', count: formRows.length },
    { id: 'report', label: 'Reports', count: reportRows.length },
    ...(canViewContracts ? [{ id: 'contract' as const, label: 'Contracts', count: contractRows.length }] : [])
  ];

  return ReactDOM.createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.4)',
        backdropFilter: 'blur(3px)',
        WebkitBackdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 999999,
        padding: '1rem'
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Link Document"
        style={{
          width: '100%',
          maxWidth: '520px',
          maxHeight: '85vh',
          backgroundColor: 'var(--neutral-card)',
          borderRadius: '10px',
          boxShadow: '0 20px 25px -5px rgba(15, 23, 42, 0.16), 0 8px 10px -6px rgba(15, 23, 42, 0.08)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          border: '1px solid var(--neutral-border)'
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0.85rem 1.1rem',
            borderBottom: '1px solid var(--neutral-border)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
            {mode === 'create_form' && (
              <button
                type="button"
                className="header-icon-btn"
                style={{ width: '28px', height: '28px' }}
                onClick={() => {
                  setMode('browse');
                  setFormError('');
                }}
                title="Back"
                aria-label="Back to list"
              >
                <ArrowLeft size={15} />
              </button>
            )}
            <h3 style={{ margin: 0, fontSize: '0.94rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              {mode === 'create_form' ? 'New Form' : 'Link Document'}
            </h3>
          </div>
          <button
            type="button"
            className="header-icon-btn"
            style={{ width: '28px', height: '28px' }}
            onClick={onClose}
            title="Close"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {mode === 'browse' ? (
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
            {/* Underline Tabs */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '1.25rem',
                padding: '0 1.1rem',
                borderBottom: '1px solid var(--neutral-border)',
                height: '38px',
                flexShrink: 0
              }}
            >
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(tab.id);
                      setSearchTerm('');
                    }}
                    style={{
                      height: '100%',
                      padding: 0,
                      margin: 0,
                      border: 'none',
                      borderBottom: isActive ? '2px solid var(--text-primary)' : '2px solid transparent',
                      background: 'transparent',
                      fontSize: '0.82rem',
                      fontWeight: isActive ? 600 : 500,
                      color: isActive ? 'var(--text-primary)' : 'var(--text-muted)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem'
                    }}
                  >
                    <span>{tab.label}</span>
                    <span style={{ fontSize: '0.75rem', fontWeight: 400, color: 'var(--text-muted)' }}>
                      · {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Search Input */}
            <div style={{ padding: '0.75rem 1.1rem 0.5rem 1.1rem', flexShrink: 0 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.45rem',
                  height: '34px',
                  padding: '0 0.65rem',
                  border: '1px solid var(--neutral-border)',
                  borderRadius: '6px',
                  background: '#ffffff'
                }}
              >
                <Search size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Search by ID or title..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  style={{
                    border: 'none',
                    outline: 'none',
                    background: 'transparent',
                    fontSize: '0.83rem',
                    width: '100%',
                    color: 'var(--text-primary)',
                    margin: 0,
                    padding: 0
                  }}
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    aria-label="Clear search"
                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, color: 'var(--text-muted)', display: 'flex' }}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Item List */}
            <div style={{ flex: 1, overflowY: 'auto', minHeight: '220px', maxHeight: '340px' }}>
              {currentTabRows.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                  No matching documents found.
                </div>
              ) : (
                <div>
                  {currentTabRows.map((row, idx) => {
                    const isLinked = linkedKeys.has(`${row.type}:${row.id}`);
                    return (
                      <div
                        key={row.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onToggleDocument({ type: row.type, id: row.id }, isLinked)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onToggleDocument({ type: row.type, id: row.id }, isLinked);
                          }
                        }}
                        style={{
                          padding: '0.6rem 1.1rem',
                          borderTop: idx === 0 ? 'none' : '1px solid rgba(15, 23, 42, 0.06)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '0.75rem',
                          cursor: 'pointer',
                          background: isLinked ? 'rgba(16, 163, 163, 0.05)' : 'transparent',
                          transition: 'background 0.12s ease'
                        }}
                        onMouseEnter={(e) => {
                          if (!isLinked) e.currentTarget.style.background = 'var(--neutral-bg)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = isLinked ? 'rgba(16, 163, 163, 0.05)' : 'transparent';
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              fontSize: '0.84rem',
                              fontWeight: isLinked ? 600 : 500,
                              color: 'var(--text-primary)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {row.title}
                          </div>
                          <div
                            style={{
                              fontSize: '0.73rem',
                              fontFamily: 'monospace',
                              color: 'var(--text-muted)',
                              marginTop: '0.15rem',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {row.subtitle}
                          </div>
                        </div>

                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '0.3rem',
                              fontFamily: 'monospace',
                              fontSize: '0.75rem',
                              fontVariantNumeric: 'tabular-nums',
                              color: 'var(--text-secondary)'
                            }}
                            title={row.isActive ? 'Active' : 'Draft'}
                          >
                            {!row.isActive && <span className="process-draft-ring" aria-label="Draft" />}
                            <span>{row.version}</span>
                          </span>
                          <span style={{ width: '16px', display: 'inline-flex', justifyContent: 'center' }}>
                            {isLinked && <Check size={14} style={{ color: 'var(--primary)' }} />}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            <div
              style={{
                padding: '0.65rem 1.1rem',
                borderTop: '1px solid var(--neutral-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
                flexShrink: 0
              }}
            >
              <div>
                {activeTab === 'form' && (
                  <button
                    type="button"
                    className="contract-ghost-btn"
                    onClick={() => {
                      setMode('create_form');
                      setNewFormTitle(searchTerm.trim());
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.3rem',
                      fontSize: '0.8rem',
                      fontWeight: 600,
                      color: 'var(--primary)',
                      padding: '0.3rem 0.55rem'
                    }}
                  >
                    <Plus size={14} /> New Form
                  </button>
                )}
                {activeTab === 'report' && canDesignDocument && onCreateReport && (
                  <button
                    type="button"
                    className="contract-ghost-btn"
                    onClick={() => {
                      onClose();
                      onCreateReport();
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.3rem',
                      fontSize: '0.8rem',
                      fontWeight: 600,
                      color: 'var(--primary)',
                      padding: '0.3rem 0.55rem'
                    }}
                  >
                    <Plus size={14} /> New Report
                  </button>
                )}
                {activeTab === 'contract' && canDesignContracts && onCreateContractTemplate && (
                  <button
                    type="button"
                    className="contract-ghost-btn"
                    onClick={() => {
                      onClose();
                      onCreateContractTemplate();
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.3rem',
                      fontSize: '0.8rem',
                      fontWeight: 600,
                      color: 'var(--primary)',
                      padding: '0.3rem 0.55rem'
                    }}
                  >
                    <Plus size={14} /> New Template
                  </button>
                )}
              </div>

              <button
                type="button"
                className="btn btn-primary"
                onClick={onClose}
                style={{ padding: '0.38rem 0.95rem', fontSize: '0.82rem' }}
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreateFormSubmit} style={{ display: 'flex', flexDirection: 'column', padding: '1.1rem' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                  Form ID *
                </label>
                <input
                  ref={idInputRef}
                  type="text"
                  placeholder="e.g. 3S-QC/F05"
                  value={newFormId}
                  onChange={(e) => {
                    setNewFormId(e.target.value);
                    setFormError('');
                  }}
                  style={{
                    width: '100%',
                    padding: '0.45rem 0.7rem',
                    fontSize: '0.84rem',
                    borderRadius: '6px',
                    border: `1px solid ${formError && formError !== 'Please enter a form title.' ? 'var(--danger)' : 'var(--neutral-border)'}`,
                    boxSizing: 'border-box'
                  }}
                />
                {formError && formError !== 'Please enter a form title.' ? (
                  <div style={{ fontSize: '0.74rem', color: 'var(--danger)', marginTop: '0.25rem' }}>{formError}</div>
                ) : (
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.25rem', display: 'block' }}>
                    Letters, numbers, hyphens (-), underscores (_), and slashes (/) only.
                  </span>
                )}
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.3rem' }}>
                  Form Title *
                </label>
                <input
                  type="text"
                  placeholder="e.g. Technical Acceptance Record"
                  value={newFormTitle}
                  onChange={(e) => {
                    setNewFormTitle(e.target.value);
                    setFormError('');
                  }}
                  style={{
                    width: '100%',
                    padding: '0.45rem 0.7rem',
                    fontSize: '0.84rem',
                    borderRadius: '6px',
                    border: `1px solid ${formError === 'Please enter a form title.' ? 'var(--danger)' : 'var(--neutral-border)'}`,
                    boxSizing: 'border-box'
                  }}
                />
                {formError === 'Please enter a form title.' && (
                  <div style={{ fontSize: '0.74rem', color: 'var(--danger)', marginTop: '0.25rem' }}>{formError}</div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1.25rem', paddingTop: '0.85rem', borderTop: '1px solid var(--neutral-border)' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setMode('browse');
                  setFormError('');
                }}
                style={{ padding: '0.4rem 0.9rem', fontSize: '0.82rem' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ padding: '0.4rem 1rem', fontSize: '0.82rem' }}
              >
                Create
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
