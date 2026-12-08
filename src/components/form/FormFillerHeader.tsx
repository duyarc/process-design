import React from 'react';
import {
  ArrowLeft,
  Maximize2,
  Lightbulb,
  Printer,
  Share2,
  Check,
  Pencil,
  Save
} from 'lucide-react';

export interface FormFillerHeaderProps {
  showBackButton: boolean;
  onBack: () => void;
  isSubmissionMode: boolean;
  isEditModeActive: boolean;
  isPublicViewOnly?: boolean;
  recordId?: string;
  processId?: string;
  formId: string;
  formTitle: string;
  formVersion: string;
  submissionTab: 'form' | 'report';
  onSubmissionTabChange: (tab: 'form' | 'report') => void;
  showFocusToggle: boolean;
  viewMode: 'all' | 'focus';
  onToggleViewMode: () => void;
  showGuidanceToggle: boolean;
  isAllGuidanceExpanded: boolean;
  onToggleAllGuidance: () => void;
  onPrint: () => void;
  canShare: boolean;
  copiedShareLink?: boolean;
  shareTitle?: string;
  onShare: () => void;
  canEdit: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  showSubmitButton: boolean;
  submitting: boolean;
  onSubmit: () => void;
  headerStatusSlot?: React.ReactNode;
}

/**
 * Unified 52px edge-to-edge sticky studio header for FormFiller (Fill, Guest & Submission Review).
 */
