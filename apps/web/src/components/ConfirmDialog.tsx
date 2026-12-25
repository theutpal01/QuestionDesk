import { useEffect, useRef, useState } from 'react';

type Request = {
  title: string;
  message: string;
  /** Says what happens, such as "Delete draft". */
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
};
type Pending = Request & { resolve: (confirmed: boolean) => void };

let show: ((request: Pending) => void) | null = null;

/** Asks before an action that is hard to undo. Resolves false if dismissed. */
export function confirmAction(request: Request): Promise<boolean> {
  return new Promise((resolve) => {
    if (show) show({ ...request, resolve });
    else resolve(false);
  });
}

/** Rendered once, beside the app. */
export function ConfirmDialogHost() {
  const [request, setRequest] = useState<Pending | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    show = (next) =>
      setRequest((current) => {
        current?.resolve(false);
        return next;
      });
    return () => {
      show = null;
    };
  }, []);

  useEffect(() => {
    if (!request) return;
    const dialog = dialogRef.current;
    dialog?.showModal();
    // Start on the safe choice when the action cannot be undone. Set here, not
    // with autoFocus, so the browser can return focus to the page on closing.
    dialog
      ?.querySelector<HTMLButtonElement>(
        request.danger ? '[value="cancel"]' : '[value="confirm"]',
      )
      ?.focus();
    // Going back must not leave a question about the previous page open.
    const dismiss = () => dialogRef.current?.close();
    window.addEventListener('popstate', dismiss);
    return () => window.removeEventListener('popstate', dismiss);
  }, [request]);

  if (!request) return null;
  return (
    <dialog
      ref={dialogRef}
      className="confirm-dialog"
      role="alertdialog"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-message"
      onClick={(event) => {
        // A click on the dialog element itself is a click on the backdrop.
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      onClose={(event) => {
        request.resolve(event.currentTarget.returnValue === 'confirm');
        setRequest(null);
      }}
    >
      <form method="dialog">
        <h2 id="confirm-title">{request.title}</h2>
        <p id="confirm-message">{request.message}</p>
        <div className="confirm-actions">
          <button className="secondary-action" value="cancel">
            {request.cancelLabel ?? 'Cancel'}
          </button>
          <button
            className={request.danger ? 'danger-button' : 'submit-button'}
            value="confirm"
          >
            {request.confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
