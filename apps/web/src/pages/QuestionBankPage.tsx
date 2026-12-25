import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  FilePlus2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { confirmAction } from '../components/ConfirmDialog';
import { EmptyState, ListSkeleton } from '../components/Feedback';
import { Button } from '../components/Button';
import { CandidatePreview } from '../components/CandidatePreview';
import { StatusChip } from '../components/StatusChip';
import { statusLabel } from '../lib/status';
import {
  PortalLayout,
  PortalLoading,
  usePortalSession,
} from '../components/PortalLayout';
import { useToastMessage } from '../components/ToastNotifications';
import type { CandidateQuestion } from '@gdg/shared';

type BankItem = {
  id: string;
  round: string;
  type: string;
  status?: string;
  version: number;
  title: string;
  domain_id: string;
  domain_name?: string;
  subdomain: string | null;
  subdomain_id?: string | null;
  category?: string;
  difficulty?: string;
  tags?: string[];
  duration_seconds?: number;
  author_name?: string;
  revision_number?: number;
  candidate?: CandidateQuestion;
  updated_at?: string;
};
type View = 'mine' | 'approved';
type BankFilters = {
  search: string;
  round: string;
  category: string;
  subdomain: string;
  type: string;
  difficulty: string;
  tag: string;
  author: string;
  from: string;
  to: string;
  minDuration: string;
  maxDuration: string;
};
type BankMeta = {
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
};
const emptyFilters: BankFilters = {
  search: '',
  round: '',
  category: '',
  subdomain: '',
  type: '',
  difficulty: '',
  tag: '',
  author: '',
  from: '',
  to: '',
  minDuration: '',
  maxDuration: '',
};

