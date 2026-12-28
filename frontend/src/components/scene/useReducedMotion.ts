import { useMemo, useSyncExternalStore } from 'react';

export function useReducedMotion() {
  const motion = useMemo(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    return {
      matches: () => media?.matches ?? false,
      subscribe(update: () => void) {
        media?.addEventListener('change', update);
        return () => media?.removeEventListener('change', update);
      },
    };
  }, []);
  return useSyncExternalStore(motion.subscribe, motion.matches);
}
