import { useState } from 'react';
import { ChevronDown, History } from 'lucide-react';
import { SectionHeader } from '@/components/AdminParts';
import { Button } from '@/components/Button';
import { Choice } from '@/components/Choice';
import { EmptyState } from '@/components/Feedback';
import { SearchField } from '@/components/SearchField';
import { Card } from '@/components/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { describeKey, describeValue } from '@/lib/describe';
import { groupByDay } from '@/lib/history';
import { humanize } from '@/lib/status';
import { shortId, type AuditEntry } from './admin-data';
import { SectionPending, useAdmin, useSectionData } from './admin-tools';

const SYSTEM = 'the system';
const who = (entry: AuditEntry) => entry.actor_email ?? SYSTEM;

export function HistorySection() {
  const { request } = useAdmin();
  const { data, failed, reload } = useSectionData('audit', () =>
    request<AuditEntry[]>('/audit?limit=200'),
  );
  const [person, setPerson] = useState('');
  const [action, setAction] = useState('');
  const [query, setQuery] = useState('');
  if (!data)
    return (
      <SectionPending name="Audit history" failed={failed} onRetry={reload} />
    );

  const people = [...new Set(data.map(who))].sort();
  const actions = [...new Set(data.map((entry) => entry.action))].sort();
  const wanted = query.trim().toLowerCase();
  const found = data.filter(
    (entry) =>
      (!person || who(entry) === person) &&
      (!action || entry.action === action) &&
      `${who(entry)} ${humanize(entry.action)} ${humanize(entry.entity_type)} ${entry.entity_id ?? ''}`
        .toLowerCase()
        .includes(wanted),
  );
  return (
    <section className="admin-section">
      <SectionHeader title="Audit history">
        The latest 200 changes to access, reviews, rules and publishing.
      </SectionHeader>
      {data.length > 0 && (
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_220px_220px]">
          <SearchField
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search person, action or record"
            aria-label="Search audit history"
          />
          <Choice
            aria-label="Person"
            value={person}
            onChange={setPerson}
            options={[
              { value: '', label: 'Anyone' },
              ...people.map((name) => ({
                value: name,
                label: name === SYSTEM ? 'The system' : name,
              })),
            ]}
          />
          <Choice
            aria-label="Action"
            value={action}
            onChange={setAction}
            options={[
              { value: '', label: 'Any action' },
              ...actions.map((name) => ({
                value: name,
                label: humanize(name),
              })),
            ]}
          />
        </div>
      )}
      {data.length > 0 && (
        <p
          className="flex min-h-8 items-center gap-3 text-sm text-muted-foreground"
          role="status"
        >
          {found.length} {found.length === 1 ? 'change' : 'changes'}
          {(person || action || query) && (
            <Button
              variant="quiet"
              size="compact"
              onClick={() => {
                setPerson('');
                setAction('');
                setQuery('');
              }}
            >
              Clear filters
            </Button>
          )}
        </p>
      )}
      {groupByDay(found, new Date()).map((day) => (
        <div key={day.key}>
          <h3 className="mb-2">{day.label}</h3>
          <Card className="gap-0 divide-y overflow-hidden py-0">
            {day.items.map((entry) => (
              <HistoryEntry key={entry.id} entry={entry} />
            ))}
          </Card>
        </div>
      ))}
      {!found.length && (
        <EmptyState
          icon={<History />}
          title={data.length ? 'No matching records' : 'No history yet'}
        >
          {data.length
            ? 'Only the latest 200 changes are searched.'
            : 'Changes will appear here as people make them.'}
        </EmptyState>
      )}
    </section>
  );
}

function HistoryEntry({ entry }: { entry: AuditEntry }) {
  const details = Object.entries(entry.summary ?? {});
  const line = (
    <>
      <time
        className="w-20 shrink-0 text-sm text-muted-foreground tabular-nums"
        dateTime={entry.created_at}
      >
        {new Date(entry.created_at).toLocaleTimeString(undefined, {
          timeStyle: 'short',
        })}
      </time>
      <span className="min-w-0 flex-1 text-[15px] wrap-anywhere">
        <strong>{humanize(entry.action)}</strong> by {who(entry)}
        <span className="block text-sm text-muted-foreground">
          {humanize(entry.entity_type)}
          {entry.entity_id ? ` ${shortId(entry.entity_id)}` : ''}
        </span>
      </span>
    </>
  );
  const look = 'flex w-full items-start gap-3 px-4 py-2.5 text-left';
  if (!details.length) return <div className={look}>{line}</div>;
  return (
    <Collapsible>
      <CollapsibleTrigger
        className={`${look} group cursor-pointer outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset`}
      >
        {line}
        <ChevronDown
          className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl className="grid gap-1 px-4 pb-3 text-sm wrap-anywhere sm:pl-27">
          {details.map(([key, value]) => (
            <div key={key}>
              <dt className="inline text-muted-foreground">
                {describeKey(key)}:{' '}
              </dt>
              <dd className="inline">{describeValue(value)}</dd>
            </div>
          ))}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}
