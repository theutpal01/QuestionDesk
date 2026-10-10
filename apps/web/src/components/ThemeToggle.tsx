import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

type Theme = 'light' | 'dark';

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#17191c' : '#fffdf8');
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
    ?.setAttribute('content', theme === 'dark' ? '#17191c' : '#fffdf8');
}

export function ThemeToggle() {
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
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      className="theme-toggle"
      type="button"
      onClick={() => {
        applyTheme(next);
        setTheme(next);
      }}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
    >
      {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
      <span>{theme === 'dark' ? 'Light' : 'Dark'} mode</span>
    </button>
  );
}
