import React, { useState } from 'react';
import { Link, Outlet, useNavigate } from 'react-router';
import { BookOpen, Users, LogOut, ChevronDown, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

/**
 * Standard workspace shell featuring the top .app-header navbar and nested <Outlet />.
 */
export const AppLayout: React.FC = () => {
  const { currentUser, isDemoSession, logout, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  if (!currentUser) return null;

  const menuLinkStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    width: '100%',
    padding: '0.6rem 1rem',
    border: 'none',
    background: 'none',
    textAlign: 'left',
    cursor: 'pointer',
    fontSize: '0.85rem',
    color: 'var(--text-primary)',
    textDecoration: 'none',
    boxSizing: 'border-box',
    transition: 'background 0.15s'
  };

  return (
    <div className="app-container">
      <header className="app-header no-print">
        <div style={{ display: 'flex', alignItems: 'center', gap: '2rem' }}>
          <Link
            to={isDemoSession ? '/contracts' : '/processes'}
            className="logo-container"
            style={{ cursor: 'pointer', textDecoration: 'none', color: 'inherit' }}
          >
            <BookOpen size={24} style={{ color: 'var(--primary)' }} />
            <span className="logo-text">Process Design</span>
          </Link>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          {isDemoSession ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.75rem' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.38rem',
                  fontSize: '0.8rem',
                  color: 'var(--text-secondary)',
                  fontWeight: 500
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    border: '1.5px solid var(--warning)',
                    display: 'inline-block',
                    flexShrink: 0
                  }}
                />
                <span>{currentUser.full_name}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  logout();
                  navigate('/login', { replace: true });
                }}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--primary)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  padding: '0.2rem 0.35rem',
                  margin: 0
                }}
              >
                Sign in
              </button>
            </div>
          ) : (
            <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => setUserMenuOpen(prev => !prev)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                background: '#f3f4f6',
                padding: '0.375rem 0.75rem',
                borderRadius: '20px',
                border: '1px solid var(--neutral-border)',
                cursor: 'pointer',
                outline: 'none'
              }}
            >
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                {currentUser.full_name}
              </span>
              <span
                style={{
                  fontSize: '0.7rem',
                  fontWeight: 700,
                  color: 'var(--primary)',
                  background: 'var(--primary-light, #eff6ff)',
                  padding: '0.1rem 0.45rem',
                  borderRadius: '10px'
                }}
              >
                {currentUser.role_id.toUpperCase()}
              </span>
              <ChevronDown
                size={12}
                style={{
                  color: 'var(--text-secondary)',
                  transform: userMenuOpen ? 'rotate(180deg)' : 'none',
                  transition: 'transform 0.2s'
                }}
              />
            </button>

            {userMenuOpen && (
              <>
                <div
                  onClick={() => setUserMenuOpen(false)}
                  style={{ position: 'fixed', inset: 0, zIndex: 998 }}
                />
                <div
                  style={{
                    position: 'absolute',
                    right: 0,
                    marginTop: '0.5rem',
                    background: 'var(--surface, #fff)',
                    borderRadius: '10px',
                    border: '1px solid var(--neutral-border)',
                    boxShadow: '0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -2px rgba(0,0,0,0.05)',
                    width: '168px',
                    padding: '0.25rem 0',
                    zIndex: 999,
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden'
                  }}
                >
                  <Link
                    to="/guide"
                    onClick={() => setUserMenuOpen(false)}
                    style={menuLinkStyle}
                    onMouseEnter={(e) => (e.currentTarget.style.background = '#f3f4f6')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
                  >
                    <BookOpen size={14} />
                    <span>Guide</span>
                  </Link>

                  {(hasPermission('design_document') || currentUser.role_id === 'admin') && (
                    <Link
                      to="/trash"
                      onClick={() => setUserMenuOpen(false)}
                      style={{ ...menuLinkStyle, borderTop: '1px solid var(--neutral-border)' }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = '#f3f4f6')}
                      onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
                    >
                      <Trash2 size={14} />
                      <span>Trash</span>
                    </Link>
                  )}

                  {hasPermission('manage_users') && (
                    <Link
                      to="/users"
                      onClick={() => setUserMenuOpen(false)}
                      style={{ ...menuLinkStyle, borderTop: '1px solid var(--neutral-border)' }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = '#f3f4f6')}
                      onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
                    >
                      <Users size={14} />
                      <span>Users</span>
                    </Link>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      logout();
                      navigate('/login', { replace: true });
                    }}
                    style={{
                      ...menuLinkStyle,
                      color: 'var(--danger, #ef4444)',
                      borderTop: '1px solid var(--neutral-border)'
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = '#fef2f2')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
                  >
                    <LogOut size={14} />
                    <span>Sign Out</span>
                  </button>
                </div>
              </>
            )}
            </div>
          )}
        </div>
      </header>

      <main className="main-content">
        <Outlet />
      </main>
    </div>
  );
};
