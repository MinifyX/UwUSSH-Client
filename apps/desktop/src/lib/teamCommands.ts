/**
 * `spaces_status`, the way several pages watch it: which spaces there are and
 * which are read-only (a team this account only reads). Teams lived on
 * UwUSync and stay on this device, without sync, once it moved or left.
 */

import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useState } from 'react';
import { spacesStatus, type SpacesStatus } from './sync';

/** `spaces_status`, kept up to date. */
export function useSpaces(): SpacesStatus | null {
  const [spaces, setSpaces] = useState<SpacesStatus | null>(null);
  const refresh = useCallback(() => {
    void spacesStatus()
      .then(setSpaces)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
    const stop = listen('spaces:changed', refresh);
    return () => void stop.then((unlisten) => unlisten()).catch(() => undefined);
  }, [refresh]);
  return spaces;
}
