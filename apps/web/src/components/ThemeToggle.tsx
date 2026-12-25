import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { IconButton } from './IconButton';

type Theme = 'light' | 'dark';

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#15181d' : '#f6f7f9');
  try {
    localStorage.setItem('gdg-theme', theme);
  } catch {
    /* Storage can be unavailable in private browsing. */
  }
  window.dispatchEvent(
    new CustomEvent<Theme>('gdg-theme-change', { detail: theme }),
  );
}

function reflectTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#15181d' : '#f6f7f9');
}

/** The theme in use, kept in step across the page and other open tabs. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  );
  useEffect(() => {
    const syncTheme = (event: Event) =>
      setTheme((event as CustomEvent<Theme>).detail);
    const syncStorage = (event: StorageEvent) => {
      if (event.key === 'gdg-theme') {
        const storedTheme = event.newValue === 'dark' ? 'dark' : 'light';
        reflectTheme(storedTheme);
        setTheme(storedTheme);
      }
    };
    window.addEventListener('gdg-theme-change', syncTheme);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener('gdg-theme-change', syncTheme);
      window.removeEventListener('storage', syncStorage);
    };
  }, []);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return {
    theme,
    next,
    toggle: () => {
      applyTheme(next);
      setTheme(next);
    },
  };
}

export function ThemeToggle() {
  const { theme, next, toggle } = useTheme();
  return (
    <IconButton label={`Switch to ${next} theme`} onClick={toggle}>
      {theme === 'dark' ? <Sun /> : <Moon />}
    </IconButton>
  );
}
