import type { ComponentProps } from 'react';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

/**
 * A control with its name above it. Put the name in a leading `<span>`; the
 * label wraps the control, so no id is needed to join the two.
 */
export function FormField({
  className,
  ...props
}: ComponentProps<typeof Label>) {
  return (
    <Label
      data-slot="form-field"
      className={cn(
        'form-field grid grid-cols-[minmax(0,1fr)] content-start gap-1.5 leading-normal font-normal select-auto',
        className,
      )}
      {...props}
    />
  );
}

/** A checkbox or switch with its name beside it. */
export function CheckField({
  className,
  ...props
}: ComponentProps<typeof Label>) {
  return (
    <Label
      data-slot="check-field"
      className={cn(
        'flex min-h-10.5 cursor-pointer items-center gap-2.5 text-[15px] font-normal select-auto max-md:min-h-11',
        className,
      )}
      {...props}
    />
  );
}
