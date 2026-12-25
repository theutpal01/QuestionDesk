const EVENT = 'questiondesk:navigate';
let navigated = false;

/** True once the person has moved between pages without a reload. */
export const hasNavigated = () => navigated;

export function navigate(url: string) {
  window.history.pushState(null, '', url);
  navigated = true;
  window.dispatchEvent(new Event(EVENT));
}

type LinkClick = {
  button: number;
  modified: boolean;
  defaultPrevented: boolean;
  target: string;
  download: boolean;
  href: string;
  current: string;
};

/** The in-app address a click should open, or null to leave it to the browser. */
export function inAppTarget(click: LinkClick): string | null {
  if (
    click.button !== 0 ||
    click.modified ||
    click.defaultPrevented ||
    click.download ||
    (click.target && click.target !== '_self')
  )
    return null;
  const url = new URL(click.href, click.current);
  const current = new URL(click.current);
  if (url.origin !== current.origin || url.pathname.startsWith('/api/'))
    return null;
  if (url.hash) return null;
  return url.pathname + url.search;
}

export function listenForNavigation(onChange: () => void) {
  const onClick = (event: MouseEvent) => {
    const link =
      event.target instanceof Element ? event.target.closest('a') : null;
    if (!link?.href) return;
    const target = inAppTarget({
      button: event.button,
      modified:
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey,
      defaultPrevented: event.defaultPrevented,
      target: link.target,
      download: link.hasAttribute('download'),
      href: link.href,
      current: window.location.href,
    });
    if (target === null) return;
    event.preventDefault();
    navigate(target);
  };
  const onPopState = () => {
    navigated = true;
    onChange();
  };
  document.addEventListener('click', onClick);
  window.addEventListener('popstate', onPopState);
  window.addEventListener(EVENT, onChange);
  return () => {
    document.removeEventListener('click', onClick);
    window.removeEventListener('popstate', onPopState);
    window.removeEventListener(EVENT, onChange);
  };
}
