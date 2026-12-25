import { useState } from 'react';
import { LayoutGrid, Pencil, Plus } from 'lucide-react';
import { FormSheet, SectionHeader } from '@/components/AdminParts';
import { Button } from '@/components/Button';
import { Choice } from '@/components/Choice';
import { RowMenu } from '@/components/DataTable';
import { EmptyState, FieldError } from '@/components/Feedback';
import { CheckField, FormField } from '@/components/FormField';
import { SearchField } from '@/components/SearchField';
import { Card } from '@/components/ui/card';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { humanize } from '@/lib/status';
import { domainsOf, type TaxonomyRow } from './admin-data';
import { SectionPending, useAdmin, useSectionData } from './admin-tools';

type Kind = 'domain' | 'subdomain';
type OpenSheet =
  | { kind: 'domain' }
  | { kind: 'subdomain'; domainSlug: string; domainName: string }
  | { kind: 'rename'; type: Kind; id: string; name: string };

export function DomainsSection() {
  const { request, run, busy } = useAdmin();
  const { data, failed, reload } = useSectionData('taxonomy', () =>
    request<TaxonomyRow[]>('/taxonomy'),
  );
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [category, setCategory] = useState('');
  const [categoryMissing, setCategoryMissing] = useState(false);
  const [query, setQuery] = useState('');
  if (!data)
    return (
      <SectionPending
        name="Domains and subdomains"
        failed={failed}
        onRetry={reload}
      />
    );

  const closeSheet = () => setSheet(null);
  const create = (form: HTMLFormElement, kind: Kind) => {
    const fields = new FormData(form);
    return run(async () => {
      await request(`/taxonomy/${kind}s`, {
        method: 'POST',
        body: JSON.stringify({
          slug: String(fields.get('slug')).trim(),
          name: String(fields.get('name')).trim(),
          sortOrder: Number(fields.get('sortOrder') || 0),
          ...(sheet?.kind === 'subdomain'
            ? { domainSlug: sheet.domainSlug }
            : { category }),
        }),
      });
      await reload();
      return `${humanize(kind)} added.`;
    }, `The ${kind} could not be added.`);
  };
  const change = (
    kind: Kind,
    id: string,
    body: { enabled: boolean } | { name: string },
  ) =>
    run(async () => {
      await request(`/taxonomy/${kind}s/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      await reload();
      return 'name' in body
        ? `${humanize(kind)} name updated.`
        : `${humanize(kind)} ${body.enabled ? 'enabled' : 'disabled'}.`;
    }, `The ${kind} could not be updated.`);

  const domains = domainsOf(data);
  const wanted = query.trim().toLowerCase();
  const shown = domains.filter(
    (domain) =>
      `${domain.name} ${domain.slug}`.toLowerCase().includes(wanted) ||
      data.some(
        (item) =>
          item.domain_id === domain.id &&
          `${item.subdomain_name ?? ''} ${item.subdomain_slug ?? ''}`
            .toLowerCase()
            .includes(wanted),
      ),
  );
  return (
    <section className="admin-section">
      <SectionHeader
        title="Domains and subdomains"
        action={
          <Button
            variant="primary"
            onClick={() => {
              setCategory('');
              setCategoryMissing(false);
              setSheet({ kind: 'domain' });
            }}
          >
            <Plus /> Add domain
          </Button>
        }
      >
        Round 0 questions need a domain. Round 1 questions also need a subdomain
        that is allowed in Round setup. Disabling one hides it from new
        questions and keeps existing ones.
      </SectionHeader>
      {domains.length > 1 && (
        <SearchField
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a domain or subdomain"
          aria-label="Find a domain or subdomain"
        />
      )}
      {shown.map((domain) => {
        const subdomains = data.filter(
          (item) => item.domain_id === domain.id && item.subdomain_id,
        );
        return (
          <Card key={domain.id} className="gap-0 overflow-hidden py-0">
            <div className="flex items-center gap-x-4 py-3 pr-2 pl-4">
              <div className="min-w-0 flex-1">
                <h3 className="text-[17px]">{domain.name}</h3>
                <p className="field-hint wrap-anywhere">
                  {humanize(domain.category)}, key {domain.slug}
                </p>
              </div>
              <CheckField className="text-sm">
                <Switch
                  aria-label={`${domain.name} is available`}
                  checked={domain.enabled}
                  disabled={busy}
                  onCheckedChange={(enabled) =>
                    void change('domain', domain.id, { enabled })
                  }
                />
                <span className="w-20">
                  {domain.enabled ? 'Enabled' : 'Disabled'}
                </span>
              </CheckField>
              <RowMenu label={`Actions for ${domain.name}`}>
                <DropdownMenuItem
                  disabled={!domain.enabled}
                  onSelect={() =>
                    setSheet({
                      kind: 'subdomain',
                      domainSlug: domain.slug,
                      domainName: domain.name,
                    })
                  }
                >
                  <Plus /> Add subdomain
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() =>
                    setSheet({
                      kind: 'rename',
                      type: 'domain',
                      id: domain.id,
                      name: domain.name,
                    })
                  }
                >
                  <Pencil /> Rename
                </DropdownMenuItem>
              </RowMenu>
            </div>
            <ul className="divide-y border-t">
              {subdomains.map((item) => (
                <li
                  key={item.subdomain_id}
                  className="flex items-center gap-x-4 py-1.5 pr-2 pl-4 md:pl-8"
                >
                  <span className="min-w-0 flex-1 text-[15px] wrap-anywhere">
                    {item.subdomain_name}{' '}
                    <span className="field-hint">{item.subdomain_slug}</span>
                  </span>
                  <CheckField className="text-sm">
                    <Switch
                      aria-label={`${item.subdomain_name} is available`}
                      checked={Boolean(item.subdomain_enabled)}
                      disabled={busy}
                      onCheckedChange={(enabled) =>
                        void change('subdomain', item.subdomain_id!, {
                          enabled,
                        })
                      }
                    />
                    <span className="w-20">
                      {!item.domain_enabled
                        ? 'Domain off'
                        : item.subdomain_enabled
                          ? 'Enabled'
                          : 'Disabled'}
                    </span>
                  </CheckField>
                  <RowMenu label={`Actions for ${item.subdomain_name}`}>
                    <DropdownMenuItem
                      onSelect={() =>
                        setSheet({
                          kind: 'rename',
                          type: 'subdomain',
                          id: item.subdomain_id!,
                          name: item.subdomain_name!,
                        })
                      }
                    >
                      <Pencil /> Rename
                    </DropdownMenuItem>
                  </RowMenu>
                </li>
              ))}
              {!subdomains.length && (
                <li className="field-hint px-4 py-3 md:pl-8">
                  No subdomains, so only Round 0 can use this domain.
                </li>
              )}
            </ul>
          </Card>
        );
      })}
      {!shown.length && (
        <EmptyState
          icon={<LayoutGrid />}
          title={domains.length ? 'No matches' : 'No domains yet'}
        >
          {domains.length
            ? 'Try part of a name or key.'
            : 'Add the first one so people can start writing questions.'}
        </EmptyState>
      )}

      {sheet?.kind === 'domain' && (
        <FormSheet
          title="Add a domain"
          submitLabel="Add domain"
          busy={busy}
          onSubmit={async (form) => {
            setCategoryMissing(!category);
            return Boolean(category) && create(form, 'domain');
          }}
          onClose={closeSheet}
        >
          <TaxonomyFields keyExample="technical-writing" />
          <FormField>
            <span>Category</span>
            <Choice
              value={category}
              onChange={(next) => {
                setCategory(next);
                setCategoryMissing(false);
              }}
              placeholder="Choose category"
              aria-invalid={categoryMissing}
              aria-describedby={
                categoryMissing ? 'domain-category-error' : undefined
              }
              options={[
                { value: 'TECHNICAL', label: 'Technical' },
                { value: 'DESIGN', label: 'Design' },
                { value: 'MANAGEMENT', label: 'Management' },
              ]}
            />
            <FieldError
              id="domain-category-error"
              message={categoryMissing ? 'Choose a category.' : undefined}
            />
          </FormField>
        </FormSheet>
      )}
      {sheet?.kind === 'subdomain' && (
        <FormSheet
          title={`Add a subdomain to ${sheet.domainName}`}
          description="To use it in Round 1, also allow it in Round setup."
          submitLabel="Add subdomain"
          busy={busy}
          onSubmit={(form) => create(form, 'subdomain')}
          onClose={closeSheet}
        >
          <TaxonomyFields keyExample="machine-learning" />
        </FormSheet>
      )}
      {sheet?.kind === 'rename' && (
        <FormSheet
          title={`Rename ${sheet.name}`}
          description="Its key stays the same, so rules and questions keep working."
          submitLabel="Save name"
          busy={busy}
          onSubmit={async (form) => {
            const name = String(new FormData(form).get('name')).trim();
            if (!name) return false;
            return (
              name === sheet.name || change(sheet.type, sheet.id, { name })
            );
          }}
          onClose={closeSheet}
        >
          <FormField>
            <span>Name</span>
            <Input
              name="name"
              required
              minLength={2}
              maxLength={120}
              defaultValue={sheet.name}
            />
          </FormField>
        </FormSheet>
      )}
    </section>
  );
}

function TaxonomyFields({ keyExample }: { keyExample: string }) {
  return (
    <>
      <FormField>
        <span>Name</span>
        <Input name="name" required minLength={2} maxLength={120} />
      </FormField>
      <FormField>
        <span>Key</span>
        <Input
          name="slug"
          required
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          maxLength={80}
          placeholder={keyExample}
        />
        <small className="field-hint">
          Lowercase letters, numbers and hyphens. It cannot be changed later.
        </small>
      </FormField>
      <FormField>
        <span>Display order</span>
        <Input
          name="sortOrder"
          type="number"
          min={0}
          max={10000}
          defaultValue={0}
        />
      </FormField>
    </>
  );
}
