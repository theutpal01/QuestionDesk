import { Badge } from '@/components/ui/badge';
import { roundState, type RoundState } from '@/lib/admin-overview';
import type { StatusTone } from '@/lib/status';
import { dateTime, type RoundSetting } from './admin-data';

const ROUND_LOOK: Record<
  RoundState,
  { label: string; tone: StatusTone; date: string; noDate: string }
> = {
  off: {
    label: 'Switched off',
    tone: 'neutral',
    date: 'Opening date set to',
    noDate: 'No opening date',
  },
  upcoming: {
    label: 'Not open yet',
    tone: 'waiting',
    date: 'Opens',
    noDate: '',
  },
  open: {
    label: 'Open',
    tone: 'success',
    date: 'Closes',
    noDate: 'No closing date',
  },
  closed: { label: 'Closed', tone: 'neutral', date: 'Closed', noDate: '' },
};

type Round = Pick<
  RoundSetting,
  'enabled' | 'open_at' | 'close_at' | 'timezone'
>;

export function RoundBadge({ round }: { round: Round }) {
  const look = ROUND_LOOK[roundState(round, new Date()).state];
  return <Badge variant={look.tone}>{look.label}</Badge>;
}

/** The date that matters now, such as "Closes 4 Jan 2027, 18:00 (Asia/Kolkata)". */
export function roundDates(round: Round) {
  const { state, date } = roundState(round, new Date());
  const look = ROUND_LOOK[state];
  return date
    ? `${look.date} ${dateTime(date, round.timezone)} (${round.timezone})`
    : look.noDate;
}
