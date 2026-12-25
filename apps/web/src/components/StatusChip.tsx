import { Badge } from '@/components/ui/badge';
import { statusLabel, statusTone } from '../lib/status';

export function StatusChip({ status }: { status: string | null | undefined }) {
  return <Badge variant={statusTone(status)}>{statusLabel(status)}</Badge>;
}

/** Whether an account, rule, domain or integration is switched on. */
export function EnabledBadge({
  enabled,
  offLabel = 'Disabled',
}: {
  enabled: boolean;
  offLabel?: string;
}) {
  return (
    <Badge variant={enabled ? 'success' : 'neutral'}>
      {enabled ? 'Enabled' : offLabel}
    </Badge>
  );
}
