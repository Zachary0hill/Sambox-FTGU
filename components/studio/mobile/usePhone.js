'use client';
import { useSyncExternalStore } from 'react';

// The phone layout applies below 768px (handoff/santosstudios-mobile-handoff-2026-12-14). The DOM differs there
// (sidebar becomes a tab bar, tables become cards), so the switch is in JS, not CSS.
const QUERY = '(max-width: 767.98px)';
const subscribe = (cb) => {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

export function usePhone() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
