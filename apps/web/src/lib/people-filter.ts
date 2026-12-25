export type PeopleFilters = {
  account: '' | 'enabled' | 'disabled';
  role: '' | 'global' | 'lead' | 'member' | 'none';
  /** A domain id. It also covers that domain's subdomains. */
  domain: string;
  cohort: string;
};
type Person = {
  enabled: boolean;
  cohort_key: string | null;
  roles: ReadonlyArray<{
    role: string;
    scope?: string;
    domainId?: string | null;
    subdomainId?: string | null;
  }>;
};

export const NO_PEOPLE_FILTERS: PeopleFilters = {
  account: '',
  role: '',
  domain: '',
  cohort: '',
};
export const NO_COHORT = 'none';
export const cohortValue = (key: string) => `key:${key}`;

/** Whether a person fits every filter that is set. */
export function matchesPerson(
  person: Person,
  filters: PeopleFilters,
  domainOfSubdomain: ReadonlyMap<string, string>,
) {
  if (filters.account && person.enabled !== (filters.account === 'enabled'))
    return false;
  if (
    filters.cohort &&
    filters.cohort !==
      (person.cohort_key ? cohortValue(person.cohort_key) : NO_COHORT)
  )
    return false;

  const isGlobal = (role: string) =>
    role === 'ADMIN' || role === 'COMMUNITY_LEAD';
  // Everyone is a plain member; only a role with a place or reach counts.
  const held = person.roles.filter(
    ({ role, scope }) => role !== 'MEMBER' || (scope ?? 'NONE') !== 'NONE',
  );
  if (filters.role === 'none' && held.length) return false;
  if (filters.role === 'global' && !held.some(({ role }) => isGlobal(role)))
    return false;

  // The role and the domain must belong to the same assignment.
  const wanted = { lead: 'DOMAIN_LEAD', member: 'MEMBER' } as const;
  const role =
    filters.role === 'lead' || filters.role === 'member'
      ? wanted[filters.role]
      : null;
  if (!role && !filters.domain) return true;
  return held.some(
    (item) =>
      (!role || item.role === role) &&
      (!filters.domain ||
        filters.domain ===
          (item.domainId ?? domainOfSubdomain.get(item.subdomainId ?? ''))),
  );
}
