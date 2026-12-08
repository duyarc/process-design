import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import type { Submission, FormTemplateISO } from '../types';
import { useAuth } from '../context/AuthContext';
import FormFiller from './FormFiller';
import { CheckCircle2, CheckCircle, AlertTriangle, UserCheck, XCircle } from 'lucide-react';

export interface SubmissionViewerProps {
  formName: string;
  submissionId: string;
  token?: string;
  initialEditMode?: boolean;
  initialTab?: 'form' | 'report';
  isInternalMode?: boolean;
  initialSubmission?: Submission | null;
  onOpenReportBuilder?: (formId: string) => void;
  onBack?: () => void;
}

export const SubmissionViewer: React.FC<SubmissionViewerProps> = ({
  formName,
  submissionId,
  token,
  initialEditMode = false,
  initialTab,
  isInternalMode = false,
  initialSubmission = null,
  onOpenReportBuilder,
  onBack
}) => {
  const navigate = useNavigate();
  const { currentUser, hasPermission } = useAuth();
  const canVerify =
    isInternalMode &&
    (hasPermission('verify_records') ||
      currentUser?.role_id === 'admin' ||
      currentUser?.role_id === 'supervisor');

  const [loading, setLoading] = useState(!initialSubmission);
  const [submission, setSubmission] = useState<Submission | null>(initialSubmission);
  const [bundledFormTemplate, setBundledFormTemplate] = useState<FormTemplateISO | null>(null);
  const [canEdit, setCanEdit] = useState(
    initialSubmission ? !initialSubmission.supervisorSignoff : false
  );
  const [isEditing, setIsEditing] = useState(initialEditMode);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [supervisorName, setSupervisorName] = useState(
    currentUser?.role_id === 'admin' || currentUser?.role_id === 'supervisor'
      ? currentUser.full_name
      : ''
  );
  const [verificationNotes, setVerificationNotes] = useState('');
  const [signingOff, setSigningOff] = useState(false);
  const verificationCardRef = useRef<HTMLDivElement>(null);
  const supervisorInputRef = useRef<HTMLInputElement>(null);

  const fallbackRoute = isInternalMode
    ? '/submissions'
    : `/f/${encodeURIComponent(formName)}`;

  const fetchSubmission = async (isBackground = false) => {
    try {
      if (!isBackground) setLoading(true);
      const res = await fetch(`/api/submissions/view/${encodeURIComponent(submissionId)}`, {
        cache: 'no-store'
      });
      if (res.status === 403 || res.status === 404) {
        navigate(fallbackRoute, { replace: true });
        return;
      }
      if (!res.ok) {
        throw new Error('Failed to load submission');
      }
      const data = await res.json();
      setSubmission(data);
      // Extract bundled form template from response (server now JOINs forms table)
      if (data.formTemplate) {
        setBundledFormTemplate(data.formTemplate as FormTemplateISO);
      }
      setCanEdit(Boolean(data.canEdit));
      if (!data.canEdit && isEditing) {
        setIsEditing(false);
      }
    } catch (err) {
      console.error('Error fetching submission view:', err);
      if (!isBackground) {
        navigate(fallbackRoute, { replace: true });
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSubmission(Boolean(initialSubmission));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submissionId]);

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const handleSignOffSubmit = async (subId: string) => {
    if (!supervisorName.trim()) {
      setToast({ message: 'Please enter supervisor signature name.', type: 'error' });
      return;
    }
    try {
      setSigningOff(true);
      const res = await fetch(`/api/submissions/${encodeURIComponent(subId)}/signoff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signedBy: supervisorName,
          notes: verificationNotes
        })
      });
      if (!res.ok) throw new Error('Failed to verify record');
      const { signoffData } = await res.json();
      setToast({ message: 'Record verified and signed off.', type: 'success' });
      setSubmission(prev => (prev ? { ...prev, supervisorSignoff: signoffData } : null));
      setCanEdit(false);
      setVerificationNotes('');
      try {
        const cachedRaw = sessionStorage.getItem('swr_submissions');
        if (cachedRaw) {
          const parsed = JSON.parse(cachedRaw);
          if (Array.isArray(parsed)) {
            const next = parsed.map((s: any) =>
              s.id === subId ? { ...s, supervisorSignoff: signoffData } : s
            );
            sessionStorage.setItem('swr_submissions', JSON.stringify(next));
          }
        }
      } catch {
        /* ignore quota */
      }
    } catch (err) {
      console.error(err);
      setToast({ message: 'Error verifying record.', type: 'error' });
    } finally {
      setSigningOff(false);
    }
  };

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', background: 'var(--neutral-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ fontSize: '1rem', color: 'var(--text-secondary)' }}>
          Loading submission...
        </div>
      </div>
    );
  }

  if (!submission) {
    return null;
  }

  const effectiveProcessId = submission.processId || 'unlinked';
  // Use form_id from submission when formName is the hardcoded placeholder 'submission'
  const effectiveFormName = (formName === 'submission' && submission.formId)
    ? submission.formId : formName;

  const headerStatusSlot = isInternalMode ? (
    submission.supervisorSignoff ? (
      <button
        type="button"
        onClick={() => verificationCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.3rem',
          height: '28px',
          padding: '0 0.6rem',
          borderRadius: '999px',
          fontSize: '0.75rem',
          fontWeight: 600,
          background: '#f0fdf4',
          color: '#15803d',
          border: '1px solid #bbf7d0',
          cursor: 'pointer',
          whiteSpace: 'nowrap'
        }}
        title="View verification details"
      >
        <CheckCircle2 size={13} />
        <span>Verified</span>
      </button>
    ) : canVerify ? (
      <button
        type="button"
        className="btn btn-primary btn-sm"
        onClick={() => {
          verificationCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setTimeout(() => supervisorInputRef.current?.focus(), 250);
        }}
        style={{
          height: '32px',
          padding: '0 0.85rem',
          fontSize: '0.8rem',
          margin: 0,
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.35rem',
          whiteSpace: 'nowrap'
        }}
      >
        <CheckCircle size={13} />
        <span>Verify</span>
      </button>
    ) : (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.3rem',
          fontSize: '0.76rem',
          fontWeight: 500,
          color: 'var(--text-secondary)',
          whiteSpace: 'nowrap'
        }}
      >
        <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#f59e0b' }} />
        <span>Pending</span>
      </span>
    )
  ) : undefined;

  const verificationFooterSlot =
    isInternalMode && (submission.supervisorSignoff || canVerify) ? (
      <div
        ref={verificationCardRef}
        className="paper-card no-print"
        style={{
          padding: '1.1rem 1.5rem',
          border: '1px solid var(--neutral-border)',
          margin: 0
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', paddingBottom: '0.5rem', borderBottom: '1px solid var(--neutral-border)' }}>
          <h4 style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.5px', margin: 0, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
            <UserCheck size={14} style={{ color: 'var(--primary)' }} />
            <span>Supervisor QMS Verification</span>
          </h4>
          {submission.supervisorSignoff ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', padding: '0.15rem 0.5rem', borderRadius: '12px', fontSize: '0.72rem', fontWeight: 600, background: '#f0fdf4', color: '#15803d', border: '1px solid #bbf7d0' }}>
              <CheckCircle2 size={12} />
              <span>Verified &amp; Sealed</span>
            </span>
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.75rem', fontWeight: 600, color: '#b45309' }}>
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#f59e0b' }} />
              <span>Pending Review</span>
            </span>
          )}
        </div>

        {submission.supervisorSignoff ? (
          <div style={{ fontSize: '0.82rem', color: 'var(--text-primary)', display: 'flex', flexWrap: 'wrap', gap: '0.75rem 1.5rem', alignItems: 'center' }}>
            <div>
              <span style={{ color: 'var(--text-secondary)' }}>Verified by: </span>
              <strong>{submission.supervisorSignoff.signedBy}</strong>
            </div>
            <div>
              <span style={{ color: 'var(--text-secondary)' }}>Date: </span>
              <span>{new Date(submission.supervisorSignoff.signedAt).toLocaleString('en-GB')}</span>
            </div>
            {submission.supervisorSignoff.notes && (
              <div style={{ width: '100%', background: '#f8fafc', padding: '0.45rem 0.75rem', borderRadius: '6px', border: '1px solid var(--neutral-border)', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                <strong>Notes:</strong> {submission.supervisorSignoff.notes}
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 1fr) minmax(220px, 1.5fr) auto', gap: '0.65rem', alignItems: 'end' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
              <label style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Supervisor Signature Name *</label>
              <input
                ref={supervisorInputRef}
                type="text"
                value={supervisorName}
                onChange={(e) => setSupervisorName(e.target.value)}
                placeholder="Enter supervisor name"
                style={{ height: '34px', padding: '0 0.6rem', fontSize: '0.8rem', border: '1px solid var(--neutral-border)', borderRadius: '6px' }}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
              <label style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Review Notes (optional)</label>
              <input
                type="text"
                value={verificationNotes}
                onChange={(e) => setVerificationNotes(e.target.value)}
                placeholder="Review observations..."
                style={{ height: '34px', padding: '0 0.6rem', fontSize: '0.8rem', border: '1px solid var(--neutral-border)', borderRadius: '6px' }}
              />
            </div>
            <button
              type="button"
              disabled={signingOff}
              onClick={() => handleSignOffSubmit(submission.id)}
              className="btn btn-primary btn-sm"
              style={{ height: '34px', padding: '0 1rem', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem', margin: 0, whiteSpace: 'nowrap' }}
            >
              <CheckCircle size={14} />
              <span>{signingOff ? 'Signing off...' : 'Verify & Sign Off'}</span>
            </button>
          </div>
        )}
      </div>
    ) : undefined;

  return (
    <div style={{ width: '100%', margin: '0 auto' }}>
      {/* FormFiller handles the unified 52px sticky studio header & minimalist form canvas */}
      <FormFiller
        processId={effectiveProcessId}
        formName={effectiveFormName}
        initialSubmission={submission}
        editSubmissionId={submission.id}
        editToken={token || submission.accessToken || (submission as any).access_token}
        canEditSubmission={isInternalMode ? !submission.supervisorSignoff : canEdit}
        initialEditMode={initialEditMode}
        initialSubmissionTab={initialTab}
        readOnly={true}
        isPublicGuestMode={!isInternalMode}
        preloadedFormTemplate={bundledFormTemplate || undefined}
        onOpenReportBuilder={isInternalMode ? onOpenReportBuilder : undefined}
        onBack={onBack || (() => navigate(isInternalMode ? '/submissions' : `/f/${encodeURIComponent(effectiveFormName)}`))}
        headerStatusSlot={headerStatusSlot}
        footerSlot={verificationFooterSlot}
        onSubmitSuccess={async () => {
          setToast({ message: 'Submission updated.', type: 'success' });
          await fetchSubmission();
        }}
      />

      {toast && (
        <div style={{ position: 'fixed', bottom: '1.5rem', right: '1.5rem', zIndex: 9999, display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.75rem 1.1rem', background: toast.type === 'success' ? '#065f46' : '#991b1b', color: '#ffffff', borderRadius: '8px', boxShadow: '0 4px 14px rgba(0, 0, 0, 0.25)', fontSize: '0.85rem', fontWeight: 500 }}>
          {toast.type === 'success' ? <CheckCircle size={18} /> : <AlertTriangle size={18} />}
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} style={{ background: 'transparent', border: 'none', color: '#ffffff', cursor: 'pointer', marginLeft: '0.5rem', padding: 0, display: 'flex', alignItems: 'center' }}>
            <XCircle size={16} />
          </button>
        </div>
      )}
    </div>
  );
};

export default SubmissionViewer;
