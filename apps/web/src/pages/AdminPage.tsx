import { confirmAction } from '../components/ConfirmDialog';
import { Button } from '../components/Button';
import { ListSkeleton } from '../components/Feedback';
import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  RefreshCw,
  Save,
  Settings,
  Users,
  UserPlus,
  ClipboardList,
  Table2,
  Search,
  LayoutGrid,
  List,
  Trash2,
  Link2,
} from 'lucide-react';
import {
  notifySuccess,
  useToastMessage,
} from '../components/ToastNotifications';
import { humanize, statusLabel, statusTone } from '../lib/status';
import {
  NoAccess,
  PortalLayout,
  PortalLoading,
  usePortalSession,
} from '../components/PortalLayout';

const TAB_IDS = [
  'overview',
  'allowlist',
  'people',
  'rounds',
  'taxonomy',
  'policies',
  'sheets',
  'recruitment',
  'audit',
] as const;
type Tab = (typeof TAB_IDS)[number];
type ApiError = {
  error?: {
    message?: string;
    fields?: Array<{ path: string; message: string }>;
  };
};
class AdminRequestError extends Error {
  constructor(
    message: string,
    readonly fields?: Array<{ path: string; message: string }>,
  ) {
    super(message);
  }
}
type UserRecord = {
  id: string;
  email: string;
  display_name: string;
  enabled: boolean;
  cohort_key: string | null;
  roles: Array<{
    role: string;
    scope?: string;
    domainId?: string | null;
    domainSlug?: string | null;
    domainName?: string | null;
    subdomainId?: string | null;
    subdomainSlug?: string | null;
  }>;
};
type Policy = {
  id: string;
  round: 'R0' | 'R1';
  scope_type: 'ROUND' | 'DOMAIN' | 'SUBDOMAIN' | 'COHORT';
  domain_slug: string | null;
  subdomain_slug: string | null;
  cohort_key: string | null;
  timezone: string;
  min_count: number;
  recommended_count: number | null;
  counting_rule: 'SUBMITTED' | 'LEAD_APPROVED' | 'FULLY_APPROVED';
  opens_at: string | null;
  deadline: string | null;
  late_submission_rule: 'CLOSE' | 'WARN' | 'ADMIN_EXCEPTION';
  revision_after_deadline_rule: 'ALLOW' | 'ADMIN_EXCEPTION';
  enabled: boolean;
};
type AllowEntry = {
  email: string;
  enabled: boolean;
  approved_by_name: string | null;
  created_at: string;
};
type AllowlistData = { entries: AllowEntry[]; allowedDomains: string[] };
type Job = {
  id: string;
  question_id: string;
  revision_id: string;
  status: string;
  attempts: number;
  last_error: string | null;
  next_attempt_at: string;
  synced_at: string | null;
};
type RecruitmentAdminState = {
  configured: boolean;
  enabled: boolean;
  environment: string;
  mappings: Array<{ object_type: 'DOMAIN' | 'SUBDOMAIN'; questiondesk_id: string; recruitment_id: string; target_label: string; source_slug: string | null; source_name: string | null; subdomain_slug: string | null; subdomain_name: string | null }>;
  jobs: Array<{ id: string; source_batch_id: string; status: string; item_count: number; attempts: number; last_error_code: string | null; created_at: string }>;
  withdrawals: Array<{ id: string; source_operation_id: string; source_question_id: string; scope: string; status: string; attempts: number; last_error_code: string | null; created_at: string }>;
};
type RecruitmentCatalog = {
  targets: Array<{ object_type: 'DOMAIN' | 'SUBDOMAIN'; target_id: string; slug: string; name: string; parent_target_id: string | null; enabled: boolean }>;
  sources: Array<{ object_type: 'DOMAIN' | 'SUBDOMAIN'; questiondesk_id: string; slug: string; name: string; parent_id: string | null }>;
  mappings: Array<{ object_type: 'DOMAIN' | 'SUBDOMAIN'; questiondesk_id: string; recruitment_id: string }>;
};
type AuditEntry = {
  id: string;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: Record<string, unknown>;
  created_at: string;
};
type TaxonomyRow = {
  domain_id: string;
  domain_slug: string;
  domain_name: string;
  category: 'TECHNICAL' | 'DESIGN' | 'MANAGEMENT';
  domain_enabled: boolean;
  domain_sort_order: number;
  subdomain_id: string | null;
  subdomain_slug: string | null;
  subdomain_name: string | null;
  subdomain_enabled: boolean | null;
  subdomain_sort_order: number | null;
};
type RoundSetting = {
  code: 'R0' | 'R1';
  label: string;
  enabled: boolean;
  allowed_types: Array<'MCQ' | 'CODING' | 'WRITTEN'>;
  mcq_answer_modes: Array<'single' | 'multiple'>;
  difficulty_marks: { EASY: number; MEDIUM: number; HARD: number } | null;
  eligible_subdomain_ids: string[];
  min_duration_seconds: number;
  max_duration_seconds: number;
  open_at: string | null;
  close_at: string | null;
  timezone: string;
};
const roundFieldLabels: Record<string, string> = {
  timezone: 'Schedule time zone',
  minDurationSeconds: 'Minimum question time',
  maxDurationSeconds: 'Maximum question time',
  openAt: 'Submission opening time',
  closeAt: 'Submission closing time',
  allowedTypes: 'Question formats',
  mcqAnswerModes: 'MCQ answer formats',
  difficultyMarks: 'Marks by difficulty',
  eligibleSubdomainIds: 'Eligible Round 1 subdomains',
};
type PolicyForm = {
  round: '' | 'R0' | 'R1';
  scopeType: '' | Policy['scope_type'];
  domainSlug: string;
  subdomainSlug: string;
  cohortKey: string;
  timezone: string;
  minCount: string;
  recommendedCount: string;
  countingRule: '' | Policy['counting_rule'];
  opensAt: string;
  deadline: string;
  lateSubmissionRule: '' | Policy['late_submission_rule'];
  revisionAfterDeadlineRule: '' | Policy['revision_after_deadline_rule'];
  enabled: boolean;
};
const blankPolicy: PolicyForm = {
  round: '',
  scopeType: '',
  domainSlug: '',
  subdomainSlug: '',
  cohortKey: '',
  timezone: '',
  minCount: '',
  recommendedCount: '',
  countingRule: '',
  opensAt: '',
  deadline: '',
  lateSubmissionRule: '',
  revisionAfterDeadlineRule: '',
  enabled: true,
};

function dateTimePartsInZone(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}
function dateTimeInZoneToIso(value: string, timezone: string): string | null {
  if (!value) return null;
  const [date, time] = value.split('T');
  const [year, month, day] = (date ?? '').split('-').map(Number);
  const [hour, minute] = (time ?? '').split(':').map(Number);
  const target = {
    year: year!,
    month: month!,
    day: day!,
    hour: hour!,
    minute: minute!,
    second: 0,
  };
  const targetMs = Date.UTC(
    target.year,
    target.month - 1,
    target.day,
    target.hour,
    target.minute,
  );
  let guess = targetMs;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = dateTimePartsInZone(new Date(guess), timezone);
    guess +=
      targetMs -
      Date.UTC(
        local.year,
        local.month - 1,
        local.day,
        local.hour,
        local.minute,
        local.second,
      );
  }
  const final = dateTimePartsInZone(new Date(guess), timezone);
  if (
    final.year !== target.year ||
    final.month !== target.month ||
    final.day !== target.day ||
    final.hour !== target.hour ||
    final.minute !== target.minute
  ) {
    throw new Error(
      `That local time does not exist in ${timezone}. Choose a time outside the daylight-saving transition.`,
    );
  }
  return new Date(guess).toISOString();
}
function dateTimeForZoneInput(value: string | null, timezone: string): string {
  if (!value) return '';
  const parts = dateTimePartsInZone(new Date(value), timezone);
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}
function safeDateTimeForZoneInput(
  value: string | null,
  timezone: string,
): string {
  try {
    return dateTimeForZoneInput(value, timezone);
  } catch {
    return '';
  }
}

