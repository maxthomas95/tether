import { useCallback, useEffect, useState } from 'react';

/** An on/off choice that is kept between launches. Off until it has been read. */
export function useSavedFlag(key: string): [boolean, () => void] {
  const [value, setValue] = useState(false);
  useEffect(() => {
    let active = true;
    globalThis.electronAPI.config.get(key).then(
      saved => { if (active) setValue(saved === 'true'); },
      () => { /* keep the default */ },
    );
    return () => { active = false; };
  }, [key]);
  const toggle = useCallback(() => {
    setValue(previous => {
      globalThis.electronAPI.config.set(key, String(!previous)).catch(() => { /* only forgotten at the next launch */ });
      return !previous;
    });
  }, [key]);
  return [value, toggle];
}
