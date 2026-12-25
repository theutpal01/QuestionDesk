import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { Button as UiButton } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';

type Variant = 'primary' | 'secondary' | 'danger' | 'quiet';
type Look = {
  variant?: Variant;
  size?: 'compact' | 'icon' | undefined;
};

const VARIANTS = {
  primary: 'default',
  secondary: 'outline',
  danger: 'destructive-ghost',
  quiet: 'ghost',
} as const;
const SIZES = { compact: 'sm', icon: 'icon' } as const;

type Props = ComponentProps<'button'> &
  Look & {
    /**
     * An action is running. Pass the same flag to every button it blocks: the
     * one that was pressed shows a spinner and the others are disabled.
     */
    busy?: boolean;
  };
let lastPressed: HTMLButtonElement | null = null;

export function Button({
  variant = 'secondary',
  size,
  busy = false,
  className,
  disabled,
  onClick,
  type = 'button',
  children,
  ref: outerRef,
  ...rest
}: Props) {
  const ref = useRef<HTMLButtonElement | null>(null);
  // Menus and tooltips need the element too, to know where to open.
  const setRef = useCallback(
    (element: HTMLButtonElement | null) => {
      ref.current = element;
      if (typeof outerRef === 'function') return outerRef(element);
      if (outerRef) outerRef.current = element;
    },
    [outerRef],
  );
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    setPending(busy && lastPressed === ref.current);
  }, [busy]);

  return (
    <UiButton
      {...rest}
      ref={setRef}
      type={type}
      variant={VARIANTS[variant]}
      size={size ? SIZES[size] : 'default'}
      className={cn(
        variant === 'quiet' && 'text-muted-foreground',
        // The label keeps its space, so a working button never changes size.
        pending && 'is-pending relative cursor-progress text-transparent!',
        className,
      )}
      // The pressed button stays focusable, so keyboard users keep their place.
      disabled={disabled || (busy && !pending)}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      onClick={(event) => {
        if (pending) {
          event.preventDefault();
          return;
        }
        lastPressed = event.currentTarget;
        onClick?.(event);
      }}
    >
      {children}
      {pending && (
        <Spinner
          aria-hidden="true"
          className={cn(
            'absolute inset-0 m-auto',
            variant === 'primary' && 'text-primary-foreground',
            variant === 'danger' && 'text-destructive',
            (variant === 'secondary' || variant === 'quiet') &&
              'text-foreground',
          )}
        />
      )}
    </UiButton>
  );
}

/** A link that looks like a button, for moving to another page. */
export function ButtonLink({
  variant = 'secondary',
  size,
  className,
  children,
  ...rest
}: ComponentProps<'a'> & Look & { children: ReactNode }) {
  return (
    <UiButton
      asChild
      variant={VARIANTS[variant]}
      size={size ? SIZES[size] : 'default'}
      className={className}
    >
      <a {...rest}>{children}</a>
    </UiButton>
  );
}
