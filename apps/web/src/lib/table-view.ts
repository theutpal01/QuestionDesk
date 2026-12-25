export type SortValue = string | number | null;

function compare(a: string | number, b: string | number) {
  return typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
}

/** The rows a table shows after searching, sorting and paging. */
export function tableView<Row>({
  rows,
  query,
  text,
  sort,
  page,
  pageSize,
}: {
  rows: readonly Row[];
  query: string;
  text: (row: Row) => string;
  sort: { value: (row: Row) => SortValue; descending: boolean } | null;
  page: number;
  pageSize: number;
}) {
  const wanted = query.trim().toLowerCase();
  const found = rows.filter((row) => text(row).toLowerCase().includes(wanted));
  if (sort)
    found.sort((left, right) => {
      const a = sort.value(left);
      const b = sort.value(right);
      // Rows without a value stay at the end, whichever way the rest go.
      if (a === null || b === null)
        return Number(a === null) - Number(b === null);
      return compare(a, b) * (sort.descending ? -1 : 1);
    });
  const pageCount = Math.max(1, Math.ceil(found.length / pageSize));
  const current = Math.min(Math.max(0, page), pageCount - 1);
  return {
    rows: found.slice(current * pageSize, (current + 1) * pageSize),
    /** Every row that matched, on this page or not. */
    matches: found,
    total: found.length,
    page: current,
    pageCount,
  };
}
