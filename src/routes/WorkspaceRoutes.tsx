import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import type { ProcessReaderPreloadData, Submission } from '../types';
import { Dashboard } from '../components/Dashboard';
import FormFiller from '../components/FormFiller';
import { useToast } from '../context/ToastContext';
import { RequirePermission } from './ProtectedRoute';
import { buildFormEditPath, buildFormFillPath } from '../utils/routeUtils';
import { extractLinkedWorkSteps } from '../utils/formUtils';
import { invalidateCachedForm, prefetchFormTemplate } from '../utils/formCache';

const FormBuilder = lazy(() => import('../components/FormBuilder'));

const ProcessEditor = lazy(() =>
  import('../components/ProcessEditor').then(m => ({ default: m.ProcessEditor }))
);
const ProcessReader = lazy(() =>
  import('../components/ProcessReader').then(m => ({ default: m.ProcessReader }))
);
const SubmissionViewer = lazy(() => import('../components/SubmissionViewer'));
const UserManagement = lazy(() => import('../components/UserManagement'));
const ReportBuilder = lazy(() => import('../components/ReportBuilder'));
const FormReport = lazy(() => import('../components/FormReport'));
const ContractBuilder = lazy(() => import('../components/contracts/ContractBuilder'));
const ContractFiller = lazy(() => import('../components/contracts/ContractFiller'));

export const ModuleLoadingFallback: React.FC = () => (
  <div
    style={{
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      minHeight: '50vh',
      color: 'var(--text-secondary)',
      fontSize: '0.9rem'
    }}
  >
    <div
      style={{
        display: 'inline-block',
        width: '22px',
        height: '22px',
        border: '2.5px solid var(--neutral-border, #e2e8f0)',
        borderTopColor: 'var(--primary, #0f766e)',
        borderRadius: '50%',
        animation: 'spin 0.8s linear infinite',
        marginRight: '10px'
      }}
    />
    <span>Loading module...</span>
  </div>
);

type DashboardViewMode = 'processes' | 'submissions' | 'contracts' | 'reports' | 'guide' | 'trash';

const VALID_EDITOR_TABS = new Set(['general', 'description', 'workflow', 'form', 'versions']);

function useWorkspaceNavigationHelpers() {
  const navigate = useNavigate();

  const goEditProcess = (
    id: string | null,
    tab?: 'general' | 'description' | 'workflow' | 'form' | 'versions',
    formName?: string | null
  ) => {
    if (tab === 'form' && formName) {
      navigate(buildFormEditPath(formName, id));
      return;
    }
    if (!id) {
      navigate('/processes/new');
      return;
    }
    const qs = tab ? `?tab=${encodeURIComponent(tab)}` : '';
    navigate(`/processes/${encodeURIComponent(id)}/edit${qs}`);
  };

  const goOpenFormFiller = (procId: string, formName: string, preloadedTpl?: any) => {
    navigate(buildFormFillPath(formName, procId), {
      state: preloadedTpl ? { preloadedFormTemplate: preloadedTpl } : undefined
    });
  };

  const goOpenReportBuilder = (formId?: string, reportId?: string) => {
    const qs = formId ? `?formId=${encodeURIComponent(formId)}` : '';
    if (reportId) {
      navigate(`/reports/${encodeURIComponent(reportId)}/edit${qs}`);
    } else {
      navigate(`/reports/new${qs}`);
    }
  };

  const goOpenContractBuilder = (templateId?: string, version?: string) => {
    if (templateId) {
      const qs = version ? `?v=${encodeURIComponent(version)}` : '';
      navigate(`/contracts/templates/${encodeURIComponent(templateId)}${qs}`);
    } else {
      navigate('/contracts/templates/new');
    }
  };

  const goOpenContractFiller = (
    recordId?: string,
    opts?: { templateId?: string; parentRecordId?: string; autoPrint?: boolean }
  ) => {
    if (recordId) {
      const qs = opts?.autoPrint ? '?print=1' : '';
      navigate(`/contracts/records/${encodeURIComponent(recordId)}${qs}`);
    } else {
      const params = new URLSearchParams();
      if (opts?.templateId) params.set('templateId', opts.templateId);
      if (opts?.parentRecordId) params.set('parentRecordId', opts.parentRecordId);
      const qs = params.toString();
      navigate(`/contracts/new${qs ? `?${qs}` : ''}`);
    }
  };

  return {
    goEditProcess,
    goOpenFormFiller,
    goOpenReportBuilder,
    goOpenContractBuilder,
    goOpenContractFiller
  };
}

