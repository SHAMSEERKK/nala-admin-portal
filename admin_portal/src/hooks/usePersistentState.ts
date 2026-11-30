import { useState } from "react";

/**
 * useState that remembers a boolean UI preference (e.g. sidebar collapsed) in
 * localStorage. Storage failures (private mode, blocked storage) fall back silently.
 */
export function usePersistentBoolean(key: string, initial: boolean) {
  const [value, setValue] = useState<boolean>(() => {
    try {
      const stored = window.localStorage.getItem(key);
      return stored === null ? initial : stored === "true";
    } catch {
      return initial;
    }
  });

  const update = (next: boolean) => {
    setValue(next);
    try {
      window.localStorage.setItem(key, String(next));
    } catch {
      // Preference simply isn't remembered.
    }
  };

  return [value, update] as const;
}
