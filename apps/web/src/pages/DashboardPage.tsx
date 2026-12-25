import { useCallback, useEffect, useState } from 'react';
import {
  ChevronRight,
  FilePlus2,
  MessageSquareWarning,
  PencilLine,
  ShieldCheck,
} from 'lucide-react';
import {
  PortalLayout,
  PortalLoading,
  usePortalSession,
} from '../components/PortalLayout';
import { EmptyState, ListSkeleton } from '../components/Feedback';
import { Progress } from '@/components/ui/progress';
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
import { Button, ButtonLink } from '../components/Button';
import { AttentionCard } from '../components/AdminParts';
import { LinkItem, LinkList } from '../components/ListItem';
import { cn } from '@/lib/utils';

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
  const unsent = unsentTitle(window.localStorage, session.user.id);
  const nextUp = [
    ...toUpdate.map((question) => ({
      key: question.id,
      href: `/questions/${question.id}`,
      title: question.title,
      detail: 'A reviewer asked for changes',
      action: 'Update',
    })),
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
  ];

  return (
    <PortalLayout session={session} active="dashboard" title="My workspace">
      <div className="content-wrap dashboard-page">
        <div className="page-heading">
          <h1>My workspace</h1>
          <ButtonLink variant="primary" href="/questions/new">
            <FilePlus2 size={18} aria-hidden="true" /> Write a question
          </ButtonLink>
        </div>
        {!data ? (
          loadingData ? (
            <ListSkeleton label="Loading your workspace" />
          ) : (
            <EmptyState
              role="alert"
              title={error}
              action={
                <Button variant="secondary" onClick={() => void load()}>
                  Try again
                </Button>
              }
            >
              Check your connection, then try again.
            </EmptyState>
          )
        ) : (
          <>
            <div
              className={cn(
                'mb-9 grid gap-3',
                isReviewer ? 'sm:grid-cols-3' : 'sm:grid-cols-2',
              )}
            >
              <AttentionCard
                icon={MessageSquareWarning}
                count={data.metrics.changesRequested}
                label="Changes requested"
                detail="Sent back to you"
                clear="Nothing was sent back"
                action="See them"
                href="/bank?status=CHANGES_REQUESTED"
              />
              {isReviewer && (
                <AttentionCard
                  icon={ShieldCheck}
                  count={reviewCount}
                  label="To review"
                  detail="Oldest first"
                  clear="Your queue is empty"
                  action="Review"
                  href="/reviews"
                />
              )}
              <AttentionCard
                icon={PencilLine}
                count={data.metrics.drafts}
                label="Drafts"
                detail="Not submitted yet"
                clear="No unfinished drafts"
                action="See them"
                href="/bank?status=DRAFT"
              />
            </div>
            <div className="dashboard-columns">
              <section aria-labelledby="next-up-title">
                <h2 id="next-up-title">Next up</h2>
                {nextUp.length ? (
                  <LinkList>
                    {nextUp.map((item) => (
                      <LinkItem
                        key={item.key}
                        href={item.href}
                        title={item.title}
                        detail={item.detail}
                      >
                        <span className="flex shrink-0 items-center gap-1 text-[15px] font-medium whitespace-nowrap text-primary-strong">
                          {item.action}
                          <ChevronRight size={16} aria-hidden="true" />
                        </span>
                      </LinkItem>
                    ))}
                  </LinkList>
                ) : (
                  <EmptyState
                    title={
                      reviewCount
                        ? 'Your own questions are up to date'
                        : data.metrics.total
                          ? 'You’re up to date'
                          : 'Write your first question'
                    }
                    action={
                      reviewCount ? (
                        <ButtonLink href="/reviews">
                          Open the review queue
                        </ButtonLink>
                      ) : (
                        <ButtonLink href="/questions/new">
                          Write a question
                        </ButtonLink>
                      )
                    }
                  >
                    {reviewCount
                      ? 'Questions from other people are waiting for your review.'
                      : data.metrics.total
                        ? 'Nothing is waiting on you.'
                        : 'You’ll see it as a candidate will while you type.'}
                  </EmptyState>
                )}

                {recent.length > 0 && (
                  <>
                    <div className="section-heading">
                      <h2>Your recent questions</h2>
                      <a className="text-action" href="/bank">
                        See all {data.metrics.total}
                      </a>
                    </div>
                    <LinkList>
                      {recent.map((question) => (
                        <LinkItem
                          key={question.id}
                          href={`/questions/${question.id}`}
                          title={question.title}
                          detail={`${question.round === 'R0' ? 'Round 0' : 'Round 1'}${question.subdomain ? `, ${question.subdomain}` : ''}, updated ${new Date(question.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}
                        >
                          <StatusChip status={question.status} />
                        </LinkItem>
                      ))}
                    </LinkList>
                  </>
                )}
              </section>

              <section aria-labelledby="progress-title">
                <h2 id="progress-title">Your target</h2>
                {policies.length ? (
                  <div className="mt-3 grid gap-3">
                    {policies.map((policy, index) => {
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
                          className="grid gap-2 rounded-xl border bg-card p-4 text-[15px]"
                          key={`${policy.round}-${policy.scope_type}-${scope ?? index}`}
                        >
                          <div className="flex justify-between gap-3">
                            <h3>
                              {policy.round === 'R0' ? 'Round 0' : 'Round 1'}
                              {scope ? `, ${scope}` : ''}
                            </h3>
                            <span>
                              {policy.submitted_count} of {policy.min_count}
                            </span>
                          </div>
                          <Progress
                            aria-label={`${policy.submitted_count} of ${policy.min_count} questions`}
                            value={
                              policy.min_count > 0
                                ? Math.min(
                                    (policy.submitted_count /
                                      policy.min_count) *
                                      100,
                                    100,
                                  )
                                : 100
                            }
                          />
                          <p>
                            {remaining > 0
                              ? `${remaining} more to reach the minimum.`
                              : 'Minimum reached.'}
                            {policy.recommended_count !== null &&
                              policy.recommended_count >
                                policy.submitted_count &&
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
                                Changes after the deadline need an
                                administrator’s approval.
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
                    })}
                  </div>
                ) : (
                  <EmptyState
                    title="No target yet"
                    className="mt-3 border border-solid"
                  >
                    An administrator sets these.
                  </EmptyState>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </PortalLayout>
  );
}
