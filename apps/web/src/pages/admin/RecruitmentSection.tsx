import { useState } from 'react';
import { RotateCw, Send, Undo2 } from 'lucide-react';
import { FormSheet, SectionHeader } from '@/components/AdminParts';
import { Button } from '@/components/Button';
import { Choice } from '@/components/Choice';
import { DataTable } from '@/components/DataTable';
import { EmptyState } from '@/components/Feedback';
import { CheckField, FormField } from '@/components/FormField';
import { EnabledBadge, StatusChip } from '@/components/StatusChip';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { describeValue } from '@/lib/describe';
import { humanize } from '@/lib/status';
import {
  dateTime,
  roundName,
  shortId,
  type RecruitmentAdminState,
  type RecruitmentCatalog,
} from './admin-data';
import { SectionPending, useAdmin, useSectionData } from './admin-tools';
import { IntegrationStatus } from './IntegrationStatus';

type Preview = {
  eligible_question_ids: string[];
  eligible_revisions: Array<{ question_id: string; revision_id: string }>;
  preview_digest: string;
  eligible_count: number;
  excluded_count: number;
  excluded: Array<{ question_id: string; reason: string }>;
  estimated_bytes: number;
};
type Source = RecruitmentCatalog['sources'][number];
const BASE = '/integrations/recruitment';
const sourceKey = (item: Pick<Source, 'object_type' | 'questiondesk_id'>) =>
  `${item.object_type}:${item.questiondesk_id}`;
const errorText = (code: string | null) => (code ? humanize(code) : 'None');

