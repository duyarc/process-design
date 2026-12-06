import React, { useState, useEffect } from 'react';
import ReactDOM from 'react-dom';
import { X, Plus, Trash2, ArrowUp, ArrowDown } from 'lucide-react';
import type { MasterFieldDef, MasterFieldType, MasterList } from '../../types';
import { slugifyMasterKey, validateMasterListSchema } from '../../utils/masterDataUtils';

interface MasterListSchemaModalProps {
  isOpen: boolean;
  editingList: MasterList | null;
  availableLists: MasterList[];
  onClose: () => void;
  onSave: (payload: {
    id?: string;
    name: string;
    code: string;
    description: string;
    fields: MasterFieldDef[];
  }) => Promise<void>;
}

interface EditableFieldRow extends MasterFieldDef {
  isCustomKey?: boolean;
  optionsText?: string;
}

const FIELD_TYPE_OPTIONS: Array<{ value: MasterFieldType; label: string }> = [
  { value: 'text', label: 'Text' },
  { value: 'textarea', label: 'Long Text' },
  { value: 'number', label: 'Number' },
  { value: 'currency', label: 'Currency' },
  { value: 'date', label: 'Date' },
  { value: 'phone', label: 'Phone' },
  { value: 'email', label: 'Email' },
  { value: 'select', label: 'Select' },
  { value: 'relation', label: 'Relation' }
];

