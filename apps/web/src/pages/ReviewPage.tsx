import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Clock3,
  MessageSquareText,
  ShieldCheck,
} from 'lucide-react';
import type { CandidateQuestion } from '@gdg/shared';
import { CandidatePreview } from './AuthoringPage';
import {
  PortalLayout,
  PortalLoading,
  usePortalSession,
} from '../components/PortalLayout';
import { useToastMessage } from '../components/ToastNotifications';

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

function PrivateReviewDetails({
  candidate,
  details,
  id,
}: {
  candidate: CandidateQuestion;
  details: Record<string, unknown>;
  id: string;
}) {
  const correctOptionIds = Array.isArray(details.correctOptionIds)
    ? details.correctOptionIds.filter(
        (value): value is string => typeof value === 'string',
      )
    : typeof details.correctOptionId === 'string'
      ? [details.correctOptionId]
      : [];
  const correctOptions =
    candidate.type === 'mcq'
      ? candidate.options.filter((option) =>
          correctOptionIds.includes(option.id),
        )
      : [];
  return (
    <section className="review-private" aria-labelledby={id}>
      <h3 id={id}>
        <ShieldCheck size={18} /> Private evaluation details
      </h3>
      <p className="field-hint">
        Visible only to authorized reviewers. These fields never enter the
        candidate preview.
      </p>
      {candidate.type === 'mcq' && (
        <p>
          <strong>
            {candidate.answerMode === 'multiple'
              ? 'Correct choices'
              : 'Correct choice'}
            :
          </strong>{' '}
          {correctOptions
            .map(
              (option, index) =>
                option.text ||
                `Choice ${candidate.options.findIndex((item) => item.id === option.id) + 1}`,
            )
            .join('; ')}
        </p>
      )}
      {typeof details.explanation === 'string' && (
        <p>
          <strong>Answer explanation:</strong>
          <br />
          {details.explanation}
        </p>
      )}
      {typeof details.rubric === 'string' && (
        <p>
          <strong>Reviewer rubric:</strong>
          <br />
          {details.rubric}
        </p>
      )}
      {typeof details.referenceSolution === 'string' && (
        <pre className="private-code">{details.referenceSolution}</pre>
      )}
      {typeof details.source === 'string' && (
        <p>
          <strong>Source / attribution:</strong> {details.source}
        </p>
      )}
    </section>
  );
}

