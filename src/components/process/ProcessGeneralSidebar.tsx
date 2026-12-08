import React from 'react';
import { GripVertical, Plus, Trash2, X } from 'lucide-react';
import DateInput from '../common/DateInput';
import { formatDateBySetting, type SystemDateFormat } from '../../utils/dateFormatUtils';

export interface ProcessSignoffRow {
  role: string;
  name: string;
  title: string;
}

interface ProcessGeneralSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  isReadOnly: boolean;
  status: 'Draft' | 'Pending Review' | 'Active' | 'Superseded' | 'Retired';
  description: string;
  onChangeDescription: (value: string) => void;
  roles: string[];
  editingRoleIndex: number | null;
  editingRoleText: string;
  setEditingRoleText: (value: string) => void;
  draggedRoleIndex: number | null;
  setDraggedRoleIndex: (index: number | null) => void;
  dragOverRoleIndex: number | null;
  setDragOverRoleIndex: (index: number | null) => void;
  roleError: string;
  setRoleError: (value: string) => void;
  newRoleInput: string;
  setNewRoleInput: (value: string) => void;
  onAddRole: () => void;
  onStartRenameRole: (roleName: string, index: number) => void;
  onCommitRenameRole: (index: number) => void;
  onCancelRenameRole: () => void;
  onDeleteRole: (roleName: string) => void;
  onReorderRoles: (fromIdx: number, toIdx: number) => void;
  effectiveDate: string;
  onChangeEffectiveDate: (isoDate: string) => void;
  dateFormat: SystemDateFormat;
  signoffRows: ProcessSignoffRow[];
  onChangeSignoffRows: React.Dispatch<React.SetStateAction<ProcessSignoffRow[]>>;
}

/**
 * Collapsible left sidebar housing process Description, Roles, and Sign-off metadata
 * directly alongside the central Workflow canvas.
 */
