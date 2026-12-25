import { useState } from 'react';
import { KeyRound, UserCheck, Users, UserX } from 'lucide-react';
import { FormSheet, SectionHeader } from '@/components/AdminParts';
import { Button } from '@/components/Button';
import { Choice } from '@/components/Choice';
import { DataTable } from '@/components/DataTable';
import { EmptyState } from '@/components/Feedback';
import { CheckField, FormField } from '@/components/FormField';
import { EnabledBadge } from '@/components/StatusChip';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  cohortValue,
  matchesPerson,
  NO_COHORT,
  NO_PEOPLE_FILTERS,
  type PeopleFilters,
} from '@/lib/people-filter';
import { humanize } from '@/lib/status';
import {
  domainsOf,
  usableSubdomains,
  type Domain,
  type TaxonomyRow,
  type UserRecord,
} from './admin-data';
import {
  SectionPending,
  useAdmin,
  useBulkAccess,
  useSectionData,
} from './admin-tools';

function roleSummary(user: UserRecord, taxonomy: readonly TaxonomyRow[]) {
  const names = user.roles
    .filter(
      (role) => role.role !== 'MEMBER' || (role.scope ?? 'NONE') !== 'NONE',
    )
    .map((role) => {
      if (role.role === 'ADMIN') return 'Administrator';
      if (role.role === 'COMMUNITY_LEAD') return 'Community lead';
      const place =
        role.scope === 'R0_GENERAL'
          ? (role.domainName ??
            taxonomy.find((item) => item.domain_id === role.domainId)
              ?.domain_name ??
            'domain')
          : (taxonomy.find((item) => item.subdomain_id === role.subdomainId)
              ?.subdomain_name ?? 'subdomain');
      return role.role === 'DOMAIN_LEAD'
        ? `Leads ${place}`
        : role.role === 'MEMBER'
          ? `Member of ${place}`
          : humanize(role.role);
    });
  return names.length ? names.join(', ') : 'Member';
}

