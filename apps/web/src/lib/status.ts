export type StatusTone =
  'neutral' | 'waiting' | 'attention' | 'success' | 'danger';

const LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  PENDING_LEAD: 'Waiting for lead',
  PENDING_ADMIN: 'Waiting for admin',
  CHANGES_REQUESTED_LEAD: 'Changes requested by lead',
  CHANGES_REQUESTED_ADMIN: 'Changes requested by admin',
  REJECTED_LEAD: 'Rejected by lead',
  REJECTED_ADMIN: 'Rejected by admin',
  APPROVED: 'Approved',
};

export function humanize(value: string) {
  const words = value.replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function statusLabel(status?: string | null) {
  if (!status) return 'Draft';
  return LABELS[status] ?? humanize(status);
}

export function statusTone(status?: string | null): StatusTone {
  if (!status) return 'neutral';
  if (status.startsWith('CHANGES_REQUESTED')) return 'attention';
  if (status.startsWith('REJECTED') || status === 'FAILED') return 'danger';
  if (['APPROVED', 'ENABLED', 'SUCCEEDED', 'COMPLETED'].includes(status))
    return 'success';
  if (status.startsWith('PENDING') || status === 'SUBMITTED') return 'waiting';
  return 'neutral';
}