export const FormFillerHeader: React.FC<FormFillerHeaderProps> = ({
  showBackButton,
  onBack,
  isSubmissionMode,
  isEditModeActive,
  isPublicViewOnly = false,
  recordId,
  processId,
  formId,
  formTitle,
  formVersion,
  submissionTab,
  onSubmissionTabChange,
  showFocusToggle,
  viewMode,
  onToggleViewMode,
  showGuidanceToggle,
  isAllGuidanceExpanded,
  onToggleAllGuidance,
  onPrint,
  canShare,
  copiedShareLink = false,
  shareTitle = 'Share',
  onShare,
  canEdit,
  onStartEdit,
  onCancelEdit,
  showSubmitButton,
  submitting,
  onSubmit,
  headerStatusSlot
}) => {
  const identityCode =
    isSubmissionMode && recordId
      ? recordId
      : processId && processId !== 'unlinked'
        ? `${processId} / ${formId}`
        : formId;

  return (
    <header
      className="no-print"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 40,
        height: '52px',
        background: '#ffffff',
        borderBottom: '1px solid var(--neutral-border)',
        padding: '0 1rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.75rem',
        flexShrink: 0
      }}
    >
      {/* Left: Back + Identity Code + Truncated Title + Version + Quiet Cue */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0, flex: 1 }}>
        {showBackButton && (
          <button
            type="button"
            className="header-icon-btn"
            onClick={onBack}
            title={isEditModeActive ? 'Cancel' : 'Back'}
            aria-label={isEditModeActive ? 'Cancel' : 'Back'}
          >
            <ArrowLeft size={17} />
          </button>
        )}

        <span
          style={{
            fontFamily: 'monospace',
            fontSize: '0.78rem',
            fontWeight: 600,
            color: isEditModeActive ? 'var(--primary)' : 'var(--text-secondary)',
            padding: '0 0.2rem',
            flexShrink: 0,
            whiteSpace: 'nowrap'
          }}
        >
          {identityCode}
        </span>

        <span
          style={{
            fontSize: '0.94rem',
            fontWeight: 600,
            color: 'var(--text-primary)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            minWidth: 0
          }}
          title={formTitle}
        >
          {formTitle}
        </span>

        <span
          style={{
            fontFamily: 'monospace',
            fontSize: '0.78rem',
            fontWeight: 600,
            color: 'var(--text-muted)',
            padding: '0 0.2rem',
            flexShrink: 0,
            whiteSpace: 'nowrap'
          }}
        >
          {formVersion}
        </span>

        {isEditModeActive ? (
          <span
            style={{
              fontSize: '0.75rem',
              fontWeight: 600,
              color: 'var(--primary)',
              whiteSpace: 'nowrap',
              flexShrink: 0
            }}
          >
            · Editing
          </span>
        ) : isPublicViewOnly ? (
          <span
            style={{
              fontSize: '0.75rem',
              color: 'var(--text-muted)',
              whiteSpace: 'nowrap',
              flexShrink: 0
            }}
          >
            · View only
          </span>
        ) : null}
      </div>

      {/* Right: Mode-Specific Controls */}
      {isSubmissionMode && !isEditModeActive ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
          {/* Segmented Switcher: Form | Report */}
          <div className="lifecycle-stepper-tray" style={{ padding: '2px', gap: '2px' }}>
            <button
              type="button"
              onClick={() => onSubmissionTabChange('form')}
              style={{
                height: '26px',
                padding: '0 0.6rem',
                borderRadius: '6px',
                border: 'none',
                fontSize: '0.76rem',
                cursor: 'pointer',
                background: submissionTab === 'form' ? '#ffffff' : 'transparent',
                color: submissionTab === 'form' ? 'var(--text-primary)' : 'var(--text-secondary)',
                fontWeight: submissionTab === 'form' ? 600 : 500,
                boxShadow: submissionTab === 'form' ? '0 1px 2px rgba(15,23,42,0.08)' : 'none',
                whiteSpace: 'nowrap'
              }}
            >
              Form
            </button>
            <button
              type="button"
              onClick={() => onSubmissionTabChange('report')}
              style={{
                height: '26px',
                padding: '0 0.6rem',
                borderRadius: '6px',
                border: 'none',
                fontSize: '0.76rem',
                cursor: 'pointer',
                background: submissionTab === 'report' ? '#ffffff' : 'transparent',
                color: submissionTab === 'report' ? 'var(--text-primary)' : 'var(--text-secondary)',
                fontWeight: submissionTab === 'report' ? 600 : 500,
                boxShadow: submissionTab === 'report' ? '0 1px 2px rgba(15,23,42,0.08)' : 'none',
                whiteSpace: 'nowrap'
              }}
            >
              Report
            </button>
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
            {showFocusToggle && (
              <button
                type="button"
                className={`header-icon-btn ${viewMode === 'focus' ? 'header-icon-btn--active' : ''}`}
                onClick={onToggleViewMode}
                title="Focus"
                aria-label="Focus"
                aria-pressed={viewMode === 'focus'}
              >
                <Maximize2 size={15} />
              </button>
            )}

            {showGuidanceToggle && (
              <button
                type="button"
                className={`header-icon-btn ${isAllGuidanceExpanded ? 'header-icon-btn--active' : ''}`}
                onClick={onToggleAllGuidance}
                title="Guidance"
                aria-label="Guidance"
                aria-pressed={isAllGuidanceExpanded}
              >
                <Lightbulb size={15} />
              </button>
            )}

            <button
              type="button"
              className="header-icon-btn"
              onClick={onPrint}
              title="Print"
              aria-label="Print"
            >
              <Printer size={15} />
            </button>

            {canShare && (
              <button
                type="button"
                className={`header-icon-btn ${copiedShareLink ? 'header-icon-btn--active' : ''}`}
                onClick={onShare}
                title={copiedShareLink ? 'Copied' : shareTitle}
                aria-label={copiedShareLink ? 'Copied' : 'Share'}
              >
                {copiedShareLink ? <Check size={15} /> : <Share2 size={15} />}
              </button>
            )}

            {canEdit && (
              <button
                type="button"
                className="header-icon-btn"
                onClick={onStartEdit}
                title="Edit"
                aria-label="Edit"
              >
                <Pencil size={15} />
              </button>
            )}
          </div>

          {headerStatusSlot && (
            <>
              <span
                style={{
                  width: '1px',
                  height: '18px',
                  background: 'var(--neutral-border)',
                  margin: '0 0.05rem',
                  flexShrink: 0
                }}
              />
              {headerStatusSlot}
            </>
          )}
        </div>
      ) : isSubmissionMode && isEditModeActive ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
            {showFocusToggle && (
              <button
                type="button"
                className={`header-icon-btn ${viewMode === 'focus' ? 'header-icon-btn--active' : ''}`}
                onClick={onToggleViewMode}
                title="Focus"
                aria-label="Focus"
                aria-pressed={viewMode === 'focus'}
              >
                <Maximize2 size={15} />
              </button>
            )}

            {showGuidanceToggle && (
              <button
                type="button"
                className={`header-icon-btn ${isAllGuidanceExpanded ? 'header-icon-btn--active' : ''}`}
                onClick={onToggleAllGuidance}
                title="Guidance"
                aria-label="Guidance"
                aria-pressed={isAllGuidanceExpanded}
              >
                <Lightbulb size={15} />
              </button>
            )}
          </div>

          <span
            style={{
              width: '1px',
              height: '18px',
              background: 'var(--neutral-border)',
              margin: '0 0.05rem',
              flexShrink: 0
            }}
          />

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={submitting}
            onClick={onCancelEdit}
            style={{
              height: '32px',
              padding: '0 0.75rem',
              fontSize: '0.8rem',
              margin: 0
            }}
          >
            Cancel
          </button>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={submitting}
            onClick={onSubmit}
            style={{
              height: '32px',
              padding: '0 0.9rem',
              fontSize: '0.8rem',
              margin: 0,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem'
            }}
          >
            <Save size={14} />
            <span>{submitting ? 'Saving...' : 'Save'}</span>
          </button>
        </div>
      ) : (
        /* Standalone Fill Mode */
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
            {showFocusToggle && (
              <button
                type="button"
                className={`header-icon-btn ${viewMode === 'focus' ? 'header-icon-btn--active' : ''}`}
                onClick={onToggleViewMode}
                title="Focus"
                aria-label="Focus"
                aria-pressed={viewMode === 'focus'}
              >
                <Maximize2 size={15} />
              </button>
            )}

            {showGuidanceToggle && (
              <button
                type="button"
                className={`header-icon-btn ${isAllGuidanceExpanded ? 'header-icon-btn--active' : ''}`}
                onClick={onToggleAllGuidance}
                title="Guidance"
                aria-label="Guidance"
                aria-pressed={isAllGuidanceExpanded}
              >
                <Lightbulb size={15} />
              </button>
            )}

            <button
              type="button"
              className="header-icon-btn"
              onClick={onPrint}
              title="Print"
              aria-label="Print"
            >
              <Printer size={15} />
            </button>

            {canShare && (
              <button
                type="button"
                className={`header-icon-btn ${copiedShareLink ? 'header-icon-btn--active' : ''}`}
                onClick={onShare}
                title={copiedShareLink ? 'Copied' : shareTitle}
                aria-label={copiedShareLink ? 'Copied' : 'Share'}
              >
                {copiedShareLink ? <Check size={15} /> : <Share2 size={15} />}
              </button>
            )}
          </div>

          {showSubmitButton && (
            <>
              <span
                style={{
                  width: '1px',
                  height: '18px',
                  background: 'var(--neutral-border)',
                  margin: '0 0.05rem',
                  flexShrink: 0
                }}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={submitting}
                onClick={onSubmit}
                style={{
                  height: '32px',
                  padding: '0 0.95rem',
                  fontSize: '0.8rem',
                  margin: 0
                }}
              >
                {submitting ? 'Submitting...' : 'Submit'}
              </button>
            </>
          )}
        </div>
      )}
    </header>
  );
};
