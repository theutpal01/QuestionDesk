import {
  CalendarClock,
  ClipboardList,
  History,
  LayoutGrid,
  Link2,
  Table2,
  Target,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';

export type AdminTab =
  | 'overview'
  | 'allowlist'
  | 'people'
  | 'rounds'
  | 'taxonomy'
  | 'policies'
  | 'sheets'
  | 'recruitment'
  | 'audit';

/** The admin console's sections, for its own menu and for the quick jump. */
export const ADMIN_SECTIONS: ReadonlyArray<{
  label: string;
  tabs: ReadonlyArray<{ id: AdminTab; label: string; icon: LucideIcon }>;
}> = [
  {
    label: 'Activity',
    tabs: [
      { id: 'overview', label: 'Overview', icon: ClipboardList },
      { id: 'audit', label: 'Audit history', icon: History },
    ],
  },
  {
    label: 'People',
    tabs: [
      { id: 'people', label: 'People & roles', icon: Users },
      { id: 'allowlist', label: 'Sign-in allowlist', icon: UserPlus },
    ],
  },
  {
    label: 'Questions',
    tabs: [
      { id: 'rounds', label: 'Round setup', icon: CalendarClock },
      { id: 'taxonomy', label: 'Domains & subdomains', icon: LayoutGrid },
      { id: 'policies', label: 'Contribution rules', icon: Target },
    ],
  },
  {
    label: 'Publishing',
    tabs: [
      { id: 'sheets', label: 'Google Sheets', icon: Table2 },
      { id: 'recruitment', label: 'Recruitment API', icon: Link2 },
    ],
  },
];
