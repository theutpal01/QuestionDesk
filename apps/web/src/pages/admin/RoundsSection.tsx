import { useState } from 'react';
import { CalendarClock, ChevronDown } from 'lucide-react';
import { SectionHeader } from '@/components/AdminParts';
import { Button } from '@/components/Button';
import { Choice } from '@/components/Choice';
import { DateTimeField } from '@/components/DateTimeField';
import { EmptyState } from '@/components/Feedback';
import { CheckField, FormField } from '@/components/FormField';
import { notifyError } from '@/components/ToastNotifications';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { isoToZoned, timeZones, zonedToIso } from '@/lib/zoned-time';
import {
  roundName,
  usableSubdomains,
  withoutCoding,
  type RoundSetting,
  type TaxonomyRow,
} from './admin-data';
import {
  AdminRequestError,
  SectionPending,
  useAdmin,
  useSectionData,
} from './admin-tools';
import { RoundBadge, roundDates } from './RoundStatus';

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

type Problem = { message: string; fields: Record<string, string> };

export function RoundsSection() {
  const { request, run } = useAdmin();
  const { data, failed, reload, update } = useSectionData(
    'rounds',
    async () => {
      const [rounds, taxonomy] = await Promise.all([
        request<RoundSetting[]>('/rounds'),
        request<TaxonomyRow[]>('/taxonomy'),
      ]);
      return { rounds: withoutCoding(rounds), taxonomy };
    },
  );
  // Only rounds that have been changed and not saved.
  const [drafts, setDrafts] = useState<Record<string, RoundSetting>>({});
  const [problems, setProblems] = useState<Record<string, Problem>>({});
  if (!data)
    return (
      <SectionPending name="Round setup" failed={failed} onRetry={reload} />
    );
  const subdomains = usableSubdomains(data.taxonomy);

  function forget(code: string) {
    setDrafts(({ [code]: _, ...rest }) => rest);
    setProblems(({ [code]: _, ...rest }) => rest);
  }

  async function save(setting: RoundSetting) {
    setProblems(({ [setting.code]: _, ...rest }) => rest);
    await run(async () => {
      try {
        const saved = await request<RoundSetting>(`/rounds/${setting.code}`, {
          method: 'PUT',
          body: JSON.stringify({
            enabled: setting.enabled,
            allowedTypes: setting.allowed_types,
            mcqAnswerModes: setting.mcq_answer_modes,
            difficultyMarks: setting.difficulty_marks,
            eligibleSubdomainIds: setting.eligible_subdomain_ids.filter((id) =>
              subdomains.some((item) => item.subdomain_id === id),
            ),
            minDurationSeconds: setting.min_duration_seconds,
            maxDurationSeconds: setting.max_duration_seconds,
            openAt: setting.open_at,
            closeAt: setting.close_at,
            timezone: setting.timezone,
          }),
        });
        update({
          ...data!,
          rounds: data!.rounds.map((item) =>
            item.code === saved.code ? saved : item,
          ),
        });
        forget(setting.code);
        return `${roundName(setting.code)} settings saved.`;
      } catch (caught) {
        const fields =
          caught instanceof AdminRequestError ? (caught.fields ?? []) : [];
        let message =
          caught instanceof Error
            ? caught.message
            : 'Round settings could not be saved.';
        if (fields.length)
          message = fields
            .map(
              (field) =>
                `${roundFieldLabels[field.path] ?? field.path}: ${field.message}`,
            )
            .join(' ');
        else if (message === 'Correct the highlighted fields.')
          message +=
            ' Check that the time zone is valid, the closing time is later than the opening time, and the maximum duration is at least the minimum duration.';
        setProblems((current) => ({
          ...current,
          [setting.code]: {
            message,
            fields: Object.fromEntries(
              fields.map((field) => [field.path, field.message]),
            ),
          },
        }));
        if (fields[0]) {
          const id = `round-${setting.code}-${fields[0].path}`;
          window.requestAnimationFrame(() =>
            document.getElementById(id)?.focus(),
          );
        }
        throw new Error(message);
      }
    }, 'Round settings could not be saved.');
  }

  return (
    <section className="admin-section">
      <SectionHeader title="Round setup">
        When people can submit, and what they can submit. A round’s opening and
        closing dates apply to everyone, whatever the contribution rules say.
      </SectionHeader>
      {data.rounds.map((saved) => (
        <RoundCard
          key={saved.code}
          saved={saved}
          draft={drafts[saved.code]}
          problem={problems[saved.code]}
          subdomains={subdomains}
          onEdit={(change) => {
            setDrafts((current) => ({
              ...current,
              [saved.code]: { ...(current[saved.code] ?? saved), ...change },
            }));
            setProblems(({ [saved.code]: _, ...rest }) => rest);
          }}
          onProblem={(path, message) => {
            setProblems((current) => ({
              ...current,
              [saved.code]: { message, fields: { [path]: message } },
            }));
            notifyError(message);
          }}
          onDiscard={() => forget(saved.code)}
          onSave={save}
        />
      ))}
      {!data.rounds.length && (
        <EmptyState icon={<CalendarClock />} title="No rounds yet">
          Rounds are created when the portal’s database is set up.
        </EmptyState>
      )}
    </section>
  );
}

