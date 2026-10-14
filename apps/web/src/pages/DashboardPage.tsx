import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpenCheck,
  Clock3,
  FilePlus2,
  ShieldCheck,
} from 'lucide-react';
import {
  PortalLayout,
  PortalLoading,
  usePortalSession,
} from '../components/PortalLayout';
import { useToastMessage } from '../components/ToastNotifications';

type DashboardData = {
  metrics: {
    total: number;
    drafts: number;
    changesRequested: number;
    submitted: number;
  };
  recentQuestions: Array<{
    id: string;
    title: string;
    status: string;
    round: 'R0' | 'R1';
    subdomain: string | null;
    updatedAt: string;
  }>;
  reviewQueueCount: number;
};
type Policy = {
  round: 'R0' | 'R1';
  round_enabled: boolean;
  round_open_at: string | null;
  round_close_at: string | null;
  round_timezone: string;
  scope_type: string;
  domain_slug: string | null;
  subdomain_slug: string | null;
  submitted_count: number;
  min_count: number;
  recommended_count: number | null;
  opens_at: string | null;
  deadline: string | null;
  late_submission_rule: 'CLOSE' | 'WARN' | 'ADMIN_EXCEPTION';
  revision_after_deadline_rule: 'ALLOW' | 'ADMIN_EXCEPTION';
  timezone: string;
};

function policyWindowState(policy: Policy, now: number) {
  const starts = [
    policy.opens_at && {
      at: policy.opens_at,
      timezone: policy.timezone,
      source: 'Contribution policy',
    },
    policy.round_open_at && {
      at: policy.round_open_at,
      timezone: policy.round_timezone,
      source: 'Round schedule',
    },
  ].filter(
    (item): item is { at: string; timezone: string; source: string } =>
      Boolean(item),
  );
  const effectiveStart = starts.sort(
    (left, right) => Date.parse(right.at) - Date.parse(left.at),
  )[0];

  if (!policy.round_enabled)
    return {
      label: 'Closed',
      explanation: 'This round is disabled.',
      opensAt: effectiveStart,
    };
  if (policy.round_close_at && Date.parse(policy.round_close_at) <= now)
    return {
      label: 'Closed',
      explanation: 'The round-wide submission schedule has ended.',
      opensAt: effectiveStart,
    };
  if (effectiveStart && Date.parse(effectiveStart.at) > now)
    return {
      label: 'Not open yet',
      explanation: 'The submission window has not opened.',
      opensAt: effectiveStart,
    };
  if (policy.deadline && Date.parse(policy.deadline) <= now) {
    const lateState = {
      CLOSE: {
        label: 'Closed',
        explanation: 'The contribution policy deadline has passed.',
      },
      WARN: {
        label: 'Open late',
        explanation: 'Late submissions are allowed with a warning.',
      },
      ADMIN_EXCEPTION: {
        label: 'Exception required',
        explanation: 'A late submission needs an administrator exception.',
      },
    }[policy.late_submission_rule];
    return { ...lateState, opensAt: effectiveStart };
  }
  return {
    label: 'Open',
    explanation: 'Submissions are open.',
    opensAt: effectiveStart,
  };
}