export const DashboardRoute: React.FC<{
  viewMode: DashboardViewMode;
  contractsSubView?: 'documents' | 'templates' | 'master-data';
}> = ({ viewMode, contractsSubView }) => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { goEditProcess, goOpenFormFiller, goOpenReportBuilder, goOpenContractBuilder, goOpenContractFiller } =
    useWorkspaceNavigationHelpers();

  const initialFormFilter = viewMode === 'submissions' ? searchParams.get('form') : null;

  return (
    <Dashboard
      viewMode={viewMode}
      contractsSubView={contractsSubView}
      onSelectProcess={(id) => navigate(`/processes/${encodeURIComponent(id)}`)}
      onPrintProcess={(id) =>
        navigate(`/processes/${encodeURIComponent(id)}`, { state: { triggerPrint: true } })
      }
      onEditProcess={goEditProcess}
      onViewFormSubmissions={(formName) =>
        navigate(`/submissions?form=${encodeURIComponent(formName)}`)
      }
      onOpenFormFiller={goOpenFormFiller}
      onOpenReportBuilder={goOpenReportBuilder}
      onOpenFormReport={(submissionId) =>
        navigate(`/submissions/${encodeURIComponent(submissionId)}/report`)
      }
      onOpenContractBuilder={goOpenContractBuilder}
      onOpenContractFiller={goOpenContractFiller}
      onNavigateContractsSubView={(sub) =>
        navigate(
          sub === 'templates'
            ? '/contracts/templates'
            : sub === 'master-data'
              ? '/contracts/master-data'
              : '/contracts'
        )
      }
      initialFormFilter={initialFormFilter}
      onClearFormFilter={() => {
        if (searchParams.has('form')) {
          const next = new URLSearchParams(searchParams);
          next.delete('form');
          setSearchParams(next, { replace: true });
        }
      }}
    />
  );
};

