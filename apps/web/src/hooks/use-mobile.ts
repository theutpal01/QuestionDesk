import { useSyncExternalStore } from 'react';

// The same width as the `md` breakpoint in theme.css.
const query = window.matchMedia('(max-width: 920px)');

export function useIsMobile() {
  return useSyncExternalStore(
    (onChange) => {
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    },
    () => query.matches,
  );
}
