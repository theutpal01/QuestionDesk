/**
 * The parts of draft recovery every page needs. Kept apart from
 * `unsent-draft.ts` so pages that only list drafts do not load the validator.
 */
const PREFIX = 'gdg-unsent:';
export const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

export const unsentKey = (userId: string, questionId?: string) =>
  `${PREFIX}${userId}:${questionId ?? 'new'}`;

/** The title of the unfinished new question, or null when there is none. */
export function unsentTitle(
  storage: Storage,
  userId: string,
  now = Date.now(),
): string | null {
  try {
    const draft = JSON.parse(storage.getItem(unsentKey(userId)) ?? 'null') as {
      savedAt?: unknown;
      fields?: { title?: unknown };
    } | null;
    if (
      typeof draft?.savedAt !== 'number' ||
      now - draft.savedAt >= MAX_AGE ||
      typeof draft.fields?.title !== 'string'
    )
      return null;
    return draft.fields.title.trim() || 'Untitled question';
  } catch {
    return null;
  }
}

const keysFor = (storage: Storage, userId: string) =>
  Array.from({ length: storage.length }, (_, index) =>
    storage.key(index),
  ).filter((key): key is string =>
    Boolean(key?.startsWith(`${PREFIX}${userId}:`)),
  );

export function countUnsent(storage: Storage, userId: string) {
  try {
    return keysFor(storage, userId).length;
  } catch {
    return 0;
  }
}

export function clearUnsent(storage: Storage, userId: string) {
  try {
    for (const key of keysFor(storage, userId)) storage.removeItem(key);
  } catch {
    // Nothing was kept if storage is blocked.
  }
}
