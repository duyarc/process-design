import React, { useState, useEffect } from 'react';
import {
  useAuth,
  ROLES,
} from '../context/AuthContext';
import type {
  User,
  RoleId,
  PermissionKey,
} from '../context/AuthContext';
import {
  Users,
  ShieldCheck,
  Link2,
  Plus,
  Pencil,
  X,
  ArrowLeft,
  Check,
  Copy,
  RefreshCw,
  Search,
  UserCircle2,
  HardDrive,
  Trash2,
  Loader2,
  SlidersHorizontal,
} from 'lucide-react';
import ConfirmModal from './common/ConfirmModal';
import StickyTableAddRow from './common/StickyTableAddRow';
import { useToast } from '../context/ToastContext';
import { useSettings } from '../context/SettingsContext';
import { formatDateBySetting, VALID_SYSTEM_DATE_FORMATS, type SystemDateFormat } from '../utils/dateFormatUtils';
import { getAuthHeaders } from '../utils/authHeaders';

// ─────────────────────────────────────────────────────────────
// PERMISSION LABELS (chronological lifecycle order per module)
// ─────────────────────────────────────────────────────────────
const PERMISSION_ROWS: { key: PermissionKey; group: string; label: string }[] = [
  { key: 'design_document',  group: 'Processes & Forms', label: 'Design drafts (create & edit processes, forms)' },
  { key: 'version_document', group: 'Processes & Forms', label: 'Publish & version (publish, new version, delete)' },
  { key: 'view_document',    group: 'Processes & Forms', label: 'View & print processes and forms' },
  { key: 'fill_form',        group: 'Submissions',       label: 'Fill & submit new records' },
  { key: 'verify_records',   group: 'Submissions',       label: 'Verify & sign off records' },
  { key: 'view_records',     group: 'Submissions',       label: 'View & print submitted records' },
  { key: 'design_contracts', group: 'Contracts',         label: 'Design templates & master data' },
  { key: 'create_contract',  group: 'Contracts',         label: 'Create & edit contract drafts (+ inline master record)' },
  { key: 'issue_contract',   group: 'Contracts',         label: 'Issue & void contracts' },
  { key: 'view_contracts',   group: 'Contracts',         label: 'View, print & download contracts' },
  { key: 'manage_users',     group: 'Administration',    label: 'Manage users' },
];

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
// ROLE BADGE COLOR HELPER
// ─────────────────────────────────────────────────────────────
const ROLE_COLORS: Record<RoleId, { bg: string; color: string }> = {
  admin:      { bg: '#fef3c7', color: '#92400e' },
  supervisor: { bg: '#dbeafe', color: '#1e40af' },
  operator:   { bg: '#d1fae5', color: '#065f46' },
};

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
  const { currentUser, users, setUsers, rolePermissions, setRolePermissions, saveRolePermissions } = useAuth();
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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [formData, setFormData] = useState<Omit<User, 'id'>>(blankUser());
  const [formError, setFormError] = useState<string | null>(null);

  // ── Determine what roles this user can create / edit ──────
  const isAdmin = currentUser?.role_id === 'admin';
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
  const filteredUsers = users.filter((u) =>
    u.full_name.toLowerCase().includes(search.toLowerCase()) ||
    u.username.toLowerCase().includes(search.toLowerCase()) ||
    u.title.toLowerCase().includes(search.toLowerCase())
  );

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
      } else {
        setUsers((prev) => [...prev, savedUser]);
      }
      closeDrawer();
    } catch (err) {
      setFormError('Unable to connect to server.');
    }
  };

  // ── Toggle a permission for a role in the matrix ──────────
  const togglePermission = async (roleId: RoleId, key: PermissionKey) => {
    if (!isAdmin) return; // Only admin can modify the matrix
    const previous = rolePermissions;
    const updated = new Set(previous[roleId]);
    if (updated.has(key)) {
      updated.delete(key);
    } else {
      updated.add(key);
    }
    const nextMatrix = { ...previous, [roleId]: updated };
    setRolePermissions(nextMatrix);
    const saved = await saveRolePermissions(nextMatrix);
    if (!saved) {
      setRolePermissions(previous);
      showToast('Failed to save permissions matrix');
    }
  };

  // ── Group permission rows by group label ──────────────────
  const permGroups = PERMISSION_ROWS.reduce<Record<string, typeof PERMISSION_ROWS>>((acc, row) => {
    if (!acc[row.group]) acc[row.group] = [];
    acc[row.group].push(row);
    return acc;
  }, {});

  return (
    <div style={{ padding: '1.5rem 2rem', maxWidth: '1100px', margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <button
            type="button"
            onClick={onBack}
            title="Back"
            aria-label="Back"
            style={{
              width: '32px', height: '32px', borderRadius: '8px', border: 'none',
              background: 'transparent', color: 'var(--text-secondary)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer', padding: 0, margin: 0, flexShrink: 0
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = '#e2e8f0'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
          >
            <ArrowLeft size={17} />
          </button>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)' }}>
              Administration
            </h2>
            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Users, role permissions &amp; storage
            </p>
          </div>
        </div>

        {/* Storage Quota & GC Toolbar (Admin Only) */}
        {isAdmin && storageQuota && storageQuota.isConfigured && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.75rem',
              padding: '0.4rem 0.85rem',
              background: 'var(--neutral-bg, #f8fafc)',
              border: '1px solid var(--neutral-border, #e2e8f0)',
              borderRadius: '8px',
              fontSize: '0.8rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: 'var(--text-secondary)' }}>
              <HardDrive size={15} style={{ color: 'var(--primary)' }} />
              <span>
                <strong style={{ color: 'var(--text-primary)' }}>
                  {(storageQuota.totalSize / (1024 * 1024)).toFixed(1)} MB
                </strong>
                {' / '}
                {(storageQuota.quotaLimit / (1024 * 1024 * 1024)).toFixed(0)} GB
                {' '}
                <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  ({storageQuota.percentage}%)
                </span>
              </span>
            </div>

            {/* Progress bar */}
            <div
              style={{
                width: '50px',
                height: '5px',
                background: '#e2e8f0',
                borderRadius: '3px',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${Math.min(100, parseFloat(storageQuota.percentage))}%`,
                  height: '100%',
                  background: parseFloat(storageQuota.percentage) > 80 ? 'var(--danger, #ef4444)' : 'var(--primary)',
                  borderRadius: '3px',
                }}
              />
            </div>

            {/* Clean orphan button */}
            <button
              onClick={handleOpenGcModal}
              disabled={isGcScanning || isGcCleaning}
              className="btn btn-sm btn-secondary"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.35rem',
                padding: '0.25rem 0.65rem',
                fontSize: '0.75rem',
                borderRadius: '6px',
                cursor: 'pointer',
              }}
              title="Scan and remove orphaned Cloudflare R2 media"
            >
              <Trash2 size={12} style={{ color: 'var(--text-secondary)' }} />
              <span>Cleanup</span>
            </button>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem', borderBottom: '2px solid var(--neutral-border)' }}>
        {[
          { id: 'users' as const, label: 'Users', icon: <Users size={15} /> },
          { id: 'roles' as const, label: 'Roles & Permissions', icon: <ShieldCheck size={15} /> },
          ...(isAdmin ? [
            { id: 'demo' as const, label: 'Demo Links', icon: <Link2 size={15} /> },
            { id: 'general' as const, label: 'General', icon: <SlidersHorizontal size={15} /> },
          ] : []),
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{
              display: 'flex', alignItems: 'center', gap: '0.4rem',
              padding: '0.6rem 1.2rem',
              border: 'none', background: 'transparent', cursor: 'pointer',
              fontSize: '0.875rem', fontWeight: 600,
              color: activeTab === tab.id ? 'var(--primary)' : 'var(--text-secondary)',
              borderBottom: `2px solid ${activeTab === tab.id ? 'var(--primary)' : 'transparent'}`,
              marginBottom: '-2px',
              transition: 'color 0.2s',
            }}
          >
            {tab.icon} {tab.label}
          </button>
        ))}
      </div>

      {/* ── TAB: USERS ── */}
      {activeTab === 'users' && (
        <>
          {/* Toolbar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', gap: '1rem' }}>
            <div style={{ position: 'relative', flex: 1, maxWidth: '320px' }}>
              <Search size={15} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
              <input
                placeholder="Search name, username, title..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{
                  width: '100%', boxSizing: 'border-box',
                  padding: '0.5rem 0.75rem 0.5rem 2.2rem',
                  border: '1px solid var(--neutral-border)', borderRadius: '8px',
                  fontSize: '0.85rem', color: 'var(--text-primary)',
                  background: 'var(--surface, #fff)',
                  outline: 'none',
                }}
              />
            </div>
            <button
              id="btn-add-user"
              className="btn btn-sm btn-primary"
              onClick={openAdd}
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', borderRadius: '8px', padding: '0.5rem 1rem', whiteSpace: 'nowrap' }}
            >
              <Plus size={15} /> Add User
            </button>
          </div>

          {/* User Table */}
          <div style={{ border: '1px solid var(--neutral-border)', borderRadius: '12px', overflow: 'clip', background: 'var(--neutral-card)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
              <thead>
                <tr style={{ background: 'var(--surface-alt, #f9fafb)' }}>
                  {['Name', 'Title', 'Username', 'Role', 'Status', ''].map((h) => (
                    <th key={h} style={{ padding: '0.75rem 1rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)', fontSize: '0.78rem', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                      No matching users found.
                    </td>
                  </tr>
                )}
                {filteredUsers.map((user, idx) => {
                  const roleColors = ROLE_COLORS[user.role_id];
                  const canEdit = isAdmin || user.role_id === 'operator';
                  return (
                    <tr
                      key={user.id}
                      style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--neutral-border)', background: 'var(--surface, #fff)', transition: 'background 0.15s' }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--surface-alt, #f9fafb)')}
                      onMouseLeave={(e) => (e.currentTarget.style.background = 'var(--surface, #fff)')}
                    >
                      <td style={{ padding: '0.85rem 1rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                          <UserCircle2 size={28} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                          <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{user.full_name}</span>
                        </div>
                      </td>
                      <td style={{ padding: '0.85rem 1rem', color: 'var(--text-secondary)' }}>{user.title}</td>
                      <td style={{ padding: '0.85rem 1rem' }}>
                        <code style={{ fontSize: '0.8rem', background: '#f3f4f6', padding: '0.15rem 0.45rem', borderRadius: '5px', color: 'var(--text-primary)' }}>
                          {user.username}
                        </code>
                      </td>
                      <td style={{ padding: '0.85rem 1rem' }}>
                        <span style={{
                          background: roleColors.bg, color: roleColors.color,
                          padding: '0.2rem 0.6rem', borderRadius: '20px',
                          fontSize: '0.75rem', fontWeight: 700,
                        }}>
                          {ROLES.find((r) => r.id === user.role_id)?.name ?? user.role_id}
                        </span>
                      </td>
                      <td style={{ padding: '0.85rem 1rem' }}>
                        <span style={{
                          color: user.status === 'active' ? '#059669' : '#9ca3af',
                          fontWeight: 600, fontSize: '0.8rem',
                        }}>
                          {user.status === 'active' ? '● Active' : '○ Inactive'}
                        </span>
                      </td>
                      <td style={{ padding: '0.85rem 1rem', textAlign: 'right' }}>
                        {canEdit && (
                          <button
                            className="btn btn-sm btn-secondary"
                            onClick={() => openEdit(user)}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', borderRadius: '7px', padding: '0.3rem 0.7rem' }}
                          >
                            <Pencil size={13} /> Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredUsers.length > 0 && <StickyTableAddRow onClick={openAdd} />}
          </div>
        </>
      )}

      {/* ── TAB: ROLE MATRIX ── */}
      {activeTab === 'roles' && (
        <div>
          {!isAdmin && (
            <div style={{ padding: '0.75rem 1rem', background: '#fef3c7', border: '1px solid #fde68a', borderRadius: '8px', fontSize: '0.82rem', color: '#92400e', marginBottom: '1rem' }}>
              Only Admin users can modify role permissions.
            </div>
          )}
          <div style={{ border: '1px solid var(--neutral-border)', borderRadius: '12px', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
              <thead>
                <tr style={{ background: 'var(--surface-alt, #f9fafb)' }}>
                  <th style={{ padding: '0.85rem 1rem', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)', fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.04em', width: '50%' }}>
                    Permission
                  </th>
                  {ROLES.map((role) => (
                    <th key={role.id} style={{ padding: '0.85rem 1rem', textAlign: 'center', fontWeight: 600, fontSize: '0.78rem' }}>
                      <span style={{
                        background: ROLE_COLORS[role.id].bg, color: ROLE_COLORS[role.id].color,
                        padding: '0.2rem 0.65rem', borderRadius: '20px', whiteSpace: 'nowrap',
                        fontSize: '0.78rem', fontWeight: 700,
                      }}>
                        {role.name}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(permGroups).map(([groupName, rows]) => (
                  <React.Fragment key={groupName}>
                    {/* Group header row */}
                    <tr>
                      <td
                        colSpan={4}
                        style={{ padding: '0.45rem 1rem', background: '#f1f5f9', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-secondary)', letterSpacing: '0.05em', textTransform: 'uppercase' }}
                      >
                        {groupName}
                      </td>
                    </tr>
                    {rows.map((row, idx) => (
                      <tr
                        key={row.key}
                        style={{ borderTop: '1px solid var(--neutral-border)', background: idx % 2 === 0 ? 'var(--surface, #fff)' : 'var(--surface-alt, #fafafa)' }}
                      >
                        <td style={{ padding: '0.8rem 1rem', color: 'var(--text-primary)' }}>{row.label}</td>
                        {ROLES.map((role) => {
                          const hasIt = rolePermissions[role.id]?.has(row.key) ?? false;
                          return (
                            <td key={role.id} style={{ padding: '0.8rem 1rem', textAlign: 'center' }}>
                              <button
                                onClick={() => togglePermission(role.id, row.key)}
                                disabled={!isAdmin}
                                title={isAdmin ? (hasIt ? 'Revoke permission' : 'Grant permission') : 'Admin only'}
                                style={{
                                  width: '26px', height: '26px',
                                  borderRadius: '6px',
                                  border: hasIt ? 'none' : '2px solid #d1d5db',
                                  background: hasIt ? 'var(--primary)' : 'transparent',
                                  cursor: isAdmin ? 'pointer' : 'default',
                                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                  transition: 'all 0.15s',
                                }}
                              >
                                {hasIt && <Check size={14} color="#fff" strokeWidth={3} />}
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
        </div>
      )}

      {/* ── TAB: DEMO LINKS (ADMIN ONLY, EXTENSIBLE PER MODULE) ── */}
      {activeTab === 'demo' && isAdmin && (
        <div
          className="paper-card"
          style={{
            padding: 0,
            overflow: 'hidden',
            borderRadius: '12px',
            border: '1px solid var(--neutral-border)',
            marginBottom: 0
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
                    background: '#f8fafc',
                    borderBottom: '1px solid var(--neutral-border)',
                    fontSize: '0.73rem',
                    fontWeight: 700,
                    color: 'var(--text-secondary)',
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase'
                  }}
                >
                  {mod.label}
                </div>
                {mod.roles.map((rSpec, rIdx) => {
                  const row = demoLinks.find(d => d.moduleKey === mod.key && d.roleId === rSpec.roleId);
                  const enabled = Boolean(row?.enabled);
                  const permSummary = mod.permissions
                    .filter(p => rolePermissions[rSpec.roleId]?.has(p.key))
                    .map(p => p.label)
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
                        flexWrap: 'wrap'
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
                                whiteSpace: 'nowrap'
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
                                  setTimeout(() => setCopiedDemoKey(prev => (prev === rowKey ? null : prev)), 1500);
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
                          onClick={() => { void handleToggleDemoLink(mod.key, rSpec.roleId, !enabled); }}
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
                            marginLeft: '0.25rem'
                          }}
                        >
                          <span
                            style={{
                              width: '18px',
                              height: '18px',
                              borderRadius: '50%',
                              background: '#ffffff',
                              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.2)'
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
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              padding: '1rem 1.25rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '1rem'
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
                fontVariantNumeric: 'tabular-nums'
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
              gap: '1rem'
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
                opacity: savingSettings ? 0.65 : 1
              }}
            >
              <span
                style={{
                  width: '18px',
                  height: '18px',
                  borderRadius: '50%',
                  background: '#ffffff',
                  boxShadow: '0 1px 2px rgba(15, 23, 42, 0.2)'
                }}
              />
            </button>
          </div>
        </div>
      )}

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
                {editingUser ? 'Edit User' : 'Add User'}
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
            <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid var(--neutral-border)', display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button onClick={closeDrawer} className="btn btn-sm btn-secondary" style={{ borderRadius: '8px', padding: '0.5rem 1.2rem' }}>
                Cancel
              </button>
              <button
                id="btn-save-user"
                onClick={handleSave}
                className="btn btn-sm btn-primary"
                style={{ borderRadius: '8px', padding: '0.5rem 1.2rem' }}
              >
                {editingUser ? 'Save Changes' : 'Add User'}
              </button>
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
