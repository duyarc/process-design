import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { getAuthHeaders } from '../utils/authHeaders';

// ─────────────────────────────────────────────────────────────
// PERMISSION KEYS - All available permissions in the system
// ─────────────────────────────────────────────────────────────
export type PermissionKey =
  // Document Design branch (applies to both Process & Form)
  | 'view_document'      // View & Print diagrams, forms
  | 'design_document'    // Create / Edit DRAFT documents
  | 'version_document'   // Publish (DRAFT → ACTIVE), create revision, delete
  // Form Run branch
  | 'fill_form'          // Submit a new form record
  | 'view_records'       // View & Print submitted records
  | 'verify_records'     // Review, feedback & sign-off records
  // Contracts branch
  | 'view_contracts'     // View, Print & Download contract documents
  | 'create_contract'    // Create & edit DRAFT contracts (+ inline Master Data add)
  | 'issue_contract'     // Issue (atomic numbering + snapshot) & Void contracts
  | 'design_contracts'   // Author contract templates & manage Master Data
  // User Management branch
  | 'manage_users'       // Create / edit user accounts
  | 'delete_users';      // Permanently delete user accounts (Admin only)

// ─────────────────────────────────────────────────────────────
// ROLE DEFINITIONS
// ─────────────────────────────────────────────────────────────
export type RoleId = 'admin' | 'supervisor' | 'operator';

export interface Role {
  id: RoleId;
  name: string;            // Display name
  description: string;
}

export const ROLES: Role[] = [
  { id: 'admin',      name: 'Admin',          description: 'Toàn quyền hệ thống' },
  { id: 'supervisor', name: 'Manager',        description: 'Thiết kế tài liệu, duyệt form, cấp tài khoản Operator' },
  { id: 'operator',   name: 'Operator',       description: 'Xem tài liệu, điền form, xem bản ghi của mình' },
];

// ─────────────────────────────────────────────────────────────
// ROLE PERMISSIONS MATRIX (dynamic - can be modified at runtime)
// Each key maps a RoleId to the set of PermissionKeys it holds.
// ─────────────────────────────────────────────────────────────
export type RolePermissionsMatrix = Record<RoleId, Set<PermissionKey>>;

const DEFAULT_ROLE_PERMISSIONS: RolePermissionsMatrix = {
  admin: new Set<PermissionKey>([
    'view_document',
    'design_document',
    'version_document',
    'fill_form',
    'view_records',
    'verify_records',
    'view_contracts',
    'create_contract',
    'issue_contract',
    'design_contracts',
    'manage_users',
    'delete_users',
  ]),
  supervisor: new Set<PermissionKey>([
    'view_document',
    'design_document',
    'version_document',
    'fill_form',
    'view_records',
    'verify_records',
    'view_contracts',
    'create_contract',
    'issue_contract',
    'design_contracts',
    'manage_users',   // Limited: can only create/edit Operator accounts
  ]),
  operator: new Set<PermissionKey>([
    'view_document',
    'fill_form',
    'view_records',
    'view_contracts',
    'create_contract',
    'issue_contract',
  ]),
};

export const DEMO_MODULE_PERMISSIONS: Record<string, PermissionKey[]> = {
  contracts: ['design_contracts', 'create_contract', 'issue_contract', 'view_contracts'],
};

// ─────────────────────────────────────────────────────────────
// USER MODEL
// ─────────────────────────────────────────────────────────────
export interface User {
  id: string;
  email?: string;          // Email for Google Login
  username: string;       // Login credential
  password: string;       // Stored plain text for mock; hash in production
  full_name: string;      // Ho ten
  title: string;          // Chuc vu
  role_id: RoleId;
  status: 'active' | 'inactive';
}


// ─────────────────────────────────────────────────────────────
// AUTH CONTEXT TYPES
// ─────────────────────────────────────────────────────────────
interface AuthContextType {
  currentUser: User | null;
  isDemoSession: boolean;
  demoModule: string | null;
  users: User[];
  rolePermissions: RolePermissionsMatrix;

  /** Attempt login; returns error message string on failure, null on success */
  login: (username: string, password: string) => Promise<string | null>;
  register: (email: string, full_name: string, password: string) => Promise<string | null>;
  loginWithGoogle: (idToken: string) => Promise<string | null>;
  startDemoSession: (linkToken: string) => Promise<{ ok: boolean; homePath?: string; error?: string }>;
  logout: () => void;

  /** Check if currentUser holds a specific permission */
  hasPermission: (key: PermissionKey) => boolean;

