import { useEffect, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

type Request = {
  title: string;
  message: string;
  /** Says what happens, such as "Delete draft". */
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
};
type Pending = Request & {
  resolve: (confirmed: boolean) => void;
  /** Where the keyboard was, so closing can put it back. */
  opener: Element | null;
};

let show: ((request: Pending) => void) | null = null;

/** Asks before an action that is hard to undo. Resolves false if dismissed. */
export function confirmAction(request: Request): Promise<boolean> {
  return new Promise((resolve) => {
    if (show) show({ ...request, resolve, opener: document.activeElement });
    else resolve(false);
  });
}

/** Rendered once, beside the app. */
export function ConfirmDialogHost() {
  const [request, setRequest] = useState<Pending | null>(null);
  const [open, setOpen] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    show = (next) => {
      setRequest((current) => {
        current?.resolve(false);
        return next;
      });
      setOpen(true);
    };
    return () => {
      show = null;
    };
  }, []);

  function answer(confirmed: boolean) {
    request?.resolve(confirmed);
    setOpen(false);
  }

  const answerRef = useRef(answer);
  answerRef.current = answer;
  useEffect(() => {
    if (!open) return;
    // Going back must not leave a question about the previous page open.
    const dismiss = () => answerRef.current(false);
    window.addEventListener('popstate', dismiss);
    return () => window.removeEventListener('popstate', dismiss);
  }, [open]);

  if (!request) return null;
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && answer(false)}>
      <AlertDialogContent
        onOverlayClick={() => answer(false)}
        onOpenAutoFocus={(event) => {
          // Cancel is focused first unless the action is safe to confirm.
          if (request.danger) return;
          event.preventDefault();
          confirmRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (request.opener instanceof HTMLElement) request.opener.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{request.title}</AlertDialogTitle>
          <AlertDialogDescription>{request.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            {request.cancelLabel ?? 'Cancel'}
          </AlertDialogCancel>
          <AlertDialogAction
            ref={confirmRef}
            variant={request.danger ? 'destructive' : 'default'}
            onClick={() => answer(true)}
          >
            {request.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