export function PeopleSection() {
  const { session, request, run, busy } = useAdmin();
  const { data, failed, reload } = useSectionData('people', async () => {
    const [users, taxonomy] = await Promise.all([
      request<UserRecord[]>('/users'),
      request<TaxonomyRow[]>('/taxonomy'),
    ]);
    return { users, taxonomy };
  });
  const [filters, setFilters] = useState<PeopleFilters>(NO_PEOPLE_FILTERS);
  const [openId, setOpenId] = useState(() =>
    new URLSearchParams(window.location.search).get('person'),
  );
  const setStatus = (user: UserRecord, enabled: boolean) =>
    request(`/users/${user.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    });
  const bulk = useBulkAccess<UserRecord>({
    change: setStatus,
    message: (enabled) =>
      enabled
        ? 'They will be able to sign in again with the roles they had.'
        : 'They will not be able to sign in until you enable them again. Their roles are kept.',
    reload,
  });
  if (!data)
    return (
      <SectionPending
        name="People and roles"
        failed={failed}
        onRetry={reload}
      />
    );

  const { users, taxonomy } = data;
  const domains = domainsOf(taxonomy);
  const domainOfSubdomain = new Map(
    taxonomy.flatMap((item) =>
      item.subdomain_id ? [[item.subdomain_id, item.domain_id] as const] : [],
    ),
  );
  const cohorts = [
    ...new Set(users.flatMap((user) => user.cohort_key || [])),
  ].sort();
  const shown = users.filter((user) =>
    matchesPerson(user, filters, domainOfSubdomain),
  );
  const filtering = Object.values(filters).some(Boolean);
  const person = users.find((user) => user.id === openId);

  const toggleStatus = (user: UserRecord) =>
    void run(async () => {
      await setStatus(user, !user.enabled);
      await reload();
      return `${user.email} ${user.enabled ? 'disabled' : 'enabled'}.`;
    }, 'Could not update account status.');

  return (
    <section className="admin-section">
      <SectionHeader title="People and roles">
        Domain leads review only the areas you give them. Community leads and
        administrators can do everything. At least one enabled global admin must
        remain.
      </SectionHeader>
      {bulk.report}
      <DataTable
        label="People"
        rows={shown}
        rowKey={(user) => user.id}
        rowName={(user) => user.display_name}
        counted={{ one: 'person', many: 'people' }}
        search={
          users.length
            ? {
                label: 'Search name, email, cohort or role',
                text: (user) =>
                  `${user.display_name} ${user.email} ${user.cohort_key ?? ''} ${roleSummary(user, taxonomy)}`,
              }
            : undefined
        }
        filters={
          users.length > 0 && (
            <div className="grid w-full grid-cols-2 items-center gap-3 sm:flex sm:flex-wrap *:data-[slot=filter]:sm:w-40">
              <div data-slot="filter">
                <Choice
                  aria-label="Role"
                  value={filters.role}
                  onChange={(role) =>
                    setFilters({
                      ...filters,
                      role: role as PeopleFilters['role'],
                    })
                  }
                  options={[
                    { value: '', label: 'Any role' },
                    { value: 'global', label: 'Global admins' },
                    { value: 'lead', label: 'Domain leads' },
                    { value: 'member', label: 'Members of an area' },
                    { value: 'none', label: 'No area or role' },
                  ]}
                />
              </div>
              <div data-slot="filter">
                <Choice
                  aria-label="Domain"
                  value={filters.domain}
                  onChange={(domain) => setFilters({ ...filters, domain })}
                  options={[
                    { value: '', label: 'Any domain' },
                    ...domains.map((domain) => ({
                      value: domain.id,
                      label: domain.name,
                    })),
                  ]}
                />
              </div>
              <div data-slot="filter">
                <Choice
                  aria-label="Account"
                  value={filters.account}
                  onChange={(account) =>
                    setFilters({
                      ...filters,
                      account: account as PeopleFilters['account'],
                    })
                  }
                  options={[
                    { value: '', label: 'Any account' },
                    { value: 'enabled', label: 'Enabled' },
                    { value: 'disabled', label: 'Disabled' },
                  ]}
                />
              </div>
              {cohorts.length > 0 && (
                <div data-slot="filter">
                  <Choice
                    aria-label="Cohort"
                    value={filters.cohort}
                    onChange={(cohort) => setFilters({ ...filters, cohort })}
                    options={[
                      { value: '', label: 'Any cohort' },
                      { value: NO_COHORT, label: 'No cohort' },
                      ...cohorts.map((key) => ({
                        value: cohortValue(key),
                        label: key,
                      })),
                    ]}
                  />
                </div>
              )}
              {filtering && (
                <Button
                  variant="quiet"
                  size="compact"
                  onClick={() => setFilters(NO_PEOPLE_FILTERS)}
                >
                  Clear filters
                </Button>
              )}
            </div>
          )
        }
        empty={
          <EmptyState
            icon={<Users />}
            title={users.length ? 'No matching people' : 'No accounts yet'}
          >
            {users.length
              ? 'Clear a filter to see more.'
              : 'People appear here after they first sign in.'}
          </EmptyState>
        }
        columns={[
          {
            id: 'name',
            label: 'Person',
            sort: (user) => user.display_name,
            cell: (user) => (
              <button
                type="button"
                className="group flex cursor-pointer items-center gap-3 rounded-sm text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                onClick={() => setOpenId(user.id)}
              >
                <Avatar aria-hidden="true" className="max-md:hidden">
                  <AvatarFallback>
                    {user.display_name.slice(0, 1).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <span className="min-w-0">
                  <strong className="block text-[15px] group-hover:underline">
                    {user.display_name}
                  </strong>
                  <span className="wrap-anywhere text-muted-foreground">
                    {user.email}
                  </span>
                </span>
              </button>
            ),
          },
          {
            id: 'roles',
            label: 'Roles',
            sort: (user) => roleSummary(user, taxonomy),
            cell: (user) => (
              <span className="block max-w-[36ch]">
                {roleSummary(user, taxonomy)}
              </span>
            ),
          },
          {
            id: 'cohort',
            label: 'Cohort',
            sort: (user) => user.cohort_key,
            cell: (user) => user.cohort_key ?? 'None',
          },
          {
            id: 'account',
            label: 'Account',
            sort: (user) => (user.enabled ? 0 : 1),
            cell: (user) => <EnabledBadge enabled={user.enabled} />,
          },
        ]}
        actions={(user) => (
          <>
            <DropdownMenuItem onSelect={() => setOpenId(user.id)}>
              <KeyRound /> Manage access
            </DropdownMenuItem>
            <DropdownMenuItem
              variant={user.enabled ? 'destructive' : 'default'}
              disabled={busy || user.id === session.user.id}
              onSelect={() => toggleStatus(user)}
            >
              {user.enabled ? <UserX /> : <UserCheck />}
              {user.enabled ? 'Disable account' : 'Enable account'}
            </DropdownMenuItem>
          </>
        )}
        bulk={{
          canSelect: (user) => user.id !== session.user.id,
          actions: (rows, clear) => (
            <>
              <Button
                size="compact"
                busy={busy}
                onClick={() =>
                  void bulk.apply(rows, true).then((ok) => ok && clear())
                }
              >
                Enable
              </Button>
              <Button
                variant="danger"
                size="compact"
                busy={busy}
                onClick={() =>
                  void bulk.apply(rows, false).then((ok) => ok && clear())
                }
              >
                Disable
              </Button>
            </>
          ),
        }}
      />
      {person && (
        <PersonSheet
          key={person.id}
          user={person}
          domains={domains.filter((domain) => domain.enabled)}
          subdomains={usableSubdomains(taxonomy)}
          onToggleStatus={() => toggleStatus(person)}
          onSaved={reload}
          onClose={() => {
            setOpenId(null);
            // A link to one person should not reopen them after a reload.
            if (new URLSearchParams(window.location.search).has('person'))
              window.history.replaceState(null, '', '/admin?tab=people');
          }}
        />
      )}
    </section>
  );
}

function PersonSheet({
  user,
  domains,
  subdomains,
  onToggleStatus,
  onSaved,
  onClose,
}: {
  user: UserRecord;
  domains: Domain[];
  subdomains: TaxonomyRow[];
  onToggleStatus: () => void;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const { session, request, run, busy } = useAdmin();

  function saveRoles(form: HTMLFormElement) {
    const data = new FormData(form);
    const chosen = (name: string) => data.get(name) === 'on';
    const roles: Array<Record<string, string>> = [{ role: 'MEMBER' }];
    if (chosen('admin')) roles.push({ role: 'ADMIN' });
    if (chosen('communityLead')) roles.push({ role: 'COMMUNITY_LEAD' });
    for (const { id: domainId } of domains) {
      const scope = 'R0_GENERAL';
      if (chosen(`r0domain:${domainId}`))
        roles.push({ role: 'DOMAIN_LEAD', scope, domainId });
      if (chosen(`memberDomain:${domainId}`))
        roles.push({ role: 'MEMBER', scope, domainId });
    }
    for (const item of subdomains) {
      const scope = 'R1_SUBDOMAIN';
      const subdomainId = item.subdomain_id!;
      if (chosen(`subdomain:${subdomainId}`))
        roles.push({ role: 'DOMAIN_LEAD', scope, subdomainId });
      if (chosen(`memberSubdomain:${subdomainId}`))
        roles.push({ role: 'MEMBER', scope, subdomainId });
    }
    return run(async () => {
      await request(`/users/${user.id}/roles`, {
        method: 'PUT',
        body: JSON.stringify({
          roles,
          cohortKey: String(data.get('cohortKey') ?? '').trim() || null,
        }),
      });
      await onSaved();
      return `Access saved for ${user.email}.`;
    }, 'Could not save role assignments.');
  }

  return (
    <FormSheet
      wide
      title={user.display_name}
      description={user.email}
      submitLabel="Save access"
      busy={busy}
      onSubmit={saveRoles}
      onClose={onClose}
      footer={
        <Button
          variant={user.enabled ? 'danger' : 'secondary'}
          busy={busy}
          disabled={user.id === session.user.id}
          title={
            user.id === session.user.id
              ? 'You cannot disable your own account here.'
              : undefined
          }
          onClick={onToggleStatus}
        >
          {user.enabled ? 'Disable account' : 'Enable account'}
        </Button>
      }
    >
      {!user.enabled && (
        <Alert variant="warning" role="status">
          <AlertDescription>
            This account is disabled, so they cannot sign in.
          </AlertDescription>
        </Alert>
      )}
      <div className="role-scope-grid">
        <fieldset className="role-scope-card">
          <legend>Global access</legend>
          <CheckField>
            <Checkbox
              name="admin"

              defaultChecked={user.roles.some((role) => role.role === 'ADMIN')}
            />{' '}
            Administrator
          </CheckField>
          <CheckField>
            <Checkbox
              name="communityLead"

              defaultChecked={user.roles.some(
                (role) => role.role === 'COMMUNITY_LEAD',
              )}
            />{' '}
            Community lead <small>Full system access</small>
          </CheckField>
        </fieldset>
        {domains.map((domain) => {
          const domainSubdomains = subdomains.filter(
            (item) => item.domain_id === domain.id,
          );
          return (
            <div className="role-domain-group" key={domain.id}>
              <fieldset className="role-scope-card">
                <legend>Round 0, {domain.name}</legend>
                <CheckField>
                  <Checkbox
                    name={`memberDomain:${domain.id}`}

                    defaultChecked={user.roles.some(
                      (role) =>
                        role.role === 'MEMBER' &&
                        role.scope === 'R0_GENERAL' &&
                        role.domainId === domain.id,
                    )}
                  />{' '}
                  Member <small>Belongs to this domain</small>
                </CheckField>
                <CheckField>
                  <Checkbox
                    name={`r0domain:${domain.id}`}

                    defaultChecked={user.roles.some(
                      (role) =>
                        role.role === 'DOMAIN_LEAD' &&
                        role.scope === 'R0_GENERAL' &&
                        role.domainId === domain.id,
                    )}
                  />{' '}
                  Domain lead <small>MCQ questions in this domain</small>
                </CheckField>
              </fieldset>
              {domainSubdomains.length > 0 && (
                <fieldset className="role-scope-card">
                  <legend>Round 1, {domain.name}</legend>
                  <div className="role-option-list">
                    {domainSubdomains.map((item) => (
                      <div key={item.subdomain_id}>
                        <CheckField>
                          <Checkbox
                            name={`memberSubdomain:${item.subdomain_id}`}

                            defaultChecked={user.roles.some(
                              (role) =>
                                role.role === 'MEMBER' &&
                                role.scope === 'R1_SUBDOMAIN' &&
                                role.subdomainId === item.subdomain_id,
                            )}
                          />{' '}
                          Member of {item.subdomain_name}
                        </CheckField>
                        <CheckField>
                          <Checkbox
                            name={`subdomain:${item.subdomain_id}`}

                            defaultChecked={user.roles.some(
                              (role) =>
                                role.role === 'DOMAIN_LEAD' &&
                                role.scope === 'R1_SUBDOMAIN' &&
                                role.subdomainId === item.subdomain_id,
                            )}
                          />{' '}
                          Domain lead
                        </CheckField>
                      </div>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          );
        })}
      </div>

      <FormField>
        <span>
          Cohort key <small>Used by cohort contribution rules</small>
        </span>
        <Input
          name="cohortKey"
          defaultValue={user.cohort_key ?? ''}
          placeholder="e.g. 2026-recruitment"
          maxLength={120}
        />
      </FormField>
    </FormSheet>
  );
}
