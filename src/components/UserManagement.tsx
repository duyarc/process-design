import React, { useState, useEffect } from 'react';
import {
  useAuth,
  ROLES,
} from '../context/AuthContext';
import type {
  User,
  RoleId,
  PermissionKey,
  RolePermissionsMatrix,
} from '../context/AuthContext';
import {
  Plus,
  X,
  ArrowLeft,
  Check,
  Minus,
  Copy,
  RefreshCw,
  Loader2,
} from 'lucide-react';
import ConfirmModal from './common/ConfirmModal';
import DashboardToolbar from './common/DashboardToolbar';
import StickyTableAddRow from './common/StickyTableAddRow';
import { useToast } from '../context/ToastContext';
import { normalizeSearchText } from '../utils/searchUtils';
import { useSettings } from '../context/SettingsContext';
import { formatDateBySetting, VALID_SYSTEM_DATE_FORMATS, type SystemDateFormat } from '../utils/dateFormatUtils';
import { getAuthHeaders } from '../utils/authHeaders';

// ─────────────────────────────────────────────────────────────
// PERMISSION LABELS (chronological lifecycle order per module)
// ─────────────────────────────────────────────────────────────
interface PermissionRowDef {
  key: PermissionKey;
  group: string;
  label: string;
  detail?: string;
  requires?: PermissionKey[];
}

const PERMISSION_ROWS: PermissionRowDef[] = [
  { key: 'design_document',  group: 'Processes & Forms', label: 'Design drafts',       detail: 'Create & edit',              requires: ['view_document'] },
  { key: 'version_document', group: 'Processes & Forms', label: 'Publish & version',   detail: 'Release, revise, delete',    requires: ['view_document'] },
  { key: 'view_document',    group: 'Processes & Forms', label: 'View & print' },
  { key: 'fill_form',        group: 'Submissions',       label: 'Fill & submit' },
  { key: 'verify_records',   group: 'Submissions',       label: 'Verify & sign off',   requires: ['view_records'] },
  { key: 'view_records',     group: 'Submissions',       label: 'View & print' },
  { key: 'design_contracts', group: 'Contracts',         label: 'Design',              detail: 'Templates & master data',    requires: ['view_contracts'] },
  { key: 'create_contract',  group: 'Contracts',         label: 'Create drafts',       detail: '+ inline master record',     requires: ['view_contracts'] },
  { key: 'issue_contract',   group: 'Contracts',         label: 'Issue & void',        requires: ['view_contracts'] },
  { key: 'view_contracts',   group: 'Contracts',         label: 'View, print & download' },
  { key: 'manage_users',     group: 'Administration',    label: 'Manage users',        detail: 'Create & edit accounts' },
  { key: 'delete_users',     group: 'Administration',    label: 'Delete users',        detail: 'Permanently remove accounts', requires: ['manage_users'] },
];

function cloneRoleMatrix(matrix: RolePermissionsMatrix): RolePermissionsMatrix {
  return {
    admin: new Set(matrix.admin),
    supervisor: new Set(matrix.supervisor),
    operator: new Set(matrix.operator),
  };
}

interface DemoLinkSetting {
  moduleKey: string;
  roleId: RoleId;
  enabled: boolean;
  token: string;
  epoch: number;
  updatedAt?: string | null;
}

const DEMO_MODULES: Array<{
  key: string;
  label: string;
  roles: Array<{ roleId: RoleId; label: string }>;
  permissions: Array<{ key: PermissionKey; label: string }>;
}> = [
  {
    key: 'contracts',
    label: 'Contracts',
    roles: [
      { roleId: 'supervisor', label: 'Manager' },
      { roleId: 'operator', label: 'Operator' },
    ],
    permissions: [
      { key: 'design_contracts', label: 'Design' },
      { key: 'create_contract', label: 'Create' },
      { key: 'issue_contract', label: 'Issue' },
      { key: 'view_contracts', label: 'View' },
    ],
  },
];

// ─────────────────────────────────────────────────────────────
// BLANK USER TEMPLATE
// ─────────────────────────────────────────────────────────────
const blankUser = (): Omit<User, 'id'> => ({
  email: '',
  username: '',
  password: '',
  full_name: '',
  title: '',
  role_id: 'operator',
  status: 'active',
});

// ─────────────────────────────────────────────────────────────
// MAIN COMPONENT
// ─────────────────────────────────────────────────────────────
interface Props {
  onBack: () => void;
}

