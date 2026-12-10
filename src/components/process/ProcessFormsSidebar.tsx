import { Edit2, Eye, Printer, X } from 'lucide-react';
import type { StepDocumentRef, StepDocumentType } from '../../types';
import { normalizeCompactFormVersion } from '../../utils/formUtils';
import { prefetchFormBuilderChunk, prefetchFormTemplate } from '../../utils/formCache';

interface ProcessFormsSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  workflowDocuments: StepDocumentRef[];
  workflowFormsData: Record<string, any>;
  allForms: any[];
  allReports?: any[];
  allContractTemplates?: any[];
  isReadOnly: boolean;
  canDesignDocument: boolean;
  canDesignContracts?: boolean;
  printingFormId: string | null;
  onPrintForm: (formId: string, formData: any, liveForm: any) => void;
  onOpenFormBuilder: (formId: string) => void;
  onOpenReportBuilder?: (reportId: string, linkedFormId?: string) => void;
  onOpenContractBuilder?: (templateId: string, version?: string) => void;
  quota: { totalSize: number; quotaLimit: number; percentage: string; isConfigured: boolean } | null;
  formatBytes: (bytes: number) => string;
}

const SECTION_LABELS: Record<StepDocumentType, string> = {
  form: 'FORMS',
  report: 'REPORTS',
  contract: 'CONTRACTS'
};

/**
 * Collapsible right sidebar listing Forms, Reports, and Contract Templates
 * linked to workflow steps in calm 2-line rows.
 */