export function AdminPage() {
  const { session, loading, message } = usePortalSession();
  const [tab, setTab] = useState<Tab>(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    return TAB_IDS.find((id) => id === requested) ?? 'overview';
  });
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useToastMessage(error, () => setError(''), 'error');
  useToastMessage(notice, () => setNotice(''), 'success');
  const [busy, setBusy] = useState(false);
  const [loadingTab, setLoadingTab] = useState<Tab | null>(null);
  const [loadedTabs, setLoadedTabs] = useState<ReadonlySet<Tab>>(new Set());
  const [dashboard, setDashboard] = useState<{
    questionCounts: Array<{ status: string; count: number }>;
    questionsWithoutLead: number;
    failedSheetJobs: number;
    uniqueContributors: number;
    submittedCount: number;
    leadApprovedCount: number;
    fullyApprovedCount: number;
    roundDomainCounts: Array<{ round: string; domain: string; count: number }>;
    recentActivity: Array<{
      action: string;
      entity_type: string;
      entity_id: string | null;
      created_at: string;
      actor_email: string | null;
    }>;
  } | null>(null);
  const [allowlist, setAllowlist] = useState<AllowEntry[]>([]);
  const [allowedDomains, setAllowedDomains] = useState<string[]>([]);
  const [allowEmail, setAllowEmail] = useState('');
  const [bulkAllowEmails, setBulkAllowEmails] = useState('');
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [peopleSearch, setPeopleSearch] = useState('');
  const [peopleView, setPeopleView] = useState<'cards' | 'list'>('list');
  const [peoplePage, setPeoplePage] = useState(0);
  const [peoplePageSize, setPeoplePageSize] = useState(25);
  const [taxonomy, setTaxonomy] = useState<TaxonomyRow[]>([]);
  const [taxonomyNames, setTaxonomyNames] = useState<Record<string, string>>(
    {},
  );
  const [roundSettings, setRoundSettings] = useState<RoundSetting[]>([]);
  const [roundFieldErrors, setRoundFieldErrors] = useState<
    Record<string, Record<string, string>>
  >({});
  const [roundSaveMessages, setRoundSaveMessages] = useState<
    Record<string, string>
  >({});
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [policyForm, setPolicyForm] = useState<PolicyForm>(blankPolicy);
  const [editingPolicy, setEditingPolicy] = useState<string | null>(null);
  const [sheetConfigured, setSheetConfigured] = useState(false);
  const [sheetForm, setSheetForm] = useState({
    spreadsheetId: '',
    round0Tab: 'Round 0',
    round1Tab: 'Round 1',
    enabled: false,
    exportAnswerKeys: false,
    exportExplanations: false,
    exportAttachmentUrls: false,
  });
  const [jobs, setJobs] = useState<Job[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [routing, setRouting] = useState<
    Array<{
      id: string;
      round: string;
      title: string;
      status: string;
      revision_id: string;
      updated_at: string;
    }>
  >([]);
  const [routingReasons, setRoutingReasons] = useState<Record<string, string>>(
    {},
  );
  const [confirmResync, setConfirmResync] = useState(false);
  const [recruitmentState, setRecruitmentState] = useState<RecruitmentAdminState | null>(null);
  const [recruitmentCatalog, setRecruitmentCatalog] = useState<RecruitmentCatalog | null>(null);
  const [recruitmentPreview, setRecruitmentPreview] = useState<{ eligible_question_ids: string[]; eligible_revisions: Array<{ question_id: string; revision_id: string }>; preview_digest: string; eligible_count: number; excluded_count: number; excluded: Array<{ question_id: string; reason: string }>; estimated_bytes: number } | null>(null);
  const [recruitmentRounds, setRecruitmentRounds] = useState<Array<'R0' | 'R1'>>(['R0', 'R1']);
  const [mappingTargets, setMappingTargets] = useState<Record<string, string>>({});
  const [withdrawalForm, setWithdrawalForm] = useState({ questionId: '', revisionId: '', reason: '' });

  const request = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const response = await fetch(`/api/v1/admin${path}`, {
        credentials: 'include',
        ...init,
        headers: {
          ...(init?.body ? { 'content-type': 'application/json' } : {}),
          ...(init?.headers ?? {}),
          ...(init?.method && init.method !== 'GET' && session
            ? { 'x-csrf-token': session.csrfToken }
            : {}),
        },
      });
      const payload = (await response.json()) as { data?: T } & ApiError;
      if (!response.ok)
        throw new AdminRequestError(
          payload.error?.message ??
            'The administrator request could not be completed.',
          payload.error?.fields,
        );
      return payload.data as T;
    },
    [session],
  );

  const loadTab = useCallback(
    async (current: Tab) => {
      if (!session) return;
      setLoadingTab(current);
      setError('');
      try {
        if (current === 'overview') {
          const [summary, issues] = await Promise.all([
            request<typeof dashboard>('/dashboard'),
            fetch('/api/v1/questions/admin/routing-issues', {
              credentials: 'include',
            }).then(async (r) => {
              const p = (await r.json()) as {
                data?: typeof routing;
              } & ApiError;
              if (!r.ok) throw new Error(p.error?.message);
              return p.data ?? [];
            }),
          ]);
          setDashboard(summary);
          setRouting(issues);
        } else if (current === 'allowlist') {
          const data = await request<AllowlistData>('/allowlist');
          setAllowlist(data.entries);
          setAllowedDomains(data.allowedDomains);
        } else if (current === 'people') {
          const [people, catalog] = await Promise.all([
            request<UserRecord[]>('/users'),
            request<TaxonomyRow[]>('/taxonomy'),
          ]);
          setUsers(people);
          setTaxonomy(catalog);
        } else if (current === 'taxonomy')
          setTaxonomy(await request<TaxonomyRow[]>('/taxonomy'));
        else if (current === 'rounds') {
          const [rounds, catalog] = await Promise.all([
            request<RoundSetting[]>('/rounds'),
            request<TaxonomyRow[]>('/taxonomy'),
          ]);
          setRoundSettings(
            rounds.map((round) => ({
              ...round,
              allowed_types: round.allowed_types.filter(
                (type) => type !== 'CODING',
              ),
            })),
          );
          setTaxonomy(catalog);
        } else if (current === 'policies') {
          const [items, catalog, rounds] = await Promise.all([
            request<Policy[]>('/policies'),
            request<TaxonomyRow[]>('/taxonomy'),
            request<RoundSetting[]>('/rounds'),
          ]);
          setPolicies(items);
          setTaxonomy(catalog);
          setRoundSettings(
            rounds.map((round) => ({
              ...round,
              allowed_types: round.allowed_types.filter(
                (type) => type !== 'CODING',
              ),
            })),
          );
        } else if (current === 'sheets') {
          const [config, jobList] = await Promise.all([
            fetch('/api/v1/admin/integrations/sheets', {
              credentials: 'include',
            }).then(async (r) => {
              const p = (await r.json()) as {
                data?: Record<string, unknown> | null;
                configuredCredential?: boolean;
              } & ApiError;
              if (!r.ok) throw new Error(p.error?.message);
              return p;
            }),
            request<Job[]>('/integrations/sheets/jobs'),
          ]);
          setSheetConfigured(Boolean(config.configuredCredential));
          setJobs(jobList);
          if (config.data)
            setSheetForm({
              spreadsheetId: String(config.data.spreadsheet_id),
              round0Tab: String(config.data.round0_tab),
              round1Tab: String(config.data.round1_tab),
              enabled: Boolean(config.data.enabled),
              exportAnswerKeys: Boolean(config.data.export_answer_keys),
              exportExplanations: Boolean(config.data.export_explanations),
              exportAttachmentUrls: Boolean(config.data.export_attachment_urls),
            });
        } else if (current === 'recruitment') {
          const [state, catalog] = await Promise.all([
            request<RecruitmentAdminState>('/integrations/recruitment'),
            request<RecruitmentCatalog>('/integrations/recruitment/catalog'),
          ]);
          setRecruitmentState(state);
          setRecruitmentCatalog(catalog);
          setMappingTargets(Object.fromEntries(catalog.mappings.map((item) => [`${item.object_type}:${item.questiondesk_id}`, item.recruitment_id])));
        } else if (current === 'audit')
          setAudit(await request<AuditEntry[]>('/audit?limit=200'));
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : 'The requested data could not be loaded.',
        );
      } finally {
        setLoadingTab((active) => (active === current ? null : active));
        setLoadedTabs((known) => new Set(known).add(current));
      }
    },
    [request, session],
  );
  useEffect(() => {
    void loadTab(tab);
  }, [tab, loadTab]);

  async function saveAllowlist(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request('/allowlist', {
        method: 'POST',
        body: JSON.stringify({ email: allowEmail }),
      });
      setAllowEmail('');
      setNotice('Account added to the sign-in allowlist.');
      await loadTab('allowlist');
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Could not add the account.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function bulkApproveAllowlist(event: FormEvent) {
    event.preventDefault();
    const emails = bulkAllowEmails
      .split(/[\s,;]+/)
      .map((email) => email.trim())
      .filter(Boolean);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await request<{ count: number }>('/allowlist/bulk', {
        method: 'POST',
        body: JSON.stringify({ emails }),
      });
      setBulkAllowEmails('');
      setNotice(
        `Approved ${result.count} account${result.count === 1 ? '' : 's'} for sign-in.`,
      );
      await loadTab('allowlist');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not approve the accounts.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function toggleAllowlist(entry: AllowEntry) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`/allowlist/${encodeURIComponent(entry.email)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !entry.enabled }),
      });
      setNotice(`${entry.email} ${entry.enabled ? 'disabled' : 'enabled'}.`);
      await loadTab('allowlist');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not update the allowlist.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function savePolicy(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    let body: Record<string, unknown>;
    try {
      body = {
        round: policyForm.round,
        scopeType: policyForm.scopeType,
        ...(policyForm.scopeType === 'DOMAIN' && policyForm.domainSlug
          ? { domainSlug: policyForm.domainSlug }
          : {}),
        ...(policyForm.scopeType === 'SUBDOMAIN' && policyForm.subdomainSlug
          ? { subdomainSlug: policyForm.subdomainSlug }
          : {}),
        ...(policyForm.scopeType === 'COHORT' && policyForm.cohortKey
          ? { cohortKey: policyForm.cohortKey }
          : {}),
        timezone: policyForm.timezone,
        minCount: Number(policyForm.minCount),
        recommendedCount:
          policyForm.recommendedCount === ''
            ? null
            : Number(policyForm.recommendedCount),
        countingRule: policyForm.countingRule,
        opensAt: policyForm.opensAt
          ? dateTimeInZoneToIso(policyForm.opensAt, policyForm.timezone)
          : null,
        deadline: policyForm.deadline
          ? dateTimeInZoneToIso(policyForm.deadline, policyForm.timezone)
          : null,
        lateSubmissionRule: policyForm.lateSubmissionRule,
        revisionAfterDeadlineRule: policyForm.revisionAfterDeadlineRule,
        enabled: policyForm.enabled,
      };
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Check the policy timezone and dates.',
      );
      setBusy(false);
      return;
    }
    try {
      await request(
        editingPolicy ? `/policies/${editingPolicy}` : '/policies',
        {
          method: editingPolicy ? 'PATCH' : 'POST',
          body: JSON.stringify(body),
        },
      );
      setNotice('Contribution policy saved.');
      setPolicyForm(blankPolicy);
      setEditingPolicy(null);
      await loadTab('policies');
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Could not save the policy.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function deletePolicy(policy: Policy) {
    const scope = [
      policy.round,
      policy.scope_type.replaceAll('_', ' '),
      policy.domain_slug,
      policy.subdomain_slug,
      policy.cohort_key,
    ]
      .filter(Boolean)
      .join(' · ');
    if (
      !(await confirmAction({
        title: 'Delete this contribution rule?',
        message: `${scope}. Submissions that depend on it may be blocked until another matching rule is enabled.`,
        confirmLabel: 'Delete rule',
        danger: true,
      }))
    )
      return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`/policies/${policy.id}`, { method: 'DELETE' });
      if (editingPolicy === policy.id) {
        setEditingPolicy(null);
        setPolicyForm(blankPolicy);
      }
      setNotice(`${scope} contribution rule deleted.`);
      await loadTab('policies');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not delete the contribution rule.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function saveRoles(user: UserRecord, form: HTMLFormElement) {
    const data = new FormData(form);
    const roles: Array<Record<string, string>> = [{ role: 'MEMBER' }];
    if (data.get('admin') === 'on') roles.push({ role: 'ADMIN' });
    if (data.get('communityLead') === 'on')
      roles.push({ role: 'COMMUNITY_LEAD' });
    for (const domain of domains.filter((item) => item.enabled))
      if (data.get(`r0domain:${domain.id}`) === 'on')
        roles.push({
          role: 'DOMAIN_LEAD',
          scope: 'R0_GENERAL',
          domainId: domain.id,
        });
    for (const domain of domains.filter((item) => item.enabled))
      if (data.get(`memberDomain:${domain.id}`) === 'on')
        roles.push({
          role: 'MEMBER',
          scope: 'R0_GENERAL',
          domainId: domain.id,
        });
    for (const subdomain of allSubdomains)
      if (data.get(`subdomain:${subdomain.subdomain_id}`) === 'on')
        roles.push({
          role: 'DOMAIN_LEAD',
          scope: 'R1_SUBDOMAIN',
          subdomainId: subdomain.subdomain_id!,
        });
    for (const subdomain of allSubdomains)
      if (data.get(`memberSubdomain:${subdomain.subdomain_id}`) === 'on')
        roles.push({
          role: 'MEMBER',
          scope: 'R1_SUBDOMAIN',
          subdomainId: subdomain.subdomain_id!,
        });
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`/users/${user.id}/roles`, {
        method: 'PUT',
        body: JSON.stringify({
          roles,
          cohortKey: String(data.get('cohortKey') ?? '').trim() || null,
        }),
      });
      setNotice(`Access saved for ${user.email}.`);
      await loadTab('people');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not save role assignments.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function toggleUserStatus(user: UserRecord) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`/users/${user.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !user.enabled }),
      });
      setNotice(`${user.email} ${user.enabled ? 'disabled' : 'enabled'}.`);
      await loadTab('people');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not update account status.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function createTaxonomy(
    event: FormEvent<HTMLFormElement>,
    kind: 'domain' | 'subdomain',
  ) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const form = event.currentTarget;
    const data = new FormData(form);
    const body =
      kind === 'domain'
        ? {
            slug: String(data.get('slug')).trim(),
            name: String(data.get('name')).trim(),
            category: String(data.get('category')),
            sortOrder: Number(data.get('sortOrder') || 0),
          }
        : {
            domainSlug: String(data.get('domainSlug')),
            slug: String(data.get('slug')).trim(),
            name: String(data.get('name')).trim(),
            sortOrder: Number(data.get('sortOrder') || 0),
          };
    try {
      await request(`/taxonomy/${kind}s`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setNotice(`${kind === 'domain' ? 'Domain' : 'Subdomain'} added.`);
      form.reset();
      await loadTab('taxonomy');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The taxonomy item could not be added.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function toggleTaxonomy(
    kind: 'domain' | 'subdomain',
    id: string,
    enabled: boolean,
  ) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`/taxonomy/${kind}s/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !enabled }),
      });
      setNotice(
        `${kind === 'domain' ? 'Domain' : 'Subdomain'} ${enabled ? 'disabled' : 'enabled'}.`,
      );
      await loadTab('taxonomy');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The taxonomy item could not be updated.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function renameTaxonomy(
    kind: 'domain' | 'subdomain',
    id: string,
    currentName: string,
  ) {
    const name = taxonomyNames[id]?.trim();
    if (!name || name === currentName) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request(`/taxonomy/${kind}s/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      });
      setNotice(`${kind === 'domain' ? 'Domain' : 'Subdomain'} name updated.`);
      setTaxonomyNames((current) => ({ ...current, [id]: name }));
      await loadTab('taxonomy');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The taxonomy name could not be updated.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function saveRound(setting: RoundSetting) {
    setBusy(true);
    setError('');
    setNotice('');
    setRoundFieldErrors((current) => {
      const next = { ...current };
      delete next[setting.code];
      return next;
    });
    setRoundSaveMessages((current) => {
      const next = { ...current };
      delete next[setting.code];
      return next;
    });
    try {
      const saved = await request<RoundSetting>(`/rounds/${setting.code}`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: setting.enabled,
          allowedTypes: setting.allowed_types,
          mcqAnswerModes: setting.mcq_answer_modes,
          difficultyMarks: setting.difficulty_marks,
          eligibleSubdomainIds: setting.eligible_subdomain_ids.filter((id) =>
            taxonomy.some(
              (item) =>
                item.subdomain_id === id &&
                item.domain_enabled &&
                item.subdomain_enabled,
            ),
          ),
          minDurationSeconds: setting.min_duration_seconds,
          maxDurationSeconds: setting.max_duration_seconds,
          openAt: setting.open_at,
          closeAt: setting.close_at,
          timezone: setting.timezone,
        }),
      });
      setRoundSettings((current) =>
        current.map((item) => (item.code === saved.code ? saved : item)),
      );
      setNotice(`${setting.label} settings saved.`);
    } catch (caught) {
      const fields =
        caught instanceof AdminRequestError ? (caught.fields ?? []) : [];
      const message =
        caught instanceof Error
          ? caught.message
          : 'Round settings could not be saved.';
      if (fields.length) {
        setRoundFieldErrors((current) => ({
          ...current,
          [setting.code]: Object.fromEntries(
            fields.map((field) => [field.path, field.message]),
          ),
        }));
        const details = fields
          .map(
            (field) =>
              `${roundFieldLabels[field.path] ?? field.path}: ${field.message}`,
          )
          .join(' ');
        setRoundSaveMessages((current) => ({
          ...current,
          [setting.code]: details,
        }));
        setError(details);
        const firstField = fields[0]!;
        window.requestAnimationFrame(() =>
          document
            .getElementById(`round-${setting.code}-${firstField.path}`)
            ?.focus(),
        );
      } else {
        const guidance =
          message === 'Correct the highlighted fields.'
            ? 'Check that the time zone is valid, the closing time is later than the opening time, and the maximum duration is at least the minimum duration.'
            : '';
        const details = [message, guidance].filter(Boolean).join(' ');
        setRoundSaveMessages((current) => ({
          ...current,
          [setting.code]: details,
        }));
        setError(details);
      }
    } finally {
      setBusy(false);
    }
  }
  function updateRoundSetting(
    code: RoundSetting['code'],
    update: Partial<RoundSetting>,
  ) {
    setRoundSettings((current) =>
      current.map((item) =>
        item.code === code ? { ...item, ...update } : item,
      ),
    );
    setRoundFieldErrors((current) => {
      const next = { ...current };
      delete next[code];
      return next;
    });
    setRoundSaveMessages((current) => {
      const next = { ...current };
      delete next[code];
      return next;
    });
    setError('');
  }
  async function saveSheets(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await request('/integrations/sheets', {
        method: 'PUT',
        body: JSON.stringify(sheetForm),
      });
      setNotice('Google Sheets settings saved.');
      await loadTab('sheets');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not save Google Sheets settings.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function testSheets() {
    setBusy(true);
    setError('');
    try {
      const result = await request<{
        connected: boolean;
        round0Tab: string;
        round1Tab: string;
      }>('/integrations/sheets/test', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      notifySuccess(
        `Connected. Found “${result.round0Tab}” and “${result.round1Tab}”.`,
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Google Sheets connection test failed.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function retryJob(id: string) {
    setBusy(true);
    setError('');
    try {
      await request(`/integrations/sheets/jobs/${id}/retry`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice('Sync retry queued.');
      await loadTab('sheets');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not retry the sync job.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function resyncSheets() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await request<{ queued: number }>(
        '/integrations/sheets/resync',
        { method: 'POST', body: JSON.stringify({}) },
      );
      setNotice(
        `Queued ${result.queued} approved question${result.queued === 1 ? '' : 's'} for re-sync.`,
      );
      setConfirmResync(false);
      await loadTab('sheets');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Approved questions could not be queued for re-sync.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function syncRecruitmentWorkbook() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await request<{ syncedSheets: number; questions: number }>(
        '/integrations/recruitment/sync',
        { method: 'POST', body: JSON.stringify({}) },
      );
      setNotice(
        `Synced ${result.questions} approved MCQs across ${result.syncedSheets} Recruitment workbook tabs.`,
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The Recruitment workbook could not be synced.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function downloadRecruitmentWorkbook() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/v1/admin/recruitment/export.xlsx', {
        credentials: 'include',
      });
      if (!response.ok) {
        const payload = (await response.json()) as { error?: { message?: string } };
        throw new Error(payload.error?.message ?? 'The workbook could not be downloaded.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'recruitment-portal-mcq-import.xlsx';
      link.click();
      URL.revokeObjectURL(url);
      setNotice('Recruitment Portal MCQ workbook downloaded.');
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : 'The workbook could not be downloaded.');
    } finally {
      setBusy(false);
    }
  }

  async function refreshRecruitmentCatalog() {
    setBusy(true);
    try {
      await request('/integrations/recruitment/catalog/refresh', { method: 'POST' });
      await loadTab('recruitment');
      setNotice('Recruitment taxonomy catalog refreshed.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not refresh the Recruitment catalog.');
    } finally { setBusy(false); }
  }

  async function saveRecruitmentMapping(type: 'DOMAIN' | 'SUBDOMAIN', questiondeskId: string) {
    const targetId = mappingTargets[`${type}:${questiondeskId}`];
    if (!targetId) return;
    setBusy(true);
    try {
      await request('/integrations/recruitment/mappings', { method: 'PUT', body: JSON.stringify({ object_type: type, questiondesk_id: questiondeskId, recruitment_id: targetId }) });
      await loadTab('recruitment');
      setNotice('Taxonomy mapping saved.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not save the mapping.'); }
    finally { setBusy(false); }
  }

  async function previewRecruitmentSync() {
    setBusy(true);
    try {
      const preview = await request<NonNullable<typeof recruitmentPreview>>('/integrations/recruitment/dry-run', { method: 'POST', body: JSON.stringify({ rounds: recruitmentRounds, question_ids: [], limit: 100 }) });
      setRecruitmentPreview(preview);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not preview the sync.'); }
    finally { setBusy(false); }
  }

  async function queueRecruitmentSync() {
    if (!recruitmentPreview?.eligible_revisions.length) return;
    setBusy(true);
    try {
      const result = await request<{ job_id: string; selected_count: number }>('/integrations/recruitment/sync-jobs', { method: 'POST', body: JSON.stringify({ rounds: recruitmentRounds, question_ids: recruitmentPreview.eligible_question_ids, expected_revisions: recruitmentPreview.eligible_revisions, preview_digest: recruitmentPreview.preview_digest, limit: recruitmentPreview.eligible_revisions.length }) });
      setNotice(`Queued ${result.selected_count} approved question revisions for Recruitment.`);
      setRecruitmentPreview(null);
      await loadTab('recruitment');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not queue the sync.'); }
    finally { setBusy(false); }
  }

  async function retryRecruitmentJob(id: string) {
    setBusy(true);
    try { await request(`/integrations/recruitment/sync-jobs/${id}/retry`, { method: 'POST', body: '{}' }); await loadTab('recruitment'); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not retry the sync job.'); }
    finally { setBusy(false); }
  }

  async function queueRecruitmentWithdrawal(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await request('/integrations/recruitment/withdrawals', { method: 'POST', body: JSON.stringify({ source_question_id: withdrawalForm.questionId, scope: withdrawalForm.revisionId ? 'REVISION' : 'QUESTION', source_revision_id: withdrawalForm.revisionId || null, reason: withdrawalForm.reason }) });
      setWithdrawalForm({ questionId: '', revisionId: '', reason: '' });
      setNotice('Withdrawal request queued for Recruitment.');
      await loadTab('recruitment');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not queue the withdrawal.'); }
    finally { setBusy(false); }
  }
  async function routeIssue(issue: (typeof routing)[number]) {
    const reason = routingReasons[issue.id]?.trim() ?? '';
    if (reason.length < 10 || !session) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(
        `/api/v1/questions/admin/routing-issues/${issue.id}/assign`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'x-csrf-token': session.csrfToken,
          },
          body: JSON.stringify({
            expectedRevisionId: issue.revision_id,
            reason,
          }),
        },
      );
      const payload = (await response.json()) as {
        data?: { eligibleLeadCount: number; routingIssue: boolean };
        error?: { message?: string };
      };
      if (!response.ok || !payload.data)
        throw new Error(
          payload.error?.message ?? 'The routing issue could not be assigned.',
        );
      setNotice(
        payload.data.routingIssue
          ? 'No eligible nonauthor lead is assigned yet; the question remains pending.'
          : `Question assigned to ${payload.data.eligibleLeadCount} eligible lead reviewer(s).`,
      );
      setRoutingReasons((current) => ({ ...current, [issue.id]: '' }));
      await loadTab('overview');
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The routing issue could not be assigned.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (loading || !session)
    return <PortalLoading loading={loading} message={message} />;
  if (
    !session.roles.some(
      (role) => role.role === 'ADMIN' || role.role === 'COMMUNITY_LEAD',
    )
  )
    return (
      <NoAccess message="The admin console is for administrators and community leads." />
    );

  const domains = [
    ...new Map(
      taxonomy.map((item) => [
        item.domain_id,
        {
          id: item.domain_id,
          slug: item.domain_slug,
          name: item.domain_name,
          category: item.category,
          enabled: item.domain_enabled,
        },
      ]),
    ).values(),
  ];
  const allSubdomains = taxonomy.filter(
    (item) =>
      item.domain_enabled && item.subdomain_id && item.subdomain_enabled,
  );
  const filteredPeople = users.filter((user) =>
    `${user.display_name} ${user.email} ${user.cohort_key ?? ''} ${user.roles.map((role) => role.role).join(' ')}`
      .toLowerCase()
      .includes(peopleSearch.trim().toLowerCase()),
  );
  const peoplePageCount = Math.max(
    1,
    Math.ceil(filteredPeople.length / peoplePageSize),
  );
  const visiblePeople = filteredPeople.slice(
    peoplePage * peoplePageSize,
    (peoplePage + 1) * peoplePageSize,
  );
  const peopleCounts = {
    enabled: users.filter((user) => user.enabled).length,
    global: users.filter(
      (user) =>
        user.enabled &&
        user.roles.some(
          (role) => role.role === 'ADMIN' || role.role === 'COMMUNITY_LEAD',
        ),
    ).length,
    scoped: users.filter((user) =>
      user.roles.some((role) => role.role === 'DOMAIN_LEAD'),
    ).length,
    membersByScope: users.filter((user) =>
      user.roles.some(
        (role) => role.role === 'MEMBER' && role.scope !== 'NONE',
      ),
    ).length,
  };
  const eligiblePolicySubdomains =
    policyForm.round === 'R1'
      ? allSubdomains.filter((item) =>
          roundSettings
            .find((round) => round.code === 'R1')
            ?.eligible_subdomain_ids.includes(item.subdomain_id!),
        )
      : [];
  const tabs: Array<{ id: Tab; label: string; icon: ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <ClipboardList size={18} /> },
    { id: 'allowlist', label: 'Allowlist', icon: <UserPlus size={18} /> },
    { id: 'people', label: 'People & roles', icon: <Users size={18} /> },
    { id: 'rounds', label: 'Round setup', icon: <Settings size={18} /> },
    {
      id: 'taxonomy',
      label: 'Domains & subdomains',
      icon: <LayoutGrid size={18} />,
    },
    {
      id: 'policies',
      label: 'Contribution rules',
      icon: <Settings size={18} />,
    },
    { id: 'sheets', label: 'Google Sheets', icon: <Table2 size={18} /> },
    { id: 'recruitment', label: 'Recruitment API', icon: <Link2 size={18} /> },
    { id: 'audit', label: 'Audit history', icon: <RefreshCw size={18} /> },
  ];
  // Until a section has loaded once, its empty tables would be misleading.
  const shown = loadedTabs.has(tab) ? tab : null;
  const tabLabel = tabs.find((item) => item.id === tab)?.label.toLowerCase();
  function openTab(id: Tab) {
    setTab(id);
    window.history.replaceState(null, '', `/admin?tab=${id}`);
    setError('');
    setNotice('');
  }
  return (
    <PortalLayout session={session} active="admin" title="Admin console">
      <div className="content-wrap admin-page">
        <div className="page-heading">
          <div>
            <h1>Admin console</h1>
          </div>
          {shown && loadingTab === tab && (
            <p className="admin-loading" role="status">
              <span className="spinner" aria-hidden="true" /> Updating
            </p>
          )}
        </div>
        <label className="field admin-picker">
          <span>Section</span>
          <select
            value={tab}
            onChange={(event) => {
              const next = tabs.find((item) => item.id === event.target.value);
              if (next) openTab(next.id);
            }}
          >
            {tabs.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <nav className="admin-tabs" aria-label="Admin settings">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={tab === item.id ? 'page' : undefined}
              className={tab === item.id ? 'active' : ''}
              onClick={() => openTab(item.id)}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </nav>
        {!shown && (
          <ListSkeleton label={`Loading ${tabLabel}`} rows={4} />
        )}

        {shown === 'overview' && (
          <section className="admin-section">
            <h2>Platform status</h2>
            {dashboard ? (
              <>
                <div className="admin-stat-grid">
                  <div className="admin-stat">
                    <span>Submitted</span>
                    <strong>{dashboard.submittedCount}</strong>
                  </div>
                  <div className="admin-stat">
                    <span>Lead approved</span>
                    <strong>{dashboard.leadApprovedCount}</strong>
                  </div>
                  <div className="admin-stat">
                    <span>Fully approved</span>
                    <strong>{dashboard.fullyApprovedCount}</strong>
                  </div>
                  <div className="admin-stat">
                    <span>Unique contributors</span>
                    <strong>{dashboard.uniqueContributors}</strong>
                  </div>
                  {dashboard.questionCounts.map((item) => (
                    <div className="admin-stat" key={item.status}>
                      <span>{statusLabel(item.status)}</span>
                      <strong>{item.count}</strong>
                    </div>
                  ))}
                  <div className="admin-stat">
                    <span>Questions without eligible lead</span>
                    <strong>{dashboard.questionsWithoutLead}</strong>
                  </div>
                  <div className="admin-stat">
                    <span>Failed Sheets sync jobs</span>
                    <strong>{dashboard.failedSheetJobs}</strong>
                  </div>
                </div>
                <h3>Questions by round and domain</h3>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Round</th>
                        <th>Domain</th>
                        <th>Questions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dashboard.roundDomainCounts.map((item) => (
                        <tr key={`${item.round}-${item.domain}`}>
                          <td data-label="Round">{item.round}</td>
                          <td data-label="Domain">{item.domain}</td>
                          <td data-label="Questions">{item.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <h3>Recent activity</h3>
                {dashboard.recentActivity.length ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>When</th>
                          <th>Actor</th>
                          <th>Action</th>
                          <th>Record</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dashboard.recentActivity.map((item, index) => (
                          <tr
                            key={`${item.entity_id ?? 'event'}-${item.action}-${index}`}
                          >
                            <td data-label="When">
                              {new Date(item.created_at).toLocaleString()}
                            </td>
                            <td data-label="Actor">{item.actor_email ?? 'System'}</td>
                            <td data-label="Action">{item.action}</td>
                            <td data-label="Record">
                              {item.entity_type}
                              {item.entity_id
                                ? ` · ${item.entity_id.slice(0, 8)}`
                                : ''}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="field-hint">No recorded activity yet.</p>
                )}
                <h3>Lead routing issues</h3>
                {routing.length ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Question</th>
                          <th>Round</th>
                          <th>Updated</th>
                          <th>Routing</th>
                        </tr>
                      </thead>
                      <tbody>
                        {routing.map((item) => (
                          <tr key={item.id}>
                            <td data-label="Question">
                              <a href={`/questions/${item.id}`}>{item.title}</a>
                            </td>
                            <td data-label="Round">{item.round}</td>
                            <td data-label="Updated">
                              {new Date(item.updated_at).toLocaleString()}
                            </td>
                            <td data-label="Routing">
                              <div className="route-action">
                                <label
                                  className="sr-only"
                                  htmlFor={`route-reason-${item.id}`}
                                >
                                  Reason for routing {item.title}
                                </label>
                                <input
                                  id={`route-reason-${item.id}`}
                                  value={routingReasons[item.id] ?? ''}
                                  onChange={(event) =>
                                    setRoutingReasons((current) => ({
                                      ...current,
                                      [item.id]: event.target.value,
                                    }))
                                  }
                                  placeholder="Reason (10+ characters)"
                                  maxLength={1000}
                                />
                                <Button
                                  variant="secondary" size="compact"

                                  busy={busy} disabled={(routingReasons[item.id]?.trim().length ??
                                      0) < 10}
                                  onClick={() => void routeIssue(item)}
                                >
                                  Assign
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="field-hint">
                    Every pending question currently has an eligible reviewer.
                  </p>
                )}
              </>
            ) : (
              <p>Loading platform totals…</p>
            )}
          </section>
        )}

        {shown === 'allowlist' && (
          <section className="admin-section">
            <h2>Sign-in allowlist</h2>
            <p className="section-intro">
              {allowedDomains.length ? (
                <>
                  Accounts at{' '}
                  <strong>
                    {allowedDomains.map((domain) => `@${domain}`).join(', ')}
                  </strong>{' '}
                  are allowed by organization policy. Enabled individual
                  accounts outside those domains can also sign in. To block an
                  account inside an allowed domain, disable that account under
                  People.
                </>
              ) : (
                'Only enabled accounts can start a Google sign-in session.'
              )}
            </p>
            <form
              className="inline-form"
              onSubmit={(event) => void saveAllowlist(event)}
            >
              <label className="field">
                <span>Email address</span>
                <input
                  type="email"
                  required
                  value={allowEmail}
                  onChange={(event) => setAllowEmail(event.target.value)}
                  placeholder="developer@example.org"
                />
              </label>
              <Button variant="primary" type="submit" busy={busy}>
                Add account
              </Button>
            </form>
            <form
              className="inline-form"
              onSubmit={(event) => void bulkApproveAllowlist(event)}
            >
              <label className="field">
                <span>Approve multiple accounts</span>
                <textarea
                  rows={4}
                  value={bulkAllowEmails}
                  onChange={(event) => setBulkAllowEmails(event.target.value)}
                  placeholder={'person1@example.org\nperson2@example.org'}
                  aria-describedby="bulk-allowlist-help"
                />
                <small id="bulk-allowlist-help">
                  Paste up to 500 email addresses, separated by lines, commas,
                  or semicolons.
                </small>
              </label>
              <Button
                variant="primary"
                type="submit"
                busy={busy} disabled={!bulkAllowEmails.trim()}
              >
                Approve accounts
              </Button>
            </form>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Email</th>
                    <th>Status</th>
                    <th>Approved by</th>
                    <th>Added</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {allowlist.map((entry) => (
                    <tr key={entry.email}>
                      <td data-label="Email">{entry.email}</td>
                      <td data-label="Status">
                        <span
                          className={`status-chip ${entry.enabled ? 'success' : 'neutral'}`}
                        >
                          {entry.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </td>
                      <td data-label="Approved by">
                        {entry.approved_by_name ?? 'Bootstrap administrator'}
                      </td>
                      <td data-label="Added">{new Date(entry.created_at).toLocaleDateString()}</td>
                      <td>
                        <Button
                          variant="secondary" size="compact"

                          busy={busy} disabled={entry.email === session.user.email}
                          onClick={() => void toggleAllowlist(entry)}
                        >
                          {entry.enabled ? 'Disable' : 'Enable'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {shown === 'people' && (
          <section className="admin-section people-admin-section">
            <h2>People and scoped roles</h2>
            <p className="section-intro">
              Set account access and review assignments. Domain Leads work only
              in their assigned scopes; Community Leads and Administrators have
              system-wide access.
            </p>
            <div className="people-summary">
              <div>
                <strong>{users.length}</strong>
                <span>Accounts</span>
              </div>
              <div>
                <strong>{peopleCounts.enabled}</strong>
                <span>Enabled</span>
              </div>
              <div>
                <strong>{peopleCounts.global}</strong>
                <span>Enabled global admins</span>
              </div>
              <div>
                <strong>{peopleCounts.scoped}</strong>
                <span>Domain Leads</span>
              </div>
              <div>
                <strong>{peopleCounts.membersByScope}</strong>
                <span>Scoped members</span>
              </div>
            </div>
            <div className="people-toolbar">
              <label className="people-search">
                <Search size={17} />
                <span className="sr-only">Search accounts</span>
                <input
                  type="search"
                  value={peopleSearch}
                  onChange={(event) => {
                    setPeopleSearch(event.target.value);
                    setPeoplePage(0);
                  }}
                  placeholder="Search name, email, cohort, or role"
                />
              </label>
              <div className="people-toolbar-tools">
                <span className="people-result-count">
                  {filteredPeople.length
                    ? `Showing ${peoplePage * peoplePageSize + 1}–${Math.min((peoplePage + 1) * peoplePageSize, filteredPeople.length)} of ${filteredPeople.length}`
                    : `0 of ${filteredPeople.length}`}{' '}
                  matches
                </span>
                <div
                  className="people-view-switch"
                  role="group"
                  aria-label="Account display"
                >
                  <button
                    type="button"
                    aria-pressed={peopleView === 'cards'}
                    onClick={() => setPeopleView('cards')}
                  >
                    <LayoutGrid size={15} /> Cards
                  </button>
                  <button
                    type="button"
                    aria-pressed={peopleView === 'list'}
                    onClick={() => setPeopleView('list')}
                  >
                    <List size={15} /> List
                  </button>
                </div>
                <label className="people-page-size">
                  <span>Per page</span>
                  <select
                    aria-label="Accounts per page"
                    value={peoplePageSize}
                    onChange={(event) => {
                      setPeoplePageSize(Number(event.target.value));
                      setPeoplePage(0);
                    }}
                  >
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </label>
              </div>
            </div>
            <p className="role-safety-note">
              At least one enabled global administrator must remain. Your own
              account cannot be disabled here.
            </p>
            {!taxonomy.length && (
              <p className="field-hint">
                Load question taxonomy before editing Round 1 lead assignments.
              </p>
            )}
            <div className={`people-list people-list-${peopleView}`}>
              {visiblePeople.map((user) => {
                const roleSummary =
                  user.roles
                    .map((role) =>
                      role.role === 'DOMAIN_LEAD'
                        ? role.scope === 'R0_GENERAL'
                          ? `Round 0 · ${role.domainName ?? domains.find((item) => item.id === role.domainId)?.name ?? 'Domain'}`
                          : (allSubdomains.find(
                              (item) => item.subdomain_id === role.subdomainId,
                            )?.subdomain_name ?? 'Round 1 lead')
                        : role.role === 'MEMBER' && role.scope === 'R0_GENERAL'
                          ? `Member · ${role.domainName ?? domains.find((item) => item.id === role.domainId)?.name ?? 'Domain'}`
                          : role.role === 'MEMBER' && role.scope === 'R1_SUBDOMAIN'
                            ? `Member · ${allSubdomains.find((item) => item.subdomain_id === role.subdomainId)?.subdomain_name ?? 'Subdomain'}`
                        : role.role === 'COMMUNITY_LEAD'
                          ? 'Community Lead'
                          : role.role === 'ADMIN'
                            ? 'Administrator'
                            : role.role,
                    )
                    .join(' · ') || 'Member';
                return (
                  <details
                    className="person-record"
                    key={user.id}
                    open={peopleView === 'cards'}
                  >
                    <summary className="person-record-summary">
                      <span className="person-record-avatar">
                        {user.display_name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="person-record-summary-copy">
                        <strong>{user.display_name}</strong>
                        <small>{user.email}</small>
                      </span>
                      <span className="person-record-summary-meta">
                        <span
                          className={`status-chip ${user.enabled ? 'success' : 'neutral'}`}
                        >
                          {user.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                        {user.cohort_key && (
                          <span className="person-cohort">
                            Cohort · {user.cohort_key}
                          </span>
                        )}
                        <span className="person-role-summary">
                          {roleSummary}
                        </span>
                      </span>
                      <span className="person-record-expand">
                        Manage access
                      </span>
                    </summary>
                    <form
                      className="person-editor"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void saveRoles(user, event.currentTarget);
                      }}
                    >
                      <div className="person-head">
                        <div className="person-identity">
                          <strong>{user.display_name}</strong>
                          <span>{user.email}</span>
                          <span className="person-tags">
                            <span
                              className={`status-chip ${user.enabled ? 'success' : 'neutral'}`}
                            >
                              {user.enabled ? 'Enabled' : 'Disabled'}
                            </span>
                            {user.cohort_key && (
                              <span className="person-cohort">
                                Cohort · {user.cohort_key}
                              </span>
                            )}
                          </span>
                        </div>
                        <Button
                          variant="secondary" size="compact"

                          busy={busy} disabled={user.id === session.user.id}
                          title={
                            user.id === session.user.id
                              ? 'You cannot disable your own account here.'
                              : undefined
                          }
                          onClick={() => void toggleUserStatus(user)}
                        >
                          {user.enabled ? 'Disable account' : 'Enable account'}
                        </Button>
                      </div>
                      <div className="role-scope-grid">
                        <fieldset className="role-scope-card">
                          <legend>Global access</legend>
                          <label>
                            <input
                              name="admin"
                              type="checkbox"
                              defaultChecked={user.roles.some(
                                (role) => role.role === 'ADMIN',
                              )}
                            />{' '}
                            Administrator
                          </label>
                          <label>
                            <input
                              name="communityLead"
                              type="checkbox"
                              defaultChecked={user.roles.some(
                                (role) => role.role === 'COMMUNITY_LEAD',
                              )}
                            />{' '}
                            Community Lead <small>Full system access</small>
                          </label>
                        </fieldset>
                        {domains
                          .filter((domain) => domain.enabled)
                          .map((domain) => {
                            const domainSubdomains = allSubdomains.filter(
                              (item) => item.domain_id === domain.id,
                            );
                            return (
                              <div
                                className="role-domain-group"
                                key={domain.id}
                              >
                                <fieldset className="role-scope-card">
                                  <legend>Round 0 · {domain.name}</legend>
                                  <label>
                                    <input
                                      name={`memberDomain:${domain.id}`}
                                      type="checkbox"
                                      defaultChecked={user.roles.some(
                                        (role) =>
                                          role.role === 'MEMBER' &&
                                          role.scope === 'R0_GENERAL' &&
                                          role.domainId === domain.id,
                                      )}
                                    />{' '}
                                    Member <small>Belongs to this domain</small>
                                  </label>
                                  <label>
                                    <input
                                      name={`r0domain:${domain.id}`}
                                      type="checkbox"
                                      defaultChecked={user.roles.some(
                                        (role) =>
                                          role.role === 'DOMAIN_LEAD' &&
                                          role.scope === 'R0_GENERAL' &&
                                          role.domainId === domain.id,
                                      )}
                                    />{' '}
                                    Domain lead{' '}
                                    <small>MCQ questions in this domain</small>
                                  </label>
                                </fieldset>
                                {domainSubdomains.length > 0 && (
                                  <fieldset className="role-scope-card">
                                    <legend>Round 1 · {domain.name}</legend>
                                    <div className="role-option-list">
                                      {domainSubdomains.map((item) => (
                                        <div key={item.subdomain_id}>
                                          <label>
                                            <input
                                              name={`memberSubdomain:${item.subdomain_id}`}
                                              type="checkbox"
                                              defaultChecked={user.roles.some(
                                                (role) =>
                                                  role.role === 'MEMBER' &&
                                                  role.scope === 'R1_SUBDOMAIN' &&
                                                  role.subdomainId ===
                                                    item.subdomain_id,
                                              )}
                                            />{' '}
                                            Member · {item.subdomain_name}
                                          </label>
                                          <label>
                                            <input
                                              name={`subdomain:${item.subdomain_id}`}
                                              type="checkbox"
                                              defaultChecked={user.roles.some(
                                                (role) =>
                                                  role.role === 'DOMAIN_LEAD' &&
                                                  role.scope === 'R1_SUBDOMAIN' &&
                                                  role.subdomainId ===
                                                    item.subdomain_id,
                                              )}
                                            />{' '}
                                            Domain Lead
                                          </label>
                                        </div>
                                      ))}
                                    </div>
                                  </fieldset>
                                )}
                              </div>
                            );
                          })}
                      </div>
                      <div className="person-editor-footer">
                        <label className="field">
                          <span>
                            Cohort key{' '}
                            <small>Used by cohort contribution rules</small>
                          </span>
                          <input
                            name="cohortKey"
                            defaultValue={user.cohort_key ?? ''}
                            placeholder="e.g. 2026-recruitment"
                            maxLength={120}
                          />
                        </label>
                        <Button
                          variant="secondary"
                          busy={busy}
                          type="submit"
                        >
                          <Save size={16} /> Save access
                        </Button>
                      </div>
                    </form>
                  </details>
                );
              })}
              {!filteredPeople.length && (
                <div className="people-empty">
                  <Users size={22} />
                  <strong>
                    {users.length
                      ? 'No matching accounts'
                      : 'No accounts found'}
                  </strong>
                  <span>
                    {users.length
                      ? 'Try another name, email, cohort, or role.'
                      : 'Accounts will appear here after their first sign-in.'}
                  </span>
                </div>
              )}
              {filteredPeople.length > peoplePageSize && (
                <nav className="people-pagination" aria-label="Account pages">
                  <Button
                    variant="secondary" size="compact"

                    disabled={peoplePage === 0}
                    onClick={() =>
                      setPeoplePage((page) => Math.max(0, page - 1))
                    }
                  >
                    Previous
                  </Button>
                  <span>
                    Page {peoplePage + 1} of {peoplePageCount}
                  </span>
                  <Button
                    variant="secondary" size="compact"

                    disabled={peoplePage + 1 >= peoplePageCount}
                    onClick={() =>
                      setPeoplePage((page) =>
                        Math.min(peoplePageCount - 1, page + 1),
                      )
                    }
                  >
                    Next
                  </Button>
                </nav>
              )}
            </div>
          </section>
        )}

        {shown === 'rounds' && (
          <section className="admin-section">
            <h2>Round setup</h2>
            <p className="section-intro">
              Choose when submissions are open and what contributors can submit
              in each round.
            </p>
            <h3>Submission schedule and question rules</h3>
            <p className="field-hint">
              Round 0 has a separate general question pool for each main domain and
              does not use subdomains. Each Round 1 question needs a main domain
              and an eligible subdomain within it. Round opening prevents
              submissions before its date, and round closing is a hard end for
              every contribution policy. Policy opening dates also apply; after
              a policy deadline, its late-submission rule determines whether
              submissions close, continue with a warning, or need an exception.
            </p>
            {roundSettings.map((setting) => {
              const errors = roundFieldErrors[setting.code] ?? {};
              const error = (path: string) => errors[path];
              const errorProps = (path: string) => ({
                id: `round-${setting.code}-${path}`,
                'aria-invalid': Boolean(error(path)),
                'aria-describedby': error(path)
                  ? `round-${setting.code}-${path}-error`
                  : undefined,
              });
              const errorText = (path: string) =>
                error(path) && (
                  <small
                    id={`round-${setting.code}-${path}-error`}
                    className="field-error"
                    role="alert"
                  >
                    {error(path)}
                  </small>
                );
              return (
                <form
                  className="admin-form round-settings-form"
                  key={setting.code}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveRound(setting);
                  }}
                >
                  <h3>
                    {setting.code === 'R0'
                      ? 'Round 0 · General by main domain'
                      : 'Round 1 · By subdomain'}
                  </h3>
                  {roundSaveMessages[setting.code] && (
                    <div
                      className="portal-notice error round-validation-summary"
                      role="alert"
                    >
                      <strong>Could not save {setting.label} settings.</strong>
                      <p>{roundSaveMessages[setting.code]}</p>
                      {Object.keys(errors).length > 0 && (
                        <ul>
                          {Object.entries(errors).map(([path, message]) => (
                            <li key={path}>
                              <strong>{roundFieldLabels[path] ?? path}:</strong>{' '}
                              {message}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  <div className="admin-form-grid">
                    <label className="field">
                      <span>Schedule time zone</span>
                      <input
                        {...errorProps('timezone')}
                        value={setting.timezone}
                        required
                        maxLength={100}
                        onChange={(event) =>
                          updateRoundSetting(setting.code, {
                            timezone: event.target.value,
                          })
                        }
                        placeholder="Asia/Kolkata"
                      />
                      {errorText('timezone')}
                    </label>
                    <label className="field">
                      <span>Minimum question time (seconds)</span>
                      <input
                        {...errorProps('minDurationSeconds')}
                        type="number"
                        required
                        min={1}
                        max={86400}
                        step={1}
                        value={setting.min_duration_seconds}
                        onChange={(event) =>
                          updateRoundSetting(setting.code, {
                            min_duration_seconds: Number(event.target.value),
                          })
                        }
                      />
                      {errorText('minDurationSeconds')}
                    </label>
                    <label className="field">
                      <span>Maximum question time (seconds)</span>
                      <input
                        {...errorProps('maxDurationSeconds')}
                        type="number"
                        required
                        min={1}
                        max={86400}
                        step={1}
                        value={setting.max_duration_seconds}
                        onChange={(event) =>
                          updateRoundSetting(setting.code, {
                            max_duration_seconds: Number(event.target.value),
                          })
                        }
                      />
                      {errorText('maxDurationSeconds')}
                    </label>
                    <label className="checkbox-field">
                      <input
                        type="checkbox"
                        checked={setting.enabled}
                        onChange={(event) =>
                          updateRoundSetting(setting.code, {
                            enabled: event.target.checked,
                          })
                        }
                      />{' '}
                      Enable this round
                    </label>
                    <label className="field">
                      <span>
                        Submissions open at (
                        {setting.timezone || 'time zone required'})
                      </span>
                      <input
                        {...errorProps('openAt')}
                        type="datetime-local"
                        value={safeDateTimeForZoneInput(
                          setting.open_at,
                          setting.timezone,
                        )}
                        onChange={(event) => {
                          try {
                            updateRoundSetting(setting.code, {
                              open_at: dateTimeInZoneToIso(
                                event.target.value,
                                setting.timezone,
                              ),
                            });
                          } catch (caught) {
                            const message =
                              caught instanceof Error
                                ? caught.message
                                : 'Choose a valid opening time.';
                            setRoundFieldErrors((current) => ({
                              ...current,
                              [setting.code]: {
                                ...current[setting.code],
                                openAt: message,
                              },
                            }));
                            setRoundSaveMessages((current) => ({
                              ...current,
                              [setting.code]: message,
                            }));
                            setError(message);
                          }
                        }}
                      />
                      {errorText('openAt')}
                    </label>
                    <label className="field">
                      <span>
                        Submissions close at (
                        {setting.timezone || 'time zone required'})
                      </span>
                      <input
                        {...errorProps('closeAt')}
                        type="datetime-local"
                        value={safeDateTimeForZoneInput(
                          setting.close_at,
                          setting.timezone,
                        )}
                        onChange={(event) => {
                          try {
                            updateRoundSetting(setting.code, {
                              close_at: dateTimeInZoneToIso(
                                event.target.value,
                                setting.timezone,
                              ),
                            });
                          } catch (caught) {
                            const message =
                              caught instanceof Error
                                ? caught.message
                                : 'Choose a valid closing time.';
                            setRoundFieldErrors((current) => ({
                              ...current,
                              [setting.code]: {
                                ...current[setting.code],
                                closeAt: message,
                              },
                            }));
                            setRoundSaveMessages((current) => ({
                              ...current,
                              [setting.code]: message,
                            }));
                            setError(message);
                          }
                        }}
                      />
                      {errorText('closeAt')}
                    </label>
                  </div>
                  <fieldset className="round-type-options">
                    <legend>Marks assigned to each difficulty</legend>
                    <p className="field-hint span-all">These round settings determine marks for every imported question. Authors choose difficulty; administrators set the score.</p>
                    {(['EASY', 'MEDIUM', 'HARD'] as const).map((level) => (
                      <label className="field" key={level}>
                        <span>{level[0]}{level.slice(1).toLowerCase()}</span>
                        <div className="number-control">
                          <input
                            type="number"
                            min={1}
                            max={10000}
                            required
                            value={setting.difficulty_marks?.[level] ?? ''}
                            onChange={(event) => {
                              const value = Number(event.target.value) || 0;
                              updateRoundSetting(setting.code, {
                                difficulty_marks: {
                                  EASY: setting.difficulty_marks?.EASY ?? 0,
                                  MEDIUM: setting.difficulty_marks?.MEDIUM ?? 0,
                                  HARD: setting.difficulty_marks?.HARD ?? 0,
                                  [level]: value,
                                },
                              });
                            }}
                          />
                          <span>marks</span>
                        </div>
                      </label>
                    ))}
                  </fieldset>
                  <fieldset className="round-type-options">
                    <legend>Question formats in this round</legend>
                    {(['MCQ', 'WRITTEN'] as const).map((type) => (
                      <label key={type} className="checkbox-field">
                        <input
                          type="checkbox"
                          checked={setting.allowed_types.includes(type)}
                          onChange={(event) =>
                            updateRoundSetting(setting.code, {
                              allowed_types: event.target.checked
                                ? [...new Set([...setting.allowed_types, type])]
                                : setting.allowed_types.filter(
                                    (allowed) => allowed !== type,
                                  ),
                            })
                          }
                        />
                        {type === 'MCQ' ? 'Multiple choice' : 'Written response'}
                      </label>
                    ))}
                  </fieldset>
                  <fieldset className="round-type-options">
                    <legend>
                      Answer formats for multiple-choice questions
                    </legend>
                    {(['single', 'multiple'] as const).map((mode) => (
                      <label key={mode} className="checkbox-field">
                        <input
                          type="checkbox"
                          checked={setting.mcq_answer_modes.includes(mode)}
                          onChange={(event) =>
                            updateRoundSetting(setting.code, {
                              mcq_answer_modes: event.target.checked
                                ? [
                                    ...new Set([
                                      ...setting.mcq_answer_modes,
                                      mode,
                                    ]),
                                  ]
                                : setting.mcq_answer_modes.filter(
                                    (allowed) => allowed !== mode,
                                  ),
                            })
                          }
                        />
                        {mode === 'single'
                          ? 'Single answer'
                          : 'Multiple answers'}
                      </label>
                    ))}
                  </fieldset>
                  {setting.code === 'R1' && (
                    <fieldset className="round-type-options">
                      <legend>Subdomains allowed in Round 1</legend>
                      {allSubdomains.length ? (
                        allSubdomains.map((item) => (
                          <label
                            key={item.subdomain_id}
                            className="checkbox-field"
                          >
                            <input
                              type="checkbox"
                              checked={setting.eligible_subdomain_ids.includes(
                                item.subdomain_id!,
                              )}
                              onChange={(event) =>
                                updateRoundSetting(setting.code, {
                                  eligible_subdomain_ids: event.target.checked
                                    ? [
                                        ...new Set([
                                          ...setting.eligible_subdomain_ids,
                                          item.subdomain_id!,
                                        ]),
                                      ]
                                    : setting.eligible_subdomain_ids.filter(
                                        (id) => id !== item.subdomain_id,
                                      ),
                                })
                              }
                            />
                            {item.subdomain_name}{' '}
                            <small>· {item.domain_name}</small>
                          </label>
                        ))
                      ) : (
                        <p className="field-hint">
                          No enabled subdomains yet. Add a main domain and
                          subdomain under Domains &amp; subdomains first.
                        </p>
                      )}
                      {errorText('eligibleSubdomainIds')}
                    </fieldset>
                  )}
                  <Button
                    variant="secondary"
                    type="submit"
                    busy={busy} disabled={!setting.allowed_types.length || !setting.mcq_answer_modes.length || !setting.difficulty_marks || Object.values(setting.difficulty_marks).some(
                        (marks) => marks < 1 || marks > 10000,
                      )}
                  >
                    Save round setup
                  </Button>
                </form>
              );
            })}
          </section>
        )}
        {shown === 'taxonomy' && (
          <section className="admin-section">
            <h2>Domains &amp; subdomains</h2>
            <p className="section-intro">
              Set up the categories members use to classify questions. These
              same categories are used by contribution rules and reviewer
              assignments. Disabling a category removes it from new questions
              while keeping existing records intact.
            </p>
            <div className="taxonomy-guide">
              <article>
                <strong>Main domain</strong>
                <span>
                  Required for both rounds. Round 0 questions are general within
                  the chosen domain.
                </span>
              </article>
              <article>
                <strong>Subdomain</strong>
                <span>
                  Not used in Round 0. Round 1 requires an enabled subdomain
                  that is marked eligible in Round setup.
                </span>
              </article>
            </div>
            <h3>Main domains</h3>
            <p className="field-hint">
              Create and maintain the top-level areas members choose when
              writing questions.
            </p>
            <form
              className="admin-form"
              onSubmit={(event) => void createTaxonomy(event, 'domain')}
            >
              <h3>Add a main domain</h3>
              <div className="admin-form-grid">
                <label className="field">
                  <span>Name</span>
                  <input name="name" required minLength={2} maxLength={120} />
                </label>
                <label className="field">
                  <span>Stable key</span>
                  <input
                    name="slug"
                    required
                    pattern="[a-z0-9]+(-[a-z0-9]+)*"
                    maxLength={80}
                    placeholder="technical-writing"
                  />
                  <small className="field-hint">
                    Lowercase letters, numbers, and hyphens. Used in policy
                    rules.
                  </small>
                </label>
                <label className="field">
                  <span>Category</span>
                  <select name="category" required>
                    <option value="">Choose category</option>
                    <option value="TECHNICAL">Technical</option>
                    <option value="DESIGN">Design</option>
                    <option value="MANAGEMENT">Management</option>
                  </select>
                </label>
                <label className="field">
                  <span>Display order</span>
                  <input
                    name="sortOrder"
                    type="number"
                    min={0}
                    max={10000}
                    defaultValue={0}
                  />
                </label>
              </div>
              <Button
                variant="secondary"
                busy={busy}
                type="submit"
              >
                Create main domain
              </Button>
            </form>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Main domain</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {domains.length ? (
                    domains.map((domain) => (
                      <tr key={domain.id}>
                        <td data-label="Main domain">
                          <div className="taxonomy-rename">
                            <input
                              aria-label={`Domain name for ${domain.slug}`}
                              value={taxonomyNames[domain.id] ?? domain.name}
                              maxLength={120}
                              onChange={(event) =>
                                setTaxonomyNames((current) => ({
                                  ...current,
                                  [domain.id]: event.target.value,
                                }))
                              }
                            />
                            <span className="field-hint">({domain.slug})</span>
                          </div>
                        </td>
                        <td data-label="Category">
                          {domain.category === 'TECHNICAL'
                            ? 'Technical'
                            : domain.category === 'DESIGN'
                              ? 'Design'
                              : 'Management'}
                        </td>
                        <td data-label="Status">
                          <span
                            className={`status-chip ${domain.enabled ? 'success' : 'neutral'}`}
                          >
                            {domain.enabled ? 'Enabled' : 'Disabled'}
                          </span>
                        </td>
                        <td className="taxonomy-actions">
                          <Button
                            variant="secondary" size="compact"
                            busy={busy} disabled={!taxonomyNames[domain.id]?.trim() || (taxonomyNames[domain.id] ?? domain.name) ===
                                domain.name}

                            onClick={() =>
                              void renameTaxonomy(
                                'domain',
                                domain.id,
                                domain.name,
                              )
                            }
                          >
                            Save name
                          </Button>
                          <Button
                            variant="secondary" size="compact"
                            busy={busy}

                            onClick={() =>
                              void toggleTaxonomy(
                                'domain',
                                domain.id,
                                domain.enabled,
                              )
                            }
                          >
                            {domain.enabled ? 'Disable' : 'Enable'}
                          </Button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} className="taxonomy-empty">
                        No main domains yet. Create one above to get started.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <h3>Subdomains</h3>
            <p className="field-hint">
              Subdomains always sit under a main domain. Round 1 eligibility is
              managed separately in Round setup.
            </p>
            <form
              className="admin-form"
              onSubmit={(event) => void createTaxonomy(event, 'subdomain')}
            >
              <h3>Add a subdomain</h3>
              <div className="admin-form-grid">
                <label className="field">
                  <span>Parent main domain</span>
                  <select name="domainSlug" required defaultValue="">
                    <option value="">Choose domain</option>
                    {domains
                      .filter((item) => item.enabled)
                      .map((domain) => (
                        <option key={domain.id} value={domain.slug}>
                          {domain.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="field">
                  <span>Name</span>
                  <input name="name" required minLength={2} maxLength={120} />
                </label>
                <label className="field">
                  <span>Stable key</span>
                  <input
                    name="slug"
                    required
                    pattern="[a-z0-9]+(-[a-z0-9]+)*"
                    maxLength={80}
                    placeholder="machine-learning"
                  />
                  <small className="field-hint">
                    Lowercase letters, numbers, and hyphens. Used in policy
                    rules.
                  </small>
                </label>
                <label className="field">
                  <span>Display order</span>
                  <input
                    name="sortOrder"
                    type="number"
                    min={0}
                    max={10000}
                    defaultValue={0}
                  />
                </label>
              </div>
              <Button
                variant="secondary"
                busy={busy} disabled={!domains.some((item) => item.enabled)}
                type="submit"
              >
                Add subdomain
              </Button>
            </form>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Subdomain</th>
                    <th>Main domain</th>
                    <th>Key</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {taxonomy.some((item) => item.subdomain_id) ? (
                    taxonomy
                      .filter((item) => item.subdomain_id)
                      .map((item) => (
                        <tr key={item.subdomain_id}>
                          <td data-label="Subdomain">
                            <div className="taxonomy-rename">
                              <input
                                aria-label={`Subdomain name for ${item.subdomain_slug}`}
                                value={
                                  taxonomyNames[item.subdomain_id!] ??
                                  item.subdomain_name!
                                }
                                maxLength={120}
                                onChange={(event) =>
                                  setTaxonomyNames((current) => ({
                                    ...current,
                                    [item.subdomain_id!]: event.target.value,
                                  }))
                                }
                              />
                            </div>
                          </td>
                          <td data-label="Main domain">{item.domain_name}</td>
                          <td data-label="Key">
                            <code>{item.subdomain_slug}</code>
                          </td>
                          <td data-label="Status">
                            <span
                              className={`status-chip ${item.domain_enabled && item.subdomain_enabled ? 'success' : 'neutral'}`}
                            >
                              {!item.domain_enabled
                                ? 'Parent domain disabled'
                                : item.subdomain_enabled
                                  ? 'Enabled'
                                  : 'Disabled'}
                            </span>
                          </td>
                          <td className="taxonomy-actions">
                            <Button
                              variant="secondary" size="compact"
                              busy={busy} disabled={!taxonomyNames[item.subdomain_id!]?.trim() || (taxonomyNames[item.subdomain_id!] ??
                                  item.subdomain_name) === item.subdomain_name}

                              onClick={() =>
                                void renameTaxonomy(
                                  'subdomain',
                                  item.subdomain_id!,
                                  item.subdomain_name!,
                                )
                              }
                            >
                              Save name
                            </Button>
                            <Button
                              variant="secondary" size="compact"
                              busy={busy}

                              onClick={() =>
                                void toggleTaxonomy(
                                  'subdomain',
                                  item.subdomain_id!,
                                  item.subdomain_enabled!,
                                )
                              }
                            >
                              {item.subdomain_enabled ? 'Disable' : 'Enable'}
                            </Button>
                          </td>
                        </tr>
                      ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="taxonomy-empty">
                        No subdomains yet. Add an enabled main domain, then
                        create a subdomain beneath it.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {shown === 'policies' && (
          <section className="admin-section">
            <h2>Contribution policies</h2>
            <p className="section-intro">
              Configure minimums, targets, counting rule, timezone, dates, and
              late/revision handling explicitly.
            </p>
            <p className="field-hint">
              Each enabled policy applies to its selected round and scope. Its
              opening and deadline are optional. A round-wide opening date also
              applies, and a round-wide closing date ends submissions for every
              scope. After the policy deadline, the policy's late-submission
              rule determines whether submissions close, continue with a
              warning, or need an exception.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Round / scope</th>
                    <th>Minimum / target</th>
                    <th>Counted at</th>
                    <th>Deadline</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {policies.map((policy) => (
                    <tr key={policy.id}>
                      <td data-label="Round / scope">
                        {policy.round} ·{' '}
                        {humanize(policy.scope_type)}
                        {policy.domain_slug
                          ? ` · ${domains.find((domain) => domain.slug === policy.domain_slug)?.name ?? policy.domain_slug}`
                          : ''}
                        {policy.subdomain_slug
                          ? ` · ${policy.subdomain_slug}`
                          : ''}
                        {policy.cohort_key ? ` · ${policy.cohort_key}` : ''}
                      </td>
                      <td data-label="Minimum / target">
                        {policy.min_count} / {policy.recommended_count ?? '—'}
                      </td>
                      <td data-label="Counted at">{humanize(policy.counting_rule)}</td>
                      <td data-label="Deadline">
                        {policy.deadline ? (
                          <>
                            {new Date(policy.deadline).toLocaleString()}{' '}
                            <small>({policy.timezone})</small>
                          </>
                        ) : (
                          'No deadline'
                        )}
                      </td>
                      <td data-label="Status">
                        <span
                          className={`status-chip ${policy.enabled ? 'success' : 'neutral'}`}
                        >
                          {policy.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </td>
                      <td>
                        <div className="policy-row-actions">
                          <Button
                            variant="secondary" size="compact"

                            onClick={() => {
                              setEditingPolicy(policy.id);
                              setPolicyForm({
                                round: policy.round,
                                scopeType: policy.scope_type,
                                domainSlug: policy.domain_slug ?? '',
                                subdomainSlug: policy.subdomain_slug ?? '',
                                cohortKey: policy.cohort_key ?? '',
                                timezone: policy.timezone,
                                minCount: String(policy.min_count),
                                recommendedCount:
                                  policy.recommended_count === null
                                    ? ''
                                    : String(policy.recommended_count),
                                countingRule: policy.counting_rule,
                                opensAt: dateTimeForZoneInput(
                                  policy.opens_at,
                                  policy.timezone,
                                ),
                                deadline: dateTimeForZoneInput(
                                  policy.deadline,
                                  policy.timezone,
                                ),
                                lateSubmissionRule: policy.late_submission_rule,
                                revisionAfterDeadlineRule:
                                  policy.revision_after_deadline_rule,
                                enabled: policy.enabled,
                              });
                              document
                                .getElementById('policy-form')
                                ?.scrollIntoView({ block: 'start' });
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="danger" size="compact"

                            busy={busy}
                            aria-label={`Delete ${policy.round} ${policy.scope_type} contribution rule`}
                            onClick={() => void deletePolicy(policy)}
                          >
                            <Trash2 size={14} /> Delete
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form
              id="policy-form"
              className="admin-form"
              onSubmit={(event) => void savePolicy(event)}
            >
              <h3>
                {editingPolicy ? 'Edit policy' : 'Add contribution policy'}
              </h3>
              <div className="admin-form-grid">
                <label className="field">
                  <span>Round</span>
                  <select
                    required
                    value={policyForm.round}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        round: event.target.value as PolicyForm['round'],
                        subdomainSlug: '',
                      })
                    }
                  >
                    <option value="">Choose round</option>
                    <option value="R0">Round 0</option>
                    <option value="R1">Round 1</option>
                  </select>
                </label>
                <label className="field">
                  <span>Scope</span>
                  <select
                    required
                    value={policyForm.scopeType}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        scopeType: event.target
                          .value as PolicyForm['scopeType'],
                        domainSlug: '',
                        subdomainSlug: '',
                        cohortKey: '',
                      })
                    }
                  >
                    <option value="">Choose scope</option>
                    <option value="ROUND">Round</option>
                    <option value="DOMAIN">Domain</option>
                    <option value="SUBDOMAIN">Subdomain</option>
                    <option value="COHORT">Cohort</option>
                  </select>
                </label>
                {policyForm.scopeType === 'DOMAIN' && (
                  <label className="field">
                    <span>Domain slug</span>
                    <select
                      value={policyForm.domainSlug}
                      onChange={(event) =>
                        setPolicyForm({
                          ...policyForm,
                          domainSlug: event.target.value,
                        })
                      }
                    >
                      <option value="">Choose domain</option>
                      {domains
                        .filter((domain) => domain.enabled)
                        .map((domain) => (
                          <option key={domain.id} value={domain.slug}>
                            {domain.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {policyForm.scopeType === 'SUBDOMAIN' && (
                  <label className="field">
                    <span>Subdomain</span>
                    <select
                      value={policyForm.subdomainSlug}
                      onChange={(event) =>
                        setPolicyForm({
                          ...policyForm,
                          subdomainSlug: event.target.value,
                        })
                      }
                    >
                      <option value="">Choose subdomain</option>
                      {eligiblePolicySubdomains.map((item) => (
                        <option
                          key={item.subdomain_id}
                          value={item.subdomain_slug!}
                        >
                          {item.subdomain_name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {policyForm.scopeType === 'COHORT' && (
                  <label className="field">
                    <span>Cohort key</span>
                    <input
                      value={policyForm.cohortKey}
                      onChange={(event) =>
                        setPolicyForm({
                          ...policyForm,
                          cohortKey: event.target.value,
                        })
                      }
                      required
                    />
                  </label>
                )}
                <label className="field">
                  <span>Minimum count</span>
                  <input
                    type="number"
                    min="0"
                    required
                    value={policyForm.minCount}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        minCount: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>Optional target</span>
                  <input
                    type="number"
                    min="0"
                    value={policyForm.recommendedCount}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        recommendedCount: event.target.value,
                      })
                    }
                    placeholder="Leave blank for none"
                  />
                </label>
                <label className="field">
                  <span>Count contribution at</span>
                  <select
                    required
                    value={policyForm.countingRule}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        countingRule: event.target
                          .value as PolicyForm['countingRule'],
                      })
                    }
                  >
                    <option value="">Choose a counting rule</option>
                    <option value="SUBMITTED">Submitted</option>
                    <option value="LEAD_APPROVED">Lead approved</option>
                    <option value="FULLY_APPROVED">Fully approved</option>
                  </select>
                </label>
                <label className="field">
                  <span>Timezone</span>
                  <input
                    required
                    value={policyForm.timezone}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        timezone: event.target.value,
                      })
                    }
                    placeholder="e.g. Asia/Kolkata"
                  />
                </label>
                <label className="field">
                  <span>
                    Opens at <small>Leave blank for no scheduled opening</small>
                  </span>
                  <input
                    type="datetime-local"
                    value={policyForm.opensAt}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        opensAt: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>
                    Deadline <small>Leave blank for no deadline</small>
                  </span>
                  <input
                    type="datetime-local"
                    value={policyForm.deadline}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        deadline: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>Late submission</span>
                  <select
                    required
                    value={policyForm.lateSubmissionRule}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        lateSubmissionRule: event.target
                          .value as PolicyForm['lateSubmissionRule'],
                      })
                    }
                  >
                    <option value="">Choose a rule</option>
                    <option value="CLOSE">Close submissions</option>
                    <option value="WARN">Allow with warning</option>
                    <option value="ADMIN_EXCEPTION">
                      Require admin exception
                    </option>
                  </select>
                </label>
                <label className="field">
                  <span>Revision after deadline</span>
                  <select
                    required
                    value={policyForm.revisionAfterDeadlineRule}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        revisionAfterDeadlineRule: event.target
                          .value as PolicyForm['revisionAfterDeadlineRule'],
                      })
                    }
                  >
                    <option value="">Choose a rule</option>
                    <option value="ALLOW">Allow</option>
                    <option value="ADMIN_EXCEPTION">
                      Require admin exception
                    </option>
                  </select>
                </label>
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={policyForm.enabled}
                    onChange={(event) =>
                      setPolicyForm({
                        ...policyForm,
                        enabled: event.target.checked,
                      })
                    }
                  />{' '}
                  Policy enabled
                </label>
              </div>
              <div className="decision-actions">
                <Button variant="primary" busy={busy} type="submit">
                  {editingPolicy
                      ? 'Update policy'
                      : 'Create policy'}
                </Button>
                {editingPolicy && (
                  <Button
                    variant="secondary"

                    onClick={() => {
                      setEditingPolicy(null);
                      setPolicyForm(blankPolicy);
                    }}
                  >
                    Cancel edit
                  </Button>
                )}
              </div>
            </form>
          </section>
        )}

        {shown === 'sheets' && (
          <section className="admin-section">
            <h2>Recruitment Portal Excel export</h2>
            <p className="section-intro">
              Download fully approved MCQs in the Recruitment Portal import layout. The workbook includes Domains, Subdomains, Tests, Questions, and Options. Required test schedules, guidelines, marks, and requirement flags are blank because Question Portal does not store those values.
            </p>
            <div className="decision-actions">
              <Button variant="secondary"  busy={busy} onClick={() => void downloadRecruitmentWorkbook()}>
                Download MCQ workbook
              </Button>
              <Button variant="secondary"  busy={busy} disabled={!sheetConfigured || !sheetForm.spreadsheetId} onClick={() => void syncRecruitmentWorkbook()}>
                Sync workbook to Google Sheets
              </Button>
            </div>
            <p className="field-hint">
              Sync updates the Domains, Subdomains, Tests, Questions, and Options tabs. It preserves target IDs and test setup values already entered in the sheet. Answer keys, explanations, and image URLs follow the export switches below.
            </p>
            <h2>Google Sheets publishing</h2>
            <p className="section-intro">
              Only the current fully approved revision is exported. Keep Round 0
              and Round 1 on separate tabs.
            </p>
            {!sheetConfigured && (
              <div className="portal-notice warning">
                Add <code>GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON</code> to the API
                environment before testing or enabling sync.
              </div>
            )}
            <form
              className="admin-form"
              onSubmit={(event) => void saveSheets(event)}
            >
              <div className="admin-form-grid">
                <label className="field">
                  <span>Spreadsheet ID</span>
                  <input
                    required
                    minLength={10}
                    value={sheetForm.spreadsheetId}
                    onChange={(event) =>
                      setSheetForm({
                        ...sheetForm,
                        spreadsheetId: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>Round 0 tab</span>
                  <input
                    required
                    value={sheetForm.round0Tab}
                    onChange={(event) =>
                      setSheetForm({
                        ...sheetForm,
                        round0Tab: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>Round 1 tab</span>
                  <input
                    required
                    value={sheetForm.round1Tab}
                    onChange={(event) =>
                      setSheetForm({
                        ...sheetForm,
                        round1Tab: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={sheetForm.exportAnswerKeys}
                    onChange={(event) =>
                      setSheetForm({
                        ...sheetForm,
                        exportAnswerKeys: event.target.checked,
                      })
                    }
                  />{' '}
                  Export answer keys
                </label>
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={sheetForm.exportExplanations}
                    onChange={(event) =>
                      setSheetForm({
                        ...sheetForm,
                        exportExplanations: event.target.checked,
                      })
                    }
                  />{' '}
                  Export explanations
                </label>
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={sheetForm.exportAttachmentUrls}
                    onChange={(event) =>
                      setSheetForm({
                        ...sheetForm,
                        exportAttachmentUrls: event.target.checked,
                      })
                    }
                  />{' '}
                  Export image URLs
                </label>
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={sheetForm.enabled}
                    onChange={(event) =>
                      setSheetForm({
                        ...sheetForm,
                        enabled: event.target.checked,
                      })
                    }
                  />{' '}
                  Enable background sync
                </label>
              </div>
              <div className="decision-actions">
                <Button variant="primary" busy={busy} type="submit">
                  Save Sheet settings
                </Button>
                <Button
                  variant="secondary"

                  busy={busy} disabled={!sheetConfigured}
                  onClick={() => void testSheets()}
                >
                  Test connection
                </Button>
                <Button
                  variant="secondary"

                  busy={busy} disabled={!sheetConfigured || !sheetForm.enabled || !sheetForm.spreadsheetId}
                  onClick={() => setConfirmResync(true)}
                >
                  Re-sync all approved questions
                </Button>
              </div>
              {confirmResync && (
                <div
                  className="admin-confirm-panel"
                  role="group"
                  aria-label="Confirm Google Sheets re-sync"
                >
                  <strong>
                    Queue every currently approved question for re-sync?
                  </strong>
                  <span>
                    Existing sheet rows are updated using stable question IDs.
                  </span>
                  <div>
                    <Button
                      variant="secondary" size="compact"

                      busy={busy}
                      onClick={() => setConfirmResync(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="primary" size="compact"

                      busy={busy}
                      onClick={() => void resyncSheets()}
                    >
                      Confirm re-sync
                    </Button>
                  </div>
                </div>
              )}
            </form>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Question / revision</th>
                    <th>State</th>
                    <th>Attempts</th>
                    <th>Last error</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr key={job.id}>
                      <td data-label="Question / revision">
                        {job.question_id.slice(0, 8)}… /{' '}
                        {job.revision_id.slice(0, 8)}…
                      </td>
                      <td data-label="State">
                        <span
                          className={`status-chip ${statusTone(job.status)}`}
                        >
                          {statusLabel(job.status)}
                        </span>
                      </td>
                      <td data-label="Attempts">{job.attempts}</td>
                      <td data-label="Last error">{job.last_error ?? '—'}</td>
                      <td>
                        {job.status === 'FAILED' && (
                          <Button
                            variant="secondary" size="compact"
                            busy={busy}

                            onClick={() => void retryJob(job.id)}
                          >
                            Retry
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {shown === 'recruitment' && (
          <section className="admin-section">
            <h2>Recruitment Portal API</h2>
            <p className="section-intro">Send immutable, approved R0/R1 MCQ and Written revisions to the Recruitment staging queue. Recruitment owns test setup and candidate assignment.</p>
            <div className="portal-notice">
              {recruitmentState?.configured ? 'Server credentials are configured.' : 'Set RECRUITMENT_API_BASE_URL and RECRUITMENT_API_TOKEN in the API environment.'}
              {' '}Integration {recruitmentState?.enabled ? 'enabled' : 'disabled'} · Environment: {recruitmentState?.environment ?? 'unknown'}
            </div>
            <div className="decision-actions">
              <Button variant="secondary"  busy={busy} disabled={!recruitmentState?.configured} onClick={() => void refreshRecruitmentCatalog()}>Refresh Recruitment catalog</Button>
              {(['R0', 'R1'] as const).map((round) => <label className="checkbox-field" key={round}>
                <input type="checkbox" checked={recruitmentRounds.includes(round)} onChange={(event) => setRecruitmentRounds((current) => event.target.checked ? [...current, round] : current.filter((value) => value !== round))} /> {round}
              </label>)}
              <Button variant="secondary"  busy={busy} disabled={!recruitmentRounds.length} onClick={() => void previewRecruitmentSync()}>Preview eligible questions</Button>
            </div>
            {recruitmentPreview && <div className="admin-confirm-panel">
              <strong>{recruitmentPreview.eligible_count} eligible · {recruitmentPreview.excluded_count} excluded · {recruitmentPreview.estimated_bytes.toLocaleString()} bytes</strong>
              {recruitmentPreview.excluded.slice(0, 8).map((item) => <span key={`${item.question_id}:${item.reason}`}>{item.question_id.slice(0, 8)}… — {item.reason}</span>)}
              <div><Button variant="primary" size="compact"  busy={busy} disabled={!recruitmentPreview.eligible_count || !recruitmentState?.enabled} onClick={() => void queueRecruitmentSync()}>Queue immutable batch</Button></div>
            </div>}
            <h3>Taxonomy mappings</h3>
            <p className="field-hint">Map each QuestionDesk domain and subdomain to the corresponding Recruitment ID. Similar names are not mapped automatically.</p>
            {!recruitmentCatalog?.targets.length && <p className="field-hint">Refresh the Recruitment catalog to load available target IDs.</p>}
            <div className="table-wrap"><table><thead><tr><th>QuestionDesk taxonomy</th><th>Recruitment target</th><th /></tr></thead><tbody>
              {recruitmentCatalog?.sources.map((source) => {
                const key = `${source.object_type}:${source.questiondesk_id}`;
                const targets = recruitmentCatalog.targets.filter((target) => target.object_type === source.object_type && target.enabled && (source.object_type !== 'SUBDOMAIN' || !source.parent_id || target.parent_target_id));
                return <tr key={key}><td data-label="QuestionDesk taxonomy">{source.object_type === 'SUBDOMAIN' ? '↳ ' : ''}{source.name} <span className="field-hint">({source.slug})</span></td><td data-label="Recruitment target"><select value={mappingTargets[key] ?? ''} onChange={(event) => setMappingTargets((current) => ({ ...current, [key]: event.target.value }))}><option value="">Choose target…</option>{targets.map((target) => <option key={target.target_id} value={target.target_id}>{target.name} · {target.slug}</option>)}</select></td><td><Button variant="secondary" size="compact"  busy={busy} disabled={!mappingTargets[key]} onClick={() => void saveRecruitmentMapping(source.object_type, source.questiondesk_id)}>Save mapping</Button></td></tr>;
              })}
            </tbody></table></div>
            <h3>Recent API sync jobs</h3>
            <div className="table-wrap"><table><thead><tr><th>Batch</th><th>Status</th><th>Questions</th><th>Attempts</th><th>Error</th><th /></tr></thead><tbody>
              {recruitmentState?.jobs.map((job) => <tr key={job.id}><td data-label="Batch">{job.source_batch_id.slice(0, 8)}…</td><td data-label="Status">{job.status}</td><td data-label="Questions">{job.item_count}</td><td data-label="Attempts">{job.attempts}</td><td data-label="Error">{job.last_error_code ?? '—'}</td><td>{job.status === 'FAILED' && <Button variant="secondary" size="compact"  busy={busy} onClick={() => void retryRecruitmentJob(job.id)}>Retry</Button>}</td></tr>)}
              {!recruitmentState?.jobs.length && <tr><td colSpan={6}>No API sync jobs yet.</td></tr>}
            </tbody></table></div>
            <h3>Withdraw a synced question</h3>
            <p className="field-hint">This queues an idempotent notice to Recruitment. It does not delete source content or historical candidate attempts.</p>
            <form className="admin-form" onSubmit={(event) => void queueRecruitmentWithdrawal(event)}>
              <div className="admin-form-grid">
                <label className="field"><span>QuestionDesk question ID</span><input required value={withdrawalForm.questionId} onChange={(event) => setWithdrawalForm({ ...withdrawalForm, questionId: event.target.value })} /></label>
                <label className="field"><span>Revision ID (optional)</span><input value={withdrawalForm.revisionId} onChange={(event) => setWithdrawalForm({ ...withdrawalForm, revisionId: event.target.value })} /></label>
                <label className="field"><span>Reason</span><input required minLength={5} maxLength={1000} value={withdrawalForm.reason} onChange={(event) => setWithdrawalForm({ ...withdrawalForm, reason: event.target.value })} /></label>
              </div>
              <Button variant="secondary" type="submit" busy={busy} disabled={!recruitmentState?.configured}>Queue withdrawal</Button>
            </form>
            <div className="table-wrap"><table><thead><tr><th>Operation</th><th>Question</th><th>Scope</th><th>Status</th><th>Error</th></tr></thead><tbody>
              {recruitmentState?.withdrawals.map((item) => <tr key={item.id}><td data-label="Operation">{item.source_operation_id.slice(0, 8)}…</td><td data-label="Question">{item.source_question_id.slice(0, 8)}…</td><td data-label="Scope">{item.scope}</td><td data-label="Status">{item.status}</td><td data-label="Error">{item.last_error_code ?? '—'}</td></tr>)}
              {!recruitmentState?.withdrawals.length && <tr><td colSpan={5}>No withdrawal requests yet.</td></tr>}
            </tbody></table></div>
          </section>
        )}

        {shown === 'audit' && (
          <section className="admin-section">
            <h2>Audit history</h2>
            <p className="section-intro">
              Recent access, review, policy, and publishing actions.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Record</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((item) => (
                    <tr key={item.id}>
                      <td data-label="When">{new Date(item.created_at).toLocaleString()}</td>
                      <td data-label="Actor">{item.actor_email ?? 'System'}</td>
                      <td data-label="Action">{item.action}</td>
                      <td data-label="Record">
                        {item.entity_type}
                        {item.entity_id
                          ? ` · ${item.entity_id.slice(0, 8)}`
                          : ''}
                      </td>
                      <td data-label="Details">
                        <code>{JSON.stringify(item.summary)}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </PortalLayout>
  );
}
