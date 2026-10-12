import { useEffect, useState } from 'react';
import { Toaster, toast } from 'sonner';

type ToastKind = 'success' | 'error';

function extractToastMessage(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const message = value.trim();
    if (!message) return undefined;

    // API responses and validation failures can accidentally reach the toast
    // layer as serialized objects. Never show their raw JSON to users.
    if (message.startsWith('{') || message.startsWith('[')) {
      try {
        return extractToastMessage(JSON.parse(message));
      } catch {
        return undefined;
      }
    }

    return message;
  }

  if (value instanceof Error) return extractToastMessage(value.message);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;

  const record = value as { message?: unknown; error?: unknown };
  return extractToastMessage(record.message ?? record.error);
}

export function userFacingErrorMessage(value: unknown, fallback: string) {
  const message = extractToastMessage(value) ?? '';
  const normalized = message.toLowerCase();
  if (
    normalized === 'failed to fetch' ||
    normalized === 'load failed' ||
    normalized === 'fetch failed' ||
    normalized.includes('networkerror when attempting to fetch')
  )
    return 'We could not reach the portal. Check your internet connection and try again.';
  if (
    normalized.startsWith('syntaxerror:') ||
    normalized.includes('unexpected token') ||
    normalized.includes('unexpected end of json')
  )
    return 'The portal returned an unexpected response. Refresh the page and try again.';
  if (/^(request failed|http error|status code)\b/i.test(message))
    return fallback;
  // Stack traces and runtime/database errors are useful in logs, but should
  // not be exposed in a notification.
  if (/^(?:error|typeerror|referenceerror|syntaxerror):/i.test(message))
    return fallback;
  return message || fallback;
}

export function useToastMessage(
  message: unknown,
  clearMessage: () => void,
  kind: ToastKind,
) {
  useEffect(() => {
    if (!message) return;
    const fallback = 'Something went wrong. Please try again.';
    const text =
      kind === 'error'
        ? userFacingErrorMessage(message, fallback)
        : extractToastMessage(message) ?? 'Done.';
    toast[kind](text, { duration: kind === 'error' ? 8000 : 4000 });
    clearMessage();
  }, [clearMessage, kind, message]);
}

export function notifyError(message: unknown) {
  toast.error(
    userFacingErrorMessage(message, 'Something went wrong. Please try again.'),
    { duration: 8000 },
  );
}

export function notifySuccess(message: unknown) {
  toast.success(extractToastMessage(message) ?? 'Done.', { duration: 4000 });
}

export function PortalToaster() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  );

  useEffect(() => {
    const syncTheme = (event: Event) =>
      setTheme((event as CustomEvent<'light' | 'dark'>).detail);
    const syncStorage = (event: StorageEvent) => {
      if (event.key === 'gdg-theme')
        setTheme(event.newValue === 'dark' ? 'dark' : 'light');
    };
    window.addEventListener('gdg-theme-change', syncTheme);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener('gdg-theme-change', syncTheme);
      window.removeEventListener('storage', syncStorage);
    };
  }, []);

  return (
    <Toaster
      theme={theme}
      position="bottom-right"
      duration={3000}
      richColors
      closeButton
    />
  );
}