export default function ProcessFormsSidebar({
  isOpen,
  onClose,
  workflowDocuments,
  workflowFormsData,
  allForms,
  allReports = [],
  allContractTemplates = [],
  isReadOnly,
  canDesignDocument,
  canDesignContracts = false,
  printingFormId,
  onPrintForm,
  onOpenFormBuilder,
  onOpenReportBuilder,
  onOpenContractBuilder,
  quota,
  formatBytes
}: ProcessFormsSidebarProps) {
  const showQuotaWarning = Boolean(quota && quota.isConfigured && parseFloat(quota.percentage) > 85);

  const groupedSections = (['form', 'report', 'contract'] as StepDocumentType[])
    .map((type) => ({
      type,
      items: workflowDocuments.filter((d) => d.type === type)
    }))
    .filter((g) => g.items.length > 0);
  const showGroupHeaders = groupedSections.length >= 2;

  return (
    <aside
      aria-label="Attached documents"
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
              Documents
            </span>
            <span style={{ fontSize: '0.75rem', fontWeight: 500, color: 'var(--text-muted)' }}>
              · {workflowDocuments.length}
            </span>
          </div>
          <button
            type="button"
            className="header-icon-btn"
            style={{ width: '28px', height: '28px' }}
            onClick={onClose}
            title="Close"
            aria-label="Close Documents sidebar"
          >
            <X size={14} />
          </button>
        </div>

        {/* Scrollable List */}
        <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>
          {workflowDocuments.length === 0 ? (
            <div
              style={{
                padding: '2rem 1rem',
                textAlign: 'center',
                fontSize: '0.8rem',
                color: 'var(--text-muted)',
                lineHeight: 1.5
              }}
            >
              No documents linked yet. Link a form, report, or contract from any Task step.
            </div>
          ) : (
            <div>
              {groupedSections.map((group, groupIdx) => (
                <div
                  key={group.type}
                  style={{
                    borderTop: groupIdx > 0 ? '1px solid var(--neutral-border)' : 'none'
                  }}
                >
                  {showGroupHeaders && (
                    <div
                      style={{
                        padding: '0.55rem 1rem 0.2rem 1rem',
                        fontSize: '0.67rem',
                        fontWeight: 700,
                        letterSpacing: '0.06em',
                        color: 'var(--text-muted)'
                      }}
                    >
                      {SECTION_LABELS[group.type]} · {group.items.length}
                    </div>
                  )}

                  {group.items.map((doc, idx) => {
                    if (doc.type === 'form') {
                      const formId = doc.id;
                      const formData = workflowFormsData[formId];
                      const liveForm = allForms
                        .filter((f) => f.form_id === formId)
                        .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
                      const activeVersion = liveForm ? liveForm.version : (formData?.version || '');
                      const activeStatus = liveForm ? liveForm.status : (formData?.status || 'DRAFT');
                      const displayName = formData?.formTitle || liveForm?.form_title || liveForm?.form_name || formId;
                      const versionLabel = normalizeCompactFormVersion(activeVersion);
                      const isActive = activeStatus === 'ACTIVE';
                      const canEdit = !isReadOnly && canDesignDocument && activeStatus === 'DRAFT';

                      return (
                        <div
                          key={`form:${formId}`}
                          className="process-hover-row"
                          style={{
                            padding: '0.7rem 1rem',
                            borderTop: idx === 0 && !showGroupHeaders ? 'none' : idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.4rem' }}>
                            <button
                              type="button"
                              className="process-form-title-btn"
                              title={canEdit ? 'Edit' : 'View'}
                              onMouseEnter={() => { prefetchFormBuilderChunk(); void prefetchFormTemplate(formId); }}
                              onClick={() => onOpenFormBuilder(formId)}
                              style={{ fontSize: '0.83rem', fontWeight: 500, lineHeight: 1.35, flex: 1, minWidth: 0 }}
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
                                title={canEdit ? 'Edit' : 'View'}
                                aria-label={`${canEdit ? 'Edit' : 'View'} ${displayName}`}
                                onMouseEnter={() => { prefetchFormBuilderChunk(); void prefetchFormTemplate(formId); }}
                                onClick={() => onOpenFormBuilder(formId)}
                              >
                                {canEdit ? <Edit2 size={13} /> : <Eye size={13} />}
                              </button>
                            </div>
                          </div>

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
                              title={isActive ? 'Active' : 'Draft'}
                            >
                              {!isActive && <span className="process-draft-ring" aria-label="Draft" />}
                              <span>{versionLabel}</span>
                            </span>
                          </div>
                        </div>
                      );
                    }

                    if (doc.type === 'report') {
                      const reportId = doc.id;
                      const matched = allReports
                        .filter((r) => (r.reportId || r.report_id) === reportId)
                        .sort((a, b) => new Date(b.updatedAt || b.updated_at || 0).getTime() - new Date(a.updatedAt || a.updated_at || 0).getTime())[0];
                      const displayName = matched?.reportTitle || matched?.report_title || reportId;
                      const linkedFormId = matched?.linkedFormId || matched?.linked_form_id;
                      const activeStatus = matched?.status || 'DRAFT';
                      const versionLabel = normalizeCompactFormVersion(matched?.version || 'v1.0');
                      const isActive = activeStatus === 'ACTIVE';
                      const canEdit = canDesignDocument && Boolean(onOpenReportBuilder);

                      return (
                        <div
                          key={`report:${reportId}`}
                          className="process-hover-row"
                          style={{
                            padding: '0.7rem 1rem',
                            borderTop: idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.4rem' }}>
                            <button
                              type="button"
                              className="process-form-title-btn"
                              title={canEdit ? 'Edit' : 'View'}
                              disabled={!onOpenReportBuilder}
                              onClick={() => onOpenReportBuilder?.(reportId, linkedFormId)}
                              style={{ fontSize: '0.83rem', fontWeight: 500, lineHeight: 1.35, flex: 1, minWidth: 0 }}
                            >
                              {displayName}
                            </button>
                            {onOpenReportBuilder && (
                              <button
                                type="button"
                                className="header-icon-btn process-hover-reveal"
                                style={{ width: '26px', height: '26px', flexShrink: 0, marginTop: '-2px' }}
                                title={canEdit ? 'Edit' : 'View'}
                                aria-label={`Edit ${displayName}`}
                                onClick={() => onOpenReportBuilder(reportId, linkedFormId)}
                              >
                                {canEdit ? <Edit2 size={13} /> : <Eye size={13} />}
                              </button>
                            )}
                          </div>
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
                            <span style={{ fontFamily: 'monospace', fontWeight: 500 }}>{reportId}</span>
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
                              title={isActive ? 'Active' : 'Draft'}
                            >
                              {!isActive && <span className="process-draft-ring" aria-label="Draft" />}
                              <span>{versionLabel}</span>
                            </span>
                          </div>
                        </div>
                      );
                    }

                    // Contract Template
                    const templateId = doc.id;
                    const candidates = allContractTemplates.filter((c) => (c.templateId || c.template_id) === templateId);
                    const matched =
                      candidates.find((c) => c.status === 'DRAFT') ||
                      candidates.find((c) => c.status === 'ACTIVE') ||
                      candidates[0];
                    const displayName = matched?.name || templateId;
                    const activeStatus = matched?.status || 'DRAFT';
                    const versionLabel = normalizeCompactFormVersion(matched?.version || 'v0.1');
                    const isActive = activeStatus === 'ACTIVE';
                    const canEdit = canDesignContracts && Boolean(onOpenContractBuilder);

                    return (
                      <div
                        key={`contract:${templateId}`}
                        className="process-hover-row"
                        style={{
                          padding: '0.7rem 1rem',
                          borderTop: idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.4rem' }}>
                          <button
                            type="button"
                            className="process-form-title-btn"
                            title={canEdit ? 'Edit' : 'View'}
                            disabled={!onOpenContractBuilder}
                            onClick={() => onOpenContractBuilder?.(templateId, matched?.version)}
                            style={{ fontSize: '0.83rem', fontWeight: 500, lineHeight: 1.35, flex: 1, minWidth: 0 }}
                          >
                            {displayName}
                          </button>
                          {onOpenContractBuilder && (
                            <button
                              type="button"
                              className="header-icon-btn process-hover-reveal"
                              style={{ width: '26px', height: '26px', flexShrink: 0, marginTop: '-2px' }}
                              title={canEdit ? 'Edit' : 'View'}
                              aria-label={`Edit ${displayName}`}
                              onClick={() => onOpenContractBuilder(templateId, matched?.version)}
                            >
                              {canEdit ? <Edit2 size={13} /> : <Eye size={13} />}
                            </button>
                          )}
                        </div>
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
                          <span style={{ fontFamily: 'monospace', fontWeight: 500 }}>{templateId}</span>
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
                            title={isActive ? 'Active' : 'Draft'}
                          >
                            {!isActive && <span className="process-draft-ring" aria-label="Draft" />}
                            <span>{versionLabel}</span>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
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
