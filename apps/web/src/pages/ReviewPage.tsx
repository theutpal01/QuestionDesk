import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  List,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { CandidateQuestion } from '@gdg/shared';
import { EmptyState, ListSkeleton } from '../components/Feedback';
import { CandidatePreview } from '../components/CandidatePreview';
import {
  NoAccess,
  PortalLayout,
  PortalLoading,
  usePortalSession,
} from '../components/PortalLayout';
import { setWorkCounts } from '../lib/work-counts';
import { StatusChip } from '../components/StatusChip';
import { confirmAction } from '../components/ConfirmDialog';
import { useToastMessage } from '../components/ToastNotifications';
import { humanize } from '../lib/status';
import { changedParts, nextInQueue } from '../lib/workflow';
import { Button, ButtonLink } from '../components/Button';
import { Hint, IconButton } from '../components/IconButton';
import { PickItem } from '../components/ListItem';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Kbd } from '@/components/ui/kbd';
import { DisclosureTrigger } from '../components/Disclosure';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import { Textarea } from '@/components/ui/textarea';

type Decision = 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT';
type QueueItem = {
  id: string;
  round: 'R0' | 'R1';
  type: string;
  status: string;
  title: string;
  subdomain: string | null;
  revisionId: string;
  candidate: CandidateQuestion;
  private: Record<string, unknown>;
  author: { name: string; email: string };
  updatedAt: string;
};
type History = {
  revisions: Array<{
    id: string;
    revision_number: number;
    title: string;
    created_at: string;
    candidate: CandidateQuestion;
    private: Record<string, unknown>;
  }>;
  actions: Array<{
    id: string;
    revision_id: string;
    revision_number: number;
    stage: string;
    decision: string;
    feedback: string | null;
    created_at: string;
  }>;
  submissions: Array<{
    id: string;
    action: string;
    actor_id: string;
    revision_id: string | null;
    revision_number: number | null;
    created_at: string;
  }>;
};

const TYPE_LABELS: Record<string, string> = {
  MCQ: 'multiple choice',
  WRITTEN: 'written',
  CODING: 'coding',
};
const DECISION_LABELS: Record<string, string> = {
  APPROVE: 'Approved',
  REQUEST_CHANGES: 'Changes requested',
  REJECT: 'Rejected',
};

function placementLabel(item: QueueItem) {
  const round = item.round === 'R0' ? 'Round 0' : 'Round 1';
  const type = TYPE_LABELS[item.type.toUpperCase()] ?? humanize(item.type);
  return `${round} ${type}${item.subdomain ? `, ${item.subdomain}` : ''}`;
}

