import type { ComponentProps, ReactNode } from 'react';
import { Item } from '@/components/ui/item';
import { cn } from '@/lib/utils';

const LOOK =
  'gap-0.5 border-0 px-3 py-2.5 text-left wrap-anywhere no-underline hover:bg-muted focus-visible:ring-inset';

/** One row in a list to choose from. The chosen row is marked. */
export function PickItem({
  selected,
  title,
  children,
  className,
  ...button
}: Omit<ComponentProps<'button'>, 'title'> & {
  selected: boolean;
  title: string;
  children?: ReactNode;
}) {
  return (
    <Item
      asChild
      size="sm"
      className={cn(
        LOOK,
        'w-full cursor-pointer flex-col flex-nowrap items-start text-muted-foreground',
        selected && 'bg-(--blue-soft) hover:bg-(--blue-soft)',
        className,
      )}
    >
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        {...button}
      >
        <strong className="text-[15px] leading-snug text-foreground">
          {title}
        </strong>
        {children}
      </button>
    </Item>
  );
}

/** A framed list of links. Fill it with `LinkItem`. */
export function LinkList({ children }: { children: ReactNode }) {
  return (
    <ul className="mt-3 divide-y overflow-hidden rounded-xl border bg-card">
      {children}
    </ul>
  );
}

export function LinkItem({
  href,
  title,
  detail,
  children,
}: {
  href: string;
  title: string;
  detail: ReactNode;
  /** What sits at the end: a status, or what opening it does. */
  children?: ReactNode;
}) {
  return (
    <li>
      <Item
        asChild
        size="sm"
        className={cn(
          LOOK,
          'flex-nowrap justify-between gap-4 rounded-none px-4 py-3',
        )}
      >
        <a href={href}>
          <span className="grid min-w-0">
            <strong className="text-base">{title}</strong>
            <small className="text-sm text-muted-foreground">{detail}</small>
          </span>
          {children}
        </a>
      </Item>
    </li>
  );
}
