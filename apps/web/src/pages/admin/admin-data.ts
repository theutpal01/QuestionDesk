export type UserRecord = {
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
export type Policy = {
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
export type AllowEntry = {
  email: string;
  enabled: boolean;
  approved_by_name: string | null;
  created_at: string;
};
export type AllowlistData = { entries: AllowEntry[]; allowedDomains: string[] };
export type Job = {
  id: string;
  question_id: string;
  revision_id: string;
  status: string;
  attempts: number;
  last_error: string | null;
  next_attempt_at: string;
  synced_at: string | null;
};
export type RecruitmentAdminState = {
  configured: boolean;
  enabled: boolean;
  environment: string;
  mappings: Array<{
    object_type: 'DOMAIN' | 'SUBDOMAIN';
    questiondesk_id: string;
    recruitment_id: string;
    target_label: string;
    source_slug: string | null;
    source_name: string | null;
    subdomain_slug: string | null;
    subdomain_name: string | null;
  }>;
  jobs: Array<{
    id: string;
    source_batch_id: string;
    status: string;
    item_count: number;
    attempts: number;
    last_error_code: string | null;
    created_at: string;
  }>;
  withdrawals: Array<{
    id: string;
    source_operation_id: string;
    source_question_id: string;
    scope: string;
    status: string;
    attempts: number;
    last_error_code: string | null;
    created_at: string;
  }>;
};
export type RecruitmentCatalog = {
  targets: Array<{
    object_type: 'DOMAIN' | 'SUBDOMAIN';
    target_id: string;
    slug: string;
    name: string;
    parent_target_id: string | null;
    enabled: boolean;
  }>;
  sources: Array<{
    object_type: 'DOMAIN' | 'SUBDOMAIN';
    questiondesk_id: string;
    slug: string;
    name: string;
    parent_id: string | null;
  }>;
  mappings: Array<{
    object_type: 'DOMAIN' | 'SUBDOMAIN';
    questiondesk_id: string;
    recruitment_id: string;
  }>;
};
export type AuditEntry = {
  id: string;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: Record<string, unknown>;
  created_at: string;
};
export type TaxonomyRow = {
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
export type RoundSetting = {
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

export const roundName = (code: string) =>
  code === 'R0' ? 'Round 0' : code === 'R1' ? 'Round 1' : code;
export const shortId = (id: string) => id.slice(0, 8);
export const dateTime = (value: string, timeZone?: string) =>
  new Date(value).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(timeZone ? { timeZone } : {}),
  });

export type Domain = {
  id: string;
  slug: string;
  name: string;
  category: TaxonomyRow['category'];
  enabled: boolean;
};
export function domainsOf(taxonomy: readonly TaxonomyRow[]): Domain[] {
  return [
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
}
/** Subdomains that can be used now: on, and in a domain that is on. */
export const usableSubdomains = (taxonomy: readonly TaxonomyRow[]) =>
  taxonomy.filter(
    (item) =>
      item.domain_enabled && item.subdomain_id && item.subdomain_enabled,
  );

/** Coding questions are no longer offered, so older settings drop them. */
export const withoutCoding = (rounds: RoundSetting[]): RoundSetting[] =>
  rounds.map((round) => ({
    ...round,
    allowed_types: round.allowed_types.filter((type) => type !== 'CODING'),
  }));
