import { useCallback, useEffect, useRef, useState } from 'react';

export type AutoSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export const AUTO_SAVE_SKIPPED = Symbol('AUTO_SAVE_SKIPPED');

export interface AutoSaveContext {
  silent: boolean;
  force: boolean;
}

export interface UseAutoSaveOptions<T> {
  enabled: boolean;
  debounceMs?: number;
  snapshot?: string;
  canAutoSave?: () => boolean;
  onSave: (ctx: AutoSaveContext) => Promise<T | typeof AUTO_SAVE_SKIPPED | void>;
  onError?: (error: unknown, ctx: AutoSaveContext) => void;
}

export interface UseAutoSaveResult<T> {
  saveState: AutoSaveStatus;
  isDirty: boolean;
  lastError: string | null;
  isDirtyRef: React.MutableRefObject<boolean>;
  markDirty: () => void;
  resetSaved: (opts?: { baseline?: string; nextState?: AutoSaveStatus }) => void;
  cancelPending: () => void;
  saveNow: (opts?: Partial<AutoSaveContext>) => Promise<T | null>;
  flushBeforeAction: (opts?: { silent?: boolean; force?: boolean }) => Promise<boolean>;
  shouldBlockNavigation: boolean;
}

/**
 * Unified auto-save state machine supporting both event-driven (`markDirty`)
 * and snapshot-diff (`snapshot`) editors, with race-free in-flight serialization
 * and trailing flush protection.
 */
