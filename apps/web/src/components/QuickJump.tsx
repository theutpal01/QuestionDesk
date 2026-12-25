import { useEffect, useState, type ReactNode } from 'react';
import { FolderTree, UserRound, type LucideIcon } from 'lucide-react';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { ADMIN_SECTIONS } from '../lib/admin-sections';
import { navigate } from '../lib/navigation';

type Destination = {
  href: string;
  label: string;
  detail?: string;
  icon: LucideIcon;
};
type Directory = { people: Destination[]; domains: Destination[] };
const MOST_MATCHES = 8;

async function read<T>(path: string): Promise<T> {
  const response = await fetch(`/api/v1/admin${path}`, {
    credentials: 'include',
  });
  if (!response.ok) throw new Error('The list could not be loaded.');
  return ((await response.json()) as { data: T }).data;
}

async function loadDirectory(): Promise<Directory> {
  const [people, taxonomy] = await Promise.all([
    read<Array<{ id: string; email: string; display_name: string }>>('/users'),
    read<Array<{ domain_id: string; domain_name: string }>>('/taxonomy'),
  ]);
  return {
    people: people.map((person) => ({
      href: `/admin?tab=people&person=${person.id}`,
      label: person.display_name || person.email,
      detail: person.email,
      icon: UserRound,
    })),
    domains: [
      ...new Map(
        taxonomy.map((row) => [row.domain_id, row.domain_name]),
      ).values(),
    ].map((name) => ({
      href: '/admin?tab=taxonomy',
      label: name,
      detail: 'Domain',
      icon: FolderTree,
    })),
  };
}

/** Finds a page, and for admins a section, person or domain, by name. */
export function QuickJump({
  open,
  onOpenChange,
  pages,
  isAdmin,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pages: Destination[];
  isAdmin: boolean;
}) {
  const [query, setQuery] = useState('');
  const [directory, setDirectory] = useState<Directory | 'failed' | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    if (!isAdmin) return;
    let active = true;
    loadDirectory()
      .then((loaded) => active && setDirectory(loaded))
      // Keep an earlier list if there is one.
      .catch(
        () =>
          active &&
          setDirectory((known) =>
            known && known !== 'failed' ? known : 'failed',
          ),
      );
    return () => {
      active = false;
    };
  }, [open, isAdmin]);

  const wanted = query.trim().toLowerCase();
  const matching = (items: Destination[]) =>
    items.filter((item) =>
      `${item.label} ${item.detail ?? ''}`.toLowerCase().includes(wanted),
    );
  const sections = isAdmin
    ? ADMIN_SECTIONS.flatMap((group) =>
        group.tabs.map((tab) => ({
          href: `/admin?tab=${tab.id}`,
          label: tab.label,
          icon: tab.icon,
        })),
      )
    : [];
  // Long lists wait for a search, so the pages stay in view.
  const found =
    wanted.length >= 2 && directory && directory !== 'failed'
      ? directory
      : null;
  const groups: Array<{ label: string; items: Destination[] }> = [
    { label: 'Pages', items: matching(pages) },
    { label: 'Admin console', items: matching(sections) },
    {
      label: 'People',
      items: matching(found?.people ?? []).slice(0, MOST_MATCHES),
    },
    {
      label: 'Domains',
      items: matching(found?.domains ?? []).slice(0, MOST_MATCHES),
    },
  ].filter((group) => group.items.length > 0);

  let note: ReactNode = null;
  if (isAdmin && directory === 'failed')
    note = 'People and domains could not be loaded. Close this and try again.';
  else if (isAdmin && !directory && wanted.length >= 2)
    note = 'Loading people and domains…';

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search or jump to"
      description="Type a name, then choose where to go."
      shouldFilter={false}
      // Fixed at the top, so it stays still while the results change.
      className="top-[12%] translate-y-0"
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={
          isAdmin ? 'Page, section, person or domain' : 'Search pages'
        }
      />
      <CommandList>
        {!note && <CommandEmpty>No matches. Try another name.</CommandEmpty>}
        {groups.map((group) => (
          <CommandGroup key={group.label} heading={group.label}>
            {group.items.map((item) => (
              <CommandItem
                key={`${item.href} ${item.label}`}
                value={`${item.href} ${item.label}`}
                onSelect={() => {
                  onOpenChange(false);
                  navigate(item.href);
                }}
              >
                <item.icon aria-hidden="true" />
                <span className="min-w-0 truncate">{item.label}</span>
                {item.detail && item.detail !== item.label && (
                  <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">
                    {item.detail}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        {note && (
          <p className="px-4 py-3 text-sm text-muted-foreground" role="status">
            {note}
          </p>
        )}
      </CommandList>
    </CommandDialog>
  );
}
