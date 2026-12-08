import { X } from 'lucide-react';
import type { SOPSignOff, SOPSignOffs } from '../../types';
import { formatDateBySetting, type SystemDateFormat } from '../../utils/dateFormatUtils';

interface ProcessInfoSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  description?: string;
  roles: string[];
  effectiveDate?: string;
  dateFormat: SystemDateFormat;
  sopSignoffs?: SOPSignOffs & { reviewer?: SOPSignOff; authoriser?: SOPSignOff };
}

interface SignoffEntry {
  roleLabel: string;
  name: string;
  title: string;
}

function normalizeSignoffEntries(
  sopSignoffs?: SOPSignOffs & { reviewer?: SOPSignOff; authoriser?: SOPSignOff }
): SignoffEntry[] {
  if (!sopSignoffs) return [];
  const entries: SignoffEntry[] = [];

  if (sopSignoffs.author && (sopSignoffs.author.name || sopSignoffs.author.title)) {
    entries.push({
      roleLabel: 'Author',
      name: sopSignoffs.author.name || '',
      title: sopSignoffs.author.title || ''
    });
  }

  const reviewers = sopSignoffs.reviewers || (sopSignoffs.reviewer ? [sopSignoffs.reviewer] : []);
  reviewers.forEach(r => {
    if (r && (r.name || r.title)) {
      entries.push({
        roleLabel: 'Reviewer',
        name: r.name || '',
        title: r.title || ''
      });
    }
  });

  const authorisers = sopSignoffs.authorisers || (sopSignoffs.authoriser ? [sopSignoffs.authoriser] : []);
  authorisers.forEach(a => {
    if (a && (a.name || a.title)) {
      entries.push({
        roleLabel: 'Authoriser',
        name: a.name || '',
        title: a.title || ''
      });
    }
  });

  return entries;
}

/**
 * Read-only collapsible left sidebar displaying process Description, Roles,
 * Effective Date, and Sign-off summary inside ProcessReader.
 */
export default function ProcessInfoSidebar({
  isOpen,
  onClose,
  description,
  roles,
  effectiveDate,
  dateFormat,
  sopSignoffs
}: ProcessInfoSidebarProps) {
  const signoffEntries = normalizeSignoffEntries(sopSignoffs);
  const cleanDescription = (description || '').trim();

  return (
    <aside
      aria-label="General properties"
      aria-hidden={!isOpen}
      className={`no-print process-studio-sidebar ${isOpen ? 'process-studio-sidebar--left' : ''}`}
      style={{
        width: isOpen ? '310px' : '0px',
        opacity: isOpen ? 1 : 0,
        pointerEvents: isOpen ? 'auto' : 'none'
      }}
    >
      <div style={{ width: '310px', display: 'flex', flexDirection: 'column', height: '100%' }}>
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
          <span
            style={{
              fontSize: '0.72rem',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              color: 'var(--text-muted)'
            }}
          >
            General
          </span>
          <button
            type="button"
            className="header-icon-btn"
            style={{ width: '28px', height: '28px' }}
            onClick={onClose}
            title="Close"
            aria-label="Close General sidebar"
          >
            <X size={14} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>
          {/* Section 1: Description */}
          <div style={{ padding: '1rem' }}>
            <div
              style={{
                fontSize: '0.72rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--text-secondary)',
                marginBottom: '0.45rem'
              }}
            >
              Description
            </div>
            {cleanDescription ? (
              <p
                style={{
                  margin: 0,
                  fontSize: '0.83rem',
                  lineHeight: 1.55,
                  color: 'var(--text-primary)',
                  whiteSpace: 'pre-line'
                }}
              >
                {cleanDescription}
              </p>
            ) : (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>No description.</span>
            )}
          </div>

          {/* Section 2: Roles */}
          <div style={{ padding: '1rem', borderTop: '1px solid var(--neutral-border)' }}>
            <div
              style={{
                fontSize: '0.72rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                color: 'var(--text-secondary)',
                marginBottom: '0.45rem'
              }}
            >
              Roles
            </div>
            {roles.length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                {roles.map((role, idx) => (
                  <span
                    key={`${role}_${idx}`}
                    style={{
                      backgroundColor: 'var(--neutral-bg)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--neutral-border)',
                      padding: '0.18rem 0.5rem',
                      borderRadius: '6px',
                      fontSize: '0.78rem',
                      fontWeight: 500
                    }}
                  >
                    {role}
                  </span>
                ))}
              </div>
            ) : (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>No roles.</span>
            )}
          </div>

          {/* Section 3: Sign-off & Effective Date */}
          <div style={{ padding: '1rem', borderTop: '1px solid var(--neutral-border)' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.5rem',
                marginBottom: '0.55rem',
                flexWrap: 'wrap'
              }}
            >
              <span
                style={{
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  color: 'var(--text-secondary)'
                }}
              >
                Sign-off
              </span>
              {effectiveDate && (
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                  Effective {formatDateBySetting(effectiveDate, dateFormat)}
                </span>
              )}
            </div>

            {signoffEntries.length > 0 ? (
              <div>
                {signoffEntries.map((entry, idx) => (
                  <div
                    key={`${entry.roleLabel}_${idx}`}
                    style={{
                      padding: idx === 0 ? '0.2rem 0 0.6rem' : '0.6rem 0',
                      borderTop: idx === 0 ? 'none' : '1px solid rgba(0, 0, 0, 0.06)'
                    }}
                  >
                    <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '0.15rem' }}>
                      {entry.roleLabel}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      {entry.name && entry.title
                        ? `${entry.name} · ${entry.title}`
                        : entry.name || entry.title}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>No sign-off entries.</span>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
