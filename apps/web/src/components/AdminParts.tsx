import { useEffect, useRef, type ReactNode } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { Button } from './Button';
import { confirmAction } from './ConfirmDialog';

/** A heading, what it is for, and its main action on the same line. */
export function SectionHeader({
  title,
  children,
  action,
  level = 2,
  first = false,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  level?: 2 | 3;
  /** At the top of its panel, so it needs no space above. */
  first?: boolean;
}) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <div
      className={cn(
        'flex flex-wrap items-start justify-between gap-x-6 gap-y-3',
        level === 3 && !first && 'mt-10!',
      )}
    >
      <div className="max-w-[72ch] min-w-0 flex-[1_1_320px]">
        <Heading className={level === 2 ? 'text-[22px]' : 'text-lg'}>
          {title}
        </Heading>
        {children && (
          <div className="mt-1 text-[15px] text-muted-foreground">
            {children}
          </div>
        )}
      </div>
      {action && (
        <div className="flex flex-wrap items-center gap-2">{action}</div>
      )}
    </div>
  );
}

/** A count that may need someone to act, with the way to do it. */
export function AttentionCard({
  icon: Icon,
  count,
  label,
  detail,
  clear,
  action,
  onSelect,
  href,
}: {
  icon: LucideIcon;
  count: number;
  label: string;
  detail: string;
  /** What to say when the count is zero. */
  clear: string;
  action: string;
  onSelect?: () => void;
  href?: string;
}) {
  const waiting = count > 0;
  const body = (
    <>
      <span className="flex items-center gap-2 text-sm font-medium">
        <Icon
          className={cn(
            'size-4',
            waiting ? 'text-primary-strong' : 'text-muted-foreground',
          )}
          aria-hidden="true"
        />
        {label}
      </span>
      <strong
        className={cn(
          'text-[28px] leading-tight font-bold tabular-nums',
          !waiting && 'text-muted-foreground',
        )}
      >
        {count}
      </strong>
      <span className="text-sm text-muted-foreground">
        {waiting ? detail : clear}
      </span>
      {waiting && (
        <span className="mt-1 flex items-center gap-1 text-sm font-medium text-primary-strong">
          {action}
          <ChevronRight size={16} aria-hidden="true" />
        </span>
      )}
    </>
  );
  const look =
    'flex flex-col items-start gap-1 rounded-xl border bg-card p-4 text-left';
  const active = cn(
    look,
    'no-underline outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50',
  );
  if (!waiting) return <div className={look}>{body}</div>;
  return href ? (
    <a className={active} href={href}>
      {body}
    </a>
  ) : (
    <button
      type="button"
      className={cn(active, 'cursor-pointer')}
      onClick={onSelect}
    >
      {body}
    </button>
  );
}

function readForm(form: HTMLFormElement) {
  return [
    ...form.querySelectorAll<HTMLInputElement>(
      // The hidden inputs Radix adds behind its own controls are left out.
      'input:not([aria-hidden]), select:not([aria-hidden]), textarea, [role="checkbox"], [role="switch"], [data-value]',
    ),
  ]
    .map(
      (control) =>
        control.getAttribute('aria-checked') ??
        control.dataset.value ??
        control.value,
    )
    .join('\n');
}

type FormSheetProps = {
  title: string;
  description?: ReactNode;
  submitLabel: string;
  busy: boolean;
  submitDisabled?: boolean;
  /** Return true once saved; the sheet then closes. */
  onSubmit: (form: HTMLFormElement) => Promise<boolean>;
  onClose: () => void;
  footer?: ReactNode;
  wide?: boolean;
  children: ReactNode;
};

/**
 * Adding or editing one thing, beside the list it belongs to. Render it only
 * while it is open. It asks before throwing away changes.
 */
export function FormSheet({
  title,
  description,
  submitLabel,
  busy,
  submitDisabled = false,
  onSubmit,
  onClose,
  footer,
  wide = false,
  children,
}: FormSheetProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const initial = useRef('');
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (formRef.current) initial.current = readForm(formRef.current);
    const returnTo = opener;
    return () => {
      const target = returnTo.current;
      // Wait until the page behind is interactive again.
      window.setTimeout(() => {
        if (target instanceof HTMLElement && target.isConnected) target.focus();
      });
    };
  }, []);

  async function requestClose() {
    if (busy) return;
    const form = formRef.current;
    if (
      form &&
      readForm(form) !== initial.current &&
      !(await confirmAction({
        title: 'Discard your changes?',
        message: 'What you changed here has not been saved.',
        confirmLabel: 'Discard changes',
        cancelLabel: 'Keep editing',
        danger: true,
      }))
    )
      return;
    onClose();
  }

  return (
    <Sheet open onOpenChange={(open) => !open && void requestClose()}>
      <SheetContent
        className={cn(
          'w-full gap-0 max-sm:border-l-0',
          wide ? 'sm:max-w-2xl' : 'sm:max-w-md',
        )}
        {...(description ? {} : { 'aria-describedby': undefined })}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onInteractOutside={(event) => {
          // Reading or closing a message is not leaving the form.
          if (
            event.target instanceof Element &&
            event.target.closest('[data-sonner-toaster]')
          )
            event.preventDefault();
        }}
      >
        <SheetHeader className="border-b p-5 pr-14">
          <SheetTitle className="text-xl">{title}</SheetTitle>
          {description && (
            <SheetDescription className="text-[15px]">
              {description}
            </SheetDescription>
          )}
        </SheetHeader>
        <form
          ref={formRef}
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void onSubmit(event.currentTarget).then((saved) => {
              if (saved) onClose();
            });
          }}
        >
          <div className="grid flex-1 content-start gap-5 overflow-y-auto p-5">
            {children}
          </div>
          <SheetFooter className="flex-row flex-wrap items-center border-t p-5 py-4">
            <Button
              variant="primary"
              type="submit"
              busy={busy}
              disabled={submitDisabled}
            >
              {submitLabel}
            </Button>
            <Button disabled={busy} onClick={() => void requestClose()}>
              Cancel
            </Button>
            {footer && <div className="ml-auto">{footer}</div>}
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
