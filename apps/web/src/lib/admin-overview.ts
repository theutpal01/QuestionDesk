export type RoundState = 'off' | 'upcoming' | 'open' | 'closed';

/** Where a round stands now, and the date that matters most in that state. */
export function roundState(
  round: { enabled: boolean; open_at: string | null; close_at: string | null },
  now: Date,
): { state: RoundState; date: string | null } {
  if (!round.enabled) return { state: 'off', date: round.open_at };
  if (round.open_at && new Date(round.open_at) > now)
    return { state: 'upcoming', date: round.open_at };
  if (round.close_at && new Date(round.close_at) <= now)
    return { state: 'closed', date: round.close_at };
  return { state: 'open', date: round.close_at };
}

export type DomainTotal = {
  domain: string;
  total: number;
  byRound: Record<string, number>;
};

/** One entry for each domain, with the most questions first. */
export function domainTotals(
  counts: ReadonlyArray<{
    round: string;
    domain: string;
    count: number | string;
  }>,
): DomainTotal[] {
  const totals = new Map<string, DomainTotal>();
  for (const { round, domain, count } of counts) {
    const entry = totals.get(domain) ?? { domain, total: 0, byRound: {} };
    entry.total += Number(count);
    entry.byRound[round] = (entry.byRound[round] ?? 0) + Number(count);
    totals.set(domain, entry);
  }
  return [...totals.values()].sort(
    (a, b) => b.total - a.total || a.domain.localeCompare(b.domain),
  );
}
