import { useEffect, useRef, useCallback } from 'react';

interface UseSecretAdminTriggerOptions {
  onUnlock: () => void;
  tapCountRequired?: number;
  tapWindowMs?: number;
}

/**
 * Hides Admin Dashboard & Visitor Log access completely from normal visitors.
 * Unlock methods for the admin only:
 *  1) Mobile / Touch / Mouse: Tap the app logo or founder name 5 times within 3 seconds.
 *  2) Desktop Keyboard: Press Ctrl + Shift + A (or Cmd + Shift + A).
 *  3) Secret URL Hash: Open /#admin-console (hash is immediately removed from URL).
 */
export function useSecretAdminTrigger({
  onUnlock,
  tapCountRequired = 5,
  tapWindowMs = 3000,
}: UseSecretAdminTriggerOptions) {
  const tapTimestampsRef = useRef<number[]>([]);

  const handleSecretTap = useCallback(() => {
    const now = Date.now();
    const recent = tapTimestampsRef.current.filter((t) => now - t < tapWindowMs);
    recent.push(now);
    tapTimestampsRef.current = recent;

    if (recent.length >= tapCountRequired) {
      tapTimestampsRef.current = [];
      onUnlock();
    }
  }, [onUnlock, tapCountRequired, tapWindowMs]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        onUnlock();
      }
    };

    const checkHash = () => {
      if (window.location.hash === '#admin-console') {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        onUnlock();
      }
    };

    checkHash();
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('hashchange', checkHash);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('hashchange', checkHash);
    };
  }, [onUnlock]);

  return { handleSecretTap };
}
