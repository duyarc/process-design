import { Edit2, Eye, Printer, X } from 'lucide-react';
import { normalizeCompactFormVersion } from '../../utils/formUtils';
import { prefetchFormBuilderChunk, prefetchFormTemplate } from '../../utils/formCache';

interface ProcessFormsSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  workflowForms: string[];
  workflowFormsData: Record<string, any>;
  allForms: any[];
  isReadOnly: boolean;
  canDesignDocument: boolean;
  printingFormId: string | null;
  onPrintForm: (formId: string, formData: any, liveForm: any) => void;
  onOpenFormBuilder: (formId: string) => void;
  quota: { totalSize: number; quotaLimit: number; percentage: string; isConfigured: boolean } | null;
  formatBytes: (bytes: number) => string;
}

/**
 * Collapsible right sidebar listing forms linked to the workflow in scannable
 * 2-line rows with hover-revealed Print and Edit/View icon actions.
 */
export default function ProcessFormsSidebar({
  isOpen,
  onClose,
  workflowForms,
  workflowFormsData,
  allForms,
  isReadOnly,
  canDesignDocument,
  printingFormId,
  onPrintForm,
  onOpenFormBuilder,
  quota,
  formatBytes
}: ProcessFormsSidebarProps) {
  const showQuotaWarning = Boolean(quota && quota.isConfigured && parseFloat(quota.percentage) > 85);

  return (
    <aside
      aria-label="Attached forms"
      aria-hidden={!isOpen}
      className={`process-studio-sidebar ${isOpen ? 'process-studio-sidebar--right' : ''}`}
      style={{
        width: isOpen ? '288px' : '0px',
        opacity: isOpen ? 1 : 0,
        pointerEvents: isOpen ? 'auto' : 'none'
      }}
    >
      <div style={{ width: '288px', display: 'flex', flexDirection: 'column', height: '100%' }}>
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
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <span
              style={{
                fontSize: '0.72rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                color: 'var(--text-muted)'
              }}
            >
              Forms
            </span>
            <span style={{ fontSize: '0.75rem', fontWeight: 500, color: 'var(--text-muted)' }}>
              · {workflowForms.length}
            </span>
          </div>
          <button
            type="button"
            className="header-icon-btn"
            style={{ width: '28px', height: '28px' }}
            onClick={onClose}
            title="Close"
            aria-label="Close Forms sidebar"
          >
            <X size={14} />
          </button>
        </div>

        {/* Scrollable List */}
        <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>
          {workflowForms.length === 0 ? (
            <div
              style={{
                padding: '2rem 1rem',
                textAlign: 'center',
                fontSize: '0.8rem',
                color: 'var(--text-muted)',
                lineHeight: 1.5
              }}
            >
              No forms linked yet. Link one from any Task step.
            </div>
          ) : (
            <div>
              {workflowForms.map((formId, idx) => {
                const formData = workflowFormsData[formId];
                const liveForm = allForms
                  .filter(f => f.form_id === formId)
                  .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
                const activeVersion = liveForm ? liveForm.version : (formData?.version || '');
                const activeStatus = liveForm ? liveForm.status : (formData?.status || 'DRAFT');
                const displayName = formData?.formTitle || liveForm?.form_title || liveForm?.form_name || formId;
                const versionLabel = normalizeCompactFormVersion(activeVersion);
                const isFormActive = activeStatus === 'ACTIVE';
                const canEditForm = !isReadOnly && canDesignDocument && activeStatus === 'DRAFT';

                return (
                  <div
                    key={formId}
                    className="process-hover-row"
                    style={{
                      padding: '0.75rem 1rem',
                      borderTop: idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'
                    }}
                  >
                    {/* Line 1: Clickable Title + Hover-revealed Print / Edit icons */}
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.4rem' }}>
                      <button
                        type="button"
                        className="process-form-title-btn"
                        title={canEditForm ? 'Edit' : 'View'}
                        onMouseEnter={() => { prefetchFormBuilderChunk(); void prefetchFormTemplate(formId); }}
                        onClick={() => onOpenFormBuilder(formId)}
                        style={{
                          fontSize: '0.83rem',
                          fontWeight: 500,
                          lineHeight: 1.35,
                          flex: 1,
                          minWidth: 0
                        }}
                      >
                        {displayName}
                      </button>

                      <div
                        style={{
                          width: '56px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'flex-end',
                          gap: '2px',
                          flexShrink: 0,
                          marginTop: '-2px'
                        }}
                      >
                        <button
                          type="button"
                          className="header-icon-btn process-hover-reveal"
                          style={{ width: '26px', height: '26px' }}
                          disabled={printingFormId === formId}
                          title="Print"
                          aria-label={`Print ${displayName}`}
                          onClick={() => onPrintForm(formId, formData, liveForm)}
                        >
                          <Printer size={13} />
                        </button>
                        <button
                          type="button"
                          className="header-icon-btn process-hover-reveal"
                          style={{ width: '26px', height: '26px' }}
                          title={canEditForm ? 'Edit' : 'View'}
                          aria-label={`${canEditForm ? 'Edit' : 'View'} ${displayName}`}
                          onMouseEnter={() => { prefetchFormBuilderChunk(); void prefetchFormTemplate(formId); }}
                          onClick={() => onOpenFormBuilder(formId)}
                        >
                          {canEditForm ? <Edit2 size={13} /> : <Eye size={13} />}
                        </button>
                      </div>
                    </div>

                    {/* Line 2: Monospace ID + Silent Normalcy Status Ring + Version */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                        marginTop: '0.25rem',
                        fontSize: '0.74rem',
                        color: 'var(--text-muted)'
                      }}
                    >
                      <span style={{ fontFamily: 'monospace', fontWeight: 500 }}>{formId}</span>
                      <span>·</span>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.3rem',
                          fontFamily: 'monospace',
                          fontVariantNumeric: 'tabular-nums',
                          color: 'var(--text-secondary)'
                        }}
                        title={isFormActive ? 'Active' : 'Draft'}
                      >
                        {!isFormActive && <span className="process-draft-ring" aria-label="Draft" />}
                        <span>{versionLabel}</span>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Quota Warning Footer (Hidden unless > 85% per Silent Normalcy) */}
        {showQuotaWarning && quota && (
          <div
            style={{
              padding: '0.6rem 1rem',
              borderTop: '1px solid var(--neutral-border)',
              fontSize: '0.73rem',
              color: 'var(--danger)',
              fontWeight: 500,
              background: '#fef2f2',
              flexShrink: 0
            }}
          >
            Storage {quota.percentage}% ({formatBytes(quota.totalSize)} / {formatBytes(quota.quotaLimit)}). Remove unused PDFs.
          </div>
        )}
      </div>
    </aside>
  );
}