export function ReviewPage() {
  const { session, loading, message: authMessage } = usePortalSession();
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [history, setHistory] = useState<History | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [feedbackError, setFeedbackError] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useToastMessage(error, () => setError(''), 'error');
  useToastMessage(notice, () => setNotice(''), 'success');
  const [busy, setBusy] = useState(false);
  const selected = queue.find((item) => item.id === selectedId) ?? null;
  const currentRevision = history?.revisions.find(
    (revision) => revision.id === selected?.revisionId,
  );
  const previousRevision = currentRevision
    ? history?.revisions.find(
        (revision) =>
          revision.revision_number < currentRevision.revision_number,
      )
    : undefined;
  const isAdmin = Boolean(
    session?.roles.some(
      (role) => role.role === 'ADMIN' || role.role === 'COMMUNITY_LEAD',
    ),
  );
  const historyRequestRef = useRef(0);

  const loadQueue = useCallback(async () => {
    if (!session) return;
    setError('');
    try {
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
      setQueue(result.data);
      setSelectedId((current) =>
        result.data!.some((item) => item.id === current)
          ? current
          : (result.data![0]?.id ?? null),
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The review queue could not be loaded.',
      );
    }
  }, [session]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const loadHistory = useCallback(async (questionId: string) => {
    if (!session) return;
    const requestId = ++historyRequestRef.current;
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const response = await fetch(`/api/v1/questions/${questionId}/history`, {
        credentials: 'include',
      });
      const result = (await response.json()) as {
        data?: History;
        error?: { message?: string };
      };
      if (!response.ok || !result.data)
        throw new Error(result.error?.message ?? 'History is unavailable.');
      if (requestId === historyRequestRef.current) setHistory(result.data);
    } catch {
      if (requestId === historyRequestRef.current) {
        setHistory(null);
        setHistoryError('Review history could not be loaded. Try again.');
      }
    } finally {
      if (requestId === historyRequestRef.current) setHistoryLoading(false);
    }
  }, [session]);

  useEffect(() => {
    if (!selected || !session) {
      historyRequestRef.current += 1;
      setHistory(null);
      setHistoryError('');
      setHistoryLoading(false);
      return;
    }
    setFeedback('');
    setFeedbackError('');
    setHistory(null);
    void loadHistory(selected.id);
  }, [selected?.id, session, loadHistory]);

  async function decide(decision: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT') {
    if (!session || !selected) return;
    if (decision !== 'APPROVE' && !feedback.trim()) {
      setFeedbackError(
        'Add feedback before requesting changes or rejecting this question.',
      );
      document.getElementById('reviewer-feedback')?.focus();
      return;
    }
    setFeedbackError('');
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const stage =
        selected.status === 'PENDING_ADMIN' ? 'admin-review' : 'lead-review';
      const response = await fetch(
        `/api/v1/questions/${selected.id}/${stage}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'x-csrf-token': session.csrfToken,
          },
          body: JSON.stringify({
            expectedRevisionId: selected.revisionId,
            decision,
            ...(feedback.trim() ? { feedback: feedback.trim() } : {}),
          }),
        },
      );
      const result = (await response.json()) as {
        error?: { message?: string };
        data?: { status: string };
      };
      if (!response.ok)
        throw new Error(
          result.error?.message ?? 'The review decision could not be saved.',
        );
      const status = result.data?.status ?? 'updated';
      setNotice(
        decision === 'APPROVE'
          ? stage === 'admin-review'
            ? 'Approved and published to the master bank.'
            : 'Lead review complete. Sent to administrator review.'
          : decision === 'REQUEST_CHANGES'
            ? 'Changes requested. The author can create a new revision.'
            : 'Question rejected.',
      );
      setFeedback('');
      await loadQueue();
      if (stage === 'admin-review' && decision === 'APPROVE')
        setNotice('Approved and published. Google Sheets sync is queued.');
      void status;
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The review decision could not be saved.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (loading || !session)
    return <PortalLoading loading={loading} message={authMessage} />;
  if (
    !session.roles.some(
      (role) =>
        role.role === 'DOMAIN_LEAD' ||
        role.role === 'ADMIN' ||
        role.role === 'COMMUNITY_LEAD',
    )
  )
    return (
      <PortalLoading
        loading={false}
        message="Your account does not have review access."
      />
    );

  return (
    <PortalLayout session={session} active="review" title="Review queue">
      <div className="content-wrap portal-content">
        <div className="page-heading">
          <div>
            <h1>Review queue</h1>
            <p className="page-subtitle">
              Review the candidate view and private evaluation details for your
              assigned scope.
            </p>
          </div>
          <button
            className="secondary-action"
            type="button"
            onClick={() => void loadQueue()}
          >
            Refresh queue
          </button>
        </div>
        <div className="review-workspace">
          <aside className="queue-list" aria-label="Questions awaiting review">
            <div className="queue-heading">
              <strong>{queue.length} awaiting review</strong>
              <span>{isAdmin ? 'All admin reviews' : 'Assigned to you'}</span>
            </div>
            {queue.length === 0 ? (
              <div className="empty-state">
                <ShieldCheck size={27} />
                <strong>All caught up</strong>
                <p>New questions in your review scope will appear here.</p>
              </div>
            ) : (
              queue.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`queue-item ${selectedId === item.id ? 'selected' : ''}`}
                  onClick={() => {
                    setSelectedId(item.id);
                    setFeedback('');
                  }}
                >
                  <span className="queue-item-top">
                    <span>
                      {item.round} · {item.type}
                    </span>
                    <span
                      className={`status-chip ${item.status.toLowerCase()}`}
                    >
                      {item.status.replaceAll('_', ' ')}
                    </span>
                  </span>
                  <strong>{item.title}</strong>
                  <span className="queue-author">
                    By {item.author.name} ·{' '}
                    {item.subdomain ?? 'General question'}
                  </span>
                  <span className="queue-time">
                    <Clock3 size={14} />
                    {new Date(item.updatedAt).toLocaleDateString()}
                  </span>
                </button>
              ))
            )}
          </aside>
          {selected ? (
            <section
              className="review-detail"
              aria-labelledby="review-question-title"
            >
              <header className="review-detail-head">
                <div>
                  <span className="eyebrow">
                    {selected.round} · {selected.type}
                    {selected.subdomain ? ` · ${selected.subdomain}` : ''}
                  </span>
                  <h2 id="review-question-title">{selected.title}</h2>
                  <p>
                    Submitted by {selected.author.name} ({selected.author.email}
                    )
                  </p>
                </div>
                <span
                  className={`status-chip ${selected.status.toLowerCase()}`}
                >
                  {selected.status.replaceAll('_', ' ')}
                </span>
              </header>
              {currentRevision && (
                <p className="revision-current-label">
                  Reviewing revision {currentRevision.revision_number} ·{' '}
                  {new Date(currentRevision.created_at).toLocaleString()}
                </p>
              )}
              <div className="review-candidate-wrap">
                <CandidatePreview question={selected.candidate} />
              </div>
              <PrivateReviewDetails
                candidate={selected.candidate}
                details={selected.private}
                id="private-details-title"
              />
              {previousRevision && (
                <details className="revision-comparison">
                  <summary>
                    Compare with revision {previousRevision.revision_number} ·{' '}
                    {new Date(previousRevision.created_at).toLocaleString()}
                  </summary>
                  <div className="review-candidate-wrap">
                    <CandidatePreview question={previousRevision.candidate} />
                  </div>
                  <PrivateReviewDetails
                    candidate={previousRevision.candidate}
                    details={previousRevision.private}
                    id={`previous-private-details-${previousRevision.id}`}
                  />
                </details>
              )}
              <section className="review-history">
                <h3>
                  <Clock3 size={17} /> Review history
                </h3>
                {historyLoading ? (
                  <p className="field-hint" role="status">Loading review history…</p>
                ) : historyError ? (
                  <div className="portal-notice error" role="alert">
                    <span>{historyError}</span>
                    <button
                      type="button"
                      className="secondary-action compact"
                      onClick={() => void loadHistory(selected.id)}
                    >
                      Try again
                    </button>
                  </div>
                ) : history?.actions.length ? (
                  history.actions.map((action) => (
                    <div className="history-entry" key={action.id}>
                      <strong>
                        {action.stage}: {action.decision.replaceAll('_', ' ')} ·
                        Revision {action.revision_number}
                      </strong>
                      {action.feedback && <p>{action.feedback}</p>}
                      <small>
                        {new Date(action.created_at).toLocaleString()}
                      </small>
                    </div>
                  ))
                ) : (
                  <p>No decisions recorded for this question yet.</p>
                )}
              </section>
              <section className="decision-panel">
                <label className="field">
                  <span>
                    Reviewer feedback{' '}
                    <small>Required for changes or rejection</small>
                  </span>
                  <textarea
                    id="reviewer-feedback"
                    value={feedback}
                    onChange={(event) => {
                      setFeedback(event.target.value);
                      if (event.target.value.trim()) setFeedbackError('');
                    }}
                    rows={3}
                    maxLength={10000}
                    aria-invalid={Boolean(feedbackError)}
                    aria-describedby={feedbackError ? 'reviewer-feedback-error' : undefined}
                    placeholder="Give the author specific, actionable feedback."
                  />
                  {feedbackError && (
                    <small id="reviewer-feedback-error" className="field-error" role="alert">
                      {feedbackError}
                    </small>
                  )}
                </label>
                <div className="decision-actions">
                  <button
                    type="button"
                    className="secondary-action"
                    disabled={busy}
                    aria-busy={busy}
                    onClick={() => void decide('REQUEST_CHANGES')}
                  >
                    <MessageSquareText size={17} />{' '}
                    {busy ? 'Saving…' : 'Request changes'}
                  </button>
                  <button
                    type="button"
                    className="reject-action"
                    disabled={busy}
                    aria-busy={busy}
                    onClick={() => void decide('REJECT')}
                  >
                    {busy ? 'Saving…' : 'Reject'}
                  </button>
                  <button
                    type="button"
                    className="submit-button"
                    disabled={busy}
                    aria-busy={busy}
                    onClick={() => void decide('APPROVE')}
                  >
                    {busy
                      ? 'Saving…'
                      : selected.status === 'PENDING_ADMIN'
                        ? 'Approve and publish'
                        : 'Approve for admin'}{' '}
                    <ArrowRight size={17} />
                  </button>
                </div>
                {selected.status === 'PENDING_ADMIN' && (
                  <p className="field-hint">
                    Final approval publishes this revision to the master bank
                    and queues its configured Google Sheets export.
                  </p>
                )}
              </section>
            </section>
          ) : (
            <section className="review-detail empty-state">
              <ShieldCheck size={30} />
              <strong>Select a question to review</strong>
              <p>
                Choose an item in the queue to see its candidate preview and
                private review details.
              </p>
            </section>
          )}
        </div>
      </div>
    </PortalLayout>
  );
}
