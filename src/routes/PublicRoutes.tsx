import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import LoginPage from '../components/LoginPage';
import FormFiller from '../components/FormFiller';
import { ModuleLoadingFallback } from './WorkspaceRoutes';
import { buildFormEditPath, buildFormFillPath, buildLoginUrl, sanitizeRedirectPath } from '../utils/routeUtils';

const ProcessReader = lazy(() =>
  import('../components/ProcessReader').then(m => ({ default: m.ProcessReader }))
);
const SubmissionViewer = lazy(() => import('../components/SubmissionViewer'));

/**
 * Handles root `/` redirects and legacy `/?page=fill&processId=...&formName=...` deep links.
 */
export const RootRedirectRoute: React.FC = () => {
  const { currentUser, isDemoSession } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const qPage = searchParams.get('page');
  const qProcessId = searchParams.get('processId');
  const qFormName = searchParams.get('formName');
  const qMode = searchParams.get('mode');

  if (qPage === 'fill' && qProcessId && qFormName) {
    if (qMode === 'public' && !currentUser) {
      return (
        <div className="app-container" style={{ minHeight: '100vh', background: 'var(--neutral-bg)', padding: '2rem 1rem' }}>
          <FormFiller
            processId={qProcessId}
            formName={qFormName}
            onBack={() => navigate('/login')}
            isPublicGuestMode={true}
            isShortLinkFlow={false}
          />
        </div>
      );
    }
    return <Navigate to={buildFormFillPath(qFormName, qProcessId)} replace />;
  }

  return <Navigate to={currentUser ? (isDemoSession ? '/contracts' : '/processes') : '/login'} replace />;
};

/**
 * Public demo link bootstrapper (/demo/:token) opening scoped module access without login.
 */
export const DemoAccessRoute: React.FC = () => {
  const { token: rawToken } = useParams<{ token: string }>();
  const { startDemoSession } = useAuth();
  const navigate = useNavigate();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const linkToken = rawToken ? decodeURIComponent(rawToken).trim() : '';
    if (!linkToken) {
      setErrorMsg('This demo link is unavailable');
      return;
    }
    let active = true;
    startDemoSession(linkToken).then((res) => {
      if (!active) return;
      if (res.ok) {
        navigate(res.homePath || '/contracts', { replace: true });
      } else {
        setErrorMsg(res.error || 'This demo link is unavailable');
      }
    });
    return () => { active = false; };
  }, [rawToken, startDemoSession, navigate]);

  if (errorMsg) {
    return (
      <div
        style={{
          minHeight: '100vh',
          background: 'var(--neutral-bg)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '1.5rem'
        }}
      >
        <div
          className="paper-card"
          style={{
            maxWidth: '380px',
            width: '100%',
            padding: '2rem 1.75rem',
            textAlign: 'center',
            marginBottom: 0
          }}
        >
          <div style={{ fontSize: '0.96rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.9rem' }}>
            {errorMsg}
          </div>
          <Link
            to="/login"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.3rem',
              color: 'var(--primary)',
              fontWeight: 600,
              fontSize: '0.86rem',
              textDecoration: 'none'
            }}
          >
            Sign in →
          </Link>
        </div>
      </div>
    );
  }

  return <ModuleLoadingFallback />;
};

/**
 * Login route redirecting already-authenticated users to their target destination.
 */
export const LoginRoute: React.FC = () => {
  const { currentUser, isDemoSession } = useAuth();
  const [searchParams] = useSearchParams();

  if (currentUser) {
    const defaultPath = isDemoSession ? '/contracts' : '/processes';
    const target = sanitizeRedirectPath(searchParams.get('redirect'), defaultPath);
    return <Navigate to={target} replace />;
  }

  return <LoginPage />;
};

/**
 * Resolves shared process short link `/p/:slug` for both guests and internal users.
 */
