import { statusLabel, statusTone } from '../lib/status';

export function StatusChip({ status }: { status: string | null | undefined }) {
  return (
    <span className={`status-chip ${statusTone(status)}`}>
      {statusLabel(status)}
    </span>
  );
}
