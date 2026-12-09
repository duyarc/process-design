import React, { useState, useEffect } from 'react';
import ReactDOM from 'react-dom';
import { X } from 'lucide-react';
import type { MasterFieldDef, MasterList, MasterRecord } from '../../types';
import DateInput from '../common/DateInput';
import FormattedNumberInput from '../form/FormattedNumberInput';
import { validateMasterRecord } from '../../utils/masterDataUtils';
import { isValidPhoneNumber, sanitizePhoneInput } from '../../utils/formUtils';

interface MasterRecordDrawerProps {
  isOpen: boolean;
  list: MasterList | null;
  editingRecord: MasterRecord | null;
  initialValues?: Record<string, string>;
  allRecordsByListCode: Record<string, MasterRecord[]>;
  readOnly?: boolean;
  onClose: () => void;
  onSave: (payload: { id?: string; data: Record<string, string> }) => Promise<void>;
}

/**
 * Slide-over right drawer for creating, viewing, or editing a MasterRecord dynamically based on list.fields.
 */
export default function MasterRecordDrawer({
  isOpen,
  list,
  editingRecord,
  initialValues,
  allRecordsByListCode,
  readOnly = false,
  onClose,
  onSave
}: MasterRecordDrawerProps) {
  const [formData, setFormData] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen || !list) return;
    const initial: Record<string, string> = {};
    for (const field of list.fields) {
      initial[field.key] = editingRecord?.data?.[field.key] ?? initialValues?.[field.key] ?? '';
    }
    setFormData(initial);
    setFieldErrors({});
    setSubmitError(null);
    setSaving(false);
  }, [isOpen, list, editingRecord, initialValues]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, saving, onClose]);

  if (!isOpen || !list) return null;

  const setFieldValue = (key: string, val: string) => {
    setFormData(prev => ({ ...prev, [key]: val }));
    if (fieldErrors[key]) {
      setFieldErrors(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) {
      onClose();
      return;
    }
    const errors = validateMasterRecord(list.fields, formData);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    try {
      setSaving(true);
      setSubmitError(null);
      await onSave({ id: editingRecord?.id, data: formData });
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to save record');
    } finally {
      setSaving(false);
    }
  };

  const renderInput = (field: MasterFieldDef) => {
    const val = formData[field.key] ?? '';
    const hasErr = Boolean(fieldErrors[field.key]);
    const borderStyle = hasErr ? '1px solid var(--danger)' : undefined;

    if (field.type === 'textarea') {
      return (
        <textarea
          rows={3}
          value={val}
          disabled={readOnly || saving}
          placeholder={field.placeholder || ''}
          onChange={(e) => setFieldValue(field.key, e.target.value)}
          style={{ fontSize: '0.84rem', padding: '0.5rem 0.65rem', resize: 'vertical', border: borderStyle }}
        />
      );
    }

    if (field.type === 'number' || field.type === 'currency') {
      return (
        <FormattedNumberInput
          value={val}
          disabled={readOnly || saving}
          placeholder={field.placeholder || '0'}
          onChange={(nextVal) => setFieldValue(field.key, nextVal)}
          style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', textAlign: 'left', border: borderStyle }}
        />
      );
    }

    if (field.type === 'date') {
      return (
        <DateInput
          value={val}
          disabled={readOnly || saving}
          onChange={(iso) => setFieldValue(field.key, iso)}
          style={{ fontSize: '0.84rem', padding: '0.42rem 0.65rem', border: borderStyle }}
        />
      );
    }

    if (field.type === 'select') {
      return (
        <select
          value={val}
          disabled={readOnly || saving}
          onChange={(e) => setFieldValue(field.key, e.target.value)}
          style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', border: borderStyle }}
        >
          <option value="">— Select —</option>
          {(field.options || []).map(opt => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
      );
    }

    if (field.type === 'relation') {
      const targetCode = (field.targetListCode || '').toLowerCase();
      const targetRecords = allRecordsByListCode[targetCode] || [];
      return (
        <select
          value={val}
          disabled={readOnly || saving}
          onChange={(e) => setFieldValue(field.key, e.target.value)}
          style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', border: borderStyle }}
        >
          <option value="">— Select —</option>
          {targetRecords.map(rec => (
            <option key={rec.id} value={rec.id}>{rec.title}</option>
          ))}
        </select>
      );
    }

    if (field.type === 'phone') {
      return (
        <input
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={val}
          disabled={readOnly || saving}
          placeholder={field.placeholder || 'e.g. 0901 234 567'}
          onChange={(e) => setFieldValue(field.key, sanitizePhoneInput(e.target.value))}
          onBlur={() => {
            const trimmed = (formData[field.key] ?? '').trim();
            if (trimmed && !isValidPhoneNumber(trimmed)) {
              setFieldErrors(prev => ({ ...prev, [field.key]: 'Invalid phone number (7–15 digits).' }));
            }
          }}
          style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', border: borderStyle }}
        />
      );
    }

    return (
      <input
        type={field.type === 'email' ? 'email' : 'text'}
        value={val}
        disabled={readOnly || saving}
        placeholder={field.placeholder || ''}
        onChange={(e) => setFieldValue(field.key, e.target.value)}
        style={{ fontSize: '0.84rem', padding: '0.45rem 0.65rem', border: borderStyle }}
      />
    );
  };

  return ReactDOM.createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.38)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        justifyContent: 'flex-end',
        zIndex: 9998
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          width: '100%',
          maxWidth: '540px',
          height: '100%',
          background: '#ffffff',
          boxShadow: '-10px 0 30px rgba(15, 23, 42, 0.14)',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '1rem 1.35rem',
            borderBottom: '1px solid var(--neutral-border)',
            background: '#fafbfc'
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {list.name} · {readOnly ? 'View' : editingRecord ? 'Edit' : 'New'}
            </h3>
          </div>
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
        <div style={{ flex: 1, overflowY: 'auto', padding: '1.25rem 1.35rem' }}>
          {submitError && (
            <div style={{ padding: '0.6rem 0.85rem', marginBottom: '1rem', borderRadius: '6px', background: '#fef2f2', border: '1px solid #fecaca', color: 'var(--danger)', fontSize: '0.82rem', fontWeight: 500 }}>
              {submitError}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.85rem' }}>
            {list.fields.map(field => {
              const isFullWidth = field.isTitleField || field.type === 'textarea';
              return (
                <div
                  key={field.id}
                  style={{ gridColumn: isFullWidth ? '1 / -1' : undefined, display: 'flex', flexDirection: 'column', gap: '0.3rem' }}
                >
                  <label className="form-label" style={{ margin: 0, fontSize: '0.77rem', color: 'var(--text-secondary)' }}>
                    {field.label}
                    {field.required && <span style={{ color: 'var(--danger)', marginLeft: '2px' }}>*</span>}
                  </label>
                  {renderInput(field)}
                  {fieldErrors[field.key] && (
                    <span style={{ fontSize: '0.74rem', color: 'var(--danger)' }}>
                      {fieldErrors[field.key]}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '0.6rem',
            padding: '0.9rem 1.35rem',
            borderTop: '1px solid var(--neutral-border)',
            background: '#fafbfc'
          }}
        >
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving} style={{ margin: 0 }}>
            {readOnly ? 'Close' : 'Cancel'}
          </button>
          {!readOnly && (
            <button type="submit" className="btn btn-primary" disabled={saving} style={{ margin: 0 }}>
              {saving ? 'Saving...' : 'Save'}
            </button>
          )}
        </div>
      </form>
    </div>,
    document.body
  );
}