export const ProcessReaderRoute: React.FC = () => {
  const { processId } = useParams<{ processId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const {
    goEditProcess,
    goOpenFormFiller,
    goOpenReportBuilder,
    goOpenContractBuilder,
    goOpenContractFiller
  } = useWorkspaceNavigationHelpers();

  const decodedId = processId ? decodeURIComponent(processId) : '';
  const state = location.state as { triggerPrint?: boolean; preloadedProcess?: ProcessReaderPreloadData } | null;

  return (
    <Suspense fallback={<ModuleLoadingFallback />}>
      <ProcessReader
        processId={decodedId}
        onBack={() => navigate('/processes')}
        onEdit={goEditProcess}
        onOpenFormFiller={goOpenFormFiller}
        onOpenReportSubmissions={(linkedFormId) =>
          navigate(linkedFormId ? `/submissions?form=${encodeURIComponent(linkedFormId)}` : '/submissions')
        }
        onEditReport={(reportId, linkedFormId) => goOpenReportBuilder(linkedFormId, reportId)}
        onCreateContract={(templateId) => goOpenContractFiller(undefined, { templateId })}
        onEditContract={(templateId, ver) => goOpenContractBuilder(templateId, ver)}
        onSwitchVersion={(id) => navigate(`/processes/${encodeURIComponent(id)}`, { replace: true })}
        preloadedData={state?.preloadedProcess}
        initialTriggerPrint={Boolean(state?.triggerPrint)}
        onClearPrintForm={() => {
          if (state?.triggerPrint) {
            navigate(location.pathname + location.search, { replace: true, state: null });
          }
        }}
      />
    </Suspense>
  );
};

export const ProcessEditorRoute: React.FC<{
  isNew?: boolean;
  isStandaloneForm?: boolean;
}> = ({ isNew = false, isStandaloneForm = false }) => {
  const { processId: rawProcessId, formId: rawFormId } = useParams<{
    processId?: string;
    formId?: string;
  }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { goOpenReportBuilder, goOpenContractBuilder } = useWorkspaceNavigationHelpers();

  const decodedFormId = rawFormId ? decodeURIComponent(rawFormId) : null;
  const queryProcessId = searchParams.get('processId');

  const resolvedProcessId = isNew
    ? null
    : isStandaloneForm
      ? queryProcessId && queryProcessId !== 'unlinked'
        ? queryProcessId
        : null
      : rawProcessId
        ? decodeURIComponent(rawProcessId)
        : null;

  const rawTab = searchParams.get('tab');
  const initialTab: 'general' | 'description' | 'workflow' | 'form' | 'versions' | undefined =
    isStandaloneForm
      ? 'form'
      : rawTab && VALID_EDITOR_TABS.has(rawTab)
        ? (rawTab as 'general' | 'description' | 'workflow' | 'form' | 'versions')
        : undefined;

  const initialFormToBuild = isStandaloneForm
    ? decodedFormId
    : searchParams.get('form');

  const handleBack = () => {
    if (location.key !== 'default' && window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/processes');
    }
  };

  return (
    <Suspense fallback={<ModuleLoadingFallback />}>
      <ProcessEditor
        processId={resolvedProcessId}
        onCancel={handleBack}
        onSaveSuccess={(savedId) => {
          showToast('Process saved successfully!');
          if (isNew && savedId) {
            navigate(`/processes/${encodeURIComponent(savedId)}/edit`, {
              replace: true,
              state: { bypassUnsavedGuard: true }
            });
          }
        }}
        onOpenDraft={(draftId) => {
          navigate(`/processes/${encodeURIComponent(draftId)}/edit`, {
            replace: true,
            state: { bypassUnsavedGuard: true }
          });
        }}
        onPreview={(id, preload) => {
          navigate(`/processes/${encodeURIComponent(id)}`, {
            state: { bypassUnsavedGuard: true, preloadedProcess: preload }
          });
        }}
        onOpenReportBuilder={(reportId, linkedFormId) => goOpenReportBuilder(linkedFormId, reportId)}
        onOpenContractBuilder={(templateId, ver) => goOpenContractBuilder(templateId, ver)}
        initialTab={initialTab}
        initialFormToBuild={initialFormToBuild}
        exitOnCloseForm={isStandaloneForm}
      />
    </Suspense>
  );
};

export const FormBuilderRoute: React.FC = () => {
  const { formId: rawFormId } = useParams<{ formId: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();

  const decodedFormId = rawFormId ? decodeURIComponent(rawFormId) : '';
  const queryProcessId = searchParams.get('processId');
  const rawLinkedProcessId = queryProcessId && queryProcessId !== 'unlinked' ? queryProcessId : undefined;

  const [currentFormId, setCurrentFormId] = useState(decodedFormId);
  const [unlinked, setUnlinked] = useState(false);
  const [sessionKey, setSessionKey] = useState(0);
  const renamedTargetRef = useRef<string | null>(null);
  const [procContext, setProcContext] = useState<{
    id: string;
    title?: string;
    steps?: any[];
    workflowFormsData?: Record<string, any>;
  } | null>(() => {
    if (!rawLinkedProcessId) return null;
    try {
      const rawProcs = sessionStorage.getItem('swr_processes');
      if (rawProcs) {
        const parsed = JSON.parse(rawProcs);
        if (Array.isArray(parsed)) {
          const hit = parsed.find((p: any) => p.id === rawLinkedProcessId);
          if (hit) return { id: hit.id, title: hit.title, steps: hit.steps, workflowFormsData: hit.workflowFormsData };
        }
      }
    } catch {
      // Ignore storage read errors
    }
    return null;
  });

  useEffect(() => {
    if (decodedFormId && decodedFormId !== currentFormId) {
      if (renamedTargetRef.current === decodedFormId) {
        renamedTargetRef.current = null;
        setCurrentFormId(decodedFormId);
      } else {
        setCurrentFormId(decodedFormId);
        setUnlinked(false);
        setSessionKey(k => k + 1);
      }
    }
  }, [decodedFormId, currentFormId]);

  useEffect(() => {
    if (!decodedFormId) return;
    // Start fetching form detail immediately in parallel with FormBuilder chunk load
    void prefetchFormTemplate(decodedFormId);
  }, [decodedFormId]);

  useEffect(() => {
    let active = true;
    if (!rawLinkedProcessId || unlinked) {
      if (!rawLinkedProcessId) setProcContext(null);
      return;
    }
    fetch(`/api/processes/${encodeURIComponent(rawLinkedProcessId)}?fields=form-context`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (active && data) setProcContext(data);
      })
      .catch(err => console.warn('Could not load linked process context:', err));
    return () => { active = false; };
  }, [rawLinkedProcessId, unlinked]);

  const activeLinkedProcessId = !unlinked ? rawLinkedProcessId : undefined;
  const linkedSteps = activeLinkedProcessId && procContext?.steps
    ? extractLinkedWorkSteps(procContext.steps, currentFormId)
    : [];

  return (
    <Suspense fallback={<ModuleLoadingFallback />}>
      <FormBuilder
        key={sessionKey}
        formName={currentFormId}
        linkedProcessId={activeLinkedProcessId}
        linkedProcessTitle={procContext?.title}
        linkedWorkSteps={linkedSteps}
        isPersistedInDb={true}
        onSave={(savedFormData) => {
          const nextFormId = savedFormData?.formId;
          if (nextFormId && nextFormId !== currentFormId) {
            invalidateCachedForm(currentFormId);
            renamedTargetRef.current = nextFormId;
            setCurrentFormId(nextFormId);
            navigate(buildFormEditPath(nextFormId, activeLinkedProcessId || null), {
              replace: true,
              state: { bypassUnsavedGuard: true }
            });
          }
        }}
        onUnlinkFromProcess={activeLinkedProcessId ? async () => {
          try {
            const res = await fetch(`/api/processes/${encodeURIComponent(activeLinkedProcessId)}/unlink-form`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ formId: currentFormId })
            });
            if (!res.ok) return false;
            setUnlinked(true);
            navigate(buildFormEditPath(currentFormId, null), {
              replace: true,
              state: { bypassUnsavedGuard: true }
            });
            return true;
          } catch {
            return false;
          }
        } : undefined}
        onFormDeleted={async (deletedFormId, opts) => {
          invalidateCachedForm(deletedFormId);
          if (opts?.unsaved && activeLinkedProcessId) {
            await fetch(`/api/processes/${encodeURIComponent(activeLinkedProcessId)}/unlink-form`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ formId: deletedFormId })
            }).catch(() => {});
          }
        }}
        onOpenLinkedProcess={activeLinkedProcessId ? () => {
          navigate(`/processes/${encodeURIComponent(activeLinkedProcessId)}/edit`, {
            replace: true,
            state: { bypassUnsavedGuard: true }
          });
        } : undefined}
        onClose={() => {
          if (location.key !== 'default' && window.history.length > 1) {
            navigate(-1);
          } else {
            navigate('/processes');
          }
        }}
      />
    </Suspense>
  );
};

