import { useState } from 'react';
import { Pencil, Plus, Target, Trash2 } from 'lucide-react';
import { FormSheet, SectionHeader } from '@/components/AdminParts';
import { Button } from '@/components/Button';
import { Choice, type ChoiceOption } from '@/components/Choice';
import { confirmAction } from '@/components/ConfirmDialog';
import { DataTable } from '@/components/DataTable';
import { DateTimeField } from '@/components/DateTimeField';
import { EmptyState, FieldError } from '@/components/Feedback';
import { CheckField, FormField } from '@/components/FormField';
import { EnabledBadge } from '@/components/StatusChip';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { humanize } from '@/lib/status';
import { isoToZoned, timeZones, zonedToIso } from '@/lib/zoned-time';
import {
  dateTime,
  domainsOf,
  roundName,
  usableSubdomains,
  type Policy,
  type RoundSetting,
  type TaxonomyRow,
} from './admin-data';
import { SectionPending, useAdmin, useSectionData } from './admin-tools';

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

const formFor = (policy: Policy): PolicyForm => ({
  round: policy.round,
  scopeType: policy.scope_type,
  domainSlug: policy.domain_slug ?? '',
  subdomainSlug: policy.subdomain_slug ?? '',
  cohortKey: policy.cohort_key ?? '',
  timezone: policy.timezone,
  minCount: String(policy.min_count),
  recommendedCount:
    policy.recommended_count === null ? '' : String(policy.recommended_count),
  countingRule: policy.counting_rule,
  opensAt: isoToZoned(policy.opens_at, policy.timezone),
  deadline: isoToZoned(policy.deadline, policy.timezone),
  lateSubmissionRule: policy.late_submission_rule,
  revisionAfterDeadlineRule: policy.revision_after_deadline_rule,
  enabled: policy.enabled,
});

/** The choices still to be made before a rule can be saved. */
function missingFields(form: PolicyForm) {
  const needed: Array<keyof PolicyForm> = [
    'round',
    'scopeType',
    'countingRule',
    'timezone',
    'lateSubmissionRule',
    'revisionAfterDeadlineRule',
  ];
  if (form.scopeType === 'DOMAIN') needed.push('domainSlug');
  if (form.scopeType === 'SUBDOMAIN') needed.push('subdomainSlug');
  return needed.filter((field) => !form[field]);
}

type RulesData = {
  policies: Policy[];
  taxonomy: TaxonomyRow[];
  rounds: RoundSetting[];
};

