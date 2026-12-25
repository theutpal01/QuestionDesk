import type { ComponentProps, ReactNode } from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Button } from './Button';

/** A short explanation on hover or keyboard focus. Never the only place for it. */
export function Hint({
  text,
  children,
}: {
  text: string;
  /** One element that can take focus. */
  children: ReactNode;
}) {
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent sideOffset={6} className="max-w-64">
          {text}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** A button with only an icon. Its name shows on hover and is read aloud. */
export function IconButton({
  label,
  variant = 'quiet',
  ...props
}: Omit<ComponentProps<typeof Button>, 'aria-label' | 'title' | 'size'> & {
  label: string;
}) {
  return (
    <Hint text={label}>
      <Button {...props} variant={variant} size="icon" aria-label={label} />
    </Hint>
  );
}
