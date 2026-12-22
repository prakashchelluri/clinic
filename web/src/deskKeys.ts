// The desk's F-keys (F2 check in, F4 new booking, F9 collect). Each only opens something; nothing is saved by a key.
import { useEffect, useRef } from 'react';

/** `over`: how many popups or drawers a key may open on top of. Default none, so a key never fires behind an open one. */
export function useDeskKeys(keys: Record<string, { run: () => void; over?: number } | false>) {
  const ref = useRef(keys); ref.current = keys;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const k = ref.current[e.key];
      if (!k || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return;
      e.preventDefault();
      if (document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length > (k.over ?? 0)) return;
      k.run();
    };
    window.addEventListener('keydown', down); return () => window.removeEventListener('keydown', down);
  }, []);
}
