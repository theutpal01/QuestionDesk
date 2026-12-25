const dayKey = (date: Date) =>
  `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

/** Puts entries under the day they happened on, in the reader's time zone. */
export function groupByDay<Entry extends { created_at: string }>(
  entries: readonly Entry[],
  now: Date,
) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const days = new Map<
    string,
    { key: string; label: string; items: Entry[] }
  >();
  for (const entry of entries) {
    const date = new Date(entry.created_at);
    const key = dayKey(date);
    let day = days.get(key);
    if (!day) {
      const label =
        key === dayKey(now)
          ? 'Today'
          : key === dayKey(yesterday)
            ? 'Yesterday'
            : date.toLocaleDateString(undefined, { dateStyle: 'full' });
      day = { key, label, items: [] };
      days.set(key, day);
    }
    day.items.push(entry);
  }
  return [...days.values()];
}
