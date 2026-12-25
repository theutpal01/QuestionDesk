import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown, Ellipsis } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { tableView, type SortValue } from '../lib/table-view';
import { Button } from './Button';
import { Choice } from './Choice';
import { EmptyState } from './Feedback';
import { SearchField } from './SearchField';

export type Column<Row> = {
  id: string;
  label: string;
  cell: (row: Row) => ReactNode;
  /** What to sort by. Leave it out for a column that should not sort. */
  sort?: (row: Row) => SortValue;
  className?: string;
};

const PAGE_SIZES = [25, 50, 100];

/**
 * A list with sorting and pages, and a search box when `search` is given.
 * `actions` holds the menu items for one row, and `bulk` adds checkboxes with
 * buttons for the rows that are ticked.
 */
export function DataTable<Row>({
  label,
  rows,
  rowKey,
  rowName,
  columns,
  search,
  filters,
  actions,
  bulk,
  counted,
  empty,
  pageSize: firstPageSize = 25,
}: {
  label: string;
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  /** Names the row for its menu button. */
  rowName: (row: Row) => string;
  columns: ReadonlyArray<Column<Row>>;
  search?: { label: string; text: (row: Row) => string } | undefined;
  filters?: ReactNode;
  actions?: (row: Row) => ReactNode;
  bulk?: {
    canSelect?: (row: Row) => boolean;
    actions: (rows: Row[], clear: () => void) => ReactNode;
  };
  /** Shows how many rows match, as in "12 people". */
  counted?: { one: string; many: string };
  /** Shown when there are no rows at all. */
  empty?: ReactNode;
  pageSize?: number;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(firstPageSize);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [sort, setSort] = useState<{ id: string; descending: boolean } | null>(
    null,
  );
  const sortBy = columns.find((column) => column.id === sort?.id)?.sort;
  const view = tableView({
    rows,
    query,
    text: search?.text ?? (() => ''),
    sort:
      sort && sortBy ? { value: sortBy, descending: sort.descending } : null,
    page,
    pageSize,
  });
  const sortable = columns.filter((column) => column.sort);
  const canSelect = (row: Row) => bulk?.canSelect?.(row) ?? true;
  // Only rows that still match count, so nothing filtered out is changed.
  const selected = bulk
    ? view.matches.filter((row) => ticked.has(rowKey(row)) && canSelect(row))
    : [];
  const pageRows = view.rows.filter(canSelect);
  const pageTicked = pageRows.filter((row) => ticked.has(rowKey(row))).length;

  function tick(changed: readonly Row[], on: boolean) {
    setTicked((current) => {
      const next = new Set(current);
      for (const row of changed)
        if (on) next.add(rowKey(row));
        else next.delete(rowKey(row));
      return next;
    });
  }

  function chooseSort(next: typeof sort) {
    setSort(next);
    setPage(0);
  }

  return (
    <div className="grid gap-3">
      <div
        className={cn(
          'flex flex-wrap items-center gap-3 empty:hidden',
          !search && !filters && 'md:hidden',
        )}
      >
        {search && (
          <SearchField
            className="min-w-0 flex-[1_1_240px]"
            aria-label={search.label}
            placeholder={search.label}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
          />
        )}
        {filters}
        {sortable.length > 0 && rows.length > 1 && (
          // Headings are hidden on small screens, so sorting needs its own box.
          <div className="w-full md:hidden">
            <Choice
              aria-label={`Sort ${label}`}
              value={sort ? `${sort.id}:${sort.descending}` : ''}
              onChange={(next) => {
                const [id, descending] = next.split(':');
                chooseSort(
                  id ? { id, descending: descending === 'true' } : null,
                );
              }}
              options={[
                { value: '', label: 'Sort: usual order' },
                ...sortable.flatMap((column) => [
                  {
                    value: `${column.id}:false`,
                    label: `${column.label}, ascending`,
                  },
                  {
                    value: `${column.id}:true`,
                    label: `${column.label}, descending`,
                  },
                ]),
              ]}
            />
          </div>
        )}
      </div>

      {counted && rows.length > 0 && (
        <p className="text-sm text-muted-foreground" role="status">
          {view.total} {view.total === 1 ? counted.one : counted.many}
        </p>
      )}
      {bulk && selected.length > 0 && (
        <div
          className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 max-md:top-17"
          role="group"
          aria-label="Selected rows"
        >
          <strong className="mr-auto text-sm tabular-nums" role="status">
            {selected.length} selected
          </strong>
          {bulk.actions(selected, () => setTicked(new Set()))}
          <Button
            variant="quiet"
            size="compact"
            onClick={() => setTicked(new Set())}
          >
            Clear
          </Button>
        </div>
      )}

      {rows.length === 0 && empty ? (
        empty
      ) : view.total === 0 ? (
        <EmptyState title={query ? 'No matches' : 'Nothing here yet'}>
          {query && 'Try a different search.'}
        </EmptyState>
      ) : (
        <Table aria-label={label}>
          <TableHeader>
            <TableRow>
              {bulk && (
                <TableHead className="w-px">
                  <Checkbox
                    aria-label="Select this page"
                    checked={
                      pageTicked > 0 && pageTicked === pageRows.length
                        ? true
                        : pageTicked > 0
                          ? 'indeterminate'
                          : false
                    }
                    disabled={!pageRows.length}
                    onCheckedChange={(on) => tick(pageRows, on === true)}
                  />
                </TableHead>
              )}
              {columns.map((column) => {
                const active = sort?.id === column.id ? sort : null;
                const Icon = !active
                  ? ChevronsUpDown
                  : active.descending
                    ? ArrowDown
                    : ArrowUp;
                return (
                  <TableHead
                    key={column.id}
                    aria-sort={
                      active
                        ? active.descending
                          ? 'descending'
                          : 'ascending'
                        : undefined
                    }
                  >
                    {column.sort ? (
                      <Button
                        variant="quiet"
                        size="compact"
                        className="-ml-3"
                        onClick={() =>
                          chooseSort({
                            id: column.id,
                            descending: active ? !active.descending : false,
                          })
                        }
                      >
                        {column.label}
                        <Icon aria-hidden="true" />
                      </Button>
                    ) : (
                      column.label
                    )}
                  </TableHead>
                );
              })}
              {actions && (
                <TableHead className="w-px">
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.rows.map((row) => (
              <TableRow
                key={rowKey(row)}
                className={actions && 'max-md:relative max-md:pr-14'}
              >
                {bulk && (
                  <TableCell data-label="Select" className="md:pr-0">
                    <Checkbox
                      aria-label={`Select ${rowName(row)}`}
                      className="max-md:size-6"
                      checked={canSelect(row) && ticked.has(rowKey(row))}
                      disabled={!canSelect(row)}
                      onCheckedChange={(on) => tick([row], on === true)}
                    />
                  </TableCell>
                )}
                {columns.map((column) => (
                  <TableCell
                    key={column.id}
                    data-label={column.label}
                    className={column.className}
                  >
                    <div className="min-w-0">{column.cell(row)}</div>
                  </TableCell>
                ))}
                {actions && (
                  <TableCell className="max-md:absolute max-md:top-0 max-md:right-1 md:text-right">
                    <RowMenu label={`Actions for ${rowName(row)}`}>
                      {actions(row)}
                    </RowMenu>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {(view.pageCount > 1 || pageSize !== firstPageSize) && (
        <nav
          className="flex flex-wrap items-center justify-between gap-3 text-sm"
          aria-label={`${label} pages`}
        >
          <span className="text-muted-foreground tabular-nums">
            {view.page * pageSize + 1}–
            {Math.min((view.page + 1) * pageSize, view.total)} of {view.total}
          </span>
          <span className="flex flex-wrap items-center gap-2">
            {firstPageSize === PAGE_SIZES[0] && (
              <span className="w-34">
                <Choice
                  aria-label="Rows per page"
                  value={String(pageSize)}
                  onChange={(next) => {
                    setPageSize(Number(next));
                    setPage(0);
                  }}
                  options={PAGE_SIZES.map((size) => ({
                    value: String(size),
                    label: `${size} per page`,
                  }))}
                />
              </span>
            )}
            <Button
              size="compact"
              disabled={view.page === 0}
              onClick={() => setPage(view.page - 1)}
            >
              Previous
            </Button>
            <Button
              size="compact"
              disabled={view.page + 1 >= view.pageCount}
              onClick={() => setPage(view.page + 1)}
            >
              Next
            </Button>
          </span>
        </nav>
      )}
    </div>
  );
}

/** The "⋯" button for a row. Fill it with `DropdownMenuItem`. */
export function RowMenu({
  label,
  children,
  onCloseAutoFocus,
}: {
  label: string;
  children: ReactNode;
  /** Prevent the default to send focus somewhere other than the button. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="quiet" size="icon" aria-label={label}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