export function QuestionBankPage() {
  const { session, loading, message } = usePortalSession();
  const isAdmin =
    session?.roles.some(
      (role) => role.role === 'ADMIN' || role.role === 'COMMUNITY_LEAD',
    ) ?? false;
  const isLead =
    session?.roles.some((role) => role.role === 'DOMAIN_LEAD') ?? false;
  const canBrowseApprovedBank = isAdmin || isLead;
  const canViewReviewOutcomes = canBrowseApprovedBank;
  const [view, setView] = useState<View>('mine');
  const [items, setItems] = useState<BankItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const detailRef = useRef<HTMLElement>(null);
  function showQuestion(id: string) {
    setSelectedId(id);
    // On narrow screens the question sits below the list, out of view.
    if (window.matchMedia('(max-width: 920px)').matches)
      window.setTimeout(() => detailRef.current?.scrollIntoView());
  }
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(
    () => new URLSearchParams(window.location.search).get('status') ?? '',
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [bankFilters, setBankFilters] = useState<BankFilters>(emptyFilters);
  const [appliedFilters, setAppliedFilters] =
    useState<BankFilters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [bankMeta, setBankMeta] = useState<BankMeta>({
    page: 1,
    pageSize: 40,
    total: 0,
    pageCount: 0,
  });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [loadingList, setLoadingList] = useState(true);
  const [lateReason, setLateReason] = useState('');
  const [authorizingLate, setAuthorizingLate] = useState(false);
  const [archiveReason, setArchiveReason] = useState('');
  const [archiving, setArchiving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState('');
  useToastMessage(error, () => setError(''), 'error');
  useToastMessage(notice, () => setNotice(''), 'success');
  const [taxonomy, setTaxonomy] = useState<
    Array<{ slug: string; name: string }>
  >([]);
  const [taxonomyError, setTaxonomyError] = useState('');
  const selected = items.find((item) => item.id === selectedId);
  useEffect(() => {
    if (session && !canBrowseApprovedBank && view === 'approved') {
      setView('mine');
      setSelectedIds([]);
    }
  }, [session, canBrowseApprovedBank, view]);
  const loadItems = useCallback(async () => {
    if (!session) return;
    setLoadingList(true);
    setError('');
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: '40',
      });
      if (view === 'approved')
        for (const [key, value] of Object.entries(appliedFilters))
          if (value) params.set(key, value);
      const url =
        view === 'mine'
          ? '/api/v1/questions'
          : `/api/v1/questions/bank?${params}`;
      const response = await fetch(url, { credentials: 'include' });
      const payload = (await response.json()) as {
        data?: BankItem[];
        meta?: BankMeta;
        error?: { message?: string };
      };
      if (!response.ok || !payload.data)
        throw new Error(
          payload.error?.message ?? 'Questions could not be loaded.',
        );
      setItems(payload.data);
      if (payload.meta) setBankMeta(payload.meta);
      setSelectedId((current) =>
        payload.data!.some((item) => item.id === current)
          ? current
          : (payload.data![0]?.id ?? null),
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Questions could not be loaded.',
      );
    } finally {
      setLoadingList(false);
    }
  }, [session, view, page, appliedFilters]);
  useEffect(() => {
    void loadItems();
  }, [loadItems]);
  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch('/api/v1/questions/taxonomy', {
          credentials: 'include',
        });
        const payload = (await response.json()) as {
          data?: Array<{ slug: string; name: string }>;
        };
        if (!response.ok || !payload.data)
          throw new Error('Taxonomy unavailable');
        setTaxonomy(payload.data);
      } catch {
        setTaxonomyError(
          'Subdomain filter options could not be loaded. Refresh the page to try again.',
        );
      }
    })();
  }, []);
  const filtered =
    view === 'approved'
      ? items
      : items.filter(
          (item) =>
            `${item.title} ${item.author_name ?? ''} ${item.domain_name ?? ''} ${item.category ?? ''} ${item.subdomain ?? ''} ${item.round} ${item.type} ${item.status ?? ''}`
              .toLowerCase()
              .includes(search.toLowerCase()) &&
            item.status?.startsWith(statusFilter) !== false,
        );
  const statusOptions = canViewReviewOutcomes
    ? [
        'DRAFT',
        'PENDING_LEAD',
        'PENDING_ADMIN',
        'CHANGES_REQUESTED',
        'REJECTED',
        'APPROVED',
      ]
    : ['DRAFT', 'CHANGES_REQUESTED', 'SUBMITTED'];
  const activeFilterCount = Object.entries(appliedFilters).filter(
    ([key, value]) => key !== 'search' && value,
  ).length;
  const isFiltered = Boolean(
    view === 'approved'
      ? activeFilterCount || appliedFilters.search
      : search || statusFilter,
  );
  function clearFilters() {
    setSearch('');
    setStatusFilter('');
    setBankFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
    setPage(1);
    setSelectedIds([]);
  }
  const canManageSelected =
    isAdmin ||
    Boolean(
      selected &&
      session?.roles.some(
        (role) =>
          role.role === 'DOMAIN_LEAD' &&
          ((selected.round === 'R0' &&
            role.scope === 'R0_GENERAL' &&
            role.domainId === selected.domain_id) ||
            (selected.round === 'R1' &&
              role.scope === 'R1_SUBDOMAIN' &&
              role.subdomainId === selected.subdomain_id)),
      ),
    );
  useEffect(() => {
    setArchiveReason('');
  }, [selectedId]);
  const allPageSelected =
    items.length > 0 && items.every((item) => selectedIds.includes(item.id));
  function applyBankFilters() {
    setPage(1);
    setSelectedIds([]);
    setAppliedFilters(bankFilters);
  }
  function selectBankPage(checked: boolean) {
    const next = checked
      ? [...new Set([...selectedIds, ...items.map((item) => item.id)])]
      : selectedIds.filter((id) => !items.some((item) => item.id === id));
    if (next.length > 500) {
      setError('Exports support up to 500 selected questions at a time.');
      setSelectedIds(next.slice(0, 500));
      return;
    }
    setError('');
    setSelectedIds(next);
  }
  function selectBankItem(id: string, checked: boolean) {
    if (checked && !selectedIds.includes(id) && selectedIds.length >= 500) {
      setError('Exports support up to 500 selected questions at a time.');
      return;
    }
    setError('');
    setSelectedIds((ids) =>
      checked
        ? [...new Set([...ids, id])]
        : ids.filter((itemId) => itemId !== id),
    );
  }
  async function exportSelected(format: 'csv' | 'xlsx') {
    if (!session || selectedIds.length === 0) return;
    setExporting(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/v1/questions/bank/export', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': session.csrfToken,
        },
        body: JSON.stringify({ ids: selectedIds, format }),
      });
      if (!response.ok) {
        const payload = (await response.json()) as {
          error?: { message?: string };
        };
        throw new Error(
          payload.error?.message ??
            'The selected questions could not be exported.',
        );
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `gdg-approved-question-bank.${format}`;
      anchor.click();
      URL.revokeObjectURL(url);
      setNotice(
        `${selectedIds.length} approved question${selectedIds.length === 1 ? '' : 's'} exported to ${format.toUpperCase()}.`,
      );
      setSelectedIds([]);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The selected questions could not be exported.',
      );
    } finally {
      setExporting(false);
    }
  }
  async function allowLateSubmission() {
    if (!session || !selected || authorizingLate) return;
    if (lateReason.trim().length < 10) {
      setError(
        'Enter a reason of at least 10 characters to authorize this late submission.',
      );
      return;
    }
    setAuthorizingLate(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(
        `/api/v1/questions/${selected.id}/late-submit-exception`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'x-csrf-token': session.csrfToken,
          },
          body: JSON.stringify({
            expectedVersion: selected.version,
            reason: lateReason.trim(),
          }),
        },
      );
      const payload = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok)
        throw new Error(
          payload.error?.message ??
            'The late submission could not be authorized.',
        );
      setNotice(
        'Late submission exception recorded. The question is now routed through normal lead review.',
      );
      setLateReason('');
      await loadItems();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The late submission could not be authorized.',
      );
    } finally {
      setAuthorizingLate(false);
    }
  }

  async function archiveQuestion() {
    if (!session || !selected || archiving) return;
    if (archiveReason.trim().length < 10) {
      setError(
        'Enter a reason of at least 10 characters to archive this question.',
      );
      return;
    }
    if (
      !(await confirmAction({
        title: 'Archive this question?',
        message: `“${selected.title}” leaves the portal’s lists and exports. Its history and any previous Google Sheets export are kept.`,
        confirmLabel: 'Archive question',
        danger: true,
      }))
    )
      return;
    setArchiving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/v1/questions/${selected.id}/archive`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': session.csrfToken,
        },
        body: JSON.stringify({ reason: archiveReason.trim() }),
      });
      const payload = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok)
        throw new Error(
          payload.error?.message ?? 'The question could not be archived.',
        );
      setNotice(
        'Question archived. Its audit history and previous Sheets export are retained.',
      );
      setArchiveReason('');
      await loadItems();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The question could not be archived.',
      );
    } finally {
      setArchiving(false);
    }
  }

  async function deleteDraft() {
    if (
      !session ||
      !selected ||
      selected.status !== 'DRAFT' ||
      !(await confirmAction({
        title: 'Delete this draft?',
        message: `“${selected.title}” will be removed from your workspace.`,
        confirmLabel: 'Delete draft',
        danger: true,
      }))
    )
      return;
    setDeleting(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/v1/questions/${selected.id}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'x-csrf-token': session.csrfToken },
      });
      const payload = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok)
        throw new Error(
          payload.error?.message ?? 'The draft could not be deleted.',
        );
      setNotice('Draft deleted.');
      await loadItems();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The draft could not be deleted.',
      );
    } finally {
      setDeleting(false);
    }
  }

  if (loading || !session)
    return <PortalLoading loading={loading} message={message} />;
  return (
    <PortalLayout session={session} active="bank" title="Question bank">
      <div className="content-wrap bank-page">
        <div className="page-heading">
          <div>
            <h1>{canBrowseApprovedBank ? 'Question bank' : 'My questions'}</h1>
          </div>
          <a className="submit-button" href="/questions/new">
            <FilePlus2 size={18} aria-hidden="true" /> Write a question
          </a>
        </div>
        <form
          className="bank-toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            if (view === 'approved') applyBankFilters();
          }}
        >
          <div className="view-switch" role="group" aria-label="Question list">
            <button
              type="button"
              aria-pressed={view === 'mine'}
              onClick={() => {
                setView('mine');
                setPage(1);
                setSelectedIds([]);
              }}
            >
              {isAdmin ? 'All questions' : 'My questions'}
            </button>
            {canBrowseApprovedBank && (
              <button
                type="button"
                aria-pressed={view === 'approved'}
                onClick={() => {
                  setView('approved');
                  setPage(1);
                  setSelectedIds([]);
                }}
              >
                Approved bank
              </button>
            )}
          </div>
          {view === 'mine' ? (
            <>
              <label className="search-field">
                <Search size={18} />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Find a question…"
                  aria-label="Search questions"
                />
              </label>
              <label className="filter-select">
                <select
                  aria-label="Status"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                >
                  <option value="">All statuses</option>
                  {statusOptions.map((status) => (
                    <option key={status} value={status}>
                      {statusLabel(status)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="search-field">
                <Search size={18} />
                <input
                  value={bankFilters.search}
                  onChange={(event) =>
                    setBankFilters({
                      ...bankFilters,
                      search: event.target.value,
                    })
                  }
                  placeholder="Search title or question text…"
                  aria-label="Search approved questions"
                />
              </label>
              <Button type="submit" variant="secondary">
                Search
              </Button>
              <Button
                variant="secondary"
                aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((value) => !value)}
              >
                <SlidersHorizontal size={16} aria-hidden="true" /> Filters
                {activeFilterCount > 0 && ` (${activeFilterCount})`}
              </Button>
            </>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="Refresh questions"
            title="Refresh questions"
            disabled={loadingList}
            onClick={() => void loadItems()}
          >
            <RefreshCw size={17} />
          </button>
        </form>
        {view === 'approved' && filtersOpen && (
          <>
            {taxonomyError && (
              <p className="portal-notice warning" role="status">
                {taxonomyError}
              </p>
            )}
            <form
              className="bank-filter-panel"
              aria-label="Approved bank filters"
              onSubmit={(event) => {
                event.preventDefault();
                applyBankFilters();
              }}
            >
              <label className="filter-select">
                <span>Round</span>
                <select
                  value={bankFilters.round}
                  onChange={(event) =>
                    setBankFilters({
                      ...bankFilters,
                      round: event.target.value,
                    })
                  }
                >
                  <option value="">All rounds</option>
                  <option value="R0">Round 0</option>
                  <option value="R1">Round 1</option>
                </select>
              </label>
              <label className="filter-select">
                <span>Category</span>
                <select
                  value={bankFilters.category}
                  onChange={(event) =>
                    setBankFilters({
                      ...bankFilters,
                      category: event.target.value,
                    })
                  }
                >
                  <option value="">All categories</option>
                  <option value="TECHNICAL">Technical</option>
                  <option value="DESIGN">Design</option>
                  <option value="MANAGEMENT">Management</option>
                </select>
              </label>
              <label className="filter-select">
                <span>Subdomain</span>
                <select
                  value={bankFilters.subdomain}
                  onChange={(event) =>
                    setBankFilters({
                      ...bankFilters,
                      subdomain: event.target.value,
                    })
                  }
                >
                  <option value="">All subdomains</option>
                  {taxonomy.map((item) => (
                    <option key={item.slug} value={item.slug}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="filter-select">
                <span>Type</span>
                <select
                  value={bankFilters.type}
                  onChange={(event) =>
                    setBankFilters({ ...bankFilters, type: event.target.value })
                  }
                >
                  <option value="">All types</option>
                  <option value="MCQ">MCQ</option>
                  <option value="WRITTEN">Written</option>
                </select>
              </label>
              <label className="filter-select">
                <span>Difficulty</span>
                <select
                  value={bankFilters.difficulty}
                  onChange={(event) =>
                    setBankFilters({
                      ...bankFilters,
                      difficulty: event.target.value,
                    })
                  }
                >
                  <option value="">All levels</option>
                  <option value="EASY">Easy</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HARD">Hard</option>
                </select>
              </label>
              <label className="filter-select">
                <span>Tag</span>
                <input
                  value={bankFilters.tag}
                  onChange={(event) =>
                    setBankFilters({ ...bankFilters, tag: event.target.value })
                  }
                  placeholder="Exact tag"
                />
              </label>
              {isAdmin && (
                <label className="filter-select">
                  <span>Author</span>
                  <input
                    value={bankFilters.author}
                    onChange={(event) =>
                      setBankFilters({
                        ...bankFilters,
                        author: event.target.value,
                      })
                    }
                    placeholder="Name or email"
                  />
                </label>
              )}
              <label className="filter-select">
                <span>Approved from</span>
                <input
                  type="date"
                  value={bankFilters.from.slice(0, 10)}
                  onChange={(event) =>
                    setBankFilters({
                      ...bankFilters,
                      from: event.target.value
                        ? `${event.target.value}T00:00:00.000Z`
                        : '',
                    })
                  }
                />
              </label>
              <label className="filter-select">
                <span>Approved through</span>
                <input
                  type="date"
                  value={bankFilters.to.slice(0, 10)}
                  onChange={(event) =>
                    setBankFilters({
                      ...bankFilters,
                      to: event.target.value
                        ? `${event.target.value}T00:00:00.000Z`
                        : '',
                    })
                  }
                />
              </label>
              <label className="filter-select">
                <span>Shortest time (seconds)</span>
                <input
                  type="number"
                  min="1"
                  value={bankFilters.minDuration}
                  onChange={(event) =>
                    setBankFilters({
                      ...bankFilters,
                      minDuration: event.target.value,
                    })
                  }
                />
              </label>
              <label className="filter-select">
                <span>Longest time (seconds)</span>
                <input
                  type="number"
                  min="1"
                  value={bankFilters.maxDuration}
                  onChange={(event) =>
                    setBankFilters({
                      ...bankFilters,
                      maxDuration: event.target.value,
                    })
                  }
                />
              </label>
              <div className="bank-filter-actions">
                <Button type="submit" variant="primary">
                  Apply filters
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setBankFilters(emptyFilters);
                    setAppliedFilters(emptyFilters);
                    setPage(1);
                    setSelectedIds([]);
                  }}
                >
                  Clear
                </Button>
              </div>
            </form>
          </>
        )}
        {view === 'approved' && (
          <div className="bank-bulk-toolbar">
            <label>
              <input
                type="checkbox"
                checked={allPageSelected}
                onChange={(event) => selectBankPage(event.target.checked)}
              />{' '}
              Select this page
            </label>
            <span>
              {selectedIds.length} of {bankMeta.total} selected
              {selectedIds.length >= 500 ? ' (the most you can export)' : ''}
            </span>
            <div className="bank-export-actions">
              <Button
                variant="secondary"
                busy={exporting}
                disabled={!selectedIds.length}
                onClick={() => void exportSelected('csv')}
              >
                <Download size={16} /> Export CSV
              </Button>
              <Button
                variant="secondary"
                busy={exporting}
                disabled={!selectedIds.length}
                onClick={() => void exportSelected('xlsx')}
              >
                <Download size={16} /> Export XLSX
              </Button>
            </div>
          </div>
        )}
        <div className="bank-workspace">
          <aside
            className="bank-list"
            aria-label={
              view === 'mine' ? 'Your questions' : 'Accessible questions'
            }
          >
            {loadingList ? (
              <ListSkeleton label="Loading questions" rows={6} />
            ) : filtered.length ? (
              filtered.map((item) => (
                <div className="bank-row" key={item.id}>
                  {view === 'approved' && (
                    <input
                      type="checkbox"
                      aria-label={`Select ${item.title} for export`}
                      checked={selectedIds.includes(item.id)}
                      onChange={(event) =>
                        selectBankItem(item.id, event.target.checked)
                      }
                    />
                  )}
                  <button
                    type="button"
                    className={`bank-item ${selectedId === item.id ? 'selected' : ''}`}
                    onClick={() => showQuestion(item.id)}
                  >
                    <strong>{item.title}</strong>
                    <span>
                      {item.round === 'R0' ? 'Round 0' : 'Round 1'},{' '}
                      {item.subdomain ?? item.domain_name ?? 'no domain'}
                      {item.difficulty
                        ? `, ${item.difficulty.toLowerCase()}`
                        : ''}
                    </span>
                    {item.author_name && <span>{item.author_name}</span>}
                    {item.status && view === 'mine' && (
                      <StatusChip status={item.status} />
                    )}
                  </button>
                </div>
              ))
            ) : (
              <EmptyState
                icon={<BookOpenCheck size={26} aria-hidden="true" />}
                title={
                  isFiltered
                    ? 'No matching questions'
                    : view === 'mine'
                      ? 'No questions yet'
                      : 'No approved questions yet'
                }
                action={
                  isFiltered ? (
                    <Button onClick={clearFilters}>
                      Clear search and filters
                    </Button>
                  ) : view === 'mine' ? (
                    <a className="secondary-action" href="/questions/new">
                      Write a question
                    </a>
                  ) : undefined
                }
              >
                {isFiltered
                  ? 'Nothing here fits your search and filters.'
                  : view === 'mine'
                    ? 'Start a draft and it will appear here.'
                    : 'Approved questions available to your role will appear here.'}
              </EmptyState>
            )}
            {view === 'approved' && bankMeta.pageCount > 1 && (
              <nav className="bank-pagination" aria-label="Approved bank pages">
                <Button
                  variant="secondary"
                  disabled={page <= 1 || loadingList}
                  onClick={() => setPage((current) => current - 1)}
                >
                  <ChevronLeft size={16} /> Previous
                </Button>
                <span>
                  Page {bankMeta.page} of {bankMeta.pageCount}
                </span>
                <Button
                  variant="secondary"
                  disabled={page >= bankMeta.pageCount || loadingList}
                  onClick={() => setPage((current) => current + 1)}
                >
                  Next <ChevronRight size={16} />
                </Button>
              </nav>
            )}
          </aside>
          <section className="bank-detail" ref={detailRef}>
            {selected ? (
              <>
                {selected.candidate ? (
                  <>
                    <div className="bank-detail-actions">
                      <h2>Candidate view</h2>
                      {view === 'mine' && (
                        <a
                          className="secondary-action"
                          href={`/questions/${selected.id}`}
                        >
                          Open editor
                        </a>
                      )}
                      {view === 'approved' &&
                        isAdmin &&
                        selected.status === 'APPROVED' && (
                          <a
                            className="secondary-action"
                            href={`/questions/${selected.id}`}
                          >
                            Edit question
                          </a>
                        )}
                    </div>
                    <CandidatePreview question={selected.candidate} />
                  </>
                ) : (
                  <div className="empty-state">
                    <BookOpenCheck size={28} />
                    <strong>{selected.title}</strong>
                    <StatusChip status={selected.status} />
                    <p>Open the question to see and edit the latest version.</p>
                    <a
                      className="submit-button"
                      href={`/questions/${selected.id}`}
                    >
                      Open question
                    </a>
                    {view === 'mine' && selected.status === 'DRAFT' && (
                      <Button
                        variant="danger"
                        busy={deleting}
                        onClick={() => void deleteDraft()}
                      >
                        <Trash2 size={16} />
                        Delete draft
                      </Button>
                    )}
                  </div>
                )}
                {canManageSelected &&
                  view === 'mine' &&
                  selected.status === 'DRAFT' && (
                    <details className="manage-action">
                      <summary>Allow a late submission</summary>
                      <p>
                        This action requires a reason and sends the question
                        through its normal lead review.
                      </p>
                      <label className="field">
                        <span>Exception reason</span>
                        <textarea
                          rows={3}
                          maxLength={1000}
                          value={lateReason}
                          onChange={(event) =>
                            setLateReason(event.target.value)
                          }
                          aria-describedby="late-reason-help"
                        />
                      </label>
                      <p id="late-reason-help" className="field-hint">
                        Enter at least 10 characters. {lateReason.trim().length}
                        /1000
                      </p>
                      <Button
                        variant="secondary"
                        busy={authorizingLate}
                        onClick={() => void allowLateSubmission()}
                      >
                        Allow and send for review
                      </Button>
                    </details>
                  )}
                {canManageSelected && (
                  <details className="manage-action">
                    <summary>Archive this question</summary>
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void archiveQuestion();
                      }}
                    >
                      <p>
                        Removes it from portal lists and exports while
                        preserving audit history. Previous Google Sheets exports
                        are retained.
                      </p>
                      <label className="field">
                        <span>Reason for archiving</span>
                        <textarea
                          rows={3}
                          maxLength={1000}
                          value={archiveReason}
                          onChange={(event) =>
                            setArchiveReason(event.target.value)
                          }
                          aria-describedby="archive-reason-help"
                        />
                      </label>
                      <p id="archive-reason-help" className="field-hint">
                        Enter at least 10 characters.{' '}
                        {archiveReason.trim().length}/1000
                      </p>
                      <Button type="submit" variant="danger" busy={archiving}>
                        Archive question
                      </Button>
                    </form>
                  </details>
                )}
              </>
            ) : (
              <div className="empty-state">
                <BookOpenCheck size={28} />
                <strong>Select a question</strong>
                <p>You’ll see it here as candidates do.</p>
              </div>
            )}
          </section>
        </div>
      </div>
    </PortalLayout>
  );
}