export function RecruitmentSection() {
  const { request, run, busy } = useAdmin();
  const { data, failed, reload } = useSectionData('recruitment', async () => {
    const [state, catalog] = await Promise.all([
      request<RecruitmentAdminState>(BASE),
      request<RecruitmentCatalog>(`${BASE}/catalog`),
    ]);
    return { state, catalog };
  });
  const [rounds, setRounds] = useState<Array<'R0' | 'R1'>>(['R0', 'R1']);
  const [preview, setPreview] = useState<Preview | null>(null);
  // Matches picked here and not saved yet.
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [withdrawing, setWithdrawing] = useState(false);
  if (!data)
    return (
      <SectionPending
        name="Recruitment Portal API"
        failed={failed}
        onRetry={reload}
      />
    );

  const { state, catalog } = data;
  const savedMatch = new Map(
    catalog.mappings.map((item) => [sourceKey(item), item.recruitment_id]),
  );
  const unmatched = catalog.sources.filter(
    (source) => !savedMatch.has(sourceKey(source)),
  ).length;

  const check = () =>
    void run(async () => {
      setPreview(
        await request<Preview>(`${BASE}/dry-run`, {
          method: 'POST',
          body: JSON.stringify({ rounds, question_ids: [], limit: 100 }),
        }),
      );
    }, 'Could not check what is ready.');
  const send = (ready: Preview) =>
    void run(async () => {
      const result = await request<{ selected_count: number }>(
        `${BASE}/sync-jobs`,
        {
          method: 'POST',
          body: JSON.stringify({
            rounds,
            question_ids: ready.eligible_question_ids,
            expected_revisions: ready.eligible_revisions,
            preview_digest: ready.preview_digest,
            limit: ready.eligible_revisions.length,
          }),
        },
      );
      setPreview(null);
      await reload();
      return `Queued ${result.selected_count} approved question${result.selected_count === 1 ? '' : 's'} for Recruitment.`;
    }, 'Could not queue the questions.');
  const retry = (id: string) =>
    void run(async () => {
      await request(`${BASE}/sync-jobs/${id}/retry`, {
        method: 'POST',
        body: '{}',
      });
      await reload();
      return 'Retry queued.';
    }, 'Could not retry the send.');
  const refresh = () =>
    void run(async () => {
      await request(`${BASE}/catalog/refresh`, { method: 'POST' });
      await reload();
      return 'Recruitment’s list refreshed.';
    }, 'Could not refresh Recruitment’s list.');
  const saveMatch = (source: Source, target: string) =>
    void run(async () => {
      await request(`${BASE}/mappings`, {
        method: 'PUT',
        body: JSON.stringify({
          object_type: source.object_type,
          questiondesk_id: source.questiondesk_id,
          recruitment_id: target,
        }),
      });
      await reload();
      setPicked(({ [sourceKey(source)]: _, ...rest }) => rest);
      return `Match saved for ${source.name}.`;
    }, 'Could not save the match.');

  return (
    <section className="admin-section">
      <SectionHeader title="Recruitment Portal API">
        Sends approved questions to the Recruitment Portal, where they wait to
        be placed in tests. Recruitment sets up tests and assigns candidates.
      </SectionHeader>
      <IntegrationStatus
        items={[
          {
            label: 'Credentials',
            value: (
              <Badge variant={state.configured ? 'success' : 'attention'}>
                {state.configured ? 'Set' : 'Missing'}
              </Badge>
            ),
          },
          { label: 'Sending', value: <EnabledBadge enabled={state.enabled} /> },
          {
            label: 'Environment',
            value: <Badge variant="neutral">{state.environment}</Badge>,
          },
          {
            label: 'Not matched',
            value: <strong className="tabular-nums">{unmatched}</strong>,
          },
        ]}
      />
      {!state.configured && (
        <Alert variant="warning" role="status">
          <AlertDescription>
            <p>
              Set <code>RECRUITMENT_API_BASE_URL</code> and{' '}
              <code>RECRUITMENT_API_TOKEN</code> in the API environment to
              connect.
            </p>
          </AlertDescription>
        </Alert>
      )}
      <Tabs defaultValue="send" className="gap-4">
        <TabsList aria-label="Recruitment Portal">
          <TabsTrigger value="send">Send</TabsTrigger>
          <TabsTrigger value="matching">Matching</TabsTrigger>
          <TabsTrigger value="withdrawals">Withdrawals</TabsTrigger>
        </TabsList>

        <TabsContent value="send" className="grid gap-4">
          <SectionHeader level={3} title="Send approved questions" first>
            Check what is ready first. Nothing is sent until you confirm.
          </SectionHeader>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {(['R0', 'R1'] as const).map((round) => (
              <CheckField key={round}>
                <Checkbox
                  checked={rounds.includes(round)}
                  onCheckedChange={(checked) => {
                    // What was checked no longer describes this choice.
                    setPreview(null);
                    setRounds((current) =>
                      checked === true
                        ? [...current, round]
                        : current.filter((value) => value !== round),
                    );
                  }}
                />
                {roundName(round)}
              </CheckField>
            ))}
            <Button busy={busy} disabled={!rounds.length} onClick={check}>
              Check what is ready
            </Button>
          </div>
          {preview && (
            <Card className="py-4" role="status">
              <CardContent className="grid gap-3 px-4">
                <p>
                  <strong>{preview.eligible_count} ready</strong>,{' '}
                  {preview.excluded_count} left out, about{' '}
                  {Math.max(
                    1,
                    Math.round(preview.estimated_bytes / 1024),
                  ).toLocaleString()}{' '}
                  KB
                </p>
                {preview.excluded.length > 0 && (
                  <ul className="grid gap-1 text-sm text-muted-foreground">
                    {preview.excluded.slice(0, 8).map((item) => (
                      <li key={`${item.question_id}:${item.reason}`}>
                        <a href={`/questions/${item.question_id}`}>
                          {shortId(item.question_id)}
                        </a>
                        : {describeValue(item.reason)}
                      </li>
                    ))}
                    {preview.excluded_count > 8 && (
                      <li>and {preview.excluded_count - 8} more</li>
                    )}
                  </ul>
                )}
                <Button
                  variant="primary"
                  className="justify-self-start"
                  busy={busy}
                  disabled={
                    !preview.eligible_revisions.length || !state.enabled
                  }
                  onClick={() => send(preview)}
                >
                  Send {preview.eligible_count} to Recruitment
                </Button>
              </CardContent>
            </Card>
          )}
          <SectionHeader level={3} title="Recent sends" />
          <DataTable
            label="Recent sends"
            rows={state.jobs}
            rowKey={(job) => job.id}
            rowName={(job) => `batch ${shortId(job.source_batch_id)}`}
            empty={<EmptyState icon={<Send />} title="Nothing sent yet" />}
            columns={[
              {
                id: 'batch',
                label: 'Batch',
                cell: (job) => shortId(job.source_batch_id),
              },
              {
                id: 'created',
                label: 'Queued',
                sort: (job) => Date.parse(job.created_at),
                cell: (job) => dateTime(job.created_at),
              },
              {
                id: 'state',
                label: 'State',
                sort: (job) => job.status,
                cell: (job) => <StatusChip status={job.status} />,
              },
              {
                id: 'count',
                label: 'Questions',
                sort: (job) => job.item_count,
                cell: (job) => job.item_count,
              },
              {
                id: 'attempts',
                label: 'Attempts',
                sort: (job) => job.attempts,
                cell: (job) => job.attempts,
              },
              {
                id: 'error',
                label: 'Error',
                cell: (job) => errorText(job.last_error_code),
              },
              {
                id: 'retry',
                label: 'Retry',
                cell: (job) =>
                  job.status === 'FAILED' ? (
                    <Button
                      size="compact"
                      busy={busy}
                      aria-label={`Retry batch ${shortId(job.source_batch_id)}`}
                      onClick={() => retry(job.id)}
                    >
                      <RotateCw /> Retry
                    </Button>
                  ) : (
                    <span className="text-muted-foreground">Not needed</span>
                  ),
              },
            ]}
          />
        </TabsContent>

        <TabsContent value="matching" className="grid gap-4">
          <SectionHeader
            level={3}
            title="Matching domains"
            first
            action={
              <Button
                size="compact"
                busy={busy}
                disabled={!state.configured}
                onClick={refresh}
              >
                <RotateCw /> Refresh Recruitment’s list
              </Button>
            }
          >
            Say which Recruitment domain each of ours goes to. Similar names are
            never matched for you.
          </SectionHeader>
          {!catalog.targets.length && (
            <Alert variant="info" role="status">
              <AlertDescription>
                Refresh Recruitment’s list to load the choices.
              </AlertDescription>
            </Alert>
          )}
          <DataTable
            label="Matching domains"
            rows={catalog.sources}
            rowKey={sourceKey}
            rowName={(source) => source.name}
            search={
              catalog.sources.length > 8
                ? { label: 'Find a domain', text: (source) => source.name }
                : undefined
            }
            columns={[
              {
                id: 'source',
                label: 'QuestionDesk',
                cell: (source) => (
                  <span
                    className={
                      source.object_type === 'SUBDOMAIN'
                        ? 'md:pl-5'
                        : 'font-semibold'
                    }
                  >
                    {source.name}
                  </span>
                ),
              },
              {
                id: 'target',
                label: 'Recruitment',
                cell: (source) => (
                  <Choice
                    aria-label={`Recruitment match for ${source.name}`}
                    placeholder="Not matched"
                    value={
                      picked[sourceKey(source)] ??
                      savedMatch.get(sourceKey(source)) ??
                      ''
                    }
                    onChange={(target) =>
                      setPicked((current) => ({
                        ...current,
                        [sourceKey(source)]: target,
                      }))
                    }
                    options={catalog.targets
                      .filter(
                        (target) =>
                          target.object_type === source.object_type &&
                          target.enabled &&
                          (source.object_type !== 'SUBDOMAIN' ||
                            !source.parent_id ||
                            target.parent_target_id),
                      )
                      .map((target) => ({
                        value: target.target_id,
                        label: `${target.name} (${target.slug})`,
                      }))}
                  />
                ),
              },
              {
                id: 'save',
                label: 'Save',
                cell: (source) => {
                  const target = picked[sourceKey(source)];
                  return (
                    <Button
                      size="compact"
                      busy={busy}
                      aria-label={`Save the match for ${source.name}`}
                      disabled={
                        !target || target === savedMatch.get(sourceKey(source))
                      }
                      onClick={() => target && saveMatch(source, target)}
                    >
                      Save
                    </Button>
                  );
                },
              },
            ]}
          />
        </TabsContent>

        <TabsContent value="withdrawals" className="grid gap-4">
          <SectionHeader
            level={3}
            title="Withdrawals"
            first
            action={
              <Button
                size="compact"
                disabled={!state.configured}
                onClick={() => setWithdrawing(true)}
              >
                Withdraw a question
              </Button>
            }
          >
            Tells Recruitment to stop using a question it already has. Past
            candidate attempts are kept.
          </SectionHeader>
          <DataTable
            label="Withdrawals"
            rows={state.withdrawals}
            rowKey={(item) => item.id}
            rowName={(item) => `question ${shortId(item.source_question_id)}`}
            empty={<EmptyState icon={<Undo2 />} title="No withdrawals yet" />}
            columns={[
              {
                id: 'question',
                label: 'Question',
                cell: (item) => (
                  <a href={`/questions/${item.source_question_id}`}>
                    {shortId(item.source_question_id)}
                  </a>
                ),
              },
              {
                id: 'created',
                label: 'Requested',
                sort: (item) => Date.parse(item.created_at),
                cell: (item) => dateTime(item.created_at),
              },
              {
                id: 'scope',
                label: 'What',
                sort: (item) => item.scope,
                cell: (item) =>
                  item.scope === 'REVISION'
                    ? 'One revision'
                    : item.scope === 'QUESTION'
                      ? 'Whole question'
                      : humanize(item.scope),
              },
              {
                id: 'state',
                label: 'State',
                sort: (item) => item.status,
                cell: (item) => <StatusChip status={item.status} />,
              },
              {
                id: 'error',
                label: 'Error',
                cell: (item) => errorText(item.last_error_code),
              },
              {
                id: 'request',
                label: 'Request',
                cell: (item) => shortId(item.source_operation_id),
              },
            ]}
          />
        </TabsContent>
      </Tabs>
      {withdrawing && (
        <FormSheet
          title="Withdraw a question"
          description="Nothing is deleted here or in past candidate attempts."
          submitLabel="Withdraw"
          busy={busy}
          onSubmit={(form) => {
            const fields = new FormData(form);
            const text = (name: string) => String(fields.get(name)).trim();
            return run(async () => {
              await request(`${BASE}/withdrawals`, {
                method: 'POST',
                body: JSON.stringify({
                  source_question_id: text('questionId'),
                  scope: text('revisionId') ? 'REVISION' : 'QUESTION',
                  source_revision_id: text('revisionId') || null,
                  reason: text('reason'),
                }),
              });
              await reload();
              return 'Withdrawal request queued for Recruitment.';
            }, 'Could not queue the withdrawal.');
          }}
          onClose={() => setWithdrawing(false)}
        >
          <FormField>
            <span>Question ID</span>
            <Input name="questionId" required />
          </FormField>
          <FormField>
            <span>
              Revision ID <small>Leave blank for the whole question</small>
            </span>
            <Input name="revisionId" />
          </FormField>
          <FormField>
            <span>Reason</span>
            <Textarea
              name="reason"
              required
              minLength={5}
              maxLength={1000}
              rows={4}
            />
          </FormField>
        </FormSheet>
      )}
    </section>
  );
}