function RoundCard({
  saved,
  draft,
  problem,
  subdomains,
  onEdit,
  onProblem,
  onDiscard,
  onSave,
}: {
  saved: RoundSetting;
  draft: RoundSetting | undefined;
  problem: Problem | undefined;
  subdomains: TaxonomyRow[];
  onEdit: (change: Partial<RoundSetting>) => void;
  onProblem: (path: string, message: string) => void;
  onDiscard: () => void;
  onSave: (setting: RoundSetting) => Promise<void>;
}) {
  const { busy } = useAdmin();
  const setting = draft ?? saved;
  const errors = problem?.fields ?? {};
  const errorProps = (path: string) => ({
    id: `round-${setting.code}-${path}`,
    'aria-invalid': Boolean(errors[path]),
    'aria-describedby': errors[path]
      ? `round-${setting.code}-${path}-error`
      : undefined,
  });
  const errorText = (path: string) =>
    errors[path] && (
      <small
        id={`round-${setting.code}-${path}-error`}
        className="field-error"
        role="alert"
      >
        {errors[path]}
      </small>
    );
  const dateField = (
    path: 'openAt' | 'closeAt',
    key: 'open_at' | 'close_at',
    label: string,
    defaultTime: string,
  ) => (
    <FormField>
      <span>
        {label} ({setting.timezone || 'time zone required'})
      </span>
      <DateTimeField
        {...errorProps(path)}
        label={label}
        defaultTime={defaultTime}
        value={isoToZoned(setting[key], setting.timezone)}
        onChange={(value) => {
          try {
            onEdit({ [key]: zonedToIso(value, setting.timezone) });
          } catch (caught) {
            onProblem(
              path,
              caught instanceof Error ? caught.message : 'Choose a valid time.',
            );
          }
        }}
      />
      {errorText(path)}
    </FormField>
  );

  const unticked = !setting.allowed_types.length
    ? 'Tick at least one question format to save.'
    : !setting.mcq_answer_modes.length
      ? 'Tick at least one answer format to save.'
      : '';

  return (
    <Collapsible asChild>
      <Card className="gap-0 overflow-hidden py-0">
        <CollapsibleTrigger className="group flex w-full cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 px-5 py-4 text-left outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset">
          <span className="min-w-0 flex-1">
            <strong className="block text-lg">{roundName(saved.code)}</strong>
            <span className="block text-sm text-muted-foreground">
              {roundDates(saved)}
            </span>
          </span>
          {draft && <Badge variant="attention">Not saved</Badge>}
          <RoundBadge round={saved} />
          <ChevronDown
            className="size-5 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
            aria-hidden="true"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <form
            className="grid gap-5 border-t p-5"
            onSubmit={(event) => {
              event.preventDefault();
              void onSave(setting);
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
              <p className="field-hint">
                {setting.code === 'R0'
                  ? 'General questions, grouped by main domain.'
                  : 'Questions for a subdomain within a main domain.'}
              </p>
              <CheckField>
                <Switch
                  checked={setting.enabled}
                  onCheckedChange={(enabled) => onEdit({ enabled })}
                />
                Round enabled
              </CheckField>
            </div>
            {problem && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>
                  <strong>
                    Could not use these {roundName(setting.code)} settings.
                  </strong>
                  <p>{problem.message}</p>
                </AlertDescription>
              </Alert>
            )}
            <div className="admin-form-grid">
              <FormField>
                <span>Schedule time zone</span>
                <Choice
                  {...errorProps('timezone')}
                  value={setting.timezone}
                  onChange={(timezone) => onEdit({ timezone })}
                  placeholder="Choose a time zone"
                  options={timeZones(setting.timezone).map((zone) => ({
                    value: zone,
                    label: zone.replaceAll('_', ' '),
                  }))}
                />
                {errorText('timezone')}
              </FormField>
              <FormField>
                <span>Minimum question seconds</span>
                <Input
                  {...errorProps('minDurationSeconds')}
                  type="number"
                  required
                  min={1}
                  max={86400}
                  step={1}
                  value={setting.min_duration_seconds}
                  onChange={(event) =>
                    onEdit({
                      min_duration_seconds: Number(event.target.value),
                    })
                  }
                />
                {errorText('minDurationSeconds')}
              </FormField>
              <FormField>
                <span>Maximum question seconds</span>
                <Input
                  {...errorProps('maxDurationSeconds')}
                  type="number"
                  required
                  min={1}
                  max={86400}
                  step={1}
                  value={setting.max_duration_seconds}
                  onChange={(event) =>
                    onEdit({
                      max_duration_seconds: Number(event.target.value),
                    })
                  }
                />
                {errorText('maxDurationSeconds')}
              </FormField>
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              {dateField('openAt', 'open_at', 'Submissions open at', '00:00')}
              {dateField(
                'closeAt',
                'close_at',
                'Submissions close at',
                '23:59',
              )}
            </div>
            <fieldset className="round-type-options">
              <legend>Marks assigned to each difficulty</legend>
              <p className="field-hint span-all">
                These round settings determine marks for every imported
                question. Authors choose difficulty; administrators set the
                score.
              </p>
              {(['EASY', 'MEDIUM', 'HARD'] as const).map((level) => (
                <FormField key={level}>
                  <span>
                    {level[0]}
                    {level.slice(1).toLowerCase()}
                  </span>
                  <div className="number-control">
                    <Input
                      type="number"
                      min={1}
                      max={10000}
                      required
                      value={setting.difficulty_marks?.[level] || ''}
                      onChange={(event) => {
                        const value = Number(event.target.value) || 0;
                        onEdit({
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
                </FormField>
              ))}
            </fieldset>
            <fieldset className="round-type-options">
              <legend>Question formats in this round</legend>
              {(['MCQ', 'WRITTEN'] as const).map((type) => (
                <CheckField key={type}>
                  <Checkbox
                    checked={setting.allowed_types.includes(type)}
                    onCheckedChange={(checked) =>
                      onEdit({
                        allowed_types:
                          checked === true
                            ? [...new Set([...setting.allowed_types, type])]
                            : setting.allowed_types.filter(
                                (allowed) => allowed !== type,
                              ),
                      })
                    }
                  />
                  {type === 'MCQ' ? 'Multiple choice' : 'Written response'}
                </CheckField>
              ))}
            </fieldset>
            <fieldset className="round-type-options">
              <legend>Answer formats for multiple-choice questions</legend>
              {(['single', 'multiple'] as const).map((mode) => (
                <CheckField key={mode}>
                  <Checkbox
                    checked={setting.mcq_answer_modes.includes(mode)}
                    onCheckedChange={(checked) =>
                      onEdit({
                        mcq_answer_modes:
                          checked === true
                            ? [...new Set([...setting.mcq_answer_modes, mode])]
                            : setting.mcq_answer_modes.filter(
                                (allowed) => allowed !== mode,
                              ),
                      })
                    }
                  />
                  {mode === 'single' ? 'Single answer' : 'Multiple answers'}
                </CheckField>
              ))}
            </fieldset>
            {setting.code === 'R1' && (
              <fieldset className="round-type-options">
                <legend>Subdomains allowed in Round 1</legend>
                {subdomains.length ? (
                  subdomains.map((item) => (
                    <CheckField key={item.subdomain_id}>
                      <Checkbox
                        checked={setting.eligible_subdomain_ids.includes(
                          item.subdomain_id!,
                        )}
                        onCheckedChange={(checked) =>
                          onEdit({
                            eligible_subdomain_ids:
                              checked === true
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
                      <small className="text-muted-foreground">
                        {item.domain_name}
                      </small>
                    </CheckField>
                  ))
                ) : (
                  <p className="field-hint">
                    No enabled subdomains yet. Add a main domain and subdomain
                    under Domains &amp; subdomains first.
                  </p>
                )}
                {errorText('eligibleSubdomainIds')}
              </fieldset>
            )}

            {unticked && (
              <p className="field-error" role="status">
                {unticked}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                type="submit"
                busy={busy}
                // Empty or wrong numbers are pointed out by the form itself.
                disabled={!draft || Boolean(unticked)}
              >
                Save {roundName(setting.code)}
              </Button>
              {draft && (
                <Button disabled={busy} onClick={onDiscard}>
                  Discard changes
                </Button>
              )}
            </div>
          </form>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
