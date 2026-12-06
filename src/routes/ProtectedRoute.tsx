import React from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { useAuth, type PermissionKey } from '../context/AuthContext';
import { buildLoginUrl } from '../utils/routeUtils';

/**
 * Route guard enforcing authenticated access, redirecting guests to /login?redirect=...
 */
export const ProtectedRoute: React.FC = () => {
  const { currentUser, isDemoSession, demoModule } = useAuth();
  const location = useLocation();

  if (!currentUser) {
    return <Navigate to={buildLoginUrl(location.pathname, location.search)} replace />;
  }

  if (isDemoSession && demoModule === 'contracts' && !location.pathname.startsWith('/contracts')) {
    return <Navigate to="/contracts" replace />;
  }

  return <Outlet />;
};

interface RequirePermissionProps {
  permission?: PermissionKey;
  anyOf?: PermissionKey[];
  allowAdminOrDesign?: boolean;
  children: React.ReactNode;
}

/**
 * Permission guard for restricted routes such as User Management and Trash.
 */
export const RequirePermission: React.FC<RequirePermissionProps> = ({
  permission,
  anyOf,
  allowAdminOrDesign = false,
  children
}) => {
  const { currentUser, hasPermission, hasAnyPermission } = useAuth();

  const allowed = allowAdminOrDesign
    ? hasPermission('design_document') || hasPermission('design_contracts') || currentUser?.role_id === 'admin'
    : anyOf && anyOf.length > 0
      ? hasAnyPermission(anyOf)
      : permission
        ? hasPermission(permission)
        : true;

  if (!allowed) {
    return (
      <div style={{ padding: '3rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
        <p style={{ marginBottom: '1rem', fontSize: '0.95rem' }}>
          You do not have permission to access this page.
        </p>
        <Link to="/processes" className="btn btn-primary" style={{ textDecoration: 'none' }}>
          Back to Processes
        </Link>
      </div>
    );
  }

  return <>{children}</>;
};
