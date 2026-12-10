import { Edit2, FileDown, Printer, X } from 'lucide-react';
import type { StepDocumentRef, StepDocumentType } from '../../types';
import { normalizeCompactFormVersion } from '../../utils/formUtils';

interface ProcessReaderFormsSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  workflowDocuments: StepDocumentRef[];
  workflowFormsData: Record<string, any>;
  allForms: any[];
  allReports?: any[];
  allContractTemplates?: any[];
  isSharedView: boolean;
  canDesignDocument: boolean;
  canDesignContracts?: boolean;
  canCreateContract?: boolean;
  printingFormId: string | null;
  onFillForm: (formId: string) => void;
  onEditForm: (formId: string) => void;
  onPrintForm: (formId: string, formData: any, liveForm: any) => void;
  onDownloadPdf: (pdfKey: string) => void;
  onOpenReportSubmissions?: (linkedFormId?: string, reportId?: string) => void;
  onEditReport?: (reportId: string, linkedFormId?: string) => void;
  onCreateContract?: (templateId: string) => void;
  onEditContract?: (templateId: string, version?: string) => void;
}

const SECTION_LABELS: Record<StepDocumentType, string> = {
  form: 'FORMS',
  report: 'REPORTS',
  contract: 'CONTRACTS'
};

/**
 * Collapsible right sidebar for ProcessReader listing Forms, Reports, and Contracts
 * with canonical single-verb operational actions (Fill / Open / Create).
 */