export function useAutoSave<T = unknown>(options: UseAutoSaveOptions<T>): UseAutoSaveResult<T> {
  const {
    enabled,
    debounceMs = 1000,
    snapshot,
    canAutoSave,
    onSave,
    onError
  } = options;

  const [saveState, setSaveState] = useState<AutoSaveStatus>('idle');
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [dirtyTick, setDirtyTick] = useState<number>(0);

  const enabledRef = useRef<boolean>(enabled);
  enabledRef.current = enabled;

  const snapshotRef = useRef<string | undefined>(snapshot);
  snapshotRef.current = snapshot;

  const canAutoSaveRef = useRef<(() => boolean) | undefined>(canAutoSave);
  canAutoSaveRef.current = canAutoSave;

  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const saveStateRef = useRef<AutoSaveStatus>(saveState);
  saveStateRef.current = saveState;

  const isDirtyRef = useRef<boolean>(false);
  const dirtyVersionRef = useRef<number>(0);
  const savedVersionRef = useRef<number>(0);
  const inFlightRef = useRef<Promise<T | null> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const baselineRef = useRef<string | undefined>(snapshot);
  const lastSeenSnapshotRef = useRef<string | undefined>(snapshot);

  const cancelPending = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const markDirty = useCallback(() => {
    dirtyVersionRef.current += 1;
    isDirtyRef.current = true;
    setIsDirty(true);
    setDirtyTick(t => t + 1);
    setSaveState(prev => (prev === 'error' ? 'idle' : prev));
  }, []);

  const resetSaved = useCallback((opts?: { baseline?: string; nextState?: AutoSaveStatus }) => {
    cancelPending();
    savedVersionRef.current = dirtyVersionRef.current;
    if (opts?.baseline !== undefined) {
      baselineRef.current = opts.baseline;
      lastSeenSnapshotRef.current = opts.baseline;
    } else if (snapshotRef.current !== undefined) {
      baselineRef.current = snapshotRef.current;
      lastSeenSnapshotRef.current = snapshotRef.current;
    }
    isDirtyRef.current = false;
    setIsDirty(false);
    setLastError(null);
    const next = opts?.nextState ?? 'idle';
    saveStateRef.current = next;
    setSaveState(next);
  }, [cancelPending]);

  // Snapshot-diff tracking when `snapshot` is provided
  useEffect(() => {
    if (snapshot === undefined) return;
    if (baselineRef.current === undefined) {
      baselineRef.current = snapshot;
      lastSeenSnapshotRef.current = snapshot;
      return;
    }
    if (snapshot === baselineRef.current) {
      if (isDirtyRef.current || dirtyVersionRef.current !== savedVersionRef.current) {
        savedVersionRef.current = dirtyVersionRef.current;
        isDirtyRef.current = false;
        setIsDirty(false);
        setSaveState(prev => (prev === 'error' ? 'idle' : prev));
      }
      lastSeenSnapshotRef.current = snapshot;
      return;
    }
    if (!enabled) {
      lastSeenSnapshotRef.current = snapshot;
      return;
    }
    if (snapshot !== lastSeenSnapshotRef.current) {
      lastSeenSnapshotRef.current = snapshot;
      dirtyVersionRef.current += 1;
      isDirtyRef.current = true;
      setIsDirty(true);
      setDirtyTick(t => t + 1);
      setSaveState(prev => (prev === 'error' ? 'idle' : prev));
    }
  }, [snapshot, enabled]);

  const runPersist = useCallback(async (ctx: AutoSaveContext): Promise<T | null> => {
    const { silent, force } = ctx;
    if (!force && !enabledRef.current) return null;
    if (silent && !force && canAutoSaveRef.current && !canAutoSaveRef.current()) {
      return null;
    }

    if (inFlightRef.current) {
      await inFlightRef.current;
      if (!force && dirtyVersionRef.current === savedVersionRef.current) {
        return null;
      }
    }

    if (silent && !force && canAutoSaveRef.current && !canAutoSaveRef.current()) {
      return null;
    }

    const targetVer = dirtyVersionRef.current;
    const targetSnap = snapshotRef.current;

    saveStateRef.current = 'saving';
    setSaveState('saving');
    setLastError(null);

    const promise = (async (): Promise<T | null> => {
      try {
        const res = await onSaveRef.current({ silent, force });
        if (res === AUTO_SAVE_SKIPPED) {
          const fallbackState: AutoSaveStatus =
            dirtyVersionRef.current === savedVersionRef.current ? 'saved' : 'idle';
          saveStateRef.current = fallbackState;
          setSaveState(fallbackState);
          return null;
        }
        savedVersionRef.current = Math.max(savedVersionRef.current, targetVer);
        if (targetSnap !== undefined) {
          baselineRef.current = targetSnap;
        }
        if (dirtyVersionRef.current === savedVersionRef.current) {
          isDirtyRef.current = false;
          setIsDirty(false);
          saveStateRef.current = 'saved';
          setSaveState('saved');
        } else {
          setDirtyTick(t => t + 1);
        }
        return (res ?? null) as T | null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Save failed';
        saveStateRef.current = 'error';
        setSaveState('error');
        setLastError(msg);
        onErrorRef.current?.(err, { silent, force });
        return null;
      }
    })();

    inFlightRef.current = promise;
    try {
      return await promise;
    } finally {
      if (inFlightRef.current === promise) {
        inFlightRef.current = null;
      }
    }
  }, []);

  const saveNow = useCallback(async (opts?: Partial<AutoSaveContext>): Promise<T | null> => {
    cancelPending();
    return runPersist({
      silent: opts?.silent ?? false,
      force: opts?.force ?? true
    });
  }, [cancelPending, runPersist]);

  const flushBeforeAction = useCallback(async (
    opts?: { silent?: boolean; force?: boolean }
  ): Promise<boolean> => {
    cancelPending();
    if (inFlightRef.current) {
      await inFlightRef.current;
    }
    const needsSave =
      Boolean(opts?.force) ||
      isDirtyRef.current ||
      dirtyVersionRef.current > savedVersionRef.current ||
      saveStateRef.current === 'error';

    if (enabledRef.current && needsSave) {
      await runPersist({ silent: opts?.silent ?? true, force: true });
    }
    return dirtyVersionRef.current === savedVersionRef.current && saveStateRef.current !== 'error';
  }, [cancelPending, runPersist]);

  // Debounced background auto-save
  useEffect(() => {
    if (!enabled || !isDirty) {
      cancelPending();
      return;
    }
    if (canAutoSaveRef.current && !canAutoSaveRef.current()) {
      cancelPending();
      return;
    }
    cancelPending();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void runPersist({ silent: true, force: false });
    }, debounceMs);
    return () => {
      cancelPending();
    };
  }, [enabled, isDirty, dirtyTick, debounceMs, cancelPending, runPersist]);

  useEffect(() => {
    return () => {
      cancelPending();
    };
  }, [cancelPending]);

  const shouldBlockNavigation = Boolean(
    enabled && (isDirty || saveState === 'saving' || saveState === 'error')
  );

  return {
    saveState,
    isDirty,
    lastError,
    isDirtyRef,
    markDirty,
    resetSaved,
    cancelPending,
    saveNow,
    flushBeforeAction,
    shouldBlockNavigation
  };
}
