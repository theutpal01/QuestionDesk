import { useState } from 'react';
import {
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  Send,
  UserRoundX,
  FileWarning,
} from 'lucide-react';
import {
  AttentionCard,
  FormSheet,
  SectionHeader,
} from '@/components/AdminParts';
import { Button } from '@/components/Button';
import { DataTable } from '@/components/DataTable';
import { FormField } from '@/components/FormField';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { domainTotals } from '@/lib/admin-overview';
import { navigate } from '@/lib/navigation';
import { humanize, statusLabel, statusTone } from '@/lib/status';
import { dateTime, roundName, type RoundSetting } from './admin-data';
import { SectionPending, useAdmin, useSectionData } from './admin-tools';
import { RoundBadge, roundDates } from './RoundStatus';

type Dashboard = {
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
};
type RoutingIssue = {
  id: string;
  round: string;
  title: string;
  status: string;
  revision_id: string;
  updated_at: string;
};
const MIN_REASON = 10;
export function OverviewSection() {
  const { request, run, busy, openTab } = useAdmin();
  const { data, failed, reload } = useSectionData('overview', async () => {
    const [dashboard, routing, rounds] = await Promise.all([
      request<Dashboard>('/dashboard'),
      request<RoutingIssue[]>('/api/v1/questions/admin/routing-issues'),
      // The rest of the overview is still useful without the rounds.
      request<RoundSetting[]>('/rounds').catch(() => null),
    ]);
    return { dashboard, routing, rounds };
  });
  const [assigning, setAssigning] = useState<RoutingIssue | null>(null);
  const [reason, setReason] = useState('');
  if (!data)
    return <SectionPending name="Overview" failed={failed} onRetry={reload} />;
  const { dashboard, routing, rounds } = data;

  const assign = (issue: RoutingIssue) =>
    run(async () => {
      const result = await request<{
        eligibleLeadCount: number;
        routingIssue: boolean;
      }>(`/api/v1/questions/admin/routing-issues/${issue.id}/assign`, {
        method: 'POST',
        body: JSON.stringify({
          expectedRevisionId: issue.revision_id,
          reason: reason.trim(),
        }),
      });
      await reload();
      return result.routingIssue
        ? 'Still waiting: no lead other than the author can review this question yet.'
        : `Question assigned to ${result.eligibleLeadCount} lead${result.eligibleLeadCount === 1 ? '' : 's'}.`;
    }, 'The question could not be assigned.');

  const waiting = (status: string) =>
    dashboard.questionCounts.find((item) => item.status === status)?.count ?? 0;
  const withLeads = waiting('PENDING_LEAD');
  const withAdmins = waiting('PENDING_ADMIN');
  const domains = domainTotals(dashboard.roundDomainCounts);
  const mostQuestions = Math.max(1, ...domains.map((item) => item.total));
  const roundCodes = [
    ...new Set(dashboard.roundDomainCounts.map((item) => item.round)),
  ].sort();
  const pipeline = [
    { label: 'Submitted', count: dashboard.submittedCount },
    { label: 'Approved by a lead', count: dashboard.leadApprovedCount },
    { label: 'Fully approved', count: dashboard.fullyApprovedCount },
  ];

  return (
    <section className="admin-section">
      <SectionHeader title="Overview" />
      <div className="grid gap-3 sm:grid-cols-3">
        <AttentionCard
          icon={UserRoundX}
          count={dashboard.questionsWithoutLead}
          label="Without a lead"
          detail="No lead can review them"
          clear="Every question has a lead"
          action="Assign"
          onSelect={() => {
            const target = document.getElementById('routing');
            target?.scrollIntoView({ block: 'start' });
            target?.focus({ preventScroll: true });
          }}
        />
        <AttentionCard
          icon={ClipboardCheck}
          count={withLeads + withAdmins}
          label="In review"
          detail={`${withLeads} with leads, ${withAdmins} with admins`}
          clear="Nothing is waiting"
          action="Open the queue"
          href="/reviews"
        />
        <AttentionCard
          icon={FileWarning}
          count={dashboard.failedSheetJobs}
          label="Failed exports"
          detail="Did not reach Google Sheets"
          clear="No exports have failed"
          action="Retry"
          onSelect={() => openTab('sheets')}
        />
      </div>

      {routing.length > 0 && (
        <div id="routing" tabIndex={-1} className="scroll-mt-20 outline-none">
          <SectionHeader level={3} title="Questions without a lead">
            Give a reason and the question goes to any lead who can now review
            it. To add a lead, open People &amp; roles.
          </SectionHeader>
          <div className="mt-4">
            <DataTable
              label="Questions without a lead"
              rows={routing}
              rowKey={(item) => item.id}
              rowName={(item) => item.title}
              pageSize={10}
              search={
                routing.length > 10
                  ? { label: 'Search by title', text: (item) => item.title }
                  : undefined
              }
              columns={[
                {
                  id: 'title',
                  label: 'Question',
                  cell: (item) => (
                    <a className="wrap-anywhere" href={`/questions/${item.id}`}>
                      {item.title}
                    </a>
                  ),
                  sort: (item) => item.title,
                },
                {
                  id: 'round',
                  label: 'Round',
                  cell: (item) => roundName(item.round),
                  sort: (item) => item.round,
                },
                {
                  id: 'updated',
                  label: 'Updated',
                  cell: (item) => (
                    <span className="md:whitespace-nowrap">
                      {dateTime(item.updated_at)}
                    </span>
                  ),
                  sort: (item) => Date.parse(item.updated_at),
                },
              ]}
              actions={(item) => (
                <>
                  <DropdownMenuItem
                    onSelect={() => {
                      setReason('');
                      setAssigning(item);
                    }}
                  >
                    <Send /> Assign to a lead
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => navigate(`/questions/${item.id}`)}
                  >
                    <ExternalLink /> Open question
                  </DropdownMenuItem>
                </>
              )}
            />
          </div>
        </div>
      )}

      <SectionHeader level={3} title="Progress">
        {dashboard.uniqueContributors}{' '}
        {dashboard.uniqueContributors === 1 ? 'person has' : 'people have'}{' '}
        contributed so far.
      </SectionHeader>
      <Card className="py-5">
        <CardContent className="grid gap-5 px-5">
          <ol className="flex flex-wrap items-center gap-x-6 gap-y-4">
            {pipeline.map((step, index) => (
              <li className="flex items-center gap-6" key={step.label}>
                {index > 0 && (
                  <ChevronRight
                    className="size-5 text-muted-foreground max-sm:hidden"
                    aria-hidden="true"
                  />
                )}
                <span className="grid">
                  <strong className="text-[26px] leading-tight font-bold tabular-nums">
                    {step.count}
                  </strong>
                  <span className="text-sm text-muted-foreground">
                    {step.label}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          {dashboard.questionCounts.length > 0 && (
            <ul
              className="flex flex-wrap gap-2 border-t pt-4"
              aria-label="Questions by status"
            >
              {dashboard.questionCounts.map((item) => (
                <li key={item.status}>
                  <Badge variant={statusTone(item.status)}>
                    {statusLabel(item.status)}
                    <strong className="tabular-nums">{item.count}</strong>
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <SectionHeader
        level={3}
        title="Rounds"
        action={
          <Button size="compact" onClick={() => openTab('rounds')}>
            Round setup
          </Button>
        }
      />
      {rounds?.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {rounds.map((round) => (
            <Card key={round.code} className="gap-1 px-4 py-4">
              <span className="flex items-center justify-between gap-3">
                <strong>{roundName(round.code)}</strong>
                <RoundBadge round={round} />
              </span>
              <span className="text-sm text-muted-foreground">
                {roundDates(round)}
              </span>
            </Card>
          ))}
        </div>
      ) : (
        <p className="field-hint">
          {rounds
            ? 'No rounds have been set up yet.'
            : 'Round dates could not be loaded. Open Round setup to try again.'}
        </p>
      )}

      <SectionHeader level={3} title="Questions by domain" />
      {domains.length ? (
        <Table aria-label="Questions by domain">
          <TableHeader>
            <TableRow>
              <TableHead>Domain</TableHead>
              {roundCodes.map((code) => (
                <TableHead key={code}>{roundName(code)}</TableHead>
              ))}
              <TableHead className="w-1/2">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {domains.map((item) => (
              <TableRow key={item.domain}>
                <TableCell data-label="Domain">
                  <strong>{item.domain}</strong>
                </TableCell>
                {roundCodes.map((code) => (
                  <TableCell
                    key={code}
                    className="tabular-nums"
                    data-label={roundName(code)}
                  >
                    {item.byRound[code] ?? 0}
                  </TableCell>
                ))}
                <TableCell data-label="Total">
                  <span className="flex w-full items-center gap-3">
                    <span className="min-w-8 font-semibold tabular-nums">
                      {item.total}
                    </span>
                    <span className="flex-1" aria-hidden="true">
                      <span
                        className="block h-2.5 min-w-0.5 rounded-r-[4px] bg-primary"
                        style={{
                          width: `${(item.total / mostQuestions) * 100}%`,
                        }}
                      />
                    </span>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="field-hint">No questions yet.</p>
      )}

      <SectionHeader
        level={3}
        title="Recent activity"
        action={
          <Button size="compact" onClick={() => openTab('audit')}>
            See all history
          </Button>
        }
      />
      {dashboard.recentActivity.length ? (
        <Card className="gap-0 divide-y py-0">
          {dashboard.recentActivity.map((item, index) => (
            <div
              className="flex flex-wrap justify-between gap-x-6 px-4 py-2.5 text-[15px]"
              key={`${item.entity_id ?? 'event'}-${item.action}-${index}`}
            >
              <span className="wrap-anywhere">
                <strong>{humanize(item.action)}</strong> by{' '}
                {item.actor_email ?? 'the system'}
              </span>
              <span className="text-sm text-muted-foreground">
                {dateTime(item.created_at)}
              </span>
            </div>
          ))}
        </Card>
      ) : (
        <p className="field-hint">No recorded activity yet.</p>
      )}

      {assigning && (
        <FormSheet
          title="Assign to a lead"
          description={assigning.title}
          submitLabel="Assign"
          busy={busy}
          submitDisabled={reason.trim().length < MIN_REASON}
          onSubmit={() => assign(assigning)}
          onClose={() => setAssigning(null)}
        >
          <FormField>
            <span>Reason</span>
            <Textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={1000}
              rows={4}
            />
            <small className="field-hint">
              At least {MIN_REASON} characters. It is kept in the audit history.
            </small>
          </FormField>
        </FormSheet>
      )}
    </section>
  );
}