export const SharedProcessRoute: React.FC = () => {
  const { slug: rawSlug } = useParams<{ slug: string }>();
  const { currentUser } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [processId, setProcessId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const slug = rawSlug ? decodeURIComponent(rawSlug).trim() : '';
    if (!slug) {
      setErrorMsg('Process not found.');
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setErrorMsg(null);
    const token = localStorage.getItem('token');

    fetch(`/api/processes/resolve/${encodeURIComponent(slug)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    })
      .then(res => {
        if (res.status === 403) {
          throw new Error('RESTRICTED');
        }
        if (!res.ok) {
          throw new Error('NOT_FOUND');
        }
        return res.json();
      })
      .then(data => {
        if (!active) return;
        if (data?.exists && data.process?.id) {
          setProcessId(data.process.id);
        } else {
          setErrorMsg('Process not found.');
        }
      })
      .catch(err => {
        if (!active) return;
        if (err instanceof Error && err.message === 'RESTRICTED') {
          setErrorMsg('RESTRICTED');
        } else {
          setErrorMsg('Process not found.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [rawSlug]);

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--neutral-bg)' }}>
        <div style={{ fontSize: '0.95rem', color: 'var(--text-secondary)' }}>Opening process...</div>
      </div>
    );
  }

  if (errorMsg === 'RESTRICTED') {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--neutral-bg)', padding: '2rem', textAlign: 'center' }}>
        <div style={{ fontSize: '1.2rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.5rem' }}>
          This process is restricted to internal users.
        </div>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', marginBottom: '1.5rem' }}>
          Please sign in with an internal account to view this process.
        </p>
        <Link to={buildLoginUrl(location.pathname, location.search)} className="btn btn-primary" style={{ textDecoration: 'none' }}>
          Sign In
        </Link>
      </div>
    );
  }

  if (errorMsg || !processId) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--neutral-bg)', padding: '2rem', textAlign: 'center' }}>
        <div style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.75rem' }}>
          Process not found
        </div>
        <Link to={currentUser ? '/processes' : '/login'} className="btn btn-primary" style={{ textDecoration: 'none' }}>
          {currentUser ? 'Back to Processes' : 'Sign In'}
        </Link>
      </div>
    );
  }

  return (
    <div className="app-container" style={{ minHeight: '100vh', background: 'var(--neutral-bg)' }}>
      <Suspense fallback={<ModuleLoadingFallback />}>
        <ProcessReader
          processId={processId}
          isSharedView={!currentUser}
          onBack={() => navigate(currentUser ? '/processes' : '/login')}
          onEdit={(id, tab, formName) => {
            if (!currentUser) return;
            if (tab === 'form' && formName) {
              navigate(buildFormEditPath(formName, id));
            } else {
              const qs = tab ? `?tab=${encodeURIComponent(tab)}` : '';
              navigate(`/processes/${encodeURIComponent(id)}/edit${qs}`);
            }
          }}
          onOpenFormFiller={(procId, formName, preloadedTpl) => {
            navigate(buildFormFillPath(formName, procId), {
              state: preloadedTpl ? { preloadedFormTemplate: preloadedTpl } : undefined
            });
          }}
        />
      </Suspense>
    </div>
  );
};

/**
 * Resolves shared form short link `/f/:slug` for public guests and authenticated users.
 */
export const SharedFormRoute: React.FC = () => {
  const { slug: rawSlug } = useParams<{ slug: string }>();
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [resolved, setResolved] = useState<{
    processId: string;
    formName: string;
    formTemplate?: any;
  } | null>(null);
  const [requiresAuth, setRequiresAuth] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const slug = rawSlug ? decodeURIComponent(rawSlug).trim() : '';
    if (!slug) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setRequiresAuth(false);
    setNotFound(false);

    fetch(`/api/forms/resolve/${encodeURIComponent(slug)}`)
      .then(res => {
        if (!res.ok) throw new Error('Form not found');
        return res.json();
      })
      .then(data => {
        if (!active) return;
        if (data?.exists) {
          if ((data.isPublic === false || data.publicPermission === 'internal') && !localStorage.getItem('token')) {
            setRequiresAuth(true);
            return;
          }
          setResolved({
            processId: data.processId,
            formName: data.formName,
            formTemplate: data.formTemplate
          });
        } else {
          setNotFound(true);
        }
      })
      .catch(() => {
        if (active) setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [rawSlug]);

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--neutral-bg)' }}>
        <div style={{ fontSize: '0.95rem', color: 'var(--text-secondary)' }}>Opening form...</div>
      </div>
    );
  }

  if (requiresAuth && !currentUser) {
    return <Navigate to={buildLoginUrl(location.pathname, location.search)} replace />;
  }

  if (notFound || !resolved) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--neutral-bg)', padding: '2rem', textAlign: 'center' }}>
        <div style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.75rem' }}>
          Form not found
        </div>
        <Link to={currentUser ? '/processes' : '/login'} className="btn btn-primary" style={{ textDecoration: 'none' }}>
          {currentUser ? 'Back to Processes' : 'Sign In'}
        </Link>
      </div>
    );
  }

  return (
    <div className="app-container" style={{ minHeight: '100vh', background: 'var(--neutral-bg)', padding: '2rem 1rem' }}>
      <FormFiller
        processId={resolved.processId}
        formName={resolved.formName}
        isPublicGuestMode={!currentUser}
        isShortLinkFlow={true}
        preloadedFormTemplate={resolved.formTemplate}
        onSubmitSuccess={
          currentUser
            ? (subId) => {
                showToast(`Submission recorded (#${subId})`);
                navigate(`/submissions?form=${encodeURIComponent(resolved.formName)}`);
              }
            : undefined
        }
        onBack={() => navigate(currentUser ? '/processes' : '/login')}
      />
    </div>
  );
};

/**
 * Resolves public/shared submission short links `/s/:submissionId`, `/r/:submissionId`,
 * `/f/:slug/s/:submissionId`, and `/f/:slug/r/:submissionId`.
 */
export const PublicSubmissionViewerRoute: React.FC<{
  initialTab: 'form' | 'report';
}> = ({ initialTab }) => {
  const { slug: rawSlug, submissionId: rawSubId } = useParams<{
    slug?: string;
    submissionId: string;
  }>();
  const [searchParams] = useSearchParams();
  const { currentUser } = useAuth();
  const navigate = useNavigate();

  const slug = rawSlug ? decodeURIComponent(rawSlug) : '';
  const submissionId = rawSubId ? decodeURIComponent(rawSubId) : '';
  const mode = searchParams.get('mode');

  return (
    <div className="app-container" style={{ minHeight: '100vh', background: 'var(--neutral-bg)', padding: '2rem 1rem' }}>
      <Suspense fallback={<ModuleLoadingFallback />}>
        <SubmissionViewer
          isInternalMode={false}
          formName={slug || 'submission'}
          submissionId={submissionId}
          initialEditMode={mode === 'edit'}
          initialTab={initialTab}
          onBack={() => {
            if (currentUser) {
              navigate('/submissions');
            } else if (slug) {
              navigate(`/f/${encodeURIComponent(slug)}`);
            } else {
              navigate('/login');
            }
          }}
        />
      </Suspense>
    </div>
  );
};