export function DashboardPage() {
  const { session, loading, message } = usePortalSession();
  const [data, setData] = useState<DashboardData | null>(null);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const [error, setError] = useState('');
  useToastMessage(error, () => setError(''), 'error');
  const [loadingData, setLoadingData] = useState(true);

  useEffect(() => {
    if (!session) return;
    void Promise.all([
      fetch('/api/v1/dashboard/me', { credentials: 'include' }),
      fetch('/api/v1/questions/policies/me', { credentials: 'include' }),
    ])
      .then(async ([dashboardResponse, policyResponse]) => {
        const dashboard = (await dashboardResponse.json()) as {
          data?: DashboardData;
          error?: { message?: string };
        };
        const policyResult = (await policyResponse.json()) as {
          data?: Policy[];
        };
        if (!dashboardResponse.ok || !dashboard.data)
          throw new Error(
            dashboard.error?.message ??
              'Your workspace summary could not be loaded.',
          );
        if (!policyResponse.ok || !policyResult.data)
          throw new Error('Contribution progress could not be loaded.');
        setData(dashboard.data);
        setPolicies(policyResult.data);
      })
      .catch((caught) =>
        setError(
          caught instanceof Error
            ? caught.message
            : 'Your workspace summary could not be loaded.',
        ),
      )
      .finally(() => setLoadingData(false));
  }, [session]);

  useEffect(() => {
    const nextTransition = policies
      .flatMap((policy) => [
        policy.opens_at,
        policy.deadline,
        policy.round_open_at,
        policy.round_close_at,
      ])
      .map((at) => (at ? Date.parse(at) : null))
      .filter((at): at is number => at !== null && at > currentTime)
      .sort((left, right) => left - right)[0];
    if (nextTransition === undefined) return;
    const timer = window.setTimeout(
      () => setCurrentTime(Date.now()),
      Math.min(nextTransition - currentTime, 2_147_483_647),
    );
    return () => window.clearTimeout(timer);
  }, [currentTime, policies]);

  if (loading || !session)
    return <PortalLoading loading={loading} message={message} />;
  const isReviewer = session.roles.some(
    (role) =>
      role.role === 'DOMAIN_LEAD' ||
      role.role === 'ADMIN' ||
      role.role === 'COMMUNITY_LEAD',
  );
  const metrics = data?.metrics;
  const number = (value: number | undefined) => value ?? 0;
  const statusLabel = (status: string) =>
    status === 'SUBMITTED' ? 'Submitted' : status.replaceAll('_', ' ');

  return (
    <PortalLayout session={session} active="dashboard" title="My workspace">
      <div className="content-wrap portal-content">
        <div className="page-heading">
          <div>
            <h1>My workspace</h1>
            <p className="page-subtitle">
              Your question progress, review activity, and next steps.
            </p>
          </div>
          <a className="submit-button" href="/questions/new">
            <FilePlus2 size={18} /> Write a question
          </a>
        </div>
        <section
          className="dashboard-metrics"
          aria-label="Your question totals"
        >
          <article>
            <span>Questions</span>
            <strong>{number(metrics?.total)}</strong>
            <small>{number(metrics?.drafts)} drafts</small>
          </article>
          <article>
            <span>Submitted</span>
            <strong>{number(metrics?.submitted)}</strong>
            <small>Current revisions sent for review</small>
          </article>
          <article>
            <span>Changes requested</span>
            <strong>{number(metrics?.changesRequested)}</strong>
            <small>Revisions that need your attention</small>
          </article>
        </section>
        {isReviewer && (
          <a className="dashboard-review-card" href="/reviews">
            <span className="dashboard-review-icon">
              <ShieldCheck size={22} />
            </span>
            <span>
              <strong>Review queue</strong>
              <small>Questions assigned to you and ready for review</small>
            </span>
            <b>{number(data?.reviewQueueCount)}</b>
            <ArrowRight size={18} />
          </a>
        )}
        <section className="dashboard-section">
          <div className="section-heading">
            <div>
              <h2>Contribution progress</h2>
              <p>Submission totals and the effective window for each policy.</p>
            </div>
          </div>
          {loadingData ? (
            <div className="dashboard-empty">
              Loading your contribution progress…
            </div>
          ) : policies.length ? (
            <div className="dashboard-policy-grid">
              {policies.map((policy, index) => {
                const windowState = policyWindowState(policy, currentTime);
                const progress = Math.min(
                  policy.min_count > 0
                    ? (policy.submitted_count / policy.min_count) * 100
                    : 0,
                  100,
                );
                return (
                  <article
                    key={`${policy.round}-${policy.scope_type}-${policy.domain_slug ?? policy.subdomain_slug ?? index}`}
                    className="dashboard-policy"
                  >
                    <div className="dashboard-policy-top">
                      <strong>
                        {policy.round === 'R0' ? 'Round 0' : 'Round 1'}
                      </strong>
                      <span>
                        {policy.subdomain_slug ??
                          policy.domain_slug ??
                          policy.scope_type.toLowerCase()}
                      </span>
                    </div>
                    <p className="dashboard-window-state">
                      <strong>{windowState.label}.</strong>{' '}
                      {windowState.explanation}
                    </p>
                    {windowState.opensAt &&
                      Date.parse(windowState.opensAt.at) > currentTime && (
                        <p>
                          {windowState.opensAt.source} opens{' '}
                          {new Date(windowState.opensAt.at).toLocaleString(
                            undefined,
                            { timeZone: windowState.opensAt.timezone },
                          )}{' '}
                          ({windowState.opensAt.timezone})
                        </p>
                      )}
                    <div
                      className="progress-track"
                      role="progressbar"
                      aria-label={`Contribution progress toward the ${policy.min_count} question minimum`}
                      aria-valuemin={0}
                      aria-valuemax={policy.min_count}
                      aria-valuenow={Math.min(
                        policy.submitted_count,
                        policy.min_count,
                      )}
                    >
                      <span style={{ width: `${progress}%` }} />
                    </div>
                    <p>
                      {policy.submitted_count} of {policy.min_count} minimum
                      questions submitted
                      {policy.recommended_count !== null &&
                        ` · ${policy.recommended_count} recommended`}
                    </p>
                    {policy.round_close_at && (
                      <small className="dashboard-deadline">
                        <Clock3 size={14} /> Round closes{' '}
                        {new Date(policy.round_close_at).toLocaleString(
                          undefined,
                          { timeZone: policy.round_timezone },
                        )}{' '}
                        · {policy.round_timezone}
                      </small>
                    )}
                    {policy.deadline && (
                      <small className="dashboard-deadline">
                        <Clock3 size={14} /> Policy deadline{' '}
                        {new Date(policy.deadline).toLocaleString(undefined, {
                          timeZone: policy.timezone,
                        })}{' '}
                        · {policy.timezone} · late rule:{' '}
                        {policy.late_submission_rule.toLowerCase().replaceAll('_', ' ')}
                        {' '}· after-deadline revisions:{' '}
                        {policy.revision_after_deadline_rule.toLowerCase().replaceAll('_', ' ')}
                      </small>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="dashboard-empty">
              <strong>
                No contribution policy is active for your questions.
              </strong>
              <span>
                Progress will appear here when an administrator configures a
                policy.
              </span>
            </div>
          )}
        </section>
        <section className="dashboard-section">
          <div className="section-heading">
            <div>
              <h2>Recent questions</h2>
              <p>Only your own submissions are shown here.</p>
            </div>
            <a className="text-action" href="/bank">
              {isReviewer ? 'View question bank' : 'View your questions'}{' '}
              <ArrowRight size={15} />
            </a>
          </div>
          {loadingData ? (
            <div className="dashboard-empty">
              Loading your recent questions…
            </div>
          ) : data?.recentQuestions.length ? (
            <div className="dashboard-question-list">
              {data.recentQuestions.map((question) => (
                <a
                  className="dashboard-question"
                  href={`/questions/${question.id}`}
                  key={question.id}
                >
                  <span className="dashboard-question-icon">
                    <BookOpenCheck size={18} />
                  </span>
                  <span className="dashboard-question-copy">
                    <strong>{question.title}</strong>
                    <small>
                      {question.round}
                      {question.subdomain ? ` · ${question.subdomain}` : ''} ·
                      Updated{' '}
                      {new Date(question.updatedAt).toLocaleDateString()}
                    </small>
                  </span>
                  <span
                    className={`status-chip ${question.status.toLowerCase()}`}
                  >
                    {statusLabel(question.status)}
                  </span>
                  <ArrowRight size={17} />
                </a>
              ))}
            </div>
          ) : (
            <div className="dashboard-empty">
              <strong>No questions yet</strong>
              <span>Start a draft and it will appear in your workspace.</span>
              <a href="/questions/new">
                Create your first question <ArrowRight size={15} />
              </a>
            </div>
          )}
        </section>
      </div>
    </PortalLayout>
  );
}