export default function ProcessReaderFormsSidebar({
  isOpen,
  onClose,
  workflowDocuments,
  workflowFormsData,
  allForms,
  allReports = [],
  allContractTemplates = [],
  isSharedView,
  canDesignDocument,
  canDesignContracts = false,
  canCreateContract = false,
  printingFormId,
  onFillForm,
  onEditForm,
  onPrintForm,
  onDownloadPdf,
  onOpenReportSubmissions,
  onEditReport,
  onCreateContract,
  onEditContract
}: ProcessReaderFormsSidebarProps) {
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
      className={`no-print process-studio-sidebar ${isOpen ? 'process-studio-sidebar--right' : ''}`}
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
              No documents linked to this process.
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
                      const formData = workflowFormsData[formId] || {};
                      const liveForm = allForms
                        .filter((f) => f.form_id === formId || f.form_name === formId || f.form_title === formId || (formData.formId && f.form_id === formData.formId))
                        .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];

                      const activeVersion = liveForm ? liveForm.version : (formData.version || '');
                      const activeStatus = liveForm ? liveForm.status : (formData.status || 'DRAFT');
                      const displayName = formData.formTitle || liveForm?.form_title || liveForm?.form_name || formId;
                      const versionLabel = normalizeCompactFormVersion(activeVersion);
                      const isActive = activeStatus === 'ACTIVE';

                      const isFormPublic = liveForm
                        ? (liveForm.is_public === true && liveForm.public_permission !== 'internal')
                        : (formData.isPublic === true);
                      const formPerm = liveForm?.public_permission || formData.publicPermission || (isFormPublic ? 'fill' : 'internal');
                      const isInternal = isSharedView && (!isFormPublic || formPerm === 'internal');
                      const isViewOnly = isSharedView && formPerm === 'view';
                      const primaryLabel = isViewOnly ? 'View' : 'Fill';

                      return (
                        <div
                          key={`form:${formId}`}
                          className="process-hover-row"
                          style={{
                            padding: '0.75rem 1rem',
                            borderTop: idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.4rem' }}>
                            {isInternal ? (
                              <span
                                style={{
                                  fontSize: '0.83rem',
                                  fontWeight: 500,
                                  lineHeight: 1.35,
                                  color: 'var(--text-secondary)',
                                  flex: 1,
                                  minWidth: 0
                                }}
                              >
                                {displayName}
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="process-form-title-btn"
                                title={primaryLabel}
                                onClick={() => onFillForm(formId)}
                                style={{ fontSize: '0.83rem', fontWeight: 500, lineHeight: 1.35, flex: 1, minWidth: 0 }}
                              >
                                {displayName}
                              </button>
                            )}

                            <div
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'flex-end',
                                gap: '2px',
                                flexShrink: 0,
                                marginTop: '-2px'
                              }}
                            >
                              {!isInternal && (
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
                              )}
                              {!isSharedView && canDesignDocument && (
                                <button
                                  type="button"
                                  className="header-icon-btn process-hover-reveal"
                                  style={{ width: '26px', height: '26px' }}
                                  title="Edit"
                                  aria-label={`Edit ${displayName}`}
                                  onClick={() => onEditForm(formId)}
                                >
                                  <Edit2 size={13} />
                                </button>
                              )}
                              {formData.pdfName && formData.pdfKey && (
                                <button
                                  type="button"
                                  className="header-icon-btn process-hover-reveal"
                                  style={{ width: '26px', height: '26px' }}
                                  title={formData.pdfName}
                                  aria-label={`Download ${formData.pdfName}`}
                                  onClick={() => onDownloadPdf(formData.pdfKey)}
                                >
                                  <FileDown size={13} />
                                </button>
                              )}

                              {isInternal ? (
                                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', padding: '0 0.25rem', lineHeight: '26px' }}>
                                  Internal
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="contract-ghost-btn"
                                  onClick={() => onFillForm(formId)}
                                  style={{
                                    height: '26px',
                                    padding: '0 0.45rem',
                                    fontSize: '0.76rem',
                                    fontWeight: 600,
                                    color: 'var(--primary)',
                                    flexShrink: 0
                                  }}
                                >
                                  {primaryLabel}
                                </button>
                              )}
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

                      return (
                        <div
                          key={`report:${reportId}`}
                          className="process-hover-row"
                          style={{
                            padding: '0.75rem 1rem',
                            borderTop: idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.4rem' }}>
                            {isSharedView ? (
                              <span style={{ fontSize: '0.83rem', fontWeight: 500, lineHeight: 1.35, color: 'var(--text-secondary)', flex: 1, minWidth: 0 }}>
                                {displayName}
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="process-form-title-btn"
                                title="Open"
                                onClick={() => onOpenReportSubmissions?.(linkedFormId, reportId)}
                                style={{ fontSize: '0.83rem', fontWeight: 500, lineHeight: 1.35, flex: 1, minWidth: 0 }}
                              >
                                {displayName}
                              </button>
                            )}

                            <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', flexShrink: 0, marginTop: '-2px' }}>
                              {!isSharedView && canDesignDocument && onEditReport && (
                                <button
                                  type="button"
                                  className="header-icon-btn process-hover-reveal"
                                  style={{ width: '26px', height: '26px' }}
                                  title="Edit"
                                  aria-label={`Edit ${displayName}`}
                                  onClick={() => onEditReport(reportId, linkedFormId)}
                                >
                                  <Edit2 size={13} />
                                </button>
                              )}
                              {isSharedView ? (
                                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', padding: '0 0.25rem', lineHeight: '26px' }}>
                                  Internal
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="contract-ghost-btn"
                                  onClick={() => onOpenReportSubmissions?.(linkedFormId, reportId)}
                                  style={{
                                    height: '26px',
                                    padding: '0 0.45rem',
                                    fontSize: '0.76rem',
                                    fontWeight: 600,
                                    color: 'var(--primary)',
                                    flexShrink: 0
                                  }}
                                >
                                  Open
                                </button>
                              )}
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
                    const activeVer = candidates.find((c) => c.status === 'ACTIVE');
                    const matched = activeVer || candidates[0];
                    const displayName = matched?.name || templateId;
                    const activeStatus = matched?.status || 'DRAFT';
                    const versionLabel = normalizeCompactFormVersion(matched?.version || 'v0.1');
                    const isActive = activeStatus === 'ACTIVE';
                    const canIssueHere = !isSharedView && Boolean(activeVer) && canCreateContract && Boolean(onCreateContract);

                    return (
                      <div
                        key={`contract:${templateId}`}
                        className="process-hover-row"
                        style={{
                          padding: '0.75rem 1rem',
                          borderTop: idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.4rem' }}>
                          {canIssueHere ? (
                            <button
                              type="button"
                              className="process-form-title-btn"
                              title="Create"
                              onClick={() => onCreateContract?.(templateId)}
                              style={{ fontSize: '0.83rem', fontWeight: 500, lineHeight: 1.35, flex: 1, minWidth: 0 }}
                            >
                              {displayName}
                            </button>
                          ) : (
                            <span style={{ fontSize: '0.83rem', fontWeight: 500, lineHeight: 1.35, color: 'var(--text-secondary)', flex: 1, minWidth: 0 }}>
                              {displayName}
                            </span>
                          )}

                          <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '2px', flexShrink: 0, marginTop: '-2px' }}>
                            {!isSharedView && canDesignContracts && onEditContract && (
                              <button
                                type="button"
                                className="header-icon-btn process-hover-reveal"
                                style={{ width: '26px', height: '26px' }}
                                title="Edit"
                                aria-label={`Edit ${displayName}`}
                                onClick={() => onEditContract(templateId, matched?.version)}
                              >
                                <Edit2 size={13} />
                              </button>
                            )}
                            {isSharedView ? (
                              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', padding: '0 0.25rem', lineHeight: '26px' }}>
                                Internal
                              </span>
                            ) : canIssueHere ? (
                              <button
                                type="button"
                                className="contract-ghost-btn"
                                onClick={() => onCreateContract?.(templateId)}
                                style={{
                                  height: '26px',
                                  padding: '0 0.45rem',
                                  fontSize: '0.76rem',
                                  fontWeight: 600,
                                  color: 'var(--primary)',
                                  flexShrink: 0
                                }}
                              >
                                Create
                              </button>
                            ) : null}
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
      </div>
    </aside>
  );
}
