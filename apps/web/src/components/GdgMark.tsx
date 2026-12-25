type GdgMarkProps = { compact?: boolean };

export function GdgMark({ compact = false }: GdgMarkProps) {
  return (
    <img
      className={compact ? 'topbar-mark' : 'brand-mark'}
      src="/icon-96.png"
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