export const FormFillerRoute: React.FC = () => {
  const { formId: rawFormId } = useParams<{ formId: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { goOpenReportBuilder } = useWorkspaceNavigationHelpers();

  const formId = rawFormId ? decodeURIComponent(rawFormId) : '';
  const processId = searchParams.get('processId') || 'unlinked';
  const state = location.state as {
    preloadedFormTemplate?: any;
    copyFromSubmission?: Submission;
    returnTo?: string;
  } | null;

  return (
    <FormFiller
      processId={processId}
      formName={formId}
      preloadedFormTemplate={state?.preloadedFormTemplate}
      initialSubmission={state?.copyFromSubmission}
      onOpenReportBuilder={goOpenReportBuilder}
      onSubmitSuccess={(subId) => {
        showToast(`Submission recorded (#${subId})`);
        navigate(`/submissions?form=${encodeURIComponent(formId)}`);
      }}
      onBack={() => {
        if (state?.returnTo) {
          navigate(state.returnTo);
        } else if (location.key !== 'default' && window.history.length > 1) {
          navigate(-1);
        } else {
          navigate('/processes');
        }
      }}
    />
  );
};

export const InternalSubmissionViewerRoute: React.FC = () => {
  const { submissionId: rawSubId } = useParams<{ submissionId: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { goOpenReportBuilder } = useWorkspaceNavigationHelpers();

  const submissionId = rawSubId ? decodeURIComponent(rawSubId) : '';
  const formName = searchParams.get('form') || 'submission';
  const mode = searchParams.get('mode');
  const state = location.state as { initialSubmission?: Submission } | null;

  return (
    <Suspense fallback={<ModuleLoadingFallback />}>
      <SubmissionViewer
        isInternalMode={true}
        formName={formName}
        submissionId={submissionId}
        initialSubmission={state?.initialSubmission}
        initialEditMode={mode === 'edit'}
        onOpenReportBuilder={goOpenReportBuilder}
        onBack={() => {
          if (location.key !== 'default' && window.history.length > 1) {
            navigate(-1);
          } else {
            navigate('/submissions');
          }
        }}
      />
    </Suspense>
  );
};

export const FormReportRoute: React.FC = () => {
  const { submissionId: rawSubId } = useParams<{ submissionId: string }>();
  const location = useLocation();
  const navigate = useNavigate();

  const submissionId = rawSubId ? decodeURIComponent(rawSubId) : '';

  return (
    <Suspense fallback={<ModuleLoadingFallback />}>
      <FormReport
        submissionId={submissionId}
        onClose={() => {
          if (location.key !== 'default' && window.history.length > 1) {
            navigate(-1);
          } else {
            navigate('/submissions');
          }
        }}
        onOpenBuilder={(formId) =>
          navigate(`/reports/new?formId=${encodeURIComponent(formId)}`)
        }
      />
    </Suspense>
  );
};

export const ContractBuilderRoute: React.FC = () => {
  const { templateId: rawTemplateId } = useParams<{ templateId?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const templateId = rawTemplateId ? decodeURIComponent(rawTemplateId) : undefined;
  const versionParam = searchParams.get('v') || undefined;
  const parentTemplateIdParam = searchParams.get('parentTemplateId') || undefined;

  return (
    <Suspense fallback={<ModuleLoadingFallback />}>
      <ContractBuilder
        initialTemplateId={templateId}
        initialVersion={versionParam}
        initialParentTemplateId={parentTemplateIdParam}
        onSave={(saved) => {
          showToast(`Template ${saved.templateId} (${saved.version}) saved.`);
          if (saved.templateId !== templateId || saved.version !== versionParam) {
            navigate(
              `/contracts/templates/${encodeURIComponent(saved.templateId)}?v=${encodeURIComponent(saved.version)}`,
              { replace: true, state: { bypassUnsavedGuard: true } }
            );
          }
        }}
        onLocationSync={(tid, ver) => {
          if (tid !== templateId || ver !== versionParam) {
            navigate(
              `/contracts/templates/${encodeURIComponent(tid)}?v=${encodeURIComponent(ver)}`,
              { replace: true, state: { bypassUnsavedGuard: true } }
            );
          }
        }}
        onCreateChildTemplate={(rootTemplateId) => {
          navigate(
            `/contracts/templates/new?parentTemplateId=${encodeURIComponent(rootTemplateId)}`,
            { state: { bypassUnsavedGuard: true } }
          );
        }}
        onClose={() => {
          navigate('/contracts/templates', { state: { bypassUnsavedGuard: true } });
        }}
      />
    </Suspense>
  );
};

export const ContractFillerRoute: React.FC = () => {
  const { recordId: rawRecordId } = useParams<{ recordId?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const recordId = rawRecordId ? decodeURIComponent(rawRecordId) : undefined;
  const templateId = searchParams.get('templateId') || undefined;
  const parentRecordId = searchParams.get('parentRecordId') || undefined;
  const autoPrint = searchParams.get('print') === '1';

  return (
    <Suspense fallback={<ModuleLoadingFallback />}>
      <ContractFiller
        recordId={recordId}
        initialTemplateId={templateId}
        initialParentRecordId={parentRecordId}
        autoPrint={autoPrint}
        onClose={() => {
          navigate('/contracts', { state: { bypassUnsavedGuard: true } });
        }}
        onCreateChildContract={(childTemplateId, targetParentRecordId) => {
          navigate(
            `/contracts/new?templateId=${encodeURIComponent(childTemplateId)}&parentRecordId=${encodeURIComponent(targetParentRecordId)}`,
            { state: { bypassUnsavedGuard: true } }
          );
        }}
        onNavigateRecord={(nextId, replace) => {
          navigate(`/contracts/records/${encodeURIComponent(nextId)}`, {
            replace: Boolean(replace),
            state: { bypassUnsavedGuard: true }
          });
        }}
      />
    </Suspense>
  );
};

export const ReportBuilderRoute: React.FC = () => {
  const { reportId: rawReportId } = useParams<{ reportId?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const reportId = rawReportId ? decodeURIComponent(rawReportId) : undefined;
  const formId = searchParams.get('formId') || undefined;

  return (
    <Suspense fallback={<ModuleLoadingFallback />}>
      <ReportBuilder
        initialReportId={reportId}
        initialFormId={formId}
        onSave={(saved) => {
          showToast(`Report template ${saved.reportId} (${saved.version}) saved.`);
          if (saved.reportId !== reportId) {
            const qs = saved.linkedFormId
              ? `?formId=${encodeURIComponent(saved.linkedFormId)}`
              : '';
            navigate(`/reports/${encodeURIComponent(saved.reportId)}/edit${qs}`, {
              replace: true,
              state: { bypassUnsavedGuard: true }
            });
          }
        }}
        onClose={() => {
          navigate('/reports', { state: { bypassUnsavedGuard: true } });
        }}
      />
    </Suspense>
  );
};

export const UserManagementRoute: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <RequirePermission permission="manage_users">
      <Suspense fallback={<ModuleLoadingFallback />}>
        <UserManagement
          onBack={() => {
            if (location.key !== 'default' && window.history.length > 1) {
              navigate(-1);
            } else {
              navigate('/processes');
            }
          }}
        />
      </Suspense>
    </RequirePermission>
  );
};

export const NotFoundPage: React.FC = () => (
  <div
    style={{
      minHeight: '70vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '2rem'
    }}
  >
    <div
      className="paper-card"
      style={{
        maxWidth: '420px',
        width: '100%',
        textAlign: 'center',
        padding: '2rem 1.75rem',
        background: 'var(--surface, #fff)',
        border: '1px solid var(--neutral-border)'
      }}
    >
      <div
        style={{
          fontSize: '0.8rem',
          fontWeight: 600,
          color: 'var(--text-muted)',
          letterSpacing: '0.06em',
          marginBottom: '0.4rem'
        }}
      >
        404
      </div>
      <h2
        style={{
          margin: '0 0 0.5rem 0',
          fontSize: '1.15rem',
          fontWeight: 600,
          color: 'var(--text-primary)'
        }}
      >
        Page not found
      </h2>
      <p
        style={{
          margin: '0 0 1.25rem 0',
          fontSize: '0.88rem',
          color: 'var(--text-secondary)'
        }}
      >
        The page you requested does not exist or has moved.
      </p>
      <Link to="/processes" className="btn btn-primary" style={{ textDecoration: 'none' }}>
        Back to Processes
      </Link>
    </div>
  </div>
);