export default function ProcessGeneralSidebar({
  isOpen,
  onClose,
  isReadOnly,
  status,
  description,
  onChangeDescription,
  roles,
  editingRoleIndex,
  editingRoleText,
  setEditingRoleText,
  draggedRoleIndex,
  setDraggedRoleIndex,
  dragOverRoleIndex,
  setDragOverRoleIndex,
  roleError,
  setRoleError,
  newRoleInput,
  setNewRoleInput,
  onAddRole,
  onStartRenameRole,
  onCommitRenameRole,
  onCancelRenameRole,
  onDeleteRole,
  onReorderRoles,
  effectiveDate,
  onChangeEffectiveDate,
  dateFormat,
  signoffRows,
  onChangeSignoffRows
}: ProcessGeneralSidebarProps) {
  return (
    <aside
      aria-label="General properties"
      aria-hidden={!isOpen}
      className={`process-studio-sidebar ${isOpen ? 'process-studio-sidebar--left' : ''}`}
      style={{
        width: isOpen ? '310px' : '0px',
        opacity: isOpen ? 1 : 0,
        pointerEvents: isOpen ? 'auto' : 'none'
      }}
    >
      <div style={{ width: '310px', display: 'flex', flexDirection: 'column', height: '100%' }}>
        {/* Panel Header (40px) */}
        <div
          style={{
            height: '40px',
            minHeight: '40px',
            padding: '0 0.85rem 0 1rem',
            borderBottom: '1px solid var(--neutral-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexShrink: 0
          }}
        >
          <span
            style={{
              fontSize: '0.72rem',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              color: 'var(--text-muted)'
            }}
          >
            General
          </span>
          <button
            type="button"
            className="header-icon-btn"
            style={{ width: '28px', height: '28px' }}
            onClick={onClose}
            title="Close"
            aria-label="Close General sidebar"
          >
            <X size={14} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>
          <fieldset style={{ border: 'none', padding: 0, margin: 0 }} disabled={isReadOnly}>
            {/* Section 1: Description */}
            <div style={{ padding: '1rem' }}>
              <label
                className="form-label"
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  color: 'var(--text-secondary)',
                  marginBottom: '0.45rem',
                  display: 'block'
                }}
              >
                Description
              </label>
              <textarea
                rows={3}
                placeholder="Summarize the core goal of this workflow and when it should be executed..."
                value={description}
                onChange={(e) => onChangeDescription(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.5rem 0.65rem',
                  fontFamily: 'inherit',
                  fontSize: '0.83rem',
                  background: '#ffffff',
                  border: '1px solid var(--neutral-border)',
                  borderRadius: 'var(--component-radius)',
                  boxSizing: 'border-box',
                  margin: 0
                }}
              />
            </div>

            {/* Section 2: Roles */}
            <div style={{ padding: '1rem', borderTop: '1px solid var(--neutral-border)' }}>
              <label
                className="form-label"
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  color: 'var(--text-secondary)',
                  marginBottom: '0.45rem',
                  display: 'block'
                }}
              >
                Roles
              </label>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '0.35rem',
                  padding: '0.38rem 0.45rem',
                  border: roleError ? '1px solid var(--danger)' : '1px solid var(--neutral-border)',
                  borderRadius: 'var(--component-radius)',
                  minHeight: '40px',
                  background: '#ffffff',
                  boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.02)',
                  transition: 'border-color 0.15s ease'
                }}
              >
                {roles.map((role, idx) => {
                  const isEditing = editingRoleIndex === idx;
                  if (isEditing) {
                    return (
                      <div
                        key={idx}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          backgroundColor: 'rgba(16, 163, 163, 0.08)',
                          border: '1.5px solid var(--primary)',
                          borderRadius: '4px',
                          padding: '0.15rem 0.4rem',
                          gap: '0.3rem'
                        }}
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingRoleText}
                          onChange={(e) => {
                            setEditingRoleText(e.target.value);
                            setRoleError('');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              onCommitRenameRole(idx);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              onCancelRenameRole();
                            }
                          }}
                          onBlur={() => onCommitRenameRole(idx)}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            outline: 'none',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            color: 'var(--text-primary)',
                            width: `${Math.max(editingRoleText.length * 8 + 16, 50)}px`,
                            maxWidth: '170px',
                            padding: 0,
                            boxShadow: 'none'
                          }}
                        />
                      </div>
                    );
                  }

                  const isDragging = draggedRoleIndex === idx;
                  const isDragOver = dragOverRoleIndex === idx && draggedRoleIndex !== idx;

                  return (
                    <span
                      key={role}
                      className="badge"
                      draggable={!isReadOnly && editingRoleIndex === null}
                      onDragStart={(e) => {
                        if (isReadOnly || editingRoleIndex !== null) return;
                        setDraggedRoleIndex(idx);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(idx));
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverRoleIndex !== idx) {
                          setDragOverRoleIndex(idx);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverRoleIndex === idx) {
                          setDragOverRoleIndex(null);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggedRoleIndex !== null && draggedRoleIndex !== idx) {
                          onReorderRoles(draggedRoleIndex, idx);
                        }
                        setDraggedRoleIndex(null);
                        setDragOverRoleIndex(null);
                      }}
                      onDragEnd={() => {
                        setDraggedRoleIndex(null);
                        setDragOverRoleIndex(null);
                      }}
                      title={!isReadOnly ? 'Drag to reorder · Click name to rename' : undefined}
                      style={{
                        backgroundColor: isDragOver ? '#e2e8f0' : 'var(--neutral-bg)',
                        color: 'var(--text-primary)',
                        border: isDragOver ? '1px solid var(--primary)' : '1px solid var(--neutral-border)',
                        padding: '0.18rem 0.45rem',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.28rem',
                        textTransform: 'none',
                        fontWeight: 500,
                        fontSize: '0.78rem',
                        borderRadius: '6px',
                        opacity: isDragging ? 0.45 : 1,
                        cursor: !isReadOnly ? 'grab' : 'default',
                        userSelect: 'none',
                        transition: 'opacity 0.15s ease, border-color 0.15s ease, background-color 0.15s ease'
                      }}
                    >
                      {!isReadOnly && (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            color: 'var(--text-muted)',
                            cursor: 'grab',
                            pointerEvents: 'none'
                          }}
                        >
                          <GripVertical size={11} />
                        </span>
                      )}
                      <span
                        onClick={() => !isReadOnly && onStartRenameRole(role, idx)}
                        style={{ cursor: !isReadOnly ? 'pointer' : 'default' }}
                      >
                        {role}
                      </span>
                      {!isReadOnly && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={() => onDeleteRole(role)}
                          title="Remove"
                          aria-label={`Remove ${role}`}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--text-muted)',
                            cursor: 'pointer',
                            padding: 0,
                            lineHeight: 1,
                            fontSize: '0.9rem',
                            display: 'flex',
                            alignItems: 'center'
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.color = 'var(--danger)';
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.color = 'var(--text-muted)';
                          }}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  );
                })}

                {!isReadOnly && (
                  <input
                    type="text"
                    placeholder="Add role..."
                    value={newRoleInput}
                    onChange={(e) => {
                      setNewRoleInput(e.target.value);
                      setRoleError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        onAddRole();
                      }
                    }}
                    style={{
                      border: 'none',
                      outline: 'none',
                      background: 'transparent',
                      boxShadow: 'none',
                      padding: '0.18rem 0.35rem',
                      fontSize: '0.78rem',
                      flex: '1 1 100px',
                      minWidth: '90px',
                      color: 'var(--text-primary)'
                    }}
                  />
                )}
              </div>

              {roleError && (
                <div style={{ color: 'var(--danger)', fontSize: '0.75rem', marginTop: '0.35rem', fontWeight: 500 }}>
                  {roleError}
                </div>
              )}
            </div>

            {/* Section 3: Sign-off + Effective Date (2-line compact blocks for 310px sidebar) */}
            <div style={{ padding: '1rem', borderTop: '1px solid var(--neutral-border)' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.5rem',
                  marginBottom: '0.6rem',
                  flexWrap: 'wrap'
                }}
              >
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    color: 'var(--text-secondary)'
                  }}
                >
                  Sign-off
                </span>
                {status === 'Draft' || status === 'Pending Review' ? (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                    <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>Effective</span>
                    <DateInput
                      aria-label="Effective date"
                      value={effectiveDate || ''}
                      onChange={onChangeEffectiveDate}
                      style={{
                        padding: '0.16rem 0.35rem',
                        fontSize: '0.77rem',
                        border: '1px solid var(--neutral-border)',
                        borderRadius: '6px',
                        background: '#ffffff',
                        color: 'var(--text-primary)',
                        width: '126px',
                        margin: 0
                      }}
                    />
                  </div>
                ) : (
                  effectiveDate && (
                    <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                      Effective {formatDateBySetting(effectiveDate, dateFormat)}
                    </span>
                  )
                )}
              </div>

              <div>
                {signoffRows.map((row, idx) => (
                  <div
                    key={idx}
                    className="process-hover-row"
                    style={{
                      padding: idx === 0 ? '0.25rem 0 0.65rem' : '0.65rem 0',
                      borderTop: idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem', marginBottom: '0.35rem' }}>
                      <input
                        type="text"
                        className="process-calm-input"
                        placeholder="Role (e.g. Reviewer)"
                        value={row.role}
                        onChange={(e) => {
                          onChangeSignoffRows(prev => {
                            const next = [...prev];
                            next[idx] = { ...next[idx], role: e.target.value };
                            return next;
                          });
                        }}
                        style={{
                          padding: '0.2rem 0.4rem',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          margin: 0,
                          flex: 1,
                          minWidth: 0
                        }}
                      />
                      {!isReadOnly && signoffRows.length > 1 && (
                        <button
                          type="button"
                          className="header-icon-btn header-icon-btn--danger process-hover-reveal"
                          style={{ width: '24px', height: '24px' }}
                          onClick={() => onChangeSignoffRows(prev => prev.filter((_, i) => i !== idx))}
                          title="Remove"
                          aria-label="Remove sign-off row"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.375rem' }}>
                      <input
                        type="text"
                        placeholder="Full name"
                        value={row.name}
                        onChange={(e) => {
                          onChangeSignoffRows(prev => {
                            const next = [...prev];
                            next[idx] = { ...next[idx], name: e.target.value };
                            return next;
                          });
                        }}
                        style={{
                          padding: '0.28rem 0.45rem',
                          fontSize: '0.77rem',
                          background: '#fafafa',
                          border: '1px solid var(--neutral-border)',
                          borderRadius: 'var(--component-radius)',
                          boxShadow: 'none',
                          margin: 0,
                          width: '100%',
                          boxSizing: 'border-box'
                        }}
                      />
                      <input
                        type="text"
                        placeholder="Work title"
                        value={row.title}
                        onChange={(e) => {
                          onChangeSignoffRows(prev => {
                            const next = [...prev];
                            next[idx] = { ...next[idx], title: e.target.value };
                            return next;
                          });
                        }}
                        style={{
                          padding: '0.28rem 0.45rem',
                          fontSize: '0.77rem',
                          background: '#fafafa',
                          border: '1px solid var(--neutral-border)',
                          borderRadius: 'var(--component-radius)',
                          boxShadow: 'none',
                          margin: 0,
                          width: '100%',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {!isReadOnly && (
                <button
                  type="button"
                  className="contract-ghost-btn"
                  onClick={() => onChangeSignoffRows(prev => [...prev, { role: '', name: '', title: '' }])}
                  style={{
                    padding: '0.25rem 0.45rem',
                    fontSize: '0.76rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.25rem',
                    marginTop: '0.2rem'
                  }}
                >
                  <Plus size={12} /> Add row
                </button>
              )}
            </div>
          </fieldset>
        </div>
      </div>
    </aside>
  );
}