function createEmptyFieldRow(): EditableFieldRow {
  return {
    id: `mf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    key: '',
    label: '',
    type: 'text',
    required: false,
    isTitleField: false,
    showInTable: false,
    options: [],
    optionsText: '',
    isCustomKey: false
  };
}

/**
 * Modal for authoring or updating a MasterList schema (list metadata and dynamic field definitions).
 */
export default function MasterListSchemaModal({
  isOpen,
  editingList,
  availableLists,
  onClose,
  onSave
}: MasterListSchemaModalProps) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [isCustomCode, setIsCustomCode] = useState(false);
  const [description, setDescription] = useState('');
  const [fields, setFields] = useState<EditableFieldRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (editingList) {
      setName(editingList.name || '');
      setCode(editingList.code || '');
      setIsCustomCode(true);
      setDescription(editingList.description || '');
      setFields(
        (editingList.fields || []).map(f => ({
          ...f,
          optionsText: Array.isArray(f.options) ? f.options.join(', ') : '',
          isCustomKey: true
        }))
      );
    } else {
      setName('');
      setCode('');
      setIsCustomCode(false);
      setDescription('');
      const defaultTitleField: EditableFieldRow = {
        ...createEmptyFieldRow(),
        label: 'Name',
        key: 'name',
        required: true,
        isTitleField: true,
        showInTable: true
      };
      setFields([defaultTitleField]);
    }
    setError(null);
    setSaving(false);
  }, [isOpen, editingList]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, saving, onClose]);

  if (!isOpen) return null;

  const relationTargets = availableLists.filter(l => !editingList || l.id !== editingList.id);

  const handleNameBlur = () => {
    if (!isCustomCode && !code.trim() && name.trim()) {
      setCode(slugifyMasterKey(name));
    }
  };

  const updateFieldRow = (id: string, patch: Partial<EditableFieldRow>) => {
    setFields(prev => prev.map(row => (row.id === id ? { ...row, ...patch } : row)));
  };

  const handleSetTitleField = (id: string) => {
    setFields(prev =>
      prev.map(row => ({
        ...row,
        isTitleField: row.id === id,
        showInTable: row.id === id ? true : row.showInTable
      }))
    );
  };

  const handleMoveField = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= fields.length) return;
    setFields(prev => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedFields: MasterFieldDef[] = fields.map((f, idx) => {
      const cleanKey = (f.key || slugifyMasterKey(f.label)).trim();
      const parsedOptions = f.type === 'select'
        ? (f.optionsText || '').split(',').map(s => s.trim()).filter(Boolean)
        : undefined;
      return {
        id: f.id,
        key: cleanKey,
        label: f.label.trim(),
        type: f.type,
        required: Boolean(f.required),
        isTitleField: Boolean(f.isTitleField) || (idx === 0 && !fields.some(x => x.isTitleField)),
        showInTable: Boolean(f.showInTable),
        options: parsedOptions,
        targetListCode: f.type === 'relation' ? f.targetListCode : undefined,
        placeholder: f.placeholder
      };
    });

    const cleanCode = (code || slugifyMasterKey(name)).trim().toLowerCase();
    const validationErr = validateMasterListSchema(name, cleanCode, normalizedFields);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    try {
      setSaving(true);
      setError(null);
      await onSave({
        id: editingList?.id,
        name: name.trim(),
        code: cleanCode,
        description: description.trim(),
        fields: normalizedFields
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save list');
    } finally {
      setSaving(false);
    }
  };

  return ReactDOM.createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.45)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        padding: '1rem'
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="paper-card"
        style={{
          width: '100%',
          maxWidth: '780px',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          padding: 0,
          margin: 0,
          borderRadius: '12px',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-lg)'
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '1rem 1.25rem',
            borderBottom: '1px solid var(--neutral-border)',
            background: '#fafbfc'
          }}
        >
          <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)' }}>
            {editingList ? `Edit ${editingList.name}` : 'New List'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              padding: '0.25rem',
              borderRadius: '6px',
              display: 'flex'
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '1.25rem', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {error && (
            <div style={{ padding: '0.6rem 0.85rem', borderRadius: '6px', background: '#fef2f2', border: '1px solid #fecaca', color: 'var(--danger)', fontSize: '0.82rem', fontWeight: 500 }}>
              {error}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 220px', gap: '0.75rem' }}>
            <div>
              <label className="form-label" style={{ display: 'block', marginBottom: '0.3rem', fontSize: '0.78rem' }}>
                Name *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={handleNameBlur}
                placeholder="e.g. Contacts, Projects"
                autoFocus
                style={{ fontSize: '0.85rem', padding: '0.45rem 0.65rem' }}
              />
            </div>
            <div>
              <label className="form-label" style={{ display: 'block', marginBottom: '0.3rem', fontSize: '0.78rem' }}>
                Code *
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => { setCode(e.target.value); setIsCustomCode(true); }}
                placeholder="contacts"
                style={{ fontSize: '0.82rem', padding: '0.45rem 0.65rem', fontFamily: 'monospace' }}
              />
            </div>
          </div>

          <div>
            <label className="form-label" style={{ display: 'block', marginBottom: '0.3rem', fontSize: '0.78rem' }}>
              Description
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional short note"
              style={{ fontSize: '0.83rem', padding: '0.45rem 0.65rem' }}
            />
          </div>

          {/* Fields Builder */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
              <span className="form-label" style={{ margin: 0, fontSize: '0.78rem' }}>Fields</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setFields(prev => [...prev, createEmptyFieldRow()])}
                style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.76rem' }}
              >
                <Plus size={13} />
                <span>Add Field</span>
              </button>
            </div>

            <div style={{ border: '1px solid var(--neutral-border)', borderRadius: '8px', overflow: 'hidden' }}>
              {fields.map((field, idx) => (
                <div
                  key={field.id}
                  style={{
                    padding: '0.65rem 0.75rem',
                    borderBottom: idx === fields.length - 1 ? 'none' : '1px solid var(--neutral-border)',
                    background: idx % 2 === 0 ? '#ffffff' : '#fafbfc',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.45rem'
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: '44px 1.2fr 1fr 125px auto 28px', gap: '0.5rem', alignItems: 'center' }}>
                    <div style={{ display: 'flex', gap: '2px' }}>
                      <button
                        type="button"
                        onClick={() => handleMoveField(idx, -1)}
                        disabled={idx === 0}
                        title="Move up"
                        style={{ background: 'transparent', border: 'none', padding: '3px', cursor: idx === 0 ? 'default' : 'pointer', color: idx === 0 ? '#cbd5e1' : 'var(--text-secondary)' }}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveField(idx, 1)}
                        disabled={idx === fields.length - 1}
                        title="Move down"
                        style={{ background: 'transparent', border: 'none', padding: '3px', cursor: idx === fields.length - 1 ? 'default' : 'pointer', color: idx === fields.length - 1 ? '#cbd5e1' : 'var(--text-secondary)' }}
                      >
                        <ArrowDown size={13} />
                      </button>
                    </div>

                    <input
                      type="text"
                      value={field.label}
                      placeholder="Label"
                      onChange={(e) => updateFieldRow(field.id, { label: e.target.value })}
                      onBlur={() => {
                        if (!field.isCustomKey && !field.key.trim() && field.label.trim()) {
                          updateFieldRow(field.id, { key: slugifyMasterKey(field.label) });
                        }
                      }}
                      style={{ fontSize: '0.82rem', padding: '0.35rem 0.5rem' }}
                    />

                    <input
                      type="text"
                      value={field.key}
                      placeholder="field_key"
                      onChange={(e) => updateFieldRow(field.id, { key: e.target.value, isCustomKey: true })}
                      style={{ fontSize: '0.78rem', padding: '0.35rem 0.5rem', fontFamily: 'monospace' }}
                    />

                    <select
                      value={field.type}
                      onChange={(e) => updateFieldRow(field.id, { type: e.target.value as MasterFieldType })}
                      style={{ fontSize: '0.8rem', padding: '0.35rem 0.4rem' }}
                    >
                      {FIELD_TYPE_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', fontSize: '0.74rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', cursor: 'pointer', margin: 0 }}>
                        <input
                          type="radio"
                          name="master_title_field"
                          checked={Boolean(field.isTitleField)}
                          onChange={() => handleSetTitleField(field.id)}
                          style={{ width: 'auto', margin: 0 }}
                        />
                        <span>Title</span>
                      </label>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', cursor: 'pointer', margin: 0 }}>
                        <input
                          type="checkbox"
                          checked={Boolean(field.showInTable)}
                          onChange={(e) => updateFieldRow(field.id, { showInTable: e.target.checked })}
                          style={{ width: 'auto', margin: 0 }}
                        />
                        <span>Col</span>
                      </label>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', cursor: 'pointer', margin: 0 }}>
                        <input
                          type="checkbox"
                          checked={Boolean(field.required)}
                          onChange={(e) => updateFieldRow(field.id, { required: e.target.checked })}
                          style={{ width: 'auto', margin: 0 }}
                        />
                        <span>Req</span>
                      </label>
                    </div>

                    <button
                      type="button"
                      disabled={fields.length <= 1}
                      onClick={() => setFields(prev => prev.filter(r => r.id !== field.id))}
                      title="Delete"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        padding: '4px',
                        cursor: fields.length <= 1 ? 'default' : 'pointer',
                        color: fields.length <= 1 ? 'var(--text-muted)' : 'var(--danger)'
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>

                  {field.type === 'select' && (
                    <div style={{ paddingLeft: '52px', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>Options:</span>
                      <input
                        type="text"
                        value={field.optionsText || ''}
                        onChange={(e) => updateFieldRow(field.id, { optionsText: e.target.value })}
                        placeholder="Comma-separated, e.g. Customer, Supplier, Both"
                        style={{ fontSize: '0.78rem', padding: '0.3rem 0.5rem' }}
                      />
                    </div>
                  )}

                  {field.type === 'relation' && (
                    <div style={{ paddingLeft: '52px', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>Target list:</span>
                      <select
                        value={field.targetListCode || ''}
                        onChange={(e) => updateFieldRow(field.id, { targetListCode: e.target.value })}
                        style={{ fontSize: '0.78rem', padding: '0.3rem 0.5rem', width: 'auto', minWidth: '180px' }}
                      >
                        <option value="">Select target list...</option>
                        {relationTargets.map(t => (
                          <option key={t.id} value={t.code}>{t.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '0.6rem',
            padding: '0.85rem 1.25rem',
            borderTop: '1px solid var(--neutral-border)',
            background: '#fafbfc'
          }}
        >
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving} style={{ margin: 0 }}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving} style={{ margin: 0 }}>
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
