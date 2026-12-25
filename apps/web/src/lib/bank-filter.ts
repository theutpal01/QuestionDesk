export type ListFilters = {
  search: string;
  status: string;
  round: string;
  domain: string;
};
export const NO_LIST_FILTERS: ListFilters = {
  search: '',
  status: '',
  round: '',
  domain: '',
};

type Listed = {
  title: string;
  round: string;
  type: string;
  domain_id: string;
  domain_name?: string;
  subdomain: string | null;
  category?: string;
  author_name?: string;
  status?: string;
};

/** Every filter in use has to fit. */
export function matchesQuestion(item: Listed, filters: ListFilters) {
  const text =
    `${item.title} ${item.author_name ?? ''} ${item.domain_name ?? ''} ${item.category ?? ''} ${item.subdomain ?? ''} ${item.round} ${item.type} ${item.status ?? ''}`.toLowerCase();
  return (
    text.includes(filters.search.trim().toLowerCase()) &&
    // Statuses share a beginning: CHANGES_REQUESTED covers leads and admins.
    (!filters.status || (item.status ?? '').startsWith(filters.status)) &&
    (!filters.round || item.round === filters.round) &&
    (!filters.domain || item.domain_id === filters.domain)
  );
}
