import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getAuthHeaders } from '../utils/authHeaders';
import {
  getActiveSystemDateFormat,
  normalizeSystemDateFormat,
  setActiveSystemDateFormat,
  type SystemDateFormat
} from '../utils/dateFormatUtils';

const STANDARDIZE_FOOTER_STORAGE_KEY = 'process_workspace_standardize_contract_footer';

function getStoredStandardizeFooter(): boolean {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STANDARDIZE_FOOTER_STORAGE_KEY) : null;
    if (raw === 'false') return false;
    if (raw === 'true') return true;
  } catch {
    // Ignore storage failures
  }
  return true;
}

function setStoredStandardizeFooter(enabled: boolean): boolean {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STANDARDIZE_FOOTER_STORAGE_KEY, String(enabled));
    }
  } catch {
    // Ignore storage failures
  }
  return enabled;
}

interface SettingsContextValue {
  dateFormat: SystemDateFormat;
  standardizeContractFooter: boolean;
  updating: boolean;
  updateDateFormat: (nextFormat: SystemDateFormat) => Promise<void>;
  updateStandardizeContractFooter: (enabled: boolean) => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue>({
  dateFormat: getActiveSystemDateFormat(),
  standardizeContractFooter: getStoredStandardizeFooter(),
  updating: false,
  updateDateFormat: async () => {},
  updateStandardizeContractFooter: async () => {}
});

/**
 * Provides workspace-level settings (`dateFormat`, `standardizeContractFooter`) backed by `/api/settings`
 * and synchronized with `localStorage` + module helpers for immediate UI updates.
 */
export const SettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [dateFormat, setDateFormat] = useState<SystemDateFormat>(() => getActiveSystemDateFormat());
  const [standardizeContractFooter, setStandardizeContractFooter] = useState<boolean>(() => getStoredStandardizeFooter());
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    let active = true;
    const loadSettings = async () => {
      try {
        const res = await fetch('/api/settings');
        if (!res.ok) return;
        const data = await res.json();
        if (!active) return;
        const next = setActiveSystemDateFormat(data?.dateFormat);
        setDateFormat(next);
        if (typeof data?.standardizeContractFooter === 'boolean') {
          setStandardizeContractFooter(setStoredStandardizeFooter(data.standardizeContractFooter));
        }
      } catch {
        // Keep cached/default format offline
      }
    };
    void loadSettings();
    return () => { active = false; };
  }, []);

  const updateDateFormat = useCallback(async (nextRaw: SystemDateFormat) => {
    const prev = dateFormat;
    const next = normalizeSystemDateFormat(nextRaw);
    setActiveSystemDateFormat(next);
    setDateFormat(next);
    setUpdating(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ dateFormat: next })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to save workspace settings');
      }
      const saved = await res.json();
      const confirmed = setActiveSystemDateFormat(saved?.dateFormat || next);
      setDateFormat(confirmed);
    } catch (err) {
      setActiveSystemDateFormat(prev);
      setDateFormat(prev);
      throw err;
    } finally {
      setUpdating(false);
    }
  }, [dateFormat]);

  const updateStandardizeContractFooter = useCallback(async (enabled: boolean) => {
    const prev = standardizeContractFooter;
    const next = Boolean(enabled);
    setStoredStandardizeFooter(next);
    setStandardizeContractFooter(next);
    setUpdating(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ standardizeContractFooter: next })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to save workspace settings');
      }
      const saved = await res.json();
      const confirmed = typeof saved?.standardizeContractFooter === 'boolean' ? saved.standardizeContractFooter : next;
      setStoredStandardizeFooter(confirmed);
      setStandardizeContractFooter(confirmed);
    } catch (err) {
      setStoredStandardizeFooter(prev);
      setStandardizeContractFooter(prev);
      throw err;
    } finally {
      setUpdating(false);
    }
  }, [standardizeContractFooter]);

  return (
    <SettingsContext.Provider
      value={{
        dateFormat,
        standardizeContractFooter,
        updating,
        updateDateFormat,
        updateStandardizeContractFooter
      }}
    >
      {children}
    </SettingsContext.Provider>
  );
};

export function useSettings(): SettingsContextValue {
  return useContext(SettingsContext);
}
