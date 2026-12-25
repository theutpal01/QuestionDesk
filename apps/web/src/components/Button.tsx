import {
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
} from 'react';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger';
  size?: 'compact' | undefined;
  /**
   * An action is running. Pass the same flag to every button it blocks: the
   * one that was pressed shows a spinner and the others are disabled.
   */
  busy?: boolean;
};

const VARIANTS = {
  primary: 'submit-button',
  secondary: 'secondary-action',
  danger: 'reject-action',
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
  ...rest
}: Props) {
  const ref = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    setPending(busy && lastPressed === ref.current);
  }, [busy]);

  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={[VARIANTS[variant], size, pending && 'is-pending', className]
        .filter(Boolean)
        .join(' ')}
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
    />
  );
}