function AnswerKey({
  candidate,
  details,
  id,
}: {
  candidate: CandidateQuestion;
  details: Record<string, unknown>;
  id: string;
}) {
  const correctIds = Array.isArray(details.correctOptionIds)
    ? details.correctOptionIds
    : [details.correctOptionId];
  const text = (key: string) => {
    const value = details[key];
    return typeof value === 'string' && value.trim() ? value : null;
  };
  const explanation = text('explanation');
  const rubric = text('rubric');
  const solution = text('referenceSolution');
  const source = text('source');
  return (
    <section className="answer-key" aria-labelledby={id}>
      <h3 id={id}>
        {candidate.type === 'mcq' ? 'Answer key' : 'How to grade'}
      </h3>
      <p className="field-hint">
        <ShieldCheck size={15} aria-hidden="true" /> Only reviewers see this
      </p>
      {candidate.type === 'mcq' && (
        <ul className="correct-answers" aria-label="Correct answer">
          {candidate.options.map((option, index) =>
            correctIds.includes(option.id) ? (
              <li key={option.id}>
                <Check size={16} strokeWidth={3} aria-hidden="true" />
                <strong>{String.fromCharCode(65 + index)}</strong>
                <span>{option.text || option.image?.altText || 'Image'}</span>
              </li>
            ) : null,
          )}
        </ul>
      )}
      <dl>
        {candidate.type === 'mcq' && (
          <div>
            <dt>Explanation</dt>
            <dd>{explanation ?? 'The author did not add an explanation.'}</dd>
          </div>
        )}
        {candidate.type !== 'mcq' && (
          <div>
            <dt>Rubric</dt>
            <dd>{rubric ?? 'The author did not add a rubric.'}</dd>
          </div>
        )}
        {solution && (
          <div>
            <dt>Reference solution</dt>
            <dd>
              <pre className="private-code">{solution}</pre>
            </dd>
          </div>
        )}
        {source && (
          <div>
            <dt>Source</dt>
            <dd>{source}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

export function ReviewPage() {
  const { session, loading, message: authMessage } = usePortalSession();
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [queueError, setQueueError] = useState('');
  const [queueOpen, setQueueOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedbackById, setFeedbackById] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<History | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [feedbackError, setFeedbackError] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useToastMessage(error, () => setError(''), 'error');
  useToastMessage(notice, () => setNotice(''), 'success');
  const [busy, setBusy] = useState<Decision | null>(null);
  const historyRequestRef = useRef(0);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const items = queue ?? [];
  const position = items.findIndex((item) => item.id === selectedId);
  const selected = items[position] ?? null;
  const feedback = selected ? (feedbackById[selected.id] ?? '') : '';
  const currentRevision = history?.revisions.find(
    (revision) => revision.id === selected?.revisionId,
  );
  const previousRevision = currentRevision
    ? history?.revisions.find(
        (revision) =>
          revision.revision_number < currentRevision.revision_number,
      )
    : undefined;
  const changes =
    selected && previousRevision
      ? changedParts(previousRevision, selected)
      : [];
  const canReview = Boolean(
    session?.roles.some((role) => role.role !== 'MEMBER'),
  );

  const loadQueue = useCallback(async () => {
    const response = await fetch('/api/v1/questions/reviews', {
      credentials: 'include',
    });
    const result = (await response.json()) as {
      data?: QueueItem[];
      error?: { message?: string };
    };
    if (!response.ok || !result.data)
      throw new Error(
        result.error?.message ?? 'The review queue could not be loaded.',
      );
    return result.data;
  }, []);

  const refreshQueue = useCallback(async () => {
    setQueueError('');
    try {
      const next = await loadQueue();
      setQueue(next);
      setWorkCounts({ toReview: next.length });
      setSelectedId((current) =>
        next.some((item) => item.id === current)
          ? current
          : (next[0]?.id ?? null),
      );
    } catch (caught) {
      setQueueError(
        caught instanceof Error
          ? caught.message
          : 'The review queue could not be loaded.',
      );
    }
  }, [loadQueue]);

  useEffect(() => {
    if (session && canReview) void refreshQueue();
  }, [session, canReview, refreshQueue]);

  const loadHistory = useCallback(async (questionId: string) => {
    const requestId = ++historyRequestRef.current;
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const response = await fetch(`/api/v1/questions/${questionId}/history`, {
        credentials: 'include',
      });
      const result = (await response.json()) as { data?: History };
      if (!response.ok || !result.data)
        throw new Error('History is unavailable.');
      if (requestId === historyRequestRef.current) setHistory(result.data);
    } catch {
      if (requestId === historyRequestRef.current)
        setHistoryError('Review history could not be loaded.');
    } finally {
      if (requestId === historyRequestRef.current) setHistoryLoading(false);
    }
  }, []);

  const selectedRevisionId = selected?.revisionId;
  useEffect(() => {
    historyRequestRef.current += 1;
    setHistory(null);
    setHistoryError('');
    setHistoryLoading(false);
    setFeedbackError('');
    if (selectedId && selectedRevisionId) void loadHistory(selectedId);
  }, [selectedId, selectedRevisionId, loadHistory]);

  const previousId = items[position - 1]?.id;
  const nextId = items[position + 1]?.id;
  function open(id: string | undefined) {
    if (!id) return;
    setSelectedId(id);
    setQueueOpen(false);
    window.scrollTo({ top: 0 });
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest(
          'input, textarea, select, [contenteditable], [role="alertdialog"]',
        )
      )
        return;
      if (event.key === 'j') open(nextId);
      if (event.key === 'k') open(previousId);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [nextId, previousId]);

  async function decide(decision: Decision) {
    if (!session || !selected || busy) return;
    const decided = selected;
    const reason = feedback.trim();
    if (decision !== 'APPROVE' && !reason) {
      setFeedbackError(
        decision === 'REJECT'
          ? 'Tell the author why before you reject this question.'
          : 'Tell the author what to change first.',
      );
      document.getElementById('reviewer-feedback')?.focus();
      return;
    }
    setFeedbackError('');
    const final = decided.status === 'PENDING_ADMIN';
    // A UX guard only: the server enforces the second reviewer.
    if (
      decision === 'APPROVE' &&
      !final &&
      !(await confirmAction({
        title: 'Approve as lead?',
        message: `This is the LEAD review of “${decided.title}” — a different administrator still has to give final approval.`,
        confirmLabel: 'Approve as lead',
      }))
    )
      return;
    setBusy(decision);
    try {
      const response = await fetch(
        `/api/v1/questions/${decided.id}/${final ? 'admin-review' : 'lead-review'}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'x-csrf-token': session.csrfToken,
          },
          body: JSON.stringify({
            expectedRevisionId: decided.revisionId,
            decision,
            ...(reason ? { feedback: reason } : {}),
          }),
        },
      );
      if (!response.ok) {
        const result = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(
          result.error?.message ?? 'The review decision could not be saved.',
        );
      }
      setNotice(
        decision === 'APPROVE'
          ? final
            ? `Published “${decided.title}”. Google Sheets sync is queued.`
            : `Approved “${decided.title}”. An administrator reviews it next.`
          : decision === 'REQUEST_CHANGES'
            ? `Sent “${decided.title}” back to ${decided.author.name}.`
            : `Rejected “${decided.title}”.`,
      );
      setFeedbackById(({ [decided.id]: _sent, ...rest }) => rest);
      // The decision is saved, so move on even if the refresh below fails.
      const before = items.map((item) => item.id);
      const remaining = items.filter((item) => item.id !== decided.id);
      const next = await loadQueue().catch(() => {
        setQueueError('The queue could not be refreshed.');
        return remaining;
      });
      setQueue(next);
      setWorkCounts({ toReview: next.length });
      const after = next.map((item) => item.id);
      setSelectedId((current) =>
        current !== decided.id && current && after.includes(current)
          ? current
          : nextInQueue(before, after, decided.id),
      );
      window.scrollTo({ top: 0 });
      requestAnimationFrame(() =>
        titleRef.current?.focus({ preventScroll: true }),
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The review decision could not be saved.',
      );
    } finally {
      setBusy(null);
    }
  }

  if (loading || !session)
    return <PortalLoading loading={loading} message={authMessage} />;
  if (!canReview)
    return (
      <NoAccess message="Reviewing is for domain leads and administrators. Ask an administrator if you should have access." />
    );

  return (
    <PortalLayout session={session} active="review" title="Review queue">
      <div className="content-wrap review-page">
        <div className="review-workspace">
          <aside
            className={`queue-list${queueOpen ? ' open' : ''}`}
            aria-label="Questions awaiting review"
          >
            <div className="queue-heading">
              <h1>Review queue</h1>
              <IconButton
                label="Refresh queue"
                disabled={Boolean(busy)}
                onClick={() => void refreshQueue()}
              >
                <RefreshCw size={17} />
              </IconButton>
              <p>
                {queue
                  ? `${items.length} waiting, oldest first`
                  : queueError
                    ? 'Not loaded'
                    : 'Loading…'}
              </p>
            </div>
            {queueError && (
              <Alert variant="destructive" className="mb-4" role="alert">
                <AlertDescription>
                  <span>{queueError}</span>
                  <Button
                    size="compact"
                    disabled={Boolean(busy)}
                    onClick={() => void refreshQueue()}
                  >
                    Try again
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            <div className="queue-items">
              {items.map((item) => (
                <PickItem
                  key={item.id}
                  selected={selectedId === item.id}
                  title={item.title}
                  onClick={() => open(item.id)}
                >
                  <span>{placementLabel(item)}</span>
                  <span>
                    {item.author.name},{' '}
                    {new Date(item.updatedAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </span>
                  {feedbackById[item.id]?.trim() && (
                    <span className="text-(--warning-ink)">
                      Unsent feedback
                    </span>
                  )}
                </PickItem>
              ))}
            </div>
            {items.length > 1 && (
              <p className="queue-keys">
                <Kbd>J</Kbd> next, <Kbd>K</Kbd> previous
              </p>
            )}
          </aside>
          {selected ? (
            <section
              className="review-detail"
              aria-labelledby="review-question-title"
            >
              <header className="review-detail-head">
                <div>
                  <h2 id="review-question-title" ref={titleRef} tabIndex={-1}>
                    {selected.title}
                  </h2>
                  <p>
                    {placementLabel(selected)}. By{' '}
                    <Hint text={selected.author.email}>
                      <span
                        tabIndex={0}
                        className="rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        {selected.author.name}
                      </span>
                    </Hint>
                    {currentRevision
                      ? `, revision ${currentRevision.revision_number}.`
                      : '.'}
                  </p>
                </div>
                <Badge variant="outline">
                  {selected.status === 'PENDING_ADMIN'
                    ? 'Admin review (final)'
                    : 'Lead review'}
                </Badge>
                <StatusChip status={selected.status} />
                <div className="queue-steps">
                  <Button
                    variant="secondary"
                    size="compact"
                    className="mr-1.5 min-[1181px]:hidden"
                    aria-expanded={queueOpen}
                    onClick={() => setQueueOpen((value) => !value)}
                  >
                    <List size={16} /> Queue
                  </Button>
                  <IconButton
                    label="Previous question"
                    disabled={!previousId}
                    onClick={() => open(previousId)}
                  >
                    <ChevronLeft size={18} />
                  </IconButton>
                  <span>
                    {position + 1} of {items.length}
                  </span>
                  <IconButton
                    label="Next question"
                    disabled={!nextId}
                    onClick={() => open(nextId)}
                  >
                    <ChevronRight size={18} />
                  </IconButton>
                </div>
              </header>
              {previousRevision && (
                <Alert variant="info" className="mb-4">
                  <AlertDescription>
                    {changes.length
                      ? `Changed since revision ${previousRevision.revision_number}: ${changes.join(', ')}.`
                      : `The content matches revision ${previousRevision.revision_number}.`}
                  </AlertDescription>
                </Alert>
              )}
              <div className="review-body">
                <CandidatePreview question={selected.candidate} lettered />
                <div className="review-side">
                  <AnswerKey
                    candidate={selected.candidate}
                    details={selected.private}
                    id="answer-key-title"
                  />
                  <section className="review-history">
                    <h3>Past decisions</h3>
                    {historyLoading ? (
                      <p className="field-hint" role="status">
                        Loading…
                      </p>
                    ) : historyError ? (
                      <Alert
                        variant="destructive"
                        className="mb-4"
                        role="alert"
                      >
                        <AlertDescription>
                          <span>{historyError}</span>
                          <Button
                            variant="secondary"
                            size="compact"
                            onClick={() => void loadHistory(selected.id)}
                          >
                            Try again
                          </Button>
                        </AlertDescription>
                      </Alert>
                    ) : history?.actions.length ? (
                      history.actions.map((action) => (
                        <div className="history-entry" key={action.id}>
                          <strong>
                            {DECISION_LABELS[action.decision] ??
                              humanize(action.decision)}{' '}
                            by {action.stage === 'LEAD' ? 'lead' : 'admin'}
                          </strong>
                          {action.feedback && <p>{action.feedback}</p>}
                          <small>
                            Revision {action.revision_number},{' '}
                            {new Date(action.created_at).toLocaleDateString()}
                          </small>
                        </div>
                      ))
                    ) : (
                      <p className="field-hint">
                        This is the first review of this question.
                      </p>
                    )}
                  </section>
                </div>
              </div>
              {previousRevision && (
                <Collapsible className="revision-comparison">
                  <DisclosureTrigger>
                    See revision {previousRevision.revision_number}
                  </DisclosureTrigger>
                  <CollapsibleContent>
                    <div className="review-body">
                      <CandidatePreview
                        question={previousRevision.candidate}
                        lettered
                      />
                      <AnswerKey
                        candidate={previousRevision.candidate}
                        details={previousRevision.private}
                        id={`answer-key-${previousRevision.id}`}
                      />
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              )}
              <section className="action-bar" aria-label="Your decision">
                <div className="action-bar-main">
                  <label className="sr-only" htmlFor="reviewer-feedback">
                    Feedback for the author
                  </label>
                  <Textarea
                    id="reviewer-feedback"
                    className="min-h-10.5"
                    value={feedback}
                    onChange={(event) => {
                      const value = event.target.value;
                      setFeedbackById((current) => ({
                        ...current,
                        [selected.id]: value,
                      }));
                      if (value.trim()) setFeedbackError('');
                    }}
                    rows={1}
                    maxLength={10000}
                    aria-invalid={Boolean(feedbackError)}
                    aria-describedby="reviewer-feedback-help"
                    placeholder="Feedback for the author"
                  />
                  <small
                    id="reviewer-feedback-help"
                    className={feedbackError ? 'field-error' : 'field-hint'}
                    role={feedbackError ? 'alert' : undefined}
                  >
                    {feedbackError || 'Required unless you approve.'}
                  </small>
                </div>
                <div className="action-bar-buttons">
                  <Button
                    variant="danger"
                    busy={Boolean(busy)}
                    onClick={() => void decide('REJECT')}
                  >
                    Reject
                  </Button>
                  <Button
                    variant="secondary"
                    busy={Boolean(busy)}
                    onClick={() => void decide('REQUEST_CHANGES')}
                  >
                    Request changes
                  </Button>
                  <Hint
                    text={
                      selected.status === 'PENDING_ADMIN'
                        ? 'Publishes to the question bank and queues the Google Sheets export'
                        : 'Sends the question to an administrator for the final review'
                    }
                  >
                    <Button
                      variant="primary"
                      busy={Boolean(busy)}
                      onClick={() => void decide('APPROVE')}
                    >
                      {selected.status === 'PENDING_ADMIN'
                        ? 'Approve and publish'
                        : 'Approve'}
                    </Button>
                  </Hint>
                </div>
              </section>
            </section>
          ) : (
            <section className="review-detail">
              {queue ? (
                <EmptyState
                  icon={<ShieldCheck />}
                  title="Nothing to review"
                  action={
                    <ButtonLink href="/questions/new">
                      Write a question
                    </ButtonLink>
                  }
                >
                  New questions in your review area will appear here.
                </EmptyState>
              ) : queueError ? (
                <EmptyState
                  title="The queue could not be loaded"
                  action={
                    <Button onClick={() => void refreshQueue()}>
                      Try again
                    </Button>
                  }
                >
                  Check your connection, then try again.
                </EmptyState>
              ) : (
                <ListSkeleton label="Loading the queue" />
              )}
            </section>
          )}
        </div>
      </div>
    </PortalLayout>
  );
}
