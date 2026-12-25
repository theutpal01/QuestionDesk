export type ContributionPolicy = {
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
type PolicyDates = Pick<
  ContributionPolicy,
  | 'round_enabled'
  | 'round_open_at'
  | 'round_close_at'
  | 'round_timezone'
  | 'opens_at'
  | 'deadline'
  | 'late_submission_rule'
  | 'timezone'
>;
export type PolicyWindow = {
  label: 'Open' | 'Open late' | 'Closed' | 'Not open yet' | 'Needs exception';
  explanation: string;
  acceptsSubmissions: boolean;
  opensAt?: { at: string; timezone: string };
};

export function policyWindow(policy: PolicyDates, now: number): PolicyWindow {
  const opensAt = [
    policy.opens_at && { at: policy.opens_at, timezone: policy.timezone },
    policy.round_open_at && {
      at: policy.round_open_at,
      timezone: policy.round_timezone,
    },
  ]
    .filter((item): item is { at: string; timezone: string } => Boolean(item))
    .sort((left, right) => Date.parse(right.at) - Date.parse(left.at))[0];

  if (!policy.round_enabled)
    return {
      label: 'Closed',
      explanation: 'This round is turned off.',
      acceptsSubmissions: false,
    };
  if (policy.round_close_at && Date.parse(policy.round_close_at) <= now)
    return {
      label: 'Closed',
      explanation: 'This round has ended.',
      acceptsSubmissions: false,
    };
  if (opensAt && Date.parse(opensAt.at) > now)
    return {
      label: 'Not open yet',
      explanation: 'Submissions have not opened.',
      acceptsSubmissions: false,
      opensAt,
    };
  if (policy.deadline && Date.parse(policy.deadline) <= now) {
    if (policy.late_submission_rule === 'WARN')
      return {
        label: 'Open late',
        explanation: 'The deadline has passed. Late submissions are accepted.',
        acceptsSubmissions: true,
      };
    if (policy.late_submission_rule === 'ADMIN_EXCEPTION')
      return {
        label: 'Needs exception',
        explanation: 'The deadline has passed. Ask an administrator to submit.',
        acceptsSubmissions: false,
      };
    return {
      label: 'Closed',
      explanation: 'The deadline has passed.',
      acceptsSubmissions: false,
    };
  }
  return {
    label: 'Open',
    explanation: 'Submissions are open.',
    acceptsSubmissions: true,
  };
}

/** The first date that ends normal submissions: the deadline or the round close. */
export function policyDue(policy: PolicyDates) {
  return [
    policy.deadline && { at: policy.deadline, timezone: policy.timezone },
    policy.round_close_at && {
      at: policy.round_close_at,
      timezone: policy.round_timezone,
    },
  ]
    .filter((item): item is { at: string; timezone: string } => Boolean(item))
    .sort((left, right) => Date.parse(left.at) - Date.parse(right.at))[0];
}

export function timeLeft(at: string, now: number): string | null {
  const minutes = Math.floor((Date.parse(at) - now) / 60_000);
  if (minutes < 0) return null;
  const unit = (value: number, name: string) =>
    `${value} ${name}${value === 1 ? '' : 's'} left`;
  if (minutes >= 1440) return unit(Math.floor(minutes / 1440), 'day');
  if (minutes >= 60) return unit(Math.floor(minutes / 60), 'hour');
  return unit(Math.max(minutes, 1), 'minute');
}

export function formatPolicyDate(value: string, timezone: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone,
      timeZoneName: 'short',
    }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString();
  }
}
