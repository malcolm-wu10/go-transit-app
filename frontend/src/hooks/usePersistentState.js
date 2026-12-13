import { useEffect, useState } from "react";

/** useState that survives page refreshes via localStorage. Falls back quietly if storage is blocked. */
export function usePersistentState(key, initialValue) {
  const [value, setValue] = useState(() => {
    try {
      const stored = window.localStorage.getItem(key);
      if (stored == null) return initialValue;
      const parsed = JSON.parse(stored);
      // Merge so settings added in later versions still get their defaults.
      return initialValue && typeof initialValue === "object" && !Array.isArray(initialValue)
        ? { ...initialValue, ...parsed }
        : parsed;
    } catch {
      return initialValue;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // storage full or blocked: ignore, the setting just won't persist
    }
  }, [key, value]);

  return [value, setValue];
}
