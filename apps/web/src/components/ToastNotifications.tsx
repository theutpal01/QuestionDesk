import { useEffect, useState } from 'react';
import { Toaster, toast } from 'sonner';

type ToastKind = 'success' | 'error';

export function useToastMessage(
  message: string,
  clearMessage: () => void,
  kind: ToastKind,
) {
  useEffect(() => {
    if (!message) return;
    toast[kind](message, { duration: 3000 });
    clearMessage();
  }, [clearMessage, kind, message]);
}

export function notifyError(message: string) {
  toast.error(message, { duration: 3000 });
}

export function notifySuccess(message: string) {
  toast.success(message, { duration: 3000 });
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
