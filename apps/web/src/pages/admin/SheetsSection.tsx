import { useState, type FormEvent } from 'react';
import { RotateCw, Table2 } from 'lucide-react';
import { SectionHeader } from '@/components/AdminParts';
import { Button } from '@/components/Button';
import { confirmAction } from '@/components/ConfirmDialog';
import { DataTable } from '@/components/DataTable';
import { EmptyState } from '@/components/Feedback';
import { CheckField, FormField } from '@/components/FormField';
import { EnabledBadge, StatusChip } from '@/components/StatusChip';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { shortId, type Job } from './admin-data';
import { SectionPending, useAdmin, useSectionData } from './admin-tools';
import { IntegrationStatus } from './IntegrationStatus';

type Settings = {
  spreadsheetId: string;
  round0Tab: string;
  round1Tab: string;
  enabled: boolean;
  exportAnswerKeys: boolean;
  exportExplanations: boolean;
  exportAttachmentUrls: boolean;
};
const DEFAULTS: Settings = {
  spreadsheetId: '',
  round0Tab: 'Round 0',
  round1Tab: 'Round 1',
  enabled: false,
  exportAnswerKeys: false,
  exportExplanations: false,
  exportAttachmentUrls: false,
};
const plural = (count: number) => (count === 1 ? '' : 's');

