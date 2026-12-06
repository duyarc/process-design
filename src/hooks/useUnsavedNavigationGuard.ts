import { useEffect } from 'react';
import { useBlocker } from 'react-router';

export interface UnsavedNavigationGuardResult {
  isBlocked: boolean;
  proceed: () => void;
  reset: () => void;
}

/**
 * Guards against accidental navigation (Back/Forward/Link) and tab close/reload (beforeunload)
 * when an editor has unsaved changes. Programmatic navigations passing
 * `state: { bypassUnsavedGuard: true }` bypass the blocker cleanly.
 */
export function useUnsavedNavigationGuard(isDirty: boolean): UnsavedNavigationGuardResult {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!isDirty) return false;
    const nextState = nextLocation.state as { bypassUnsavedGuard?: boolean } | null;
    if (nextState?.bypassUnsavedGuard) return false;
    return (
      currentLocation.pathname !== nextLocation.pathname ||
      currentLocation.search !== nextLocation.search
    );
  });

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  return {
    isBlocked: blocker.state === 'blocked',
    proceed: () => {
      if (blocker.state === 'blocked') {
        blocker.proceed();
      }
    },
    reset: () => {
      if (blocker.state === 'blocked') {
        blocker.reset();
      }
    }
  };
}
