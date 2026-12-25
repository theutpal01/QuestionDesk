import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, FilePlus2 } from 'lucide-react';
import {
  PortalLayout,
  PortalLoading,
  usePortalSession,
} from '../components/PortalLayout';
import { ListSkeleton } from '../components/Feedback';
import { Button } from '../components/Button';
import { StatusChip } from '../components/StatusChip';
import {
  formatPolicyDate,
  policyDue,
  policyWindow,
  timeLeft,
  type ContributionPolicy,
} from '../lib/policy';
import { unsentTitle } from '../lib/unsent-list';
import { setWorkCounts } from '../lib/work-counts';
import { newQuestionHref } from '../lib/workflow';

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
export function DashboardPage() {
  const { session, loading, message } = usePortalSession();
  const [data, setData] = useState<DashboardData | null>(null);
  const [policies, setPolicies] = useState<ContributionPolicy[]>([]);
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const [error, setError] = useState('');
  const [loadingData, setLoadingData] = useState(true);

  const load = useCallback(async () => {
    setLoadingData(true);
    setError('');
    try {
      const [dashboardResponse, policyResponse] = await Promise.all([
        fetch('/api/v1/dashboard/me', { credentials: 'include' }),
        fetch('/api/v1/questions/policies/me', { credentials: 'include' }),
      ]);
      const dashboard = (await dashboardResponse.json()) as {
        data?: DashboardData;
      };
      const policyResult = (await policyResponse.json()) as {
        data?: ContributionPolicy[];
      };
      if (
        !dashboardResponse.ok ||
        !policyResponse.ok ||
        !dashboard.data ||
        !policyResult.data
      )
        throw new Error('unavailable');
      setData(dashboard.data);
      setWorkCounts({
        toReview: dashboard.data.reviewQueueCount,
        toFix: dashboard.data.metrics.changesRequested,
      });
      setPolicies(policyResult.data);
    } catch {
      setError('Your workspace could not be loaded.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (session) void load();
  }, [session, load]);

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
  const isReviewer = session.roles.some((role) => role.role !== 'MEMBER');
  const recent = data?.recentQuestions ?? [];
  const toUpdate = recent.filter((question) =>
    question.status.startsWith('CHANGES_REQUESTED'),
  );
  const drafts = recent.filter((question) => question.status === 'DRAFT');
  const reviewCount = isReviewer ? (data?.reviewQueueCount ?? 0) : 0;
  const hiddenUpdates = (data?.metrics.changesRequested ?? 0) - toUpdate.length;
  const hiddenDrafts = (data?.metrics.drafts ?? 0) - drafts.length;
  const unsent = unsentTitle(window.localStorage, session.user.id);
  const nextUp = [
    ...toUpdate.map((question) => ({
      key: question.id,
      href: `/questions/${question.id}`,
      title: question.title,
      detail: 'A reviewer asked for changes',
      action: 'Update',
    })),
    ...(hiddenUpdates > 0
      ? [
          {
            key: 'updates',
            href: '/bank?status=CHANGES_REQUESTED',
            title: `${hiddenUpdates} more with changes requested`,
            detail: 'Older questions sent back to you',
            action: 'Open',
          },
        ]
      : []),
    ...(reviewCount > 0
      ? [
          {
            key: 'reviews',
            href: '/reviews',
            title: `${reviewCount} ${reviewCount === 1 ? 'question' : 'questions'} to review`,
            detail: 'Oldest first',
            action: 'Review',
          },
        ]
      : []),
    ...(unsent
      ? [
          {
            key: 'unsent',
            href: '/questions/new',
            title: unsent,
            detail: 'Unfinished, kept only on this device',
            action: 'Finish',
          },
        ]
      : []),
    ...drafts.map((question) => ({
      key: question.id,
      href: `/questions/${question.id}`,
      title: question.title,
      detail: 'Draft, not submitted yet',
      action: 'Finish',
    })),
    ...(hiddenDrafts > 0
      ? [
          {
            key: 'drafts',
            href: '/bank?status=DRAFT',
            title: `${hiddenDrafts} more ${hiddenDrafts === 1 ? 'draft' : 'drafts'}`,
            detail: 'Older drafts',
            action: 'Open',
          },
        ]
      : []),
  ];

  return (
    <PortalLayout session={session} active="dashboard" title="My workspace">
      <div className="content-wrap dashboard-page">
        <div className="page-heading">
          <h1>My workspace</h1>
          <a className="submit-button" href="/questions/new">
            <FilePlus2 size={18} aria-hidden="true" /> Write a question
          </a>
        </div>
        {!data ? (
          loadingData ? (
            <ListSkeleton label="Loading your workspace" />
          ) : (
            <div className="empty-state" role="alert">
              <strong>{error}</strong>
              <p>Check your connection, then try again.</p>
              <Button variant="secondary" onClick={() => void load()}>
                Try again
              </Button>
            </div>
          )
        ) : (
          <div className="dashboard-columns">
            <section aria-labelledby="next-up-title">
              <h2 id="next-up-title">Next up</h2>
              {nextUp.length ? (
                <ul className="row-list next-up">
                  {nextUp.map((item) => (
                    <li key={item.key}>
                      <a className="row-link" href={item.href}>
                        <span className="row-copy">
                          <strong>{item.title}</strong>
                          <small>{item.detail}</small>
                        </span>
                        <span className="row-action">
                          {item.action}
                          <ChevronRight size={16} aria-hidden="true" />
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="empty-state">
                  <strong>
                    {data.metrics.total
                      ? 'You’re up to date'
                      : 'Write your first question'}
                  </strong>
                  <p>
                    {data.metrics.total
                      ? 'Nothing is waiting on you.'
                      : 'You’ll see it as a candidate will while you type.'}
                  </p>
                  <a className="secondary-action" href="/questions/new">
                    Write a question
                  </a>
                </div>
              )}

              {recent.length > 0 && (
                <>
                  <div className="section-heading">
                    <h2>Your recent questions</h2>
                    <a className="text-action" href="/bank">
                      See all {data.metrics.total}
                    </a>
                  </div>
                  <ul className="row-list">
                    {recent.map((question) => (
                      <li key={question.id}>
                        <a
                          className="row-link"
                          href={`/questions/${question.id}`}
                        >
                          <span className="row-copy">
                            <strong>{question.title}</strong>
                            <small>
                              {question.round === 'R0' ? 'Round 0' : 'Round 1'}
                              {question.subdomain
                                ? `, ${question.subdomain}`
                                : ''}
                              , updated{' '}
                              {new Date(question.updatedAt).toLocaleDateString(
                                undefined,
                                { month: 'short', day: 'numeric' },
                              )}
                            </small>
                          </span>
                          <StatusChip status={question.status} />
                        </a>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            <section aria-labelledby="progress-title">
              <h2 id="progress-title">Your target</h2>
              {policies.length ? (
                policies.map((policy, index) => {
                  const state = policyWindow(policy, currentTime);
                  const due = policyDue(policy);
                  const dueIn = due && timeLeft(due.at, currentTime);
                  const remaining = Math.max(
                    policy.min_count - policy.submitted_count,
                    0,
                  );
                  const scope = policy.subdomain_slug ?? policy.domain_slug;
                  return (
                    <article
                      className="policy"
                      key={`${policy.round}-${policy.scope_type}-${scope ?? index}`}
                    >
                      <div className="policy-top">
                        <h3>
                          {policy.round === 'R0' ? 'Round 0' : 'Round 1'}
                          {scope ? `, ${scope}` : ''}
                        </h3>
                        <span>
                          {policy.submitted_count} of {policy.min_count}
                        </span>
                      </div>
                      <div
                        className="progress-track"
                        role="progressbar"
                        aria-label={`${policy.submitted_count} of ${policy.min_count} questions`}
                        aria-valuemin={0}
                        aria-valuemax={Math.max(policy.min_count, 1)}
                        aria-valuenow={Math.min(
                          policy.submitted_count,
                          policy.min_count,
                        )}
                      >
                        <span
                          style={{
                            width: `${policy.min_count > 0 ? Math.min((policy.submitted_count / policy.min_count) * 100, 100) : 100}%`,
                          }}
                        />
                      </div>
                      <p>
                        {remaining > 0
                          ? `${remaining} more to reach the minimum.`
                          : 'Minimum reached.'}
                        {policy.recommended_count !== null &&
                          policy.recommended_count > policy.submitted_count &&
                          ` ${policy.recommended_count} is recommended.`}
                      </p>
                      <p>
                        {state.label === 'Open'
                          ? due && dueIn
                            ? `Due ${formatPolicyDate(due.at, due.timezone)}, ${dueIn}. ${
                                due.at !== policy.deadline ||
                                policy.late_submission_rule === 'CLOSE'
                                  ? 'Submissions close then.'
                                  : policy.late_submission_rule === 'WARN'
                                    ? 'Late submissions are accepted.'
                                    : 'After that you need an administrator’s approval.'
                              }`
                            : 'No deadline.'
                          : state.explanation}
                        {state.opensAt &&
                          ` They open ${formatPolicyDate(state.opensAt.at, state.opensAt.timezone)}.`}
                      </p>
                      {policy.deadline &&
                        policy.revision_after_deadline_rule ===
                          'ADMIN_EXCEPTION' && (
                          <p>
                            Changes after the deadline need an administrator’s
                            approval.
                          </p>
                        )}
                      {state.acceptsSubmissions && remaining > 0 && (
                        <a
                          className="text-action"
                          href={newQuestionHref({
                            round: policy.round,
                            domain: policy.domain_slug,
                            subdomain: policy.subdomain_slug,
                          })}
                        >
                          Write one for this target
                        </a>
                      )}
                    </article>
                  );
                })
              ) : (
                <p className="field-hint">
                  No target is set for you yet. An administrator sets these.
                </p>
              )}
            </section>
          </div>
        )}
      </div>
    </PortalLayout>
  );
}