export function SheetsSection() {
  const { request, requestAll, run, busy } = useAdmin();
  const { data, failed, reload } = useSectionData('sheets', async () => {
    const [config, jobs] = await Promise.all([
      requestAll<{
        data?: Record<string, unknown> | null;
        configuredCredential?: boolean;
      }>('/integrations/sheets'),
      request<Job[]>('/integrations/sheets/jobs'),
    ]);
    const saved = config.data;
    const settings: Settings = saved
      ? {
          spreadsheetId: String(saved.spreadsheet_id),
          round0Tab: String(saved.round0_tab),
          round1Tab: String(saved.round1_tab),
          enabled: Boolean(saved.enabled),
          exportAnswerKeys: Boolean(saved.export_answer_keys),
          exportExplanations: Boolean(saved.export_explanations),
          exportAttachmentUrls: Boolean(saved.export_attachment_urls),
        }
      : DEFAULTS;
    return { connected: Boolean(config.configuredCredential), settings, jobs };
  });
  const [draft, setDraft] = useState<Settings | null>(null);
  const [chosenView, setView] = useState('');
  if (!data)
    return (
      <SectionPending
        name="Google Sheets publishing"
        failed={failed}
        onRetry={reload}
      />
    );

  const { connected, settings: saved, jobs } = data;
  const form = draft ?? saved;
  const edit = (change: Partial<Settings>) => setDraft({ ...form, ...change });
  const failedJobs = jobs.filter((job) => job.status === 'FAILED').length;
  // Until it is set up, there is nothing else to look at.
  const view = chosenView || (saved.spreadsheetId ? 'exports' : 'setup');

  function save(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await request('/integrations/sheets', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      await reload();
      setDraft(null);
      return 'Google Sheets settings saved.';
    }, 'Could not save Google Sheets settings.');
  }
  const test = () =>
    void run(async () => {
      const result = await request<{ round0Tab: string; round1Tab: string }>(
        '/integrations/sheets/test',
        { method: 'POST', body: '{}' },
      );
      return `Connected. Found “${result.round0Tab}” and “${result.round1Tab}”.`;
    }, 'Google Sheets connection test failed.');
  const retry = (job: Job) =>
    void run(async () => {
      await request(`/integrations/sheets/jobs/${job.id}/retry`, {
        method: 'POST',
        body: '{}',
      });
      await reload();
      return 'Sync retry queued.';
    }, 'Could not retry the export.');
  async function resync() {
    if (
      !(await confirmAction({
        title: 'Re-sync every approved question?',
        message:
          'Each approved question is queued again. Rows already in the sheet are updated, not duplicated.',
        confirmLabel: 'Re-sync all',
      }))
    )
      return;
    await run(async () => {
      const { queued } = await request<{ queued: number }>(
        '/integrations/sheets/resync',
        { method: 'POST', body: '{}' },
      );
      await reload();
      return `Queued ${queued} approved question${plural(queued)} for re-sync.`;
    }, 'Approved questions could not be queued for re-sync.');
  }
  const syncWorkbook = () =>
    void run(async () => {
      const result = await request<{ syncedSheets: number; questions: number }>(
        '/integrations/recruitment/sync',
        { method: 'POST', body: '{}' },
      );
      return `Synced ${result.questions} approved MCQ${plural(result.questions)} across ${result.syncedSheets} Recruitment workbook tab${plural(result.syncedSheets)}.`;
    }, 'The Recruitment workbook could not be synced.');
  const downloadWorkbook = () =>
    void run(async () => {
      const response = await fetch('/api/v1/admin/recruitment/export.xlsx', {
        credentials: 'include',
      });
      if (!response.ok) {
        const payload = (await response.json()) as {
          error?: { message?: string };
        };
        throw new Error(payload.error?.message ?? '');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'recruitment-portal-mcq-import.xlsx';
      link.click();
      URL.revokeObjectURL(url);
      return 'Recruitment Portal MCQ workbook downloaded.';
    }, 'The workbook could not be downloaded.');

  const exportChoice = (
    key: 'exportAnswerKeys' | 'exportExplanations' | 'exportAttachmentUrls',
    label: string,
  ) => (
    <CheckField>
      <Checkbox
        checked={form[key]}
        onCheckedChange={(checked) => edit({ [key]: checked === true })}
      />
      {label}
    </CheckField>
  );

  return (
    <section className="admin-section">
      <SectionHeader title="Google Sheets publishing">
        Approved questions are copied to your spreadsheet, one tab for each
        round. Only the latest approved version is exported.
      </SectionHeader>
      <IntegrationStatus
        items={[
          {
            label: 'Credentials',
            value: (
              <Badge variant={connected ? 'success' : 'attention'}>
                {connected ? 'Set' : 'Missing'}
              </Badge>
            ),
          },
          {
            label: 'Background sync',
            value: <EnabledBadge enabled={saved.enabled} />,
          },
          {
            label: 'Spreadsheet',
            value: saved.spreadsheetId ? (
              <a
                href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(saved.spreadsheetId)}`}
                target="_blank"
                rel="noreferrer"
              >
                Open in Google Sheets
              </a>
            ) : (
              'Not chosen'
            ),
          },
          {
            label: 'Failed in recent exports',
            value: <strong className="tabular-nums">{failedJobs}</strong>,
          },
        ]}
      />
      {!connected && (
        <Alert variant="warning" role="status">
          <AlertTitle>Google Sheets is not connected</AlertTitle>
          <AlertDescription>
            <p>
              Add <code>GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON</code> to the API
              environment before testing or turning on sync.
            </p>
          </AlertDescription>
        </Alert>
      )}
      <Tabs value={view} onValueChange={setView} className="gap-4">
        <TabsList aria-label="Google Sheets">
          <TabsTrigger value="exports">Exports</TabsTrigger>
          <TabsTrigger value="setup">Setup</TabsTrigger>
          <TabsTrigger value="workbook">Recruitment workbook</TabsTrigger>
        </TabsList>

        <TabsContent value="exports" className="grid gap-4">
          <div>
            <Button
              busy={busy}
              disabled={!connected || !saved.enabled || !saved.spreadsheetId}
              onClick={() => void resync()}
            >
              Re-sync everything
            </Button>
          </div>
          <DataTable
            label="Recent exports"
            rows={jobs}
            rowKey={(job) => job.id}
            rowName={(job) => `question ${shortId(job.question_id)}`}
            empty={
              <EmptyState icon={<Table2 />} title="Nothing exported yet">
                Approved questions appear here once sync is on.
              </EmptyState>
            }
            columns={[
              {
                id: 'question',
                label: 'Question',
                cell: (job) => (
                  <>
                    <a href={`/questions/${job.question_id}`}>
                      {shortId(job.question_id)}
                    </a>
                    <span className="text-muted-foreground">
                      , revision {shortId(job.revision_id)}
                    </span>
                  </>
                ),
              },
              {
                id: 'state',
                label: 'State',
                sort: (job) => job.status,
                cell: (job) => <StatusChip status={job.status} />,
              },
              {
                id: 'attempts',
                label: 'Attempts',
                sort: (job) => job.attempts,
                cell: (job) => job.attempts,
              },
              {
                id: 'error',
                label: 'Last error',
                className: 'wrap-anywhere',
                cell: (job) => job.last_error ?? 'None',
              },
              {
                id: 'retry',
                label: 'Retry',
                cell: (job) =>
                  job.status === 'FAILED' ? (
                    <Button
                      size="compact"
                      busy={busy}
                      aria-label={`Retry question ${shortId(job.question_id)}`}
                      onClick={() => retry(job)}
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

        <TabsContent value="setup">
          <form className="admin-form" onSubmit={save}>
            <div className="admin-form-grid">
              <FormField>
                <span>Spreadsheet ID</span>
                <Input
                  required
                  minLength={10}
                  value={form.spreadsheetId}
                  onChange={(event) =>
                    edit({ spreadsheetId: event.target.value })
                  }
                />
              </FormField>
              <FormField>
                <span>Round 0 tab</span>
                <Input
                  required
                  value={form.round0Tab}
                  onChange={(event) => edit({ round0Tab: event.target.value })}
                />
              </FormField>
              <FormField>
                <span>Round 1 tab</span>
                <Input
                  required
                  value={form.round1Tab}
                  onChange={(event) => edit({ round1Tab: event.target.value })}
                />
              </FormField>
            </div>
            <fieldset className="round-type-options">
              <legend>Also export</legend>
              {exportChoice('exportAnswerKeys', 'Answer keys')}
              {exportChoice('exportExplanations', 'Explanations')}
              {exportChoice('exportAttachmentUrls', 'Image URLs')}
            </fieldset>
            <CheckField>
              <Switch
                checked={form.enabled}
                onCheckedChange={(enabled) => edit({ enabled })}
              />
              Background sync
            </CheckField>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                busy={busy}
                type="submit"
                disabled={!draft}
              >
                Save settings
              </Button>
              <Button
                busy={busy}
                disabled={!connected || Boolean(draft)}
                onClick={test}
              >
                Test connection
              </Button>
              {draft && (
                <>
                  <Button disabled={busy} onClick={() => setDraft(null)}>
                    Discard changes
                  </Button>
                  <span className="field-hint">Save before testing.</span>
                </>
              )}
            </div>
          </form>
        </TabsContent>

        <TabsContent value="workbook" className="grid gap-4">
          <p className="max-w-[72ch] text-[15px] text-muted-foreground">
            All approved multiple-choice questions in the Recruitment Portal’s
            import layout. Test schedules, guidelines, marks and required flags
            are left blank for you to fill in.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button busy={busy} onClick={downloadWorkbook}>
              Download workbook
            </Button>
            <Button
              busy={busy}
              disabled={!connected || !saved.spreadsheetId}
              onClick={syncWorkbook}
            >
              Sync to Google Sheets
            </Button>
          </div>
          <p className="field-hint">
            Syncing keeps the target IDs and test setup already in the sheet.
            Answer keys, explanations and image links follow the export choices
            in Setup.
          </p>
        </TabsContent>
      </Tabs>
    </section>
  );
}