export function RulesSection() {
  const { request, run, busy } = useAdmin();
  const { data, failed, reload } = useSectionData<RulesData>(
    'policies',
    async () => {
      const [policies, taxonomy, rounds] = await Promise.all([
        request<Policy[]>('/policies'),
        request<TaxonomyRow[]>('/taxonomy'),
        request<RoundSetting[]>('/rounds'),
      ]);
      return { policies, taxonomy, rounds };
    },
  );
  const [editing, setEditing] = useState<Policy | 'new' | null>(null);
  const [round, setRound] = useState('');
  if (!data)
    return (
      <SectionPending
        name="Contribution rules"
        failed={failed}
        onRetry={reload}
      />
    );
  const { policies, taxonomy } = data;

  function scope(policy: Policy) {
    if (policy.scope_type === 'ROUND') return 'everyone';
    if (policy.scope_type === 'COHORT') return `cohort ${policy.cohort_key}`;
    if (policy.scope_type === 'SUBDOMAIN')
      return (
        taxonomy.find((item) => item.subdomain_slug === policy.subdomain_slug)
          ?.subdomain_name ??
        policy.subdomain_slug ??
        'subdomain'
      );
    return (
      taxonomy.find((item) => item.domain_slug === policy.domain_slug)
        ?.domain_name ??
      policy.domain_slug ??
      'domain'
    );
  }
  const nameOf = (policy: Policy) =>
    `${roundName(policy.round)}, ${scope(policy)}`;

  async function remove(policy: Policy) {
    if (
      !(await confirmAction({
        title: 'Delete this contribution rule?',
        message: `${nameOf(policy)}. Submissions that depend on it may be blocked until another matching rule is enabled.`,
        confirmLabel: 'Delete rule',
        danger: true,
      }))
    )
      return;
    await run(async () => {
      await request(`/policies/${policy.id}`, { method: 'DELETE' });
      await reload();
      return `${nameOf(policy)} contribution rule deleted.`;
    }, 'Could not delete the contribution rule.');
  }

  return (
    <section className="admin-section">
      <SectionHeader
        title="Contribution rules"
        action={
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Plus /> Add rule
          </Button>
        }
      >
        How many questions each group should write, and by when. The round’s own
        opening and closing dates always apply too.
      </SectionHeader>
      <DataTable
        label="Contribution rules"
        rows={policies.filter((policy) => !round || policy.round === round)}
        rowKey={(policy) => policy.id}
        rowName={(policy) => `the ${nameOf(policy)} rule`}
        counted={{ one: 'rule', many: 'rules' }}
        search={
          policies.length
            ? { label: 'Search who a rule applies to', text: nameOf }
            : undefined
        }
        filters={
          policies.length > 0 && (
            <div className="w-full sm:w-44">
              <Choice
                aria-label="Round"
                value={round}
                onChange={setRound}
                options={[
                  { value: '', label: 'Any round' },
                  { value: 'R0', label: 'Round 0' },
                  { value: 'R1', label: 'Round 1' },
                ]}
              />
            </div>
          )
        }
        empty={
          policies.length ? (
            <EmptyState icon={<Target />} title="No rules for this round" />
          ) : (
            <EmptyState icon={<Target />} title="No contribution rules yet">
              Add one to give people a target and a deadline.
            </EmptyState>
          )
        }
        columns={[
          {
            id: 'scope',
            label: 'Applies to',
            sort: nameOf,
            cell: (policy) => (
              <>
                <strong>{roundName(policy.round)}</strong>, {scope(policy)}
              </>
            ),
          },
          {
            id: 'count',
            label: 'Questions',
            sort: (policy) => policy.min_count,
            cell: (policy) =>
              `${policy.min_count} minimum${policy.recommended_count === null ? '' : `, ${policy.recommended_count} recommended`}`,
          },
          {
            id: 'counted',
            label: 'Counted once',
            sort: (policy) => humanize(policy.counting_rule),
            cell: (policy) => humanize(policy.counting_rule),
          },
          {
            id: 'deadline',
            label: 'Deadline',
            sort: (policy) =>
              policy.deadline ? Date.parse(policy.deadline) : null,
            cell: (policy) =>
              policy.deadline ? (
                <>
                  {dateTime(policy.deadline, policy.timezone)}
                  <small className="block text-muted-foreground">
                    {policy.timezone}
                  </small>
                </>
              ) : (
                'None'
              ),
          },
          {
            id: 'enabled',
            label: 'Rule',
            sort: (policy) => (policy.enabled ? 0 : 1),
            cell: (policy) => <EnabledBadge enabled={policy.enabled} />,
          },
        ]}
        actions={(policy) => (
          <>
            <DropdownMenuItem onSelect={() => setEditing(policy)}>
              <Pencil /> Edit
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              disabled={busy}
              onSelect={() => void remove(policy)}
            >
              <Trash2 /> Delete
            </DropdownMenuItem>
          </>
        )}
      />
      {editing && (
        <RuleSheet
          policy={editing === 'new' ? null : editing}
          data={data}
          onSaved={reload}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function RuleSheet({
  policy,
  data,
  onSaved,
  onClose,
}: {
  policy: Policy | null;
  data: RulesData;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const { request, run, busy } = useAdmin();
  const [form, setForm] = useState(() =>
    policy ? formFor(policy) : blankPolicy,
  );
  const [tried, setTried] = useState(false);
  const missing = tried ? missingFields(form) : [];
  const edit = (change: Partial<PolicyForm>) =>
    setForm((current) => ({ ...current, ...change }));

  const roundSetting = (code: string) =>
    data.rounds.find((item) => item.code === code);
  const eligibleSubdomains =
    form.round === 'R1'
      ? usableSubdomains(data.taxonomy).filter((item) =>
          roundSetting('R1')?.eligible_subdomain_ids.includes(
            item.subdomain_id!,
          ),
        )
      : [];

  async function save(element: HTMLFormElement) {
    setTried(true);
    if (missingFields(form).length) {
      window.requestAnimationFrame(() =>
        element.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return false;
    }
    return run(async () => {
      await request(policy ? `/policies/${policy.id}` : '/policies', {
        method: policy ? 'PATCH' : 'POST',
        body: JSON.stringify({
          round: form.round,
          scopeType: form.scopeType,
          ...(form.scopeType === 'DOMAIN'
            ? { domainSlug: form.domainSlug }
            : {}),
          ...(form.scopeType === 'SUBDOMAIN'
            ? { subdomainSlug: form.subdomainSlug }
            : {}),
          ...(form.scopeType === 'COHORT' ? { cohortKey: form.cohortKey } : {}),
          timezone: form.timezone,
          minCount: Number(form.minCount),
          recommendedCount:
            form.recommendedCount === '' ? null : Number(form.recommendedCount),
          countingRule: form.countingRule,
          opensAt: zonedToIso(form.opensAt, form.timezone),
          deadline: zonedToIso(form.deadline, form.timezone),
          lateSubmissionRule: form.lateSubmissionRule,
          revisionAfterDeadlineRule: form.revisionAfterDeadlineRule,
          enabled: form.enabled,
        }),
      });
      await onSaved();
      return 'Contribution rule saved.';
    }, 'Could not save the rule.');
  }

  /** A choice that has to be made before saving. */
  const choice = <Field extends keyof PolicyForm>(
    field: Field,
    label: string,
    options: ChoiceOption[],
    onChange: (value: PolicyForm[Field]) => void = (value) =>
      edit({ [field]: value }),
  ) => {
    const error = missing.includes(field);
    return (
      <FormField>
        <span>{label}</span>
        <Choice
          value={String(form[field])}
          onChange={(value) => onChange(value as PolicyForm[Field])}
          options={options}
          aria-invalid={error}
          aria-describedby={error ? `rule-${field}-error` : undefined}
        />
        <FieldError
          id={`rule-${field}-error`}
          message={error ? 'Choose one to save this rule.' : undefined}
        />
      </FormField>
    );
  };

  return (
    <FormSheet
      wide
      title={policy ? 'Edit contribution rule' : 'Add contribution rule'}
      description="After the deadline, the late rule decides whether people can still submit."
      submitLabel={policy ? 'Save rule' : 'Add rule'}
      busy={busy}
      onSubmit={save}
      onClose={onClose}
    >
      <div className="admin-form-grid">
        {choice(
          'round',
          'Round',
          [
            { value: 'R0', label: 'Round 0' },
            { value: 'R1', label: 'Round 1' },
          ],
          (round) =>
            edit({
              round,
              subdomainSlug: '',
              // A rule nearly always shares its round's time zone.
              timezone: form.timezone || roundSetting(round)?.timezone || '',
            }),
        )}
        {choice(
          'scopeType',
          'Applies to',
          [
            { value: 'ROUND', label: 'Everyone' },
            { value: 'DOMAIN', label: 'Domain' },
            { value: 'SUBDOMAIN', label: 'Subdomain' },
            { value: 'COHORT', label: 'Cohort' },
          ],
          (scopeType) =>
            edit({
              scopeType,
              domainSlug: '',
              subdomainSlug: '',
              cohortKey: '',
            }),
        )}
        {form.scopeType === 'DOMAIN' &&
          choice(
            'domainSlug',
            'Domain',
            domainsOf(data.taxonomy)
              .filter((domain) => domain.enabled)
              .map((domain) => ({ value: domain.slug, label: domain.name })),
          )}
        {form.scopeType === 'SUBDOMAIN' && (
          <div>
            {choice(
              'subdomainSlug',
              'Subdomain',
              eligibleSubdomains.map((item) => ({
                value: item.subdomain_slug!,
                label: item.subdomain_name!,
              })),
            )}
            {!eligibleSubdomains.length && (
              <p className="field-hint mt-1.5">
                {form.round === 'R1'
                  ? 'Allow a subdomain in Round setup first.'
                  : 'Only Round 1 uses subdomains.'}
              </p>
            )}
          </div>
        )}
        {form.scopeType === 'COHORT' && (
          <FormField>
            <span>Cohort key</span>
            <Input
              value={form.cohortKey}
              onChange={(event) => edit({ cohortKey: event.target.value })}
              required
            />
          </FormField>
        )}
        <FormField>
          <span>Minimum questions</span>
          <Input
            type="number"
            min="0"
            required
            value={form.minCount}
            onChange={(event) => edit({ minCount: event.target.value })}
          />
        </FormField>
        <FormField>
          <span>Recommended count</span>
          <Input
            type="number"
            min="0"
            value={form.recommendedCount}
            onChange={(event) => edit({ recommendedCount: event.target.value })}
            placeholder="Leave blank for none"
          />
        </FormField>
        {choice('countingRule', 'Count a question once it is', [
          { value: 'SUBMITTED', label: 'Submitted' },
          { value: 'LEAD_APPROVED', label: 'Lead approved' },
          { value: 'FULLY_APPROVED', label: 'Fully approved' },
        ])}
        {choice(
          'timezone',
          'Time zone',
          timeZones(form.timezone).map((zone) => ({
            value: zone,
            label: zone.replaceAll('_', ' '),
          })),
        )}
      </div>
      <FormField>
        <span>
          Opens at <small>Leave empty for no scheduled opening</small>
        </span>
        <DateTimeField
          label="Opening"
          value={form.opensAt}
          onChange={(opensAt) => edit({ opensAt })}
        />
      </FormField>
      <FormField>
        <span>
          Deadline <small>Leave empty for no deadline</small>
        </span>
        <DateTimeField
          label="Deadline"
          defaultTime="23:59"
          value={form.deadline}
          onChange={(deadline) => edit({ deadline })}
        />
      </FormField>
      <div className="admin-form-grid">
        {choice('lateSubmissionRule', 'Late submission', [
          { value: 'CLOSE', label: 'Close submissions' },
          { value: 'WARN', label: 'Allow with warning' },
          { value: 'ADMIN_EXCEPTION', label: 'Require admin exception' },
        ])}
        {choice('revisionAfterDeadlineRule', 'Revision after deadline', [
          { value: 'ALLOW', label: 'Allow' },
          { value: 'ADMIN_EXCEPTION', label: 'Require admin exception' },
        ])}
      </div>
      <CheckField>
        <Switch
          checked={form.enabled}
          onCheckedChange={(enabled) => edit({ enabled })}
        />
        Rule enabled
      </CheckField>
    </FormSheet>
  );
}
