import { useCallback, useRef } from 'react';
import { isValidSession } from '../utils/testUtils';
import { STORAGE_KEYS } from '../shared/config/constants';

const TEST_SESSION_PREFIXES = [
  STORAGE_KEYS.MOCK_TEST_SESSION,
  STORAGE_KEYS.PRACTICE_SESSION,
  'practiceTestSession',
  STORAGE_KEYS.CUSTOM_TEST_SESSION,
];

/**
 * Clear all client-side test drafts and active session markers (e.g., on logout or account switch).
 * Preserves non-auth preferences such as theme.
 */
export const clearAllTestSessions = () => {
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        (key === STORAGE_KEYS.ACTIVE_SESSION ||
          TEST_SESSION_PREFIXES.some((prefix) => key.startsWith(prefix)))
      ) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((key) => localStorage.removeItem(key));
  } catch {
    // Ignore storage access errors in restricted environments
  }
};

/**
 * Shared session persistence logic for all test modes.
 *
 * @param {string} sessionKey   – localStorage key for the full session payload
 * @param {string} activeKey    – localStorage key for the lightweight "active session" marker
 * @param {Object} opts
 * @param {string} opts.mode        – "mock" | "practice" | "custom"
 * @param {string} opts.examType    – exam type string
 * @param {string} opts.userId      – current user UID
 * @param {Object} [opts.settings]  – custom test settings (only for custom mode)
 */
export const useTestSession = (sessionKey, activeKey, opts = {}) => {
  const lastSavedRef = useRef(0);
  const { mode, examType, userId, settings } = opts;

  const writeSession = useCallback(
    (payload) => {
      const timestamp = new Date().toISOString();
      const normalizedPayload = {
        ...payload,
        userId: userId || payload.userId || null,
        updatedAt: timestamp,
      };
      try {
        localStorage.setItem(sessionKey, JSON.stringify(normalizedPayload));
        localStorage.setItem(
          activeKey,
          JSON.stringify({
            mode,
            userId: userId || null,
            examType,
            ...(settings ? { settings } : {}),
            updatedAt: timestamp,
          })
        );
      } catch (error) {
        // Handle localStorage quota exceeded — try clearing stale sessions
        if (error?.name === 'QuotaExceededError' || error?.code === 22) {
          try {
            const keysToRemove = [];
            for (let i = 0; i < localStorage.length; i++) {
              const key = localStorage.key(i);
              if (
                key &&
                TEST_SESSION_PREFIXES.some((prefix) => key.startsWith(prefix)) &&
                key !== sessionKey
              ) {
                keysToRemove.push(key);
              }
            }
            keysToRemove.forEach((k) => localStorage.removeItem(k));
            localStorage.setItem(sessionKey, JSON.stringify(normalizedPayload));
          } catch {
            // Storage is truly full — session won't be saved but test continues
            console.warn('localStorage quota exceeded. Session save skipped.');
          }
        }
      }
    },
    [sessionKey, activeKey, mode, examType, userId, settings]
  );

  /** Persist session to localStorage (throttled to once per 5s) */
  const saveSession = useCallback(
    (payload) => {
      if (!payload) return;
      const now = Date.now();
      if (now - lastSavedRef.current < 5000) return;
      lastSavedRef.current = now;
      writeSession(payload);
    },
    [writeSession]
  );

  /** Immediately persist session to localStorage, bypassing throttle (for submit/unload) */
  const flushSession = useCallback(
    (payload) => {
      if (!payload) return;
      lastSavedRef.current = Date.now();
      writeSession(payload);
    },
    [writeSession]
  );

  /** Load a saved session from localStorage. Returns parsed data or null. */
  const loadSavedSession = useCallback(
    (matchFn) => {
      const raw = localStorage.getItem(sessionKey);
      if (!raw) return null;
      try {
        const saved = JSON.parse(raw);
        if (!isValidSession(saved, userId)) {
          localStorage.removeItem(sessionKey);
          return null;
        }
        if (matchFn && !matchFn(saved)) return null;
        return saved;
      } catch {
        localStorage.removeItem(sessionKey);
        return null;
      }
    },
    [sessionKey, userId]
  );

  /** Clear session data from localStorage */
  const clearSession = useCallback(() => {
    localStorage.removeItem(sessionKey);
    const activeRaw = localStorage.getItem(activeKey);
    if (activeRaw) {
      try {
        const active = JSON.parse(activeRaw);
        const isMatch =
          mode === 'custom'
            ? active.mode === 'custom'
            : active.mode === mode && active.examType === examType;
        if (isMatch) localStorage.removeItem(activeKey);
      } catch {
        localStorage.removeItem(activeKey);
      }
    }
  }, [sessionKey, activeKey, mode, examType]);

  return { saveSession, flushSession, loadSavedSession, clearSession };
};

export default useTestSession;
