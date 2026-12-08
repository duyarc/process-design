import { Edit2, FileDown, Printer, X } from 'lucide-react';
import { normalizeCompactFormVersion } from '../../utils/formUtils';

interface ProcessReaderFormsSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  workflowForms: string[];
  workflowFormsData: Record<string, any>;
  allForms: any[];
  isSharedView: boolean;
  canDesignDocument: boolean;
  printingFormId: string | null;
  onFillForm: (formId: string) => void;
  onEditForm: (formId: string) => void;
  onPrintForm: (formId: string, formData: any, liveForm: any) => void;
  onDownloadPdf: (pdfKey: string) => void;
}

/**
 * Collapsible right sidebar for ProcessReader showing linked forms in clean 2-line
 * rows with a primary Fill/View action and hover-revealed Print, Edit, and PDF icons.
 */
export default function ProcessReaderFormsSidebar({
  isOpen,
  onClose,
  workflowForms,
  workflowFormsData,
  allForms,
  isSharedView,
  canDesignDocument,
  printingFormId,
  onFillForm,
  onEditForm,
  onPrintForm,
  onDownloadPdf
}: ProcessReaderFormsSidebarProps) {
  return (
    <aside
      aria-label="Attached forms"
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
              No forms linked to this process.
            </div>
          ) : (
            <div>
              {workflowForms.map((formId, idx) => {
                const formData = workflowFormsData[formId] || {};
                const liveForm = allForms
                  .filter(f => f.form_id === formId || f.form_name === formId || f.form_title === formId || (formData.formId && f.form_id === formData.formId))
                  .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];

                const activeVersion = liveForm ? liveForm.version : (formData.version || '');
                const activeStatus = liveForm ? liveForm.status : (formData.status || 'DRAFT');
                const displayName = formData.formTitle || liveForm?.form_title || liveForm?.form_name || formId;
                const versionLabel = normalizeCompactFormVersion(activeVersion);
                const isFormActive = activeStatus === 'ACTIVE';

                const isFormPublic = liveForm
                  ? (liveForm.is_public === true && liveForm.public_permission !== 'internal')
                  : (formData.isPublic === true);
                const formPerm = liveForm?.public_permission || formData.publicPermission || (isFormPublic ? 'fill' : 'internal');
                const isInternal = isSharedView && (!isFormPublic || formPerm === 'internal');
                const isViewOnly = isSharedView && formPerm === 'view';
                const primaryLabel = isViewOnly ? 'View' : 'Fill';

                return (
                  <div
                    key={formId}
                    className="process-hover-row"
                    style={{
                      padding: '0.75rem 1rem',
                      borderTop: idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'
                    }}
                  >
                    {/* Line 1: Title + Hover-revealed secondary icons + Primary Fill/View CTA */}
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
                          <span
                            style={{
                              fontSize: '0.72rem',
                              color: 'var(--text-muted)',
                              padding: '0 0.25rem',
                              lineHeight: '26px'
                            }}
                          >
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

                    {/* Line 2: Monospace ID + Silent Normalcy Draft Ring + Version */}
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
      </div>
    </aside>
  );
}
