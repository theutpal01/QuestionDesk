import { useSyncExternalStore } from 'react';

/** What is waiting for this person, shown beside the menu links. */
export type WorkCounts = { toReview: number; toFix: number };

const FRESH_FOR = 30_000;
let counts: WorkCounts = { toReview: 0, toFix: 0 };
let loadedAt = 0;
let version = 0;
const listeners = new Set<() => void>();

/** Pages that already load these numbers pass them on instead of refetching. */
export function setWorkCounts(next: Partial<WorkCounts>) {
  version += 1;
  counts = { ...counts, ...next };
  listeners.forEach((listener) => listener());
}

/** Call after an action that changes the numbers. */
export const expireWorkCounts = () => {
  loadedAt = 0;
};

export async function loadWorkCounts(now = Date.now()) {
  if (now - loadedAt < FRESH_FOR) return;
  loadedAt = now;
  const startedAt = version;
  try {
    const response = await fetch('/api/v1/dashboard/me', {
      credentials: 'include',
    });
    if (!response.ok) return;
    const { data } = (await response.json()) as {
      data: {
        metrics: { changesRequested: number };
        reviewQueueCount: number;
      };
    };
    // A page may have reported newer numbers while this was loading.
    if (startedAt === version)
      setWorkCounts({
        toReview: data.reviewQueueCount,
        toFix: data.metrics.changesRequested,
      });
  } catch {
    // The menu works without counts; the next page or focus tries again.
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useWorkCounts = () =>
  useSyncExternalStore(subscribe, () => counts);