const UserManagement: React.FC<Props> = ({ onBack }) => {
  const { currentUser, users, setUsers, rolePermissions, saveRolePermissions, hasPermission } = useAuth();
  const { showToast } = useToast();
  const {
    dateFormat,
    standardizeContractFooter,
    updating: savingSettings,
    updateDateFormat,
    updateStandardizeContractFooter
  } = useSettings();

  const [activeTab, setActiveTab] = useState<'users' | 'roles' | 'demo' | 'general'>('users');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | RoleId>('ALL');
  const [statusFilter, setStatusFilter] = useState<'active' | 'inactive' | 'ALL'>('active');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [formData, setFormData] = useState<Omit<User, 'id'>>(blankUser());
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);
  const [deletingUser, setDeletingUser] = useState(false);
  const [draftPermissions, setDraftPermissions] = useState<RolePermissionsMatrix>(() =>
    cloneRoleMatrix(rolePermissions)
  );
  const [savingPermissions, setSavingPermissions] = useState(false);

  useEffect(() => {
    setDraftPermissions(cloneRoleMatrix(rolePermissions));
  }, [rolePermissions]);

  // ── Determine what roles this user can create / edit ──────
  const isAdmin = currentUser?.role_id === 'admin';
  const canDeleteUsers = isAdmin || hasPermission('delete_users');
  const allowedRoles: RoleId[] = isAdmin ? ['admin', 'supervisor', 'operator'] : ['operator'];

  // ── Admin Demo Links state ────────────────────────────────
  const [demoLinks, setDemoLinks] = useState<DemoLinkSetting[]>([]);
  const [loadingDemoLinks, setLoadingDemoLinks] = useState(false);
  const [togglingDemoKey, setTogglingDemoKey] = useState<string | null>(null);
  const [copiedDemoKey, setCopiedDemoKey] = useState<string | null>(null);
  const [rotateTarget, setRotateTarget] = useState<{ moduleKey: string; roleId: RoleId; roleLabel: string } | null>(null);
  const [rotatingDemo, setRotatingDemo] = useState(false);

  // ── Cloudflare R2 Storage Quota & GC state (Admin Only) ──
  const [storageQuota, setStorageQuota] = useState<{
    totalSize: number;
    quotaLimit: number;
    percentage: string;
    isConfigured: boolean;
  } | null>(null);
  const [isGcModalOpen, setIsGcModalOpen] = useState(false);
  const [isGcScanning, setIsGcScanning] = useState(false);
  const [isGcCleaning, setIsGcCleaning] = useState(false);
  const [gcScanResult, setGcScanResult] = useState<{
    orphanedFiles: Array<{ key: string; name: string; size: number }>;
    totalCount: number;
    totalSize: number;
  } | null>(null);
  const [gcNotice, setGcNotice] = useState<string | null>(null);

  const fetchStorageQuota = async () => {
    try {
      const res = await fetch('/api/storage/quota-status');
      if (res.ok) {
        const data = await res.json();
        setStorageQuota(data);
      }
    } catch (err) {
      console.error('Failed to load storage quota:', err);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      fetchStorageQuota();
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin || activeTab !== 'demo') return;
    let active = true;
    const loadDemoLinks = async () => {
      try {
        setLoadingDemoLinks(true);
        const res = await fetch('/api/admin/demo-links', { headers: getAuthHeaders() });
        if (!res.ok) return;
        const data: DemoLinkSetting[] = await res.json();
        if (active && Array.isArray(data)) {
          setDemoLinks(data);
        }
      } catch {
        // ignore network error
      } finally {
        if (active) setLoadingDemoLinks(false);
      }
    };
    loadDemoLinks();
    return () => { active = false; };
  }, [isAdmin, activeTab]);

  const handleToggleDemoLink = async (moduleKey: string, roleId: RoleId, nextEnabled: boolean) => {
    const key = `${moduleKey}::${roleId}`;
    try {
      setTogglingDemoKey(key);
      const res = await fetch('/api/admin/demo-links', {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ moduleKey, roleId, enabled: nextEnabled })
      });
      const updated = await res.json().catch(() => null);
      if (!res.ok || !updated) {
        showToast('Failed to update demo link');
        return;
      }
      setDemoLinks(prev => prev.map(r => (r.moduleKey === moduleKey && r.roleId === roleId ? updated : r)));
      showToast(nextEnabled ? 'Demo link enabled' : 'Demo link disabled');
    } catch {
      showToast('Failed to update demo link');
    } finally {
      setTogglingDemoKey(null);
    }
  };

  const handleConfirmRotateDemoLink = async () => {
    if (!rotateTarget) return;
    try {
      setRotatingDemo(true);
      const res = await fetch('/api/admin/demo-links/rotate', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ moduleKey: rotateTarget.moduleKey, roleId: rotateTarget.roleId })
      });
      const updated = await res.json().catch(() => null);
      if (!res.ok || !updated) {
        showToast('Failed to rotate demo link');
        return;
      }
      setDemoLinks(prev =>
        prev.map(r => (r.moduleKey === rotateTarget.moduleKey && r.roleId === rotateTarget.roleId ? updated : r))
      );
      setRotateTarget(null);
      showToast('Demo link rotated');
    } catch {
      showToast('Failed to rotate demo link');
    } finally {
      setRotatingDemo(false);
    }
  };

  const handleOpenGcModal = async () => {
    setIsGcModalOpen(true);
    setIsGcScanning(true);
    setGcNotice(null);
    setGcScanResult(null);
    try {
      const res = await fetch('/api/storage/orphaned-media');
      if (res.ok) {
        const data = await res.json();
        setGcScanResult(data);
      } else {
        setGcNotice('Unable to scan cloud storage. Please try again later.');
      }
    } catch {
      setGcNotice('Connection error while scanning cloud storage.');
    } finally {
      setIsGcScanning(false);
    }
  };

  const handleConfirmCleanup = async () => {
    setIsGcCleaning(true);
    try {
      const res = await fetch('/api/storage/cleanup-orphaned', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        const freedMB = ((data.freedBytes || 0) / (1024 * 1024)).toFixed(2);
        setGcNotice(`Removed ${data.deletedCount} orphaned image(s) (${freedMB} MB) from Cloudflare R2.`);
        setGcScanResult(null);
        await fetchStorageQuota();
      } else {
        setGcNotice('Failed to clean up orphaned images.');
      }
    } catch {
      setGcNotice('Connection error while cleaning up orphaned images.');
    } finally {
      setIsGcCleaning(false);
    }
  };

  // ── Filtered user list ────────────────────────────────────
  const normalizedQuery = normalizeSearchText(search);
  const matchesRoleAndQuery = (u: User): boolean => {
    if (roleFilter !== 'ALL' && u.role_id !== roleFilter) return false;
    if (!normalizedQuery) return true;
    return (
      normalizeSearchText(u.full_name).includes(normalizedQuery) ||
      normalizeSearchText(u.username).includes(normalizedQuery) ||
      normalizeSearchText(u.title || '').includes(normalizedQuery) ||
      normalizeSearchText(u.email || '').includes(normalizedQuery)
    );
  };
  const filteredUsers = users.filter((u) => {
    if (statusFilter === 'active' && u.status !== 'active') return false;
    if (statusFilter === 'inactive' && u.status === 'active') return false;
    return matchesRoleAndQuery(u);
  });
  const hiddenInactiveMatches =
    statusFilter === 'active'
      ? users.filter((u) => u.status !== 'active' && matchesRoleAndQuery(u)).length
      : 0;

  // ── Drawer helpers ────────────────────────────────────────
  const openAdd = () => {
    setEditingUser(null);
    setFormData(blankUser());
    setFormError(null);
    setDrawerOpen(true);
  };

  const openEdit = (user: User) => {
    // Supervisors can only edit Operators
    if (!isAdmin && user.role_id !== 'operator') return;
    setEditingUser(user);
    setFormData({ ...user });
    setFormError(null);
    setDrawerOpen(true);
  };

  const closeDrawer = () => setDrawerOpen(false);

  // ── Save user (add or edit) ───────────────────────────────
  const handleSave = async () => {
    if (!formData.full_name?.trim()) { setFormError('Full name is required.'); return; }
    if (!formData.email?.trim()) { setFormError('Email is required.'); return; }
    if (!formData.username?.trim()) { setFormError('Username is required.'); return; }
    if (!editingUser && !formData.password?.trim()) { setFormError('Password is required.'); return; }

    // Duplicate username check (excluding self when editing)
    const dupCheck = users.find(
      (u) => u.username === formData.username?.trim() && u.id !== editingUser?.id
    );
    if (dupCheck) { setFormError('Username already exists.'); return; }

    // Duplicate email check (excluding self when editing)
    const dupEmailCheck = users.find(
      (u) => u.email === formData.email?.trim() && u.id !== editingUser?.id
    );
    if (dupEmailCheck) { setFormError('Email is already in use.'); return; }

    const token = localStorage.getItem('jwt_token');
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          id: editingUser?.id,
          email: formData.email.trim(),
          username: formData.username.trim(),
          password: formData.password?.trim() || null,
          full_name: formData.full_name.trim(),
          title: formData.title?.trim() || null,
          role_id: formData.role_id,
          status: formData.status
        })
      });

      if (!res.ok) {
        const data = await res.json();
        setFormError(data.error || 'Failed to save user.');
        return;
      }

      const savedUser = await res.json();

      if (editingUser) {
        setUsers((prev) => prev.map((u) => u.id === editingUser.id ? savedUser : u));
        if (editingUser.status === 'active' && savedUser.status !== 'active' && statusFilter === 'active') {
          showToast('User set to inactive');
        }
      } else {
        setUsers((prev) => [...prev, savedUser]);
      }
      closeDrawer();
    } catch (err) {
      setFormError('Unable to connect to server.');
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteTarget || !canDeleteUsers || deleteTarget.id === currentUser?.id) return;
    try {
      setDeletingUser(true);
      const res = await fetch(`/api/users/${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(data?.error || 'Failed to delete user', 'error');
        return;
      }
      setUsers((prev) => prev.filter((u) => u.id !== deleteTarget.id));
      if (editingUser?.id === deleteTarget.id) {
        closeDrawer();
      }
      setDeleteTarget(null);
      showToast('User deleted');
    } catch {
      showToast('Failed to delete user', 'error');
    } finally {
      setDeletingUser(false);
    }
  };

  // ── Staged permission matrix controls ─────────────────────
  const roleActiveCounts: Record<RoleId, number> = {
    admin: users.filter((u) => u.role_id === 'admin' && u.status === 'active').length,
    supervisor: users.filter((u) => u.role_id === 'supervisor' && u.status === 'active').length,
    operator: users.filter((u) => u.role_id === 'operator' && u.status === 'active').length,
  };

  const editableRoles: RoleId[] = ['supervisor', 'operator'];
  const pendingPermChanges = editableRoles.reduce((count, roleId) => {
    const savedSet = rolePermissions[roleId];
    const draftSet = draftPermissions[roleId];
    return (
      count +
      PERMISSION_ROWS.filter((row) => savedSet?.has(row.key) !== draftSet?.has(row.key)).length
    );
  }, 0);

  const togglePermission = (roleId: RoleId, key: PermissionKey) => {
    if (!isAdmin || roleId === 'admin') return;
    setDraftPermissions((prev) => {
      const updated = new Set(prev[roleId]);
      if (updated.has(key)) {
        updated.delete(key);
        PERMISSION_ROWS.forEach((row) => {
          if (row.requires?.includes(key)) {
            updated.delete(row.key);
          }
        });
      } else {
        updated.add(key);
        const targetRow = PERMISSION_ROWS.find((row) => row.key === key);
        targetRow?.requires?.forEach((reqKey) => updated.add(reqKey));
      }
      return { ...prev, [roleId]: updated };
    });
  };

  const toggleGroupPermissions = (roleId: RoleId, groupRows: PermissionRowDef[]) => {
    if (!isAdmin || roleId === 'admin') return;
    setDraftPermissions((prev) => {
      const updated = new Set(prev[roleId]);
      const allChecked = groupRows.every((row) => updated.has(row.key));
      if (allChecked) {
        groupRows.forEach((row) => {
          updated.delete(row.key);
          PERMISSION_ROWS.forEach((dep) => {
            if (dep.requires?.includes(row.key)) {
              updated.delete(dep.key);
            }
          });
        });
      } else {
        groupRows.forEach((row) => {
          updated.add(row.key);
          row.requires?.forEach((reqKey) => updated.add(reqKey));
        });
      }
      return { ...prev, [roleId]: updated };
    });
  };

  const handleDiscardPermissions = () => {
    setDraftPermissions(cloneRoleMatrix(rolePermissions));
  };

  const handleSavePermissions = async () => {
    if (!isAdmin || pendingPermChanges === 0) return;
    try {
      setSavingPermissions(true);
      const saved = await saveRolePermissions(draftPermissions);
      if (saved) {
        showToast('Permissions saved');
      } else {
        showToast('Failed to save permissions', 'error');
      }
    } finally {
      setSavingPermissions(false);
    }
  };

  // ── Group permission rows by group label ──────────────────
  const permGroups = PERMISSION_ROWS.reduce<Record<string, typeof PERMISSION_ROWS>>((acc, row) => {
    if (!acc[row.group]) acc[row.group] = [];
    acc[row.group].push(row);
    return acc;
  }, {});

  const underlineTabStyle = (active: boolean): React.CSSProperties => ({
    background: 'transparent',
    border: 'none',
    borderBottom: active ? '2px solid var(--text-primary)' : '2px solid transparent',
    borderRadius: 0,
    padding: '0.45rem 0.55rem',
    fontSize: '0.83rem',
    fontWeight: active ? 600 : 500,
    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
    cursor: 'pointer',
    margin: 0,
    whiteSpace: 'nowrap',
  });

  const hasExplicitSearchOrRole = Boolean(search.trim() || roleFilter !== 'ALL');
  const hasUserFilter = users.length > 0 && Boolean(hasExplicitSearchOrRole || statusFilter !== 'ALL');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 'calc(100vh - 145px)' }}>
      <div style={{ flex: 1 }}>
        <DashboardToolbar
          bare
          hideSearch={activeTab !== 'users'}
          searchPlacement="right"
          searchQuery={search}
          onSearchChange={setSearch}
          filterGroups={
            activeTab === 'users'
              ? [
                  {
                    key: 'role',
                    label: 'Role',
                    value: roleFilter,
                    allValue: 'ALL',
                    allLabel: 'All roles',
                    defaultValue: 'ALL',
                    ariaLabel: 'Filter by role',
                    options: ROLES.map((r) => ({ value: r.id, label: r.name })),
                    onChange: (val) => setRoleFilter(val as 'ALL' | RoleId),
                  },
                  {
                    key: 'status',
                    label: 'Status',
                    value: statusFilter,
                    allValue: 'ALL',
                    allLabel: 'All statuses',
                    ariaLabel: 'Filter by status',
                    options: [
                      { value: 'active', label: 'Active' },
                      { value: 'inactive', label: 'Inactive' },
                    ],
                    onChange: (val) => setStatusFilter(val as 'active' | 'inactive' | 'ALL'),
                  },
                ]
              : undefined
          }
          leading={
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="header-icon-btn"
                onClick={onBack}
                title="Back"
                aria-label="Back"
              >
                <ArrowLeft size={16} />
              </button>
              <div style={{ width: '1px', height: '18px', background: 'var(--neutral-border)', flexShrink: 0 }} />
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.15rem' }} role="tablist" aria-label="Settings sections">
                {[
                  { id: 'users' as const, label: 'Users' },
                  { id: 'roles' as const, label: 'Roles' },
                  ...(isAdmin
                    ? [
                        { id: 'demo' as const, label: 'Demo Links' },
                        { id: 'general' as const, label: 'General' },
                      ]
                    : []),
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    style={underlineTabStyle(activeTab === tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          }
          actions={
            activeTab === 'users' ? (
              <button
                id="btn-add-user"
                type="button"
                className="toolbar-create-btn toolbar-create-btn--accent"
                title="New"
                aria-label="New"
                onClick={openAdd}
              >
                <Plus size={16} strokeWidth={2} />
              </button>
            ) : undefined
          }
        />

        {/* ── TAB: USERS ── */}
        {activeTab === 'users' && (
          <div
            className="paper-card"
            style={{
              padding: 0,
              overflow: 'clip',
              borderRadius: '8px',
              border: '1px solid var(--neutral-border)',
              marginBottom: 0,
            }}
          >
            {filteredUsers.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '4rem 1.5rem' }}>
                {users.length === 0 ? (
                  <>
                    <div style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '0.75rem' }}>
                      No users yet
                    </div>
                    <button
                      type="button"
                      className="empty-state-action-link"
                      onClick={openAdd}
                    >
                      <Plus size={14} />
                      <span>New</span>
                    </button>
                  </>
                ) : !hasExplicitSearchOrRole && statusFilter === 'active' && hiddenInactiveMatches > 0 ? (
                  <>
                    <div style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '0.75rem' }}>
                      No active users
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setStatusFilter('ALL')}
                      style={{ margin: 0 }}
                    >
                      {`Show all (${hiddenInactiveMatches})`}
                    </button>
                  </>
                ) : (
                  <>
                    <div style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '0.75rem' }}>
                      No matching users
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                      {hasUserFilter && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setSearch('');
                            setRoleFilter('ALL');
                            setStatusFilter('ALL');
                          }}
                          style={{ margin: 0 }}
                        >
                          Clear
                        </button>
                      )}
                      {statusFilter === 'active' && hiddenInactiveMatches > 0 && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setStatusFilter('ALL')}
                          style={{ margin: 0 }}
                        >
                          {`Show inactive (${hiddenInactiveMatches})`}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--neutral-border)', background: '#fafbfc', color: 'var(--text-secondary)', fontSize: '0.78rem' }}>
                        <th style={{ padding: '0.6rem 0.75rem 0.6rem 1rem', textAlign: 'left', fontWeight: 600, width: '32%' }}>Name</th>
                        <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '26%' }}>Title</th>
                        <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '20%' }}>Username</th>
                        <th style={{ padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: 600, width: '14%' }}>Role</th>
                        <th style={{ padding: '0.6rem 1rem 0.6rem 0.75rem', textAlign: 'right', fontWeight: 600, width: '8%' }} aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {filteredUsers.map((user, idx) => {
                        const canEdit = isAdmin || user.role_id === 'operator';
                        const isInactive = user.status !== 'active';
                        const roleName = ROLES.find((r) => r.id === user.role_id)?.name ?? user.role_id;
                        const roleWeight = user.role_id === 'admin' ? 600 : user.role_id === 'supervisor' ? 500 : 400;
                        const roleColor =
                          user.role_id === 'admin'
                            ? 'var(--text-primary)'
                            : user.role_id === 'supervisor'
                              ? 'var(--text-secondary)'
                              : 'var(--text-muted)';

                        return (
                          <tr
                            key={user.id}
                            className="dashboard-tree-row process-hover-row"
                            onClick={() => canEdit && openEdit(user)}
                            style={{
                              borderBottom: idx === filteredUsers.length - 1 ? 'none' : '1px solid var(--neutral-border)',
                              cursor: canEdit ? 'pointer' : 'default',
                              opacity: isInactive ? 0.58 : 1,
                            }}
                          >
                            <td style={{ padding: '0.75rem 0.75rem 0.75rem 1rem', verticalAlign: 'middle' }}>
                              <span style={{ fontWeight: 600, fontSize: '0.9rem', letterSpacing: '-0.01em', color: 'var(--text-primary)' }}>
                                {user.full_name}
                              </span>
                              {isInactive && (
                                <span style={{ fontSize: '0.75rem', fontWeight: 400, color: 'var(--text-muted)', marginLeft: '0.45rem' }}>
                                  · Inactive
                                </span>
                              )}
                            </td>
                            <td style={{ padding: '0.75rem 0.75rem', verticalAlign: 'middle', color: user.title ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
                              {user.title || '—'}
                            </td>
                            <td style={{ padding: '0.75rem 0.75rem', verticalAlign: 'middle', fontFamily: 'monospace', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                              {user.username}
                            </td>
                            <td style={{ padding: '0.75rem 0.75rem', verticalAlign: 'middle', fontSize: '0.83rem', fontWeight: roleWeight, color: roleColor }}>
                              {roleName}
                            </td>
                            <td style={{ padding: '0.6rem 1rem 0.6rem 0.75rem', textAlign: 'right', verticalAlign: 'middle' }} onClick={(e) => e.stopPropagation()}>
                              {canEdit && (
                                <button
                                  type="button"
                                  className="process-hover-reveal"
                                  onClick={() => openEdit(user)}
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    color: 'var(--text-secondary)',
                                    fontSize: '0.78rem',
                                    fontWeight: 500,
                                    padding: '0.22rem 0.45rem',
                                    borderRadius: '5px',
                                    cursor: 'pointer',
                                    margin: 0,
                                  }}
                                  onMouseEnter={(e) => {
                                    e.currentTarget.style.background = '#f1f5f9';
                                    e.currentTarget.style.color = 'var(--text-primary)';
                                  }}
                                  onMouseLeave={(e) => {
                                    e.currentTarget.style.background = 'transparent';
                                    e.currentTarget.style.color = 'var(--text-secondary)';
                                  }}
                                >
                                  Edit
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <StickyTableAddRow onClick={openAdd} />
              </>
            )}
          </div>
        )}

        {/* ── TAB: ROLE MATRIX ── */}
        {activeTab === 'roles' && (
          <div>
            {!isAdmin && (
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '0.6rem' }}>
                View only — Admin permission required to edit.
              </div>
            )}
            <div
              className="paper-card"
              style={{
                padding: 0,
                overflow: 'clip',
                borderRadius: '8px',
                border: '1px solid var(--neutral-border)',
                marginBottom: 0,
              }}
            >
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--neutral-border)', background: '#fafbfc', color: 'var(--text-secondary)', fontSize: '0.78rem' }}>
                      <th style={{ padding: '0.6rem 0.75rem 0.6rem 1rem', textAlign: 'left', fontWeight: 600 }}>
                        Permission
                      </th>
                      {ROLES.map((role) => (
                        <th
                          key={role.id}
                          style={{ padding: '0.6rem 0.75rem', textAlign: 'center', fontWeight: 600, width: '130px', whiteSpace: 'nowrap' }}
                          title={`${roleActiveCounts[role.id]} active user(s)`}
                        >
                          <span>{role.name}</span>
                          <span
                            style={{
                              color: 'var(--text-muted)',
                              fontWeight: 400,
                              marginLeft: '0.3rem',
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            · {roleActiveCounts[role.id]}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(permGroups).map(([groupName, rows]) => (
                      <React.Fragment key={groupName}>
                        <tr style={{ background: '#fafbfc' }}>
                          <td
                            style={{
                              padding: '0.52rem 0.75rem 0.52rem 1rem',
                              borderTop: '1px solid var(--neutral-border)',
                              fontSize: '0.74rem',
                              fontWeight: 600,
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {groupName}
                          </td>
                          {ROLES.map((role) => {
                            if (role.id === 'admin') {
                              return (
                                <td
                                  key={role.id}
                                  style={{
                                    padding: '0.52rem 0.75rem',
                                    borderTop: '1px solid var(--neutral-border)',
                                    textAlign: 'center',
                                    verticalAlign: 'middle',
                                  }}
                                >
                                  <span
                                    title="Admin always has full access"
                                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', opacity: 0.6 }}
                                  >
                                    <Check size={14} strokeWidth={2.5} />
                                  </span>
                                </td>
                              );
                            }
                            const checkedCount = rows.filter((r) => draftPermissions[role.id]?.has(r.key)).length;
                            const allChecked = checkedCount === rows.length;
                            const someChecked = checkedCount > 0 && !allChecked;
                            return (
                              <td
                                key={role.id}
                                style={{
                                  padding: '0.52rem 0.75rem',
                                  borderTop: '1px solid var(--neutral-border)',
                                  textAlign: 'center',
                                  verticalAlign: 'middle',
                                }}
                              >
                                <button
                                  type="button"
                                  role="checkbox"
                                  onClick={() => toggleGroupPermissions(role.id, rows)}
                                  disabled={!isAdmin}
                                  aria-label={`${role.name}: ${groupName}`}
                                  aria-checked={allChecked ? true : someChecked ? 'mixed' : false}
                                  title={
                                    isAdmin
                                      ? allChecked
                                        ? `Revoke all ${groupName}`
                                        : `Grant all ${groupName}`
                                      : 'Admin only'
                                  }
                                  style={{
                                    width: '20px',
                                    height: '20px',
                                    borderRadius: '5px',
                                    border: allChecked
                                      ? 'none'
                                      : someChecked
                                        ? '1.5px solid var(--primary)'
                                        : '1.5px solid #cbd5e1',
                                    background: allChecked
                                      ? 'var(--primary)'
                                      : someChecked
                                        ? 'rgba(16, 163, 163, 0.14)'
                                        : 'transparent',
                                    cursor: isAdmin ? 'pointer' : 'default',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    transition: 'all 0.12s ease',
                                    margin: 0,
                                    padding: 0,
                                  }}
                                >
                                  {allChecked && <Check size={12} color="#fff" strokeWidth={3} />}
                                  {someChecked && <Minus size={12} color="var(--primary)" strokeWidth={3} />}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                        {rows.map((row) => (
                          <tr
                            key={row.key}
                            className="dashboard-tree-row"
                            style={{ borderTop: '1px solid var(--neutral-border)' }}
                          >
                            <td style={{ padding: '0.68rem 0.75rem 0.68rem 1.75rem' }}>
                              <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                                {row.label}
                              </span>
                              {row.detail && (
                                <span style={{ color: 'var(--text-muted)', fontSize: '0.78rem', marginLeft: '0.4rem' }}>
                                  · {row.detail}
                                </span>
                              )}
                            </td>
                            {ROLES.map((role) => {
                              if (role.id === 'admin') {
                                return (
                                  <td
                                    key={role.id}
                                    style={{ padding: '0.68rem 0.75rem', textAlign: 'center', verticalAlign: 'middle' }}
                                  >
                                    <span
                                      title="Admin always has full access"
                                      style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', opacity: 0.6 }}
                                    >
                                      <Check size={14} strokeWidth={2.5} />
                                    </span>
                                  </td>
                                );
                              }
                              const hasIt = draftPermissions[role.id]?.has(row.key) ?? false;
                              const isModified = (rolePermissions[role.id]?.has(row.key) ?? false) !== hasIt;
                              return (
                                <td
                                  key={role.id}
                                  style={{
                                    padding: '0.68rem 0.75rem',
                                    textAlign: 'center',
                                    verticalAlign: 'middle',
                                    background: isModified ? 'rgba(16, 163, 163, 0.06)' : undefined,
                                    transition: 'background-color 0.12s ease',
                                  }}
                                >
                                  <button
                                    type="button"
                                    onClick={() => togglePermission(role.id, row.key)}
                                    disabled={!isAdmin}
                                    aria-label={`${role.name}: ${row.label}`}
                                    aria-pressed={hasIt}
                                    title={isAdmin ? (hasIt ? 'Revoke permission' : 'Grant permission') : 'Admin only'}
                                    style={{
                                      width: '20px',
                                      height: '20px',
                                      borderRadius: '5px',
                                      border: hasIt ? 'none' : '1.5px solid #cbd5e1',
                                      background: hasIt ? 'var(--primary)' : 'transparent',
                                      cursor: isAdmin ? 'pointer' : 'default',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      transition: 'all 0.12s ease',
                                      margin: 0,
                                      padding: 0,
                                    }}
                                  >
                                    {hasIt && <Check size={12} color="#fff" strokeWidth={3} />}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              {isAdmin && pendingPermChanges > 0 && (
                <div
                  style={{
                    position: 'sticky',
                    bottom: 0,
                    zIndex: 10,
                    background: '#fafbfc',
                    borderTop: '1px solid var(--neutral-border)',
                    padding: '0.7rem 1rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.75rem',
                  }}
                >
                  <span style={{ fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                    {pendingPermChanges} unsaved {pendingPermChanges === 1 ? 'change' : 'changes'}
                  </span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      disabled={savingPermissions}
                      onClick={handleDiscardPermissions}
                      style={{ margin: 0 }}
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={savingPermissions}
                      onClick={handleSavePermissions}
                      style={{ margin: 0 }}
                    >
                      {savingPermissions ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── TAB: DEMO LINKS (ADMIN ONLY, EXTENSIBLE PER MODULE) ── */}
        {activeTab === 'demo' && isAdmin && (
          <div
            className="paper-card"
            style={{
              padding: 0,
              overflow: 'hidden',
              borderRadius: '8px',
              border: '1px solid var(--neutral-border)',
              marginBottom: 0,
            }}
          >
            {loadingDemoLinks && demoLinks.length === 0 ? (
              <div style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.86rem' }}>
                Loading demo links...
              </div>
            ) : (
              DEMO_MODULES.map((mod, mIdx) => (
                <div
                  key={mod.key}
                  style={{ borderTop: mIdx === 0 ? 'none' : '1px solid var(--neutral-border)' }}
                >
                  <div
                    style={{
                      padding: '0.5rem 1.15rem',
                      background: '#fafbfc',
                      borderBottom: '1px solid var(--neutral-border)',
                      fontSize: '0.74rem',
                      fontWeight: 600,
                      color: 'var(--text-muted)',
                    }}
                  >
                    {mod.label}
                  </div>
                  {mod.roles.map((rSpec, rIdx) => {
                    const row = demoLinks.find((d) => d.moduleKey === mod.key && d.roleId === rSpec.roleId);
                    const enabled = Boolean(row?.enabled);
                    const permSummary =
                      mod.permissions
                        .filter((p) => rolePermissions[rSpec.roleId]?.has(p.key))
                        .map((p) => p.label)
                        .join(' · ') || 'No permissions';
                    const rowKey = `${mod.key}::${rSpec.roleId}`;
                    const busy = togglingDemoKey === rowKey;
                    const demoUrl = row?.token ? `${window.location.origin}/demo/${row.token}` : '';

                    return (
                      <div
                        key={rSpec.roleId}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '1rem',
                          padding: '0.9rem 1.15rem',
                          background: '#ffffff',
                          borderTop: rIdx === 0 ? 'none' : '1px solid var(--neutral-border)',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ minWidth: '180px' }}>
                          <div style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                            {rSpec.label}
                          </div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                            {permSummary}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                          {enabled && demoUrl && (
                            <>
                              <span
                                title={demoUrl}
                                style={{
                                  fontFamily: 'monospace',
                                  fontSize: '0.76rem',
                                  color: 'var(--text-secondary)',
                                  background: 'var(--neutral-bg)',
                                  border: '1px solid var(--neutral-border)',
                                  borderRadius: '6px',
                                  padding: '0.28rem 0.55rem',
                                  maxWidth: '300px',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {demoUrl}
                              </span>

                              <button
                                type="button"
                                className="header-icon-btn"
                                title="Copy"
                                aria-label="Copy"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(demoUrl);
                                    setCopiedDemoKey(rowKey);
                                    showToast('Copied demo link');
                                    setTimeout(() => setCopiedDemoKey((prev) => (prev === rowKey ? null : prev)), 1500);
                                  } catch {
                                    showToast('Failed to copy link');
                                  }
                                }}
                              >
                                {copiedDemoKey === rowKey ? <Check size={14} style={{ color: 'var(--primary)' }} /> : <Copy size={14} />}
                              </button>

                              <button
                                type="button"
                                className="header-icon-btn"
                                title="Rotate"
                                aria-label="Rotate"
                                onClick={() => setRotateTarget({ moduleKey: mod.key, roleId: rSpec.roleId, roleLabel: rSpec.label })}
                              >
                                <RefreshCw size={14} />
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            aria-label={`Toggle ${rSpec.label} demo link`}
                            disabled={busy || !row}
                            onClick={() => {
                              void handleToggleDemoLink(mod.key, rSpec.roleId, !enabled);
                            }}
                            style={{
                              width: '38px',
                              height: '22px',
                              borderRadius: '999px',
                              border: 'none',
                              padding: '2px',
                              background: enabled ? 'var(--primary)' : '#cbd5e1',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: enabled ? 'flex-end' : 'flex-start',
                              cursor: busy || !row ? 'not-allowed' : 'pointer',
                              transition: 'background-color 0.15s ease',
                              marginLeft: '0.25rem',
                            }}
                          >
                            <span
                              style={{
                                width: '18px',
                                height: '18px',
                                borderRadius: '50%',
                                background: '#ffffff',
                                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.2)',
                              }}
                            />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        )}

        {/* ── TAB: GENERAL (ADMIN ONLY) ── */}
        {activeTab === 'general' && isAdmin && (
          <div
            className="paper-card"
            style={{
              padding: 0,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              borderRadius: '8px',
              border: '1px solid var(--neutral-border)',
              marginBottom: 0,
            }}
          >
            <div
              style={{
                padding: '1rem 1.25rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '1rem',
              }}
            >
              <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                Date format
              </span>
              <select
                aria-label="Date format"
                disabled={savingSettings}
                value={dateFormat}
                onChange={async (e) => {
                  const next = e.target.value as SystemDateFormat;
                  try {
                    await updateDateFormat(next);
                    showToast(`Date format set to ${next}`);
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Failed to update date format');
                  }
                }}
                style={{
                  width: 'auto',
                  minWidth: '220px',
                  fontSize: '0.84rem',
                  padding: '0.42rem 0.65rem',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {VALID_SYSTEM_DATE_FORMATS.map((fmt) => (
                  <option key={fmt} value={fmt}>
                    {fmt} · {formatDateBySetting(new Date(), fmt)}
                  </option>
                ))}
              </select>
            </div>

            <div
              style={{
                padding: '1rem 1.25rem',
                borderTop: '1px solid var(--neutral-border)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '1rem',
              }}
            >
              <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                Standardize Word footer
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={standardizeContractFooter}
                aria-label="Standardize Word footer"
                disabled={savingSettings}
                onClick={async () => {
                  const next = !standardizeContractFooter;
                  try {
                    await updateStandardizeContractFooter(next);
                    showToast(next ? 'Standardized Word footer enabled' : 'Standardized Word footer disabled');
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'Failed to update footer setting');
                  }
                }}
                style={{
                  width: '38px',
                  height: '22px',
                  borderRadius: '999px',
                  border: 'none',
                  padding: '2px',
                  background: standardizeContractFooter ? 'var(--primary)' : '#cbd5e1',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: standardizeContractFooter ? 'flex-end' : 'flex-start',
                  cursor: savingSettings ? 'not-allowed' : 'pointer',
                  transition: 'background-color 0.15s ease',
                  opacity: savingSettings ? 0.65 : 1,
                }}
              >
                <span
                  style={{
                    width: '18px',
                    height: '18px',
                    borderRadius: '50%',
                    background: '#ffffff',
                    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.2)',
                  }}
                />
              </button>
            </div>

            {storageQuota && storageQuota.isConfigured && (
              <div
                style={{
                  padding: '1rem 1.25rem',
                  borderTop: '1px solid var(--neutral-border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '1rem',
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                  Storage
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.82rem', fontVariantNumeric: 'tabular-nums', color: 'var(--text-secondary)' }}>
                    <strong style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                      {(storageQuota.totalSize / (1024 * 1024)).toFixed(1)} MB
                    </strong>
                    {' / '}
                    {(storageQuota.quotaLimit / (1024 * 1024 * 1024)).toFixed(0)} GB{' '}
                    <span style={{ color: 'var(--text-muted)' }}>({storageQuota.percentage}%)</span>
                  </span>
                  <div
                    style={{
                      width: '64px',
                      height: '5px',
                      background: '#e2e8f0',
                      borderRadius: '999px',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.min(100, parseFloat(storageQuota.percentage))}%`,
                        height: '100%',
                        background: parseFloat(storageQuota.percentage) > 80 ? 'var(--danger, #ef4444)' : 'var(--primary)',
                        borderRadius: '999px',
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleOpenGcModal}
                    disabled={isGcScanning || isGcCleaning}
                    className="btn btn-sm btn-secondary"
                    style={{ margin: 0, fontSize: '0.78rem', padding: '0.32rem 0.7rem' }}
                    title="Scan and remove orphaned Cloudflare R2 media"
                  >
                    Cleanup
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── SIDE DRAWER ── */}
      {drawerOpen && (
        <>
          {/* Backdrop */}
          <div
            onClick={closeDrawer}
            style={{
              position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)',
              zIndex: 40, backdropFilter: 'blur(2px)',
            }}
          />
          {/* Drawer panel */}
          <div style={{
            position: 'fixed', top: 0, right: 0, bottom: 0, width: '400px',
            background: 'var(--surface, #fff)', zIndex: 50,
            boxShadow: '-8px 0 30px rgba(0,0,0,0.15)',
            display: 'flex', flexDirection: 'column',
            animation: 'slideInRight 0.2s ease',
          }}>
            {/* Drawer header */}
            <div style={{ padding: '1.25rem 1.5rem', borderBottom: '1px solid var(--neutral-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                {editingUser ? 'Edit User' : 'New User'}
              </h3>
              <button onClick={closeDrawer} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}>
                <X size={20} />
              </button>
            </div>

            {/* Drawer body */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '1.5rem' }}>
              {[
                { label: 'Full Name *', field: 'full_name', type: 'text', placeholder: 'Nguyen Van A' },
                { label: 'Title', field: 'title', type: 'text', placeholder: 'Contract Specialist' },
                { label: 'Email *', field: 'email', type: 'text', placeholder: 'email@company.com' },
                { label: 'Username *', field: 'username', type: 'text', placeholder: 'username' },
                { label: editingUser ? 'Password' : 'Password *', field: 'password', type: 'password', placeholder: '••••••••' },
              ].map(({ label, field, type, placeholder }) => (
                <div key={field} style={{ marginBottom: '1.1rem' }}>
                  <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                    {label}
                  </label>
                  <input
                    type={type}
                    value={(formData as Record<string, string>)[field] ?? ''}
                    onChange={(e) => setFormData((prev) => ({ ...prev, [field]: e.target.value }))}
                    placeholder={placeholder}
                    style={{
                      width: '100%', boxSizing: 'border-box',
                      padding: '0.6rem 0.8rem',
                      border: '1px solid var(--neutral-border)', borderRadius: '8px',
                      fontSize: '0.875rem', color: 'var(--text-primary)',
                      background: 'var(--surface, #fff)',
                      outline: 'none',
                    }}
                  />
                </div>
              ))}

              {/* Role selector */}
              <div style={{ marginBottom: '1.1rem' }}>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                  Role *
                </label>
                <select
                  value={formData.role_id}
                  onChange={(e) => setFormData((prev) => ({ ...prev, role_id: e.target.value as RoleId }))}
                  disabled={!isAdmin}
                  style={{
                    width: '100%', padding: '0.6rem 0.8rem',
                    border: '1px solid var(--neutral-border)', borderRadius: '8px',
                    fontSize: '0.875rem', color: 'var(--text-primary)',
                    background: 'var(--surface, #fff)',
                    cursor: isAdmin ? 'pointer' : 'not-allowed',
                  }}
                >
                  {allowedRoles.map((roleId) => (
                    <option key={roleId} value={roleId}>
                      {ROLES.find((r) => r.id === roleId)?.name ?? roleId}
                    </option>
                  ))}
                </select>
                {!isAdmin && (
                  <p style={{ margin: '0.3rem 0 0', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                    Manager accounts can only create Operator users.
                  </p>
                )}
              </div>

              {/* Status toggle */}
              <div style={{ marginBottom: '1.1rem' }}>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                  Status
                </label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData((prev) => ({ ...prev, status: e.target.value as 'active' | 'inactive' }))}
                  style={{
                    width: '100%', padding: '0.6rem 0.8rem',
                    border: '1px solid var(--neutral-border)', borderRadius: '8px',
                    fontSize: '0.875rem', color: 'var(--text-primary)',
                    background: 'var(--surface, #fff)',
                  }}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>

              {/* Error */}
              {formError && (
                <div style={{
                  padding: '0.6rem 0.85rem', background: '#fef2f2',
                  border: '1px solid #fecaca', borderRadius: '8px',
                  color: '#dc2626', fontSize: '0.82rem', marginBottom: '1rem',
                }}>
                  {formError}
                </div>
              )}
            </div>

            {/* Drawer footer */}
            <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid var(--neutral-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
              {editingUser && canDeleteUsers && editingUser.id !== currentUser?.id ? (
                <button
                  type="button"
                  onClick={() => setDeleteTarget(editingUser)}
                  className="btn btn-sm btn-outline-danger"
                  style={{ borderRadius: '8px', padding: '0.5rem 0.9rem', margin: 0 }}
                >
                  Delete
                </button>
              ) : (
                <div />
              )}
              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button onClick={closeDrawer} className="btn btn-sm btn-secondary" style={{ borderRadius: '8px', padding: '0.5rem 1.2rem' }}>
                  Cancel
                </button>
                <button
                  id="btn-save-user"
                  onClick={handleSave}
                  className="btn btn-sm btn-primary"
                  style={{ borderRadius: '8px', padding: '0.5rem 1.2rem' }}
                >
                  {editingUser ? 'Save' : 'Create'}
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Rotate Demo Link Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(rotateTarget)}
        title={`Rotate ${rotateTarget?.roleLabel || ''} demo link?`}
        message="The previous URL and any active demo sessions using it will stop working immediately."
        confirmText="Rotate"
        cancelText="Cancel"
        variant="warning"
        loading={rotatingDemo}
        onConfirm={handleConfirmRotateDemoLink}
        onCancel={() => !rotatingDemo && setRotateTarget(null)}
      />

      {/* Storage Garbage Collector Confirmation Modal */}
      <ConfirmModal
        isOpen={isGcModalOpen}
        title="Clean Up Orphaned Cloudflare R2 Media"
        variant={gcScanResult && gcScanResult.totalCount > 0 ? 'warning' : 'info'}
        confirmText={
          gcNotice || !gcScanResult || gcScanResult.totalCount === 0
            ? 'Close'
            : isGcCleaning
            ? 'Cleaning...'
            : 'Clean Up'
        }
        cancelText="Cancel"
        hideCancel={!!gcNotice || !gcScanResult || gcScanResult.totalCount === 0}
        loading={isGcCleaning}
        onConfirm={
          gcNotice || !gcScanResult || gcScanResult.totalCount === 0
            ? () => setIsGcModalOpen(false)
            : handleConfirmCleanup
        }
        onCancel={() => {
          if (!isGcCleaning) setIsGcModalOpen(false);
        }}
        message={
          isGcScanning ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '1rem 0' }}>
              <Loader2 size={18} className="animate-spin" style={{ color: 'var(--primary)' }} />
              <span>Scanning Cloudflare R2 storage and database references...</span>
            </div>
          ) : gcNotice ? (
            <div style={{ padding: '0.5rem 0', color: 'var(--text-primary)' }}>
              <p style={{ margin: 0, fontWeight: 500 }}>{gcNotice}</p>
            </div>
          ) : gcScanResult ? (
            gcScanResult.totalCount === 0 ? (
              <div style={{ padding: '0.5rem 0', color: 'var(--text-primary)' }}>
                <p style={{ margin: 0, lineHeight: 1.5 }}>
                  No orphaned media found. All Cloudflare R2 images are actively referenced by forms and submissions.
                </p>
                <p style={{ margin: '0.5rem 0 0 0', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  (Files uploaded within the past 2 hours are automatically preserved.)
                </p>
              </div>
            ) : (
              <div style={{ padding: '0.5rem 0', color: 'var(--text-primary)' }}>
                <p style={{ margin: '0 0 0.5rem 0', lineHeight: 1.5 }}>
                  Found <strong>{gcScanResult.totalCount} orphaned image(s)</strong> (total{' '}
                  <strong>{(gcScanResult.totalSize / (1024 * 1024)).toFixed(2)} MB</strong>) not linked to any form or submission.
                </p>
                <div
                  style={{
                    padding: '0.5rem 0.75rem',
                    background: '#fffbeb',
                    border: '1px solid #fef3c7',
                    borderRadius: '6px',
                    fontSize: '0.75rem',
                    color: '#92400e',
                    marginBottom: '0.75rem',
                    lineHeight: 1.4,
                  }}
                >
                  2-hour safety buffer: recently uploaded files are automatically excluded.
                </div>
                <p style={{ margin: 0, fontSize: '0.85rem' }}>
                  Delete these orphaned images from Cloudflare R2?
                </p>
              </div>
            )
          ) : (
            <p>No scan results.</p>
          )
        }
      />

      {/* Delete User Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        title="Delete user?"
        message={
          deleteTarget
            ? `Permanently delete ${deleteTarget.full_name} (${deleteTarget.username})? This action cannot be undone.`
            : ''
        }
        confirmText="Delete"
        cancelText="Cancel"
        variant="danger"
        loading={deletingUser}
        onConfirm={handleConfirmDeleteUser}
        onCancel={() => !deletingUser && setDeleteTarget(null)}
      />

      {/* Keyframe for drawer slide-in */}
      <style>{`
        @keyframes slideInRight {
          from { transform: translateX(100%); opacity: 0; }
          to   { transform: translateX(0);    opacity: 1; }
        }
      `}</style>
    </div>
  );
};

export default UserManagement;