  /** Check if currentUser holds any of the supplied permissions */
  hasAnyPermission: (keys: PermissionKey[]) => boolean;

  /** Update the full user list (used by UserManagement component) */
  setUsers: React.Dispatch<React.SetStateAction<User[]>>;

  /** Update the role-permissions matrix (used by the Role Matrix UI) */
  setRolePermissions: React.Dispatch<React.SetStateAction<RolePermissionsMatrix>>;

  /** Persist updated role-permissions matrix to the backend */
  saveRolePermissions: (nextMatrix: RolePermissionsMatrix) => Promise<boolean>;
}

// ─────────────────────────────────────────────────────────────
// CONTEXT SETUP
// ─────────────────────────────────────────────────────────────
const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isDemoSession, setIsDemoSession] = useState<boolean>(() => {
    try {
      return Boolean(sessionStorage.getItem('demo_jwt_token') && sessionStorage.getItem('demo_currentUser'));
    } catch {
      return false;
    }
  });
  const [demoModule, setDemoModule] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('demo_module_key');
    } catch {
      return null;
    }
  });
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    try {
      if (sessionStorage.getItem('demo_jwt_token')) {
        const demoSaved = sessionStorage.getItem('demo_currentUser');
        if (demoSaved) return JSON.parse(demoSaved);
      }
    } catch {
      // ignore sessionStorage error
    }
    const saved = localStorage.getItem('currentUser');
    return saved ? JSON.parse(saved) : null;
  });
  const [users, setUsers] = useState<User[]>([]);
  const [rolePermissions, setRolePermissions] = useState<RolePermissionsMatrix>(DEFAULT_ROLE_PERMISSIONS);

  const hydrateMatrixFromServer = useCallback((raw: Record<string, string[]> | null | undefined): RolePermissionsMatrix => {
    const next: RolePermissionsMatrix = {
      admin: new Set(DEFAULT_ROLE_PERMISSIONS.admin),
      supervisor: new Set(DEFAULT_ROLE_PERMISSIONS.supervisor),
      operator: new Set(DEFAULT_ROLE_PERMISSIONS.operator),
    };
    if (!raw || typeof raw !== 'object') return next;
    (['admin', 'supervisor', 'operator'] as RoleId[]).forEach((rid) => {
      if (rid === 'admin') return;
      if (Array.isArray(raw[rid])) {
        next[rid] = new Set(raw[rid] as PermissionKey[]);
      }
    });
    return next;
  }, []);

  const clearDemoStorage = useCallback(() => {
    try {
      sessionStorage.removeItem('demo_jwt_token');
      sessionStorage.removeItem('demo_currentUser');
      sessionStorage.removeItem('demo_module_key');
    } catch {
      // ignore
    }
    setIsDemoSession(false);
    setDemoModule(null);
  }, []);

  // Load persisted role permissions matrix from backend
  useEffect(() => {
    let active = true;
    const loadPermissions = async () => {
      try {
        const res = await fetch('/api/role-permissions', { headers: getAuthHeaders() });
        if (res.status === 401 && isDemoSession && active) {
          clearDemoStorage();
          setCurrentUser(null);
          return;
        }
        if (!res.ok) return;
        const data = await res.json();
        if (active && data && typeof data === 'object') {
          setRolePermissions(hydrateMatrixFromServer(data));
        }
      } catch {
        // Fallback silently to defaults
      }
    };
    loadPermissions();
    return () => { active = false; };
  }, [currentUser, isDemoSession, hydrateMatrixFromServer, clearDemoStorage]);

  // Auto-logout when backend rejects an expired, forged, or deactivated JWT
  useEffect(() => {
    const handleSessionExpired = () => {
      try {
        if (sessionStorage.getItem('demo_jwt_token')) {
          clearDemoStorage();
          setCurrentUser(null);
          return;
        }
        localStorage.removeItem('jwt_token');
        localStorage.removeItem('currentUser');
      } catch {
        // ignore storage errors
      }
      setCurrentUser(null);
    };
    window.addEventListener('auth:session-expired', handleSessionExpired);
    return () => window.removeEventListener('auth:session-expired', handleSessionExpired);
  }, [clearDemoStorage]);

  // Fetch users when logged in as real admin or supervisor
  useEffect(() => {
    if (isDemoSession) {
      setUsers([]);
      return;
    }
    const fetchUsers = async () => {
      const token = localStorage.getItem('jwt_token');
      if (!token) return;
      try {
        const res = await fetch('/api/users', {
          headers: {
            'Authorization': `Bearer ${token}`
          }
        });
        if (res.ok) {
          const data = await res.json();
          setUsers(data);
        }
      } catch (err) {
        console.error('Error fetching users:', err);
      }
    };

    if (currentUser && (currentUser.role_id === 'admin' || currentUser.role_id === 'supervisor')) {
      fetchUsers();
    } else {
      setUsers([]);
    }
  }, [currentUser, isDemoSession]);

  const login = async (username: string, password: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json();
      if (!res.ok) {
        return data.error || 'Tên đăng nhập hoặc mật khẩu không đúng.';
      }
      clearDemoStorage();
      localStorage.setItem('jwt_token', data.token);
      localStorage.setItem('currentUser', JSON.stringify(data.user));
      setCurrentUser(data.user);
      return null; // success
    } catch (err) {
      console.error('Login error:', err);
      return 'Không thể kết nối đến máy chủ.';
    }
  };

  const loginWithGoogle = async (idToken: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      });
      const data = await res.json();
      if (!res.ok) {
        return data.error || 'Đăng nhập Google thất bại.';
      }
      clearDemoStorage();
      localStorage.setItem('jwt_token', data.token);
      localStorage.setItem('currentUser', JSON.stringify(data.user));
      setCurrentUser(data.user);
      return null; // success
    } catch (err) {
      console.error('Google login error:', err);
      return 'Không thể kết nối đến máy chủ để xác thực Google.';
    }
  };

  const register = async (email: string, full_name: string, password: string): Promise<string | null> => {
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, full_name, password })
      });
      const data = await res.json();
      if (!res.ok) {
        return data.error || 'Tạo tài khoản thất bại.';
      }
      clearDemoStorage();
      localStorage.setItem('jwt_token', data.token);
      localStorage.setItem('currentUser', JSON.stringify(data.user));
      setCurrentUser(data.user);
      return null; // success
    } catch (err) {
      console.error('Registration error:', err);
      return 'Không thể kết nối đến máy chủ để tạo tài khoản.';
    }
  };

  const startDemoSession = useCallback(async (
    linkToken: string
  ): Promise<{ ok: boolean; homePath?: string; error?: string }> => {
    try {
      const res = await fetch('/api/auth/demo-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: linkToken })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.token || !data?.user) {
        clearDemoStorage();
        return { ok: false, error: 'This demo link is unavailable' };
      }
      sessionStorage.setItem('demo_jwt_token', data.token);
      sessionStorage.setItem('demo_currentUser', JSON.stringify(data.user));
      sessionStorage.setItem('demo_module_key', data.moduleKey || 'contracts');
      setIsDemoSession(true);
      setDemoModule(data.moduleKey || 'contracts');
      setCurrentUser(data.user);
      return { ok: true, homePath: data.homePath || '/contracts' };
    } catch {
      clearDemoStorage();
      return { ok: false, error: 'Unable to open demo link' };
    }
  }, [clearDemoStorage]);

  const logout = () => {
    if (isDemoSession) {
      clearDemoStorage();
      setCurrentUser(null);
      return;
    }
    localStorage.removeItem('jwt_token');
    localStorage.removeItem('currentUser');
    setCurrentUser(null);
  };

  const hasPermission = (key: PermissionKey): boolean => {
    if (!currentUser) return false;
    if (isDemoSession && demoModule) {
      const allowed = DEMO_MODULE_PERMISSIONS[demoModule] || [];
      if (!allowed.includes(key)) return false;
    }
    return rolePermissions[currentUser.role_id]?.has(key) ?? false;
  };

  const hasAnyPermission = (keys: PermissionKey[]): boolean => {
    if (!currentUser) return false;
    return keys.some((k) => hasPermission(k));
  };

  const saveRolePermissions = async (nextMatrix: RolePermissionsMatrix): Promise<boolean> => {
    try {
      const bodyPayload: Record<string, PermissionKey[]> = {
        admin: Array.from(nextMatrix.admin || []),
        supervisor: Array.from(nextMatrix.supervisor || []),
        operator: Array.from(nextMatrix.operator || []),
      };
      const res = await fetch('/api/role-permissions', {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(bodyPayload),
      });
      if (!res.ok) return false;
      const saved = await res.json().catch(() => null);
      if (saved && typeof saved === 'object') {
        setRolePermissions(hydrateMatrixFromServer(saved));
      }
      return true;
    } catch {
      return false;
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        isDemoSession,
        demoModule,
        users,
        rolePermissions,
        login,
        register,
        loginWithGoogle,
        startDemoSession,
        logout,
        hasPermission,
        hasAnyPermission,
        setUsers,
        setRolePermissions,
        saveRolePermissions,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
