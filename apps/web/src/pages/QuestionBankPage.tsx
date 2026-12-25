import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FilePlus2,
  PencilLine,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { SearchField } from '../components/SearchField';
import { confirmAction } from '../components/ConfirmDialog';
import { EmptyState, ListSkeleton } from '../components/Feedback';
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
import { Button, ButtonLink } from '../components/Button';
import { Toggle } from '@/components/ui/toggle';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Choice } from '../components/Choice';
import { RowMenu } from '../components/DataTable';
import { DateTimeField } from '../components/DateTimeField';
import { IconButton } from '../components/IconButton';
import { PickItem } from '../components/ListItem';
import {
  matchesQuestion,
  NO_LIST_FILTERS,
  type ListFilters,
} from '../lib/bank-filter';
import { CheckField, FormField } from '../components/FormField';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { DisclosureTrigger } from '../components/Disclosure';
import { Textarea } from '@/components/ui/textarea';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';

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

const ROUNDS = [
  { value: 'R0', label: 'Round 0' },
  { value: 'R1', label: 'Round 1' },
];
/** The most questions the server lists at once outside the approved bank. */
const LIST_LIMIT = 200;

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
  // Which question has its late submission or archive form open.
  const [managing, setManaging] = useState<{
    id: string;
    form: 'late' | 'archive';
  } | null>(null);
  const focusReason = useRef(false);
  function manage(id: string, form: 'late' | 'archive') {
    showQuestion(id);
    setManaging({ id, form });
    focusReason.current = true;
  }
  const managed = (form: 'late' | 'archive') => ({
    open: managing?.id === selectedId && managing?.form === form,
    onOpenChange: (open: boolean) =>
      setManaging(open && selectedId ? { id: selectedId, form } : null),
  });
  function showQuestion(id: string) {
    setSelectedId(id);
    // On narrow screens the question sits below the list, out of view.
    if (window.matchMedia('(max-width: 920px)').matches)
      window.setTimeout(() => detailRef.current?.scrollIntoView());
  }
  const [listFilters, setListFilters] = useState<ListFilters>(() => ({
    ...NO_LIST_FILTERS,
    status: new URLSearchParams(window.location.search).get('status') ?? '',
  }));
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
  const [loadFailed, setLoadFailed] = useState(false);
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
    setLoadFailed(false);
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
      setItems([]);
      setLoadFailed(true);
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
      : items.filter((item) => matchesQuestion(item, listFilters));
  const domains = [
    ...new Map(
      items.map((item) => [item.domain_id, item.domain_name ?? 'No domain']),
    ),
  ]
    .map(([value, label]) => ({ value, label }))
    .sort((left, right) => left.label.localeCompare(right.label));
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
      : Object.values(listFilters).some(Boolean),
  );
  function clearFilters() {
    setListFilters(NO_LIST_FILTERS);
    setBankFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
    setPage(1);
    setSelectedIds([]);
  }
  const canManage = (item: BankItem) =>
    isAdmin ||
    Boolean(
      session?.roles.some(
        (role) =>
          role.role === 'DOMAIN_LEAD' &&
          ((item.round === 'R0' &&
            role.scope === 'R0_GENERAL' &&
            role.domainId === item.domain_id) ||
            (item.round === 'R1' &&
              role.scope === 'R1_SUBDOMAIN' &&
              role.subdomainId === item.subdomain_id)),
      ),
    );
  useEffect(() => {
    setArchiveReason('');
    setLateReason('');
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

  async function deleteDraft(item: BankItem) {
    if (
      !session ||
      deleting ||
      item.status !== 'DRAFT' ||
      !(await confirmAction({
        title: 'Delete this draft?',
        message: `“${item.title}” will be removed from your workspace.`,
        confirmLabel: 'Delete draft',
        danger: true,
      }))
    )
      return;
    setDeleting(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/v1/questions/${item.id}`, {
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

  function rowActions(item: BankItem) {
    const canOpen = view === 'mine' || (isAdmin && item.status === 'APPROVED');
    const canDelete = view === 'mine' && item.status === 'DRAFT';
    const canArchive = canManage(item);
    if (!canOpen && !canArchive) return null;
    return (
      <RowMenu
        label={`Actions for ${item.title}`}
        onCloseAutoFocus={(event) => {
          if (!focusReason.current) return;
          focusReason.current = false;
          event.preventDefault();
          const reason = document.getElementById('manage-reason');
          reason?.scrollIntoView({ block: 'center' });
          reason?.focus({ preventScroll: true });
        }}
      >
        {canOpen && (
          <DropdownMenuItem asChild>
            <a className="no-underline" href={`/questions/${item.id}`}>
              <PencilLine aria-hidden="true" /> Open question
            </a>
          </DropdownMenuItem>
        )}
        {canDelete && canArchive && (
          <DropdownMenuItem onSelect={() => manage(item.id, 'late')}>
            <Clock aria-hidden="true" /> Allow a late submission
          </DropdownMenuItem>
        )}
        {canArchive && (
          <DropdownMenuItem onSelect={() => manage(item.id, 'archive')}>
            <Archive aria-hidden="true" /> Archive
          </DropdownMenuItem>
        )}
        {canDelete && (
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => void deleteDraft(item)}
          >
            <Trash2 aria-hidden="true" /> Delete draft
          </DropdownMenuItem>
        )}
      </RowMenu>
    );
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
          <ButtonLink variant="primary" href="/questions/new">
            <FilePlus2 size={18} aria-hidden="true" /> Write a question
          </ButtonLink>
        </div>
        <form
          className="bank-toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            if (view === 'approved') applyBankFilters();
          }}
        >
          <div className="view-switch" role="group" aria-label="Question list">
            <Toggle
              pressed={view === 'mine'}
              onPressedChange={() => {
                setView('mine');
                setPage(1);
                setSelectedIds([]);
              }}
            >
              {isAdmin ? 'All questions' : 'My questions'}
            </Toggle>
            {canBrowseApprovedBank && (
              <Toggle
                pressed={view === 'approved'}
                onPressedChange={() => {
                  setView('approved');
                  setPage(1);
                  setSelectedIds([]);
                }}
              >
                Approved bank
              </Toggle>
            )}
          </div>
          {view === 'mine' ? (
            <>
              <SearchField
                value={listFilters.search}
                onChange={(event) =>
                  setListFilters({ ...listFilters, search: event.target.value })
                }
                placeholder="Find a question…"
                aria-label="Search questions"
              />
              <div className="filter-select">
                <Choice
                  aria-label="Status"
                  value={listFilters.status}
                  onChange={(status) =>
                    setListFilters({ ...listFilters, status })
                  }
                  options={[
                    { value: '', label: 'Any status' },
                    ...statusOptions.map((status) => ({
                      value: status,
                      label: statusLabel(status),
                    })),
                  ]}
                />
              </div>
              <div className="filter-select">
                <Choice
                  aria-label="Round"
                  value={listFilters.round}
                  onChange={(round) =>
                    setListFilters({ ...listFilters, round })
                  }
                  options={[{ value: '', label: 'Any round' }, ...ROUNDS]}
                />
              </div>
              {domains.length > 1 && (
                <div className="filter-select">
                  <Choice
                    aria-label="Domain"
                    value={listFilters.domain}
                    onChange={(domain) =>
                      setListFilters({ ...listFilters, domain })
                    }
                    options={[{ value: '', label: 'Any domain' }, ...domains]}
                  />
                </div>
              )}
            </>
          ) : (
            <>
              <SearchField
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
          <IconButton
            label="Refresh questions"
            disabled={loadingList}
            onClick={() => void loadItems()}
          >
            <RefreshCw size={17} />
          </IconButton>
        </form>
        {view === 'approved' && filtersOpen && (
          <>
            {taxonomyError && (
              <Alert variant="warning" className="mb-4" role="status">
                <AlertDescription>{taxonomyError}</AlertDescription>
              </Alert>
            )}
            <form
              className="bank-filter-panel"
              aria-label="Approved bank filters"
              onSubmit={(event) => {
                event.preventDefault();
                applyBankFilters();
              }}
            >
              <FormField className="filter-select">
                <span>Round</span>
                <Choice
                  value={bankFilters.round}
                  onChange={(round) =>
                    setBankFilters({ ...bankFilters, round })
                  }
                  options={[{ value: '', label: 'All rounds' }, ...ROUNDS]}
                />
              </FormField>
              <FormField className="filter-select">
                <span>Category</span>
                <Choice
                  value={bankFilters.category}
                  onChange={(category) =>
                    setBankFilters({ ...bankFilters, category })
                  }
                  options={[
                    { value: '', label: 'All categories' },
                    { value: 'TECHNICAL', label: 'Technical' },
                    { value: 'DESIGN', label: 'Design' },
                    { value: 'MANAGEMENT', label: 'Management' },
                  ]}
                />
              </FormField>
              <FormField className="filter-select">
                <span>Subdomain</span>
                <Choice
                  value={bankFilters.subdomain}
                  onChange={(subdomain) =>
                    setBankFilters({ ...bankFilters, subdomain })
                  }
                  options={[
                    { value: '', label: 'All subdomains' },
                    ...taxonomy.map((item) => ({
                      value: item.slug,
                      label: item.name,
                    })),
                  ]}
                />
              </FormField>
              <FormField className="filter-select">
                <span>Type</span>
                <Choice
                  value={bankFilters.type}
                  onChange={(type) => setBankFilters({ ...bankFilters, type })}
                  options={[
                    { value: '', label: 'All types' },
                    { value: 'MCQ', label: 'Multiple choice' },
                    { value: 'WRITTEN', label: 'Written' },
                  ]}
                />
              </FormField>
              <FormField className="filter-select">
                <span>Difficulty</span>
                <Choice
                  value={bankFilters.difficulty}
                  onChange={(difficulty) =>
                    setBankFilters({ ...bankFilters, difficulty })
                  }
                  options={[
                    { value: '', label: 'All levels' },
                    { value: 'EASY', label: 'Easy' },
                    { value: 'MEDIUM', label: 'Medium' },
                    { value: 'HARD', label: 'Hard' },
                  ]}
                />
              </FormField>
              <FormField className="filter-select">
                <span>Tag</span>
                <Input
                  value={bankFilters.tag}
                  onChange={(event) =>
                    setBankFilters({ ...bankFilters, tag: event.target.value })
                  }
                  placeholder="Exact tag"
                />
              </FormField>
              {isAdmin && (
                <FormField className="filter-select">
                  <span>Author</span>
                  <Input
                    value={bankFilters.author}
                    onChange={(event) =>
                      setBankFilters({
                        ...bankFilters,
                        author: event.target.value,
                      })
                    }
                    placeholder="Name or email"
                  />
                </FormField>
              )}
              <FormField className="filter-select">
                <span>Approved from</span>
                <DateTimeField
                  dateOnly
                  label="Approved from"
                  value={bankFilters.from.slice(0, 10)}
                  onChange={(day) =>
                    setBankFilters({
                      ...bankFilters,
                      from: day ? `${day}T00:00:00.000Z` : '',
                    })
                  }
                />
              </FormField>
              <FormField className="filter-select">
                <span>Approved through</span>
                <DateTimeField
                  dateOnly
                  label="Approved through"
                  value={bankFilters.to.slice(0, 10)}
                  onChange={(day) =>
                    setBankFilters({
                      ...bankFilters,
                      to: day ? `${day}T00:00:00.000Z` : '',
                    })
                  }
                />
              </FormField>
              <FormField className="filter-select">
                <span>Shortest time (seconds)</span>
                <Input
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
              </FormField>
              <FormField className="filter-select">
                <span>Longest time (seconds)</span>
                <Input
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
              </FormField>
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
            <CheckField>
              <Checkbox
                checked={allPageSelected}
                onCheckedChange={(checked) => selectBankPage(checked === true)}
              />{' '}
              Select this page
            </CheckField>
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
        {view === 'mine' && !loadingList && !loadFailed && items.length > 0 && (
          <div className="mb-3 flex min-h-8.5 flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            <span role="status">
              {filtered.length}{' '}
              {filtered.length === 1 ? 'question' : 'questions'}
              {items.length >= LIST_LIMIT && `, from the latest ${LIST_LIMIT}`}
            </span>
            {isFiltered && filtered.length > 0 && (
              <Button variant="quiet" size="compact" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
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
            ) : loadFailed ? (
              <EmptyState
                role="alert"
                title="Questions could not be loaded"
                action={
                  <Button onClick={() => void loadItems()}>Try again</Button>
                }
              >
                Check your connection, then try again.
              </EmptyState>
            ) : filtered.length ? (
              filtered.map((item) => (
                <div className="bank-row" key={item.id}>
                  {view === 'approved' && (
                    <Checkbox
                      aria-label={`Select ${item.title} for export`}
                      checked={selectedIds.includes(item.id)}
                      onCheckedChange={(checked) =>
                        selectBankItem(item.id, checked === true)
                      }
                    />
                  )}
                  <PickItem
                    selected={selectedId === item.id}
                    title={item.title}
                    className="min-w-0 flex-1 aria-[current=true]:**:data-[slot=badge]:bg-card"
                    onClick={() => showQuestion(item.id)}
                  >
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
                  </PickItem>
                  {rowActions(item)}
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
                    <ButtonLink href="/questions/new">
                      Write a question
                    </ButtonLink>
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
                        <ButtonLink href={`/questions/${selected.id}`}>
                          Open editor
                        </ButtonLink>
                      )}
                      {view === 'approved' &&
                        isAdmin &&
                        selected.status === 'APPROVED' && (
                          <ButtonLink href={`/questions/${selected.id}`}>
                            Edit question
                          </ButtonLink>
                        )}
                    </div>
                    <CandidatePreview question={selected.candidate} />
                  </>
                ) : (
                  <EmptyState
                    icon={<BookOpenCheck />}
                    title={selected.title}
                    action={
                      <>
                        <StatusChip status={selected.status} />
                        <ButtonLink
                          variant="primary"
                          href={`/questions/${selected.id}`}
                        >
                          Open question
                        </ButtonLink>
                        {view === 'mine' && selected.status === 'DRAFT' && (
                          <Button
                            variant="danger"
                            busy={deleting}
                            onClick={() => void deleteDraft(selected)}
                          >
                            <Trash2 size={16} />
                            Delete draft
                          </Button>
                        )}
                      </>
                    }
                  >
                    Open the question to see and edit the latest version.
                  </EmptyState>
                )}
                {canManage(selected) &&
                  view === 'mine' &&
                  selected.status === 'DRAFT' && (
                    <Collapsible className="manage-action" {...managed('late')}>
                      <DisclosureTrigger>
                        Allow a late submission
                      </DisclosureTrigger>
                      <CollapsibleContent>
                        <p>
                          This action requires a reason and sends the question
                          through its normal lead review.
                        </p>
                        <FormField>
                          <span>Exception reason</span>
                          <Textarea
                            id="manage-reason"
                            rows={3}
                            maxLength={1000}
                            value={lateReason}
                            onChange={(event) =>
                              setLateReason(event.target.value)
                            }
                            aria-describedby="late-reason-help"
                          />
                        </FormField>
                        <p id="late-reason-help" className="field-hint">
                          Enter at least 10 characters.{' '}
                          {lateReason.trim().length}
                          /1000
                        </p>
                        <Button
                          variant="secondary"
                          busy={authorizingLate}
                          onClick={() => void allowLateSubmission()}
                        >
                          Allow and send for review
                        </Button>
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                {canManage(selected) && (
                  <Collapsible
                    className="manage-action"
                    {...managed('archive')}
                  >
                    <DisclosureTrigger>Archive this question</DisclosureTrigger>
                    <CollapsibleContent>
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          void archiveQuestion();
                        }}
                      >
                        <p>
                          Removes it from portal lists and exports while
                          preserving audit history. Previous Google Sheets
                          exports are retained.
                        </p>
                        <FormField>
                          <span>Reason for archiving</span>
                          <Textarea
                            id="manage-reason"
                            rows={3}
                            maxLength={1000}
                            value={archiveReason}
                            onChange={(event) =>
                              setArchiveReason(event.target.value)
                            }
                            aria-describedby="archive-reason-help"
                          />
                        </FormField>
                        <p id="archive-reason-help" className="field-hint">
                          Enter at least 10 characters.{' '}
                          {archiveReason.trim().length}/1000
                        </p>
                        <Button type="submit" variant="danger" busy={archiving}>
                          Archive question
                        </Button>
                      </form>
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </>
            ) : (
              <EmptyState icon={<BookOpenCheck />} title="Select a question">
                You’ll see it here as candidates do.
              </EmptyState>
            )}
          </section>
        </div>
      </div>
    </PortalLayout>
  );
}
